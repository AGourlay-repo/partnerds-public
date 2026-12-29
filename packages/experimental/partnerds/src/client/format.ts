/** Locale-aware calendar-date text for the client; formats in UTC so a calendar date never shifts with the viewer's time zone. */
import type { CalendarDate } from '../domain.ts'

const dateFormat = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' })
const dateYearFormat = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
const monthFormat = new Intl.DateTimeFormat(undefined, { month: 'short', timeZone: 'UTC' })
const monthYearFormat = new Intl.DateTimeFormat(undefined, { month: 'short', year: 'numeric', timeZone: 'UTC' })

function atMidnightUtc(date: CalendarDate): Date { return new Date(`${date}T00:00:00.000Z`) }

/** Month and day in the viewer's locale, such as `Oct 24`; a date outside the viewed year adds the year, such as `Jan 8, 2027`.
 * @param date - Calendar date to format.
 * @param today - Day being viewed; its year is the year left out.
 * @returns Locale text, with the year when `date` falls in a different year than `today`.
 */
export function shortDate(date: CalendarDate, today: CalendarDate): string {
  return (date.slice(0, 4) === today.slice(0, 4) ? dateFormat : dateYearFormat).format(atMidnightUtc(date))
}

/** Month, day, and year in the viewer's locale, such as `Oct 31, 2027`, for agreement dates that can fall in any year.
 * @param date - Calendar date to format.
 * @returns Locale text including the year.
 */
export function fullDate(date: CalendarDate): string {
  return dateYearFormat.format(atMidnightUtc(date))
}

/** Month name in the viewer's locale, such as `Oct`; January adds the year, such as `Jan 2027`, to mark where the year changes on an axis.
 * @param date - Calendar date whose month is formatted.
 * @returns Locale text for the month, with the year for January.
 */
export function shortMonth(date: CalendarDate): string {
  return (date.slice(5, 7) === '01' ? monthYearFormat : monthFormat).format(atMidnightUtc(date))
}

const wholeDollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 })
const exactDollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 })

/** Format a numeric dollar amount cleanly as whole dollars when exact, otherwise two decimal places.
 * @param amount - Non-negative numeric dollar amount.
 * @returns Formatted currency string such as `$25,000` or `$12,500.50`.
 */
export function formatCurrency(amount: number): string {
  return Number.isInteger(amount) ? wholeDollars.format(amount) : exactDollars.format(amount)
}
