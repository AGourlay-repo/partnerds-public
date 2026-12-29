// @vitest-environment jsdom
/** The partner Overview wires its summaries to the existing completion and add-commitment writes; Meeting prep keeps its panel. */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { PartnerPage } from '../src/client/PartnerPage.tsx'
import { assignAll } from './assign-all.client.ts'
import { en } from '../src/client/locales.ts'
import { calendarDate } from '../src/domain.ts'
import type { Partnership } from '../src/domain.ts'
import { examplePortfolio } from '../src/examples.ts'
import { nextMeeting } from '../src/timeline.ts'
import { defaultDashboard } from '../src/schema.ts'
import type { DashboardView } from '../src/schema.ts'

afterEach(cleanup)
const dictionary: Readonly<Record<string, string>> = en
function t(key: string, params?: Record<string, unknown>): string {
  return (dictionary[key] ?? key).replace(/\{(\w+)\}/g, (match, name: string) => params && name in params ? String(params[name]) : match)
}
const today = calendarDate('2026-09-11')
const northline = (): Partnership => examplePortfolio().find(item => item.name === 'Northline Outdoors')!
const HANGTAG = 'example:northline-hangtag'

function renderPage(dashboard: DashboardView = defaultDashboard()) {
  const update = vi.fn(async (_record: Partnership) => true)
  render(<PartnerPage partner={northline()} today={today} update={update} t={t as never} busy={false} dashboard={dashboard}
    versions={[]} customize={vi.fn(async () => true)}
    files={vi.fn() as never} attach={vi.fn() as never} processAgreement={vi.fn() as never} summarizeMeeting={vi.fn() as never} meetingSuggestions={vi.fn(async () => '[]') as never} resolveSuggestion={vi.fn() as never} actionItemContext={vi.fn() as never} openMeetingTranscript={vi.fn() as never} resolveDeliverableSuggestion={vi.fn() as never} meetingInsights={vi.fn() as never} summarizeMeetingNow={vi.fn() as never}
    findLogos={vi.fn() as never} saveLogo={vi.fn() as never} logoImage={vi.fn(async () => 'null')} />)
  return update
}
/** The record passed to the first `update` call. */
const savedRecord = (update: ReturnType<typeof renderPage>): Partnership => update.mock.calls[0]![0]
const precedes = (first: Element, second: Element): boolean =>
  (first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0

test('completing a task in Coming up saves the partner with only that task completed', () => {
  const update = renderPage()
  const coming = screen.getByRole('region', { name: 'Coming up' })
  fireEvent.click(within(coming).getByRole('button', { name: 'Mark complete: Approve hang-tag artwork proof' }))
  expect(update).toHaveBeenCalledTimes(1)
  const original = northline()
  expect(savedRecord(update)).toEqual({
    ...original, commitments: original.commitments.map(item => item.id === HANGTAG ? { ...item, completed: true } : item),
  })
  expect(original.commitments.find(item => item.id === HANGTAG)!.completed).toBe(false)
})

test('the Overview add button opens the task dialog and saving adds one unlinked commitment', async () => {
  const update = renderPage()
  expect(screen.queryByRole('dialog')).toBeNull()
  fireEvent.click(within(screen.getByRole('region', { name: 'Coming up' })).getByRole('button', { name: 'Add commitment' }))
  const dialog = screen.getByRole('dialog', { name: 'Add a task' })
  fireEvent.change(within(dialog).getByLabelText('Task'), { target: { value: 'Send the recap' } })
  fireEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }))
  await waitFor(() => { expect(update).toHaveBeenCalledTimes(1) })
  const original = northline()
  const saved = savedRecord(update)
  expect(saved.commitments.slice(0, original.commitments.length)).toEqual(original.commitments)
  expect(saved.commitments.slice(original.commitments.length)).toEqual([{
    id: expect.any(String) as string, title: 'Send the recap', due: null, owner: 'us', completed: false, evidence: null,
    deliverableId: null, meetingId: null,
  }])
  await waitFor(() => { expect(screen.queryByRole('dialog')).toBeNull() })
})

test('Cancel in the task dialog discards it without saving', () => {
  const update = renderPage()
  fireEvent.click(within(screen.getByRole('region', { name: 'Coming up' })).getByRole('button', { name: 'Add commitment' }))
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(update).not.toHaveBeenCalled()
})

