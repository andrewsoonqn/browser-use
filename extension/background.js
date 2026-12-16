/**
 * Browser Use Existing-mode tab broker (spec sections 14-18).
 *
 * All agent-created tabs in the user's own Chrome must:
 *   1. open inactive (active: false — never focus the browser),
 *   2. live in a normal existing window (never a popup/devtools window),
 *   3. enter the group named exactly "browser-use",
 *   4. leave that group collapsed,
 *   5. never activate or focus any window as part of lookup/creation.
 *
 * Group IDs are valid for the current browser session only, so the group is
 * always queried by title and recreated when absent — never persisted.
 */

const BROWSER_USE_GROUP_TITLE = 'browser-use'

/**
 * Prefer the user's last-focused normal window without focusing anything.
 * Window lookup is read-only: never mark a window focused during lookup.
 */
async function getTargetNormalWindow() {
  const windows = await chrome.windows.getAll({ populate: false, windowTypes: ['normal'] })
  // getAll does not guarantee focus order; getLastFocused is the closest
  // signal, verified to be a normal window before use.
  let lastFocused = null
  try {
    lastFocused = await chrome.windows.getLastFocused({ populate: false })
  } catch {
    lastFocused = null
  }
  if (lastFocused && lastFocused.type === 'normal' && lastFocused.id !== undefined) {
    return lastFocused
  }
  const candidate = windows.find((w) => w.id !== undefined)
  if (candidate) return candidate
  // No normal window exists: create one. The new window keeps focus wherever
  // the OS puts it; we never move focus afterwards.
  return chrome.windows.create({ focused: false, type: 'normal' })
}

/**
 * Create one Browser Use tab: inactive, grouped, group collapsed afterwards so the
 * collapse state is deterministic even if the user expanded the group.
 */
async function openManagedTab(url) {
  const targetWindow = await getTargetNormalWindow()

  const tab = await chrome.tabs.create({
    windowId: targetWindow.id,
    url,
    active: false,
  })

  if (tab.id == null) {
    throw new Error('Chrome did not return a tab ID')
  }

  const groups = await chrome.tabGroups.query({
    title: BROWSER_USE_GROUP_TITLE,
    windowId: targetWindow.id,
  })

  let groupId
  if (groups.length > 0) {
    groupId = groups[0].id
    await chrome.tabs.group({ groupId, tabIds: [tab.id] })
  } else {
    groupId = await chrome.tabs.group({
      tabIds: [tab.id],
      createProperties: { windowId: targetWindow.id },
    })
  }

  await chrome.tabGroups.update(groupId, {
    title: BROWSER_USE_GROUP_TITLE,
    collapsed: true,
  })

  return tab
}

/**
 * Message contract for the ExistingSession handoff (spec section 18):
 *   { type: 'browser-use-open-tab', url, token? } -> { ok: true, tabId, windowId, token? }
 * The optional token lets Browser Use correlate the exact target without relying on
 * "first tab whose URL matches" (duplicate URLs are common).
 */
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (
    !message ||
    !['browser-use-open-tab', 'pi-open-tab'].includes(message.type) ||
    typeof message.url !== 'string'
  ) {
    return false
  }
  openManagedTab(message.url)
    .then((tab) =>
      sendResponse({
        ok: true,
        tabId: tab.id,
        windowId: tab.windowId,
        token: message.token ?? null,
      })
    )
    .catch((error) =>
      sendResponse({ ok: false, error: String(error && error.message ? error.message : error) })
    )
  // Poll now: a direct message means Browser Use is waiting on the bridge too.
  void pollBridgeOnce().catch(() => {})
  return true
})

/**
 * Loopback bridge poller: Browser Use's tab-bridge server queues open-tab requests
 * at GET /v1/pending and accepts per-token reports at POST /v1/complete.
 * The bridge URL override lives in local storage (default loopback port).
 */
const BRIDGE_DEFAULT_URL = 'http://127.0.0.1:31973'
let browserUseBridgeUrlOverride = null

try {
  chrome.storage?.local.get(['browserUseBridgeUrl', 'piBridgeUrl'], (stored) => {
    const url = stored?.browserUseBridgeUrl ?? stored?.piBridgeUrl
    if (typeof url === 'string' && url.length > 0) {
      browserUseBridgeUrlOverride = url
    }
  })
} catch {
  // Storage unavailable: the default loopback URL still applies.
}

async function pollBridgeOnce() {
  const base = browserUseBridgeUrlOverride ?? BRIDGE_DEFAULT_URL
  let pending
  try {
    const response = await fetch(`${base}/v1/pending`)
    if (!response.ok) return
    pending = await response.json()
  } catch {
    return // Bridge not running: stay quiet until the next poll.
  }
  const requests = Array.isArray(pending?.requests) ? pending.requests : []
  for (const request of requests) {
    if (!request || typeof request.url !== 'string' || typeof request.token !== 'string') continue
    try {
      const tab = await openManagedTab(request.url)
      await fetch(`${base}/v1/complete`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token: request.token, tabId: tab.id, windowId: tab.windowId }),
      })
    } catch (error) {
      try {
        await fetch(`${base}/v1/complete`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            token: request.token,
            error: String(error && error.message ? error.message : error),
          }),
        })
      } catch {
        // The completion report is best-effort; Browser Use times out and fails
        // clearly rather than opening an unmanaged tab.
      }
    }
  }
}

/**
 * MV3 service workers are short-lived, and a persistent timer can keep Chrome
 * alive after the user closes its windows. Use an alarm instead: it wakes a
 * suspended worker without holding the browser open, and guarantees a poll at
 * least every minute (safe floor for the alarm cadence). Re-created on every
 * startup since alarm persistence across restarts is not guaranteed.
 */
const BRIDGE_ALARM = 'browser-use-bridge-poll'
try {
  chrome.alarms?.create(BRIDGE_ALARM, { periodInMinutes: 1 })
  chrome.alarms?.onAlarm.addListener((alarm) => {
    if (alarm && alarm.name === BRIDGE_ALARM) void pollBridgeOnce().catch(() => {})
  })
} catch {
  // Alarms unavailable: the interval poll remains the only trigger.
}
