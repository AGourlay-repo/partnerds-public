// @vitest-environment jsdom
/** Welcome screen rendering, dismissal into the main app, revisiting, and first-launch visibility gate. */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useSyncExternalStore } from 'react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { Main } from '../src/client/Main.tsx'
import { PartnerdsWelcome, WELCOME_KEY_PROVIDERS, welcomeApiKeyFailure } from '../src/client/PartnerdsWelcome.tsx'
import { Sidebar } from '../src/client/Sidebar.tsx'
import { en } from '../src/client/locales.ts'
import type { PartnerdsKey } from '../src/client/locales.ts'
import type { MainProps, SidebarProps } from '../src/client/props.ts'
import { createViewStore } from '../src/client/view.ts'
import {
  WELCOME_DISPLAY_MODE,
  WELCOME_SEEN_STORAGE_KEY,
  hasSeenWelcome,
  markWelcomeSeen,
  shouldShowWelcomeOnLaunch,
} from '../src/client/welcome-visibility.ts'
import type { WelcomeSeenStorage } from '../src/client/welcome-visibility.ts'
import { calendarDate, createPartnership } from '../src/domain.ts'
import type { PartnershipId } from '../src/domain.ts'
import { examplePortfolio } from '../src/examples.ts'
import { emptyPortfolio } from '../src/schema.ts'
import type { PortfolioDocument } from '../src/schema.ts'

beforeEach(() => { window.localStorage.clear() })
afterEach(cleanup)

function translate(key: PartnerdsKey, params?: Record<string, string | number>): string {
  const template: string = en[key]
  return params === undefined
    ? template
    : template.replace(/\{(\w+)\}/g, (match, name: string) => name in params ? String(params[name]) : match)
}

function memoryStorage(): WelcomeSeenStorage & { data: Map<string, string> } {
  const data = new Map<string, string>()
  return {
    data,
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => { data.set(key, value) },
  }
}

test('visibility gate opens on every launch in always mode and respects persisted-seen in first-launch-only mode', () => {
  const storage = memoryStorage()
  expect(WELCOME_DISPLAY_MODE).toBe('always')
  expect(hasSeenWelcome(storage)).toBe(false)
  expect(shouldShowWelcomeOnLaunch('always', storage)).toBe(true)
  expect(shouldShowWelcomeOnLaunch('first-launch-only', storage)).toBe(true)

  markWelcomeSeen(storage)
  expect(storage.data.get(WELCOME_SEEN_STORAGE_KEY)).toBe('1')
  expect(hasSeenWelcome(storage)).toBe(true)
  expect(shouldShowWelcomeOnLaunch('always', storage)).toBe(true)
  expect(shouldShowWelcomeOnLaunch('first-launch-only', storage)).toBe(false)

  expect(hasSeenWelcome(null)).toBe(false)
  expect(() => { markWelcomeSeen(null) }).not.toThrow()
})

