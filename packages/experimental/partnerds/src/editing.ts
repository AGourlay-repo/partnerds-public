/** Pure edits to a partnership's deliverables, tasks, meetings, and contacts; each returns a new record and never mutates its input. */
import { DELIVERABLE_COLORS, TEAMMATES_MAX } from './domain.ts'
import type { CalendarDate, Commitment, DeliverableColor, Meeting, Partnership, Teammate } from './domain.ts'

/** Editable deliverable fields. */
export interface DeliverableInput { title: string; start: CalendarDate | null; due: CalendarDate | null; color: DeliverableColor }

/** Editable task fields. */
export interface TaskInput { title: string; owner: 'us' | 'partner'; due: CalendarDate | null; deliverableId: string | null }

/** Editable meeting fields. */
export interface MeetingInput { date: CalendarDate; title: string; notes: string; deliverableIds: readonly string[] }

/** Editable contact fields. */
export interface ContactInput { name: string; role: string | null; email: string | null }

const find = <T extends { id: string }>(items: readonly T[], id: string, kind: string): { index: number; item: T } => {
  const index = items.findIndex(item => item.id === id)
  if (index < 0) throw new Error(`Unknown ${kind}: ${id}`)
  return { index, item: items[index] as T }
}
const replaceAt = <T>(items: readonly T[], index: number, item: T): T[] => items.map((old, i) => i === index ? item : old)
const requireDeliverables = (partner: Partnership, ids: readonly string[]): void => {
  for (const id of ids) find(partner.deliverables, id, 'deliverable')
}
const unique = (ids: readonly string[]): string[] => [...new Set(ids)]
const task = (input: TaskInput, id: string, meetingId: string | null): Commitment => ({
  id, title: input.title.trim(), owner: input.owner, due: input.due, completed: false, evidence: null,
  deliverableId: input.deliverableId, meetingId,
})

/** Choose the colour for a new deliverable.
 * @param partner - Record whose deliverables already use colours.
 * @returns First palette colour no deliverable uses; once all are used, the palette order repeats by deliverable count.
 */
export function nextDeliverableColor(partner: Partnership): DeliverableColor {
  const used = new Set(partner.deliverables.map(item => item.color))
  return DELIVERABLE_COLORS.find(color => !used.has(color)) ??
    DELIVERABLE_COLORS[partner.deliverables.length % DELIVERABLE_COLORS.length] as DeliverableColor
}

/** Add a manually entered deliverable.
 * @param partner - Record to extend.
 * @param input - Deliverable fields; the title is trimmed.
 * @param id - Caller-generated unique identifier.
 * @returns New record with the deliverable (source manual, no evidence) appended.
 */
export function addDeliverable(partner: Partnership, input: DeliverableInput, id: string): Partnership {
  const item = {
    id, title: input.title.trim(), start: input.start, due: input.due, color: input.color, source: 'manual' as const, evidence: null,
  }
  return { ...partner, deliverables: [...partner.deliverables, item] }
}

/** Change a deliverable's fields, keeping its source and evidence.
 * @param partner - Record to edit.
 * @param id - Deliverable identifier; an unknown one throws.
 * @param input - New fields; the title is trimmed.
 * @returns New record.
 */
export function updateDeliverable(partner: Partnership, id: string, input: DeliverableInput): Partnership {
  const { index, item: old } = find(partner.deliverables, id, 'deliverable')
  const updated = { ...old, title: input.title.trim(), start: input.start, due: input.due, color: input.color }
  return { ...partner, deliverables: replaceAt(partner.deliverables, index, updated) }
}

/** Remove a deliverable, keeping its tasks and meetings.
 * @param partner - Record to edit.
 * @param id - Deliverable identifier; an unknown one throws.
 * @returns New record where tasks of the deliverable are unassigned and meetings no longer list it.
 */
export function removeDeliverable(partner: Partnership, id: string): Partnership {
  find(partner.deliverables, id, 'deliverable')
  return {
    ...partner,
    deliverables: partner.deliverables.filter(item => item.id !== id),
    commitments: partner.commitments.map(item => item.deliverableId === id ? { ...item, deliverableId: null } : item),
    meetings: partner.meetings.map(item => ({ ...item, deliverableIds: item.deliverableIds.filter(other => other !== id) })),
  }
}

