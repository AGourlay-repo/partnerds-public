/** Focused regression tests for the partnership domain before UI integration. */
import assert from 'node:assert/strict'
import { expect, test } from 'vitest'
import { acceptAgreement, calendarDate, createPartnership, DELIVERABLE_COLORS, emptyTerm, partnerGroups, partnershipAttention, portfolioGrowth, stageAt, websiteUrl } from '../src/domain.ts'
import type { AgreementProposal, AgreementSelection, Partnership, PartnershipId } from '../src/domain.ts'
import { exampleAgreement, examplePortfolio } from '../src/examples.ts'

const none: AgreementSelection = { summary: false, term: false, deliverableIds: [], commitmentIds: [] }

test('manual records start with unknown health and no invented past', () => {
  const record = createPartnership('real:one' as PartnershipId, '  New Partner  ', calendarDate('2026-09-11'))
  assert.equal(record.name, 'New Partner')
  assert.equal(record.example, false)
  assert.equal(partnershipAttention(record, calendarDate('2026-09-11')).status, 'unknown')
  assert.equal(stageAt(record, calendarDate('2026-09-10')), null)
  assert.throws(() => createPartnership(record.id, ' ', record.created))
})

test('date input rejects impossible days and time-bearing values', () => {
  for (const date of ['2026-02-29', '2026-13-01', '2026-09-11T00:00:00Z', '11/09/2026']) {
    assert.throws(() => calendarDate(date))
  }
  assert.equal(calendarDate('2024-02-29'), '2024-02-29')
})

test('growth uses dated history and counts renewal as active', () => {
  const dates = ['2026-05-01', '2026-06-30', '2026-07-31', '2026-08-31'].map(calendarDate)
  assert.deepEqual(portfolioGrowth(examplePortfolio(), dates).map(point => point.active), [0, 1, 2, 3])
})

test('history resolves by date even when input changes are not sorted', () => {
  const partner = examplePortfolio()[0]!
  partner.stageHistory = [
    { date: calendarDate('2026-09-01'), stage: 'closed' },
    { date: calendarDate('2026-06-15'), stage: 'active' },
  ]
  assert.equal(stageAt(partner, calendarDate('2026-08-31')), 'active')
  assert.equal(stageAt(partner, calendarDate('2026-09-01')), 'closed')
})

test('agreement review applies only selected facts without mutating the original', () => {
  const original = examplePortfolio()[0]!
  const proposal = exampleAgreement()
  const result = acceptAgreement(original, proposal, { ...none, summary: true })
  assert.equal(result.partner.summary, proposal.summary!.value)
  assert.equal(result.summaryEvidence?.page, 1)
  assert.deepEqual(result.partner.commitments, original.commitments)
  assert.deepEqual(result.partner.summaryEvidence, proposal.summary!.evidence)
  assert.notEqual(original.summary, proposal.summary!.value)
  assert.equal(result.partner.attention.status, 'unknown')
})

test('repeated approval cannot duplicate milestones or replace edited commitments', () => {
  const proposal = exampleAgreement()
  const selection = { ...none, commitmentIds: proposal.commitments.map(item => item.id) }
  const first = acceptAgreement(examplePortfolio()[0]!, proposal, selection).partner
  first.commitments = first.commitments.map(item => ({ ...item, title: 'User-edited title' }))
  const second = acceptAgreement(first, proposal, selection).partner
  assert.equal(second.commitments.length, first.commitments.length)
  assert.equal(second.commitments.filter(item => item.id === proposal.commitments[0]!.id).length, 1)
  assert.equal(second.commitments[0]!.title, 'User-edited title')
})

test('cross-partner and unknown-field approvals fail without changing records', () => {
  const proposal = exampleAgreement()
  assert.throws(() => acceptAgreement(examplePortfolio()[1]!, proposal, { ...none, summary: true }))
  assert.throws(() => acceptAgreement(examplePortfolio()[0]!, proposal, { ...none, commitmentIds: ['missing'] }))
  assert.throws(() => acceptAgreement(examplePortfolio()[0]!, { ...proposal, summary: null }, { ...none, summary: true }))
})