test('with commitments hidden from the dashboard, the Overview has no Coming up or add button', () => {
  renderPage({ ...defaultDashboard(), commitments: false })
  expect(screen.queryByRole('region', { name: 'Coming up' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Add commitment' })).toBeNull()
  expect(screen.getByRole('region', { name: 'Timeline' })).toBeTruthy()
  expect(screen.getByRole('region', { name: 'Recent meetings' })).toBeTruthy()
})

test('the Meeting prep tab keeps the Next commitments panel; its add button opens the task dialog and completion still saves', () => {
  const update = renderPage()
  fireEvent.click(screen.getByRole('button', { name: 'Meeting prep' }))
  expect(screen.queryByRole('region', { name: 'Coming up' })).toBeNull()
  expect(screen.getByRole('heading', { name: 'Next commitments' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Add commitment' }))
  expect(screen.getByRole('dialog', { name: 'Add a task' })).toBeTruthy()
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }))
  fireEvent.click(screen.getByRole('button', { name: 'Mark complete: Confirm the fall planning meeting' }))
  expect(update).toHaveBeenCalledTimes(1)
  const saved = savedRecord(update)
  expect(saved.commitments.filter(item => item.completed).length).toBe(northline().commitments.filter(item => item.completed).length + 1)
  expect(saved.commitments.find(item => item.id === 'example:northline-check-in')!.completed).toBe(true)
})

test('Edit on a Coming up row opens the task dialog filled with that task and saves the change', async () => {
  const update = renderPage()
  fireEvent.click(within(screen.getByRole('region', { name: 'Coming up' })).getByRole('button', { name: 'Edit task: Approve hang-tag artwork proof' }))
  const dialog = screen.getByRole('dialog', { name: 'Edit task' })
  const title = within(dialog).getByLabelText('Task') as HTMLInputElement
  expect(title.value).toBe('Approve hang-tag artwork proof')
  fireEvent.change(title, { target: { value: 'Approve final artwork' } })
  fireEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }))
  await waitFor(() => { expect(update).toHaveBeenCalledTimes(1) })
  expect(savedRecord(update).commitments.find(item => item.id === HANGTAG)!.title).toBe('Approve final artwork')
})

test('Add task in an open timeline lane preselects that deliverable', async () => {
  const update = renderPage()
  const fall = northline().deliverables.find(item => item.title === 'Fall event')!
  fireEvent.click(screen.getByRole('button', { name: 'Show tasks for Fall event' }))
  fireEvent.click(screen.getByRole('button', { name: 'Add task to Fall event' }))
  const dialog = screen.getByRole('dialog', { name: 'Add a task' })
  expect(within(dialog).getByLabelText<HTMLSelectElement>('Goal').value).toBe(fall.id)
  fireEvent.change(within(dialog).getByLabelText('Task'), { target: { value: 'Book the venue' } })
  fireEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }))
  await waitFor(() => { expect(update).toHaveBeenCalledTimes(1) })
  expect(savedRecord(update).commitments.at(-1)!.deliverableId).toBe(fall.id)
})

test('Edit on a lane task row opens that task', () => {
  renderPage()
  fireEvent.click(screen.getByRole('button', { name: 'Show tasks for Fall event' }))
  const fallTask = northline().commitments.find(item => item.deliverableId === northline().deliverables.find(d => d.title === 'Fall event')!.id)!
  fireEvent.click(screen.getByRole('button', { name: `Edit task: ${fallTask.title}` }))
  expect(within(screen.getByRole('dialog')).getByLabelText<HTMLInputElement>('Task').value).toBe(fallTask.title)
})

test('Add deliverable and a lane Edit button open the deliverable dialog; a new deliverable gets the next unused colour', async () => {
  const update = renderPage()
  fireEvent.click(screen.getByRole('button', { name: 'Add goal' }))
  const dialog = screen.getByRole('dialog', { name: 'Add a goal' })
  fireEvent.change(within(dialog).getByLabelText('Goal name'), { target: { value: 'Holiday pop-up' } })
  fireEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }))
  await waitFor(() => { expect(update).toHaveBeenCalledTimes(1) })
  const saved = savedRecord(update)
  expect(saved.deliverables.at(-1)).toMatchObject({ title: 'Holiday pop-up', source: 'manual', evidence: null })
  await waitFor(() => { expect(screen.queryByRole('dialog')).toBeNull() })
  fireEvent.click(screen.getByRole('button', { name: 'Edit Fall event' }))
  expect(within(screen.getByRole('dialog', { name: 'Edit goal' })).getByLabelText<HTMLInputElement>('Goal name').value).toBe('Fall event')
})

