/** Agreement facts become a reviewable proposal; approving it yields valid records and repeats add nothing. */
import { expect, test } from 'vitest'
import { validateExtraction } from '../src/agreement-context.ts'
import { agreementProposal, withoutEvidence } from '../src/agreement-proposal.ts'
import { acceptAgreement, calendarDate, createPartnership } from '../src/domain.ts'
import type { Partnership, PartnershipId } from '../src/domain.ts'
import { partnershipSchema } from '../src/schema.ts'

const pages = [
  'Sponsorship agreement between Tidewater Outfitters and the Example Trust. The term begins November 1, 2026 and ends October 31, 2027. The total sponsorship value is $18,000 CAD.',
  'Tidewater Outfitters will co-host a spring cleanup event by April 15, 2027. The Example Trust will send a quarterly impact report by January 31, 2027. Agreement effective date is November 1, 2026.',
]
const termQuote = 'The term begins November 1, 2026 and ends October 31, 2027.'
const valueQuote = 'The total sponsorship value is $18,000 CAD.'
const eventQuote = 'Tidewater Outfitters will co-host a spring cleanup event by April 15, 2027.'
const reportQuote = 'The Example Trust will send a quarterly impact report by January 31, 2027.'
const extraction = validateExtraction({
  summary: ' A one-year sponsorship for a spring cleanup event. ',
  value: { display: '$18,000 CAD', page: 1, quote: valueQuote },
  term: { start: { date: '2026-11-01', page: 1, quote: termQuote }, end: { date: '2027-10-31', page: 1, quote: termQuote } },
  deliverables: [
    { title: 'Spring cleanup event', start: null, due: '2027-04-15', page: 2, quote: eventQuote },
    { title: 'Impact reporting', start: '2026-11-01', due: '2027-10-31', page: 2, quote: reportQuote },
  ],
  items: [
    { title: 'Co-host the spring cleanup event', owner: 'Tidewater Outfitters', due: '2027-04-15', timing: null, deliverable: ' spring CLEANUP event', page: 2, quote: eventQuote },
    { title: 'Agreement effective date', owner: null, due: '2026-11-01', timing: null, deliverable: null, page: 2, quote: 'Agreement effective date is November 1, 2026.' },
    { title: 'Send the quarterly impact report', owner: 'The Example Trust', due: '2027-01-31', timing: null, deliverable: 'Quarterly reports', page: 2, quote: reportQuote },
  ],
}, pages)
const partner = (): Partnership => createPartnership('real:tidewater' as PartnershipId, 'Tidewater Outfitters', calendarDate('2026-10-08'))
const cite = (page: number, quote: string) => ({ documentId: 'doc-1', version: 1, page, quote })

test('proposes the cited term, value, deliverables, tasks, and summary without changing the record', () => {
  const record = partner()
  const proposal = agreementProposal(record, 'doc-1', extraction)
  expect(proposal.id).toBe('doc-1:proposal')
  expect(proposal.partnershipId).toBe('real:tidewater')
  expect(proposal.term).toEqual({
    start: '2026-11-01', startEvidence: cite(1, termQuote),
    end: '2027-10-31', endEvidence: cite(1, termQuote),
    value: '$18,000 CAD', valueEvidence: cite(1, valueQuote),
  })
  expect(proposal.deliverables).toEqual([
    { id: 'doc-1:deliverable:1', title: 'Spring cleanup event', start: null, due: '2027-04-15', color: 'lime', source: 'agreement', evidence: cite(2, eventQuote) },
    { id: 'doc-1:deliverable:2', title: 'Impact reporting', start: '2026-11-01', due: '2027-10-31', color: 'blue', source: 'agreement', evidence: cite(2, reportQuote) },
  ])
  expect(proposal.commitments).toEqual([
    { id: 'doc-1:task:1', title: 'Co-host the spring cleanup event', owner: 'partner', due: '2027-04-15', completed: false, evidence: cite(2, eventQuote), deliverableId: 'doc-1:deliverable:1', meetingId: null },
    { id: 'doc-1:task:3', title: 'Send the quarterly impact report', owner: 'us', due: '2027-01-31', completed: false, evidence: cite(2, reportQuote), deliverableId: null, meetingId: null },
  ])
  expect(proposal.summary).toEqual({ value: 'A one-year sponsorship for a spring cleanup event.', evidence: null })
  expect(record).toEqual(partner())
})

test('assigns colours the partnership does not use yet first', () => {
  const record: Partnership = { ...partner(), deliverables: [{ id: 'manual-1', title: 'Existing', start: null, due: null, color: 'lime', source: 'manual', evidence: null }] }
  expect(agreementProposal(record, 'doc-1', extraction).deliverables.map(item => item.color)).toEqual(['blue', 'peach'])
})

