/**
 * Partnerds welcome screen ported from Partnerds Playground: a two-step modal
 * with a product introduction step followed by an AI connection step offering
 * provider API-key entry, local models through Settings -> Models, and the
 * built-in Augure AI option marked as coming soon.
 */
import { useEffect, useId, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { Modal } from '@deepseek-ai/dsh-client-ui-primitives'
import { partnerdsLockup } from './brand-assets.ts'
import type { PartnerdsKey } from './locales.ts'
import { builtInProviderLogo } from './welcome-assets.ts'
import styles from './PartnerdsWelcome.module.css'

/** Printable ASCII without spaces; mirrors the client API-key charset rule. */
const LEGAL_API_KEY = /^[\x21-\x7E]+$/

/** Heuristic rejecting pasted `NAME=value` environment assignments. */
const ENV_LINE = /^[A-Z][A-Z0-9_]*=[^=]/

/** Offered API-key provider routes in Playground display order. */
export const WELCOME_KEY_PROVIDERS: ReadonlyArray<{ id: string; labelKey: PartnerdsKey }> = [
  { id: 'openai', labelKey: 'welcomeProviderOpenai' },
  { id: 'anthropic', labelKey: 'welcomeProviderAnthropic' },
  { id: 'google', labelKey: 'welcomeProviderGoogle' },
  { id: 'deepseek-official', labelKey: 'welcomeProviderDeepseek' },
  { id: 'openrouter', labelKey: 'welcomeProviderOpenrouter' },
  { id: 'mistral', labelKey: 'welcomeProviderMistral' },
  { id: 'xai', labelKey: 'welcomeProviderXai' },
]

/** Feature rows shown on the introduction step in display order. */
type FeatureIcon = 'portfolio' | 'agreement' | 'meeting' | 'tracking' | 'security'

const FEATURES: ReadonlyArray<{ icon: FeatureIcon; titleKey: PartnerdsKey; bodyKey: PartnerdsKey }> = [
  { icon: 'portfolio', titleKey: 'welcomeFeatureOrganizeTitle', bodyKey: 'welcomeFeatureOrganizeBody' },
  { icon: 'agreement', titleKey: 'welcomeFeatureAgreementTitle', bodyKey: 'welcomeFeatureAgreementBody' },
  { icon: 'meeting', titleKey: 'welcomeFeatureMeetingTitle', bodyKey: 'welcomeFeatureMeetingBody' },
  { icon: 'tracking', titleKey: 'welcomeFeatureTrackingTitle', bodyKey: 'welcomeFeatureTrackingBody' },
  { icon: 'security', titleKey: 'welcomeFeatureSecurityTitle', bodyKey: 'welcomeFeatureSecurityBody' },
]

function isQuoted(value: string): boolean {
  const first = value[0]
  if (first !== '"' && first !== '\'' && first !== '`') return false
  return value.length > 1 && value.endsWith(first)
}

/**
 * Validate a typed API key locally before attempting to store it.
 * @param draft - Raw value from the API key field.
 * @returns The copy key describing the format problem, or `undefined` when acceptable or empty.
 */
export function welcomeApiKeyFailure(draft: string): 'welcomeKeyBlank' | 'welcomeKeyIllegalCharacters' | undefined {
  if (draft.length === 0) return undefined
  const value = draft.trim()
  if (value.length === 0) return 'welcomeKeyBlank'
  if (ENV_LINE.test(value) || isQuoted(value)) return 'welcomeKeyIllegalCharacters'
  if (!LEGAL_API_KEY.test(value)) return 'welcomeKeyIllegalCharacters'
  return undefined
}

/**
 * Outline icon for one introduction feature row, drawn in `currentColor`.
 * @param props.name - Which feature row the icon represents.
 * @returns A decorative 18px SVG icon.
 */
function FeatureGlyph({ name }: { name: FeatureIcon }): ReactNode {
  const paths: Record<FeatureIcon, ReactNode> = {
    portfolio: <><rect x="3" y="6" width="14" height="10" rx="2" /><path d="M7 6V4.5A1.5 1.5 0 0 1 8.5 3h3A1.5 1.5 0 0 1 13 4.5V6M3 10.5h14" /></>,
    agreement: <><path d="M5.5 2.5h6l3.5 3.5v11.5h-9.5z" /><path d="M11.5 2.5V6H15M8 10h5M8 13h5" /></>,
    meeting: <><path d="M3 4.5h14v9H9.5L6 16.5v-3H3z" /><path d="M7 8.5l1.8 1.8L13 6.5" /></>,
    tracking: <><rect x="3" y="4" width="14" height="13" rx="2" /><path d="M3 8h14M7 2.5v3M13 2.5v3M7 12l2 2 4-4" /></>,
    security: <><path d="M10 2.5L4 5v4.5c0 4 2.6 6.8 6 8 3.4-1.2 6-4 6-8V5z" /><path d="M7.5 10l1.8 1.8 3.4-3.6" /></>,
  }
  return (
    <svg
      className={styles.icon}
      viewBox="0 0 20 20"
      width="18"
      height="18"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinejoin="round"
      strokeLinecap="round"
      aria-hidden="true"
    >
      {paths[name]}
    </svg>
  )
}

/** Props of {@link PartnerdsWelcome}. */
export interface PartnerdsWelcomeProps {
  /** Whether the welcome dialog is currently open. */
  open: boolean
  /** Localized Partnerds copy lookup. */
  t: (key: PartnerdsKey, params?: Record<string, string | number>) => string
  /** Dismiss the welcome screen and enter the main workspace without mutating portfolio data. */
  onDismiss: () => void
  /** Dismiss the welcome screen and open Settings -> Models. */
  onOpenModels: () => void
  /** Optional handler to dismiss welcome and start a clean blank local portfolio. */
  onStartBlank?: () => void
  /**
   * Optional local-only credential store callback for an offered provider.
   * Resolves to `undefined` on success or an error message on refusal.
   */
  connectKey?: (provider: string, key: string) => Promise<string | undefined>
}

/**
 * Render the two-step Partnerds welcome modal (introduction and AI connection).
 * @param props - Open state, localized copy, and offline-safe navigation/connect handlers.
 * @returns The body-portaled modal when open, or `null` when dismissed.
 */
export function PartnerdsWelcome({
  open, t, onDismiss, onOpenModels, onStartBlank, connectKey,
}: PartnerdsWelcomeProps): ReactNode {
  const [step, setStep] = useState<'intro' | 'connect'>('intro')
  const [provider, setProvider] = useState('')
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [refusal, setRefusal] = useState<string | undefined>(undefined)
  const ids = useId()

  useEffect(() => {
    if (!open) {
      setStep('intro')
      setRefusal(undefined)
      setBusy(false)
      return
    }
    const appRoot = document.getElementById('root')
    if (appRoot === null) return
    const previous = appRoot.inert
    appRoot.inert = true
    return () => { appRoot.inert = previous }
  }, [open])

  if (!open) return null

  const keyFailure = welcomeApiKeyFailure(key)
  const canSave = !busy && provider !== '' && key.trim().length > 0 && keyFailure === undefined

  const save = (event: FormEvent): void => {
    event.preventDefault()
    if (!canSave) return
    if (connectKey === undefined) {
      setRefusal(t('welcomeConnectUnavailable'))
      return
    }
    setBusy(true)
    setRefusal(undefined)
    void connectKey(provider, key.trim()).then((message) => {
      setBusy(false)
      if (message === undefined) {
        setKey('')
        onDismiss()
      } else {
        setRefusal(message)
      }
    }, (error: unknown) => {
      setBusy(false)
      setRefusal(error instanceof Error ? error.message : String(error))
    })
  }

  const title = step === 'intro' ? t('welcomeOnboardingTitle') : t('welcomeConnectTitle')

  return (
    <Modal
      open
      title={title}
      onClose={onDismiss}
      closeOnMask={false}
      headless
      {...styles.dialog === undefined ? {} : { className: styles.dialog }}
    >
      <div className={styles.content}>
        <h2 className={step === 'intro' ? styles.hidden : styles.title}>{title}</h2>
        {step === 'intro'
          ? (
            <div className={styles.intro}>
              <div className={styles.brand}>
                <img src={partnerdsLockup} alt={t('brand')} width={208} height={49} />
              </div>
              <p className={styles.headline}>{t('welcomeHeadline')}</p>
              <ul className={styles.features}>
                {FEATURES.map(feature => (
                  <li key={feature.icon} className={styles.feature}>
                    <FeatureGlyph name={feature.icon} />
                    <div>
                      <h3 className={styles.featureTitle}>{t(feature.titleKey)}</h3>
                      <p className={styles.featureBody}>{t(feature.bodyKey)}</p>
                    </div>
                  </li>
                ))}
              </ul>
              <p className={styles.note}>{t('welcomeOnboardingPrivacy')}</p>
              <button type="button" className={styles.primary} onClick={() => { setStep('connect') }} autoFocus>
                {t('welcomeGetStarted')}
              </button>
              {onStartBlank && (
                <button type="button" className={styles.secondaryAction} onClick={onStartBlank}>
                  {t('welcomeStartBlank')}
                </button>
              )}
              <p className={styles.footer}>{t('welcomePreviewNotice')}</p>
            </div>
          )
          : (
            <div className={styles.body}>
              <p className={styles.lead}>{t('welcomeConnectDescription')}</p>
              <div className={styles.options}>
                <form className={styles.card} aria-labelledby={`${ids}-api`} onSubmit={save}>
                  <h3 id={`${ids}-api`} className={styles.cardTitle}>{t('welcomeApiTitle')}</h3>
                  <p className={styles.cardDescription}>{t('welcomeApiDescription')}</p>
                  <div className={styles.keyRow}>
                    <label className={styles.field}>
                      <span className={styles.fieldLabel}>{t('welcomeProviderLabel')}</span>
                      <select
                        className={`${styles.input} ${styles.selectInput}`}
                        value={provider}
                        onChange={(event) => { setProvider(event.target.value); setRefusal(undefined) }}
                      >
                        <option value="" disabled>{t('welcomeProviderPlaceholder')}</option>
                        {WELCOME_KEY_PROVIDERS.map(option => (
                          <option key={option.id} value={option.id}>{t(option.labelKey)}</option>
                        ))}
                      </select>
                    </label>
                    <label className={styles.field}>
                      <span className={styles.fieldLabel}>{t('welcomeKeyInput')}</span>
                      <input
                        className={styles.input}
                        type="password"
                        autoComplete="off"
                        spellCheck={false}
                        placeholder={t('welcomeKeyPlaceholder')}
                        value={key}
                        onChange={(event) => { setKey(event.target.value); setRefusal(undefined) }}
                      />
                    </label>
                  </div>
                  {keyFailure !== undefined && <p className={styles.error} role="alert">{t(keyFailure)}</p>}
                  {refusal !== undefined && <p className={styles.error} role="alert">{refusal}</p>}
                  <div className={styles.keyActions}>
                    <button type="button" className={styles.link} onClick={onOpenModels}>
                      {t('welcomeOtherProviders')}
                    </button>
                    <button type="submit" className={styles.save} disabled={!canSave}>
                      {busy ? t('welcomeSaving') : t('welcomeSave')}
                    </button>
                  </div>
                </form>
                <div className={styles.alternatives}>
                  <button type="button" className={`${styles.card} ${styles.choice}`} onClick={onOpenModels}>
                    <span className={styles.choiceHead}>
                      <span className={styles.cardTitle}>{t('welcomeLocalTitle')}</span>
                      <span className={styles.arrow} aria-hidden="true">→</span>
                    </span>
                    <span className={styles.cardDescription}>{t('welcomeLocalDescription')}</span>
                  </button>
                  <div className={`${styles.card} ${styles.soon}`} aria-disabled="true">
                    <span className={styles.choiceHead}>
                      <span className={styles.brandTitle}>
                        <img className={styles.providerLogo} src={builtInProviderLogo} alt="" />
                        <span className={styles.cardTitle}>
                          {t('welcomeBuiltInTitle', { name: t('welcomeBuiltInName') })}
                        </span>
                      </span>
                      <span className={styles.badge}>{t('welcomeComingSoon')}</span>
                    </span>
                    <span className={styles.cardDescription}>{t('welcomeBuiltInDescription')}</span>
                  </div>
                </div>
              </div>
              <div className={styles.bottom}>
                <button type="button" className={styles.back} onClick={() => { setStep('intro') }}>
                  {t('welcomeBack')}
                </button>
                <div className={styles.bottomRight}>
                  {onStartBlank && (
                    <button type="button" className={styles.back} onClick={onStartBlank}>
                      {t('welcomeStartBlank')}
                    </button>
                  )}
                  <button type="button" className={styles.back} onClick={onDismiss}>
                    {t('welcomeLater')}
                  </button>
                </div>
              </div>
            </div>
          )}
      </div>
    </Modal>
  )
}
