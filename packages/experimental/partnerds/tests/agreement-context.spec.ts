import { expect, test } from 'vitest'
import { chatExtraction, EXTRACTION_PROMPT, extractionSchema, validateExtraction } from '../src/agreement-context.ts'
import { agreementOverview, agreementTermFacts } from '../src/agreement-overview.ts'

const pages = ['Northline will deliver a report by 2026-12-01.']
const result = { summary: 'Reporting agreement', items: [{ title: 'Deliver report', owner: 'Northline', due: '2026-12-01', timing: 'by 2026-12-01', page: 1, quote: pages[0] }] }

test('keeps source-backed deliverables and rejects fabricated page references or quotes', () => {
  expect(validateExtraction(result, pages).items[0]?.due).toBe('2026-12-01')
  expect(() => validateExtraction({ ...result, items: [{ ...result.items[0], page: 2 }] }, pages)).toThrow()
  expect(() => validateExtraction({ ...result, items: [{ ...result.items[0], quote: 'Pay $5000' }] }, pages)).toThrow()
  expect(() => validateExtraction({ ...result, items: [{ ...result.items[0], due: '2026-02-31' }] }, pages)).toThrow()
})

test('preserves relative timelines without inventing calendar dates', () => {
  const text = 'Submit within thirty days after launch.'
  expect(validateExtraction({ summary: '', items: [{ title: 'Submit', owner: null, due: null, timing: 'within thirty days after launch', page: 1, quote: text }] }, [text]).items[0]?.due).toBeNull()
})

test('verifies quotes despite PDF typography and spacing differences', () => {
  const extractedPages = [
    'This BRAND PARTNERSHIP AGREEMENT is made effective the first day of April, 2026 (“ Effective Date ”).',
    'This Agreement terminates on March 31, 2028 (the “ Term ”).',
    "Partner must acknowledge Our organization's full Brand Standards Guide before production.",
  ]
  const extraction = { summary: '', items: [
    { title: 'Effective date', owner: null, due: '2026-04-01', timing: null, page: 1, quote: 'This BRAND PARTNERSHIP AGREEMENT is made effective the first day of April, 2026 (“Effective Date”).' },
    { title: 'Expiry', owner: null, due: '2028-03-31', timing: null, page: 2, quote: 'This Agreement terminates on March 31, 2028 (the “Term”).' },
    { title: 'Brand standards', owner: 'Partner', due: null, timing: 'before production', page: 3, quote: 'Partner must acknowledge Our organization’s full Brand Standards Guide before production.' },
  ] }
  expect(validateExtraction(extraction, extractedPages).items).toHaveLength(3)
})

test('validates a source-backed total agreement value', () => {
  const page = 'The total partnership value is $160,000 CAD.'
  const extraction = validateExtraction({ summary: '', value: { display: '$160,000 CAD', page: 1, quote: page }, items: [] }, [page])
  expect(extraction.value?.display).toBe('$160,000 CAD')
  expect(() => validateExtraction({ summary: '', value: { display: '$999,000 CAD', page: 1, quote: 'The total is $999,000 CAD.' }, items: [] }, [page])).toThrow()
  expect(() => validateExtraction({ summary: '', value: { display: '$999,000 CAD', page: 1, quote: page }, items: [] }, [page])).toThrow('value could not be verified against its citation')
})

test('builds the same account-neutral overview for any partnership', () => {
  const extraction = validateExtraction({ summary: 'Agreement summary', items: [
    { title: 'Agreement expiry', owner: null, due: '2028-03-31', timing: null, page: 1, quote: 'Agreement expiry is 2028-03-31.' },
    { title: 'Provide campaign assets', owner: 'Partner', due: null, timing: 'within 30 days of signing', page: 2, quote: 'Partner will provide campaign assets within 30 days of signing.' },
    { title: 'Publish campaign page', owner: 'Our organization', due: '2026-06-01', timing: null, page: 3, quote: 'Our organization will publish the campaign page on 2026-06-01.' },
    { title: 'Agreement effective date', owner: null, due: '2026-04-01', timing: null, page: 4, quote: 'Agreement effective date is 2026-04-01.' },
    { title: 'Approve annual plan', owner: 'Our organization and Partner', due: null, timing: 'annually', page: 5, quote: 'Our organization and Partner will approve the plan annually.' },
  ] }, [
    'Agreement expiry is 2028-03-31.',
    'Partner will provide campaign assets within 30 days of signing.',
    'Our organization will publish the campaign page on 2026-06-01.',
    'Agreement effective date is 2026-04-01.',
    'Our organization and Partner will approve the plan annually.',
  ])
  const overview = agreementOverview('Northwind', extraction)
  expect(overview.term).toEqual({ start: '2026-04-01', end: '2028-03-31' })
  expect(overview.milestones.map(item => item.due)).toEqual(['2026-04-01', '2026-06-01', '2028-03-31'])
  expect(overview.relative.map(item => item.title)).toEqual(['Provide campaign assets', 'Approve annual plan'])
  expect(overview.ours.map(item => item.title)).toEqual(['Publish campaign page'])
  expect(overview.partner.map(item => item.title)).toEqual(['Provide campaign assets'])
  expect(overview.shared.map(item => item.title)).toEqual(['Approve annual plan'])
})

