// @vitest-environment jsdom
/** Partner navigation and portfolio ownership. */
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { Sidebar } from '../src/client/Sidebar.tsx'
import type { SidebarProps } from '../src/client/props.ts'
import { en } from '../src/client/locales.ts'
import { calendarDate, createPartnership } from '../src/domain.ts'
import type { PartnershipId } from '../src/domain.ts'
import { emptyPortfolio } from '../src/schema.ts'
import { examplePortfolio } from '../src/examples.ts'

afterEach(cleanup)

function translate(key: keyof typeof en, params?: Record<string, unknown>): string {
  const template = en[key]
  return params === undefined
    ? template
    : template.replace(/\{(\w+)\}/g, (match, name: string) => name in params ? String(params[name]) : match)
}

function renderSidebar(overrides: Partial<SidebarProps> = {}) {
  const real = createPartnership('real:acme' as PartnershipId, 'Acme Foundation', calendarDate('2026-09-01'))
  const view = {
    selected: null, conversationId: null, conversationRefresh: 0, mode: 'real' as const,
    page: 'portfolio' as const, adding: false, exampleDocument: emptyPortfolio(),
  }
  const actions = { chat: vi.fn(), directory: vi.fn(),
    select: vi.fn(), conversation: vi.fn(), refreshConversations: vi.fn(), mode: vi.fn(),
    plugins: vi.fn(), openWelcome: vi.fn(), add: vi.fn(), cancel: vi.fn(), customizeExamples: vi.fn(),
  }
  const portfolio = {
    document: { ...emptyPortfolio(), partners: [real] }, examples: examplePortfolio(),
    loading: false, busy: false, error: null, updatedElsewhere: false,
  }
  render(<Sidebar {...({
    t: translate, actions,
    useStore: <S,>(selector: (state: typeof view) => S) => selector(view),
    usePortfolio: <S,>(selector: (state: typeof portfolio) => S) => selector(portfolio),
    usePanelInfo: <S,>(selector: (state: { activePanelId: string }) => S) => selector({ activePanelId: 'partnerds' }),
    collapsed: false, open: vi.fn(), toggleSidebar: vi.fn(), renderSlot: () => null,
    storageInfo: async () => JSON.stringify({ displayPath: '', absolutePath: '', canOpen: false, fileManager: null }),
    openDataFolder: vi.fn(),
    ...overrides,
  } as unknown as SidebarProps)} />)
  return actions
}

it('uses the three primary destinations and opens the selected panel', () => {
  const actions = renderSidebar()
  const chat = screen.getByRole('button', { name: en.chatDestination })
  const portfolio = screen.getByRole('button', { name: en.portfolio })
  const directory = screen.getByRole('button', { name: en.partnerships })
  expect(portfolio.getAttribute('aria-current')).toBe('page')
  fireEvent.click(chat)
  fireEvent.click(directory)
  fireEvent.click(portfolio)
  expect(actions.chat).toHaveBeenCalledOnce()
  expect(actions.directory).toHaveBeenCalledOnce()
  expect(actions.mode).toHaveBeenCalledWith('real')
})

it('keeps examples available from the workspace menu', () => {
  const actions = renderSidebar()
  fireEvent.click(screen.getByLabelText(en.workspaceMenu))
  fireEvent.click(screen.getByRole('button', { name: en.examples }))
  expect(actions.mode).toHaveBeenCalledWith('examples')
})

it('reports folder errors and keeps the action available for retry', async () => {
  const openDataFolder = vi.fn().mockRejectedValueOnce(new Error('Fixture open failed')).mockResolvedValueOnce(undefined)
  renderSidebar({ storageInfo: async () => JSON.stringify({ displayPath: '/fixture', canOpen: true }), openDataFolder })
  const button = await screen.findByRole('button', { name: en.openHostFolder })
  fireEvent.click(button)
  expect((await screen.findByRole('alert')).textContent).toContain('Fixture open failed')
  fireEvent.click(button)
  expect(openDataFolder).toHaveBeenCalledTimes(2)
})

it('opens the mobile More sheet with Settings, Plugins, Welcome, workspace switch, and Data folder', async () => {
  const openSettings = vi.fn()
  const openDataFolder = vi.fn().mockResolvedValue(undefined)
  const actions = renderSidebar({
    storageInfo: async () => JSON.stringify({ displayPath: '/fixture', canOpen: true }),
    openDataFolder,
    renderSlot: name => name === 'sidebar.settings'
      ? <button type="button" aria-haspopup="dialog" onClick={openSettings}>{en.settings}</button>
      : null,
  })
  await screen.findByRole('button', { name: en.openHostFolder })

  const more = screen.getByRole('button', { name: en.moreMenu })
  expect(more.getAttribute('aria-expanded')).toBe('false')
  fireEvent.click(more)
  expect(more.getAttribute('aria-expanded')).toBe('true')

  const sheet = screen.getByRole('dialog', { name: en.moreMenu })
  expect(within(sheet).getByRole('button', { name: en.settings })).toBeTruthy()
  expect(within(sheet).getByRole('button', { name: en.plugins })).toBeTruthy()
  expect(within(sheet).getByRole('button', { name: en.welcome })).toBeTruthy()
  expect(within(sheet).getByRole('button', { name: en.examples })).toBeTruthy()
  expect(within(sheet).getByRole('button', { name: en.workspaceFolder })).toBeTruthy()

  fireEvent.click(within(sheet).getByRole('button', { name: en.settings }))
  expect(openSettings).toHaveBeenCalledOnce()
  expect(screen.queryByRole('dialog', { name: en.moreMenu })).toBeNull()

  fireEvent.click(more)
  fireEvent.click(within(screen.getByRole('dialog', { name: en.moreMenu })).getByRole('button', { name: en.plugins }))
  expect(actions.plugins).toHaveBeenCalledOnce()
  expect(screen.queryByRole('dialog', { name: en.moreMenu })).toBeNull()

  fireEvent.click(more)
  fireEvent.click(within(screen.getByRole('dialog', { name: en.moreMenu })).getByRole('button', { name: en.welcome }))
  expect(actions.openWelcome).toHaveBeenCalledOnce()
  expect(screen.queryByRole('dialog', { name: en.moreMenu })).toBeNull()

  fireEvent.click(more)
  expect(screen.getByRole('dialog', { name: en.moreMenu })).toBeTruthy()
  fireEvent.keyDown(document, { key: 'Escape' })
  expect(screen.queryByRole('dialog', { name: en.moreMenu })).toBeNull()
})