test('reports saved before term extraction propose the dated effective and expiry items as the term', () => {
  const page = 'Effective April 1, 2026. Expires March 31, 2028. Partner provides campaign assets within 30 days.'
  const old = validateExtraction({ summary: '', items: [
    { title: 'Effective date', owner: null, due: '2026-04-01', timing: null, page: 1, quote: 'Effective April 1, 2026.' },
    { title: 'Expiry', owner: null, due: '2028-03-31', timing: null, page: 1, quote: 'Expires March 31, 2028.' },
    { title: 'Provide campaign assets', owner: 'Partner', due: null, timing: 'within 30 days', page: 1, quote: 'Partner provides campaign assets within 30 days.' },
  ] }, [page])
  const proposal = agreementProposal(partner(), 'doc-old', old)
  expect(proposal.term).toEqual({
    start: '2026-04-01', startEvidence: { documentId: 'doc-old', version: 1, page: 1, quote: 'Effective April 1, 2026.' },
    end: '2028-03-31', endEvidence: { documentId: 'doc-old', version: 1, page: 1, quote: 'Expires March 31, 2028.' },
    value: null, valueEvidence: null,
  })
  expect(proposal.deliverables).toEqual([])
  expect(proposal.commitments.map(item => [item.id, item.title, item.owner, item.due])).toEqual([['doc-old:task:3', 'Provide campaign assets', 'partner', null]])
  expect(proposal.summary).toBeNull()
})

test('only a task owned by the partner is the partner task; shared and unowned tasks stay with us', () => {
  const page = 'Partner sends assets. Our organization sends the plan. Both parties review the plan. The launch happens.'
  const owned = validateExtraction({ summary: '', items: [
    { title: 'Send assets', owner: 'Partner', due: null, timing: null, page: 1, quote: 'Partner sends assets.' },
    { title: 'Send the plan', owner: 'Our organization', due: null, timing: null, page: 1, quote: 'Our organization sends the plan.' },
    { title: 'Review the plan', owner: 'Both parties', due: null, timing: null, page: 1, quote: 'Both parties review the plan.' },
    { title: 'Launch', owner: null, due: null, timing: null, page: 1, quote: 'The launch happens.' },
  ] }, [page])
  expect(agreementProposal(partner(), 'doc-4', owned).commitments.map(item => [item.title, item.owner])).toEqual([
    ['Send assets', 'partner'], ['Send the plan', 'us'], ['Review the plan', 'us'], ['Launch', 'us'],
  ])
})

const oneSided = (items: unknown[], pageText: string) => validateExtraction({
  summary: '', term: { start: { date: '2026-11-01', page: 1, quote: 'The term begins November 1, 2026.' }, end: null }, items,
}, [pageText])

test('a term that states only its start takes its end from a dated expiry item, which is then not a task', () => {
  const page = 'The term begins November 1, 2026. Agreement expiry is October 31, 2027. The partner will send a report.'
  const proposal = agreementProposal(partner(), 'doc-5', oneSided([
    { title: 'Agreement expiry', owner: null, due: '2027-10-31', timing: null, page: 1, quote: 'Agreement expiry is October 31, 2027.' },
    { title: 'Send a report', owner: 'Partner', due: null, timing: 'on request', page: 1, quote: 'The partner will send a report.' },
  ], page))
  expect(proposal.term).toEqual({
    start: '2026-11-01', startEvidence: { documentId: 'doc-5', version: 1, page: 1, quote: 'The term begins November 1, 2026.' },
    end: '2027-10-31', endEvidence: { documentId: 'doc-5', version: 1, page: 1, quote: 'Agreement expiry is October 31, 2027.' },
    value: null, valueEvidence: null,
  })
  expect(proposal.commitments.map(item => item.id)).toEqual(['doc-5:task:2'])
})

test('an undated termination notice is a task, not a term date', () => {
  const page = 'The term begins November 1, 2026. Either party may end the agreement on 90 days notice.'
  const proposal = agreementProposal(partner(), 'doc-6', oneSided([
    { title: 'Agreement termination', owner: null, due: null, timing: 'on 90 days notice', page: 1, quote: 'Either party may end the agreement on 90 days notice.' },
  ], page))
  expect(proposal.term?.end).toBeNull()
  expect(proposal.commitments.map(item => [item.id, item.title, item.owner, item.due])).toEqual([['doc-6:task:1', 'Agreement termination', 'us', null]])
})

