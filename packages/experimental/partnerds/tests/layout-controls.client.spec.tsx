// @vitest-environment jsdom
/** The Customize view disclosure saves each partner layout option through one apply callback and exposes undo and restore. */
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { LayoutControls } from '../src/client/LayoutControls.tsx'
import { en } from '../src/client/locales.ts'
import { defaultDashboard } from '../src/schema.ts'
import type { DashboardVersion, DashboardView } from '../src/schema.ts'

afterEach(cleanup)
const dictionary: Readonly<Record<string, string>> = en
function t(key: string, params?: Record<string, unknown>): string {
  return (dictionary[key] ?? key).replace(/\{(\w+)\}/g, (match, name: string) => params && name in params ? String(params[name]) : match)
}

function renderControls(layout: DashboardView = defaultDashboard(), versions: DashboardVersion[] = [], busy = false) {
  const apply = vi.fn(async (_view: DashboardView, _label: string) => true)
  render(<LayoutControls layout={layout} versions={versions} busy={busy} apply={apply} t={t as never} />)
  return apply
}

test('the disclosure starts closed and names the view controls', () => {
  renderControls()
  expect(screen.getByText(en.customize).closest('details')!.open).toBe(false)
})

test.each([
  [en.optTimelineZoom, 'month', { timelineZoom: 'month' }],
  [en.optCompleted, 'collapsed', { completedDeliverables: 'collapsed' }],
  [en.optComingUpWindow, '30', { comingUpDays: 30 }],
  [en.optComingUpOwner, 'partner', { comingUpOwner: 'partner' }],
  [en.optRecentCount, '5', { recentMeetingsCount: 5 }],
  [en.optLaneOrder, 'behind', { laneOrder: 'behind' }],
])('the %s select saves its new value', (name, value, change) => {
  const apply = renderControls()
  fireEvent.change(screen.getByLabelText(name), { target: { value } })
  expect(apply).toHaveBeenCalledWith({ ...defaultDashboard(), ...change }, en.manualLayout)
})

test.each([
  [en.showMeetingsRow, 'meetingsRow'],
  [en.showRecentMeetings, 'recentMeetings'],
  [en.showSummary, 'summary'],
  [en.showComingUp, 'commitments'],
  [en.showHealth, 'health'],
] as const)('the %s checkbox saves the opposite value', (name, field) => {
  const apply = renderControls()
  const box = screen.getByRole('checkbox', { name }) as HTMLInputElement
  expect(box.checked).toBe(defaultDashboard()[field])
  fireEvent.click(box)
  expect(apply).toHaveBeenCalledWith({ ...defaultDashboard(), [field]: !defaultDashboard()[field] }, en.manualLayout)
})

test('the controls show the current layout values', () => {
  renderControls({ ...defaultDashboard(), comingUpDays: 7, laneOrder: 'due', meetingsRow: false })
  expect(screen.getByLabelText<HTMLSelectElement>(en.optComingUpWindow).value).toBe('7')
  expect(screen.getByLabelText<HTMLSelectElement>(en.optLaneOrder).value).toBe('due')
  expect(screen.getByRole<HTMLInputElement>('checkbox', { name: en.showMeetingsRow }).checked).toBe(false)
})

test('Restore default applies the default layout', () => {
  const apply = renderControls({ ...defaultDashboard(), laneOrder: 'due' })
  fireEvent.click(screen.getByRole('button', { name: en.restore }))
  expect(apply).toHaveBeenCalledWith(defaultDashboard(), en.restore)
})

test('Undo last change applies the newest saved version and is disabled without one', () => {
  const earlier: DashboardView = { ...defaultDashboard(), laneOrder: 'due' }
  const apply = renderControls(defaultDashboard(), [{ id: 'v1', name: 'x', createdAt: '2026-09-11T00:00:00.000Z', prompt: 'x', view: earlier }])
  fireEvent.click(screen.getByRole('button', { name: en.undoLayout }))
  expect(apply).toHaveBeenCalledWith(earlier, en.undoLayout)
  cleanup()
  renderControls()
  expect(screen.getByRole<HTMLButtonElement>('button', { name: en.undoLayout }).disabled).toBe(true)
})

test('every control is disabled while a save is in progress', () => {
  renderControls(defaultDashboard(), [], true)
  const disclosure = screen.getByText(en.customize).closest('details')!
  for (const control of within(disclosure).getAllByRole('combobox')) expect((control as HTMLSelectElement).disabled).toBe(true)
  for (const control of within(disclosure).getAllByRole('checkbox')) expect((control as HTMLInputElement).disabled).toBe(true)
  expect(screen.getByRole<HTMLButtonElement>('button', { name: en.restore }).disabled).toBe(true)
})

test('each group holds exactly its controls', () => {
  renderControls()
  const groups: [string, string[], string[]][] = [
    [en.groupTimeline, [en.optTimelineZoom, en.optCompleted, en.optLaneOrder], [en.showMeetingsRow]],
    [en.groupComingUp, [en.optComingUpWindow, en.optComingUpOwner], [en.showComingUp]],
    [en.groupRecentMeetings, [en.optRecentCount], [en.showRecentMeetings]],
    [en.groupSections, [], [en.showSummary, en.showHealth]],
  ]
  for (const [legend, selects, boxes] of groups) {
    const group = screen.getByRole('group', { name: legend })
    expect(within(group).queryAllByRole('combobox').length).toBe(selects.length)
    expect(within(group).queryAllByRole('checkbox').length).toBe(boxes.length)
    for (const name of selects) expect(within(group).getByLabelText(name)).toBeTruthy()
    for (const name of boxes) expect(within(group).getByRole('checkbox', { name })).toBeTruthy()
  }
})
