/** Fictional example partners are valid version 3 records that populate the timeline dashboard. */
import { expect, test } from 'vitest'
import { calendarDate } from '../src/domain.ts'
import { examplePortfolio } from '../src/examples.ts'
import { partnershipSchema } from '../src/schema.ts'
import { comingUp, nextMeeting, timelineLanes } from '../src/timeline.ts'

const today = calendarDate('2026-09-11')

test('every example partner passes version 3 validation, including its references', () => {
  for (const partner of examplePortfolio()) expect(partnershipSchema.parse(partner)).toEqual(partner)
})

test('Northline shows four lanes with progress, an overdue task, and a planned meeting', () => {
  const northline = examplePortfolio().find(item => item.name === 'Northline Outdoors')!
  const lanes = timelineLanes(northline, today)
  expect(lanes.map(lane => [lane.deliverable?.title, lane.done, lane.total])).toEqual([
    ['Co-branded product', 3, 4], ['Social campaign', 1, 3], ['Fall event', 1, 3], ['Impact report', 0, 2],
  ])
  expect(comingUp(northline, today, 14, 'all').soon.map(item => item.title)).toEqual([
    'Confirm the fall planning meeting', 'Approve hang-tag artwork proof', 'Send three post drafts for review',
  ])
  expect(nextMeeting(northline, today)?.title).toBe('Fall planning meeting')
  expect(northline.term.value).toBe('$25,000')
})

test('Fieldwork stays empty to show the empty timeline state', () => {
  const fieldwork = examplePortfolio().find(item => item.name === 'Fieldwork Co.')!
  expect([fieldwork.deliverables.length, fieldwork.meetings.length, fieldwork.commitments.length]).toEqual([0, 0, 0])
})