test('derives a legacy total value without inventing one', () => {
  const quoted = 'This represents a total partnership value of $160,000 CAD.'
  const extraction = validateExtraction({ summary: '', items: [
    { title: 'Partnership investment', owner: 'Partner', due: null, timing: '$20,000 per year', page: 1, quote: quoted },
  ] }, [quoted])
  expect(agreementOverview('Northline', extraction).value).toBe('$160,000 CAD')
  expect(agreementOverview('Northline', { summary: '', value: null, term: { start: null, end: null }, deliverables: [], items: [] }).value).toBeNull()
})

test('reads a cited term and deliverables, and keeps each item link to a deliverable title', () => {
  const page = 'The term begins November 1, 2026 and ends October 31, 2027. The partner will host a spring event by April 15, 2027.'
  const extraction = validateExtraction({
    summary: '',
    term: {
      start: { date: '2026-11-01', page: 1, quote: 'The term begins November 1, 2026' },
      end: { date: '2027-10-31', page: 1, quote: 'ends October 31, 2027' },
    },
    deliverables: [{ title: ' Spring event ', start: null, due: '2027-04-15', page: 1, quote: 'host a spring event by April 15, 2027' }],
    items: [{ title: 'Host the spring event', owner: 'Partner', due: '2027-04-15', timing: null, deliverable: 'Spring event', page: 1, quote: 'The partner will host a spring event by April 15, 2027.' }],
  }, [page])
  expect(extraction.term).toEqual({
    start: { date: '2026-11-01', page: 1, quote: 'The term begins November 1, 2026' },
    end: { date: '2027-10-31', page: 1, quote: 'ends October 31, 2027' },
  })
  expect(extraction.deliverables).toEqual([{ title: 'Spring event', start: null, due: '2027-04-15', page: 1, quote: 'host a spring event by April 15, 2027' }])
  expect(extraction.items[0]?.deliverable).toBe('Spring event')
})

test('rejects an uncited term or deliverable, an inverted term or deliverable, and repeated deliverable titles', () => {
  const page = 'The term begins November 1, 2026 and ends October 31, 2027. The spring event is due April 15, 2027.'
  const start = { date: '2026-11-01', page: 1, quote: 'The term begins November 1, 2026' }
  const end = { date: '2027-10-31', page: 1, quote: 'ends October 31, 2027' }
  const event = { title: 'Spring event', start: null, due: '2027-04-15', page: 1, quote: 'The spring event is due April 15, 2027.' }
  const base = { summary: '', items: [], term: { start, end }, deliverables: [event] }
  expect(() => validateExtraction(base, [page])).not.toThrow()
  expect(() => validateExtraction({ ...base, term: { start: { ...start, quote: 'The term begins in 2025' }, end } }, [page])).toThrow()
  expect(() => validateExtraction({ ...base, term: { start, end: { ...end, page: 2 } } }, [page])).toThrow()
  expect(() => validateExtraction({ ...base, term: { start: { ...start, date: '2027-12-01' }, end } }, [page])).toThrow('term ends before it starts')
  expect(() => validateExtraction({ ...base, deliverables: [{ ...event, quote: 'A summer event is due.' }] }, [page])).toThrow()
  expect(() => validateExtraction({ ...base, deliverables: [{ ...event, start: '2027-05-01' }] }, [page])).toThrow('due before it starts')
  expect(() => validateExtraction({ ...base, deliverables: [event, { ...event, title: 'spring EVENT' }] }, [page])).toThrow('repeated a deliverable title')
})

