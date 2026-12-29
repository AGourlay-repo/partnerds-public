/** Dated commitments, goals, and meetings across the portfolio. */
import { stageAt } from './domain.ts'
import type { CalendarDate, Partnership } from './domain.ts'
import { addDays } from './timeline.ts'

/** One schedule row opening its owning partnership. */
export interface PortfolioScheduleItem {
  partner: Partnership
  kind: 'scheduleCommitment' | 'scheduleDeliverable' | 'scheduleMeeting'
  id: string
  title: string
  date: CalendarDate
}

/** Project today's agenda and commitments needing attention.
 * @param partners - Workspace records; closed and future partnerships are skipped.
 * @param today - Local calendar day.
 * @returns Upcoming rows over the next 14 days and overdue unfinished commitments.
 */
export function portfolioSchedule(partners: readonly Partnership[], today: CalendarDate) {
  const through = addDays(today, 14)
  const upcoming: PortfolioScheduleItem[] = []
  const overdue: PortfolioScheduleItem[] = []
  for (const partner of partners) {
    const stage = stageAt(partner, today)
    if (!stage || stage === 'closed') continue
    for (const { id, title, due, completed } of partner.commitments) {
      if (!due || completed) continue
      const item = { partner, id, title, date: due, kind: 'scheduleCommitment' } as const
      if (due < today) overdue.push(item)
      else if (due <= through) upcoming.push(item)
    }
    for (const { id, title, due } of partner.deliverables) {
      if (!due || due < today || due > through) continue
      const tasks = partner.commitments.filter(task => task.deliverableId === id)
      if (tasks.length && tasks.every(task => task.completed)) continue
      upcoming.push({ partner, id, title, date: due, kind: 'scheduleDeliverable' })
    }
    for (const { id, title, date } of partner.meetings) {
      if (date >= today && date <= through) upcoming.push({ partner, id, title, date, kind: 'scheduleMeeting' })
    }
  }
  const byDate = (a: PortfolioScheduleItem, b: PortfolioScheduleItem) => a.date.localeCompare(b.date)
  return { upcoming: upcoming.sort(byDate), overdue: overdue.sort(byDate) }
}
