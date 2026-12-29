/** Timeline ranges, positions, lanes, and activity lists derived from one partnership. */
import { expect, test } from 'vitest'
import { calendarDate, createPartnership, emptyTerm } from '../src/domain.ts'
import type { Commitment, Deliverable, Meeting, Partnership, PartnershipId } from '../src/domain.ts'
import { addDays, comingUp, daysBetween, deliverableDueDate, meetingTasks, monthStarts, nextMeeting, nextTask, offsetOf, orderLanes, recentMeetings, spanWithin, splitCompleted, taskState, timelineLanes, timelineRange, undatedTasks } from '../src/timeline.ts'

const d = calendarDate
const today = d('2026-09-11')
function task(
  id: string, due: string | null, completed: boolean, deliverableId: string | null, meetingId: string | null = null,
): Commitment {
  return { id, title: id, owner: 'us', due: due === null ? null : d(due), completed, evidence: null, deliverableId, meetingId }
}
const product: Deliverable = { id: 'p', title: 'Product', start: d('2026-07-01'), due: d('2026-11-01'), color: 'lime', source: 'manual', evidence: null }
const event: Deliverable = { id: 'e', title: 'Event', start: null, due: null, color: 'peach', source: 'manual', evidence: null }
const undated: Deliverable = { id: 'u', title: 'Undated', start: null, due: null, color: 'blue', source: 'manual', evidence: null }
const kickoff: Meeting = { id: 'k', date: d('2026-06-20'), title: 'Kickoff', notes: '', deliverableIds: ['p'], source: 'manual' }
const update: Meeting = { id: 'm', date: d('2026-09-03'), title: 'Update', notes: '', deliverableIds: [], source: 'manual' }
const planned: Meeting = { id: 'n', date: d('2026-09-24'), title: 'Planning', notes: '', deliverableIds: [], source: 'manual' }
function partner(overrides: Partial<Partnership> = {}): Partnership {
  return { ...createPartnership('real:t' as PartnershipId, 'T', d('2026-06-01')), ...overrides }
}
const full = partner({
  term: { ...emptyTerm(), start: d('2026-06-15'), end: d('2027-02-25') },
  deliverables: [product, event, undated],
  meetings: [kickoff, update, planned],
  commitments: [
    task('done', '2026-07-20', true, 'p', 'k'), task('late', '2026-09-09', false, 'p'), task('soon', '2026-09-18', false, 'e', 'm'),
    task('far', '2026-10-15', false, 'e'), task('nodate', null, false, null), task('loose', '2026-09-20', false, null),
  ],
})

test('dates add and subtract in whole calendar days', () => {
  expect(addDays(d('2026-09-30'), 1)).toBe('2026-10-01')
  expect(addDays(d('2026-03-01'), -1)).toBe('2026-02-28')
  expect(daysBetween(today, d('2027-02-25'))).toBe(167)
})

test('task state distinguishes done, open, and overdue; due today is not overdue', () => {
  expect(taskState(task('a', '2026-09-01', true, null), today)).toBe('done')
  expect(taskState(task('b', '2026-09-10', false, null), today)).toBe('overdue')
  expect(taskState(task('c', '2026-09-11', false, null), today)).toBe('open')
  expect(taskState(task('d', null, false, null), today)).toBe('open')
})

test('term zoom spans the agreement term; month and quarter zoom follow today', () => {
  expect(timelineRange(full, 'term', today)).toEqual({ start: '2026-06-15', end: '2027-02-25' })
  expect(timelineRange(full, 'month', today)).toEqual({ start: '2026-09-04', end: '2026-10-04' })
  expect(timelineRange(full, 'quarter', today)).toEqual({ start: '2026-08-12', end: '2026-11-10' })
})

test('without a term the range spans the earliest to the latest dated item', () => {
  const noTerm = { ...full, term: emptyTerm() }
  expect(timelineRange(noTerm, 'term', today)).toEqual({ start: '2026-06-20', end: '2026-11-01' })
})

test('a single dated item gets a range padded by 15 days on each side', () => {
  expect(timelineRange(partner({ meetings: [update] }), 'term', today)).toEqual({ start: '2026-08-19', end: '2026-09-18' })
})

