/** Version 3 portfolio validation and the adjacent version 2 upgrade. */
import { expect, test } from 'vitest'
import { calendarDate, createPartnership, emptyTerm } from '../src/domain.ts'
import type { Partnership, PartnershipId } from '../src/domain.ts'
import { dashboardView, defaultDashboard, emptyPortfolio, parsePortfolio, portfolioVersion } from '../src/schema.ts'

function partner(overrides: Partial<Partnership> = {}): Partnership {
  return { ...createPartnership('real:one' as PartnershipId, 'Northwind', calendarDate('2026-06-01')), ...overrides }
}
function documentWith(record: Partnership): string {
  return JSON.stringify({ ...emptyPortfolio(), partners: [record] })
}
const deliverable = { id: 'd1', title: 'Co-branded product', start: calendarDate('2026-07-01'), due: calendarDate('2026-11-01'), color: 'lime', source: 'manual', evidence: null } as const
const meeting = { id: 'm1', date: calendarDate('2026-09-24'), title: 'Fall check-in', notes: 'Agreed the event date.', deliverableIds: ['d1'], source: 'manual' } as const
const task = { id: 't1', title: 'Approve proof', owner: 'partner', due: calendarDate('2026-10-09'), completed: false, evidence: null, deliverableId: 'd1', meetingId: 'm1' } as const

test('a fresh portfolio is version 3', () => {
  expect(emptyPortfolio().version).toBe(3)
  expect(portfolioVersion(JSON.stringify(emptyPortfolio()))).toBe(3)
})

test('a linked deliverable, meeting, task, term and extension round-trip', () => {
  const record = partner({
    term: { ...emptyTerm(), start: calendarDate('2026-06-01'), end: calendarDate('2027-02-25'), value: '$25,000' },
    deliverables: [deliverable], meetings: [meeting], commitments: [task],
    extensions: { royalties: { rate: 0.2, paid: [1, 2] } },
  })
  const parsed = parsePortfolio(documentWith(record))
  expect(parsed.partners[0]).toEqual(record)
  expect(parsePortfolio(JSON.stringify(parsed))).toEqual(parsed)
})

test.each([
  ['an unresolved task deliverable', { deliverables: [deliverable], commitments: [{ ...task, deliverableId: 'missing', meetingId: null }] }, 'commitments.0.deliverableId'],
  ['an unresolved task meeting', { deliverables: [deliverable], commitments: [{ ...task, meetingId: 'missing' }] }, 'commitments.0.meetingId'],
  ['an unresolved meeting deliverable', { meetings: [{ ...meeting, deliverableIds: ['missing'] }] }, 'meetings.0.deliverableIds.0'],
  ['a duplicate deliverable ID', { deliverables: [deliverable, { ...deliverable, title: 'Copy' }] }, 'deliverables.1.id'],
  ['a duplicate meeting ID', { meetings: [{ ...meeting, deliverableIds: [] }, { ...meeting, deliverableIds: [] }] }, 'meetings.1.id'],
  ['an inverted term', { term: { ...emptyTerm(), start: calendarDate('2027-01-01'), end: calendarDate('2026-01-01') } }, 'term'],
  ['an inverted deliverable', { deliverables: [{ ...deliverable, start: calendarDate('2026-12-01'), due: calendarDate('2026-11-01') }] }, 'deliverables.0'],
  ['an invalid extension namespace', { extensions: { 'Bad Name': true } }, 'extensions'],
] as const)('version 3 rejects %s', (_label, overrides, path) => {
  const result = (() => {
    try { parsePortfolio(documentWith(partner(overrides))); return null } catch (error) { return error }
  })()
  expect(result).toBeInstanceOf(Error)
  expect(JSON.stringify((result as { issues?: unknown }).issues ?? String(result))).toContain(JSON.stringify(path.split('.').map(part => /^\d+$/.test(part) ? Number(part) : part)).slice(1, -1))
})

