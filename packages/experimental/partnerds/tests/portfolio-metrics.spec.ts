/** Overview numbers counted from partnerships, meetings, and tasks. */
import { expect, test } from 'vitest'
import { calendarDate, createPartnership, emptyTerm, parseAnnualValue } from '../src/domain.ts'
import type { Commitment, Meeting, Partnership, PartnershipId, Stage } from '../src/domain.ts'
import { portfolioLeads, portfolioMetrics, portfolioRevenue, portfolioTotals, quietPartners } from '../src/portfolio-metrics.ts'

const d = calendarDate
const today = d('2026-11-16')
function task(id: string, due: string | null, completed = false): Commitment {
  return { id, title: id, owner: 'us', due: due === null ? null : d(due), completed, evidence: null, deliverableId: null, meetingId: null }
}
function meeting(date: string): Meeting {
  return { id: date, date: d(date), title: date, notes: '', deliverableIds: [], source: 'manual' }
}
function partner(id: string, created: string, overrides: Partial<Partnership> = {}): Partnership {
  return { ...createPartnership(`real:${id}` as PartnershipId, id, d(created)), ...overrides }
}
function staged(id: string, created: string, stage: Stage, date: string, overrides: Partial<Partnership> = {}): Partnership {
  return partner(id, created, { stageHistory: [{ date: d(created), stage: 'prospect' }, { date: d(date), stage }], ...overrides })
}

const portfolio = [
  partner('fresh', '2026-11-02', { meetings: [meeting('2026-11-10'), meeting('2026-11-30')], commitments: [task('a', '2026-11-16'), task('b', null)] }),
  staged('steady', '2026-09-01', 'active', '2026-10-01', {
    meetings: [meeting('2026-10-05'), meeting('2026-10-20'), meeting('2026-11-03')],
    commitments: [task('c', '2026-11-01'), task('d', '2026-10-01', true)],
  }),
  staged('silent', '2026-08-01', 'renewal', '2026-09-01', { meetings: [meeting('2026-10-16')] }),
  partner('untouched', '2026-10-16'),
  staged('ended', '2026-06-01', 'closed', '2026-11-05', { meetings: [meeting('2026-11-04')], commitments: [task('e', '2026-07-01')] }),
  partner('future', '2026-12-01', { meetings: [meeting('2026-11-12')] }),
]

test('the overview counts open partnerships, this month and last month meetings, and unfinished tasks', () => {
  const metrics = portfolioMetrics(portfolio, today)
  expect(metrics).toMatchObject({ total: 4, added: 1, meetings: 3, meetingsBefore: 3, open: 3, overdue: 1 })
  expect(metrics.stages).toEqual({ prospect: 2, active: 1, renewal: 1, closed: 1 })
})

test('a partnership goes quiet after 30 days without a held meeting, counted from the day it was added when it has none', () => {
  expect(portfolioMetrics(portfolio, today).quiet).toEqual(['real:silent', 'real:untouched'])
  expect(portfolioMetrics(portfolio, d('2026-11-15')).quiet).toEqual([])
})

test('January compares its meetings with December of the year before', () => {
  const record = partner('winter', '2025-11-01', { meetings: [meeting('2025-12-30'), meeting('2026-01-02')] })
  expect(portfolioMetrics([record], d('2026-01-10'))).toMatchObject({ meetings: 1, meetingsBefore: 1, added: 0 })
})

test('growth counts every partnership from the day it was added until it closes', () => {
  const dates = ['2026-05-31', '2026-06-01', '2026-09-01', '2026-11-04', '2026-11-16', '2026-12-01'].map(d)
  expect(portfolioTotals(portfolio, dates).map(point => point.total)).toEqual([0, 1, 3, 5, 4, 5])
})

test('parseAnnualValue strips dollar markers and commas, allows decimals and blank, and rejects invalid input', () => {
  expect(parseAnnualValue('')).toBeNull()
  expect(parseAnnualValue('   ')).toBeNull()
  expect(parseAnnualValue('25000')).toBe(25000)
  expect(parseAnnualValue('$25,000')).toBe(25000)
  expect(parseAnnualValue('CA$ 12,500.50')).toBe(12500.5)
  expect(parseAnnualValue('0')).toBe(0)
  expect(() => parseAnnualValue('-100')).toThrow()
  expect(() => parseAnnualValue('twenty')).toThrow()
  expect(() => parseAnnualValue('10.123')).toThrow()
})

test('portfolioRevenue sums structured annual values for active and renewing partners overlapping the year and flags missing ones', () => {
  const records = [
    staged('alpha', '2026-01-10', 'active', '2026-02-01', {
      annualValue: 28000,
      term: { ...emptyTerm(), start: d('2026-02-01'), end: d('2027-01-31'), value: '$28,000' },
    }),
    staged('beta', '2025-10-01', 'renewal', '2026-09-01', {
      annualValue: 12000.5,
      term: { ...emptyTerm(), start: d('2026-01-01'), end: d('2026-12-31'), value: '$12,000.50' },
    }),
    staged('gamma', '2026-05-01', 'active', '2026-06-01', {
      annualValue: null,
      term: { ...emptyTerm(), start: d('2026-06-01'), end: d('2027-05-31'), value: '$18,000 + in-kind' },
    }),
    staged('next-year', '2026-11-01', 'active', '2026-11-05', {
      annualValue: 9000,
      term: { ...emptyTerm(), start: d('2027-01-01'), end: d('2027-12-31'), value: '$9,000' },
    }),
    staged('closed-one', '2025-05-01', 'closed', '2026-08-01', { annualValue: 50000 }),
    partner('lead-one', '2026-09-01', { annualValue: 10000 }),
    partner('team-one', '2026-01-01', {
      annualValue: 99000,
      workingGroup: { meets: null, teammates: [] },
      stageHistory: [{ date: d('2026-01-01'), stage: 'active' }],
    }),
  ]
  const summary = portfolioRevenue(records, today)
  expect(summary.year).toBe('2026')
  expect(summary.activeInYear).toBe(3)
  expect(summary.recordedCount).toBe(2)
  expect(summary.annualTotal).toBe(40000.5)
  expect(summary.renewingCount).toBe(1)
  expect(summary.renewingTotal).toBe(12000.5)
  expect(summary.rows.map(row => [row.partner.name, row.annualValue, row.termValue])).toEqual([
    ['alpha', 28000, '$28,000'],
    ['beta', 12000.5, '$12,000.50'],
    ['gamma', null, '$18,000 + in-kind'],
  ])
})

test('quietPartners and portfolioLeads track staleness, recent additions, and prospect conversions', () => {
  expect(quietPartners(portfolio, today).map(row => row.partner.name)).toEqual(['silent', 'untouched'])
  const leads = portfolioLeads(portfolio, today)
  expect(leads).toMatchObject({
    year: '2026',
    activeProspects: 2,
    addedThisMonth: 1,
    addedThisYear: 5,
    quietProspects: 1,
    wonThisYear: 1,
  })
  expect(leads.rows.map(row => [row.partner.name, row.quiet])).toEqual([
    ['untouched', true],
    ['fresh', false],
  ])
})
