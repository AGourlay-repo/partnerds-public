/** Plugins page: the Pro Partnerds Pal card above the planned plugins. */
import { useEffect, useState } from 'react'
import { z } from 'zod'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import type { Injected } from './props.ts'
import { palMascot } from './pal-assets.ts'
import css from './workspace.module.css'

const planReport = z.object({ pro: z.boolean() })
const palOpened = z.object({ kind: z.literal('palOpened'), ok: z.boolean(), text: z.string() })

interface PalBridge { postMessage(message: { action: 'open' }): void }

/** The Partnerds Mac app's handler for opening Pal; absent in a plain browser. */
function palBridge(): PalBridge | undefined {
  return (window as { webkit?: { messageHandlers?: { partnerdsPal?: PalBridge } } }).webkit?.messageHandlers?.partnerdsPal
}

/** Plugins still being designed, as title and description keys. */
const PLANNED = [
  ['brief', 'briefDesc'], ['agreementPlugin', 'agreementDesc'], ['meetingPlugin', 'meetingDesc'], ['connectors', 'connectorsDesc'],
] as const

interface PluginsPageProps extends PropsLocale<'partnerds'> {
  plan: Injected['plan']
}

/** List Partnerds plugins; Partnerds Pal is unlocked only when the Host reports a Pro installation.
 * @param props - Translator and the Host's plan request.
 */
export function PluginsPage({ t, plan }: PluginsPageProps) {
  // null while the Host is asked; an unreadable answer counts as not Pro, so the card never unlocks by mistake.
  const [pro, setPro] = useState<boolean | null>(null)
  useEffect(() => {
    let live = true
    void plan().then(json => planReport.parse(JSON.parse(json)).pro).catch(() => false)
      .then((value) => { if (live) setPro(value) })
    return () => { live = false }
  }, [plan])
  const [bridge] = useState(palBridge)
  const [openError, setOpenError] = useState('')
  useEffect(() => {
    // The Mac app answers each open request with a `partnerds-native` event.
    const listener = (event: Event) => {
      const reply = palOpened.safeParse((event as CustomEvent<unknown>).detail)
      if (reply.success) setOpenError(reply.data.ok ? '' : reply.data.text || t('palOpenFailed'))
    }
    window.addEventListener('partnerds-native', listener)
    return () => { window.removeEventListener('partnerds-native', listener) }
  }, [t])
  const locked = pro !== true
  return <>
    <div className={css.hero}><div className={css.eyebrow}>{t('plugins')}</div><h1>{t('pluginTitle')}</h1><p>{t('pluginSub')}</p></div>
    {pro === false && <section className={`${css.panel} ${css.subscriptionBanner}`} role="status" aria-labelledby="partnerds-plugins-subscription-title">
      <span className={css.proBadge}>{t('subscriptionRequired')}</span>
      <h2 id="partnerds-plugins-subscription-title">{t('pluginSubscriptionBannerTitle')}</h2>
      <p>{t('pluginSubscriptionBannerBody')}</p>
    </section>}
    <section className={`${css.panel} ${css.featuredPlugin}`} aria-labelledby="partnerds-pal-title" data-locked={locked}>
      <img className={css.pluginMascot} src={palMascot} alt="" />
      <div>
        <div className={css.pluginBadges}>
          <span className={css.proBadge}>{t('pro')}</span>
          {locked && <span className={css.badge}>{t('subscriptionRequired')}</span>}
        </div>
        <h2 id="partnerds-pal-title">{t('palPlugin')}</h2>
        <p>{t('palDesc')}</p>
        {pro === true && <div className={css.actions}>
          <Button variant="primary" disabled={!bridge} onClick={() => { setOpenError(''); bridge?.postMessage({ action: 'open' }) }}>{t('openPal')}</Button>
          {!bridge && <span className={css.muted}>{t('palDesktopOnly')}</span>}
          {openError && <span className={css.muted} role="alert">{openError}</span>}
        </div>}
        {pro === false && <div className={css.actions}>
          <Button variant="outline" disabled>{t('requiresSubscription')}</Button>
          <p className={css.muted}>{t('palLocked')}</p>
        </div>}
      </div>
    </section>
    <div className={css.pluginGrid}>{PLANNED.map(([key, description]) =>
      <section className={`${css.panel} ${css.pluginCard}`} key={key} data-locked={locked}>
        <div className={css.pluginBadges}>
          <span className={css.proBadge}>{t('subscriptionRequired')}</span>
          <span className={css.badge}>{t('planned')}</span>
        </div>
        <h2>{t(key)}</h2>
        <p>{t(description)}</p>
        {pro === false && <p className={css.muted}>{t('pluginSubscriptionLocked')}</p>}
      </section>)}</div>
    <p className={css.muted}>{t('community')}</p>
  </>
}
