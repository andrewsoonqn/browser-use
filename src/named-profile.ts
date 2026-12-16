import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'

export const PROFILE_NAME = 'general'

const LEGACY_PROFILE = 'pi-browser-use'

// Resolving command arguments alone must never move a live profile.
export function profileDirectory(root: string): string {
  return existsSync(join(root, LEGACY_PROFILE)) ? LEGACY_PROFILE : PROFILE_NAME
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
  // On macOS and Linux the lock can be a symlink to a host-pid string.
  return SINGLETON_FILES.some((file) => lstatSync(join(root, file), { throwIfNoEntry: false }))
}

interface LocalState {
  profile?: {
    last_used?: string
    info_cache?: Record<string, unknown>
    last_active_profiles?: string[]
    profiles_order?: string[]
  }
}

function moveProfile(root: string, source: string, state?: LocalState): void {
  const from = join(root, source)
  const target = join(root, PROFILE_NAME)
  if (!state) {
    renameSync(from, target)
    return
  }

  const profile = (state.profile ??= {})
  const cache = profile.info_cache
  if (cache && Object.hasOwn(cache, PROFILE_NAME)) {
    throw new Error(
      'The destination profile already has Chrome metadata. Refusing to merge profiles.'
    )
  }
  if (cache && Object.hasOwn(cache, source)) {
    const entry = cache[source]
    if (entry && typeof entry === 'object' && 'name' in entry && isGenericName(entry.name)) {
      entry.name = PROFILE_DISPLAY_NAME
    }
    cache[PROFILE_NAME] = entry
    delete cache[source]
  }
  profile.last_used = PROFILE_NAME
  for (const key of ['last_active_profiles', 'profiles_order'] as const) {
    if (profile[key]) {
      profile[key] = profile[key].map((item) => (item === source ? PROFILE_NAME : item))
    }
  }

  const path = join(root, 'Local State')
  const temp = path + '.browser-use-' + process.pid
  writeFileSync(temp, JSON.stringify(state), { flag: 'wx', mode: 0o600 })
  try {
    renameSync(from, target)
    try {
      renameSync(temp, path)
    } catch (error) {
      renameSync(target, from)
      throw error
    }
  } finally {
    rmSync(temp, { force: true })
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
 * legacy directory before falling back to a standard Chrome profile.
 * The caller must hold the profile lock and Chrome must be stopped.
 */
export function ensureNamedProfile(root: string): NamedProfile {
  const name = PROFILE_NAME
  const target = join(root, name)
  const legacy = join(root, LEGACY_PROFILE)
  if (existsSync(target)) {
    if (existsSync(legacy)) {
      throw new Error(`Both ${legacy} and ${target} exist. Refusing to merge profiles.`)
    }
    if (!isChromeRunningOn(root)) seedDisplayName(target)
    return { root, name, migratedFrom: null }
  }

  if (isChromeRunningOn(root)) {
    throw new Error(`Chrome is running on ${root}: refusing to migrate while the profile is live.`)
  }
  const path = join(root, 'Local State')
  const state: LocalState | undefined = existsSync(path)
    ? JSON.parse(readFileSync(path, 'utf8'))
    : undefined
  const lastUsed = state?.profile?.last_used
  const candidates = [LEGACY_PROFILE, lastUsed, 'Default', 'Profile 1']
  const source = candidates.find(
    (candidate) =>
      candidate &&
      candidate !== '.' &&
      candidate !== '..' &&
      !/[\\/]/.test(candidate) &&
      lstatSync(join(root, candidate), { throwIfNoEntry: false })?.isDirectory()
  )
  if (source) moveProfile(root, source, state)
  seedDisplayName(target)
  return { root, name, migratedFrom: source ?? null }
}