test('overdue commitments explain attention; due today and completed items do not', () => {
  const proposal = exampleAgreement()
  const partner = acceptAgreement({ ...examplePortfolio()[0]!, commitments: [] }, proposal, {
    ...none, commitmentIds: proposal.commitments.map(item => item.id),
  }).partner
  assert.equal(partnershipAttention(partner, calendarDate('2026-09-10')).status, 'unknown')
  assert.equal(partnershipAttention(partner, calendarDate('2026-09-11')).status, 'needs-attention')
  partner.attention = { status: 'at-risk', reasons: ['Example: partner requested an escalation.'] }
  assert.equal(partnershipAttention(partner, calendarDate('2026-09-11')).status, 'at-risk')
  partner.commitments = partner.commitments.map(item => ({ ...item, completed: true }))
  assert.equal(partnershipAttention(partner, calendarDate('2026-09-11')).overdue.length, 0)
})

test('example workspaces are freshly allocated and explicitly labelled', () => {
  const first = examplePortfolio()
  first[0]!.name = 'Changed'
  assert.equal(examplePortfolio()[0]!.name, 'Northline Outdoors')
  assert.ok(first.every(partner => partner.example && partner.id.startsWith('example:')))
})

test('new partnerships start with an empty term, no deliverables or meetings, and empty extensions', () => {
  const record = createPartnership('real:two' as PartnershipId, 'Second Partner', calendarDate('2026-10-06'))
  expect(record.term).toEqual(emptyTerm())
  expect(emptyTerm()).toEqual({ start: null, startEvidence: null, end: null, endEvidence: null, value: null, valueEvidence: null })
  expect(record.deliverables).toEqual([])
  expect(record.meetings).toEqual([])
  expect(record.extensions).toEqual({})
  expect(DELIVERABLE_COLORS).toEqual(['lime', 'blue', 'peach', 'purple', 'teal', 'rose'])
})

const cite = (page: number) => ({ documentId: 'doc-1', version: 1, page, quote: `Quote ${page}` })
const blank = () => createPartnership('real:a' as PartnershipId, 'A', calendarDate('2026-10-01'))
function proposalFor(partner: Partnership): AgreementProposal {
  return {
    id: 'doc-1:proposal', partnershipId: partner.id, summary: null,
    term: { start: calendarDate('2026-11-01'), startEvidence: cite(1), end: null, endEvidence: null, value: '$18,000 CAD', valueEvidence: cite(1) },
    deliverables: [{ id: 'doc-1:deliverable:1', title: 'Spring event', start: null, due: calendarDate('2027-04-15'), color: 'lime', source: 'agreement', evidence: cite(2) }],
    commitments: [{ id: 'doc-1:task:1', title: 'Host the spring event', owner: 'partner', due: calendarDate('2027-04-15'), completed: false, evidence: cite(2), deliverableId: 'doc-1:deliverable:1', meetingId: null }],
  }
}

test('approving a term fills only the parts the agreement states', () => {
  const partner = { ...blank(), term: { ...emptyTerm(), end: calendarDate('2027-10-31') } }
  const result = acceptAgreement(partner, proposalFor(partner), { ...none, term: true }).partner
  assert.deepEqual(result.term, { start: '2026-11-01', startEvidence: cite(1), end: '2027-10-31', endEvidence: null, value: '$18,000 CAD', valueEvidence: cite(1) })
  assert.deepEqual(result.deliverables, [])
  assert.deepEqual(result.commitments, [])
})

test('approving a term leaves the parts the agreement does not state as they are', () => {
  const partner = { ...blank(), term: { start: calendarDate('2026-09-01'), startEvidence: cite(7), end: null, endEvidence: null, value: '$5,000', valueEvidence: cite(7) } }
  const proposal = { ...proposalFor(partner), term: { ...emptyTerm(), end: calendarDate('2027-10-31'), endEvidence: cite(1) } }
  const result = acceptAgreement(partner, proposal, { ...none, term: true }).partner
  assert.deepEqual(result.term, { start: '2026-09-01', startEvidence: cite(7), end: '2027-10-31', endEvidence: cite(1), value: '$5,000', valueEvidence: cite(7) })
})

