/** Shared client state for automatic and manual GitHub Release update checks. */
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { z } from 'zod'

/** Browser storage key remembering whether automatic startup update checks are enabled (`'0'` = off). */
export const AUTO_UPDATE_STORAGE_KEY = 'partnerds.updates.autoCheck.v1'

/** Browser storage key remembering which newer version banner the user dismissed. */
export const DISMISSED_UPDATE_STORAGE_KEY = 'partnerds.updates.dismissedVersion.v1'

/** Minimal storage surface for reading and persisting update preferences. */
export interface UpdatePreferenceStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

/** Reactive client snapshot shared by the top update banner and Settings → General card. */
export interface UpdateSnapshot {
  enabled: boolean
  currentVersion: string
  autoCheck: boolean
  checking: boolean
  status: 'idle' | 'up-to-date' | 'update-available' | 'error'
  latestVersion: string | null
  downloadUrl: string | null
  releaseUrl: string | null
  publishedAt: string | null
  dismissedVersion: string | null
}

const updateResultSchema = z.object({
  enabled: z.boolean(),
  currentVersion: z.string(),
  status: z.enum(['disabled', 'up-to-date', 'update-available', 'error']),
  latestVersion: z.string().nullable(),
  downloadUrl: z.string().nullable(),
  releaseUrl: z.string().nullable(),
  publishedAt: z.string().nullable(),
  checkedAt: z.string().nullable(),
  error: z.string().nullable(),
})

function defaultStorage(): UpdatePreferenceStorage | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null
  } catch {
    // Restricted WebViews may disallow localStorage access.
    return null
  }
}

function readAutoCheck(storage: UpdatePreferenceStorage | null): boolean {
  if (storage === null) return true
  try {
    return storage.getItem(AUTO_UPDATE_STORAGE_KEY) !== '0'
  } catch {
    return true
  }
}

function readDismissedVersion(storage: UpdatePreferenceStorage | null): string | null {
  if (storage === null) return null
  try {
    const value = storage.getItem(DISMISSED_UPDATE_STORAGE_KEY)
    return value && value.trim().length > 0 ? value.trim() : null
  } catch {
    return null
  }
}

/** Manage automatic startup checks, manual Settings checks, and per-version banner dismissal. */
export class UpdateStore {
  /** Stable observable consumed by the renderer's selector hooks. */
  readonly snapshot: ReturnType<typeof createSnapshotStore<UpdateSnapshot>>
  private readonly storage: UpdatePreferenceStorage | null
  private autoChecked = false
  private disposed = false

  /**
   * @param runCheck - Remote RPC invoker returning serialized {@link UpdateCheckResult} JSON.
   * @param storage - Optional storage implementation; defaults to `window.localStorage`.
   */
  constructor(
    private readonly runCheck: (force: boolean) => Promise<string>,
    storage: UpdatePreferenceStorage | null = defaultStorage(),
  ) {
    this.storage = storage
    this.snapshot = createSnapshotStore<UpdateSnapshot>({
      enabled: false,
      currentVersion: '0.0.0',
      autoCheck: readAutoCheck(storage),
      checking: false,
      status: 'idle',
      latestVersion: null,
      downloadUrl: null,
      releaseUrl: null,
      publishedAt: null,
      dismissedVersion: readDismissedVersion(storage),
    })
  }

  /** Stop publishing updates after plugin unmount. */
  dispose(): void {
    this.disposed = true
  }

  private isDisposed(): boolean {
    return this.disposed
  }

  /**
   * Apply host capability metadata from `plan()` and run one silent startup check when enabled and opted in.
   * @param info - Static update-check config summary from the host.
   */
  syncConfig(info: { enabled: boolean; currentVersion: string } | undefined): void {
    if (this.isDisposed() || info === undefined) return
    this.snapshot.set({
      ...this.snapshot.getSnapshot(),
      enabled: info.enabled,
      currentVersion: info.currentVersion,
    })
    if (info.enabled && this.snapshot.getSnapshot().autoCheck && !this.autoChecked) {
      this.autoChecked = true
      void this.check(false)
    }
  }

  /**
   * Run a release check against the Host RPC.
   * Automatic checks (`force = false`) fail silently on network errors; manual checks (`force = true`) surface an offline message.
   * @param force - When true, bypasses host session cache and surfaces errors in Settings.
   */
  async check(force: boolean): Promise<void> {
    if (this.isDisposed()) return
    const before = this.snapshot.getSnapshot()
    if (!before.enabled) return
    this.snapshot.set({ ...before, checking: true })
    try {
      const raw = await this.runCheck(force)
      if (this.isDisposed()) return
      const parsed = updateResultSchema.parse(JSON.parse(raw))
      const current = this.snapshot.getSnapshot()
      if (!parsed.enabled || parsed.status === 'disabled') {
        this.snapshot.set({ ...current, enabled: false, checking: false, status: 'idle' })
        return
      }
      if (parsed.status === 'error') {
        this.snapshot.set({
          ...current,
          checking: false,
          status: force ? 'error' : current.status === 'update-available' ? 'update-available' : 'idle',
        })
        return
      }
      this.snapshot.set({
        ...current,
        enabled: true,
        currentVersion: parsed.currentVersion,
        checking: false,
        status: parsed.status,
        latestVersion: parsed.latestVersion,
        downloadUrl: parsed.downloadUrl,
        releaseUrl: parsed.releaseUrl,
        publishedAt: parsed.publishedAt,
      })
    } catch {
      if (this.isDisposed()) return
      const current = this.snapshot.getSnapshot()
      this.snapshot.set({
        ...current,
        checking: false,
        status: force ? 'error' : current.status === 'update-available' ? 'update-available' : 'idle',
      })
    }
  }

  /**
   * Toggle whether Partnerds checks for updates automatically when opened.
   * @param enabled - True to check automatically on launch; false to check only manually.
   */
  setAutoCheck(enabled: boolean): void {
    try {
      this.storage?.setItem(AUTO_UPDATE_STORAGE_KEY, enabled ? '1' : '0')
    } catch {
      // Restricted WebViews may disallow localStorage writes.
    }
    this.snapshot.set({ ...this.snapshot.getSnapshot(), autoCheck: enabled })
  }

  /** Dismiss the top update banner for the currently advertised version until an even newer release appears. */
  dismiss(): void {
    const current = this.snapshot.getSnapshot()
    if (current.latestVersion === null) return
    try {
      this.storage?.setItem(DISMISSED_UPDATE_STORAGE_KEY, current.latestVersion)
    } catch {
      // Restricted WebViews may disallow localStorage writes.
    }
    this.snapshot.set({ ...current, dismissedVersion: current.latestVersion })
  }
}
