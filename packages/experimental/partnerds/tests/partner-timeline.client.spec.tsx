// @vitest-environment jsdom
/** The partner timeline renders deliverable lanes, task markers, expandable rows, meetings, and zoom. */
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { PartnerTimeline } from '../src/client/PartnerTimeline.tsx'
import { en } from '../src/client/locales.ts'
import { shortDate, shortMonth } from '../src/client/format.ts'
import { calendarDate } from '../src/domain.ts'
import type { Commitment, Deliverable, Meeting, Partnership } from '../src/domain.ts'
import { examplePortfolio } from '../src/examples.ts'
import { defaultDashboard } from '../src/schema.ts'

afterEach(cleanup)
const dictionary: Readonly<Record<string, string>> = en
function t(key: string, params?: Record<string, unknown>): string {
  return (dictionary[key] ?? key).replace(/\{(\w+)\}/g, (match, name: string) => params && name in params ? String(params[name]) : match)
}
const today = calendarDate('2026-09-11')
const partner = (name: string) => examplePortfolio().find(item => item.name === name)!
const day = calendarDate
/** Editor callbacks for tests that do not look at them. */
const editors = {
  busy: false, layout: defaultDashboard(), onAddDeliverable: vi.fn(), onEditDeliverable: vi.fn(), onAddTask: vi.fn(), onEditTask: vi.fn(),
  onEditMeeting: vi.fn(),
}

