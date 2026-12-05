import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'

const root = process.env.INTERVIEW_TEST_ROOT || fileURLToPath(new URL('../', import.meta.url))
const require = createRequire(join(root, 'package.json'))
const ts = require('typescript')
const noop = () => undefined
const compile = (file) =>
  ts.transpileModule(readFileSync(join(root, file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
  }).outputText

function setup() {
  let now = 100_000
  const timers = new Map()
  const windows = []
  const handles = new Map()
  const hotkeys = new Map()
  const nativeOverlayHidden = []
  let cursor = { x: 1900, y: 1100 }
  let workArea = { x: 0, y: 0, width: 2000, height: 1200 }
  class FakeWindow extends EventEmitter {
    destroyed = false
    visible = false
    topmost = true
    bounds = { x: 200, y: 200, width: 900, height: 670 }
    nativeTopmostCalls = 0
    moveTopCalls = 0
    repaintCalls = 0
    opacity = 1
    opacityWrites = 0
    sent = []
    webContents = Object.assign(new EventEmitter(), {
      send: (...args) => this.sent.push(args),
      invalidate: () => this.repaintCalls++
    })
    constructor() {
      super()
      windows.push(this)
    }
    isDestroyed() {
      return this.destroyed
    }
    isVisible() {
      return this.visible
    }
    isAlwaysOnTop() {
      return this.topmost
    }
    setAlwaysOnTop(value) {
      this.nativeTopmostCalls++
      this.topmost = value
    }
    moveTop() {
      this.moveTopCalls++
    }
    setBounds(bounds) {
      this.bounds = bounds
    }
    getBounds() {
      return this.bounds
    }
    getPosition() {
      return [this.bounds.x, this.bounds.y]
    }
    setPosition(x, y) {
      this.bounds.x = x
      this.bounds.y = y
    }
    setOpacity(value) {
      this.opacityWrites++
      this.opacity = value
    }
    setIgnoreMouseEvents(value) {
      this.ignoreMouse = value
    }
    setMenuBarVisibility() {
      return undefined
    }
    setVisibleOnAllWorkspaces() {
      return undefined
    }
    setContentProtection() {
      return undefined
    }
    loadFile() {
      return undefined
    }
    showInactive() {
      this.visible = true
      this.emit('show')
    }
    hide() {
      this.visible = false
      this.emit('hide')
    }
    close() {
      this.visible = false
      this.destroyed = true
      this.emit('closed')
    }
  }
  class ClockDate extends Date {
    static now() {
      return now
    }
  }
  const addTimer = (fn, ms, repeat = 0) => {
    const id = { fn, at: now + ms, repeat }
    timers.set(id, id)
    return id
  }
  const mainWindow = new FakeWindow()
  const appState = { inCoderPage: true, ignoreMouse: true }
  const screen = {
    getDisplayMatching: () => ({ workArea }),
    getAllDisplays: () => [{ bounds: { x: 0, y: 0, width: 2000, height: 1200 } }],
    getCursorScreenPoint: () => cursor,
    dipToScreenRect: (_window, bounds) => bounds
  }
  function load(file, dependencies) {
    const exports = {}
    runInNewContext(compile(file), {
      exports,
      require: (name) => {
        assert.ok(name in dependencies, name)
        return dependencies[name]
      },
      global: { mainWindow },
      process: { platform: 'win32', env: {} },
      __dirname: 'offline-test',
      Date: ClockDate,
      setInterval: (fn, ms) => addTimer(fn, ms, ms),
      clearInterval: (id) => timers.delete(id),
      setTimeout: (fn, ms) => addTimer(fn, ms),
      clearTimeout: (id) => timers.delete(id)
    })
    return exports
  }
  const toolbar = load('src/main/toolbar-window.ts', {
    electron: { BrowserWindow: FakeWindow, screen },
    'node:path': { join },
    '@electron-toolkit/utils': { is: { dev: false } },
    '../shared/toolbar-layout': load('src/shared/toolbar-layout.ts', {})
  })
  toolbar.createToolbarWindow(mainWindow)
  toolbar.setToolbarWanted(true)
  const bar = windows[1]
  const requests = load('src/main/shortcuts.ts', {
    electron: {
      globalShortcut: {
        register: (key, fn) => {
          hotkeys.set(key, fn)
          return true
        }
      },
      ipcMain: { handle: (name, fn) => handles.set(name, fn) },
      screen
    },
    'node:crypto': { randomUUID: () => 'unused' },
    './main-window': { applyContentProtection: noop },
    './toolbar-window': toolbar,
    './window-placement': {
      ensureWindowOnScreen: noop,
      clampPositionToDisplays: (x, y) => ({ x, y })
    },
    './take-screenshot': { cancelPendingCapture: () => {}, getCaptureError: () => undefined },
    './save-screenshot': {},
    './ai': {},
    '../shared/dual-answer': {},
    '../shared/interview-turn': {},
    './interview-record': {},
    './state': { state: appState },
    './native-overlay': {
      nativeAnswerEvent: noop,
      setNativeOverlayTemporarilyHidden: (hidden) => nativeOverlayHidden.push(hidden)
    },
    './settings': { settings: { toolbarHideSeconds: 3 } },
    './transcription': { setInterviewTriggerHandler: noop }
  })
  handles.get('initShortcuts')(null, { hideOrShowMainWindow: { key: 'Control+H' } })
  const advance = (ms) => {
    const end = now + ms
    for (;;) {
      const timer = [...timers.values()].filter((t) => t.at <= end).sort((a, b) => a.at - b.at)[0]
      if (!timer) break
      now = timer.at
      if (timer.repeat) timer.at += timer.repeat
      else timers.delete(timer)
      timer.fn()
    }
    now = end
  }
  return {
    mainWindow,
    bar,
    toolbar,
    reveal: () => requests.revealMainWindow(),
    repairOrder: () => requests.repairWindowOrder(),
    appState,
    nativeOverlayHidden,
    advance,
    triggerToolbarAction: (action) => handles.get('triggerAction')(null, action),
    toggle: () => hotkeys.get('Control+H')(),
    moveCursor: (point) => {
      cursor = point
    },
    setWorkArea: (area) => {
      workArea = area
    }
  }
}

test('idle guards never restack windows that are already always-on-top', async () => {
  const h = setup()
  await h.toggle()
  const mainCalls = h.mainWindow.nativeTopmostCalls
  const barCalls = h.bar.nativeTopmostCalls
  const mainMoves = h.mainWindow.moveTopCalls
  const barMoves = h.bar.moveTopCalls
  h.advance(60_000)
  assert.equal(
    h.mainWindow.nativeTopmostCalls,
    mainCalls,
    'Idle guard kept rewriting main window stacking'
  )
  assert.equal(h.bar.nativeTopmostCalls, barCalls, 'Idle guard kept rewriting toolbar stacking')
  assert.equal(
    h.mainWindow.moveTopCalls,
    mainMoves,
    'A timer kept forcing the main window above other windows'
  )
  assert.equal(h.bar.moveTopCalls, barMoves)
})

test('guards still recover a lost topmost flag for either visible window', async () => {
  const h = setup()
  await h.toggle()
  h.advance(10_000)
  h.mainWindow.topmost = false
  h.bar.topmost = false
  const mainCalls = h.mainWindow.nativeTopmostCalls
  const barCalls = h.bar.nativeTopmostCalls
  h.advance(2100)
  assert.equal(h.mainWindow.topmost, true)
  assert.equal(h.bar.topmost, true)
  assert.equal(h.mainWindow.nativeTopmostCalls, mainCalls + 1)
  assert.equal(h.bar.nativeTopmostCalls, barCalls + 1)
})

test('hidden toolbar is never raised by a background guard', async () => {
  const h = setup()
  await h.toggle()
  h.toolbar.hideToolbar()
  const calls = h.bar.nativeTopmostCalls
  h.advance(20_000)
  assert.equal(h.bar.nativeTopmostCalls, calls)
  assert.equal(h.bar.visible, false)
})

test('explicit hide and restore still preserve their intended opacity', async () => {
  const h = setup()
  await h.toggle()
  await h.toggle()
  assert.equal(h.mainWindow.opacity, 0)
  assert.equal(h.bar.visible, false)
  await h.toggle()
  assert.equal(h.mainWindow.opacity, 1)
  assert.equal(h.bar.visible, true)
})

test('dual toolbar becomes compact and returns to full width on mode changes without growing', async () => {
  const h = setup()
  await h.toggle()
  for (let round = 0; round < 20; round++) {
    h.toolbar.syncToolbarSettings(500, 'dual')
    assert.equal(h.bar.bounds.width, 164)
    assert.equal(h.bar.visible, true)
    h.toolbar.syncToolbarSettings(500, 'written')
    assert.equal(h.bar.bounds.width, 434)
  }
})

test('compact toolbar still publishes OS hover samples while native mouse input is ignored', async () => {
  const h = setup()
  await h.toggle()
  h.toolbar.syncToolbarSettings(500, 'dual')
  assert.equal(h.bar.ignoreMouse, true)
  h.moveCursor({ x: h.bar.bounds.x + 20, y: h.bar.bounds.y + 20 })
  h.advance(100)
  const sample = h.bar.sent.filter(([name]) => name === 'toolbar-cursor').at(-1)[1]
  assert.equal(sample.x, 20)
  assert.equal(sample.y, 20)
  h.moveCursor({ x: h.bar.bounds.x + h.bar.bounds.width + 6, y: h.bar.bounds.y + 20 })
  h.advance(100)
  assert.equal(h.bar.sent.filter(([name]) => name === 'toolbar-cursor').at(-1)[1], null)
})

test('repeated settings sync and idle repaint never lower toolbar alpha or steal focus', async () => {
  const h = setup()
  await h.toggle()
  const topmostCalls = h.bar.nativeTopmostCalls
  const moves = h.bar.moveTopCalls
  const repaints = h.bar.repaintCalls
  for (let i = 0; i < 100; i++) h.toolbar.syncToolbarSettings(1000, 'written', true)
  h.advance(30_000)
  assert.equal(h.bar.opacity, 0.8)
  assert.equal(h.bar.nativeTopmostCalls, topmostCalls)
  assert.equal(h.bar.moveTopCalls, moves)
  assert.ok(h.bar.repaintCalls > repaints)
  assert.ok(h.bar.repaintCalls - repaints <= 16, 'tiny repaint must be rate limited')
  const hiddenRepaints = h.bar.repaintCalls
  h.toolbar.hideToolbar()
  h.advance(30_000)
  assert.equal(h.bar.repaintCalls, hiddenRepaints)
})

test('toolbar reload gets current transparency settings and its independently sampled theme', async () => {
  const h = setup()
  await h.toggle()
  h.toolbar.syncToolbarSettings(900, 'written', false)
  h.toolbar.syncToolbarBackgroundTheme('dark')
  h.bar.sent.length = 0
  h.bar.webContents.emit('did-finish-load')
  const settings = h.bar.sent.find(([name]) => name === 'sync-toolbar-settings')[1]
  assert.equal(settings.textOnlyAnswers, false)
  assert.equal(settings.hoverDelay, 900)
  assert.equal(h.bar.sent.find(([name]) => name === 'background-theme')[1], 'dark')
  assert.equal(h.toolbar.getToolbarBackgroundTheme(), 'dark')
  assert.equal(h.toolbar.getToolbarSampleRegion().width, 434)
})

test('toolbar changes native opacity only when the main opacity changes', async () => {
  const h = setup()
  await h.toggle()
  const writes = h.bar.opacityWrites
  h.toolbar.syncToolbarSettings(1000, 'written', true, 0.55)
  h.toolbar.syncToolbarSettings(500, 'dual', false, 0.55)
  assert.equal(h.bar.opacity, 0.55)
  assert.equal(h.bar.opacityWrites, writes + 1)
})

test('temporary hide hides every window for the configured duration', async () => {
  const h = setup()
  await h.toggle()
  assert.equal(h.triggerToolbarAction('hideWindowsTemporarily'), true)
  assert.equal(h.mainWindow.visible, false)
  assert.equal(h.bar.visible, false)
  assert.equal(h.toolbar.isToolbarAvailable(), false)
  assert.deepEqual(h.nativeOverlayHidden, [true])

  h.advance(2999)
  h.reveal()
  h.toolbar.setToolbarWanted(true)
  assert.equal(h.mainWindow.visible, false)
  assert.equal(h.bar.visible, false)
  h.advance(1)
  assert.equal(h.mainWindow.visible, true)
  assert.equal(h.bar.visible, true)
  assert.deepEqual(h.nativeOverlayHidden, [true, false])
})

test('temporary hide expiry restores the main window and respects the toolbar setting', async () => {
  const h = setup()
  await h.toggle()
  h.triggerToolbarAction('hideWindowsTemporarily')
  h.toolbar.setToolbarWanted(false)
  h.advance(3000)
  assert.equal(h.mainWindow.visible, true)
  assert.equal(h.bar.visible, false)
})

test('manual show restores the hidden windows early and cancels automatic restoration', async () => {
  const h = setup()
  await h.toggle()
  h.triggerToolbarAction('hideWindowsTemporarily')
  h.advance(1000)
  await h.toggle()
  assert.equal(h.mainWindow.visible, true)
  assert.equal(h.bar.visible, true)
  assert.deepEqual(h.nativeOverlayHidden, [true, false])
  await h.toggle()
  h.advance(3000)
  assert.equal(h.mainWindow.opacity, 0)
  assert.equal(h.bar.visible, false)
})

test('closing the workbench cancels the temporary hide timer', async () => {
  const h = setup()
  await h.toggle()
  h.triggerToolbarAction('hideWindowsTemporarily')
  h.mainWindow.close()
  h.advance(3000)
  assert.equal(h.mainWindow.visible, false)
  assert.equal(h.bar.visible, false)
  assert.deepEqual(h.nativeOverlayHidden, [true, false])
})

test('missing display metrics never collapse the toolbar, and valid metrics recover its placement', async () => {
  const h = setup()
  h.setWorkArea({ x: 0, y: 0, width: 0, height: 0 })
  await h.toggle()
  assert.equal(h.bar.bounds.width, 434)
  assert.equal(h.bar.bounds.height, 44)
  h.setWorkArea({ x: 0, y: 0, width: 2000, height: 1200 })
  h.advance(2100)
  assert.equal(h.bar.bounds.y, h.mainWindow.bounds.y - 48)
  h.setWorkArea({ x: 0, y: 0, width: 0, height: 0 })
  h.mainWindow.emit('resize')
  h.advance(2100)
  assert.equal(h.bar.bounds.width, 434)
  assert.equal(h.bar.bounds.height, 44)
})

test('explicit recovery restores both topmost windows even when mouse passthrough is off', async () => {
  const h = setup()
  h.appState.ignoreMouse = false
  await h.toggle()
  h.mainWindow.topmost = false
  h.bar.topmost = false
  const mainMoves = h.mainWindow.moveTopCalls
  const toolbarMoves = h.bar.moveTopCalls
  h.reveal()
  assert.equal(h.mainWindow.topmost, true)
  assert.equal(h.bar.topmost, true)
  assert.equal(h.mainWindow.moveTopCalls, mainMoves + 1)
  assert.equal(h.bar.moveTopCalls, toolbarMoves + 1)
  // An immediate second explicit recovery must not lose the toolbar to debounce.
  h.bar.topmost = false
  h.reveal()
  assert.equal(h.bar.topmost, true)
  assert.equal(h.bar.opacity, 0.8)
})

test('confirmed ordering loss repairs both still-topmost windows but never reveals soft-hidden ones', async () => {
  const h = setup()
  h.appState.ignoreMouse = false
  await h.toggle()
  assert.equal(h.mainWindow.topmost, true)
  assert.equal(h.bar.topmost, true)
  const mainMoves = h.mainWindow.moveTopCalls
  const barMoves = h.bar.moveTopCalls
  h.repairOrder()
  assert.equal(h.mainWindow.moveTopCalls, mainMoves + 1)
  assert.equal(h.bar.moveTopCalls, barMoves + 1)
  await h.toggle()
  h.repairOrder()
  assert.equal(h.mainWindow.moveTopCalls, mainMoves + 1)
  assert.equal(h.bar.moveTopCalls, barMoves + 1)
  assert.equal(h.mainWindow.opacity, 0)
  assert.equal(h.bar.visible, false)
})

test('upgrading the shortcut-only build removes its restore hotkey and preserves custom bindings', () => {
  let persistOptions
  const dependencies = {
    zustand: { create: () => noop },
    'zustand/middleware': {
      persist: (_initializer, options) => {
        persistOptions = options
      }
    },
    '../utils/env': { isMac: false, platformAlt: 'Alt' }
  }
  runInNewContext(compile('src/renderer/src/lib/store/shortcuts.ts'), {
    exports: {},
    require: (name) => {
      assert.ok(name in dependencies, name)
      return dependencies[name]
    }
  })
  assert.ok(persistOptions.version > 6)
  const migrated = persistOptions.migrate(
    {
      shortcuts: {
        hideOrShowMainWindow: { key: 'Control+F9' },
        revealMainWindow: { key: 'Alt+Shift+H' }
      }
    },
    6
  )
  assert.equal(migrated.shortcuts.hideOrShowMainWindow.key, 'Control+F9')
  assert.equal(migrated.shortcuts.revealMainWindow, undefined)
})