/** Add a manually entered task.
 * @param partner - Record to extend.
 * @param input - Task fields; the title is trimmed and an unknown deliverable throws.
 * @param id - Caller-generated unique identifier.
 * @returns New record with an open task that has no evidence or meeting.
 */
export function addTask(partner: Partnership, input: TaskInput, id: string): Partnership {
  if (input.deliverableId !== null) requireDeliverables(partner, [input.deliverableId])
  return { ...partner, commitments: [...partner.commitments, task(input, id, null)] }
}

/** Add a task that came from a meeting, such as an accepted suggested action item.
 * @param partner - Record to extend.
 * @param meetingId - Meeting the task came from; an unknown one throws.
 * @param input - Task fields; the title is trimmed and an unknown deliverable throws.
 * @param id - Caller-generated unique identifier.
 * @returns New record with an open task linked to the meeting; a task's deliverable is also added to that meeting's deliverables
 *   discussed when it is not already listed.
 */
export function addMeetingTask(partner: Partnership, meetingId: string, input: TaskInput, id: string): Partnership {
  const { index, item: meeting } = find(partner.meetings, meetingId, 'meeting')
  const { deliverableId } = input
  if (deliverableId !== null) requireDeliverables(partner, [deliverableId])
  const discussed = deliverableId === null || meeting.deliverableIds.includes(deliverableId)
    ? partner.meetings : replaceAt(partner.meetings, index, { ...meeting, deliverableIds: [...meeting.deliverableIds, deliverableId] })
  return { ...partner, meetings: discussed, commitments: [...partner.commitments, task(input, id, meetingId)] }
}

/** The goal suggested tasks are added under: an existing deliverable, none, or a new deliverable with these fields. */
export type GoalTarget = { deliverableId: string | null } | { title: string; start: CalendarDate | null; due: CalendarDate | null }

/** Add tasks suggested by a meeting under one goal, first creating that goal when it is new.
 * @param partner - Record to extend.
 * @param meetingId - Meeting the tasks came from; an unknown one throws.
 * @param goal - Existing deliverable id or null, or a new deliverable's fields; an empty new title throws.
 * @param tasks - Task titles, owners, and due dates, in order.
 * @param ids - Caller-generated id for a new deliverable and one id per task, in the order of `tasks`.
 * @returns New record with the new deliverable (next unused colour) and every task linked to the meeting and the goal, plus the goal's
 *   deliverable id (null for none).
 */
export function addMeetingGoalWithTasks(
  partner: Partnership, meetingId: string, goal: GoalTarget, tasks: readonly Omit<TaskInput, 'deliverableId'>[],
  ids: { goal: string; tasks: readonly string[] },
): { partner: Partnership; deliverableId: string | null } {
  let record = partner
  let deliverableId: string | null
  if ('title' in goal) {
    const title = goal.title.trim()
    if (title === '') throw new Error('Name the new goal, or choose an existing one.')
    record = addDeliverable(record, { title, start: goal.start, due: goal.due, color: nextDeliverableColor(record) }, ids.goal)
    deliverableId = ids.goal
  } else deliverableId = goal.deliverableId
  tasks.forEach((input, index) => {
    const id = ids.tasks[index]
    if (id === undefined) throw new Error('Each task needs an id.')
    record = addMeetingTask(record, meetingId, { ...input, deliverableId }, id)
  })
  return { partner: record, deliverableId }
}

/** Change a task's fields, keeping its completion, evidence, and meeting.
 * @param partner - Record to edit.
 * @param id - Task identifier; an unknown one throws.
 * @param input - New fields; the title is trimmed and an unknown deliverable throws.
 * @returns New record.
 */
export function updateTask(partner: Partnership, id: string, input: TaskInput): Partnership {
  const { index, item: old } = find(partner.commitments, id, 'task')
  if (input.deliverableId !== null) requireDeliverables(partner, [input.deliverableId])
  const next: Commitment = { ...old, title: input.title.trim(), owner: input.owner, due: input.due, deliverableId: input.deliverableId }
  return { ...partner, commitments: replaceAt(partner.commitments, index, next) }
}

/** Remove a task.
 * @param partner - Record to edit.
 * @param id - Task identifier; an unknown one throws.
 * @returns New record without the task.
 */
export function removeTask(partner: Partnership, id: string): Partnership {
  find(partner.commitments, id, 'task')
  return { ...partner, commitments: partner.commitments.filter(item => item.id !== id) }
}

