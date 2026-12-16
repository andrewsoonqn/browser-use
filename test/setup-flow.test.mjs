import { describe, it, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  runBootstrap,
  runPlainReauth,
  openVerificationPage,
  resumeHeadless,
  SETUP_INSTRUCTIONS,
} from '../dist/setup-flow.js'
import { loadPersistentMetadata } from '../dist/persistent-store.js'

describe('runBootstrap', () => {
  let dir
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'browser-bootstrap-'))
  })
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
    rmSync(`${dir}.meta.json`, { force: true })
  })

  it('shows setup instructions, waits for close, then marks READY', async () => {
    const seen = []
    const code = await runBootstrap(
      {
        profileDir: dir,
        launch: async (options) => {
          seen.push(options)
          return 0
        },
      },
      { onSetupNeeded: (message) => seen.push(message) }
    )
    assert.equal(code, 0)
    assert.ok(seen.some((m) => typeof m === 'string' && m.includes('Set up Browser Use')))
    assert.equal(seen[1].userDataDir, dir)
    assert.equal(loadPersistentMetadata(dir).initialized, true)
  })

  it('SETUP_INSTRUCTIONS never asks for passwords in chat', () => {
    assert.ok(!/password/i.test(SETUP_INSTRUCTIONS))
  })
})

function makeBackend(profileDir) {
  return {
    restarts: [],
    profileDir: () => profileDir,
    restart: async function (headed) {
      this.restarts.push(headed)
      return {}
    },
    running: () => true,
  }
}

function browser(destination, fail) {
  const calls = []
  const call = async (name, args) => {
    calls.push([name, args])
    if (name === fail) return { isError: true }
    const text =
      calls.length === 1
        ? '1: about:blank [selected]'
        : '1: about:blank [selected]\n2: ' + destination
    return { content: [{ type: 'text', text }] }
  }
  return { calls, call }
}

describe('verification handoff', () => {
  const url = 'https://example.test/security-info'
  it('checks the new page after a redirect without touching foreground selection', async () => {
    const { calls, call } = browser('https://login.example.test/verify')
    await openVerificationPage(url, call)
    assert.deepEqual(calls[1], ['new_page', { url, background: true }])
    assert.ok(!calls.some(([name]) => name === 'select_page'))
    assert.equal(calls.at(-1)[0], 'list_pages')
  })

  for (const failure of ['about:blank', 'chrome://new-tab-page/', 'new_page', 'list_pages']) {
    it('rejects a false handoff on ' + failure, async () => {
      const { call } = browser(failure.includes(':') ? failure : url, failure)
      await assert.rejects(openVerificationPage(url, call), /verification/i)
    })
  }

  it('rejects unsafe launch arguments before opening a window', async () => {
    for (const target of ['--disable-web-security', 'file:///tmp/test', 'this page']) {
      await assert.rejects(
        runPlainReauth({ profileDir: '/tmp/test', url: target, launchPlain: async () => 0 }),
        /HTTP/
      )
    }
  })

  it('plain variant opens a dependency-free window and waits for close', async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'browser-reauth-'))
    t.after(() => rmSync(dir, { recursive: true, force: true }))
    mkdirSync(join(dir, 'pi-browser-use'))
    writeFileSync(join(dir, 'pi-browser-use', 'Cookies'), 'saved')
    const backend = makeBackend(dir)
    let launched = 0
    const message = await runPlainReauth({
      profileDir: backend.profileDir(),
      url: 'https://example.com/',

      launchPlain: async (options) => {
        launched += 1
        assert.equal(options.userDataDir, dir)
        assert.equal(options.profileDirectory, 'general')
        assert.equal(readFileSync(join(dir, options.profileDirectory, 'Cookies'), 'utf8'), 'saved')
        assert.equal(options.url, 'https://example.com/')
        return 0
      },
    })
    assert.equal(launched, 1)
    assert.deepEqual(backend.restarts, [])
    assert.ok(message.includes('plain'))
  })
})

describe('resumeHeadless', () => {
  it('restarts headless and reports running state', async () => {
    const restarts = []
    const backend = {
      restart: async (headed) => {
        restarts.push(headed)
      },
      running: () => true,
    }
    assert.equal(await resumeHeadless(backend), true)
    assert.deepEqual(restarts, [false])
  })
})

it('cancelled or failed bootstrap never marks a profile initialized', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'browser-setup-failure-'))
  const profile = join(dir, 'profile')
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  await assert.rejects(
    runBootstrap({ profileDir: profile, launch: async () => 1 }),
    /did not complete/
  )
  assert.equal(loadPersistentMetadata(profile).initialized, false)
  const controller = new AbortController()
  await assert.rejects(
    runBootstrap({
      profileDir: profile,
      signal: controller.signal,
      launch: async ({ signal }) => {
        assert.equal(signal, controller.signal)
        controller.abort(new Error('setup cancelled'))
        return 0
      },
    }),
    /setup cancelled/
  )
  assert.equal(loadPersistentMetadata(profile).initialized, false)
})

it('plain reauth keeps explicit Chrome settings and does not report failed verification as complete', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'browser-reauth-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const controller = new AbortController()
  let completed = false
  await assert.rejects(
    runPlainReauth({
      profileDir: dir,
      url: 'https://example.test/',

      executablePath: '/tmp/custom-chrome',
      chromeArgs: ['--disable-gpu'],
      signal: controller.signal,
      launchPlain: async (options) => {
        assert.equal(options.executablePath, '/tmp/custom-chrome')
        assert.deepEqual(options.chromeArgs, ['--disable-gpu'])
        assert.equal(options.signal, controller.signal)
        return 1
      },
      events: {
        onReauthComplete: () => {
          completed = true
        },
      },
    }),
    /did not complete/
  )
  assert.equal(completed, false)
})
