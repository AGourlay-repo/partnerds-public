/** Portfolio overview numbers derived from records the owner already keeps; nothing here is stored. */
import { stageAt } from './domain.ts'
import type { CalendarDate, Commitment, Partnership, PartnershipId, Stage } from './domain.ts'
import { daysBetween, nextTask, taskState } from './timeline.ts'

/** Days without a held meeting after which an open partnership counts as going quiet. */
export const QUIET_DAYS = 30

/** The overview's headline numbers on one day. */
export interface PortfolioMetrics {
  /** Partnerships that exist and are not closed. */
  total: number
  /** Partnerships added in the current calendar month. */
  added: number
  /** Meetings held so far in the current calendar month. */
  meetings: number
  /** Meetings held in the previous calendar month. */
  meetingsBefore: number
  /** Unfinished tasks on open partnerships, overdue ones included. */
  open: number
  /** Unfinished tasks on open partnerships whose due date has passed. */
  overdue: number
  /** Open partnerships with no held meeting in the last `QUIET_DAYS` days, in portfolio order. */
  quiet: PartnershipId[]
  /** Partnerships in each stage today. */
  stages: Record<Stage, number>
}

/** The calendar month before a `YYYY-MM` month. */
function monthBefore(month: string): string {
  const year = Number(month.slice(0, 4))
  const index = Number(month.slice(5, 7))
  return index === 1 ? `${year - 1}-12` : `${year}-${String(index - 1).padStart(2, '0')}`
}

/** Whether a partnership exists and is not closed on a day. */
function isOpen(partner: Partnership, date: CalendarDate): boolean {
  const stage = stageAt(partner, date)
  return stage !== null && stage !== 'closed'
}

/** Count the overview's headline numbers.
 * @param partners - Partnerships of one portfolio; the caller leaves out internal working groups.
 * @param today - Day being viewed; later meetings are planned, not held, and a task due today is not overdue.
 * @returns Counts for today. A partnership dated after today is not counted anywhere, and a partnership with no held
 * meeting goes quiet `QUIET_DAYS` days after it was added.
 */
export function portfolioMetrics(partners: readonly Partnership[], today: CalendarDate): PortfolioMetrics {
  const month = today.slice(0, 7)
  const before = monthBefore(month)
  const metrics: PortfolioMetrics = {
    total: 0, added: 0, meetings: 0, meetingsBefore: 0, open: 0, overdue: 0, quiet: [],
    stages: { prospect: 0, active: 0, renewal: 0, closed: 0 },
  }
  for (const partner of partners) {
    const stage = stageAt(partner, today)
    if (stage === null) continue
    metrics.stages[stage]++
    if (partner.created.startsWith(month)) metrics.added++
    const held = partner.meetings.filter(meeting => meeting.date <= today).map(meeting => meeting.date)
    metrics.meetings += held.filter(date => date.startsWith(month)).length
    metrics.meetingsBefore += held.filter(date => date.startsWith(before)).length
    if (stage === 'closed') continue
    metrics.total++
    for (const task of partner.commitments) {
      const state = taskState(task, today)
      if (state !== 'done') metrics.open++
      if (state === 'overdue') metrics.overdue++
    }
    const last = held.reduce((latest, date) => date > latest ? date : latest, partner.created)
    if (daysBetween(last, today) > QUIET_DAYS) metrics.quiet.push(partner.id)
  }
  return metrics
}

/** Project how many partnerships the portfolio held on each date.
 * @param partners - Partnerships of one portfolio.
 * @param dates - Ordered observation dates selected by the caller.
 * @returns Per date, the partnerships already added and not closed; prospects count from the day they were added.
 */
export function portfolioTotals(
  partners: readonly Partnership[], dates: readonly CalendarDate[],
): { date: CalendarDate; total: number }[] {
  return dates.map(date => ({ date, total: partners.filter(partner => isOpen(partner, date)).length }))
}

/** One active or renewal partnership whose term overlaps the viewed calendar year. */
export interface PortfolioRevenueRow {
  partner: Partnership
  annualValue: number | null
  termValue: string | null
  start: CalendarDate | null
  end: CalendarDate | null
  renewingThisYear: boolean
}

/** Annual revenue rollup derived strictly from structured `annualValue` amounts. */
export interface PortfolioRevenueSummary {
  year: string
  activeInYear: number
  recordedCount: number
  annualTotal: number
  renewingCount: number
  renewingTotal: number
  rows: PortfolioRevenueRow[]
}

/** Summarize structured yearly dollar values for active and renewal partnerships overlapping the current calendar year.
 * @param partners - Partnerships of one portfolio; working groups are excluded.
 * @param today - Viewed local calendar day; its calendar year sets the window.
 * @returns Honest coverage counts, summed structured annual amounts, and partner rows sorted by recorded value then name.
 */
