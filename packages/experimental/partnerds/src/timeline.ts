/** Pure projections behind the partner timeline dashboard; no React and no storage. */
import type { CalendarDate, Commitment, Deliverable, Meeting, Partnership } from './domain.ts'

/** Visible span of the partner timeline. */
export type TimelineZoom = 'term' | 'quarter' | 'month'

/** Inclusive calendar range shown on the timeline. */
export interface TimelineRange { start: CalendarDate; end: CalendarDate }

/** Marker state of one task: completed, not yet due, or past due and incomplete. */
export type TaskState = 'done' | 'open' | 'overdue'

/** A task with its state on a given day. */
export interface TimelineTask { task: Commitment; state: TaskState }

/**
 * One lane: a deliverable with its linked tasks, or (with `deliverable` null) the tasks linked to no deliverable.
 * `span` runs from the earliest to the latest of the deliverable's start, its due date, and its linked tasks' due dates;
 * it is null when none of them exist, and always null for the unassigned lane, which has no deliverable dates to span.
 */
export interface TimelineLane {
  deliverable: Deliverable | null
  tasks: TimelineTask[]
  done: number
  total: number
  span: TimelineRange | null
}

const DAY_MS = 86_400_000
const FALLBACK_PADDING_DAYS = 15
const MONTH_BEFORE_DAYS = 7
const MONTH_AFTER_DAYS = 23
const QUARTER_BEFORE_DAYS = 30
const QUARTER_AFTER_DAYS = 60

function epoch(date: CalendarDate): number { return Date.parse(`${date}T00:00:00.000Z`) }
function fromEpoch(ms: number): CalendarDate { return new Date(ms).toISOString().slice(0, 10) as CalendarDate }

/** Add whole calendar days.
 * @param date - Starting calendar date.
 * @param days - Days to add; negative values subtract.
 * @returns The shifted calendar date.
 */
export function addDays(date: CalendarDate, days: number): CalendarDate { return fromEpoch(epoch(date) + days * DAY_MS) }

/** Whole days from one calendar date to another.
 * @param from - Earlier date.
 * @param to - Later date.
 * @returns Day count; negative when `to` precedes `from`.
 */
export function daysBetween(from: CalendarDate, to: CalendarDate): number { return Math.round((epoch(to) - epoch(from)) / DAY_MS) }

/** Classify a task on a day; a task due today is not overdue.
 * @param task - Task to classify.
 * @param today - Day being viewed.
 * @returns Marker state.
 */
export function taskState(task: Commitment, today: CalendarDate): TaskState {
  if (task.completed) return 'done'
  return task.due !== null && task.due < today ? 'overdue' : 'open'
}

function extent(dates: readonly (CalendarDate | null)[]): TimelineRange | null {
  const present = dates.filter((date): date is CalendarDate => date !== null).sort()
  const start = present[0]
  const end = present.at(-1)
  return start === undefined || end === undefined ? null : { start, end }
}

/** Visible range for a zoom level.
 * Term zoom spans the agreement term, taking a missing term start or end from the earliest or latest dated value
 * (term dates, deliverable dates, task due dates, and meeting dates); items outside a valid term are not included.
 * When the term start is not before the term end, or only one dated value exists,
 * the range is the earliest to the latest dated value padded by 15 days on each side.
 * Unset term bounds extend 15 days past today when every dated value lies on one side of today, keeping the today line visible.
 * Quarter and month zoom follow today.
 * @param partner - Partnership whose dated values set the term range.
 * @param zoom - Zoom level.
 * @param today - Day being viewed.
 * @returns Range with `start` before `end`, or null for term zoom when nothing is dated.
 */
export function timelineRange(partner: Partnership, zoom: TimelineZoom, today: CalendarDate): TimelineRange | null {
  if (zoom === 'month') return { start: addDays(today, -MONTH_BEFORE_DAYS), end: addDays(today, MONTH_AFTER_DAYS) }
  if (zoom === 'quarter') return { start: addDays(today, -QUARTER_BEFORE_DAYS), end: addDays(today, QUARTER_AFTER_DAYS) }
  const items = extent([
    partner.term.start, partner.term.end,
    ...partner.deliverables.flatMap(item => [item.start, item.due]),
    ...partner.commitments.map(item => item.due),
    ...partner.meetings.map(item => item.date),
  ])
  if (items === null) return null
  const rawStart = partner.term.start ?? items.start
  const rawEnd = partner.term.end ?? items.end
  const base = rawStart < rawEnd
    ? { start: rawStart, end: rawEnd }
    : { start: addDays(items.start, -FALLBACK_PADDING_DAYS), end: addDays(items.end, FALLBACK_PADDING_DAYS) }
  const start = partner.term.start === null && base.start >= today ? addDays(today, -FALLBACK_PADDING_DAYS) : base.start
  const end = partner.term.end === null && base.end <= today ? addDays(today, FALLBACK_PADDING_DAYS) : base.end
  return { start, end }
}