test('an edited item that disappears from the record closes its dialog', () => {
  const update = vi.fn(async (_record: Partnership) => true)
  const props = {
    today, update, t: t as never, busy: false, dashboard: defaultDashboard(),
    versions: [], customize: vi.fn(async () => true),
    files: vi.fn() as never, attach: vi.fn() as never, processAgreement: vi.fn() as never, summarizeMeeting: vi.fn() as never, meetingSuggestions: vi.fn(async () => '[]') as never, resolveSuggestion: vi.fn() as never, actionItemContext: vi.fn() as never, openMeetingTranscript: vi.fn() as never, resolveDeliverableSuggestion: vi.fn() as never, meetingInsights: vi.fn() as never, summarizeMeetingNow: vi.fn() as never,
    findLogos: vi.fn() as never, saveLogo: vi.fn() as never, logoImage: vi.fn(async () => 'null'),
  }
  const record = northline()
  const { rerender } = render(<PartnerPage partner={record} {...props} />)
  fireEvent.click(within(screen.getByRole('region', { name: 'Coming up' })).getByRole('button', { name: 'Edit task: Approve hang-tag artwork proof' }))
  expect(screen.getByRole('dialog')).toBeTruthy()
  rerender(<PartnerPage partner={{ ...record, commitments: record.commitments.filter(item => item.id !== HANGTAG) }} {...props} />)
  expect(screen.queryByRole('dialog')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Edit Fall event' }))
  expect(screen.getByRole('dialog', { name: 'Edit goal' })).toBeTruthy()
  rerender(<PartnerPage partner={{ ...record, deliverables: record.deliverables.filter(item => item.title !== 'Fall event') }} {...props} />)
  expect(screen.queryByRole('dialog')).toBeNull()
})

test('Log meeting opens the meeting dialog, and Edit on a recent meeting opens it filled; a vanished meeting closes it', () => {
  const update = vi.fn(async (_record: Partnership) => true)
  const props = {
    today, update, t: t as never, busy: false, dashboard: defaultDashboard(),
    versions: [], customize: vi.fn(async () => true),
    files: vi.fn() as never, attach: vi.fn() as never, processAgreement: vi.fn() as never, summarizeMeeting: vi.fn() as never, meetingSuggestions: vi.fn(async () => '[]') as never, resolveSuggestion: vi.fn() as never, actionItemContext: vi.fn() as never, openMeetingTranscript: vi.fn() as never, resolveDeliverableSuggestion: vi.fn() as never, meetingInsights: vi.fn() as never, summarizeMeetingNow: vi.fn() as never,
    findLogos: vi.fn() as never, saveLogo: vi.fn() as never, logoImage: vi.fn(async () => 'null'),
  }
  const record = northline()
  const { rerender } = render(<PartnerPage partner={record} {...props} />)
  fireEvent.click(screen.getByRole('button', { name: 'Log meeting' }))
  expect(screen.getByRole('dialog', { name: 'Log a meeting' })).toBeTruthy()
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }))
  expect(screen.queryByRole('dialog')).toBeNull()
  fireEvent.click(screen.getByText('Social campaign kickoff'))
  fireEvent.click(screen.getByRole('button', { name: 'Edit meeting: Social campaign kickoff' }))
  const dialog = screen.getByRole('dialog', { name: 'Edit meeting' })
  expect(within(dialog).getByLabelText<HTMLInputElement>('Meeting title').value).toBe('Social campaign kickoff')
  rerender(<PartnerPage partner={{ ...record, meetings: record.meetings.filter(item => item.title !== 'Social campaign kickoff') }} {...props} />)
  expect(screen.queryByRole('dialog')).toBeNull()
})

test('the Overview shows stats, timeline, coming up, recent meetings, summary, and health in that order', () => {
  renderPage()
  const stats = screen.getByText('Agreement value')
  const order = [
    stats, screen.getByRole('region', { name: 'Timeline' }), screen.getByRole('region', { name: 'Coming up' }),
    screen.getByRole('region', { name: 'Recent meetings' }), screen.getByRole('heading', { name: 'Relationship summary' }),
    screen.getByRole('heading', { name: 'Relationship health' }),
  ]
  order.slice(1).forEach((element, index) => { expect(precedes(order[index]!, element)).toBe(true) })
})

