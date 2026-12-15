import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export const PROFILE_NAME = 'general'

// Keep existing sessions accessible to older clients using the same profile.
export function profileDirectory(root: string): string {
  return existsSync(join(root, 'pi-browser-use')) ? 'pi-browser-use' : PROFILE_NAME
}

/** Human-visible name in Chrome's profile menu/picker. */
export const PROFILE_DISPLAY_NAME = 'General'

/** Generic Chrome-assigned names worth replacing with ours. */
const GENERIC_PROFILE_NAMES = [/^Pi Browser$/i, /^person \d+$/i, /^your chrome$/i, /^default$/i]

function isGenericName(name: unknown): boolean {
  if (typeof name !== 'string' || name.trim().length === 0) return true
  return GENERIC_PROFILE_NAMES.some((pattern) => pattern.test(name.trim()))
}

/**
 * Stamp the display name on a profile directory's Preferences (best effort,
 * Chrome stopped only). Fresh directories get a minimal Preferences file
 * that Chrome backfills on launch; custom user-chosen names are preserved.
 */
export function seedDisplayName(profileDir: string): boolean {
  try {
    mkdirSync(profileDir, { recursive: true })
  } catch {
    return false
  }
  const path = join(profileDir, 'Preferences')
  try {
    const raw = readFileSync(path, 'utf8')
    const prefs = JSON.parse(raw) as { profile?: Record<string, unknown> }
    const current = (prefs.profile ?? {}).name
    if (!isGenericName(current)) return false
    prefs.profile = { ...prefs.profile, name: PROFILE_DISPLAY_NAME }
    writeFileSync(path, JSON.stringify(prefs))
    return true
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return false
    try {
      writeFileSync(path, JSON.stringify({ profile: { name: PROFILE_DISPLAY_NAME } }))
      return true
    } catch {
      return false
    }
  }
}

/** Chrome singleton markers: present while any Chrome holds the root. */
const SINGLETON_FILES = ['SingletonSocket', 'SingletonLock', 'SingletonCookie']

/** True when an external Chrome currently holds this user-data-dir root. */
export function isChromeRunningOn(root: string): boolean {
  return SINGLETON_FILES.some((file) => existsSync(join(root, file)))
}

function readLastUsed(root: string): string | undefined {
  try {
    const state = JSON.parse(readFileSync(join(root, 'Local State'), 'utf8')) as {
      profile?: { last_used?: unknown }
    }
    const lastUsed = state.profile?.last_used
    return typeof lastUsed === 'string' && lastUsed.length > 0 ? lastUsed : undefined
  } catch {
    return undefined
  }
}

function writeLastUsed(root: string, name: string): void {
  const path = join(root, 'Local State')
  try {
    const raw = readFileSync(path, 'utf8')
    const state = JSON.parse(raw) as { profile?: Record<string, unknown> }
    state.profile = { ...state.profile, last_used: name }
    writeFileSync(path, JSON.stringify(state))
  } catch {
    // Best effort: the explicit launch flag decides anyway.
  }
}

export interface NamedProfile {
  /** user-data-dir root (unchanged). */
  root: string
  /** Profile directory name to pass as --profile-directory. */
  name: string
  /** Legacy directory migrated, if any. */
  migratedFrom: string | null
}

/**
 * Ensure the managed directory is the live profile. Migrates the current
 * legacy directory (last_used, else Default, else Profile 1) exactly once.
 * The caller must hold the profile lock and Chrome must be stopped.
 */
export function ensureNamedProfile(root: string): NamedProfile {
  const name = profileDirectory(root)
  const target = join(root, name)
  if (existsSync(target)) {
    seedDisplayName(target)
    return { root, name, migratedFrom: null }
  }

  const candidates = [readLastUsed(root), 'Default', 'Profile 1'].filter(
    (candidate): candidate is string => typeof candidate === 'string'
  )
  const source = candidates.find((candidate) => existsSync(join(root, candidate)))

  if (!source) {
    // Fresh root: seed the name now before Chrome starts.
    seedDisplayName(target)
    return { root, name, migratedFrom: null }
  }
  if (isChromeRunningOn(root)) {
    throw new Error(
      `Chrome is running on ${root}: refusing to migrate ${source} to ${name} while the profile is live.`
    )
  }
  renameSync(join(root, source), target)
  writeLastUsed(root, name)
  seedDisplayName(target)
  return { root, name, migratedFrom: source }
}