test('welcome screen renders Playground intro and connect steps with offline-safe controls', () => {
  const onDismiss = vi.fn()
  const onOpenModels = vi.fn()
  render(
    <PartnerdsWelcome
      open
      t={translate}
      onDismiss={onDismiss}
      onOpenModels={onOpenModels}
    />,
  )

  expect(screen.getByRole('dialog', { name: en.welcomeOnboardingTitle })).toBeTruthy()
  expect(en.welcomeHeadline).toBe('Manage every partnership, from first meeting to final deliverable.')
  expect(screen.getByText(en.welcomeHeadline)).toBeTruthy()
  expect(screen.getByText(en.welcomeFeatureOrganizeTitle)).toBeTruthy()
  expect(screen.getByText(en.welcomeFeatureAgreementTitle)).toBeTruthy()
  expect(screen.getByText(en.welcomeFeatureMeetingTitle)).toBeTruthy()
  expect(screen.getByText(en.welcomeFeatureTrackingTitle)).toBeTruthy()
  expect(screen.getByText(en.welcomeFeatureSecurityTitle)).toBeTruthy()
  expect(screen.getByText(en.welcomeFeatureSecurityBody)).toBeTruthy()
  expect(screen.getByText(en.welcomeOnboardingPrivacy)).toBeTruthy()
  expect(screen.getByText(en.welcomePreviewNotice)).toBeTruthy()

  fireEvent.click(screen.getByRole('button', { name: en.welcomeGetStarted }))

  expect(screen.getByRole('dialog', { name: en.welcomeConnectTitle })).toBeTruthy()
  expect(screen.getByText(en.welcomeApiTitle)).toBeTruthy()
  const providerSelect = screen.getByLabelText(en.welcomeProviderLabel) as HTMLSelectElement
  expect(providerSelect.options.length).toBe(WELCOME_KEY_PROVIDERS.length + 1)
  expect(screen.getByText('Augure AI, built in')).toBeTruthy()
  expect(screen.getByText(en.welcomeComingSoon)).toBeTruthy()

  const saveButton = screen.getByRole('button', { name: en.welcomeSave }) as HTMLButtonElement
  expect(saveButton.disabled).toBe(true)

  // Local API key validation catches pasted environment lines without any network call.
  expect(welcomeApiKeyFailure('OPENAI_API_KEY=sk-test')).toBe('welcomeKeyIllegalCharacters')
  fireEvent.change(providerSelect, { target: { value: 'openai' } })
  fireEvent.change(screen.getByLabelText(en.welcomeKeyInput), { target: { value: 'OPENAI_API_KEY=sk-test' } })
  expect(screen.getByRole('alert').textContent).toBe(en.welcomeKeyIllegalCharacters)
  expect(saveButton.disabled).toBe(true)

  // Valid key format enables submit; without a live provider adapter it reports the offline notice cleanly.
  fireEvent.change(screen.getByLabelText(en.welcomeKeyInput), { target: { value: 'sk-offline-test-key' } })
  expect(saveButton.disabled).toBe(false)
  fireEvent.click(saveButton)
  expect(screen.getByRole('alert').textContent).toBe(en.welcomeConnectUnavailable)
  expect(onDismiss).not.toHaveBeenCalled()

  // Local models and More providers route to Models settings.
  fireEvent.click(screen.getByRole('button', { name: en.welcomeOtherProviders }))
  fireEvent.click(screen.getByRole('button', { name: new RegExp(en.welcomeLocalTitle) }))
  expect(onOpenModels).toHaveBeenCalledTimes(2)

  // Back returns to intro, and Get started -> Explore without AI dismisses cleanly.
  fireEvent.click(screen.getByRole('button', { name: en.welcomeBack }))
  expect(screen.getByText(en.welcomeHeadline)).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: en.welcomeGetStarted }))
  fireEvent.click(screen.getByRole('button', { name: en.welcomeLater }))
  expect(onDismiss).toHaveBeenCalledTimes(1)
})

test('workspace opens on welcome, dismisses into intact portfolio data without saving, and revisits from sidebar', async () => {
  const viewStore = createViewStore().create()
  const realPartner = createPartnership('real:maple' as PartnershipId, 'Maple Trail Roasters', calendarDate('2026-10-01'))
  const realDoc: PortfolioDocument = { ...emptyPortfolio(), partners: [realPartner] }
  const portfolio = {
    document: realDoc,
    examples: examplePortfolio(),
    loading: false,
    busy: false,
    error: null,
    updatedElsewhere: false,
  }
  const save = vi.fn(async (_document: PortfolioDocument) => true)
  const openPanel = vi.fn()

  function Harness() {
    const view = useSyncExternalStore(
      listener => viewStore.subscribe(listener),
      () => viewStore.getSnapshot(),
    )
    const useStore = <S,>(selector: (state: typeof view) => S): S => selector(view)
    const usePortfolio = <S,>(selector: (state: typeof portfolio) => S): S => selector(portfolio)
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
          storageInfo: async () => JSON.stringify({ displayPath: '', absolutePath: '', canOpen: false, fileManager: null }),
          openDataFolder: vi.fn(),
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
          models: async () => JSON.stringify({ default: { provider: 'fixture', model: 'fixture' }, groups: [] }),
        } as unknown as MainProps)} />
      </>
    )
  }

  render(<Harness />)

  // Opens immediately on the Welcome screen.
  expect(screen.getByRole('dialog', { name: en.welcomeOnboardingTitle })).toBeTruthy()
  expect(screen.getByText(en.welcomeHeadline)).toBeTruthy()

  // Dismiss via Get started -> Explore without AI.
  fireEvent.click(screen.getByRole('button', { name: en.welcomeGetStarted }))
  fireEvent.click(screen.getByRole('button', { name: en.welcomeLater }))

  await waitFor(() => {
    expect(screen.queryByRole('dialog', { name: en.welcomeOnboardingTitle })).toBeNull()
    expect(screen.queryByRole('dialog', { name: en.welcomeConnectTitle })).toBeNull()
  })
  expect(hasSeenWelcome()).toBe(true)
  expect(save).not.toHaveBeenCalled()

  // Main workspace and real partnership data remain intact and navigable.
  fireEvent.click(screen.getByRole('button', { name: en.partnerships }))
  expect(await screen.findByText('Maple Trail Roasters')).toBeTruthy()

  // Revisit welcome cleanly from the Sidebar Welcome button, starting back on Step 1.
  fireEvent.click(screen.getByRole('button', { name: en.welcome }))
  expect(await screen.findByRole('dialog', { name: en.welcomeOnboardingTitle })).toBeTruthy()
  expect(screen.getByText(en.welcomeHeadline)).toBeTruthy()
  expect(save).not.toHaveBeenCalled()
})
