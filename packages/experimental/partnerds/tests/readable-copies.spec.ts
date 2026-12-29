/** Readable Markdown copies of a partnership and its meetings. */
import { expect, test } from 'vitest'
import { calendarDate, createPartnership } from '../src/domain.ts'
import type { Evidence, Partnership, PartnershipId } from '../src/domain.ts'
import { examplePortfolio } from '../src/examples.ts'
import { meetingFileName, meetingMarkdown, partnershipMarkdown } from '../src/readable-copies.ts'

function northline(): Partnership {
  const example = examplePortfolio().find(item => item.name === 'Northline Outdoors')!
  return { ...example, example: false }
}

const evidence = (page: number): Evidence => ({ documentId: 'a1', version: 1, page, quote: 'quoted' })

test('Partnership.md lists the term, deliverables with their tasks, and meetings newest first', () => {
  const text = partnershipMarkdown(northline())
  const order = ['## Summary', '## Stage', '## Attention', '## Term', '## Deliverables', '## Tasks without a deliverable', '## Meetings']
  expect(order.map(heading => text.indexOf(heading))).toEqual([...order.map(heading => text.indexOf(heading))].sort((a, b) => a - b))
  expect(order.every(heading => text.includes(heading))).toBe(true)
  expect(text).toContain('- Start: 2026-06-15')
  expect(text).toContain('- End: 2027-02-25')
  expect(text).toContain('- Value: $25,000')
  expect(text).not.toContain('## Commitments')
  expect(text.match(/^### /gm)).toHaveLength(4)
  expect(text).toContain('### Co-branded product')
  expect(text).toContain('- [x] Share logo usage guide (Our team, due 2026-07-20)')
  expect(text).toContain('- [ ] Approve hang-tag artwork proof (Partner, due 2026-09-18)')
  expect(text).toContain('- Dates: 2026-09-15 to 2026-10-24')
  const meetings = text.slice(text.indexOf('## Meetings'))
  const dates = [...meetings.matchAll(/^- (\d{4}-\d{2}-\d{2}) /gm)].map(match => match[1])
  expect(dates).toEqual(['2026-09-24', '2026-09-03', '2026-07-15', '2026-06-20'])
  expect(meetings).toMatch(/\[Fall planning meeting\]\(Meetings\/2026-09-24%20Fall%20planning%20meeting--[0-9a-f]{12}\.md\)/)
})

test('a deliverable with no dates or tasks and parenthesised meeting titles stay readable and linkable', () => {
  const base = northline()
  const partner: Partnership = {
    ...base, commitments: [{ id: 't', title: 'Loose task', owner: 'us', due: null, completed: false, evidence: null, deliverableId: null, meetingId: null }],
    deliverables: [{ id: 'd', title: 'Bare', start: null, due: null, color: 'lime', source: 'manual', evidence: null }],
    meetings: [{ id: 'm', date: calendarDate('2026-01-02'), title: 'Review (Q1)', notes: '', deliverableIds: [], source: 'manual' }],
  }
  const text = partnershipMarkdown(partner)
  expect(text).toContain('- Dates: not recorded')
  expect(text).toContain('- Tasks: none recorded')
  expect(text).toContain('- [ ] Loose task (Our team, no due date)')
  expect(text).toContain('Review%20%28Q1%29')
  expect(text).toContain('[Review (Q1)]')
})

test('a bare partnership says what is not recorded in every section', () => {
  const text = partnershipMarkdown(createPartnership('p' as PartnershipId, 'Bare Co', calendarDate('2026-09-11')))
  expect(text).toContain('## Term\n\nNot recorded.')
  expect(text).toContain('## Deliverables\n\nNone recorded.')
  expect(text).toContain('## Tasks without a deliverable\n\nNone recorded.')
  expect(text).toContain('## Meetings\n\nNone recorded.')
  expect(text).toContain('No summary recorded.')
})

test('agreement page references appear wherever evidence exists', () => {
  const base = northline()
  const partner: Partnership = {
    ...base, summaryEvidence: evidence(1),
    term: { ...base.term, startEvidence: evidence(2), endEvidence: evidence(3), valueEvidence: evidence(4) },
    deliverables: [{ ...base.deliverables[0]!, evidence: evidence(5) }],
    commitments: [{ ...base.commitments[0]!, evidence: evidence(6) }],
  }
  const text = partnershipMarkdown(partner)
  for (const page of [1, 2, 3, 4, 5, 6]) expect(text).toContain(`(agreement page ${page})`)
})

test('a partial term shows the missing parts as not recorded', () => {
  const base = northline()
  const text = partnershipMarkdown({ ...base, term: { ...base.term, start: null, value: null } })
  expect(text).toContain('- Start: Not recorded')
  expect(text).toContain('- End: 2027-02-25')
  expect(text).toContain('- Value: Not recorded')
})

test('a meeting file shows its date, deliverables discussed, notes, and tasks from it', () => {
  const partner = northline()
  const meeting = partner.meetings.find(item => item.title === 'Social campaign kickoff')!
  const text = meetingMarkdown(partner, meeting)
  expect(text.startsWith('# Social campaign kickoff\n')).toBe(true)
  expect(text).toContain('Date: 2026-09-03')
  expect(text).toContain('## Deliverables discussed\n\n- Social campaign')
  expect(text).toContain('## Notes\n\nPartner wants Reels first.')
  expect(text).toContain('## Tasks from this meeting\n\n- [ ] Send three post drafts for review (Our team, due 2026-09-22)')
  expect(text.endsWith('\n')).toBe(true)
})

test('a meeting with nothing recorded says so', () => {
  const partner = northline()
  const meeting = { ...partner.meetings[0]!, id: 'empty', notes: '', deliverableIds: ['gone'] }
  const text = meetingMarkdown(partner, meeting)
  expect(text).toContain('## Deliverables discussed\n\nNone recorded.')
  expect(text).toContain('No notes recorded.')
  expect(text).toContain('## Tasks from this meeting\n\nNone recorded.')
})

test('meeting file names combine date, title, and a stable suffix', () => {
  const meeting = northline().meetings[0]!
  expect(meetingFileName(meeting)).toMatch(/^2026-06-20 Kickoff call--[0-9a-f]{12}\.md$/)
  expect(meetingFileName({ ...meeting, title: '///' })).toMatch(/^2026-06-20--[0-9a-f]{12}\.md$/)
})

test('half-dated deliverables, an end-only term, and same-day meetings render in a stable order', () => {
  const base = northline()
  const day = calendarDate('2026-05-05')
  const partner: Partnership = {
    ...base, term: { ...base.term, start: null, end: null, value: '$1' },
    deliverables: [
      { id: 'a', title: 'From only', start: day, due: null, color: 'lime', source: 'manual', evidence: null },
      { id: 'b', title: 'Due only', start: null, due: day, color: 'blue', source: 'manual', evidence: null },
    ],
    meetings: [
      { id: 'm2', date: day, title: 'Second', notes: 'n', deliverableIds: [], source: 'manual' },
      { id: 'm1', date: day, title: 'First', notes: 'n', deliverableIds: [], source: 'manual' },
    ],
  }
  const text = partnershipMarkdown(partner)
  expect(text).toContain('- Dates: from 2026-05-05')
  expect(text).toContain('- Dates: due 2026-05-05')
  expect(text).toContain('- Start: Not recorded')
  expect(text.indexOf('[First]')).toBeLessThan(text.indexOf('[Second]'))
})