test('term items are left out of the tasks only when they restate a proposed term date', () => {
  const page = 'The term begins November 1, 2026 and ends October 31, 2027. Agreement expiry is October 31, 2027. Agreement termination is June 30, 2027 if the review fails.'
  const proposal = agreementProposal(partner(), 'doc-7', validateExtraction({
    summary: '',
    term: {
      start: { date: '2026-11-01', page: 1, quote: 'The term begins November 1, 2026' },
      end: { date: '2027-10-31', page: 1, quote: 'ends October 31, 2027' },
    },
    items: [
      { title: 'Agreement effective date', owner: null, due: '2026-11-01', timing: null, page: 1, quote: 'The term begins November 1, 2026' },
      { title: 'Agreement expiry', owner: null, due: '2027-10-31', timing: null, page: 1, quote: 'Agreement expiry is October 31, 2027.' },
      { title: 'Agreement termination', owner: null, due: '2027-06-30', timing: null, page: 1, quote: 'Agreement termination is June 30, 2027 if the review fails.' },
    ],
  }, [page]))
  expect(proposal.commitments.map(item => [item.id, item.title, item.due])).toEqual([['doc-7:task:3', 'Agreement termination', '2027-06-30']])
})

test('an agreement with no stated dates or value proposes no term', () => {
  expect(agreementProposal(partner(), 'doc-2', validateExtraction({ summary: '  ', items: [] }, [''])).term).toBeNull()
})

test('a stated value alone proposes a term with only that value', () => {
  const page = 'The total value is $5,000.'
  const proposal = agreementProposal(partner(), 'doc-3', validateExtraction({ summary: '', value: { display: '$5,000', page: 1, quote: page }, items: [] }, [page]))
  expect(proposal.term).toEqual({ start: null, startEvidence: null, end: null, endEvidence: null, value: '$5,000', valueEvidence: { documentId: 'doc-3', version: 1, page: 1, quote: page } })
})

test('approving everything yields a valid record, and approving again adds nothing', () => {
  const proposal = agreementProposal(partner(), 'doc-1', extraction)
  const all = {
    summary: true, term: true,
    deliverableIds: proposal.deliverables.map(item => item.id), commitmentIds: proposal.commitments.map(item => item.id),
  }
  const once = acceptAgreement(partner(), proposal, all).partner
  expect(partnershipSchema.parse(once)).toEqual(once)
  expect(acceptAgreement(once, proposal, all).partner).toEqual(once)
})

const extractionWith = (value: { display: string } | null, titles: string[]) => ({
  ...extraction,
  value: value && { ...value, page: 1, quote: valueQuote },
  items: titles.map(title => ({ title, owner: null, due: null, timing: null, deliverable: null, page: 2, quote: eventQuote })),
})

test.each([
  ['padded', '  $18,000 CAD  ', '$18,000 CAD'],
  ['empty after trimming', '   ', null],
  ['longer than the stored limit', 'x'.repeat(201), null],
])('a %s value is proposed trimmed or not at all', (_name, display, expected) => {
  const term = agreementProposal(partner(), 'doc-1', extractionWith({ display }, [])).term!
  expect(term.value).toBe(expected)
  expect(term.valueEvidence).toEqual(expected === null ? null : cite(1, valueQuote))
})

test('task titles are trimmed, blank ones are skipped, and every proposal passes the stored schema', () => {
  const record = partner()
  const proposal = agreementProposal(record, 'doc-1', extractionWith({ display: '$18,000 CAD' }, ['  Send report  ', '   ', 'Plan']))
  expect(proposal.commitments.map(item => [item.id, item.title])).toEqual([['doc-1:task:1', 'Send report'], ['doc-1:task:3', 'Plan']])
  expect(partnershipSchema.safeParse(acceptAgreement(record, proposal, {
    summary: true, term: true, deliverableIds: [], commitmentIds: proposal.commitments.map(item => item.id),
  }).partner).success).toBe(true)
})

test('withoutEvidence drops every citation but keeps the proposed facts', () => {
  const proposal = agreementProposal(partner(), 'doc-1', extraction)
  const plain = withoutEvidence({ ...proposal, summary: { value: 'Sum', evidence: cite(1, 'x') } })
  expect(plain.term).toEqual({ ...proposal.term, startEvidence: null, endEvidence: null, valueEvidence: null })
  expect(plain.deliverables.map(item => item.evidence)).toEqual([null, null])
  expect(plain.deliverables.map(item => item.title)).toEqual(proposal.deliverables.map(item => item.title))
  expect(plain.commitments.map(item => item.evidence)).toEqual([null, null])
  expect(plain.summary).toEqual({ value: 'Sum', evidence: null })
  expect(plain.id).toBe(proposal.id)
  expect(withoutEvidence({ ...proposal, term: null, summary: null })).toMatchObject({ term: null, summary: null })
})
