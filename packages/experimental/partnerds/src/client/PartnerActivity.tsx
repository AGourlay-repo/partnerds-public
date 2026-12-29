/** Partner activity summaries: header stats, coming-up tasks, and recent meetings.
 * Writes nothing itself; the `complete`, `onAdd`, `onEdit`, and `onLogMeeting` props do. */
import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { CalendarDate, Commitment, Deliverable, Meeting, Partnership } from '../domain.ts'
import type { DashboardView } from '../schema.ts'
import { comingUp, daysBetween, meetingTasks, nextMeeting, recentMeetings, taskState } from '../timeline.ts'
import { transcriptFileName } from '../meeting-summary.ts'
import { formatCurrency, shortDate } from './format.ts'
import css from './workspace.module.css'

type Translate = PropsLocale<'partnerds'>['t']

/** Duration, in milliseconds, that a task row jumped to from the timeline stays highlighted. */
const TASK_HIGHLIGHT_MS = 2200

/** One header figure. `detail` is a second line under the label, `alert` marks a count that needs action,
 * and `meeting` makes the figure open that meeting. */
interface Stat { key: string; value: string; label: string; detail?: string; alert?: boolean; meeting?: Meeting }

function statsOf(partner: Partnership, today: CalendarDate, t: Translate): Stat[] {
  const { term } = partner
  const next = nextMeeting(partner, today)
  const overdue = partner.commitments.filter(item => taskState(item, today) === 'overdue').length
  const stats: Stat[] = []
  if (partner.annualValue !== null) {
    stats.push({ key: 'annualValue', value: t('annualValuePerYear', { amount: formatCurrency(partner.annualValue) }), label: t('annualValueStat') })
  }
  if (term.value) stats.push({ key: 'value', value: term.value, label: t('agreementValue') })
  if (term.end !== null && term.end >= today) {
    stats.push({ key: 'renewal', value: String(daysBetween(today, term.end)), label: t('untilRenewal', { date: shortDate(term.end, today) }) })
  }
  if (next !== null) stats.push({ key: 'meeting', value: shortDate(next.date, today), label: t('nextMeeting'), detail: next.title, meeting: next })
  if (overdue > 0) stats.push({ key: 'overdue', value: String(overdue), label: t('overdueTasks'), alert: true })
  return stats
}

interface PartnerStatsProps {
  partner: Partnership
  today: CalendarDate
  busy: boolean
  t: Translate
  onLogMeeting?: () => void
  onEditMeeting: (meetingId: string) => void
}

/** Header figures for one partnership, with an optional Log meeting button; each figure appears only when its data exists.
 * @param props.partner - Partnership whose agreement term, meetings, and tasks are summarized.
 * @param props.today - Day being viewed; sets the renewal countdown, the next meeting, and overdue tasks.
 * @param props.busy - True while a save is in flight; disables the buttons.
 * @param props.t - Partnerds locale translate.
 * @param props.onLogMeeting - Optional callback rendered as an inline Log meeting button when supplied.
 * @param props.onEditMeeting - Called with the next meeting's id when its figure is pressed.
 * @returns Row of figures, the Next meeting one being a button, or null when no figures or action exist.
 */
export function PartnerStats({ partner, today, busy, t, onLogMeeting, onEditMeeting }: PartnerStatsProps) {
  const stats = statsOf(partner, today, t)
  if (stats.length === 0 && onLogMeeting === undefined) return null
  return <div className={css.stats}>
    {stats.map(({ key, value, label, detail, alert, meeting }) => {
      const body = <>
        <span className={alert ? `${css.statValue} ${css.danger}` : css.statValue}>{value}</span>
        <span className={css.statLabel}>{label}</span>
        {detail !== undefined && <span className={css.statLabel}>{detail}</span>}
      </>
      return meeting === undefined
        ? <div key={key} className={css.stat}>{body}</div>
        : <button key={key} type="button" className={css.stat} disabled={busy} aria-label={t('editNextMeeting', { title: meeting.title })}
          onClick={() => { onEditMeeting(meeting.id) }}>{body}</button>
    })}
    {onLogMeeting !== undefined && <Button variant="outline" disabled={busy} onClick={onLogMeeting}>{t('logMeeting')}</Button>}
  </div>
}

/** Deliverable name chip coloured by the deliverable's lane colour. */
function LaneTag({ deliverable }: { deliverable: Deliverable }) {
  return <span className={css.laneTag} data-color={deliverable.color}>{deliverable.title}</span>
}

