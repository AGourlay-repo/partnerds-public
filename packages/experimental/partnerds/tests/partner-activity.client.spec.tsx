// @vitest-environment jsdom
/** Header stats, Coming up, and Recent meetings summarize a partner around today. */
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { shortDate } from '../src/client/format.ts'
import { ComingUp, PartnerStats, RecentMeetings } from '../src/client/PartnerActivity.tsx'
import { PartnerPage } from '../src/client/PartnerPage.tsx'
import { en } from '../src/client/locales.ts'
import { calendarDate } from '../src/domain.ts'
import type { Commitment, Meeting, Partnership } from '../src/domain.ts'
import { examplePortfolio } from '../src/examples.ts'
import { nextMeeting } from '../src/timeline.ts'
import { defaultDashboard } from '../src/schema.ts'

afterEach(cleanup)
const dictionary: Readonly<Record<string, string>> = en
function t(key: string, params?: Record<string, unknown>): string {
  return (dictionary[key] ?? key).replace(/\{(\w+)\}/g, (match, name: string) => params && name in params ? String(params[name]) : match)
}
const today = calendarDate('2026-09-11')
const partner = (name: string) => examplePortfolio().find(item => item.name === name)!
const day = calendarDate
/** Date text as the viewer's locale formats it, so expectations hold in any locale. */
const dated = (iso: string) => shortDate(day(iso), today)

function task(id: string, overrides: Partial<Commitment> = {}): Commitment {
  return { id, title: id, owner: 'us', due: null, completed: false, evidence: null, deliverableId: null, meetingId: null, ...overrides }
}
function meeting(id: string, date: string, overrides: Partial<Meeting> = {}): Meeting {
  return { id, date: day(date), title: id, notes: '', deliverableIds: [], source: 'manual', ...overrides }
}
/** Fieldwork Co. (no term, deliverables, meetings, or tasks) with the given records. */
function custom(overrides: Partial<Partnership>): Partnership { return { ...partner('Fieldwork Co.'), ...overrides } }
const term = (overrides: Partial<Partnership['term']>): Partnership['term'] => ({ ...partner('Fieldwork Co.').term, ...overrides })
interface ComingUpProps {
  layout?: Partial<ReturnType<typeof defaultDashboard>>
  busy?: boolean
  complete?: (id: string) => void
  onAdd?: () => void
  onEdit?: (id: string) => void
}
const comingUp = (record: Partnership, props: ComingUpProps = {}) =>
  <ComingUp layout={{ ...defaultDashboard(), ...props.layout }} partner={record} today={today} busy={props.busy ?? false} t={t}
    complete={props.complete ?? vi.fn()} onAdd={props.onAdd ?? vi.fn()} onEdit={props.onEdit ?? vi.fn()} />

test('stats show value, days to renewal, next meeting, and overdue count', () => {
  render(<PartnerStats partner={partner('Northline Outdoors')} today={today} busy={false} t={t as never} onLogMeeting={vi.fn()}
    onEditMeeting={vi.fn()} />)
  expect(screen.getByText('$25,000')).toBeTruthy()
  expect(screen.getByText('167')).toBeTruthy()
  expect(screen.getByText('Fall planning meeting')).toBeTruthy()
  expect(screen.getByText('Overdue tasks')).toBeTruthy()
})

test('stats are omitted for a partner with no term, meetings, or overdue tasks', () => {
  const { container } = render(<PartnerStats partner={partner('Fieldwork Co.')} today={today} busy={false} t={t as never} onLogMeeting={vi.fn()}
    onEditMeeting={vi.fn()} />)
  expect(container.textContent).toBe('Log meeting')
})

test('the Log meeting button reports its press and is disabled while a save is in flight', () => {
  const onLogMeeting = vi.fn()
  const { rerender } = render(<PartnerStats partner={partner('Fieldwork Co.')} today={today} busy={false} t={t as never} onLogMeeting={onLogMeeting}
    onEditMeeting={vi.fn()} />)
  fireEvent.click(screen.getByRole('button', { name: 'Log meeting' }))
  expect(onLogMeeting).toHaveBeenCalledTimes(1)
  rerender(<PartnerStats partner={partner('Fieldwork Co.')} today={today} busy t={t} onLogMeeting={onLogMeeting}
    onEditMeeting={vi.fn()} />)
  expect(screen.getByRole('button', { name: 'Log meeting' }).hasAttribute('disabled')).toBe(true)
})

