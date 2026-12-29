// @vitest-environment jsdom
/** Start blank (My Portfolio) default switching and local CSV/Markdown import dialog flow. */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useSyncExternalStore } from 'react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { Main } from '../src/client/Main.tsx'
import { Sidebar } from '../src/client/Sidebar.tsx'
import { en } from '../src/client/locales.ts'
import type { PartnerdsKey } from '../src/client/locales.ts'
import type { MainProps, SidebarProps } from '../src/client/props.ts'
import { createViewStore, WORKSPACE_MODE_STORAGE_KEY } from '../src/client/view.ts'
import { examplePortfolio } from '../src/examples.ts'
import { SAMPLE_CSV_TEMPLATE, SAMPLE_MARKDOWN_TEMPLATE } from '../src/partner-import.ts'
import { emptyPortfolio, parsePortfolio } from '../src/schema.ts'
import type { PortfolioDocument } from '../src/schema.ts'

beforeEach(() => { window.localStorage.clear() })
afterEach(cleanup)

function translate(key: PartnerdsKey, params?: Record<string, string | number>): string {
  const template: string = en[key]
  return params === undefined
    ? template
    : template.replace(/\{(\w+)\}/g, (match, name: string) => name in params ? String(params[name]) : match)
}

function renderWorkspace(initialDoc: PortfolioDocument = emptyPortfolio()) {
  const viewStore = createViewStore().create()
  let currentDoc = initialDoc
  const listeners = new Set<() => void>()
  let portfolio = {
    document: currentDoc,
    examples: examplePortfolio(),
    exampleOnly: false,
    defaultMode: 'examples' as const,
    loading: false,
    busy: false,
    error: null,
    updatedElsewhere: false,
  }
  const save = vi.fn(async (next: PortfolioDocument) => {
    currentDoc = parsePortfolio(JSON.stringify({ ...next, revision: next.revision + 1 }))
    portfolio = { ...portfolio, document: currentDoc }
    listeners.forEach(listener => listener())
    return true
  })
  const openPanel = vi.fn()

  function Harness() {
    const view = useSyncExternalStore(
      listener => viewStore.subscribe(listener),
      () => viewStore.getSnapshot(),
    )
    const snap = useSyncExternalStore(
      (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } },
      () => portfolio,
    )
    const useStore = <S,>(selector: (state: typeof view) => S): S => selector(view)
    const usePortfolio = <S,>(selector: (state: typeof snap) => S): S => selector(snap)
    return (
      <>
        <Sidebar {...({
          t: translate,
          actions: viewStore.actions,
          useStore,
          usePortfolio,
          usePanelInfo: <S,>(selector: (state: { activePanelId: string }) => S) => selector({ activePanelId: 'partnerds' }),
          collapsed: false,
          open: openPanel,
          toggleSidebar: vi.fn(),
          renderSlot: () => null,
          storageInfo: async () => JSON.stringify({ displayPath: 'Partnerds Public/Portfolio', absolutePath: '/tmp/Portfolio', canOpen: false, fileManager: '' }),
          openDataFolder: vi.fn(),
          resetExamples: vi.fn(),
        } as unknown as SidebarProps)} />
        <Main {...({
          t: translate,
          actions: viewStore.actions,
          useStore,
          usePortfolio,
          save,
          examples: vi.fn(),
          reload: vi.fn(),
          createConversation: vi.fn(),
          history: async () => '[]',
          ask: vi.fn(),
          files: async () => '[]',
          meetingSuggestions: async () => '[]',
          resolveSuggestion: vi.fn(),
          actionItemContext: vi.fn(),
          openMeetingTranscript: vi.fn(),
          resolveDeliverableSuggestion: vi.fn(),
          meetingInsights: vi.fn(),
          summarizeMeetingNow: vi.fn(),
          logoImage: async () => 'null',
          models: async () => JSON.stringify({ default: { provider: 'fixture', model: 'fixture' }, groups: [] }),
        } as unknown as MainProps)} />
      </>
    )
  }

  render(<Harness />)
  return { save }
}

