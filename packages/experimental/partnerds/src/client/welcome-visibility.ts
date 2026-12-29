/**
 * Visibility policy for the Partnerds welcome screen.
 *
 * Switch {@link WELCOME_DISPLAY_MODE} from `'always'` to `'first-launch-only'`
 * when ready to show the welcome screen only on a user's first launch.
 */

/** Whether the welcome screen opens on every launch or only until dismissed once. */
export type WelcomeDisplayMode = 'always' | 'first-launch-only'

/**
 * Active welcome screen launch mode.
 * - `'always'`: opens immediately on every launch for live preview and iteration.
 * - `'first-launch-only'`: opens automatically only when the persisted-seen record is absent.
 */
export const WELCOME_DISPLAY_MODE: WelcomeDisplayMode = 'always'

/** Browser storage key recording that a user has dismissed the welcome screen. */
export const WELCOME_SEEN_STORAGE_KEY = 'partnerds.welcome.seen.v1'

/** Minimal storage interface for reading and writing the persisted-seen marker. */
export interface WelcomeSeenStorage {
  /** Read a persisted value by key. */
  getItem(key: string): string | null
  /** Store a persisted value by key. */
  setItem(key: string, value: string): void
}

function defaultSeenStorage(): WelcomeSeenStorage | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null
  } catch {
    // Non-persistent or restricted WebViews may disallow localStorage access.
    return null
  }
}

/**
 * Read whether the user has previously dismissed the welcome screen.
 * @param storage - Backing storage, defaulting to `window.localStorage` when available.
 * @returns `true` when the persisted-seen marker is present.
 */
export function hasSeenWelcome(storage: WelcomeSeenStorage | null = defaultSeenStorage()): boolean {
  if (storage === null) return false
  try {
    return storage.getItem(WELCOME_SEEN_STORAGE_KEY) === '1'
  } catch {
    // Ignore storage read errors in restricted WebViews and fall back to unseen.
    return false
  }
}

/**
 * Record that the user has seen and dismissed the welcome screen.
 * @param storage - Backing storage, defaulting to `window.localStorage` when available.
 */
export function markWelcomeSeen(storage: WelcomeSeenStorage | null = defaultSeenStorage()): void {
  if (storage === null) return
  try {
    storage.setItem(WELCOME_SEEN_STORAGE_KEY, '1')
  } catch {
    // Ignore storage quota or restriction errors; dismissal still proceeds in memory.
  }
}

/**
 * Decide whether the welcome screen should open automatically when the workspace mounts.
 * @param mode - Launch visibility policy; defaults to {@link WELCOME_DISPLAY_MODE}.
 * @param storage - Persisted-seen storage checked in `'first-launch-only'` mode.
 * @returns `true` when the welcome screen should open on launch.
 */
export function shouldShowWelcomeOnLaunch(
  mode: WelcomeDisplayMode = WELCOME_DISPLAY_MODE,
  storage: WelcomeSeenStorage | null = defaultSeenStorage(),
): boolean {
  if (mode === 'always') return true
  return !hasSeenWelcome(storage)
}