test('an opened recent meeting offers an Edit button that names the meeting and is disabled while busy', () => {
  const onEdit = vi.fn()
  const record = custom({ meetings: [meeting('m1', '2026-09-01', { title: 'Kickoff' })] })
  const { rerender } = render(<RecentMeetings layout={defaultDashboard()} partner={record} today={today} busy={false} t={t as never}
    onEdit={onEdit} />)
  fireEvent.click(screen.getByRole('button', { name: 'Edit meeting: Kickoff' }))
  expect(onEdit).toHaveBeenCalledWith('m1')
  rerender(<RecentMeetings layout={defaultDashboard()} partner={record} today={today} busy t={t} onEdit={onEdit} />)
  expect(screen.getByRole('button', { name: 'Edit meeting: Kickoff' }).hasAttribute('disabled')).toBe(true)
})

test('stats label the renewal date and the next meeting date', () => {
  render(<PartnerStats partner={partner('Northline Outdoors')} today={today} busy={false} t={t as never} onLogMeeting={vi.fn()}
    onEditMeeting={vi.fn()} />)
  expect(screen.getByText(`days until renewal · ${dated('2027-02-25')}`)).toBeTruthy()
  expect(screen.getByText(dated('2026-09-24'))).toBeTruthy()
  expect(screen.getByText('Next meeting')).toBeTruthy()
})

test('dates in another year than today carry the year in stats, coming up, and recent meetings', () => {
  const record = custom({
    term: term({ end: day('2027-02-25') }), meetings: [meeting('Old call', '2025-12-30'), meeting('Next year', '2027-01-04')],
    commitments: [task('far', { due: day('2027-01-08') })],
  })
  const { unmount } = render(<PartnerStats partner={record} today={today} busy={false} t={t as never} onLogMeeting={vi.fn()}
    onEditMeeting={vi.fn()} />)
  expect(screen.getByText(/^days until renewal · .*2027/)).toBeTruthy()
  expect(screen.getByText(/2027/, { selector: '[class*="statValue"]' })).toBeTruthy()
  unmount()
  const coming = render(comingUp(record))
  expect(within(coming.container).getByText(/2027/, { selector: 'span' })).toBeTruthy()
  coming.unmount()
  render(<RecentMeetings layout={defaultDashboard()} partner={record} today={today} busy={false} t={t as never} onEdit={vi.fn()} />)
  expect(screen.getByText(/2025/, { selector: '[class*="activityMeta"]' })).toBeTruthy()
})

test('a renewal date that has passed shows no countdown and a renewal today counts zero days', () => {
  const ended = custom({ term: term({ end: day('2026-09-10') }) })
  const { container, rerender } = render(<PartnerStats partner={ended} today={today} busy={false} t={t as never} onLogMeeting={vi.fn()}
    onEditMeeting={vi.fn()} />)
  expect(container.textContent).toBe('Log meeting')
  rerender(<PartnerStats partner={custom({ term: term({ end: today }) })} today={today} busy={false} t={t} onLogMeeting={vi.fn()}
    onEditMeeting={vi.fn()} />)
  expect(screen.getByText('0')).toBeTruthy()
  expect(screen.getByText(`days until renewal · ${dated('2026-09-11')}`)).toBeTruthy()
})

test('only a meeting after today is the next meeting; one held today or earlier is not', () => {
  const past = custom({ meetings: [meeting('held', '2026-09-10')] })
  const { container, rerender } = render(<PartnerStats partner={past} today={today} busy={false} t={t as never} onLogMeeting={vi.fn()}
    onEditMeeting={vi.fn()} />)
  expect(container.textContent).toBe('Log meeting')
  rerender(<PartnerStats partner={custom({ meetings: [meeting('same-day', '2026-09-11')] })} today={today} busy={false} t={t} onLogMeeting={vi.fn()}
    onEditMeeting={vi.fn()} />)
  expect(container.textContent).toBe('Log meeting')
  rerender(<PartnerStats partner={custom({ meetings: [meeting('tomorrow', '2026-09-12')] })} today={today} busy={false} t={t} onLogMeeting={vi.fn()}
    onEditMeeting={vi.fn()} />)
  expect(screen.getByText('tomorrow')).toBeTruthy()
})

test('a meeting held today appears in Recent meetings', () => {
  render(<RecentMeetings layout={defaultDashboard()} partner={custom({ meetings: [meeting('same-day', '2026-09-11'), meeting('later', '2026-09-12')] })} today={today}
    busy={false} t={t as never} onEdit={vi.fn()} />)
  expect(screen.getByText('same-day')).toBeTruthy()
  expect(screen.queryByText('later')).toBeNull()
})