/** Log a manual meeting together with the tasks it produced.
 * @param partner - Record to extend.
 * @param input - Meeting fields; the title is trimmed, duplicate deliverable links are dropped in order, and unknown ones throw.
 * @param meetingId - Caller-generated unique meeting identifier.
 * @param tasks - Tasks created from the meeting.
 * @param taskIds - One caller-generated unique identifier per task, in task order; a different count throws.
 * @returns New record with the meeting (source manual) and tasks that reference it.
 */
export function logMeeting(
  partner: Partnership, input: MeetingInput, meetingId: string, tasks: readonly TaskInput[], taskIds: readonly string[],
): Partnership {
  if (taskIds.length !== tasks.length) throw new Error('Provide one ID per task')
  requireDeliverables(partner, input.deliverableIds)
  for (const item of tasks) if (item.deliverableId !== null) requireDeliverables(partner, [item.deliverableId])
  const meeting: Meeting = {
    id: meetingId, date: input.date, title: input.title.trim(), notes: input.notes,
    deliverableIds: unique(input.deliverableIds), source: 'manual',
  }
  return {
    ...partner,
    meetings: [...partner.meetings, meeting],
    commitments: [...partner.commitments, ...tasks.map((item, i) => task(item, taskIds[i] as string, meetingId))],
  }
}

/** Change a meeting's fields, keeping its source.
 * @param partner - Record to edit.
 * @param id - Meeting identifier; an unknown one throws.
 * @param input - New fields; the title is trimmed, duplicate deliverable links are dropped in order, and unknown ones throw.
 * @returns New record.
 */
export function updateMeeting(partner: Partnership, id: string, input: MeetingInput): Partnership {
  const { index, item: old } = find(partner.meetings, id, 'meeting')
  requireDeliverables(partner, input.deliverableIds)
  const next: Meeting = {
    ...old, date: input.date, title: input.title.trim(), notes: input.notes, deliverableIds: unique(input.deliverableIds),
  }
  return { ...partner, meetings: replaceAt(partner.meetings, index, next) }
}

const optionalText = (value: string | null): string | null => value === null ? null : value.trim() || null
const contactFrom = (id: string, input: ContactInput): Teammate => ({
  id, name: input.name.trim(), role: optionalText(input.role), email: optionalText(input.email),
})

/** Remove a meeting, keeping the tasks created from it.
 * @param partner - Record to edit.
 * @param id - Meeting identifier; an unknown one throws.
 * @returns New record where those tasks no longer reference a meeting.
 */
export function removeMeeting(partner: Partnership, id: string): Partnership {
  find(partner.meetings, id, 'meeting')
  return {
    ...partner,
    meetings: partner.meetings.filter(item => item.id !== id),
    commitments: partner.commitments.map(item => item.meetingId === id ? { ...item, meetingId: null } : item),
  }
}

/** Add a contact to a partnership.
 * @param partner - Record to extend; throws when the partnership already lists {@link TEAMMATES_MAX} contacts.
 * @param input - Contact fields; name, role, and email are trimmed, and blank optional fields become null.
 * @param id - Caller-generated unique identifier.
 * @returns New record with the contact appended.
 */
export function addContact(partner: Partnership, input: ContactInput, id: string): Partnership {
  if (partner.contacts.length >= TEAMMATES_MAX) throw new Error(`A partnership can have at most ${TEAMMATES_MAX} contacts.`)
  return { ...partner, contacts: [...partner.contacts, contactFrom(id, input)] }
}

/** Change a contact's fields, keeping its identifier and position.
 * @param partner - Record to edit.
 * @param id - Contact identifier; an unknown one throws.
 * @param input - New fields; name, role, and email are trimmed, and blank optional fields become null.
 * @returns New record.
 */
export function updateContact(partner: Partnership, id: string, input: ContactInput): Partnership {
  const { index, item: old } = find(partner.contacts, id, 'contact')
  return { ...partner, contacts: replaceAt(partner.contacts, index, contactFrom(old.id, input)) }
}

/** Remove a contact from a partnership.
 * @param partner - Record to edit.
 * @param id - Contact identifier; an unknown one throws.
 * @returns New record without the contact.
 */
export function removeContact(partner: Partnership, id: string): Partnership {
  find(partner.contacts, id, 'contact')
  return { ...partner, contacts: partner.contacts.filter(item => item.id !== id) }
}