test('a start-only term later than every item gets a padded range from the first to the last dated item', () => {
  const late = partner({ term: { ...emptyTerm(), start: d('2026-12-01') }, meetings: [update] })
  expect(timelineRange(late, 'term', today)).toEqual({ start: '2026-08-19', end: '2026-12-16' })
})

test('an end-only term runs from the earliest dated item to the term end', () => {
  const endOnly = { ...full, term: { ...emptyTerm(), end: d('2027-02-25') } }
  expect(timelineRange(endOnly, 'term', today)).toEqual({ start: '2026-06-20', end: '2027-02-25' })
})

test('a one-day term and a term that starts after it ends get a padded range of the dated items', () => {
  const items = [kickoff, planned]
  const oneDay = partner({ term: { ...emptyTerm(), start: d('2026-09-01'), end: d('2026-09-01') }, meetings: items })
  expect(timelineRange(oneDay, 'term', today)).toEqual({ start: '2026-06-05', end: '2026-10-09' })
  const inverted = partner({ term: { ...emptyTerm(), start: d('2026-11-01'), end: d('2026-09-01') }, meetings: items })
  expect(timelineRange(inverted, 'term', today)).toEqual({ start: '2026-06-05', end: '2026-11-16' })
})

test('items outside a valid term do not widen the range', () => {
  const narrow = partner({ term: { ...emptyTerm(), start: d('2026-09-01'), end: d('2026-10-01') }, meetings: [kickoff, planned], deliverables: [product] })
  expect(timelineRange(narrow, 'term', today)).toEqual({ start: '2026-09-01', end: '2026-10-01' })
})

test('a partner with nothing dated has no term range', () => {
  expect(timelineRange(partner(), 'term', today)).toBeNull()
})

test('offsets are fractions inside the range and null outside it', () => {
  const range = { start: d('2026-09-01'), end: d('2026-09-11') }
  expect(offsetOf(d('2026-09-01'), range)).toBe(0)
  expect(offsetOf(d('2026-09-06'), range)).toBe(0.5)
  expect(offsetOf(d('2026-09-11'), range)).toBe(1)
  expect(offsetOf(d('2026-08-31'), range)).toBeNull()
  expect(offsetOf(d('2026-09-12'), range)).toBeNull()
})

test('spans clamp to the range edges and vanish when wholly outside', () => {
  const range = { start: d('2026-09-01'), end: d('2026-09-11') }
  expect(spanWithin({ start: d('2026-08-01'), end: d('2026-09-06') }, range)).toEqual({ from: 0, to: 0.5 })
  expect(spanWithin({ start: d('2026-09-06'), end: d('2026-12-01') }, range)).toEqual({ from: 0.5, to: 1 })
  expect(spanWithin({ start: d('2026-07-01'), end: d('2026-08-01') }, range)).toBeNull()
})

test('month starts inside the range are listed in order', () => {
  expect(monthStarts({ start: d('2026-08-12'), end: d('2026-11-10') })).toEqual(['2026-09-01', '2026-10-01', '2026-11-01'])
  expect(monthStarts({ start: d('2026-09-01'), end: d('2026-09-30') })).toEqual(['2026-09-01'])
})

test('month starts roll over the year boundary', () => {
  expect(monthStarts({ start: d('2026-11-15'), end: d('2027-02-10') })).toEqual(['2026-12-01', '2027-01-01', '2027-02-01'])
})

test('lanes follow deliverable order with linked tasks sorted by due date and progress counts', () => {
  const lanes = timelineLanes(full, today)
  expect(lanes.map(lane => lane.deliverable?.id ?? null)).toEqual(['p', 'e', 'u', null])
  expect(lanes[0]!.tasks.map(item => [item.task.id, item.state])).toEqual([['done', 'done'], ['late', 'overdue']])
  expect([lanes[0]!.done, lanes[0]!.total]).toEqual([1, 2])
  expect(lanes[0]!.span).toEqual({ start: '2026-07-01', end: '2026-11-01' })
  expect(lanes[1]!.span).toEqual({ start: '2026-09-18', end: '2026-10-15' })
  expect(lanes[2]!.span).toBeNull()
  expect([lanes[2]!.done, lanes[2]!.total]).toEqual([0, 0])
  expect(lanes[3]!.tasks.map(item => item.task.id)).toEqual(['loose', 'nodate'])
  expect([lanes[3]!.span, undatedTasks(lanes[3]!), undatedTasks(lanes[0]!)]).toEqual([null, 1, 0])
})

