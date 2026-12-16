export const BROWSER_USE_GROUP_TITLE = 'browser-use'

/** MCP selection changes the automation target only, including during authentication. */
export function applyNewPageDefaults<T extends Record<string, unknown>>(params: T) {
  return { ...params, background: true }
}

export function applySelectPageDefaults<T extends Record<string, unknown>>(params: T) {
  return { ...params, bringToFront: false }
}