test('a version 2 document upgrades with every record, setting, evidence quote and history entry preserved', () => {
  const evidence = { documentId: 'agreement-1', version: 1, page: 2, quote: 'The partner will co-promote the launch.' }
  const view = { group: 'attention', growth: false, health: true, touchpointDays: 30, summary: true, commitments: true }
  const savedVersion = { id: 'dv-1', name: 'Quarterly review', createdAt: '2026-08-01T12:00:00.000Z', prompt: 'Show renewals first', view }
  const v2 = {
    version: 2, revision: 7,
    partners: [{
      id: 'real:old', name: 'Old Partner', summary: 'Kept', example: false, created: '2026-05-01', summaryEvidence: evidence,
      stageHistory: [{ date: '2026-05-01', stage: 'prospect' }, { date: '2026-06-01', stage: 'active' }],
      attention: { status: 'on-track', reasons: ['Update received'] },
      commitments: [{ id: 'c1', title: 'Send report', owner: 'us', due: '2026-10-01', completed: false, evidence }],
    }],
    view,
    dashboardVersions: [savedVersion], partnerDashboards: { 'real:old': { view, versions: [savedVersion] } },
  }
  const upgraded = parsePortfolio(JSON.stringify(v2))
  expect(upgraded.version).toBe(3)
  expect(upgraded.revision).toBe(7)
  const upgradedView = { ...defaultDashboard(), ...view }
  const upgradedVersion = { ...savedVersion, view: upgradedView }
  expect(upgraded.view).toEqual(upgradedView)
  expect(upgraded.dashboardVersions).toEqual([upgradedVersion])
  expect(upgraded.partnerDashboards).toEqual({ 'real:old': { view: upgradedView, versions: [upgradedVersion] } })
  const [record] = upgraded.partners
  expect(record).toMatchObject({ id: 'real:old', name: 'Old Partner', summary: 'Kept', summaryEvidence: evidence, stageHistory: v2.partners[0]!.stageHistory, attention: v2.partners[0]!.attention })
  expect(record!.commitments).toEqual([{ ...v2.partners[0]!.commitments[0], deliverableId: null, meetingId: null }])
  expect(record!.term).toEqual(emptyTerm())
  expect(record!.deliverables).toEqual([])
  expect(record!.meetings).toEqual([])
  expect(record!.extensions).toEqual({})
  expect(portfolioVersion(JSON.stringify(v2))).toBe(2)
})

test('versions other than 2 and 3 are rejected', () => {
  expect(() => parsePortfolio(JSON.stringify({ ...emptyPortfolio(), version: 4 }))).toThrow()
  expect(() => parsePortfolio(JSON.stringify({ ...emptyPortfolio(), version: 1 }))).toThrow()
})

const oldView = { group: 'attention', growth: false, health: true, touchpointDays: 30, summary: true, commitments: false }

test('a version 3 view stored before the layout options existed parses with the options at their defaults', () => {
  const legacy = { ...emptyPortfolio(), view: oldView, partnerDashboards: { 'real:one': { view: oldView, versions: [] } } }
  const parsed = parsePortfolio(JSON.stringify(legacy))
  expect(parsed.view).toEqual({ ...oldView, ...defaultDashboard(), ...oldView })
  expect(parsed.partnerDashboards['real:one']!.view).toEqual(parsed.view)
})

test('the default view is the behaviour before the layout options existed', () => {
  expect(defaultDashboard()).toMatchObject({
    timelineZoom: 'term', meetingsRow: true, completedDeliverables: 'shown', comingUpDays: 14, comingUpOwner: 'all',
    recentMeetings: true, recentMeetingsCount: 3, laneOrder: 'agreement',
  })
  expect(dashboardView.parse(defaultDashboard())).toEqual(defaultDashboard())
})

test('every layout option round-trips through the stored view', () => {
  const view = {
    ...defaultDashboard(), timelineZoom: 'month', meetingsRow: false, completedDeliverables: 'collapsed', comingUpDays: 30,
    comingUpOwner: 'partner', recentMeetings: false, recentMeetingsCount: 5, laneOrder: 'behind',
  } as const
  expect(parsePortfolio(JSON.stringify({ ...emptyPortfolio(), view })).view).toEqual(view)
})

test.each([
  ['timelineZoom', 'year'], ['meetingsRow', 'yes'], ['completedDeliverables', 'hidden'], ['comingUpDays', 10], ['comingUpDays', '7'],
  ['comingUpOwner', 'them'], ['recentMeetings', 1], ['recentMeetingsCount', 4], ['laneOrder', 'alphabetical'],
] as const)('a view with %s set to %j is refused', (key, value) => {
  expect(dashboardView.safeParse({ ...defaultDashboard(), [key]: value }).success).toBe(false)
})

const logo = { mediaType: 'image/png', sha256: 'a'.repeat(64), sourceUrl: 'https://www.northline.example/apple-touch-icon.png' } as const

test('a website and logo round-trip', () => {
  const record = partner({ website: 'https://www.northline.example/', logo })
  const parsed = parsePortfolio(documentWith(record))
  expect(parsed.partners[0]).toEqual(record)
  expect(parsePortfolio(JSON.stringify(parsed))).toEqual(parsed)
  expect(parsePortfolio(documentWith(partner({ logo: { ...logo, sourceUrl: null } }))).partners[0]!.logo!.sourceUrl).toBeNull()
})

test('a version 3 partnership stored before websites and logos existed parses with neither', () => {
  const { website: _website, logo: _logo, ...legacy } = partner()
  const parsed = parsePortfolio(JSON.stringify({ ...emptyPortfolio(), partners: [legacy] }))
  expect(parsed.partners[0]).toMatchObject({ website: null, logo: null })
})

test('a partner group round-trips, and records stored before groups existed parse without one', () => {
  const record = partner({ group: 'Breweries' })
  expect(parsePortfolio(documentWith(record)).partners[0]).toEqual(record)
  const { group: _group, ...legacy } = partner()
  expect(parsePortfolio(JSON.stringify({ ...emptyPortfolio(), partners: [legacy] })).partners[0]!.group).toBeNull()
  expect(() => parsePortfolio(documentWith(partner({ group: ' ' })))).toThrow()
  expect(() => parsePortfolio(documentWith(partner({ group: 'x'.repeat(61) })))).toThrow()
})