test('there is no unassigned lane when every task has a deliverable', () => {
  expect(timelineLanes(partner({ deliverables: [product], commitments: [task('x', null, false, 'p')] }), today)).toHaveLength(1)
})

test('the term range includes tasks linked to no deliverable and keeps today visible without a term', () => {
  expect(timelineRange(partner({ commitments: [task('a', '2026-09-20', false, null), task('b', '2026-10-20', false, null)] }), 'term', today))
    .toEqual({ start: '2026-08-27', end: '2026-10-20' })
  expect(timelineRange(partner({ commitments: [task('a', null, false, null)] }), 'term', today)).toBeNull()
})

test('term zoom extends past today when all dated items are in the past and no term end is set', () => {
  const past = partner({
    meetings: [{ id: 'old', date: d('2026-08-01'), title: 'Old call', notes: '', deliverableIds: [], source: 'manual' }],
    commitments: [task('late', '2026-08-20', false, null)],
  })
  const range = timelineRange(past, 'term', today)!
  expect(range).toEqual({ start: '2026-08-01', end: '2026-09-26' })
  const at = offsetOf(today, range)
  expect(at).not.toBeNull()
  expect(at!).toBeGreaterThan(0)
  expect(at!).toBeLessThan(1)

  const singlePast = partner({ meetings: [{ id: 'old', date: d('2026-07-01'), title: 'Old', notes: '', deliverableIds: [], source: 'manual' }] })
  expect(timelineRange(singlePast, 'term', today)).toEqual({ start: '2026-06-16', end: '2026-09-26' })

  const endsToday = partner({
    meetings: [{ id: 'old', date: d('2026-08-01'), title: 'Old', notes: '', deliverableIds: [], source: 'manual' }],
    commitments: [task('due-today', '2026-09-11', false, null)],
  })
  expect(timelineRange(endsToday, 'term', today)).toEqual({ start: '2026-08-01', end: '2026-09-26' })
})

test('deliverableDueDate returns the explicit due date, else the latest linked task due date, else null', () => {
  const explicit = { ...event, id: 'explicit', due: d('2026-10-01') }
  const derived = { ...event, id: 'derived', start: d('2026-09-01'), due: null }
  const empty = { ...event, id: 'empty', start: d('2026-09-01'), due: null }
  const record = partner({
    deliverables: [explicit, derived, empty],
    commitments: [
      task('t1', '2026-10-20', false, 'explicit'),
      task('t2', '2026-09-18', true, 'derived'),
      task('t3', '2026-11-30', false, 'derived'),
      task('t4', null, false, 'derived'),
      task('t5', null, false, 'empty'),
    ],
  })
  expect(deliverableDueDate(record, explicit)).toBe('2026-10-01')
  expect(deliverableDueDate(record, derived)).toBe('2026-11-30')
  expect(deliverableDueDate(record, empty)).toBeNull()
})

test('the unassigned lane stays last even when it has the most overdue tasks', () => {
  const lanes = timelineLanes(partner({ deliverables: [product, event], commitments: [task('late', '2026-09-01', false, null)] }), today)
  for (const order of ['agreement', 'due', 'behind'] as const) {
    expect(orderLanes(lanes, order, today).map(lane => lane.deliverable?.id ?? null)).toEqual(['p', 'e', null])
  }
})

test('a lane span ends at a linked task due after a due-only deliverable', () => {
  const dueOnly: Deliverable = { ...event, id: 'due-only', due: d('2026-10-01') }
  const lanes = timelineLanes(partner({ deliverables: [dueOnly], commitments: [task('after-due', '2026-10-05', false, 'due-only')] }), today)
  expect(lanes[0]!.span).toEqual({ start: '2026-10-01', end: '2026-10-05' })
})

test('a lane span starts at a linked task due before a start-only deliverable', () => {
  const startOnly: Deliverable = { ...event, id: 'start-only', start: d('2026-09-01') }
  const lanes = timelineLanes(partner({ deliverables: [startOnly], commitments: [task('before-start', '2026-08-15', false, 'start-only')] }), today)
  expect(lanes[0]!.span).toEqual({ start: '2026-08-15', end: '2026-09-01' })
})

