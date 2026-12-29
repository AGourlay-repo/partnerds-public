/** Partner-specific overview, manual editing, and illustrative agreement review. */
import { useEffect, useState } from 'react'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import { addMeetingGoalWithTasks } from '../editing.ts'
import type { SuggestionHandlers } from './SuggestedActions.tsx'
import { Button, Pill } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import { partnershipAttention, stageAt } from '../domain.ts'
import type { CalendarDate, Partnership } from '../domain.ts'
import { exampleAgreement } from '../examples.ts'
import css from './workspace.module.css'
import type { DashboardVersion, DashboardView } from '../schema.ts'
import { AgreementFiles } from './AgreementFiles.tsx'
import { AgreementReview } from './AgreementReview.tsx'
import { ContactDialog, DeliverableDialog, TaskDialog } from './EditDialogs.tsx'
import { LayoutControls } from './LayoutControls.tsx'
import { PartnerAvatar } from './PartnerLogo.tsx'
import { PartnerEditDialog } from './PartnerEditDialog.tsx'
import { MeetingDialog } from './MeetingDialog.tsx'
import { ComingUp, PartnerStats, RecentMeetings } from './PartnerActivity.tsx'
import { MeetingInsights } from './SuggestedActions.tsx'
import { PartnerTimeline } from './PartnerTimeline.tsx'
import type { Injected } from './props.ts'
import { ContactsPanel, WorkingGroupPanel } from './WorkingGroup.tsx'

/** The open editor: a deliverable, task, meeting, or contact (null id adds one; a task's `deliverableId` preselects its deliverable). */
type Editor =
  | { kind: 'deliverable'; id: string | null }
  | { kind: 'task'; id: string | null; deliverableId: string | null }
  | { kind: 'meeting'; id: string | null }
  | { kind: 'contact'; id: string | null }

interface PartnerProps extends PropsLocale<'partnerds'> {
  files: Injected['files']
  attach: Injected['attach']
  processAgreement: Injected['processAgreement']
  summarizeMeeting: Injected['summarizeMeeting']
  meetingSuggestions: Injected['meetingSuggestions']
  resolveSuggestion: Injected['resolveSuggestion']
  actionItemContext: Injected['actionItemContext']
  openMeetingTranscript: Injected['openMeetingTranscript']
  resolveDeliverableSuggestion: Injected['resolveDeliverableSuggestion']
  meetingInsights: Injected['meetingInsights']
  summarizeMeetingNow: Injected['summarizeMeetingNow']
  findLogos: Injected['findLogos']
  saveLogo: Injected['saveLogo']
  logoImage: Injected['logoImage']
  partner: Partnership
  /** Group names already in use across the portfolio. */
  groups?: readonly string[]
  today: CalendarDate
  busy: boolean
  dashboard: DashboardView
  versions: DashboardVersion[]
  customize: (view: DashboardView, label: string) => Promise<boolean>
  update: (record: Partnership) => Promise<boolean>
}

/** Read the model chosen in this partnership's dashboard chat, which a meeting summary also uses.
 * @param partner - Real partnership id.
 * @returns The stored `{ provider, model }` JSON, or null for the default model or when browser storage is unavailable.
 */
function partnerModel(partner: string): string | null {
  try { return localStorage.getItem(`partnerds:model:real:${partner}`) || null } catch { return null } // Browser storage may be disabled.
}

/** Render one partner; the parent keys this component by partnership identity.
 * @param props - Selected partnership and explicit update command.
 * @returns Partner overview with local draft state.
 */
