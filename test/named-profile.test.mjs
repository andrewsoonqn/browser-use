import { describe, it, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ensureNamedProfile, isChromeRunningOn, PROFILE_NAME } from '../dist/named-profile.js'

describe('named profile', () => {
  let dir
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'pi-named-'))
  })
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  it('names the profile general', () => {
    assert.equal(PROFILE_NAME, 'general')
  })

  it('is a no-op on a fresh root (Chrome creates it via flag)', () => {
    const result = ensureNamedProfile(dir)
    assert.equal(result.name, PROFILE_NAME)
    assert.equal(result.migratedFrom, null)
  })

  it('preserves legacy sessions and replaces the old display name', () => {
    const legacy = join(dir, 'pi-browser-use')
    mkdirSync(legacy)
    writeFileSync(join(legacy, 'Cookies'), 'saved')
    writeFileSync(join(legacy, 'Preferences'), JSON.stringify({ profile: { name: 'Pi Browser' } }))
    const profile = ensureNamedProfile(dir)
    assert.equal(profile.name, 'pi-browser-use')
    assert.equal(readFileSync(join(dir, profile.name, 'Cookies'), 'utf8'), 'saved')
    assert.equal(
      JSON.parse(readFileSync(join(legacy, 'Preferences'), 'utf8')).profile.name,
      'General'
    )
  })

  it('migrates a legacy Default directory', async () => {
    const fs = await import('node:fs')
    mkdirSync(join(dir, 'Default'))
    writeFileSync(join(dir, 'Default', 'Cookies'), 'x')
    const result = ensureNamedProfile(dir)
    assert.equal(result.migratedFrom, 'Default')
    assert.ok(fs.existsSync(join(dir, 'general', 'Cookies')))
    assert.ok(!fs.existsSync(join(dir, 'Default')))
  })

  it('migrates Profile 1 when Default is absent', async () => {
    const fs = await import('node:fs')
    mkdirSync(join(dir, 'Profile 1'))
    writeFileSync(join(dir, 'Profile 1', 'Cookies'), 'x')
    const result = ensureNamedProfile(dir)
    assert.equal(result.migratedFrom, 'Profile 1')
    assert.ok(fs.existsSync(join(dir, 'general', 'Cookies')))
    assert.ok(!fs.existsSync(join(dir, 'Profile 1')))
  })

  it('prefers the last_used profile when several exist', async () => {
    const fs = await import('node:fs')
    mkdirSync(join(dir, 'Default'))
    mkdirSync(join(dir, 'Profile 1'))
    writeFileSync(join(dir, 'Local State'), JSON.stringify({ profile: { last_used: 'Profile 1' } }))
    const result = ensureNamedProfile(dir)
    assert.equal(result.migratedFrom, 'Profile 1')
    assert.ok(fs.existsSync(join(dir, 'general')))
    assert.ok(fs.existsSync(join(dir, 'Default')))
  })

  it('refuses to migrate while an external Chrome holds the root', async () => {
    mkdirSync(join(dir, 'Default'))
    writeFileSync(join(dir, 'SingletonSocket'), 'x')
    assert.equal(isChromeRunningOn(dir), true)
    assert.throws(() => ensureNamedProfile(dir), /refusing to migrate/)
  })

  it('isChromeRunningOn is false for a quiet root', () => {
    assert.equal(isChromeRunningOn(dir), false)
  })
})

describe('seedDisplayName', () => {
  let dir
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'pi-seed-'))
  })
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  it('seeds a fresh profile directory with the General name', async () => {
    const { seedDisplayName, PROFILE_DISPLAY_NAME } = await import('../dist/named-profile.js')
    const target = join(dir, 'general')
    assert.equal(seedDisplayName(target), true)
    const prefs = JSON.parse(readFileSync(join(target, 'Preferences'), 'utf8'))
    assert.equal(prefs.profile.name, PROFILE_DISPLAY_NAME)
  })

  it('replaces generic Chrome-assigned names', async () => {
    const { seedDisplayName, PROFILE_DISPLAY_NAME } = await import('../dist/named-profile.js')
    const target = join(dir, 'general')
    mkdirSync(target, { recursive: true })
    for (const generic of ['Person 1', 'Your Chrome', '']) {
      writeFileSync(join(target, 'Preferences'), JSON.stringify({ profile: { name: generic } }))
      assert.equal(seedDisplayName(target), true)
      const prefs = JSON.parse(readFileSync(join(target, 'Preferences'), 'utf8'))
      assert.equal(prefs.profile.name, PROFILE_DISPLAY_NAME)
    }
  })

  it('preserves a custom user-chosen name', async () => {
    const { seedDisplayName } = await import('../dist/named-profile.js')
    const target = join(dir, 'general')
    mkdirSync(target, { recursive: true })
    writeFileSync(join(target, 'Preferences'), JSON.stringify({ profile: { name: 'Work' } }))
    assert.equal(seedDisplayName(target), false)
    const prefs = JSON.parse(readFileSync(join(target, 'Preferences'), 'utf8'))
    assert.equal(prefs.profile.name, 'Work')
  })

  it('leaves corrupt Preferences alone', async () => {
    const { seedDisplayName } = await import('../dist/named-profile.js')
    const target = join(dir, 'general')
    mkdirSync(target, { recursive: true })
    writeFileSync(join(target, 'Preferences'), 'not-json{{{')
    assert.equal(seedDisplayName(target), false)
  })
})