test('lane tasks without due dates sort last', () => {
  const lanes = timelineLanes(partner({ deliverables: [event], commitments: [task('x', null, false, 'e'), task('y', '2026-09-20', false, 'e')] }), today)
  expect(lanes[0]!.tasks.map(item => item.task.id)).toEqual(['y', 'x'])
})

test('lane tasks with equal due dates keep record order, as do undated tasks', () => {
  const tasks = [task('a', '2026-09-20', false, 'e'), task('b', null, false, 'e'), task('c', '2026-09-20', false, 'e'), task('d', null, false, 'e')]
  const lanes = timelineLanes(partner({ deliverables: [event], commitments: tasks }), today)
  expect(lanes[0]!.tasks.map(item => item.task.id)).toEqual(['a', 'c', 'b', 'd'])
})

test('coming up lists overdue and soon-due open tasks; the rest are later', () => {
  const { soon, later } = comingUp(full, today, 14, 'all')
  expect(soon.map(item => item.id)).toEqual(['late', 'soon', 'loose'])
  expect(later.map(item => item.id)).toEqual(['far', 'nodate'])
})

test('the next task is the open task due first: overdue before upcoming, undated last, record order on ties', () => {
  expect(nextTask(full)?.id).toBe('late')
  const open = (id: string, due: string | null) => task(id, due, false, null)
  expect(nextTask(partner({ commitments: [open('none', null), open('later', '2026-10-01'), open('first', '2026-09-20')] }))?.id).toBe('first')
  expect(nextTask(partner({ commitments: [open('none', null), open('only-dated', '2026-10-01')] }))?.id).toBe('only-dated')
  expect(nextTask(partner({ commitments: [open('undated-a', null), open('undated-b', null)] }))?.id).toBe('undated-a')
  expect(nextTask(partner({ commitments: [open('tie-a', '2026-09-20'), open('tie-b', '2026-09-20')] }))?.id).toBe('tie-a')
})

test('completed tasks are never the next task and a partner without open tasks has none', () => {
  expect(nextTask(partner({ commitments: [task('done', '2026-01-01', true, null), task('open', '2026-12-01', false, null)] }))?.id).toBe('open')
  expect(nextTask(partner({ commitments: [task('done', '2026-01-01', true, null)] }))).toBeNull()
  expect(nextTask(partner())).toBeNull()
})

test('recent meetings exclude today and later, newest first; the next meeting is the earliest from today', () => {
  expect(recentMeetings(full, today, 3).map(item => item.id)).toEqual(['m', 'k'])
  expect(recentMeetings(full, today, 1).map(item => item.id)).toEqual(['m'])
  expect(nextMeeting(full, today)?.id).toBe('n')
  expect(nextMeeting(full, d('2026-12-01'))).toBeNull()
})

test('meeting tasks are the tasks created from that meeting', () => {
  expect(meetingTasks(full, 'm').map(item => item.id)).toEqual(['soon'])
  expect(meetingTasks(full, 'missing')).toEqual([])
})

test('meeting order does not depend on record order, and same-day meetings keep record order', () => {
  function meeting(id: string, date: string): Meeting { return { id, date: d(date), title: id, notes: '', deliverableIds: [], source: 'manual' } }
  const ascending = partner({ meetings: [meeting('a', '2026-09-01'), meeting('b', '2026-09-03'), meeting('c', '2026-09-03'), meeting('f1', '2026-09-20'), meeting('f2', '2026-09-30')] })
  const descending = partner({ meetings: [...ascending.meetings].reverse() })
  expect(recentMeetings(ascending, today, 5).map(item => item.id)).toEqual(['b', 'c', 'a'])
  expect(recentMeetings(descending, today, 5).map(item => item.id)).toEqual(['c', 'b', 'a'])
  expect(nextMeeting(ascending, today)?.id).toBe('f1')
  expect(nextMeeting(descending, today)?.id).toBe('f1')
  const sameDay = partner({ meetings: [meeting('x', '2026-09-20'), meeting('y', '2026-09-20')] })
  expect(nextMeeting(sameDay, today)?.id).toBe('x')
  const held = partner({ meetings: [meeting('t', '2026-09-11')] })
  expect(nextMeeting(held, today)).toBeNull()
  expect(recentMeetings(held, today, 5).map(item => item.id)).toEqual(['t'])
})