test('working group details round-trip, older records parse as partnerships, and bad teammates are refused', () => {
  const workingGroup = { meets: 'Every Monday', teammates: [{ id: 'a', name: 'Avery', role: 'Lead', email: 'avery@example.org' }] }
  const record = partner({ workingGroup })
  expect(parsePortfolio(documentWith(record)).partners[0]).toEqual(record)
  const { workingGroup: _workingGroup, ...legacy } = partner()
  expect(parsePortfolio(JSON.stringify({ ...emptyPortfolio(), partners: [legacy] })).partners[0]!.workingGroup).toBeNull()
  const teammate = workingGroup.teammates[0]!
  expect(() => parsePortfolio(documentWith(partner({ workingGroup: { ...workingGroup, teammates: [{ ...teammate, email: 'avery' }] } })))).toThrow()
  expect(() => parsePortfolio(documentWith(partner({ workingGroup: { ...workingGroup, teammates: [{ ...teammate, name: ' ' }] } })))).toThrow()
  expect(() => parsePortfolio(documentWith(partner({ workingGroup: { ...workingGroup, teammates: [teammate, teammate] } })))).toThrow()
})

test('partner contacts round-trip, older records parse with none, and duplicate or nameless contacts are refused', () => {
  const contact = { id: 'a', name: 'Sarah Kim', role: 'Brand manager', email: 'taylor@harbour.example' }
  const record = partner({ contacts: [contact] })
  expect(parsePortfolio(documentWith(record)).partners[0]).toEqual(record)
  const { contacts: _contacts, ...legacy } = partner()
  expect(parsePortfolio(JSON.stringify({ ...emptyPortfolio(), partners: [legacy] })).partners[0]!.contacts).toEqual([])
  expect(() => parsePortfolio(documentWith(partner({ contacts: [contact, contact] })))).toThrow()
  expect(() => parsePortfolio(documentWith(partner({ contacts: [{ ...contact, name: ' ' }] })))).toThrow()
})

test('annualValue and portfolioFocus round-trip and stay backwards-compatible with older v3 files', () => {
  const { annualValue: _missingAnnual, ...legacyPartner } = partner()
  const { portfolioFocus: _missingFocus, ...legacyView } = defaultDashboard()
  const parsedLegacy = parsePortfolio(JSON.stringify({
    ...emptyPortfolio(),
    partners: [legacyPartner],
    view: legacyView,
    partnerDashboards: { 'real:one': { view: legacyView, versions: [] } },
  }))
  expect(parsedLegacy.partners[0]!.annualValue).toBeNull()
  expect(parsedLegacy.view.portfolioFocus).toBe('size')
  expect(parsedLegacy.partnerDashboards['real:one']!.view.portfolioFocus).toBe('size')

  const updated = {
    ...emptyPortfolio(),
    partners: [partner({ annualValue: 24500.5 })],
    view: { ...defaultDashboard(), portfolioFocus: 'revenue' as const },
  }
  const roundTripped = parsePortfolio(JSON.stringify(updated))
  expect(roundTripped.partners[0]!.annualValue).toBe(24500.5)
  expect(roundTripped.view.portfolioFocus).toBe('revenue')

  expect(dashboardView.safeParse({ ...defaultDashboard(), portfolioFocus: 'profit' }).success).toBe(false)
  expect(() => parsePortfolio(documentWith(partner({ annualValue: -50 })))).toThrow()
})

test.each([
  ['an http website', { website: 'http://www.northline.example/' }, 'website'],
  ['a website with credentials', { website: 'https://user:pass@www.northline.example/' }, 'website'],
  ['a non-canonical website', { website: 'https://WWW.NORTHLINE.EXAMPLE' }, 'website'],
  ['a website without a dotted host', { website: 'https://localhost/' }, 'website'],
  ['an over-long website', { website: `https://www.northline.example/${'a'.repeat(2048)}` }, 'website'],
  ['an unsupported logo format', { logo: { ...logo, mediaType: 'image/svg+xml' } }, 'logo.mediaType'],
  ['a malformed logo hash', { logo: { ...logo, sha256: 'A'.repeat(64) } }, 'logo.sha256'],
  ['an http logo source', { logo: { ...logo, sourceUrl: 'http://www.northline.example/logo.png' } }, 'logo.sourceUrl'],
] as const)('version 3 rejects %s', (_label, overrides, path) => {
  const result = (() => {
    try { parsePortfolio(documentWith(partner(overrides as Partial<Partnership>))); return null } catch (error) { return error }
  })()
  expect(result).toBeInstanceOf(Error)
  expect(JSON.stringify((result as { issues?: unknown }).issues)).toContain(JSON.stringify(path.split('.')).slice(1, -1))
})