test('reports saved before term and deliverable extraction still parse with no term, no deliverables, and unlinked items', () => {
  const stored = extractionSchema.parse({ summary: 'Older report', value: null, items: [{ title: 'Report', owner: null, due: null, timing: 'annually', page: 1, quote: 'Report annually.' }] })
  expect(stored.term).toEqual({ start: null, end: null })
  expect(stored.deliverables).toEqual([])
  expect(stored.items[0]?.deliverable).toBeNull()
})

test('chat extraction keeps only the fields that predate the term and deliverables, in their original order', () => {
  const page = 'The term begins November 1, 2026. The partner will host a spring event by April 15, 2027.'
  const extraction = validateExtraction({
    summary: 'A spring event.',
    value: null,
    term: { start: { date: '2026-11-01', page: 1, quote: 'The term begins November 1, 2026' }, end: null },
    deliverables: [{ title: 'Spring event', start: null, due: '2027-04-15', page: 1, quote: 'host a spring event by April 15, 2027' }],
    items: [{ title: 'Host the spring event', owner: 'Partner', due: '2027-04-15', timing: null, deliverable: 'Spring event', page: 1, quote: 'The partner will host a spring event by April 15, 2027.' }],
  }, [page])
  const chat = chatExtraction(extraction)
  expect(JSON.stringify(chat)).toBe(JSON.stringify({
    summary: 'A spring event.',
    value: null,
    items: [{ title: 'Host the spring event', owner: 'Partner', due: '2027-04-15', timing: null, page: 1, quote: 'The partner will host a spring event by April 15, 2027.' }],
  }))
  expect(chatExtraction(null)).toBeNull()
  expect(chatExtraction(undefined)).toBeUndefined()
})

test('the overview term prefers the extracted term over dated effective and expiry items', () => {
  const page = 'Agreement effective date is 2026-04-01. The term begins May 1, 2026 and ends April 30, 2027.'
  const extraction = validateExtraction({ summary: '', items: [
    { title: 'Agreement effective date', owner: null, due: '2026-04-01', timing: null, page: 1, quote: 'Agreement effective date is 2026-04-01.' },
  ], term: {
    start: { date: '2026-05-01', page: 1, quote: 'The term begins May 1, 2026' }, end: { date: '2027-04-30', page: 1, quote: 'ends April 30, 2027' },
  } }, [page])
  expect(agreementOverview('Northline', extraction).term).toEqual({ start: '2026-05-01', end: '2027-04-30' })
  expect(agreementTermFacts(extraction).start).toEqual({ date: '2026-05-01', page: 1, quote: 'The term begins May 1, 2026', item: null })
})

test('the overview term takes a side the extracted term leaves out from the dated expiry or effective items', () => {
  const page = 'The term begins May 1, 2026. Agreement expiry is 2027-04-30. Agreement effective date is 2026-04-01. The term ends April 30, 2027.'
  const items = [
    { title: 'Agreement expiry', owner: null, due: '2027-04-30', timing: null, page: 1, quote: 'Agreement expiry is 2027-04-30.' },
    { title: 'Agreement effective date', owner: null, due: '2026-04-01', timing: null, page: 1, quote: 'Agreement effective date is 2026-04-01.' },
  ]
  const startOnly = validateExtraction({ summary: '', items, term: { start: { date: '2026-05-01', page: 1, quote: 'The term begins May 1, 2026' }, end: null } }, [page])
  const endOnly = validateExtraction({ summary: '', items, term: { start: null, end: { date: '2027-04-29', page: 1, quote: 'The term ends April 30, 2027' } } }, [page])
  expect(agreementOverview('Northline', startOnly).term).toEqual({ start: '2026-05-01', end: '2027-04-30' })
  expect(agreementTermFacts(startOnly).end?.item).toBe(startOnly.items[0])
  expect(agreementOverview('Northline', endOnly).term).toEqual({ start: '2026-04-01', end: '2027-04-29' })
  expect(agreementTermFacts(endOnly).start?.item).toBe(endOnly.items[1])
})