test('starts on Example Portfolio by default, switches to Start blank (My Portfolio), and imports CSV + Markdown locally without AI', async () => {
  const { save } = renderWorkspace()

  // Welcome screen offers Start blank (My Portfolio) directly on Step 1.
  const welcomeDialog = screen.getByRole('dialog', { name: en.welcomeOnboardingTitle })
  expect(welcomeDialog).toBeTruthy()
  fireEvent.click(within(welcomeDialog).getByRole('button', { name: en.welcomeStartBlank }))

  await waitFor(() => {
    expect(screen.queryByRole('dialog', { name: en.welcomeOnboardingTitle })).toBeNull()
  })
  expect(window.localStorage.getItem(WORKSPACE_MODE_STORAGE_KEY)).toBe('real')

  // Lands in the clean empty My Portfolio with Import partners right alongside Add partnership.
  expect(screen.getByText(en.empty)).toBeTruthy()
  expect(screen.getByText(en.localNotice)).toBeTruthy()

  // Open Import partners modal from the blank state and upload a CSV file.
  fireEvent.click(screen.getByRole('button', { name: en.importPartners }))
  const dialog = await screen.findByRole('dialog', { name: en.importTitle })
  expect(dialog).toBeTruthy()
  expect(screen.getByRole('button', { name: en.importDownloadCsv })).toBeTruthy()
  expect(screen.getByRole('button', { name: en.importDownloadMd })).toBeTruthy()

  const fileInput = dialog.querySelector('input[type="file"]') as HTMLInputElement
  const csvFile = new File([SAMPLE_CSV_TEMPLATE], 'partners.csv', { type: 'text/csv' })
  Object.defineProperty(csvFile, 'text', { value: async () => SAMPLE_CSV_TEMPLATE })
  fireEvent.change(fileInput, { target: { files: [csvFile] } })

  expect(await screen.findByText('Pinecone Outdoor Gear')).toBeTruthy()
  expect(screen.getByText('Brightside Roasters')).toBeTruthy()
  expect(screen.getByText('Redwood Trail Co.')).toBeTruthy()

  fireEvent.click(screen.getByRole('button', { name: 'Import 3 partner(s)' }))

  await waitFor(() => {
    expect(save).toHaveBeenCalledTimes(1)
  })
  expect(save.mock.calls[0]![0].partners.map(p => p.name)).toEqual([
    'Pinecone Outdoor Gear',
    'Brightside Roasters',
    'Redwood Trail Co.',
  ])

  // Open Partnerships directory and import a Markdown file (existing names flagged as duplicates, new partner selected).
  fireEvent.click(screen.getByRole('button', { name: en.partnerships }))
  expect(await screen.findByText('Pinecone Outdoor Gear')).toBeTruthy()

  fireEvent.click(screen.getByRole('button', { name: en.importPartners }))
  const mdDialog = await screen.findByRole('dialog', { name: en.importTitle })
  const mdInput = mdDialog.querySelector('input[type="file"]') as HTMLInputElement
  const mdContent = `${SAMPLE_MARKDOWN_TEMPLATE}\n## Alpine Studio\n- **Website:** alpine.example\n- **Annual Value:** $22,000\n- **Status:** Active\n- **Tier:** Creative\n- **Primary Contact:** Dana Park <dana@alpine.example>\n`
  const mdFile = new File([mdContent], 'partners.md', { type: 'text/markdown' })
  Object.defineProperty(mdFile, 'text', { value: async () => mdContent })
  fireEvent.change(mdInput, { target: { files: [mdFile] } })

  expect(await screen.findByText('Alpine Studio')).toBeTruthy()
  // Only the 1 non-duplicate partner is pre-selected by default.
  fireEvent.click(screen.getByRole('button', { name: 'Import 1 partner(s)' }))

  await waitFor(() => {
    expect(save).toHaveBeenCalledTimes(2)
  })
  expect(save.mock.calls[1]![0].partners.map(p => p.name)).toContain('Alpine Studio')
})
