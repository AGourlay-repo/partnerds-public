/** Regression tests for the pure deliverable, task, meeting, and contact editing operations. */
import assert from 'node:assert/strict'
import { expect, test } from 'vitest'
import { calendarDate, createPartnership, DELIVERABLE_COLORS, TEAMMATES_MAX } from '../src/domain.ts'
import type { Evidence, Partnership, PartnershipId } from '../src/domain.ts'
import {
  addContact, addDeliverable, addTask, logMeeting, nextDeliverableColor, removeContact, removeDeliverable, removeMeeting,
  removeTask, updateContact, updateDeliverable, updateMeeting, updateTask,
} from '../src/editing.ts'
import { partnershipSchema } from '../src/schema.ts'

const d = calendarDate
const evidence: Evidence = { documentId: 'doc', version: 1, page: 1, quote: 'quote' }
const base = (): Partnership => ({
  ...createPartnership('real:p' as PartnershipId, 'Partner', d('2026-01-01')),
  deliverables: [
    { id: 'd1', title: 'One', start: d('2026-01-01'), due: d('2026-02-01'), color: 'lime', source: 'agreement', evidence },
    { id: 'd2', title: 'Two', start: null, due: null, color: 'blue', source: 'manual', evidence: null },
  ],
  meetings: [{ id: 'm1', date: d('2026-01-05'), title: 'Kickoff', notes: 'n', deliverableIds: ['d1', 'd2'], source: 'pal' }],
  contacts: [
    { id: 'c1', name: 'Jordan', role: null, email: null },
    { id: 'c2', name: 'Sarah Kim', role: 'Brand manager', email: 'sarah@example.org' },
  ],
  commitments: [
    { id: 't1', title: 'Task', owner: 'us', due: null, completed: true, evidence, deliverableId: 'd1', meetingId: 'm1' },
    { id: 't2', title: 'Other', owner: 'partner', due: d('2026-03-01'), completed: false, evidence: null, deliverableId: null, meetingId: null },
  ],
})
const valid = (p: Partnership) => {
  const parsed = partnershipSchema.parse(p)
  expect(parsed).toEqual(p)
  return p
}
const frozen = (): { before: string; partner: Partnership } => {
  const partner = base()
  return { before: JSON.stringify(partner), partner }
}

test('new deliverables take the first unused colour and repeat once all are used', () => {
  const p = base()
  assert.equal(nextDeliverableColor(p), 'peach')
  assert.equal(nextDeliverableColor({ ...p, deliverables: [] }), 'lime')
  assert.equal(nextDeliverableColor({ ...p, deliverables: [p.deliverables[1]!] }), 'lime')
  const full = DELIVERABLE_COLORS.map((color, i) => ({ ...p.deliverables[1]!, id: `x${i}`, color }))
  assert.equal(nextDeliverableColor({ ...p, deliverables: full }), 'lime')
  assert.equal(nextDeliverableColor({ ...p, deliverables: [...full, { ...full[0]!, id: 'y' }] }), 'blue')
})

test('addDeliverable trims, marks manual, and does not mutate', () => {
  const { before, partner } = frozen()
  const next = valid(addDeliverable(partner, { title: '  Logo  ', start: null, due: d('2026-05-01'), color: 'rose' }, 'd3'))
  assert.deepEqual(next.deliverables[2], { id: 'd3', title: 'Logo', start: null, due: d('2026-05-01'), color: 'rose', source: 'manual', evidence: null })
  assert.equal(JSON.stringify(partner), before)
})

test('updateDeliverable keeps source and evidence', () => {
  const { before, partner } = frozen()
  const next = valid(updateDeliverable(partner, 'd1', { title: ' Renamed ', start: null, due: null, color: 'teal' }))
  assert.deepEqual(next.deliverables[0], { id: 'd1', title: 'Renamed', start: null, due: null, color: 'teal', source: 'agreement', evidence })
  assert.equal(JSON.stringify(partner), before)
  assert.throws(() => updateDeliverable(partner, 'nope', { title: 'x', start: null, due: null, color: 'lime' }), /Unknown deliverable/)
})

test('removeDeliverable unlinks tasks and meetings', () => {
  const { before, partner } = frozen()
  const next = valid(removeDeliverable(partner, 'd1'))
  assert.deepEqual(next.deliverables.map(item => item.id), ['d2'])
  assert.equal(next.commitments[0]!.deliverableId, null)
  assert.equal(next.commitments[0]!.evidence, evidence)
  assert.deepEqual(next.meetings[0]!.deliverableIds, ['d2'])
  assert.equal(JSON.stringify(partner), before)
  assert.throws(() => removeDeliverable(partner, 'nope'), /Unknown deliverable/)
})