test('a recent meeting is closed until its summary is opened', () => {
  renderPage()
  const summary = screen.getByText('Social campaign kickoff')
  const details = summary.closest('details')!
  expect(details.open).toBe(false)
  fireEvent.click(summary)
  expect(details.open).toBe(true)
})

test('the Northline example agreement opens the shared review and adds the assigned tasks', async () => {
  const update = renderPage()
  fireEvent.click(screen.getByRole('button', { name: en.agreement }))
  fireEvent.click(screen.getByRole('button', { name: en.exampleReview }))
  const review = screen.getByRole('region', { name: en.reviewTitle })
  await assignAll(review)
  fireEvent.click(within(review).getByRole('button', { name: en.addToDashboard }))
  await waitFor(() => { expect(update).toHaveBeenCalledTimes(1) })
  expect(savedRecord(update).commitments.map(item => item.id)).toContain('example:northline-outline-v1')
  expect(savedRecord(update).summary).toBe(northline().summary)
})

test('a real partner with an agreement waiting for review links from the Overview to the Agreement tab', async () => {
  const record: Partnership = { ...northline(), id: 'real:northline' as Partnership['id'], example: false }
  const ready = { status: 'ready', reviewed: false, error: null, pages: ['x'], processedAt: '2026-10-08T00:00:00.000Z', sessionId: null,
    extraction: { summary: '', value: null, term: { start: null, end: null }, deliverables: [], items: [] } }
  render(<PartnerPage partner={record} today={today} update={vi.fn(async () => true)} t={t as never} busy={false}
    dashboard={defaultDashboard()} versions={[]} customize={vi.fn(async () => true)}
    files={vi.fn(async () => JSON.stringify([{ id: 'doc-1', name: 'agreement.pdf', bytes: 1, createdAt: '2026-10-08', report: ready }])) as never}
    attach={vi.fn() as never} processAgreement={vi.fn() as never} summarizeMeeting={vi.fn() as never} meetingSuggestions={vi.fn(async () => '[]') as never} resolveSuggestion={vi.fn() as never} actionItemContext={vi.fn() as never} openMeetingTranscript={vi.fn() as never} resolveDeliverableSuggestion={vi.fn() as never} meetingInsights={vi.fn() as never} summarizeMeetingNow={vi.fn() as never}
    findLogos={vi.fn() as never} saveLogo={vi.fn() as never} logoImage={vi.fn(async () => 'null')} />)
  fireEvent.click(await screen.findByRole('button', { name: en.reviewNow }))
  expect(await screen.findByRole('button', { name: en.reviewForDashboard })).toBeTruthy()
})

test('an example partner other than Northline has no review and says its agreement is fictional', () => {
  const other = examplePortfolio().find(item => item.name !== 'Northline Outdoors')!
  render(<PartnerPage partner={other} today={today} update={vi.fn(async () => true)} t={t as never} busy={false}
    dashboard={defaultDashboard()} versions={[]} customize={vi.fn(async () => true)}
    files={vi.fn() as never} attach={vi.fn() as never} processAgreement={vi.fn() as never} summarizeMeeting={vi.fn() as never} meetingSuggestions={vi.fn(async () => '[]') as never} resolveSuggestion={vi.fn() as never} actionItemContext={vi.fn() as never} openMeetingTranscript={vi.fn() as never} resolveDeliverableSuggestion={vi.fn() as never} meetingInsights={vi.fn() as never} summarizeMeetingNow={vi.fn() as never}
    findLogos={vi.fn() as never} saveLogo={vi.fn() as never} logoImage={vi.fn(async () => 'null')} />)
  fireEvent.click(screen.getByRole('button', { name: en.agreement }))
  expect(screen.getByText(en.attachmentExample)).toBeTruthy()
  expect(screen.queryByRole('button', { name: en.exampleReview })).toBeNull()
})

test('the Northline example review closes when its button is pressed again', () => {
  renderPage()
  fireEvent.click(screen.getByRole('button', { name: en.agreement }))
  const toggle = screen.getByRole('button', { name: en.exampleReview })
  fireEvent.click(toggle)
  expect(toggle.getAttribute('aria-expanded')).toBe('true')
  expect(screen.getByRole('region', { name: en.reviewTitle })).toBeTruthy()
  fireEvent.click(toggle)
  expect(screen.queryByRole('region', { name: en.reviewTitle })).toBeNull()
})