interface TaskRowProps {
  partner: Partnership
  today: CalendarDate
  task: Commitment
  busy: boolean
  highlighted: boolean
  rowRef: (node: HTMLLIElement | null) => void
  t: Translate
  complete: (taskId: string) => void
  onEdit: (taskId: string) => void
}

/** One open task as a list item: title, deliverable, owner, due date (worded when overdue), evidence, and the edit and complete buttons. */
function TaskRow({ partner, today, task, busy, highlighted, rowRef, t, complete, onEdit }: TaskRowProps) {
  const deliverable = partner.deliverables.find(item => item.id === task.deliverableId)
  const overdue = taskState(task, today) === 'overdue'
  const due = task.due === null ? t('noDate') : shortDate(task.due, today)
  return <li ref={rowRef} className={css.activityRow} data-task-id={task.id} data-highlighted={highlighted || undefined}>
    <div>
      <strong className={css.activityTitle}>{task.title}</strong>
      <div className={css.activityMeta}>
        {deliverable ? <LaneTag deliverable={deliverable} /> : <span>{t('noDeliverable')}</span>}
        <span>{t(task.owner)}</span>
        <span className={overdue ? css.danger : undefined}>{overdue ? t('overdueDue', { state: t('taskOverdue'), due }) : due}</span>
      </div>
      {task.evidence && <details>
        <summary>{t('source', { page: task.evidence.page })}</summary>
        <blockquote>{task.evidence.quote}</blockquote>
      </details>}
    </div>
    <div className={css.rowButtons}>
      <Button aria-label={t('editTaskNamed', { title: task.title })} disabled={busy} onClick={() => { onEdit(task.id) }}>{t('editShort')}</Button>
      <Button aria-label={t('complete') + ': ' + task.title} disabled={busy} onClick={() => { complete(task.id) }}>✓</Button>
    </div>
  </li>
}

interface ComingUpProps {
  layout: Pick<DashboardView, 'comingUpDays' | 'comingUpOwner'>
  partner: Partnership
  today: CalendarDate
  busy: boolean
  t: Translate
  complete: (taskId: string) => void
  onAdd: () => void
  onEdit: (taskId: string) => void
  /** Task jumped to from the timeline; expands Later and undated when needed, scrolls to the row, and highlights it briefly. */
  focusedTask?: { id: string; nonce: number } | null | undefined
}

/** Open tasks due soon (overdue included), with later and undated tasks in a disclosure.
 * @param props.partner - Partnership whose open tasks are listed.
 * @param props.layout - Saved options: days ahead listed first, and whose tasks (all, ours, or the partner's) are listed.
 * @param props.today - Day being viewed; tasks due within the saved number of days are listed first.
 * @param props.busy - True while a save is in flight; disables the buttons.
 * @param props.t - Partnerds locale translate.
 * @param props.complete - Called with a task id when its completion button is pressed.
 * @param props.onAdd - Called when the add-commitment button is pressed.
 * @param props.onEdit - Called with a task id when its Edit button is pressed.
 * @param props.focusedTask - Optional task focus request from the timeline; repeats cleanly on repeated clicks via `nonce`.
 * @returns Panel with the add button, the soon-due rows, and the later disclosure.
 */
export function ComingUp({ layout, partner, today, busy, t, complete, onAdd, onEdit, focusedTask = null }: ComingUpProps) {
  const { soon, later } = comingUp(partner, today, layout.comingUpDays, layout.comingUpOwner)
  const laterRef = useRef<HTMLDetailsElement>(null)
  const rowRefs = useRef<Map<string, HTMLLIElement>>(new Map())
  const laterIdsRef = useRef<Set<string>>(new Set())
  laterIdsRef.current = new Set(later.map(item => item.id))
  const [highlightedTaskId, setHighlightedTaskId] = useState<string | null>(null)
  useEffect(() => {
    if (focusedTask === null) return
    const { id } = focusedTask
    if (laterIdsRef.current.has(id) && laterRef.current !== null) laterRef.current.open = true
    const row = rowRefs.current.get(id)
    if (row !== undefined) {
      const reduceMotion = typeof window !== 'undefined'
        && typeof window.matchMedia === 'function'
        && window.matchMedia('(prefers-reduced-motion: reduce)').matches
      if (typeof row.scrollIntoView === 'function') {
        row.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'center' })
      }
      setHighlightedTaskId(id)
      const timer = setTimeout(() => { setHighlightedTaskId(current => current === id ? null : current) }, TASK_HIGHLIGHT_MS)
      return () => { clearTimeout(timer) }
    }
    return undefined
  }, [focusedTask])
  const bindRow = (id: string) => (node: HTMLLIElement | null) => {
    if (node === null) rowRefs.current.delete(id)
    else rowRefs.current.set(id, node)
  }
  const rows = (tasks: readonly Commitment[]) => <ul className={css.activityList} role="list">
    {tasks.map(task =>
      <TaskRow key={task.id} partner={partner} today={today} task={task} busy={busy} highlighted={highlightedTaskId === task.id}
        rowRef={bindRow(task.id)} t={t} complete={complete} onEdit={onEdit} />)}
  </ul>
  return <section className={css.panel} aria-label={t('comingUp')}>
    <div className={css.panelHeading}>
      <h2>{t('comingUp')}</h2>
      <Button disabled={busy} onClick={onAdd}>{t('newCommitment')}</Button>
    </div>
    {soon.length === 0 ? <p>{t('comingUpEmpty', { days: layout.comingUpDays })}</p> : rows(soon)}
    {later.length > 0 && <details ref={laterRef} className={css.activityMore}>
      <summary>{t('laterTasks', { count: later.length })}</summary>
      {rows(later)}
    </details>}
  </section>
}