test('an approved term that would end before it starts is refused', () => {
  const partner = { ...blank(), term: { ...emptyTerm(), end: calendarDate('2026-10-31') } }
  assert.throws(() => acceptAgreement(partner, proposalFor(partner), { ...none, term: true }), /end before it starts/)
})

test('a task keeps its deliverable link only when that deliverable is on the record', () => {
  const partner = blank()
  const proposal = proposalFor(partner)
  const unlinked = acceptAgreement(partner, proposal, { ...none, commitmentIds: ['doc-1:task:1'] }).partner
  assert.equal(unlinked.commitments[0]!.deliverableId, null)
  const both = { ...none, deliverableIds: ['doc-1:deliverable:1'], commitmentIds: ['doc-1:task:1'] }
  const linked = acceptAgreement(partner, proposal, both).partner
  assert.equal(linked.commitments[0]!.deliverableId, 'doc-1:deliverable:1')
  assert.equal(linked.deliverables.length, 1)
  assert.deepEqual(acceptAgreement(linked, proposal, both).partner, linked)
  const later = acceptAgreement({ ...linked, commitments: [] }, proposal, { ...none, commitmentIds: ['doc-1:task:1'] }).partner
  assert.equal(later.commitments[0]!.deliverableId, 'doc-1:deliverable:1')
})

test('an approved deliverable already on the record keeps the user-edited copy', () => {
  const partner = blank()
  const proposal = proposalFor(partner)
  const first = acceptAgreement(partner, proposal, { ...none, deliverableIds: ['doc-1:deliverable:1'] }).partner
  const edited = { ...first, deliverables: first.deliverables.map(item => ({ ...item, title: 'Renamed' })) }
  assert.deepEqual(acceptAgreement(edited, proposal, { ...none, deliverableIds: ['doc-1:deliverable:1'] }).partner, edited)
})

test('unproposed terms and unknown deliverables are refused', () => {
  const partner = blank()
  assert.throws(() => acceptAgreement(partner, { ...proposalFor(partner), term: null }, { ...none, term: true }), /No term was proposed/)
  assert.throws(() => acceptAgreement(partner, proposalFor(partner), { ...none, deliverableIds: ['missing'] }), /Unknown proposed deliverable/)
})

test('a record created before its first recorded stage has no stage yet', () => {
  const partner = { ...blank(), stageHistory: [{ date: calendarDate('2026-10-05'), stage: 'active' as const }] }
  assert.equal(stageAt(partner, calendarDate('2026-10-02')), null)
  assert.equal(stageAt(partner, calendarDate('2026-10-05')), 'active')
})

test.each([
  ['northline.example', 'https://northline.example/'],
  ['  https://www.Northline.example/en  ', 'https://www.northline.example/en'],
  ['www.northline.example/about?x=1', 'https://www.northline.example/about?x=1'],
])('the website %j is stored as %j', (input, stored) => {
  expect(websiteUrl(input)).toBe(stored)
})

test.each(['', 'http://northline.example', 'ftp://northline.example', 'https://user:pw@northline.example', 'localhost', 'https://', 'not a website'])('the website %j is refused', (input) => {
  expect(() => websiteUrl(input)).toThrow()
})

test('partners sort into named groups alphabetically, ignoring case, with ungrouped partners last', () => {
  const rows = [{ id: 'a', group: 'Retail' }, { id: 'b', group: null }, { id: 'c', group: 'breweries' }, { id: 'd', group: 'retail' }, { id: 'e', group: 'Breweries' }]
  expect(partnerGroups(rows)).toEqual([
    { name: 'breweries', partners: [rows[2], rows[4]] },
    { name: 'Retail', partners: [rows[0], rows[3]] },
    { name: null, partners: [rows[1]] },
  ])
  expect(partnerGroups([{ group: 'Retail' }])).toEqual([{ name: 'Retail', partners: [{ group: 'Retail' }] }])
})