export function portfolioRevenue(partners: readonly Partnership[], today: CalendarDate): PortfolioRevenueSummary {
  const year = today.slice(0, 4)
  const yearStart = `${year}-01-01`
  const yearEnd = `${year}-12-31`
  const rows: PortfolioRevenueRow[] = []
  let recordedCount = 0
  let annualTotal = 0
  let renewingCount = 0
  let renewingTotal = 0

  for (const partner of partners) {
    if (partner.workingGroup !== null) continue
    const stage = stageAt(partner, today)
    if (stage !== 'active' && stage !== 'renewal') continue
    const { start, end, value: termValue } = partner.term
    if ((start !== null && start > yearEnd) || (end !== null && end < yearStart)) continue
    const renewingThisYear = stage === 'renewal' || (end !== null && end.startsWith(year))
    if (partner.annualValue !== null) {
      recordedCount++
      annualTotal += partner.annualValue
    }
    if (renewingThisYear) {
      renewingCount++
      if (partner.annualValue !== null) renewingTotal += partner.annualValue
    }
    rows.push({ partner, annualValue: partner.annualValue, termValue, start, end, renewingThisYear })
  }

  rows.sort((a, b) => {
    if (a.annualValue !== null && b.annualValue === null) return -1
    if (a.annualValue === null && b.annualValue !== null) return 1
    if (a.annualValue !== null && b.annualValue !== null && a.annualValue !== b.annualValue) {
      return b.annualValue - a.annualValue
    }
    return a.partner.name.localeCompare(b.partner.name)
  })

  return {
    year,
    activeInYear: rows.length,
    recordedCount,
    annualTotal: Math.round(annualTotal * 100) / 100,
    renewingCount,
    renewingTotal: Math.round(renewingTotal * 100) / 100,
    rows,
  }
}

/** One open partnership that has gone without a held meeting for more than `QUIET_DAYS`. */
export interface QuietPartnerRow {
  partner: Partnership
  daysQuiet: number
  lastMeetingDate: CalendarDate | null
}

/** List open partnerships with no held meeting in the last `QUIET_DAYS` days, stalest first.
 * @param partners - Partnerships of one portfolio; working groups are excluded.
 * @param today - Viewed local calendar day.
 * @returns Quiet partnerships ordered by days since last held meeting (or creation date when none).
 */
export function quietPartners(partners: readonly Partnership[], today: CalendarDate): QuietPartnerRow[] {
  const rows: QuietPartnerRow[] = []
  for (const partner of partners) {
    if (partner.workingGroup !== null || !isOpen(partner, today)) continue
    const held = partner.meetings.filter(meeting => meeting.date <= today).map(meeting => meeting.date)
    const lastMeetingDate = held.length ? held.reduce((latest, date) => date > latest ? date : latest) : null
    const reference = lastMeetingDate ?? partner.created
    const daysQuiet = daysBetween(reference, today)
    if (daysQuiet > QUIET_DAYS) rows.push({ partner, daysQuiet, lastMeetingDate })
  }
  return rows.sort((a, b) => b.daysQuiet - a.daysQuiet || a.partner.name.localeCompare(b.partner.name))
}

/** One prospect row shown under the Leads focus. */
export interface PortfolioLeadRow {
  partner: Partnership
  daysSinceActivity: number
  lastMeetingDate: CalendarDate | null
  quiet: boolean
  nextAction: Commitment | null
}

/** Summary of prospect pipeline activity for the Leads focus. */
export interface PortfolioLeadsSummary {
  year: string
  activeProspects: number
  addedThisMonth: number
  addedThisYear: number
  quietProspects: number
  wonThisYear: number
  rows: PortfolioLeadRow[]
}

/** Project prospect counts, recent additions, quiet leads, and prospect-to-active conversions for the year.
 * @param partners - Partnerships of one portfolio; working groups are excluded.
 * @param today - Viewed local calendar day.
 * @returns Leads KPIs and prospect rows sorted stalest first.
 */
export function portfolioLeads(partners: readonly Partnership[], today: CalendarDate): PortfolioLeadsSummary {
  const year = today.slice(0, 4)
  const month = today.slice(0, 7)
  let addedThisMonth = 0
  let addedThisYear = 0
  let quietProspects = 0
  let wonThisYear = 0
  const rows: PortfolioLeadRow[] = []

  for (const partner of partners) {
    if (partner.workingGroup !== null) continue
    const stage = stageAt(partner, today)
    if (stage === null) continue
    const startedAsProspect = partner.stageHistory.some(change => change.date <= today && change.stage === 'prospect')
    if (startedAsProspect) {
      if (partner.created.startsWith(month)) addedThisMonth++
      if (partner.created.startsWith(year)) addedThisYear++
      const earliestProspect = partner.stageHistory
        .filter(change => change.date <= today && change.stage === 'prospect')
        .reduce<CalendarDate | null>((earliest, change) => earliest === null || change.date < earliest ? change.date : earliest, null)
      const won = earliestProspect !== null && partner.stageHistory.some(
        change => change.stage === 'active' && change.date >= earliestProspect && change.date <= today && change.date.startsWith(year),
      )
      if (won) wonThisYear++
    }
    if (stage !== 'prospect') continue
    const held = partner.meetings.filter(meeting => meeting.date <= today).map(meeting => meeting.date)
    const lastMeetingDate = held.length ? held.reduce((latest, date) => date > latest ? date : latest) : null
    const daysSinceActivity = daysBetween(lastMeetingDate ?? partner.created, today)
    const quiet = daysSinceActivity > QUIET_DAYS
    if (quiet) quietProspects++
    rows.push({ partner, daysSinceActivity, lastMeetingDate, quiet, nextAction: nextTask(partner) })
  }

  rows.sort((a, b) =>
    Number(b.quiet) - Number(a.quiet)
    || b.daysSinceActivity - a.daysSinceActivity
    || a.partner.name.localeCompare(b.partner.name))

  return {
    year,
    activeProspects: rows.length,
    addedThisMonth,
    addedThisYear,
    quietProspects,
    wonThisYear,
    rows,
  }
}
