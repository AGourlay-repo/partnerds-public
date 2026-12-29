/** Partner timeline: deliverable lanes with task markers and expandable task rows, a meetings row, and range zoom.
 * Writes nothing itself; its editor callbacks open the dialogs. */
import { useId, useState } from 'react'
import type { CSSProperties } from 'react'
import { Button, Pill, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { CalendarDate, Commitment, Partnership } from '../domain.ts'
import type { DashboardView } from '../schema.ts'
import {
  monthStarts, offsetOf, orderLanes, spanWithin, splitCompleted, taskState, timelineLanes, timelineRange, undatedTasks,
} from '../timeline.ts'
import type { TaskState, TimelineLane, TimelineRange, TimelineZoom } from '../timeline.ts'
import { shortDate, shortMonth } from './format.ts'
import css from './workspace.module.css'

type Translate = PropsLocale<'partnerds'>['t']

const ZOOMS = ['term', 'quarter', 'month'] as const
const zoomKey = { term: 'zoomTerm', quarter: 'zoomQuarter', month: 'zoomMonth' } as const satisfies Record<TimelineZoom, string>
const stateKey = { done: 'taskDone', open: 'taskOpen', overdue: 'taskOverdue' } as const satisfies Record<TaskState, string>
const LEGEND = [
  ['done', 'legendDone'], ['open', 'legendOpen'], ['overdue', 'legendOverdue'], ['milestone', 'legendMilestone'], ['meeting', 'legendMeeting'],
] as const

/** Above 600px, row metadata past this track fraction is written to the left of its dot so it stays inside the track. */
const META_FLIP_AT = 0.7

/** An item whose date falls inside the visible range, with its track position. */
interface Placed<T> { item: T; date: CalendarDate; at: number }

/** Keep the items whose date is set and inside the range.
 * @param items - Items to place.
 * @param dateOf - Date of one item, or null when it has none.
 * @param range - Visible range.
 * @returns Items in input order with their date and fraction of the range.
 */
function placeInRange<T>(items: readonly T[], dateOf: (item: T) => CalendarDate | null, range: TimelineRange): Placed<T>[] {
  return items.flatMap((item) => {
    const date = dateOf(item)
    const at = date === null ? null : offsetOf(date, range)
    return date !== null && at !== null ? [{ item, date, at }] : []
  })
}

function percent(fraction: number): string { return `${Math.round(fraction * 10_000) / 100}%` }

/** The saved dashboard options that shape the timeline. */
export type TimelineLayout = Pick<DashboardView, 'timelineZoom' | 'meetingsRow' | 'completedDeliverables' | 'laneOrder'>

/** Callbacks that open the editors; the timeline itself never writes. */
export interface TimelineEditors {
  onAddDeliverable: () => void
  onEditDeliverable: (deliverableId: string) => void
  /** Called with the deliverable a new task defaults to, or null from the unassigned lane. */
  onAddTask: (deliverableId: string | null) => void
  onEditTask: (taskId: string) => void
  /** Called with the meeting a Meetings row marker stands for. */
  onEditMeeting: (meetingId: string) => void
  /** Optional handler called when an expanded open task row is clicked to jump to it in Coming up. */
  onSelectTask?: ((taskId: string) => void) | undefined
  /** Optional predicate narrowing which open tasks can jump to Coming up; defaults to every open task. */
  canSelectTask?: ((task: Commitment) => boolean) | undefined
}

interface LaneProps extends Omit<TimelineEditors, 'onAddDeliverable' | 'onEditMeeting'> {
  busy: boolean
  lane: TimelineLane
  range: TimelineRange
  today: CalendarDate
  open: boolean
  setOpen: (open: boolean) => void
  t: Translate
}

/** One lane: label button, bar with progress, task markers, milestone, and (when open) one row per task.
 * The unassigned lane (no deliverable) has no bar, milestone, or Edit button. The toggle's description is its progress and any count of
 * undated tasks, which have no marker, followed by the lane's date span when it has one.
 * The milestone follows the task markers so keyboard focus visits the tasks first.
 */
function Lane({
  lane, busy, range, today, open, setOpen, onEditDeliverable, onAddTask, onEditTask, onSelectTask, canSelectTask, t,
}: LaneProps) {
  const { deliverable, tasks, done, total, span } = lane
  const bar = span === null ? null : spanWithin(span, range)
  const describedId = useId()
  const undated = undatedTasks(lane)
  const doneText = t('laneProgress', { done, total })
  const progress = undated === 0 ? doneText : t('laneProgressUndated', { progress: doneText, count: undated })
  const name = deliverable?.title ?? t('unassignedLane')
  return <div className={css.lane} data-color={deliverable?.color ?? 'none'} data-open={open}>
    <div className={css.laneHead}>
      <button type="button" className={css.laneLabel} aria-expanded={open} aria-label={t('toggleLane', { name })}
        aria-describedby={describedId} onClick={() => { setOpen(!open) }}>
        <span className={css.laneChip}>{name}</span>
        <span id={span === null ? describedId : undefined} className={css.laneProgress}>{progress}</span>
        {span !== null && <span id={describedId} hidden>
          {t('laneSpan', { progress, start: shortDate(span.start, today), end: shortDate(span.end, today) })}
        </span>}
      </button>
      {deliverable && <Button size="sm" className={css.editButton} aria-label={t('editNamed', { name })}
        disabled={busy} onClick={() => { onEditDeliverable(deliverable.id) }}>{t('editShort')}</Button>}
    </div>
    <div className={css.track}>
      {bar && <span className={css.bar} style={{ left: percent(bar.from), width: percent(bar.to - bar.from) }}>
        <span className={css.barFill} style={{ width: total === 0 ? '0%' : percent(done / total) }} />
      </span>}
      {placeInRange(tasks, ({ task }) => task.due, range).map(({ item: { task, state }, date, at }) => {
        const label = t('taskMarker', { title: task.title, state: t(stateKey[state]), due: shortDate(date, today) })
        return <Tooltip key={task.id} label={label} side="top">
          <button type="button" className={css.marker} data-state={state} aria-label={label} style={{ left: percent(at) }}
            onClick={() => { setOpen(true) }} />
        </Tooltip>
      })}
      {placeInRange(deliverable ? [deliverable] : [], item => item.due, range).map(({ date, at }) => {
        const label = t('milestone', { name, date: shortDate(date, today) })
        return <Tooltip key="milestone" label={label} side="top">
          <span className={css.milestone} role="img" tabIndex={0} aria-label={label} style={{ left: percent(at) }} />
        </Tooltip>
      })}
    </div>
    {open && tasks.map(({ task, state }) => {
      const [dot] = placeInRange([task], item => item.due, range)
      const jumpable = onSelectTask !== undefined && !task.completed && (canSelectTask?.(task) ?? true)
      return <div key={task.id} className={css.taskRow} data-jumpable={jumpable || undefined}
        onClick={jumpable
          ? (event) => { if ((event.target as Element).closest('button') === null) onSelectTask(task.id) }
          : undefined}>
        <div className={css.taskRowHead}>
          {jumpable
            ? <button type="button" className={`${css.taskRowTitle} ${css.taskRowJump}`} data-state={state}
              aria-label={t('showTaskInComingUp', { title: task.title })} onClick={() => { onSelectTask(task.id) }}>
              {task.title}
            </button>
            : <span className={css.taskRowTitle} data-state={state}>{task.title}</span>}
          <Button size="sm" className={css.editButton} aria-label={t('editTaskNamed', { title: task.title })}
            disabled={busy} onClick={() => { onEditTask(task.id) }}>{t('editShort')}</Button>
        </div>
        <div className={css.track}>
          {dot && <span className={css.marker} data-state={state} aria-hidden="true" style={{ left: percent(dot.at) }} />}
        </div>
        <span className={css.taskRowMeta} data-side={dot !== undefined && dot.at > META_FLIP_AT ? 'end' : 'start'}
          style={{ '--at': dot?.at ?? 0 } as CSSProperties}>
          {t('taskRowMetaState', { state: t(stateKey[state]), owner: t(task.owner), due: task.due === null ? t('noDate') : shortDate(task.due, today) })}
        </span>
      </div>
    })}
    {open && <div className={css.taskRow}>
      <div className={css.taskRowHead}>
        <Button size="sm" aria-label={t('addTaskToLane', { name })} disabled={busy}
          onClick={() => { onAddTask(deliverable?.id ?? null) }}>
          {t('addTaskShort')}
        </Button>
      </div>
    </div>}
  </div>
}

interface ChartProps extends Omit<TimelineEditors, 'onAddDeliverable'> {
  busy: boolean
  partner: Partnership
  today: CalendarDate
  range: TimelineRange
  lanes: readonly TimelineLane[]
  layout: TimelineLayout
  /** Expanded lanes by deliverable id; null stands for the unassigned lane. */
  opened: ReadonlySet<string | null>
  setLane: (id: string | null, open: boolean) => void
  t: Translate
}

/** The month axis, today line, deliverable lanes, meetings row, and legend over one visible range. */
function Chart({ partner, busy, today, range, lanes, layout, opened, setLane, onEditDeliverable, onAddTask, onEditTask, onEditMeeting,
  onSelectTask, canSelectTask, t }: ChartProps) {
  const [now] = placeInRange([today], date => date, range)
  const [renewal] = placeInRange([partner.term], term => term.end, range)
  const [completedOpen, setCompletedOpen] = useState(false)
  const completedId = useId()
  const collapse = layout.completedDeliverables === 'collapsed'
  const { open: openLanes, completed } = collapse ? splitCompleted(lanes) : { open: lanes, completed: [] }
  const laneRow = (lane: TimelineLane) => {
    const id = lane.deliverable?.id ?? null
    return <Lane key={id ?? ''} lane={lane} busy={busy} range={range} today={today} open={opened.has(id)} t={t}
      setOpen={(open) => { setLane(id, open) }} onEditDeliverable={onEditDeliverable} onAddTask={onAddTask} onEditTask={onEditTask}
      onSelectTask={onSelectTask} canSelectTask={canSelectTask} />
  }
  return <>
    <div className={css.timelineGrid}>
      {now && <div className={css.todayLine} aria-hidden="true" style={{ '--at': now.at } as CSSProperties}>
        <span className={css.todayCaption}>{t('todayMarker')}</span>
      </div>}
      <div className={css.axis}>
        <span />
        <div className={css.track}>
          {placeInRange(monthStarts(range), date => date, range).map(({ date, at }) =>
            <span key={date} className={css.axisLabel} style={{ left: percent(at) }}>{shortMonth(date)}</span>)}
        </div>
      </div>
      {openLanes.map(laneRow)}
      {completed.length > 0 && <button type="button" className={css.completedToggle} aria-expanded={completedOpen}
        aria-controls={completedOpen ? completedId : undefined}
        onClick={() => { setCompletedOpen(!completedOpen) }}>{t('completedLanes', { count: completed.length })}</button>}
      {completedOpen && <div id={completedId}>{completed.map(laneRow)}</div>}
      {(layout.meetingsRow || renewal) && <div className={css.meetingsRow}>
        <span className={css.meetingsLabel}>{layout.meetingsRow ? t('meetingsRow') : null}</span>
        <div className={css.track}>
          {layout.meetingsRow && placeInRange(partner.meetings, meeting => meeting.date, range).map(({ item, date, at }) => {
            const planned = date > today
            const label = t('editMeetingMarker', {
              label: t(planned ? 'plannedMeetingMarker' : 'meetingMarker', { title: item.title, date: shortDate(date, today) }),
            })
            return <Tooltip key={item.id} label={label} side="top">
              <button type="button" className={css.meetingMarker} data-planned={planned} aria-label={label} disabled={busy}
                style={{ left: percent(at) }} onClick={() => { onEditMeeting(item.id) }} />
            </Tooltip>
          })}
          {renewal && <span className={css.renewalCaption} style={{ left: percent(renewal.at) }}>
            {t('renewalMarker', { date: shortDate(renewal.date, today) })}
          </span>}
        </div>
      </div>}
    </div>
    <ul className={css.legend} role="list">
      {LEGEND.map(([mark, key]) => <li key={mark}><span className={css.legendMark} data-mark={mark} aria-hidden="true" />{t(key)}</li>)}
    </ul>
  </>
}

/** Render the timeline of one partnership: lanes per deliverable, a meetings row, a today line, and range zoom.
 * @param props.partner - Partnership whose deliverables, tasks, meetings, and term are shown.
 * @param props.busy - True while a save is in flight; disables every button that opens an editor.
 * @param props.today - Day being viewed; sets the today line, overdue state, and held versus planned meetings.
 * @param props.layout - Saved options: initial zoom, whether the Meetings row shows, whether all-done lanes collapse, and lane order.
 * @param props.t - Partnerds locale translate.
 * @param props.onAddDeliverable - Called when Add deliverable is pressed.
 * @param props.onEditDeliverable - Called with a deliverable id when its lane Edit button is pressed.
 * @param props.onAddTask - Called with a deliverable id, or null for the unassigned lane, when an open lane's Add task button
 * is pressed.
 * @param props.onEditTask - Called with a task id when a lane task row's Edit button is pressed.
 * @param props.onEditMeeting - Called with a meeting id when its marker in the Meetings row is pressed.
 * @param props.onSelectTask - Optional handler called with a task id when a jumpable expanded task row is clicked.
 * @param props.canSelectTask - Optional predicate deciding whether an open task is jumpable.
 * @returns Timeline panel, or an explanation when there is nothing to chart: no lanes (deliverables or tasks) and no meetings to
 * show. Meetings count only while the Meetings row is on, and a renewal marker alone never makes a chart (as a term alone never did).
 */
export function PartnerTimeline({ partner, busy, today, layout, t, onAddDeliverable, onEditDeliverable, onAddTask, onEditTask,
  onEditMeeting, onSelectTask, canSelectTask }:
{ partner: Partnership; busy: boolean; today: CalendarDate; layout: TimelineLayout; t: Translate } & TimelineEditors) {
  // A pill choice lasts only while the saved zoom it was made against is unchanged.
  const [chosen, setChosen] = useState<{ zoom: TimelineZoom; base: TimelineZoom } | null>(null)
  const zoom = chosen !== null && chosen.base === layout.timelineZoom ? chosen.zoom : layout.timelineZoom
  const [opened, setOpened] = useState<ReadonlySet<string | null>>(new Set())
  const lanes = orderLanes(timelineLanes(partner, today), layout.laneOrder, today)
  // Term zoom has no range when nothing is dated; lanes holding only undated tasks still show, over the quarter around today.
  const range = timelineRange(partner, zoom, today) ?? (lanes.some(item => item.total > 0) ? timelineRange(partner, 'quarter', today) : null)
  const outstanding = partner.commitments.filter(item => !item.completed)
  const overdue = outstanding.filter(item => taskState(item, today) === 'overdue').length
  const setLane = (id: string | null, open: boolean) => {
    setOpened((current) => {
      const next = new Set(current)
      if (open) next.add(id)
      else next.delete(id)
      return next
    })
  }
  return <section className={css.panel} aria-label={t('timeline')}>
    <div className={css.timelineHead}>
      <h2>{t('timeline')}</h2>
      <span className={css.timelineSummary}>{t('timelineSummary', { open: outstanding.length, overdue })}</span>
      <Button size="sm" disabled={busy} onClick={onAddDeliverable}>{t('addDeliverable')}</Button>
      <div className={css.zoom} role="group" aria-label={t('timelineRange')}>
        {ZOOMS.map(key => <Pill key={key} active={zoom === key} aria-pressed={zoom === key}
          onClick={() => { setChosen({ zoom: key, base: layout.timelineZoom }) }}>
          {t(zoomKey[key])}
        </Pill>)}
      </div>
    </div>
    {range === null || (lanes.length === 0 && !(layout.meetingsRow && partner.meetings.length > 0))
      ? <p>{t('timelineEmpty')}</p>
      : <Chart partner={partner} busy={busy} today={today} range={range} lanes={lanes} layout={layout} opened={opened}
        setLane={setLane} t={t}
        onEditDeliverable={onEditDeliverable} onAddTask={onAddTask} onEditTask={onEditTask} onEditMeeting={onEditMeeting}
        onSelectTask={onSelectTask} canSelectTask={canSelectTask} />}
  </section>
}
