/** Portfolio and partnership overview rendered from explicit domain projections. */
import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import { calendarDate, partnerGroups, partnershipAttention } from '../domain.ts'
import type { CalendarDate, Partnership, PartnershipId } from '../domain.ts'
import type { MainProps } from './props.ts'
import type { DashboardView, PortfolioDocument } from '../schema.ts'
import { changeDashboard, dashboardFor } from '../dashboard.ts'
import { AddPartnership } from './AddPartnership.tsx'
import { ChatHistory } from './ChatHistory.tsx'
import { PortfolioHome, PartnershipDirectory } from './Destinations.tsx'
import { ImportPartnersDialog } from './ImportPartnersDialog.tsx'
import { partnerdsMark } from './brand-assets.ts'
import { AssistantPanel } from './AssistantPanel.tsx'
import { PartnerPage } from './PartnerPage.tsx'
import { PartnerdsWelcome } from './PartnerdsWelcome.tsx'
import { PluginsPage } from './PluginsPage.tsx'
import { markWelcomeSeen } from './welcome-visibility.ts'
import type { UpdateStore } from './update-store.ts'
import css from './workspace.module.css'

/** Render a sleek, dismissible update banner when a newer public GitHub release is available. */
function UpdateBanner({ store, t }: { store: UpdateStore; t: MainProps['t'] }) {
  const state = useSyncExternalStore(
    listener => store.snapshot.subscribe(listener),
    () => store.snapshot.getSnapshot(),
    () => store.snapshot.getSnapshot(),
  )
  if (
    !state.enabled
    || state.status !== 'update-available'
    || state.latestVersion === null
    || state.downloadUrl === null
    || state.dismissedVersion === state.latestVersion
  ) {
    return null
  }
  return (
    <div className={css.updateBanner} role="status" aria-live="polite">
      <span className={css.updateBannerText}>{t('updateBannerText', { version: state.latestVersion })}</span>
      <div className={css.updateBannerActions}>
        <a
          className={css.updateBannerLink}
          href={state.downloadUrl}
          target="_blank"
          rel="noopener noreferrer"
        >
          {t('updateDownloadAction')}
        </a>
        <button
          type="button"
          className={css.updateBannerDismiss}
          aria-label={t('updateDismiss')}
          onClick={() => { store.dismiss() }}
        >
          ×
        </button>
      </div>
    </div>
  )
}

/** Return today's local calendar date rather than the UTC date. */
function localToday() {
  const now = new Date()
  return calendarDate(`${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`)
}

/** Keep the local briefing available even when workspace chat already has turns. */
function WorkspaceChatHeader({ partners, today, open, t, children }: {
  partners: Partnership[]
  today: CalendarDate
  open: (id: PartnershipId) => void
  t: MainProps['t']
  children: React.ReactNode
}) {
  const [expanded, setExpanded] = useState(false)
  const id = useId()
  const focus = expanded ? partners.flatMap(partner =>
    partnershipAttention(partner, today).overdue.map(item => ({ partner, item }))) : []

  return <header className={css.workspaceChatBar}>
    <span>{t('portfolio')}</span>
    <button className={css.dayButton} type="button" aria-expanded={expanded} aria-controls={id}
      onClick={() => { setExpanded(current => !current) }}>
      {t('day')} <span aria-hidden="true">{expanded ? '−' : '+'}</span>
    </button>
    {children}
    <section id={id} hidden={!expanded} aria-label={t('day')} className={css.dayBrief}>
      {expanded && (focus.length ? <>
        <h2>{t('metricOverdue', { count: focus.length })}</h2>
        {focus.map(({ partner, item }) => <button type="button" className={css.focusRow}
          key={JSON.stringify([partner.id, item.id])} onClick={() => { open(partner.id) }}>
          {item.title}<span>{partner.name} · {item.due} ↗</span>
        </button>)}
      </> : <p>{t('noFocus')}</p>)}
    </section>
  </header>
}

/** Render the main Partnerds panel with durable manual edits and isolated examples.
 * @param props - Framework hooks and apply-owned commands.
 * @returns The selected portfolio, partner page, or plugin catalog.
 */
