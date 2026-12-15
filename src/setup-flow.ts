/**
 * Persistent bootstrap and reauthentication flows (spec sections 3 and 7).
 *
 * Bootstrap (first run): launch a real headed Chrome on the Pi profile with
 * no MCP/Puppeteer/CDP — an ordinary manually launched browser. The user
 * signs into Chrome/Google and any sites, completes 2FA/passkeys/SSO, then
 * closes the window. Close means SETUP_HEADFUL → READY; it initializes the
 * *profile*, it does not prove every site is authenticated (auth stays
 * site-specific, verified by skill-level verifiers).
 *
 * Reauthentication: when a skill raises BrowserAuthRequired, shut the
 * headless backend down cleanly, then reauth in one of two variants:
 * - Variant B (default): Pi-owned headed Chrome *with* CDP, so Pi can
 *   navigate to the login page before handing control to the user.
 * - Variant A (fallback): plain headed Chrome with no MCP/CDP, for login
 *   providers that reject instrumented browsers.
 * Afterwards the backend restarts headless and automation resumes.
 *
 * Launchers are injectable so the orchestration is unit-testable.
 */

import { launchSetupBrowser } from './chrome-launcher.js'
import { ensureNamedProfile, profileDirectory } from './named-profile.js'
import type { PersistentBackend } from './persistent-backend.js'
import { markBootstrapped } from './persistent-store.js'
import { DEFAULT_PROFILE_DIR } from './config.js'

import { correlateNewPage, parseMcpPageList } from './existing-flow.js'

export interface SetupFlowEvents {
  /** Human-facing instruction shown before the setup window opens. */
  onSetupNeeded?: (message: string) => void
  /** Fired when the setup browser exits and the profile is marked ready. */
  onSetupComplete?: (profileDir: string) => void
  onReauthNeeded?: (message: string) => void
  onReauthComplete?: (profileDir: string) => void
}

export const SETUP_INSTRUCTIONS = [
  'Set up Browser Use',
  '',
  'Sign into Google and any websites you want to use with this profile.',
  "When you're finished, close the setup window.",
].join('\n')

export function verificationUrl(value?: string): string {
  if (!value || !URL.canParse(value) || !/^https?:\/\//i.test(value)) {
    throw new Error('Supply an HTTP or HTTPS URL for verification.')
  }
  return new URL(value).href
}

export async function openVerificationPage(
  url: string,
  call: (
    name: string,
    params: Record<string, unknown>
  ) => Promise<{ isError?: boolean; content?: Array<{ text?: string }> }>,
  existingPageId?: number
) {
  const target = verificationUrl(url)
  async function checked(name: string, params: Record<string, unknown> = {}) {
    const result = await call(name, params)
    if (result.isError) throw new Error(`Browser verification failed during ${name}.`)
    return result
  }
  let pageId = existingPageId
  if (pageId === undefined) {
    const before = parseMcpPageList(await checked('list_pages'))
    const opened = parseMcpPageList(await checked('new_page', { url: target, background: false }))
    pageId = correlateNewPage(before, opened)
    if (pageId === undefined) throw new Error('Could not identify the new verification tab.')
  }
  await checked('select_page', { pageId, bringToFront: true })
  const result = await checked('list_pages')
  const pages = parseMcpPageList(result)
  const selected = result.content
    ?.map((c) => c.text)
    .join('\n')
    .match(/^\s*(\d+):[^\n]*\[selected\]\s*$/m)
  if (selected && Number(selected[1]) !== pageId)
    throw new Error('The verification tab was not selected.')
  const page = pages.find((p) => p.pageId === pageId)
  if (!page?.url || !/^https?:\/\//i.test(page.url) || !URL.canParse(page.url)) {
    throw new Error('The verification tab did not load a web page.')
  }
  return { ...page, url: page.url }
}

/**
 * First-run bootstrap. Holds no locks itself — the caller (browser_setup
 * tool) must ensure no backend is running on the profile. Resolves with the
 * window exit code after marking the profile initialized.
 */
export async function runBootstrap(
  options: {
    profileDir?: string
    executablePath?: string
    chromeArgs?: string[]
    signal?: AbortSignal
    launch?: (options: {
      userDataDir: string
      profileDirectory?: string
      executablePath?: string
      chromeArgs?: string[]
      signal?: AbortSignal
    }) => Promise<number | null>
  },
  events?: SetupFlowEvents
): Promise<number | null> {
  options.signal?.throwIfAborted()
  const profileDir = options.profileDir ?? DEFAULT_PROFILE_DIR
  events?.onSetupNeeded?.(SETUP_INSTRUCTIONS)
  // Same named identity automation uses: sign in here, automate there.
  const profile = ensureNamedProfile(profileDir)
  const launch = options.launch ?? launchSetupBrowser
  const code = await launch({
    userDataDir: profileDir,
    profileDirectory: profile.name,
    executablePath: options.executablePath,
    chromeArgs: options.chromeArgs,
    signal: options.signal,
  })
  options.signal?.throwIfAborted()
  if (code !== 0) throw new Error(`Browser setup did not complete successfully (exit ${code}).`)
  markBootstrapped(profileDir)
  events?.onSetupComplete?.(profileDir)
  return code
}

export async function runPlainReauth(options: {
  profileDir: string
  url: string
  signal?: AbortSignal
  executablePath?: string
  chromeArgs?: string[]
  launchPlain?: typeof launchSetupBrowser
  events?: SetupFlowEvents
}): Promise<string> {
  options.signal?.throwIfAborted()
  const url = verificationUrl(options.url)
  const launch = options.launchPlain ?? launchSetupBrowser
  options.events?.onReauthNeeded?.(
    `Complete verification for ${new URL(url).origin} in Chrome and close the window.`
  )
  let focusFailed = false
  const code = await launch({
    onFocusFailure: () => {
      focusFailed = true
    },
    userDataDir: options.profileDir,
    profileDirectory: profileDirectory(options.profileDir),
    url,
    executablePath: options.executablePath,
    chromeArgs: options.chromeArgs,
    signal: options.signal,
  })
  options.signal?.throwIfAborted()
  if (code !== 0)
    throw new Error(`Browser verification did not complete successfully (exit ${code}).`)
  if (focusFailed)
    throw new Error(
      'Chrome could not be brought forward for verification. Check sign-in status manually.'
    )
  options.events?.onReauthComplete?.(options.profileDir)
  return 'The plain browser closed. Check sign-in status before continuing.'
}

/**
 * Resume headless automation after reauth: restart the backend headless.
 * Returns true when the backend reports running afterwards.
 */
export async function resumeHeadless(backend: PersistentBackend): Promise<boolean> {
  await backend.restart(false)
  return backend.running()
}