function deliverable(id: string, overrides: Partial<Deliverable> = {}): Deliverable {
  return { id, title: id, start: null, due: null, color: 'blue', source: 'manual', evidence: null, ...overrides }
}
function task(id: string, deliverableId: string | null, overrides: Partial<Commitment> = {}): Commitment {
  return { id, title: id, owner: 'us', due: null, completed: false, evidence: null, deliverableId, meetingId: null, ...overrides }
}
function meeting(id: string, date: string): Meeting {
  return { id, date: day(date), title: id, notes: '', deliverableIds: [], source: 'manual' }
}
/** Fieldwork Co. with a 2026-06-01 to 2026-12-01 term and the given records. */
function custom(overrides: Partial<Partnership>): Partnership {
  const base = partner('Fieldwork Co.')
  return { ...base, term: { ...base.term, start: day('2026-06-01'), end: day('2026-12-01') }, ...overrides }
}
/** Track fraction a task row's metadata is anchored to. */
const metaAt = (meta: HTMLElement): number => Number(meta.style.getPropertyValue('--at'))
const precedes = (first: Element, second: Element): boolean =>
  (first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
const lane = (container: HTMLElement, color: string) => container.querySelector<HTMLElement>(`[data-color=${color}]`)!

test('shows one lane per deliverable with progress and a summary of open and overdue tasks', () => {
  render(<PartnerTimeline {...editors} partner={partner('Northline Outdoors')} today={today} t={t as never} />)
  const region = screen.getByRole('region', { name: 'Timeline' })
  expect(within(region).getByText('Open tasks: 7 · Overdue: 1')).toBeTruthy()
  for (const name of ['Co-branded product', 'Social campaign', 'Fall event', 'Impact report']) expect(screen.getByRole('button', { name: `Show tasks for ${name}` })).toBeTruthy()
  expect(screen.getByText('3 of 4 done')).toBeTruthy()
})

test('task markers describe each task and an overdue task is marked overdue', () => {
  render(<PartnerTimeline {...editors} partner={partner('Northline Outdoors')} today={today} t={t as never} />)
  const overdue = screen.getByRole('button', { name: /^Confirm the fall planning meeting · Overdue · / })
  expect(overdue.getAttribute('data-state')).toBe('overdue')
  expect(screen.getByRole('button', { name: /^Share logo usage guide · Done · / }).getAttribute('data-state')).toBe('done')
})

test('opening a lane lists its tasks with owner and due date', () => {
  render(<PartnerTimeline {...editors} partner={partner('Northline Outdoors')} today={today} t={t as never} />)
  const toggle = screen.getByRole('button', { name: 'Show tasks for Fall event' })
  expect(toggle.getAttribute('aria-expanded')).toBe('false')
  fireEvent.click(toggle)
  expect(toggle.getAttribute('aria-expanded')).toBe('true')
  expect(screen.getByText('Book the event venue')).toBeTruthy()
  expect(screen.getByText('Share volunteer list')).toBeTruthy()
})

test('clicking a task marker opens its lane', () => {
  render(<PartnerTimeline {...editors} partner={partner('Northline Outdoors')} today={today} t={t as never} />)
  fireEvent.click(screen.getByRole('button', { name: /^Send three post drafts for review · Open · / }))
  expect(screen.getByRole('button', { name: 'Show tasks for Social campaign' }).getAttribute('aria-expanded')).toBe('true')
})

test('meetings show as held or planned, with the renewal caption at the term end', () => {
  render(<PartnerTimeline {...editors} partner={partner('Northline Outdoors')} today={today} t={t as never} />)
  expect(screen.getByLabelText(/^Social campaign kickoff · /)).toBeTruthy()
  expect(screen.getByLabelText(/^Fall planning meeting · planned for /)).toBeTruthy()
  expect(screen.getByText(/^Renewal /)).toBeTruthy()
})

test('zoom changes the visible range and keeps one active choice', () => {
  render(<PartnerTimeline {...editors} partner={partner('Northline Outdoors')} today={today} t={t as never} />)
  fireEvent.click(screen.getByRole('button', { name: 'Month' }))
  expect(screen.queryByLabelText(/^Kickoff call · /)).toBeNull()
  expect(screen.getByLabelText(/^Fall planning meeting · planned for /)).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Quarter' }))
  fireEvent.click(screen.getByRole('button', { name: 'Term' }))
  expect(screen.getByLabelText(/^Kickoff call · /)).toBeTruthy()
})

test('a partner with no deliverables or meetings shows the empty state', () => {
  render(<PartnerTimeline {...editors} partner={partner('Fieldwork Co.')} today={today} t={t as never} />)
  expect(screen.getByText('Goals, tasks, and meetings appear here once they are added.')).toBeTruthy()
})

test('tasks linked to no deliverable show in an Other tasks lane, with undated tasks counted', () => {
  const onAddTask = vi.fn()
  const { container } = render(<PartnerTimeline {...editors} onAddTask={onAddTask} today={today} t={t as never}
    partner={{ ...partner('Fieldwork Co.'), commitments: [task('Send the logo', null, { due: day('2026-09-20') }), task('Plan a visit', null)] }} />)
  expect(screen.queryByText(en.timelineEmpty)).toBeNull()
  const toggle = screen.getByRole('button', { name: 'Show tasks for Other tasks' })
  expect(within(toggle).getByText('0 of 2 done · 1 without a date')).toBeTruthy()
  expect(screen.getByRole('button', { name: /^Send the logo · Open · / })).toBeTruthy()
  const other = lane(container, 'none')
  expect(within(other).queryByRole('button', { name: /^Edit/ })).toBeNull()
  expect(other.querySelector('[role=img]')).toBeNull()
  fireEvent.click(toggle)
  expect(screen.getByText('Plan a visit')).toBeTruthy()
  expect(screen.getByText(/No date set/)).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Add task to Other tasks' }))
  expect(onAddTask).toHaveBeenCalledWith(null)
})

test('the Other tasks lane follows the deliverable lanes in every lane order', () => {
  const records = { deliverables: [deliverable('Workshop', { due: day('2026-10-01') })], commitments: [
    task('Late loose task', null, { due: day('2026-09-01') }), task('Workshop task', 'Workshop', { due: day('2026-09-30') }),
  ] }
  for (const laneOrder of ['agreement', 'due', 'behind'] as const) {
    const view = render(<PartnerTimeline {...editors} layout={{ ...defaultDashboard(), laneOrder }} partner={custom(records)} today={today}
      t={t as never} />)
    const names = screen.getAllByRole('button', { name: /^Show tasks for / }).map(button => button.getAttribute('aria-label'))
    expect(names).toEqual(['Show tasks for Workshop', 'Show tasks for Other tasks'])
    view.unmount()
  }
})

test('undated tasks alone still show their lane over the quarter around today', () => {
  render(<PartnerTimeline {...editors} partner={{ ...partner('Fieldwork Co.'), commitments: [task('Plan a visit', null)] }} today={today}
    t={t as never} />)
  expect(within(screen.getByRole('button', { name: 'Show tasks for Other tasks' })).getByText('0 of 1 done · 1 without a date')).toBeTruthy()
  expect(screen.getByText('Today')).toBeTruthy()
})

test('a lane bar spans its dates and fills in proportion to completed tasks', () => {
  const { container } = render(<PartnerTimeline {...editors} partner={partner('Northline Outdoors')} today={today} t={t as never} />)
  const [bar, fill] = Array.from(lane(container, 'lime').querySelectorAll<HTMLElement>('[style*="width"]'))
  expect([bar!.style.left, bar!.style.width, fill!.style.width]).toEqual(['6.27%', '48.24%', '75%'])
})

test('a lane with no tasks has an empty fill and a lane with no dates has no bar or milestone', () => {
  const { container } = render(<PartnerTimeline {...editors} t={t as never} today={today}
    partner={custom({ deliverables: [deliverable('Workshop', { due: day('2026-10-01') }), deliverable('Undated', { color: 'rose' })] })} />)
  expect(lane(container, 'blue').querySelector<HTMLElement>('[style*="width"] [style*="width"]')!.style.width).toBe('0%')
  expect(screen.getByLabelText(`Workshop due ${shortDate(day('2026-10-01'), today)}`)).toBeTruthy()
  expect(within(screen.getByRole('button', { name: 'Show tasks for Workshop' })).getByText('0 of 0 done')).toBeTruthy()
  expect(lane(container, 'rose').querySelector('[style]')).toBeNull()
})

test('tasks without a date or outside the range keep a row but no marker', () => {
  const tasks = [task('No date', 'Workshop'), task('Next year', 'Workshop', { due: day('2027-05-01') }), task('In term', 'Workshop', { due: day('2026-10-05') })]
  render(<PartnerTimeline {...editors} t={t as never} today={today} partner={custom({ deliverables: [deliverable('Workshop')], commitments: tasks })} />)
  expect(screen.queryByRole('button', { name: /^No date · / })).toBeNull()
  expect(screen.queryByRole('button', { name: /^Next year · / })).toBeNull()
  expect(screen.getByRole('button', { name: /^In term · Open · / })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Show tasks for Workshop' }))
  expect(metaAt(screen.getByText('Open · Our team · No date set'))).toBe(0)
  expect(metaAt(screen.getByText(`Open · Our team · ${shortDate(day('2027-05-01'), today)}`))).toBe(0)
  expect(metaAt(screen.getByText(`Open · Our team · ${shortDate(day('2026-10-05'), today)}`))).toBeGreaterThan(0)
  expect(screen.getAllByRole('button', { name: /· (Open|Done|Overdue) · / })).toHaveLength(1)
})

test('task row metadata is placed at its dot and moves left of a dot near the end of the range', () => {
  render(<PartnerTimeline {...editors} partner={partner('Northline Outdoors')} today={today} t={t as never} />)
  fireEvent.click(screen.getByRole('button', { name: 'Show tasks for Impact report' }))
  const late = screen.getByText(`Open · Our team · ${shortDate(day('2027-01-08'), today)}`)
  const early = screen.getByText(`Open · Our team · ${shortDate(day('2026-10-15'), today)}`)
  expect([late.getAttribute('data-side'), early.getAttribute('data-side')]).toEqual(['end', 'start'])
  expect(metaAt(late)).toBeCloseTo(1 - 0.1882, 3)
  expect(metaAt(early)).toBeCloseTo(0.4784, 3)
})

test('task row metadata sits in the row beside the track, after the title, with the dot alone on the track', () => {
  render(<PartnerTimeline {...editors} partner={partner('Northline Outdoors')} today={today} t={t as never} />)
  fireEvent.click(screen.getByRole('button', { name: 'Show tasks for Impact report' }))
  const row = screen.getByText('Send Q3 impact report').parentElement!.parentElement!
  const meta = screen.getByText(`Open · Our team · ${shortDate(day('2026-10-15'), today)}`)
  const track = row.querySelector('[class*="track"]')!
  expect(meta.parentElement).toBe(row)
  expect(track.contains(meta)).toBe(false)
  expect(track.children).toHaveLength(1)
  expect(track.children[0]!.getAttribute('aria-hidden')).toBe('true')
  expect(precedes(screen.getByText('Send Q3 impact report'), meta)).toBe(true)
})

test('task rows carry the task state and owner, and a lane closes again', () => {
  render(<PartnerTimeline {...editors} partner={partner('Northline Outdoors')} today={today} t={t as never} />)
  const toggle = screen.getByRole('button', { name: 'Show tasks for Fall event' })
  fireEvent.click(toggle)
  expect(screen.getByText('Book the event venue').getAttribute('data-state')).toBe('done')
  expect(screen.getByText('Confirm the fall planning meeting').getAttribute('data-state')).toBe('overdue')
  expect(screen.getByText('Share volunteer list').getAttribute('data-state')).toBe('open')
  expect(screen.getByText(`Open · Their team · ${shortDate(day('2026-10-10'), today)}`)).toBeTruthy()
  expect(screen.getAllByRole('button', { name: /^Share volunteer list · / })).toHaveLength(1)
  fireEvent.click(toggle)
  expect(toggle.getAttribute('aria-expanded')).toBe('false')
  expect(screen.queryByText('Book the event venue')).toBeNull()
})

test('opening one lane leaves other lanes closed', () => {
  render(<PartnerTimeline {...editors} partner={partner('Northline Outdoors')} today={today} t={t as never} />)
  fireEvent.click(screen.getByRole('button', { name: 'Show tasks for Fall event' }))
  fireEvent.click(screen.getByRole('button', { name: 'Show tasks for Impact report' }))
  const states = ['Co-branded product', 'Social campaign', 'Fall event', 'Impact report']
    .map(name => screen.getByRole('button', { name: `Show tasks for ${name}` }).getAttribute('aria-expanded'))
  expect(states).toEqual(['false', 'false', 'true', 'true'])
})

test('marker and meeting tooltips repeat their accessible text on hover', () => {
  render(<PartnerTimeline {...editors} partner={partner('Northline Outdoors')} today={today} t={t as never} />)
  const marker = screen.getByRole('button', { name: /^Approve hang-tag artwork proof · Open · / })
  fireEvent.mouseEnter(marker)
  expect(screen.getByRole('tooltip').textContent).toBe(marker.getAttribute('aria-label'))
  fireEvent.mouseLeave(marker)
  const planned = screen.getByLabelText(/^Fall planning meeting · planned for /)
  fireEvent.mouseEnter(planned)
  expect(screen.getByRole('tooltip').textContent).toBe(planned.getAttribute('aria-label'))
})

test('milestones are named with their deliverable and due date', () => {
  render(<PartnerTimeline {...editors} partner={partner('Northline Outdoors')} today={today} t={t as never} />)
  expect(screen.getByRole('img', { name: `Fall event due ${shortDate(day('2026-10-24'), today)}` })).toBeTruthy()
})

test('meetings on or before today are filled, later meetings are dashed', () => {
  render(<PartnerTimeline {...editors} t={t as never} today={today} partner={custom({ meetings: [meeting('Held', '2026-09-10'), meeting('Same day', '2026-09-11'), meeting('Later', '2026-09-12')] })} />)
  expect(screen.getByLabelText(`Held · ${shortDate(day('2026-09-10'), today)} · Edit`).getAttribute('data-planned')).toBe('false')
  expect(screen.getByLabelText(`Same day · ${shortDate(day('2026-09-11'), today)} · Edit`).getAttribute('data-planned')).toBe('false')
  expect(screen.getByLabelText(`Later · planned for ${shortDate(day('2026-09-12'), today)} · Edit`).getAttribute('data-planned')).toBe('true')
})

test('a partner with meetings only still shows the chart', () => {
  render(<PartnerTimeline {...editors} partner={{ ...partner('Fieldwork Co.'), meetings: [meeting('Intro call', '2026-09-01')] }} today={today} t={t as never} />)
  expect(screen.getByText('Meetings')).toBeTruthy()
  expect(screen.getByLabelText(/^Intro call · /)).toBeTruthy()
  expect(screen.queryByText(en.timelineEmpty)).toBeNull()
})

test('a partner with only a term shows the empty state', () => {
  render(<PartnerTimeline {...editors} partner={custom({})} today={today} t={t as never} />)
  expect(screen.getByText(en.timelineEmpty)).toBeTruthy()
  expect(screen.getByText('Open tasks: 0 · Overdue: 0')).toBeTruthy()
})

test('a deliverable with no dates anywhere shows the empty state', () => {
  render(<PartnerTimeline {...editors} partner={{ ...partner('Fieldwork Co.'), deliverables: [deliverable('Undated')] }} today={today} t={t as never} />)
  expect(screen.getByText(en.timelineEmpty)).toBeTruthy()
})

test('the today line and its caption appear only when today is in the range', () => {
  const view = render(<PartnerTimeline {...editors} partner={partner('Northline Outdoors')} today={today} t={t as never} />)
  const caption = screen.getByText('Today')
  expect(caption.parentElement!.getAttribute('aria-hidden')).toBe('true')
  expect(Number(caption.parentElement!.style.getPropertyValue('--at'))).toBeCloseTo(88 / 255, 6)
  view.unmount()
  render(<PartnerTimeline {...editors} partner={partner('Northline Outdoors')} today={day('2030-01-01')} t={t as never} />)
  expect(screen.queryByText('Today')).toBeNull()
})

test('the axis labels each month start in the range, with the year on January', () => {
  render(<PartnerTimeline {...editors} partner={partner('Northline Outdoors')} today={today} t={t as never} />)
  const starts = ['2026-07-01', '2026-08-01', '2026-09-01', '2026-10-01', '2026-11-01', '2026-12-01', '2027-01-01', '2027-02-01']
  const expected = starts.map(date => shortMonth(day(date)))
  const axis = screen.getByText(expected[0]!, { selector: 'span' }).parentElement!
  const labels = Array.from(axis.children).map(child => child.textContent)
  expect(labels).toEqual(expected)
  expect(labels.filter(label => /\d{4}/.test(label))).toEqual([expected[6]])
  expect(expected[6]).toMatch(/2027/)
})

test('the renewal caption is omitted when the term end is outside the range', () => {
  render(<PartnerTimeline {...editors} partner={partner('Northline Outdoors')} today={today} t={t as never} />)
  expect(screen.getByText(`Renewal ${shortDate(day('2027-02-25'), today)}`)).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Month' }))
  expect(screen.queryByText(/^Renewal /)).toBeNull()
})

test('zoom buttons report which range is selected', () => {
  render(<PartnerTimeline {...editors} partner={partner('Northline Outdoors')} today={today} t={t as never} />)
  const group = screen.getByRole('group', { name: 'Timeline range' })
  const pressed = () => within(group).getAllByRole('button').map(button => `${button.textContent}:${button.getAttribute('aria-pressed')}`)
  expect(pressed()).toEqual(['Term:true', 'Quarter:false', 'Month:false'])
  fireEvent.click(within(group).getByRole('button', { name: 'Quarter' }))
  expect(pressed()).toEqual(['Term:false', 'Quarter:true', 'Month:false'])
})

test('a date shows its year only when it is outside the year being viewed', () => {
  expect(shortDate(day('2027-01-08'), today)).toMatch(/2027/)
  expect(shortDate(day('2025-12-31'), today)).toMatch(/2025/)
  expect(shortDate(day('2026-09-24'), today)).not.toMatch(/2026/)
  expect(shortDate(day('2027-01-01'), day('2026-12-31'))).toMatch(/2027/)
  expect(shortDate(day('2026-12-31'), day('2026-12-31'))).not.toMatch(/2026/)
  expect(shortDate(day('2027-01-01'), day('2027-06-01'))).not.toMatch(/2027/)
})

test('milestones, task markers, row details, and the renewal caption carry the year for next-year dates only', () => {
  render(<PartnerTimeline {...editors} partner={partner('Northline Outdoors')} today={today} t={t as never} />)
  expect(screen.getByRole('img', { name: /^Impact report due .*2027/ })).toBeTruthy()
  expect(screen.getByRole('button', { name: /^Draft Q4 impact numbers · Open · .*2027/ })).toBeTruthy()
  expect(screen.getByText(/^Renewal .*2027/)).toBeTruthy()
  expect(screen.getByRole('img', { name: /^Fall event due / }).getAttribute('aria-label')).not.toMatch(/2026/)
  fireEvent.click(screen.getByRole('button', { name: 'Show tasks for Impact report' }))
  expect(screen.getByText(/^Open · Our team · .*2027/)).toBeTruthy()
})

test.each(['America/Los_Angeles', 'Pacific/Pago_Pago'])('dates format in UTC when the viewer time zone is %s', async (zone) => {
  const original = process.env.TZ
  try {
    process.env.TZ = zone
    vi.resetModules()
    const format = await import('../src/client/format.ts')
    const sameYear = day('2026-11-01')
    expect(format.shortDate(day('2026-11-01'), sameYear)).toMatch(/1/)
    expect(format.shortDate(day('2026-11-01'), sameYear)).not.toMatch(/31/)
    expect(format.shortDate(day('2027-01-01'), sameYear)).toMatch(/2027/)
    expect(format.shortDate(day('2027-01-01'), sameYear)).not.toMatch(/2026|31/)
    expect(format.shortMonth(day('2026-11-01'))).toBe(format.shortMonth(day('2026-11-30')))
    expect(format.shortMonth(day('2026-11-01'))).not.toBe(format.shortMonth(day('2026-10-31')))
    expect(format.shortMonth(day('2027-01-01'))).toMatch(/2027/)
    expect(format.shortMonth(day('2027-01-01'))).toBe(format.shortMonth(day('2027-01-31')))
    expect(format.shortMonth(day('2027-01-01'))).not.toBe(format.shortMonth(day('2026-12-31')))
  } finally {
    if (original === undefined) delete process.env.TZ
    else process.env.TZ = original
  }
})

test('a lane toggle keeps its name and describes its progress and date span', () => {
  render(<PartnerTimeline {...editors} partner={partner('Northline Outdoors')} today={today} t={t as never} />)
  const description = (name: string) => {
    const toggle = screen.getByRole('button', { name: `Show tasks for ${name}` })
    return document.getElementById(toggle.getAttribute('aria-describedby')!)?.textContent
  }
  expect(description('Co-branded product')).toBe(`3 of 4 done · ${shortDate(day('2026-07-01'), today)} – ${shortDate(day('2026-11-01'), today)}`)
  expect(description('Social campaign')).toBe(`1 of 3 done · ${shortDate(day('2026-09-01'), today)} – ${shortDate(day('2026-12-31'), today)}`)
  expect(description('Impact report')).toBe(`0 of 2 done · ${shortDate(day('2026-10-15'), today)} – ${shortDate(day('2027-01-15'), today)}`)
  expect(description('Impact report')).toMatch(/2027/)
  expect(screen.getByText('3 of 4 done')).toBeTruthy()
  expect(screen.getByText('3 of 4 done').parentElement!.getAttribute('aria-describedby')).not.toBe(
    screen.getByRole('button', { name: 'Show tasks for Social campaign' }).getAttribute('aria-describedby'),
  )
})

test('a lane without dates describes only its progress through the visible progress text', () => {
  render(<PartnerTimeline {...editors} t={t as never} today={today}
    partner={custom({ deliverables: [deliverable('Workshop', { due: day('2026-10-01') }), deliverable('Undated', { color: 'rose' })] })} />)
  const toggle = screen.getByRole('button', { name: 'Show tasks for Undated' })
  const progress = within(toggle).getByText('0 of 0 done')
  expect(toggle.getAttribute('aria-describedby')).toBe(progress.id)
  expect(toggle.querySelector('[hidden]')).toBeNull()
})

test('a lane puts its task markers before its milestone in tab order', () => {
  const { container } = render(<PartnerTimeline {...editors} partner={partner('Northline Outdoors')} today={today} t={t as never} />)
  const social = lane(container, 'blue')
  const markers = within(social).getAllByRole('button', { name: / · (Open|Done|Overdue) · / })
  const milestone = within(social).getByRole('img', { name: /^Social campaign due / })
  expect(markers).toHaveLength(3)
  for (const marker of markers) expect(precedes(marker, milestone)).toBe(true)
})

test('the legend is a list that keeps its list role', () => {
  render(<PartnerTimeline {...editors} partner={partner('Northline Outdoors')} today={today} t={t as never} />)
  const legend = screen.getByText('Milestone', { selector: 'li' }).parentElement!
  expect(legend.tagName).toBe('UL')
  expect(legend.getAttribute('role')).toBe('list')
})

test('expanded rows state each task in words, in and out of the range', () => {
  render(<PartnerTimeline {...editors} partner={partner('Northline Outdoors')} today={today} t={t as never} />)
  fireEvent.click(screen.getByRole('button', { name: 'Month' }))
  fireEvent.click(screen.getByRole('button', { name: 'Show tasks for Fall event' }))
  expect(screen.getByText(`Overdue · Our team · ${shortDate(day('2026-09-09'), today)}`)).toBeTruthy()
  expect(screen.getByText(`Done · Our team · ${shortDate(day('2026-09-08'), today)}`)).toBeTruthy()
  expect(screen.getByText(`Open · Their team · ${shortDate(day('2026-10-10'), today)}`)).toBeTruthy()
  expect(screen.getByText('Confirm the fall planning meeting').getAttribute('data-state')).toBe('overdue')
})

test('an undated task row still states its task state', () => {
  render(<PartnerTimeline {...editors} t={t as never} today={today} partner={custom({ deliverables: [deliverable('Workshop', { due: day('2026-10-01') })], commitments: [task('Unplanned', 'Workshop', { completed: true })] })} />)
  fireEvent.click(screen.getByRole('button', { name: 'Show tasks for Workshop' }))
  expect(screen.getByText('Done · Our team · No date set')).toBeTruthy()
})

test('the legend names each marker kind and hides its shapes from assistive technology', () => {
  render(<PartnerTimeline {...editors} partner={partner('Northline Outdoors')} today={today} t={t as never} />)
  for (const name of ['Done', 'Open', 'Overdue', 'Milestone', 'Meeting']) {
    const item = screen.getByText(name, { selector: 'li' })
    expect(item.querySelector('[aria-hidden="true"]')).not.toBeNull()
  }
})

test('the legend is absent from the empty state', () => {
  render(<PartnerTimeline {...editors} partner={partner('Fieldwork Co.')} today={today} t={t as never} />)
  expect(screen.queryByText('Milestone', { selector: 'li' })).toBeNull()
})

test('milestones and meetings can be focused and show their text in a tooltip', () => {
  render(<PartnerTimeline {...editors} partner={partner('Northline Outdoors')} today={today} t={t as never} />)
  for (const element of [
    screen.getByRole('img', { name: `Fall event due ${shortDate(day('2026-10-24'), today)}` }),
    screen.getByLabelText(/^Fall planning meeting · planned for /),
    screen.getByLabelText(/^Kickoff call · /),
  ]) {
    expect(element.tabIndex).toBe(0)
    fireEvent.focus(element)
    expect(screen.getByRole('tooltip').textContent).toBe(element.getAttribute('aria-label'))
    fireEvent.blur(element)
    expect(screen.queryByRole('tooltip')).toBeNull()
  }
})

test('Add deliverable in the heading and a lane Edit button call their editors with the lane id', () => {
  const calls = { ...editors, onAddDeliverable: vi.fn(), onEditDeliverable: vi.fn(), onAddTask: vi.fn(), onEditTask: vi.fn() }
  const record = partner('Northline Outdoors')
  render(<PartnerTimeline {...calls} partner={record} today={today} t={t as never} />)
  fireEvent.click(screen.getByRole('button', { name: 'Add goal' }))
  expect(calls.onAddDeliverable).toHaveBeenCalledTimes(1)
  const fall = record.deliverables.find(item => item.title === 'Fall event')!
  fireEvent.click(screen.getByRole('button', { name: 'Edit Fall event' }))
  expect(calls.onEditDeliverable).toHaveBeenCalledWith(fall.id)
  expect(screen.getByRole('button', { name: 'Show tasks for Fall event' }).getAttribute('aria-expanded')).toBe('false')
})

test('an open lane offers Add task for its deliverable and Edit on each task row; a closed lane offers neither', () => {
  const calls = { ...editors, onAddDeliverable: vi.fn(), onEditDeliverable: vi.fn(), onAddTask: vi.fn(), onEditTask: vi.fn() }
  const record = partner('Northline Outdoors')
  render(<PartnerTimeline {...calls} partner={record} today={today} t={t as never} />)
  expect(screen.queryByRole('button', { name: /^Add task to / })).toBeNull()
  expect(screen.queryByRole('button', { name: /^Edit task: / })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Show tasks for Fall event' }))
  const fall = record.deliverables.find(item => item.title === 'Fall event')!
  fireEvent.click(screen.getByRole('button', { name: 'Add task to Fall event' }))
  expect(calls.onAddTask).toHaveBeenCalledWith(fall.id)
  const fallTask = record.commitments.find(item => item.deliverableId === fall.id)!
  fireEvent.click(screen.getByRole('button', { name: `Edit task: ${fallTask.title}` }))
  expect(calls.onEditTask).toHaveBeenCalledWith(fallTask.id)
})

test('every meeting marker is an Edit button, including a future one, and reports its meeting id', () => {
  const calls = { ...editors, onEditMeeting: vi.fn() }
  render(<PartnerTimeline {...calls} t={t as never} today={today}
    partner={custom({ meetings: [meeting('Held', '2026-09-10'), meeting('Later', '2026-09-12')] })} />)
  const held = screen.getByRole('button', { name: `Held · ${shortDate(day('2026-09-10'), today)} · Edit` })
  fireEvent.click(held)
  expect(calls.onEditMeeting).toHaveBeenLastCalledWith('Held')
  fireEvent.click(screen.getByRole('button', { name: `Later · planned for ${shortDate(day('2026-09-12'), today)} · Edit` }))
  expect(calls.onEditMeeting).toHaveBeenLastCalledWith('Later')
})

test('while busy every button that opens an editor is disabled', () => {
  const record = partner('Northline Outdoors')
  render(<PartnerTimeline {...editors} busy t={t as never} today={today} partner={record} />)
  fireEvent.click(screen.getByRole('button', { name: 'Show tasks for Fall event' }))
  const disabled = (name: string | RegExp) => screen.getAllByRole('button', { name }).every(button => button.hasAttribute('disabled'))
  for (const name of ['Add goal', 'Edit Fall event', 'Add task to Fall event', /^Edit task: /, / · Edit$/]) expect(disabled(name)).toBe(true)
})

const layoutOf = (overrides: Partial<ReturnType<typeof defaultDashboard>>) => ({ ...defaultDashboard(), ...overrides })
const zoomPill = (name: string) => screen.getByRole('button', { name })

test('the saved zoom sets the initial range, and a pill choice lasts only until the saved zoom changes', () => {
  const props = { ...editors, partner: partner('Northline Outdoors'), today, t: t as never }
  const { rerender } = render(<PartnerTimeline {...props} layout={layoutOf({ timelineZoom: 'month' })} />)
  expect(zoomPill('Month').getAttribute('aria-pressed')).toBe('true')
  expect(screen.queryByLabelText(/^Kickoff call · /)).toBeNull()
  fireEvent.click(zoomPill('Term'))
  expect(zoomPill('Term').getAttribute('aria-pressed')).toBe('true')
  rerender(<PartnerTimeline {...props} layout={layoutOf({ timelineZoom: 'month', laneOrder: 'due' })} />)
  expect(zoomPill('Term').getAttribute('aria-pressed')).toBe('true')
  rerender(<PartnerTimeline {...props} layout={layoutOf({ timelineZoom: 'quarter' })} />)
  expect(zoomPill('Quarter').getAttribute('aria-pressed')).toBe('true')
  expect(zoomPill('Term').getAttribute('aria-pressed')).toBe('false')
})

test('with the Meetings row off, its label and markers are gone but the renewal caption stays', () => {
  render(<PartnerTimeline {...editors} partner={partner('Northline Outdoors')} today={today} t={t as never} layout={layoutOf({ meetingsRow: false })} />)
  expect(screen.queryByText('Meetings')).toBeNull()
  expect(screen.queryByLabelText(/^Fall planning meeting · planned for /)).toBeNull()
  expect(screen.getByText(/^Renewal /)).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Show tasks for Fall event' })).toBeTruthy()
})

test('with the Meetings row off, meetings alone do not make a chart, but a lane still does', () => {
  const withMeeting = { ...custom({}), meetings: [meeting('Intro call', '2026-09-01')] }
  const off = layoutOf({ meetingsRow: false })
  const { unmount } = render(<PartnerTimeline {...editors} partner={withMeeting} today={today} t={t as never} layout={off} />)
  expect(screen.getByText(en.timelineEmpty)).toBeTruthy()
  unmount()
  render(<PartnerTimeline {...editors} partner={{ ...withMeeting, deliverables: [deliverable('Launch', { due: day('2026-10-01') })] }} today={today} t={t as never}
    layout={off} />)
  expect(screen.queryByText(en.timelineEmpty)).toBeNull()
})

/** One finished lane, one partly done lane, and one lane with no tasks. */
const mixed = () => custom({
  deliverables: [deliverable('Finished', { due: day('2026-09-01') }), deliverable('Partly', { due: day('2026-10-01'), color: 'rose' }), deliverable('Empty')],
  commitments: [task('t1', 'Finished', { completed: true, due: day('2026-08-30') }), task('t2', 'Partly', { due: day('2026-09-20') }),
    task('t3', 'Partly', { completed: true })],
})

test('collapsed completed deliverables sit under one Completed toggle that opens them in place', () => {
  render(<PartnerTimeline {...editors} partner={mixed()} today={today} t={t as never} layout={layoutOf({ completedDeliverables: 'collapsed' })} />)
  expect(screen.queryByRole('button', { name: 'Show tasks for Finished' })).toBeNull()
  expect(screen.getByRole('button', { name: 'Show tasks for Partly' })).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Show tasks for Empty' })).toBeTruthy()
  const toggle = screen.getByRole('button', { name: 'Completed · 1' })
  expect(toggle.getAttribute('aria-expanded')).toBe('false')
  expect(toggle.hasAttribute('aria-controls')).toBe(false)
  fireEvent.click(toggle)
  expect(toggle.getAttribute('aria-expanded')).toBe('true')
  const controlled = document.getElementById(toggle.getAttribute('aria-controls')!)!
  expect(within(controlled).getByRole('button', { name: 'Show tasks for Finished' })).toBeTruthy()
  expect(within(controlled).queryByRole('button', { name: 'Show tasks for Partly' })).toBeNull()
  const finished = screen.getByRole('button', { name: 'Show tasks for Finished' })
  expect(precedes(toggle, finished)).toBe(true)
  fireEvent.click(toggle)
  expect(screen.queryByRole('button', { name: 'Show tasks for Finished' })).toBeNull()
})

test('shown completed deliverables keep their lanes and have no Completed toggle', () => {
  render(<PartnerTimeline {...editors} partner={mixed()} today={today} t={t as never} />)
  expect(screen.getByRole('button', { name: 'Show tasks for Finished' })).toBeTruthy()
  expect(screen.queryByRole('button', { name: /^Completed · / })).toBeNull()
})

test('lanes follow the saved order', () => {
  const record = custom({
    deliverables: [deliverable('Alpha', { due: day('2026-12-01') }), deliverable('Beta', { due: day('2026-10-01') }), deliverable('Gamma', { due: day('2026-11-01') })],
    commitments: [task('g1', 'Gamma', { due: day('2026-09-01') }), task('g2', 'Gamma', { due: day('2026-09-02') }), task('a1', 'Alpha', { due: day('2026-09-03') })],
  })
  const order = (layout: ReturnType<typeof layoutOf>) => {
    const { unmount } = render(<PartnerTimeline {...editors} partner={record} today={today} t={t as never} layout={layout} />)
    const names = screen.getAllByRole('button', { name: /^Show tasks for / }).map(button => button.getAttribute('aria-label')!.slice('Show tasks for '.length))
    unmount()
    return names
  }
  expect(order(layoutOf({ laneOrder: 'agreement' }))).toEqual(['Alpha', 'Beta', 'Gamma'])
  expect(order(layoutOf({ laneOrder: 'due' }))).toEqual(['Beta', 'Gamma', 'Alpha'])
  expect(order(layoutOf({ laneOrder: 'behind' }))).toEqual(['Gamma', 'Alpha', 'Beta'])
})

test('shows the Today vertical line in Term, Quarter, and Month zoom when all dated items are in the past without a term', () => {
  const pastOnly: Partnership = {
    ...partner('Fieldwork Co.'),
    meetings: [meeting('Old call', '2026-08-01')],
    commitments: [task('Discuss campaign', null, { due: day('2026-08-20') })],
  }
  render(<PartnerTimeline {...editors} partner={pastOnly} today={today} t={t as never} />)
  for (const zoom of ['Term', 'Quarter', 'Month']) {
    fireEvent.click(zoomPill(zoom))
    const caption = screen.getByText('Today')
    const at = Number(caption.parentElement!.style.getPropertyValue('--at'))
    expect(at).toBeGreaterThan(0)
    expect(at).toBeLessThan(1)
  }
})

test('clicking an open expanded task title or row jumps without triggering Edit or toggling the lane; done tasks stay static', () => {
  const onSelectTask = vi.fn()
  const onEditTask = vi.fn()
  const record = custom({
    deliverables: [deliverable('Launch', { due: day('2026-11-01') })],
    commitments: [
      task('Open item', 'Launch', { due: day('2026-09-20') }),
      task('Done item', 'Launch', { due: day('2026-08-20'), completed: true }),
    ],
  })
  render(<PartnerTimeline {...editors} onEditTask={onEditTask} onSelectTask={onSelectTask} partner={record} today={today} t={t as never} />)
  const toggle = screen.getByRole('button', { name: 'Show tasks for Launch' })
  fireEvent.click(toggle)
  fireEvent.click(screen.getByRole('button', { name: 'Show in Coming up: Open item' }))
  expect(onSelectTask).toHaveBeenCalledTimes(1)
  expect(onSelectTask).toHaveBeenLastCalledWith('Open item')
  expect(onEditTask).not.toHaveBeenCalled()
  expect(toggle.getAttribute('aria-expanded')).toBe('true')
  fireEvent.click(screen.getByText(`Open · Our team · ${shortDate(day('2026-09-20'), today)}`))
  expect(onSelectTask).toHaveBeenCalledTimes(2)
  fireEvent.click(screen.getByRole('button', { name: 'Edit task: Open item' }))
  expect(onEditTask).toHaveBeenCalledWith('Open item')
  expect(onSelectTask).toHaveBeenCalledTimes(2)
  expect(screen.queryByRole('button', { name: 'Show in Coming up: Done item' })).toBeNull()
  fireEvent.click(screen.getByText('Done item'))
  expect(onSelectTask).toHaveBeenCalledTimes(2)
})