interface RecentMeetingsProps {
  layout: Pick<DashboardView, 'recentMeetingsCount'>
  partner: Partnership
  today: CalendarDate
  busy: boolean
  t: Translate
  onEdit: (meetingId: string) => void
  /** Pending suggestions per meeting id, shown as a count on the meeting's row. */
  suggestionCounts?: Readonly<Record<string, number>> | undefined
  /** Renders the summary and suggestions of an opened Partnerds Pal meeting with a transcript, in place of its notes. */
  renderInsights?: ((meeting: Meeting) => ReactNode) | undefined
}

/** The most recent meetings, each opening to its notes and the tasks created from it.
 * @param props.partner - Partnership whose meetings and tasks are read.
 * @param props.layout - Saved options: how many meetings are listed.
 * @param props.today - Day being viewed; meetings on or before today are listed.
 * @param props.busy - True while a save is in flight; disables the Edit buttons.
 * @param props.t - Partnerds locale translate.
 * @param props.onEdit - Called with a meeting id when its Edit button is pressed.
 * @param props.suggestionCounts - Pending suggestions per meeting id; a count above zero shows on the row.
 * @param props.renderInsights - Summary and suggestions for an opened Pal meeting with a transcript; rendered only while it is open.
 * @returns Panel with up to the saved count of newest meetings first, or a message when none were held.
 */
export function RecentMeetings({ layout, partner, today, busy, t, onEdit, suggestionCounts, renderInsights }: RecentMeetingsProps) {
  const meetings = recentMeetings(partner, today, layout.recentMeetingsCount)
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set())
  const toggle = (id: string, isOpen: boolean) => {
    setOpen((current) => {
      const next = new Set(current)
      if (isOpen) next.add(id)
      else next.delete(id)
      return next
    })
  }
  return <section className={css.panel} aria-label={t('recentMeetings')}>
    <h2>{t('recentMeetings')}</h2>
    {meetings.length === 0 ? <p>{t('noMeetings')}</p> : <ul className={css.activityList} role="list">
      {meetings.map((meeting) => {
        const tasks = meetingTasks(partner, meeting.id)
        const discussed = partner.deliverables.filter(item => meeting.deliverableIds.includes(item.id))
        const count = suggestionCounts?.[meeting.id] ?? 0
        const insights = renderInsights !== undefined && meeting.source === 'pal' && transcriptFileName(meeting.notes) !== null
        return <li key={meeting.id}>
          <details onToggle={(event) => { toggle(meeting.id, event.currentTarget.open) }}>
            <summary className={css.meetingSummary}>
              <span className={css.activityMeta}>{shortDate(meeting.date, today)}</span>
              <span className={css.activityTitle}>{meeting.title}</span>
              {discussed.map(item => <LaneTag key={item.id} deliverable={item} />)}
              {count > 0 && <span className={css.suggestionBadge}>{count === 1 ? t('suggestionCountOne') : t('suggestionCount', { count })}</span>}
            </summary>
            <div className={css.meetingBody}>
              {insights ? open.has(meeting.id) && renderInsights(meeting) : <p>{meeting.notes || t('noMeetingNotes')}</p>}
              <Button aria-label={t('editMeetingNamed', { title: meeting.title })} disabled={busy} onClick={() => { onEdit(meeting.id) }}>{t('editShort')}</Button>
              {tasks.length > 0 && <>
                <h3>{t('meetingTasks')}</h3>
                <ul>{tasks.map(task => <li key={task.id}>{task.title}</li>)}</ul>
              </>}
            </div>
          </details>
        </li>
      })}
    </ul>}
  </section>
}