/** Position of a date inside a range.
 * @param date - Date to place.
 * @param range - Visible range; requires `range.start < range.end` (every range from `timelineRange` satisfies it).
 * @returns Fraction from 0 (range start) to 1 (range end), or null outside the range.
 */
export function offsetOf(date: CalendarDate, range: TimelineRange): number | null {
  return date < range.start || date > range.end ? null : fraction(date, range)
}

function fraction(date: CalendarDate, range: TimelineRange): number {
  return (epoch(date) - epoch(range.start)) / (epoch(range.end) - epoch(range.start))
}

/** Clamp a dated span to a range.
 * @param span - Span to place.
 * @param range - Visible range; requires `range.start < range.end` (every range from `timelineRange` satisfies it).
 * @returns Start and end fractions, or null when the span lies wholly outside the range.
 */
export function spanWithin(span: TimelineRange, range: TimelineRange): { from: number; to: number } | null {
  if (span.end < range.start || span.start > range.end) return null
  const start = span.start < range.start ? range.start : span.start
  const end = span.end > range.end ? range.end : span.end
  return { from: fraction(start, range), to: fraction(end, range) }
}

/** First days of months inside a range, for axis labels.
 * @param range - Visible range.
 * @returns Month starts in order.
 */
export function monthStarts(range: TimelineRange): CalendarDate[] {
  const starts: CalendarDate[] = []
  let cursor = `${range.start.slice(0, 7)}-01` as CalendarDate
  if (cursor < range.start) cursor = nextMonth(cursor)
  while (cursor <= range.end) { starts.push(cursor); cursor = nextMonth(cursor) }
  return starts
}

function nextMonth(date: CalendarDate): CalendarDate {
  const [year, month] = [Number(date.slice(0, 4)), Number(date.slice(5, 7))]
  return (month === 12 ? `${year + 1}-01-01` : `${year}-${String(month + 1).padStart(2, '0')}-01`) as CalendarDate
}

function byDue(a: Commitment, b: Commitment): number {
  if (a.due === b.due) return 0
  if (a.due === null) return 1
  if (b.due === null) return -1
  return a.due < b.due ? -1 : 1
}

function lane(deliverable: Deliverable | null, linked: Commitment[], today: CalendarDate, span: TimelineRange | null): TimelineLane {
  const tasks = linked.sort(byDue).map(task => ({ task, state: taskState(task, today) }))
  return { deliverable, tasks, done: tasks.filter(item => item.state === 'done').length, total: tasks.length, span }
}

/** Lanes in record order: one per deliverable, then one unassigned lane when any task is linked to no deliverable.
 * @param partner - Partnership to project.
 * @param today - Day being viewed.
 * @returns Lanes with their tasks sorted by due date (undated last).
 */
export function timelineLanes(partner: Partnership, today: CalendarDate): TimelineLane[] {
  const lanes = partner.deliverables.map((deliverable) => {
    const linked = partner.commitments.filter(item => item.deliverableId === deliverable.id)
    return lane(deliverable, linked, today, extent([deliverable.start, deliverable.due, ...linked.map(item => item.due)]))
  })
  const unassigned = partner.commitments.filter(item => item.deliverableId === null)
  return unassigned.length > 0 ? [...lanes, lane(null, unassigned, today, null)] : lanes
}

/** Effective due date of a deliverable: its explicit due date, else the latest due date among its linked tasks.
 * @param partner - Partnership containing the deliverable and its tasks.
 * @param deliverable - Deliverable to inspect.
 * @returns Explicit due date, latest linked task due date, or null when neither is dated.
 */
export function deliverableDueDate(partner: Partnership, deliverable: Deliverable): CalendarDate | null {
  if (deliverable.due !== null) return deliverable.due
  const linked = partner.commitments.filter(item => item.deliverableId === deliverable.id)
  return extent(linked.map(item => item.due))?.end ?? null
}

/** Tasks in a lane that have no due date and so have no marker on the track.
 * @param lane - Lane to count.
 * @returns Number of undated tasks.
 */
export function undatedTasks(lane: TimelineLane): number { return lane.tasks.filter(item => item.task.due === null).length }