export function Main(props: MainProps) {
  const { t, actions } = props
  useEffect(() => {
    if (typeof globalThis.document !== 'undefined') globalThis.document.title = 'Partnerds'
  }, [])
  const state = props.usePortfolio(s => s)
  const view = props.useStore(s => s)
  const mode = state.exampleOnly
    ? 'examples'
    : !view.modeChosen
      ? (state.defaultMode ?? view.mode)
      : view.mode
  const overdueRef = useRef<HTMLElement>(null)
  const partners = mode === 'examples' ? state.examples : state.document.partners
  const document = mode === 'examples' ? view.exampleDocument : state.document
  const dashboard = dashboardFor(document, view.selected)
  const preferences = dashboard.view
  const customize = async (next: PortfolioDocument['view'], label = t('manualLayout')): Promise<boolean> => {
    const updated = changeDashboard(document, view.selected, next, label, new Date().toISOString(), randomUUID())
    if (mode === 'examples') { actions.customizeExamples(updated); return true }
    return props.save(updated)
  }
  const today = mode === 'examples' ? calendarDate('2026-09-11') : localToday()
  const partner = partners.find(p => p.id === view.selected)
  const update = async (record: Partnership): Promise<boolean> => {
    const next = partners.some(p => p.id === record.id) ? partners.map(p => p.id === record.id ? record : p) : [...partners, record]
    if (mode === 'examples') { props.examples(next); return true }
    return props.save({ ...state.document, partners: next })
  }
  const completeTask = async (partnerId: PartnershipId, taskId: string): Promise<boolean> => {
    const target = partners.find(p => p.id === partnerId)
    if (!target) return false
    return update({
      ...target,
      commitments: target.commitments.map(item => item.id === taskId ? { ...item, completed: true } : item),
    })
  }
  const focusOverdue = (): void => {
    const section = overdueRef.current
    if (!section) return
    section.scrollIntoView({ behavior: 'smooth', block: 'start' })
    section.focus({ preventScroll: true })
  }
  const create = async (record: Partnership, layout: DashboardView): Promise<boolean> => {
    if (mode === 'examples') { props.examples([...state.examples, record]); return true }
    const added = { ...state.document, partners: [...state.document.partners, record] }
    return props.save(changeDashboard(added, record.id, layout, t('setupLayout'), new Date().toISOString(), randomUUID()))
  }
  const importMany = async (records: Partnership[]): Promise<boolean> => {
    if (records.length === 0) return true
    if (mode === 'examples') { props.examples([...state.examples, ...records]); return true }
    return props.save({ ...state.document, partners: [...state.document.partners, ...records] })
  }

  const dismissWelcome = (): void => {
    markWelcomeSeen()
    actions.dismissWelcome()
  }
  const startBlankFromWelcome = (): void => {
    markWelcomeSeen()
    actions.dismissWelcome()
    actions.mode('real')
  }
  const openModelsFromWelcome = (): void => {
    markWelcomeSeen()
    actions.dismissWelcome()
    props.openModelsSettings?.()
  }

  return <main className={css.main}>
    <PartnerdsWelcome
      open={view.welcomeOpen}
      t={t}
      onDismiss={dismissWelcome}
      onOpenModels={openModelsFromWelcome}
      {...state.exampleOnly ? {} : { onStartBlank: startBlankFromWelcome }}
      {...props.connectWelcomeKey === undefined ? {} : { connectKey: props.connectWelcomeKey }}
    />
    <header className={css.topline}>
      <img className={css.mobileAttribution} src={partnerdsMark} alt={t('brand')} />
      <span className={css.toplineNotice}>
        {mode === 'examples' ? <>
          <span className={css.toplineFull}>{t('exampleNotice')}</span>
          <span className={css.toplineCompact}>{t('exampleNoticeShort')}</span>
        </> : t('localNotice')}
      </span>
      {mode === 'examples' && !state.exampleOnly && (
        <Button className={css.toplineAction} variant="outline" size="sm" onClick={() => { actions.mode('real') }}>
          <span className={css.toplineFull}>{t(state.document.partners.length === 0 ? 'openMyPortfolio' : 'realWorkspace')}</span>
          <span className={css.toplineCompact}>{t('openMyPortfolioShort')}</span>
        </Button>
      )}
      {mode === 'real' && state.updatedElsewhere && <span role="status">{t('updatedElsewhere')}</span>}
      <span className={css.status}>{t(state.busy ? 'saving' : 'edition')}</span>
    </header>
    {props.updateStore !== undefined && <UpdateBanner store={props.updateStore} t={t} />}
    {state.error && <div role="alert" className={css.error}>{state.error}<Button onClick={props.reload}>{t('retry')}</Button></div>}
    {state.loading ? <p role="status">{t('loading')}</p> : <>
      <AddPartnership
        open={view.adding} examples={mode === 'examples'} today={today} busy={state.busy} t={t}
        readAgreementDraft={props.readAgreementDraft} extractAgreementDraft={props.extractAgreementDraft}
        extractContextDraft={props.extractContextDraft} attachReviewed={props.attachReviewed}
        create={create} onCreated={actions.select} onClose={actions.cancel}
      />
      <ImportPartnersDialog
        open={view.importing} examples={mode === 'examples'} today={today} busy={state.busy}
        existingNames={partners.map(item => item.name)} onImport={importMany} onClose={actions.closeImport} t={t}
      />
      {view.page === 'plugins' ? <PluginsPage t={t} plan={props.plan} />
        : view.page === 'conversation' && partner ? <div className={css.chatWorkspace}><div className={css.chatHeading}><span className={css.eyebrow}>{partner.name}</span><h1>{t('conversation')}</h1><Button onClick={() => { actions.select(partner.id) }}>{t('dashboard')}</Button></div><AssistantPanel key={`${mode}:${partner.id}:${view.conversationId}`} scope={partner.id} conversationId={view.conversationId ?? undefined} chatOnly meetings={partner.meetings} label={partner.name} examples={mode === 'examples'} exampleRecords={mode === 'examples' ? partners : undefined} view={preferences} versions={dashboard.versions} busy={state.busy} ask={props.ask} history={props.history} models={props.models} apply={customize} onTurn={actions.refreshConversations} t={t} /></div>
          : partner ? <><button type="button" className={css.quietButton} onClick={() => { actions.directory(view.directoryStage) }}>{t('backToPartnerships')}</button><PartnerPage key={partner.id + mode} partner={partner} today={today} update={update} t={t} busy={state.busy}
            dashboard={preferences} versions={dashboard.versions} customize={customize}
            files={props.files} attach={props.attach} processAgreement={props.processAgreement} summarizeMeeting={props.summarizeMeeting}
            meetingSuggestions={props.meetingSuggestions} resolveSuggestion={props.resolveSuggestion}
            actionItemContext={props.actionItemContext} openMeetingTranscript={props.openMeetingTranscript}
            resolveDeliverableSuggestion={props.resolveDeliverableSuggestion}
            meetingInsights={props.meetingInsights} summarizeMeetingNow={props.summarizeMeetingNow}
            findLogos={props.findLogos} saveLogo={props.saveLogo} logoImage={props.logoImage}
            groups={partnerGroups(partners).flatMap(item => item.name === null ? [] : [item.name])} /></>
            : view.page === 'directory' ? <PartnershipDirectory t={t} partners={partners} today={today} stage={view.directoryStage}
              setStage={actions.stage} open={actions.select} add={actions.add}
              importPartners={actions.openImport} logoImage={props.logoImage} />
              : view.page === 'chat' ? <div className={css.workspaceChat}>
                <AssistantPanel key={mode} scope={null} chatOnly label={t('portfolio')}
                  landing={{ empty: !partners.length,
                    header: <WorkspaceChatHeader partners={partners} today={today} open={actions.select} t={t}>
                      <ChatHistory {...props} partners={partners} examples={mode === 'examples'} revision={view.conversationRefresh} />
                    </WorkspaceChatHeader>,
                  }} examples={mode === 'examples'}
                  exampleRecords={mode === 'examples' ? partners : undefined} view={preferences} versions={dashboard.versions}
                  busy={state.busy} ask={props.ask} history={props.history} models={props.models} apply={customize} t={t} />
              </div> : (
                <PortfolioHome
                  focus={preferences.portfolioFocus}
                  onChangeFocus={portfolioFocus => customize({ ...preferences, portfolioFocus })}
                  t={t} partners={partners} today={today}
                  busy={state.busy} overdueRef={overdueRef} focusOverdue={focusOverdue} completeTask={completeTask}
                  open={actions.select} directory={actions.directory} logoImage={props.logoImage}
                  add={actions.add} importPartners={actions.openImport} examples={mode === 'real' ? () => { actions.mode('examples') } : undefined}
                />
              )}
      {view.page === 'portfolio' && !view.adding && <details className={css.partnerAssistant}><summary>{t('assistant')}</summary><AssistantPanel key={mode + (view.selected ?? 'portfolio')} scope={view.selected} quickChat={partner ? {
        create: async () => {
          const summary = JSON.parse(await props.createConversation(partner.id, mode === 'examples', mode === 'examples' ? partner.name : undefined)) as { id: string }
          actions.refreshConversations()
          return summary.id
        },
        open: (id) => { actions.conversation(partner.id, id) },
      } : undefined} meetings={partner?.meetings} label={partner?.name ?? t('portfolio')} examples={mode === 'examples'} exampleRecords={mode === 'examples' ? partners : undefined} view={preferences} versions={dashboard.versions} busy={state.busy} ask={props.ask} history={props.history} models={props.models} apply={customize} onTurn={actions.refreshConversations} t={t} /></details>}
    </>}
  </main>
}