test('a timeline meeting marker and the Next meeting figure each open that meeting in the editor', () => {
  const props = {
    today, update: vi.fn(async (_record: Partnership) => true), t: t as never, busy: false, dashboard: defaultDashboard(),
    versions: [], customize: vi.fn(async () => true),
    files: vi.fn() as never, attach: vi.fn() as never, processAgreement: vi.fn() as never, summarizeMeeting: vi.fn() as never, meetingSuggestions: vi.fn(async () => '[]') as never, resolveSuggestion: vi.fn() as never, actionItemContext: vi.fn() as never, openMeetingTranscript: vi.fn() as never, resolveDeliverableSuggestion: vi.fn() as never, meetingInsights: vi.fn() as never, summarizeMeetingNow: vi.fn() as never,
    findLogos: vi.fn() as never, saveLogo: vi.fn() as never, logoImage: vi.fn(async () => 'null'),
  }
  const record = northline()
  render(<PartnerPage partner={record} {...props} />)
  const next = nextMeeting(record, today)!
  fireEvent.click(screen.getByRole('button', { name: `Edit next meeting: ${next.title}` }))
  expect(within(screen.getByRole('dialog', { name: 'Edit meeting' })).getByLabelText<HTMLInputElement>('Meeting title').value).toBe(next.title)
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }))
  fireEvent.click(screen.getByRole('button', { name: /^Kickoff call · .* · Edit$/ }))
  expect(within(screen.getByRole('dialog', { name: 'Edit meeting' })).getByLabelText<HTMLInputElement>('Meeting title').value).toBe('Kickoff call')
})

test('with Recent meetings off, the Overview has no Recent meetings panel', () => {
  renderPage({ ...defaultDashboard(), recentMeetings: false })
  expect(screen.queryByRole('region', { name: 'Recent meetings' })).toBeNull()
  expect(screen.getByRole('region', { name: 'Coming up' })).toBeTruthy()
})

test('the saved layout options reach the timeline, Coming up, and Recent meetings', () => {
  renderPage({ ...defaultDashboard(), timelineZoom: 'month', meetingsRow: false, comingUpOwner: 'partner', recentMeetingsCount: 5 })
  expect(screen.getByRole('button', { name: 'Month' }).getAttribute('aria-pressed')).toBe('true')
  expect(screen.queryByText('Meetings')).toBeNull()
  const coming = within(screen.getByRole('region', { name: 'Coming up' }))
  expect(coming.queryByText('Confirm the fall planning meeting')).toBeNull()
  expect(coming.getByText('Approve hang-tag artwork proof')).toBeTruthy()
})

test('the Overview ends with the closed Customize view disclosure; other tabs omit it', () => {
  renderPage()
  const disclosure = screen.getByText(en.customize).closest('details')!
  expect(disclosure.open).toBe(false)
  expect(precedes(screen.getByRole('region', { name: 'Coming up' }), disclosure)).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: 'Meeting prep' }))
  expect(screen.queryByText(en.customize)).toBeNull()
})

test('an internal working group shows its purpose and teammates instead of stage, attention, and the agreement tab', () => {
  const team = examplePortfolio().find(item => item.workingGroup !== null)!
  render(<PartnerPage partner={team} today={today} update={vi.fn(async () => true)} t={t as never} busy={false}
    dashboard={defaultDashboard()}
    versions={[]} customize={vi.fn(async () => true)}
    files={vi.fn() as never} attach={vi.fn() as never} processAgreement={vi.fn() as never} summarizeMeeting={vi.fn() as never} meetingSuggestions={vi.fn(async () => '[]') as never} resolveSuggestion={vi.fn() as never} actionItemContext={vi.fn() as never} openMeetingTranscript={vi.fn() as never} resolveDeliverableSuggestion={vi.fn() as never} meetingInsights={vi.fn() as never} summarizeMeetingNow={vi.fn() as never}
    findLogos={vi.fn() as never} saveLogo={vi.fn() as never} logoImage={vi.fn(async () => 'null')} />)
  const panel = within(screen.getByRole('region', { name: 'Internal working group' }))
  expect(panel.getByText(team.summary)).toBeTruthy()
  expect(panel.getByText('Meets: Every second Tuesday')).toBeTruthy()
  expect(panel.getByText('Avery Lee')).toBeTruthy()
  expect(panel.getByRole('link', { name: 'sam@example.org' }).getAttribute('href')).toBe('mailto:sam@example.org')
  expect(screen.getByText('Working groups')).toBeTruthy()
  expect(screen.getByText('3 teammates')).toBeTruthy()
  expect(screen.queryByText('Agreement')).toBeNull()
  expect(screen.queryByText('Unknown')).toBeNull()
})