test('accepts separately stated cash and product amounts as the value, but never a total the agreement does not state', () => {
  const page = 'Fieldwork will donate $20,000.00 CAD cash and provide $20,000.00 CAD in Fieldwork product (retail value) to Organization.'
  const split = validateExtraction({ summary: '', value: { display: '$20,000 CAD cash + $20,000 CAD product', page: 1, quote: page }, items: [] }, [page])
  expect(split.value?.display).toBe('$20,000 CAD cash + $20,000 CAD product')
  expect(() => validateExtraction({ summary: '', value: { display: '$40,000 CAD', page: 1, quote: page }, items: [] }, [page]))
    .toThrow('value could not be verified against its citation')
  expect(() => validateExtraction({ summary: '', value: { display: 'Cash and product', page: 1, quote: page }, items: [] }, [page]))
    .toThrow('value could not be verified against its citation')
})

test('drops a due or start date its quote does not write out, and keeps dates the quote or the term states', () => {
  const pages = [
    'The term hereof shall commence as of July 01, 2026 and shall expire on June 30, 2027.',
    'The first is planned for August 2026. Cash donation is payable 30 days after receipt of invoice.',
    'This agreement is made effective the first day of April, 2026. Deliver the report by Nov. 1st, 2026.',
  ]
  const extraction = validateExtraction({
    summary: '',
    term: { start: { date: '2026-07-01', page: 1, quote: pages[0] }, end: { date: '2027-06-30', page: 1, quote: pages[0] } },
    deliverables: [
      { title: 'Membership contests', start: '2026-07-01', due: '2027-06-30', page: 2, quote: 'The first is planned for August 2026.' },
      { title: 'Invented', start: '2026-08-01', due: '2026-12-09', page: 2, quote: 'The first is planned for August 2026.' },
    ],
    items: [
      { title: 'Run the first contest', owner: 'Our organization', due: '2026-08-01', timing: 'August 2026', page: 2, quote: 'The first is planned for August 2026.' },
      { title: 'Pay the cash donation', owner: 'Fieldwork', due: '2027-02-01', timing: '30 days after receipt of invoice', page: 2, quote: 'Cash donation is payable 30 days after receipt of invoice.' },
      { title: 'Effective', owner: null, due: '2026-04-01', timing: null, page: 3, quote: 'This agreement is made effective the first day of April, 2026.' },
      { title: 'Deliver the report', owner: 'Our organization', due: '2026-11-01', timing: null, page: 3, quote: 'Deliver the report by Nov. 1st, 2026.' },
    ],
  }, pages)
  expect(extraction.deliverables.map(item => [item.start, item.due])).toEqual([['2026-07-01', '2027-06-30'], [null, null]])
  expect(extraction.items.map(item => item.due)).toEqual([null, null, '2026-04-01', '2026-11-01'])
  expect(extraction.items[1]?.timing).toBe('30 days after receipt of invoice')
})

test('asks for every exhibit benefit as a goal, stated amounts as the value, and unstated dates as timing', () => {
  expect(EXTRACTION_PROMPT).toContain('including exhibits, schedules, and lists of benefits')
  expect(EXTRACTION_PROMPT).toContain('each numbered or headed benefit in an exhibit or schedule')
  expect(EXTRACTION_PROMPT).toContain('Never add amounts up yourself')
  expect(EXTRACTION_PROMPT).toContain('start and due are null unless that full calendar date is written in the quote')
})

test('validates compact review sources and keeps signature dates out of action deadlines', () => {
  const pages = [
    'The agreement was signed November 12, 2026.',
    'The cash contribution is due 30 days after invoice receipt.',
    'An optional footer ad is available. Placement and pricing are TBD.',
  ]
  const response = {
    summary: '', items: [{
      title: 'Track cash payment', owner: null, due: '2026-11-12', timing: '30 days after invoice receipt',
      page: 2, quote: pages[1],
    }],
    review: {
      signed: { date: '2026-11-12', page: 1, quote: pages[0] },
      facts: [{ text: 'Due 30 days after invoice receipt.', page: 2, quote: pages[1] }],
      opportunities: [{ text: 'Optional footer ad, placement and pricing TBD.', page: 3, quote: pages[2] }],
    },
  }
  const extracted = validateExtraction(response, pages)
  expect(extracted.items[0]).toMatchObject({ due: null, timing: '30 days after invoice receipt' })
  expect(extracted.review?.signed?.date).toBe('2026-11-12')
  expect(() => validateExtraction(response, pages.slice(0, 2))).toThrow('could not be verified')
})
