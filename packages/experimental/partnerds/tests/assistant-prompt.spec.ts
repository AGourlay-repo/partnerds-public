/** Model-visible partnership fields stay fixed while canonical records grow. */
import { expect, test } from 'vitest'
import { calendarDate, createPartnership } from '../src/domain.ts'
import type { PartnershipId } from '../src/domain.ts'
import { assistantPrompt, modelRecord } from '../src/assistant-prompt.ts'
import { defaultDashboard } from '../src/schema.ts'

const meetings = [
  { id: 'm-old', date: calendarDate('2026-09-02'), title: 'Kickoff', notes: 'Agreed the launch date.', deliverableIds: ['d1'], source: 'manual' as const },
  { id: 'm-pal', date: calendarDate('2026-10-26'), title: 'Call with Cedar', notes: 'Recorded with Partnerds Pal.', deliverableIds: [], source: 'pal' as const },
  { id: 'm-next', date: calendarDate('2026-12-01'), title: 'Renewal check-in', notes: '', deliverableIds: [], source: 'manual' as const },
]

test('the model record carries meetings newest first and task meeting links, but omits term, deliverables and extensions', () => {
  const record = {
    ...createPartnership('real:one' as PartnershipId, 'Northwind', calendarDate('2026-06-01')),
    extensions: { secret: 'never sent' },
    meetings,
    commitments: [{ id: 't1', title: 'Approve proof', owner: 'partner' as const, due: null, completed: false, evidence: null, deliverableId: 'd1', meetingId: 'm-old' }],
  }
  const projected = modelRecord(record)
  expect(Object.keys(projected)).toEqual(['id', 'name', 'summary', 'workingGroup', 'example', 'created', 'summaryEvidence', 'stageHistory', 'attention', 'commitments', 'meetings'])
  expect(Object.keys(projected.commitments[0]!)).toEqual(['id', 'title', 'owner', 'due', 'completed', 'evidence', 'meetingId'])
  expect(projected.commitments[0]!.meetingId).toBe('m-old')
  expect(projected.meetings.map(item => item.id)).toEqual(['m-next', 'm-pal', 'm-old'])
  expect(projected.meetings[1]).toEqual({ id: 'm-pal', date: '2026-10-26', title: 'Call with Cedar', notes: 'Recorded with Partnerds Pal.', source: 'pal' })
  expect(JSON.stringify(projected)).not.toContain('never sent')
  expect(JSON.stringify(projected)).not.toContain('deliverableId')
})

test('the prompt states the day the question is asked', () => {
  const partner = { ...createPartnership('real:one' as PartnershipId, 'Northwind', calendarDate('2026-06-01')), meetings }
  const request = { scope: partner.id, examples: false, mode: 'ask' as const, prompt: 'When was our last call?', view: defaultDashboard() }
  const input = JSON.parse(assistantPrompt(request, [partner], [], calendarDate('2026-11-13'))) as { today: string; records: { meetings: unknown[] }[] }
  expect(input.today).toBe('2026-11-13')
  expect(input.records[0]!.meetings).toHaveLength(3)
})