test('a partnership shows its contacts, or how to add them', () => {
  const props = { today, update: vi.fn(async () => true), t: t as never, busy: false, dashboard: defaultDashboard(), versions: [],
    customize: vi.fn(async () => true), files: vi.fn() as never, attach: vi.fn() as never, processAgreement: vi.fn() as never, summarizeMeeting: vi.fn() as never, meetingSuggestions: vi.fn(async () => '[]') as never, resolveSuggestion: vi.fn() as never, actionItemContext: vi.fn() as never, openMeetingTranscript: vi.fn() as never, resolveDeliverableSuggestion: vi.fn() as never, meetingInsights: vi.fn() as never, summarizeMeetingNow: vi.fn() as never,
    findLogos: vi.fn() as never, saveLogo: vi.fn() as never, logoImage: vi.fn(async () => 'null') }
  const partner = examplePortfolio().find(item => item.workingGroup === null)!
  const { unmount } = render(<PartnerPage {...props} partner={partner} />)
  expect(within(screen.getByRole('region', { name: 'Contacts' })).getByText(/Add the people you work with here/)).toBeTruthy()
  unmount()
  render(<PartnerPage {...props} partner={{ ...partner, contacts: [{ id: 'a', name: 'Sarah Kim', role: 'Brand manager', email: 'taylor@harbour.example' }] }} />)
  const panel = within(screen.getByRole('region', { name: 'Contacts' }))
  expect(panel.getByText('Sarah Kim')).toBeTruthy()
  expect(panel.getByText('Brand manager')).toBeTruthy()
  expect(panel.getByRole('link', { name: 'taylor@harbour.example' }).getAttribute('href')).toBe('mailto:taylor@harbour.example')
})

test('Contacts panel adds, edits, and deletes contacts directly, and closes the dialog if the edited contact disappears', async () => {
  const update = vi.fn(async (_record: Partnership) => true)
  const props = { today, update, t: t as never, busy: false, dashboard: defaultDashboard(), versions: [],
    customize: vi.fn(async () => true), files: vi.fn() as never, attach: vi.fn() as never, processAgreement: vi.fn() as never, summarizeMeeting: vi.fn() as never, meetingSuggestions: vi.fn(async () => '[]') as never, resolveSuggestion: vi.fn() as never, actionItemContext: vi.fn() as never, openMeetingTranscript: vi.fn() as never, resolveDeliverableSuggestion: vi.fn() as never, meetingInsights: vi.fn() as never, summarizeMeetingNow: vi.fn() as never,
    findLogos: vi.fn() as never, saveLogo: vi.fn() as never, logoImage: vi.fn(async () => 'null') }
  const record: Partnership = {
    ...northline(),
    contacts: [
      { id: 'c1', name: 'Jordan', role: null, email: null },
      { id: 'c2', name: 'Sarah Kim', role: 'Brand manager', email: 'taylor@harbour.example' },
    ],
  }
  const { rerender } = render(<PartnerPage {...props} partner={record} />)
  const panel = within(screen.getByRole('region', { name: 'Contacts' }))

  // Edit an existing contact directly from the Contacts panel.
  fireEvent.click(panel.getByRole('button', { name: 'Edit contact: Jordan' }))
  const editDialog = screen.getByRole('dialog', { name: 'Edit contact' })
  expect(within(editDialog).getByLabelText<HTMLInputElement>('Contact name').value).toBe('Jordan')
  fireEvent.change(within(editDialog).getByLabelText('Contact name'), { target: { value: 'Jordan Ellis' } })
  fireEvent.change(within(editDialog).getByLabelText('Role'), { target: { value: 'VP Partnerships' } })
  fireEvent.change(within(editDialog).getByLabelText('Email'), { target: { value: 'jordan@fieldwork.example' } })
  fireEvent.click(within(editDialog).getByRole('button', { name: 'Save changes' }))
  await waitFor(() => { expect(update).toHaveBeenCalledTimes(1) })
  expect(update.mock.calls[0]![0].contacts).toEqual([
    { id: 'c1', name: 'Jordan Ellis', role: 'VP Partnerships', email: 'jordan@fieldwork.example' },
    record.contacts[1],
  ])
  await waitFor(() => { expect(screen.queryByRole('dialog')).toBeNull() })

  // Add a contact directly from the Contacts panel.
  fireEvent.click(panel.getByRole('button', { name: 'Add contact' }))
  const addDialog = screen.getByRole('dialog', { name: 'Add a contact' })
  fireEvent.change(within(addDialog).getByLabelText('Contact name'), { target: { value: 'Maya Lin' } })
  fireEvent.click(within(addDialog).getByRole('button', { name: 'Save changes' }))
  await waitFor(() => { expect(update).toHaveBeenCalledTimes(2) })
  expect(update.mock.calls[1]![0].contacts.at(-1)).toEqual({
    id: expect.any(String) as string, name: 'Maya Lin', role: null, email: null,
  })
  await waitFor(() => { expect(screen.queryByRole('dialog')).toBeNull() })

  // A vanished contact closes its open edit dialog.
  fireEvent.click(panel.getByRole('button', { name: 'Edit contact: Sarah Kim' }))
  expect(screen.getByRole('dialog', { name: 'Edit contact' })).toBeTruthy()
  rerender(<PartnerPage {...props} partner={{ ...record, contacts: record.contacts.filter(item => item.id !== 'c2') }} />)
  expect(screen.queryByRole('dialog')).toBeNull()
})

