/** Settings → General item for viewing installed version, checking GitHub releases, and toggling automatic checks. */
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import type { SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { UpdateSnapshot } from './update-store.ts'
import css from './AppUpdates.module.css'

/** Host-backed update controller injected into {@link AppUpdates}. */
export interface AppUpdatesInjected {
  hooks: {
    /** Observable update state bound as `useUpdate`. */
    update: SnapshotStore<UpdateSnapshot>
  }
  /** Run a manual update check (`force = true`). */
  checkNow: () => Promise<void>
  /** Persist the automatic startup check preference. */
  setAutoCheck: (enabled: boolean) => void
}

/** Full slot props for {@link AppUpdates}. */
export type AppUpdatesProps =
  PropsRuntime<'settings.general.item'> & PropsLocale<'partnerds'> & InjectFace<AppUpdatesInjected>

/**
 * Render the App updates row inside Settings → General when update checking is configured on the Host.
 * @param props - Composed slot props, locale dictionary, and update state callbacks.
 * @returns The App updates row, or null when update checks are disabled in this build.
 */
export function AppUpdates({ useUpdate, checkNow, setAutoCheck, t }: AppUpdatesProps) {
  const state = useUpdate(snapshot => snapshot)
  if (!state.enabled) return null

  const updateReady = state.status === 'update-available' && state.latestVersion !== null && state.downloadUrl !== null

  return (
    <section className={css.section} aria-label={t('updatesTitle')}>
      <div className={css.header}>
        <div className={css.headingText}>
          <h3 className={css.title}>{t('updatesTitle')}</h3>
          <p className={css.version}>
            <span>{t('updatesInstalledVersion')}</span>{' '}
            <strong>{t('updatesVersionTag', { version: state.currentVersion })}</strong>
          </p>
        </div>
        <div className={css.actions}>
          {updateReady && state.downloadUrl !== null && (
            <a
              className={css.downloadLink}
              href={state.downloadUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              {t('updateDownloadAction')}
            </a>
          )}
          <Button
            variant="outline"
            size="sm"
            disabled={state.checking}
            onClick={() => { void checkNow() }}
          >
            {t(state.checking ? 'updatesChecking' : 'updatesCheckAction')}
          </Button>
        </div>
      </div>

      <div className={css.statusRow} role="status" aria-live="polite">
        {state.checking ? (
          <span className={css.statusMuted}>{t('updatesChecking')}</span>
        ) : updateReady && state.latestVersion !== null ? (
          <span className={css.statusAvailable}>
            <span className={css.dot} aria-hidden="true" />
            {t('updateBannerText', { version: state.latestVersion })}
          </span>
        ) : state.status === 'up-to-date' ? (
          <span className={css.statusCurrent}>
            <span className={css.dot} aria-hidden="true" />
            {t('updatesUpToDate')}
          </span>
        ) : state.status === 'error' ? (
          <span className={css.statusError} role="alert">{t('updatesOfflineError')}</span>
        ) : null}
      </div>

      <label className={css.toggleRow}>
        <input
          type="checkbox"
          className={css.checkbox}
          checked={state.autoCheck}
          onChange={(event) => { setAutoCheck(event.currentTarget.checked) }}
        />
        <span>{t('updatesAutoCheckLabel')}</span>
      </label>
    </section>
  )
}