/** Lane order: record order, by deliverable due date, or most overdue tasks first. */
export type LaneOrder = 'agreement' | 'due' | 'behind'

function byDueDate(a: CalendarDate | null, b: CalendarDate | null): number {
  if (a === b) return 0
  if (a === null) return 1
  if (b === null) return -1
  return a < b ? -1 : 1
}

/** Reorder lanes; the unassigned lane stays last in every order.
 * @param lanes - Lanes in record order.
 * @param order - `agreement` keeps record order; `due` sorts by deliverable due date, undated last;
 * `behind` sorts by overdue task count (most first), then by deliverable due date, undated last.
 * @param today - Day being viewed; sets which open tasks are overdue.
 * @returns A new array; equal lanes keep record order.
 */
export function orderLanes(lanes: readonly TimelineLane[], order: LaneOrder, today: CalendarDate): TimelineLane[] {
  const overdue = (item: TimelineLane): number => item.tasks.filter(entry => taskState(entry.task, today) === 'overdue').length
  const due = (item: TimelineLane): CalendarDate | null => item.deliverable?.due ?? null
  const compare = {
    agreement: () => 0,
    due: (a: TimelineLane, b: TimelineLane) => byDueDate(due(a), due(b)),
    behind: (a: TimelineLane, b: TimelineLane) => overdue(b) - overdue(a) || byDueDate(due(a), due(b)),
  }[order]
  const assigned = lanes.filter(item => item.deliverable !== null)
  return [...assigned.sort(compare), ...lanes.filter(item => item.deliverable === null)]
}

/** Separate lanes whose tasks are all done from the rest.
 * @param lanes - Lanes in display order.
 * @returns `completed` holds lanes with at least one task and every task done; `open` holds the others. Both keep input order.
 */
export function splitCompleted(lanes: readonly TimelineLane[]): { open: TimelineLane[]; completed: TimelineLane[] } {
  const isCompleted = (lane: TimelineLane): boolean => lane.total > 0 && lane.done === lane.total
  return { open: lanes.filter(lane => !isCompleted(lane)), completed: lanes.filter(isCompleted) }
}

function openByDue(partner: Partnership): Commitment[] { return partner.commitments.filter(item => !item.completed).sort(byDue) }

/** The open task due first.
 * @param partner - Partnership to read.
 * @returns The open task with the earliest due date (overdue before upcoming; ties keep record order),
 * else the first undated open task, or null when none is open.
 */
export function nextTask(partner: Partnership): Commitment | null { return openByDue(partner)[0] ?? null }

/** Open tasks split into those due within a window (including overdue) and the rest.
 * @param partner - Partnership to read.
 * @param today - Day being viewed.
 * @param days - Window length after today.
 * @param owner - `all` keeps every open task; `us` or `partner` keeps only tasks with that owner, in both lists.
 * @returns `soon` sorted by due date, and `later` (later or undated) sorted by due date with undated last.
 */
export function comingUp(
  partner: Partnership, today: CalendarDate, days: number, owner: 'all' | Commitment['owner'],
): { soon: Commitment[]; later: Commitment[] } {
  const limit = addDays(today, days)
  const open = openByDue(partner).filter(item => owner === 'all' || item.owner === owner)
  const isSoon = (item: Commitment): boolean => item.due !== null && item.due <= limit
  return { soon: open.filter(isSoon), later: open.filter(item => !isSoon(item)) }
}

/** Meetings held on or before today, newest first.
 * @param partner - Partnership to read.
 * @param today - Day being viewed; meetings after it are not recent.
 * @param count - Maximum meetings returned.
 * @returns Recent meetings.
 */
export function recentMeetings(partner: Partnership, today: CalendarDate, count: number): Meeting[] {
  const held = partner.meetings.filter(item => item.date <= today)
  return held.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0)).slice(0, count)
}

/** The earliest meeting strictly after today.
 * @param partner - Partnership to read.
 * @param today - Day being viewed.
 * @returns Next meeting, or null.
 */
export function nextMeeting(partner: Partnership, today: CalendarDate): Meeting | null {
  return partner.meetings.filter(item => item.date > today).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))[0] ?? null
}

/** Tasks created from one meeting.
 * @param partner - Partnership to read.
 * @param meetingId - Meeting identity.
 * @returns Linked tasks in record order.
 */
export function meetingTasks(partner: Partnership, meetingId: string): Commitment[] {
  return partner.commitments.filter(item => item.meetingId === meetingId)
}