test('clicking a Timeline task scrolls to it in Coming up, highlights it briefly, and expands Later and undated when needed', () => {
  vi.useFakeTimers()
  const scrollIntoView = vi.fn()
  const descriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView')
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, writable: true, value: scrollIntoView })
  try {
    renderPage()
    const coming = screen.getByRole('region', { name: 'Coming up' })
    const laterDetails = coming.querySelector<HTMLDetailsElement>('details')!
    expect(laterDetails.open).toBe(false)

    // Jump to a soon-due task in Coming up
    fireEvent.click(screen.getByRole('button', { name: 'Show tasks for Co-branded product' }))
    fireEvent.click(screen.getByRole('button', { name: 'Show in Coming up: Approve hang-tag artwork proof' }))
    const soonRow = within(coming).getByText('Approve hang-tag artwork proof').closest('li')!
    expect(soonRow.getAttribute('data-highlighted')).toBe('true')
    expect(scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth', block: 'center' })
    expect(laterDetails.open).toBe(false)

    // Jump to a task hidden inside collapsed Later and undated
    fireEvent.click(screen.getByRole('button', { name: 'Show tasks for Impact report' }))
    fireEvent.click(screen.getByRole('button', { name: 'Show in Coming up: Send Q3 impact report' }))
    expect(laterDetails.open).toBe(true)
    const laterRow = within(laterDetails).getByText('Send Q3 impact report').closest('li')!
    expect(laterRow.getAttribute('data-highlighted')).toBe('true')
    expect(soonRow.getAttribute('data-highlighted')).toBeNull()
    expect(scrollIntoView).toHaveBeenCalledTimes(2)

    // Highlight clears automatically after the brief duration
    act(() => { vi.advanceTimersByTime(2500) })
    expect(laterRow.getAttribute('data-highlighted')).toBeNull()
  } finally {
    if (descriptor) Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', descriptor)
    else delete (HTMLElement.prototype as Partial<HTMLElement>).scrollIntoView
    vi.useRealTimers()
  }
})

test('Edit partnership and Log meeting sit together in the header action row while stats hold only stat cards', () => {
  renderPage()
  const editButton = screen.getByRole('button', { name: en.edit })
  const logButton = screen.getByRole('button', { name: en.logMeeting })
  expect(editButton.parentElement).toBe(logButton.parentElement)
  const stats = screen.getByText(en.agreementValue).closest<HTMLElement>('[class*="stats"]')
  expect(stats).toBeTruthy()
  if (!stats) return
  expect(within(stats).queryByRole('button', { name: en.logMeeting })).toBeNull()
  expect(stats.children).toHaveLength(5)
  expect(stats.lastElementChild?.textContent).toContain(en.overdueTasks)
})