test('only incomplete tasks past their due date count as overdue, and the count is flagged', () => {
  const tasks = [
    task('late', { due: day('2026-09-01') }), task('done', { due: day('2026-09-01'), completed: true }),
    task('due-today', { due: today }), task('undated'),
  ]
  render(<PartnerStats partner={custom({ commitments: tasks })} today={today} busy={false} t={t as never} onLogMeeting={vi.fn()}
    onEditMeeting={vi.fn()} />)
  const count = screen.getByText('1')
  expect(count.className).toMatch(/danger/)
  expect(screen.getByText('Overdue tasks')).toBeTruthy()
})

test('coming up lists overdue and soon-due tasks with their deliverable and completes one', () => {
  const complete = vi.fn()
  render(comingUp(partner('Northline Outdoors'), { complete }))
  const region = screen.getByRole('region', { name: 'Coming up' })
  const soon = /^(Confirm the fall planning meeting|Approve hang-tag artwork proof|Send three post drafts for review)$/
  const titles = within(region).getAllByText(soon)
  expect(titles.map(node => node.textContent)).toEqual(['Confirm the fall planning meeting', 'Approve hang-tag artwork proof', 'Send three post drafts for review'])
  expect(within(region).getByText('Later and undated · 4')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Mark complete: Approve hang-tag artwork proof' }))
  expect(complete).toHaveBeenCalledWith('example:northline-hangtag')
})

test('coming up rows show deliverable chip, owner, and due date, and word the overdue one', () => {
  render(comingUp(partner('Northline Outdoors')))
  const [overdue, upcoming] = within(screen.getByRole('region', { name: 'Coming up' })).getAllByRole('listitem')
  expect(within(overdue!).getByText('Fall event').getAttribute('data-color')).toBe('peach')
  expect(within(overdue!).getByText('Our team')).toBeTruthy()
  const late = within(overdue!).getByText(`Overdue · ${dated('2026-09-09')}`)
  expect(late.className).toMatch(/danger/)
  expect(within(upcoming!).getByText('Their team')).toBeTruthy()
  const soon = within(upcoming!).getByText(dated('2026-09-18'))
  expect(soon.className).not.toMatch(/danger/)
  expect(within(upcoming!).queryByText(/Overdue/)).toBeNull()
})

test('a task with agreement evidence shows its source disclosure and a task without it does not', () => {
  const evidence = { documentId: 'doc', version: 1, page: 4, quote: 'Deliver the outline by September 10.' }
  const tasks = [task('cited', { due: day('2026-09-12'), evidence }), task('plain', { due: day('2026-09-13') })]
  render(comingUp(custom({ commitments: tasks })))
  const [cited, plain] = screen.getAllByRole('listitem')
  const details = within(cited!).getByText('Source · page 4').closest('details')!
  expect(details.open).toBe(false)
  fireEvent.click(within(cited!).getByText('Source · page 4'))
  expect(details.open).toBe(true)
  expect(within(details).getByText('Deliver the outline by September 10.').tagName).toBe('BLOCKQUOTE')
  expect(plain!.querySelector('details')).toBeNull()
})

test('later tasks sit in a disclosure that includes undated tasks and tasks without a deliverable', () => {
  const tasks = [
    task('soon', { due: day('2026-09-12') }), task('next-quarter', { due: day('2026-12-01'), deliverableId: 'ghost' }), task('undated'),
  ]
  const { container } = render(comingUp(custom({ commitments: tasks })))
  const later = container.querySelector('details')!
  expect(within(later).getByText('Later and undated · 2')).toBeTruthy()
  expect(within(later).getAllByRole('listitem')).toHaveLength(2)
  expect(within(later).getByText('next-quarter')).toBeTruthy()
  expect(within(later).getByText('undated')).toBeTruthy()
  expect(within(later).getByText('No date set')).toBeTruthy()
  expect(within(later).getAllByText('No goal')).toHaveLength(2)
  expect(container.querySelectorAll('details')).toHaveLength(1)
})

test('coming up has no later disclosure when every open task is due soon', () => {
  const { container } = render(comingUp(custom({ commitments: [task('soon', { due: day('2026-09-12') })] })))
  expect(container.querySelector('details')).toBeNull()
  expect(screen.queryByText('Nothing due in the next 14 days.')).toBeNull()
})

test('coming up shows the empty message when nothing is due', () => {
  render(comingUp(partner('Fieldwork Co.')))
  expect(screen.getByText('Nothing due in the next 14 days.')).toBeTruthy()
  expect(screen.queryAllByRole('listitem')).toHaveLength(0)
})

test('the coming up lists and the recent meetings list keep their list role', () => {
  const { container } = render(<>{comingUp(partner('Northline Outdoors'))}<RecentMeetings layout={defaultDashboard()} partner={partner('Northline Outdoors')} today={today} busy={false} t={t as never} onEdit={vi.fn()} /></>)
  const lists = Array.from(container.querySelectorAll<HTMLElement>('ul[class*="activityList"]'))
  expect(lists).toHaveLength(3)
  for (const list of lists) expect(list.getAttribute('role')).toBe('list')
})

test('the add button asks to add a commitment and the buttons are disabled while busy', () => {
  const onAdd = vi.fn()
  const { rerender } = render(comingUp(partner('Northline Outdoors'), { onAdd }))
  fireEvent.click(screen.getByRole('button', { name: 'Add commitment' }))
  expect(onAdd).toHaveBeenCalledTimes(1)
  rerender(comingUp(partner('Northline Outdoors'), { onAdd, busy: true }))
  expect(screen.getByRole('button', { name: 'Add commitment' }).hasAttribute('disabled')).toBe(true)
  expect(screen.getByRole('button', { name: 'Mark complete: Approve hang-tag artwork proof' }).hasAttribute('disabled')).toBe(true)
})

test('recent meetings open to show notes and the tasks created from them', () => {
  render(<RecentMeetings layout={defaultDashboard()} partner={partner('Northline Outdoors')} today={today} busy={false} t={t as never} onEdit={vi.fn()} />)
  fireEvent.click(screen.getByText('Social campaign kickoff'))
  expect(screen.getByText('Partner wants Reels first. We own the copy; they supply the photos.')).toBeTruthy()
  expect(screen.getByText('Send three post drafts for review')).toBeTruthy()
  expect(screen.queryByText('Fall planning meeting')).toBeNull()
})

test('recent meetings list the newest three first with their date and deliverable chips', () => {
  render(<RecentMeetings layout={defaultDashboard()} partner={partner('Northline Outdoors')} today={today} busy={false} t={t as never} onEdit={vi.fn()} />)
  const items = within(screen.getByRole('region', { name: 'Recent meetings' })).getAllByRole('listitem')
    .filter(item => item.querySelector('summary') !== null)
  expect(items.map(item => item.querySelector('summary')!.textContent)).toEqual([
    `${dated('2026-09-03')}Social campaign kickoffSocial campaign`, `${dated('2026-07-15')}Agreement signed`,
    `${dated('2026-06-20')}Kickoff callCo-branded product`,
  ])
  expect(within(items[0]!).getByText('Social campaign').getAttribute('data-color')).toBe('blue')
})

test('recent meetings show at most three, skip unknown deliverables, and say when notes or tasks are missing', () => {
  const meetings = [
    meeting('a', '2026-09-01'), meeting('b', '2026-09-02', { notes: 'Notes b', deliverableIds: ['ghost'] }),
    meeting('c', '2026-09-03'), meeting('d', '2026-09-04'),
  ]
  const { container } = render(<RecentMeetings layout={defaultDashboard()} partner={custom({ meetings })} today={today} busy={false}
    t={t as never} onEdit={vi.fn()} />)
  expect([...container.querySelectorAll('summary')].map(item => item.textContent)).toEqual([
    `${dated('2026-09-04')}d`, `${dated('2026-09-03')}c`, `${dated('2026-09-02')}b`,
  ])
  expect(screen.getAllByText('No notes recorded.')).toHaveLength(2)
  expect(screen.getByText('Notes b')).toBeTruthy()
  expect(screen.queryByText('Tasks from this meeting')).toBeNull()
})

test('recent meetings say so when none were held', () => {
  render(<RecentMeetings layout={defaultDashboard()} partner={custom({ meetings: [meeting('planned', '2026-09-30')] })} today={today} busy={false} t={t as never} onEdit={vi.fn()} />)
  expect(screen.getByText('No past meetings yet.')).toBeTruthy()
  expect(screen.queryAllByRole('listitem')).toHaveLength(0)
})

test('the overview composes stats, timeline, coming up, and recent meetings for an example partner', () => {
  render(<PartnerPage partner={partner('Northline Outdoors')} today={today} update={vi.fn(async () => true)} t={t as never} busy={false}
    dashboard={defaultDashboard()} versions={[]} customize={vi.fn(async () => true)}
    files={vi.fn() as never} attach={vi.fn() as never} processAgreement={vi.fn() as never} summarizeMeeting={vi.fn() as never} meetingSuggestions={vi.fn(async () => '[]') as never} resolveSuggestion={vi.fn() as never} actionItemContext={vi.fn() as never} openMeetingTranscript={vi.fn() as never} resolveDeliverableSuggestion={vi.fn() as never} meetingInsights={vi.fn() as never} summarizeMeetingNow={vi.fn() as never}
    findLogos={vi.fn() as never} saveLogo={vi.fn() as never} logoImage={vi.fn(async () => 'null')} />)
  for (const name of ['Timeline', 'Coming up', 'Recent meetings']) expect(screen.getByRole('region', { name })).toBeTruthy()
  expect(screen.queryByRole('heading', { name: 'Next commitments' })).toBeNull()
})

test('each Coming up row has an Edit button that reports its task id and is disabled while busy', () => {
  const onEdit = vi.fn()
  const record = custom({ commitments: [task('t1', { due: day('2026-09-12') })] })
  const { unmount } = render(comingUp(record, { onEdit, busy: true }))
  expect(screen.getByRole('button', { name: 'Edit task: t1' }).hasAttribute('disabled')).toBe(true)
  unmount()
  render(comingUp(record, { onEdit }))
  fireEvent.click(screen.getByRole('button', { name: 'Edit task: t1' }))
  expect(onEdit).toHaveBeenCalledWith('t1')
})

test('the Next meeting figure is a button that opens that meeting and is disabled while busy', () => {
  const onEditMeeting = vi.fn()
  const record = partner('Northline Outdoors')
  const next = nextMeeting(record, today)!
  const { rerender } = render(<PartnerStats partner={record} today={today} busy={false} t={t as never} onLogMeeting={vi.fn()}
    onEditMeeting={onEditMeeting} />)
  fireEvent.click(screen.getByRole('button', { name: `Edit next meeting: ${next.title}` }))
  expect(onEditMeeting).toHaveBeenCalledWith(next.id)
  rerender(<PartnerStats partner={record} today={today} busy t={t} onLogMeeting={vi.fn()}
    onEditMeeting={onEditMeeting} />)
  expect(screen.getByRole('button', { name: `Edit next meeting: ${next.title}` }).hasAttribute('disabled')).toBe(true)
})

test('Coming up lists tasks within the saved number of days and words the empty state with it', () => {
  const tasks = [task('week', { due: day('2026-09-15') }), task('fortnight', { due: day('2026-09-22') }), task('month', { due: day('2026-10-05') })]
  const { container, unmount } = render(comingUp(custom({ commitments: tasks }), { layout: { comingUpDays: 7 } }))
  const names = () => [...container.querySelectorAll('strong')].map(item => item.textContent)
  expect(names()).toEqual(['week', 'fortnight', 'month'])
  expect(container.querySelectorAll('details')).toHaveLength(1)
  expect(within(container.querySelector('details')!).getAllByRole('listitem')).toHaveLength(2)
  unmount()
  const wide = render(comingUp(custom({ commitments: tasks }), { layout: { comingUpDays: 30 } }))
  expect(wide.container.querySelector('details')).toBeNull()
  wide.unmount()
  render(comingUp(custom({ commitments: [task('far', { due: day('2026-12-01') })] }), { layout: { comingUpDays: 30 } }))
  expect(screen.getByText('Nothing due in the next 30 days.')).toBeTruthy()
})

test('Coming up lists only our tasks, only the partner tasks, or both', () => {
  const tasks = [task('ours', { due: day('2026-09-12'), owner: 'us' }), task('theirs', { due: day('2026-09-12'), owner: 'partner' })]
  const titles = (owner: 'all' | 'us' | 'partner') => {
    const { container, unmount } = render(comingUp(custom({ commitments: tasks }), { layout: { comingUpOwner: owner } }))
    const found = [...container.querySelectorAll('strong')].map(item => item.textContent)
    unmount()
    return found
  }
  expect(titles('all')).toEqual(['ours', 'theirs'])
  expect(titles('us')).toEqual(['ours'])
  expect(titles('partner')).toEqual(['theirs'])
})

test('Recent meetings lists the saved number of meetings', () => {
  const meetings = ['01', '02', '03', '04', '05', '06'].map(day2 => meeting(`m${day2}`, `2026-09-${day2}`))
  const { container } = render(<RecentMeetings layout={{ ...defaultDashboard(), recentMeetingsCount: 5 }} partner={custom({ meetings })}
    today={today} busy={false} t={t as never} onEdit={vi.fn()} />)
  expect(container.querySelectorAll('summary')).toHaveLength(5)
})