test('addTask, updateTask, and removeTask', () => {
  const { before, partner } = frozen()
  const added = valid(addTask(partner, { title: '  Call  ', owner: 'us', due: d('2026-04-01'), deliverableId: 'd2' }, 't3'))
  assert.deepEqual(added.commitments[2], {
    id: 't3', title: 'Call', owner: 'us', due: d('2026-04-01'), completed: false, evidence: null, deliverableId: 'd2', meetingId: null,
  })
  assert.equal(addTask(partner, { title: 'x', owner: 'us', due: null, deliverableId: null }, 't8').commitments[2]!.deliverableId, null)
  assert.throws(() => addTask(partner, { title: 'x', owner: 'us', due: null, deliverableId: 'nope' }, 't9'), /Unknown deliverable/)
  const updated = valid(updateTask(partner, 't1', { title: ' New ', owner: 'partner', due: d('2026-06-01'), deliverableId: null }))
  assert.deepEqual(updated.commitments[0], {
    id: 't1', title: 'New', owner: 'partner', due: d('2026-06-01'), completed: true, evidence, deliverableId: null, meetingId: 'm1',
  })
  assert.throws(() => updateTask(partner, 'nope', { title: 'x', owner: 'us', due: null, deliverableId: null }), /Unknown task/)
  assert.throws(() => updateTask(partner, 't1', { title: 'x', owner: 'us', due: null, deliverableId: 'nope' }), /Unknown deliverable/)
  assert.deepEqual(valid(removeTask(partner, 't1')).commitments.map(item => item.id), ['t2'])
  assert.throws(() => removeTask(partner, 'nope'), /Unknown task/)
  assert.equal(JSON.stringify(partner), before)
})

test('logMeeting adds a manual meeting with de-duplicated links and its tasks', () => {
  const { before, partner } = frozen()
  const next = valid(logMeeting(
    partner,
    { date: d('2026-02-02'), title: '  Sync  ', notes: 'notes', deliverableIds: ['d2', 'd1', 'd2'] },
    'm2',
    [{ title: ' Follow up ', owner: 'partner', due: null, deliverableId: 'd1' }, { title: 'Send', owner: 'us', due: d('2026-02-09'), deliverableId: null }],
    ['t3', 't4'],
  ))
  assert.deepEqual(next.meetings[1], { id: 'm2', date: d('2026-02-02'), title: 'Sync', notes: 'notes', deliverableIds: ['d2', 'd1'], source: 'manual' })
  assert.deepEqual(next.commitments.slice(2).map(item => [item.id, item.title, item.meetingId, item.completed, item.evidence]), [
    ['t3', 'Follow up', 'm2', false, null], ['t4', 'Send', 'm2', false, null],
  ])
  assert.equal(JSON.stringify(partner), before)
  assert.throws(() => logMeeting(partner, { date: d('2026-02-02'), title: 'x', notes: '', deliverableIds: [] }, 'm2', [], ['t3']), /one ID per task/)
  assert.throws(() => logMeeting(partner, { date: d('2026-02-02'), title: 'x', notes: '', deliverableIds: ['nope'] }, 'm2', [], []), /Unknown deliverable/)
})

test('updateMeeting keeps source and removes duplicate links', () => {
  const { before, partner } = frozen()
  const next = valid(updateMeeting(partner, 'm1', { date: d('2026-01-06'), title: ' Retitled ', notes: '', deliverableIds: ['d2', 'd2'] }))
  assert.deepEqual(next.meetings[0], { id: 'm1', date: d('2026-01-06'), title: 'Retitled', notes: '', deliverableIds: ['d2'], source: 'pal' })
  assert.equal(JSON.stringify(partner), before)
  assert.throws(() => updateMeeting(partner, 'nope', { date: d('2026-01-06'), title: 'x', notes: '', deliverableIds: [] }), /Unknown meeting/)
})

test('removeMeeting keeps the tasks it created', () => {
  const { before, partner } = frozen()
  const next = valid(removeMeeting(partner, 'm1'))
  assert.deepEqual(next.meetings, [])
  assert.equal(next.commitments[0]!.meetingId, null)
  assert.equal(next.commitments.length, 2)
  assert.equal(JSON.stringify(partner), before)
  assert.throws(() => removeMeeting(partner, 'nope'), /Unknown meeting/)
})

test('addContact, updateContact, and removeContact trim, clear optional fields, and keep immutability', () => {
  const { before, partner } = frozen()
  const added = valid(addContact(partner, { name: '  Alex Rivera  ', role: ' Partnerships Lead ', email: ' alex@example.org ' }, 'c3'))
  assert.deepEqual(added.contacts[2], { id: 'c3', name: 'Alex Rivera', role: 'Partnerships Lead', email: 'alex@example.org' })
  const minimal = valid(addContact(partner, { name: 'Pat', role: '   ', email: null }, 'c4'))
  assert.deepEqual(minimal.contacts[2], { id: 'c4', name: 'Pat', role: null, email: null })

  const updated = valid(updateContact(partner, 'c1', { name: ' Jordan Ellis ', role: 'VP Marketing', email: 'jordan@example.org' }))
  assert.deepEqual(updated.contacts[0], { id: 'c1', name: 'Jordan Ellis', role: 'VP Marketing', email: 'jordan@example.org' })
  assert.deepEqual(updated.contacts[1], partner.contacts[1])

  const cleared = valid(updateContact(partner, 'c2', { name: 'Sarah Kim', role: '  ', email: '' }))
  assert.deepEqual(cleared.contacts[1], { id: 'c2', name: 'Sarah Kim', role: null, email: null })

  const removed = valid(removeContact(partner, 'c1'))
  assert.deepEqual(removed.contacts.map(item => item.id), ['c2'])

  assert.throws(() => updateContact(partner, 'nope', { name: 'x', role: null, email: null }), /Unknown contact/)
  assert.throws(() => removeContact(partner, 'nope'), /Unknown contact/)
  const fullContacts = Array.from({ length: TEAMMATES_MAX }, (_, i) => ({ id: `p-${i}`, name: `Person ${i}`, role: null, email: null }))
  assert.throws(() => addContact({ ...partner, contacts: fullContacts }, { name: 'Extra', role: null, email: null }, 'overflow'), /at most/)
  assert.equal(JSON.stringify(partner), before)
})
