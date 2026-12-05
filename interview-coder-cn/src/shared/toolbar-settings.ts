export const DEFAULT_TOOLBAR_HIDE_SECONDS = 5
// Node timers only support delays up to a signed 32-bit millisecond count.
export const MAX_TOOLBAR_HIDE_SECONDS = Math.floor(2_147_483_647 / 1000)

export function normalizeToolbarHideSeconds(seconds: unknown): number {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds)) return DEFAULT_TOOLBAR_HIDE_SECONDS
  return Math.min(MAX_TOOLBAR_HIDE_SECONDS, Math.max(1, Math.round(seconds)))
}