export function PartnerPage({
  partner, today, update, t, busy, dashboard, versions, customize, files, attach, processAgreement, summarizeMeeting, findLogos, saveLogo,
  logoImage, meetingSuggestions, resolveSuggestion, actionItemContext, openMeetingTranscript, resolveDeliverableSuggestion,
  meetingInsights, summarizeMeetingNow, groups = [],
}: PartnerProps) {
  const [tab, setTab] = useState<'overview' | 'prep' | 'agreement'>('overview')
  const [editing, setEditing] = useState(false)
  const [editor, setEditor] = useState<Editor | null>(null)
  const [focusedTask, setFocusedTask] = useState<{ id: string; nonce: number } | null>(null)
  const [review, setReview] = useState(false)
  const assessment = partnershipAttention(partner, today)
  // An internal working group has no stage, attention, or agreement to show.
  const internal = partner.workingGroup !== null
  const outstanding = partner.commitments.filter(item => !item.completed)
  const proposal = exampleAgreement()
  const addTask = (deliverableId: string | null) => { setEditor({ kind: 'task', id: null, deliverableId }) }
  const editTask = (id: string) => { setEditor({ kind: 'task', id, deliverableId: null }) }
  const jumpToTask = (id: string) => { setFocusedTask(current => ({ id, nonce: (current?.nonce ?? 0) + 1 })) }
  const editMeeting = (id: string) => { setEditor({ kind: 'meeting', id }) }
  const closeEditor = () => { setEditor(null) }
  // An edited item that disappears from the record (for example after its own delete) closes its dialog.
  const deliverable = editor?.kind === 'deliverable' ? partner.deliverables.find(item => item.id === editor.id) : undefined
  const task = editor?.kind === 'task' ? partner.commitments.find(item => item.id === editor.id) : undefined
  const meeting = editor?.kind === 'meeting' ? partner.meetings.find(item => item.id === editor.id) : undefined
  const contact = editor?.kind === 'contact' ? partner.contacts.find(item => item.id === editor.id) : undefined
  const complete = (id: string) => {
    void update({ ...partner, commitments: partner.commitments.map(c => c.id === id ? { ...c, completed: true } : c) })
  }
  const [suggestionCounts, setSuggestionCounts] = useState<Record<string, number>>({})
  const [countsVersion, setCountsVersion] = useState(0)
  useEffect(() => {
    if (partner.example) return
    let live = true
    meetingSuggestions(partner.id).then((json) => {
      const groups = JSON.parse(json) as { meetingId: string; deliverables: unknown[]; items: unknown[] }[]
      const counts = groups.map((group): [string, number] => [group.meetingId, group.deliverables.length + group.items.length])
      if (live) setSuggestionCounts(Object.fromEntries(counts))
    }, () => { if (live) setSuggestionCounts({}) }) // Counts are a hint; an unavailable list shows none.
    return () => { live = false }
    // The partner record changes on every save; countsVersion changes after a summary or a dismissal.
  }, [partner, countsVersion])
  const handlers: SuggestionHandlers = {
    assign: async (meetingId, goal, suggestion, picks) => {
      const tasks = picks.map(pick => ({ title: pick.title, owner: pick.owner, due: pick.due }))
      const added = addMeetingGoalWithTasks(partner, meetingId, goal, tasks, { goal: randomUUID(), tasks: picks.map(() => randomUUID()) })
      if (!await update(added.partner)) return false
      if (suggestion !== null) {
        await resolveDeliverableSuggestion(partner.id, meetingId, suggestion.id, 'added', added.deliverableId,
          JSON.stringify(picks.map(pick => pick.item.id)))
      } else {
        // Each resolve rewrites the meeting's suggestion file, so they run one after another.
        for (const pick of picks) await resolveSuggestion(partner.id, meetingId, pick.item.id, 'added')
      }
      return true
    },
    dismiss: async (meetingId, itemIds) => {
      for (const itemId of itemIds) await resolveSuggestion(partner.id, meetingId, itemId, 'dismissed')
    },
    dismissDeliverable: async (meetingId, suggestionId) => {
      await resolveDeliverableSuggestion(partner.id, meetingId, suggestionId, 'dismissed', null, '[]')
    },
    context: (meetingId, itemId) => actionItemContext(partner.id, meetingId, itemId),
    openTranscript: meetingId => openMeetingTranscript(partner.id, meetingId, new AbortController().signal),
  }
  const commitments = <section className={css.panel}><div className={css.panelHeading}><h2>{t('commitments')}</h2><Button disabled={busy} onClick={() => { addTask(null) }}>{t('newCommitment')}</Button></div>
    {outstanding.length === 0 && <p>{t('noCommitments')}</p>}
    {outstanding.map(item => <div key={item.id} className={css.commitment}><div><strong>{item.title}</strong><p>{t(item.owner)} · {item.due ?? t('noDate')}</p>{item.evidence && <details><summary>{t('source', { page: item.evidence.page })}</summary><blockquote>{item.evidence.quote}</blockquote></details>}</div><Button aria-label={t('complete') + ': ' + item.title} disabled={busy} onClick={() => { complete(item.id) }}>✓</Button></div>)}
  </section>
  return <>
    <div className={css.hero}>
      <div className={css.eyebrow}>{internal ? t('workingGroups') : `${t('partnerships')} / ${t(stageAt(partner, today) ?? 'prospect')}`}</div>
      <div className={css.partnerTitle}>
        <PartnerAvatar className={css.partnerLogo} partner={partner} logoImage={logoImage} />
        <h1>{partner.name}</h1>
      </div>
      <div className={css.partnerMetaRow}>
        {internal
          ? <span className={css.rowStatus}>{t('teammateCount', { count: partner.workingGroup?.teammates.length ?? 0 })}</span>
          : <span className={css.rowStatus}><i className={css.dot} data-status={assessment.status} />{t(assessment.status)}</span>}
        <div className={css.partnerActions}>
          <Button variant="outline" disabled={busy} onClick={() => { setEditing(true) }}>{t('edit')}</Button>
          <Button variant="outline" disabled={busy} onClick={() => { setEditor({ kind: 'meeting', id: null }) }}>{t('logMeeting')}</Button>
        </div>
      </div>
    </div>
    {editing && <PartnerEditDialog partner={partner} busy={busy} save={update} onClose={() => { setEditing(false) }} t={t} today={today}
      findLogos={findLogos} saveLogo={saveLogo} logoImage={logoImage} groups={groups} />}
    {editor?.kind === 'deliverable' && (editor.id === null || deliverable) && <DeliverableDialog key={editor.id ?? 'new'} partner={partner}
      busy={busy} save={update} onClose={closeEditor} t={t} deliverable={deliverable ?? null} />}
    {editor?.kind === 'task' && (editor.id === null || task) && <TaskDialog key={editor.id ?? 'new'} partner={partner} busy={busy}
      save={update} onClose={closeEditor} t={t} task={task ?? null} defaultDeliverableId={editor.deliverableId} />}
    {editor?.kind === 'meeting' && (editor.id === null || meeting) && <MeetingDialog key={editor.id ?? 'new'} partner={partner} busy={busy}
      save={update} onClose={closeEditor} t={t} meeting={meeting ?? null} today={today}
      summarize={partner.example ? undefined : async (meetingId, signal) => {
        const json = await summarizeMeeting(partner.id, meetingId, partnerModel(partner.id), signal)
        return (JSON.parse(json) as { summary: string }).summary
      }} />}
    {editor?.kind === 'contact' && (editor.id === null || contact) && <ContactDialog key={editor.id ?? 'new'} partner={partner} busy={busy}
      save={update} onClose={closeEditor} t={t} contact={contact ?? null} />}
    <nav className={css.tabs} aria-label={partner.name}>{(internal ? ['overview', 'prep'] as const : ['overview', 'prep', 'agreement'] as const).map(key => <Pill key={key} active={tab === key} onClick={() => { setTab(key) }}>{t(key)}</Pill>)}</nav>
    {!partner.example && !internal && <AgreementFiles partner={partner} busy={busy} update={update} onReview={() => { setTab('agreement') }} files={files} attach={attach} processAgreement={processAgreement} compact={tab !== 'agreement'} t={t} />}
    {tab === 'overview' && <>
      <PartnerStats partner={partner} today={today} busy={busy} t={t} onEditMeeting={editMeeting} />
      {internal ? <WorkingGroupPanel partner={partner} t={t} /> : <ContactsPanel partner={partner} busy={busy} t={t}
        onAdd={() => { setEditor({ kind: 'contact', id: null }) }}
        onEdit={(id) => { setEditor({ kind: 'contact', id }) }} />}
      <PartnerTimeline partner={partner} busy={busy} today={today} layout={dashboard} t={t} onAddDeliverable={() => { setEditor({ kind: 'deliverable', id: null }) }}
        onEditDeliverable={(id) => { setEditor({ kind: 'deliverable', id }) }} onAddTask={addTask} onEditTask={editTask} onEditMeeting={editMeeting}
        onSelectTask={dashboard.commitments ? jumpToTask : undefined}
        canSelectTask={dashboard.commitments ? item => !item.completed && (dashboard.comingUpOwner === 'all' || dashboard.comingUpOwner === item.owner) : undefined} />
      {dashboard.commitments && <>
        <ComingUp layout={dashboard} partner={partner} today={today} busy={busy} t={t} complete={complete}
          onAdd={() => { addTask(null) }} onEdit={editTask} focusedTask={focusedTask} />
      </>}
      {dashboard.recentMeetings &&
        <RecentMeetings layout={dashboard} partner={partner} today={today} busy={busy} t={t} onEdit={editMeeting}
          suggestionCounts={suggestionCounts} renderInsights={partner.example ? undefined : meeting => <MeetingInsights partner={partner}
            meetingId={meeting.id} busy={busy} t={t} handlers={handlers} onChanged={() => { setCountsVersion(count => count + 1) }}
            load={() => meetingInsights(partner.id, meeting.id)}
            summarize={again => summarizeMeetingNow(partner.id, meeting.id, null, again, new AbortController().signal)} />} />}
      {!internal && dashboard.summary && <section className={css.panel}><h2>{t('summary')}</h2><p>{partner.summary || t('noSummary')}</p>{partner.summaryEvidence && <details><summary>{t('source', { page: partner.summaryEvidence.page })}</summary><blockquote>{partner.summaryEvidence.quote}</blockquote></details>}</section>}{!internal && dashboard.health && <section className={css.panel}><h2>{t('health')}</h2><div className={css.assessment}>{assessment.overdue.length > 0 && <p>{t('overdue', { count:assessment.overdue.length })}</p>}{assessment.reasons.map(reason=><p key={reason}>{reason}</p>)}{assessment.status === 'unknown' && <p>{t('unknownHelp')}</p>}</div></section>}{dashboard.touchpointDays !== null && <section className={css.panel}><h2>{t('touchpoints')} · {dashboard.touchpointDays} {t('days')}</h2><p>{t('touchpointsMissing')}</p></section>}
      <LayoutControls layout={dashboard} versions={versions} busy={busy} apply={customize} t={t} /></>}
    {tab === 'prep' && <><section className={css.panel}><span className={css.badge}>{t('briefLabel')}</span><h2 className={css.briefTitle}>{t('briefTitle')}</h2><p>{t('briefSub')}</p><p className={css.briefSummary}>{partner.summary || t('noSummary')}</p><h3>{t('openDecisions')}</h3><p>{t('prepPrompt')}</p></section>{commitments}<p className={css.muted}>{t('proBrief')}</p></>}
    {tab === 'agreement' && !internal && partner.example && <section className={css.panel}><h2>{t('agreementTitle')}</h2><p>{t('agreementSub')}</p>
      {partner.id === proposal.partnershipId
        ? <><Button variant="outline" aria-expanded={review} onClick={() => { setReview(!review) }}>{t('exampleReview')}</Button>
          {review && <AgreementReview partner={partner} proposal={proposal} busy={busy} save={update} t={t} />}</>
        : <p>{t('attachmentExample')}</p>}
    </section>}
  </>
}