test('coming up filters both lists by owner and keeps every task for all', () => {
  const owned = partner({ commitments: [
    { ...task('ours', '2026-09-12', false, null), owner: 'us' }, { ...task('theirs', '2026-09-12', false, null), owner: 'partner' },
    { ...task('theirs-far', '2026-12-01', false, null), owner: 'partner' }, { ...task('ours-far', '2026-12-01', false, null), owner: 'us' },
  ] })
  const ids = (list: Commitment[]) => list.map(item => item.id)
  expect(ids(comingUp(owned, today, 14, 'all').soon)).toEqual(['ours', 'theirs'])
  expect(ids(comingUp(owned, today, 14, 'us').soon)).toEqual(['ours'])
  expect(ids(comingUp(owned, today, 14, 'us').later)).toEqual(['ours-far'])
  expect(ids(comingUp(owned, today, 14, 'partner').soon)).toEqual(['theirs'])
  expect(ids(comingUp(owned, today, 14, 'partner').later)).toEqual(['theirs-far'])
})

test('coming up window follows the days given', () => {
  const week = comingUp(full, today, 7, 'all')
  expect(week.soon.map(item => item.id)).toEqual(['late', 'soon'])
  expect(week.later.map(item => item.id)).toEqual(['loose', 'far', 'nodate'])
  expect(comingUp(full, today, 30, 'all').soon.map(item => item.id)).toEqual(['late', 'soon', 'loose'])
  expect(comingUp(full, today, 30, 'all').later.map(item => item.id)).toEqual(['far', 'nodate'])
})

/** Lanes for deliverables with the given due dates and task due dates (past dates are overdue on `today`). */
function lanesFor(specs: readonly (readonly [id: string, due: string | null, tasks: readonly (readonly [string, boolean])[]])[]) {
  const deliverables = specs.map(([id, due]): Deliverable => ({ ...event, id, title: id, due: due === null ? null : d(due) }))
  const commitments = specs.flatMap(([id, , tasks]) => tasks.map(([due, completed], i) => task(`${id}-${i}`, due, completed, id)))
  return timelineLanes(partner({ deliverables, commitments }), today)
}
const laneIds = (lanes: ReturnType<typeof timelineLanes>) => lanes.map(lane => lane.deliverable?.id ?? null)

test('agreement order keeps record order and returns a new array', () => {
  const lanes = lanesFor([['b', '2026-12-01', []], ['a', '2026-10-01', []]])
  const ordered = orderLanes(lanes, 'agreement', today)
  expect(laneIds(ordered)).toEqual(['b', 'a'])
  expect(ordered).not.toBe(lanes)
})

test('due order sorts by deliverable due date, undated last, ties in record order', () => {
  const lanes = lanesFor([['none', null, []], ['late', '2026-12-01', []], ['tie1', '2026-10-01', []], ['tie2', '2026-10-01', []], ['none2', null, []]])
  expect(laneIds(orderLanes(lanes, 'due', today))).toEqual(['tie1', 'tie2', 'late', 'none', 'none2'])
})

test('behind order sorts by overdue count descending, then due date, undated last', () => {
  const lanes = lanesFor([
    ['clean-late', '2026-12-01', [['2026-09-20', false]]],
    ['one-overdue', '2026-11-01', [['2026-09-01', false], ['2026-09-01', true]]],
    ['two-overdue', '2026-12-31', [['2026-09-01', false], ['2026-09-10', false]]],
    ['clean-undated', null, []],
    ['clean-early', '2026-10-01', []],
  ])
  expect(laneIds(orderLanes(lanes, 'behind', today))).toEqual(['two-overdue', 'one-overdue', 'clean-early', 'clean-late', 'clean-undated'])
})

test('splitCompleted separates lanes whose tasks are all done and keeps order', () => {
  const lanes = lanesFor([
    ['finished', null, [['2026-09-01', true]]], ['partly', null, [['2026-09-01', true], ['2026-09-30', false]]],
    ['empty', null, []], ['finished2', null, [['2026-09-02', true], ['2026-09-02', true]]],
  ])
  const { open, completed } = splitCompleted(lanes)
  expect(laneIds(completed)).toEqual(['finished', 'finished2'])
  expect(laneIds(open)).toEqual(['partly', 'empty'])
})
