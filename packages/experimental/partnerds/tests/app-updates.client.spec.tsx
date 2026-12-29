// @vitest-environment jsdom
/** Update banner, Settings -> General App updates card, auto-check opt-out, offline silence, and per-version dismissal. */
import { useSyncExternalStore } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AppUpdates } from '../src/client/AppUpdates.tsx'
import { Main } from '../src/client/Main.tsx'
import { en } from '../src/client/locales.ts'
import type { MainProps } from '../src/client/props.ts'
import {
  AUTO_UPDATE_STORAGE_KEY,
  DISMISSED_UPDATE_STORAGE_KEY,
  UpdateStore,
  type UpdatePreferenceStorage,
  type UpdateSnapshot,
} from '../src/client/update-store.ts'
import { examplePortfolio } from '../src/examples.ts'
import { emptyPortfolio } from '../src/schema.ts'

afterEach(cleanup)

const dictionary: Readonly<Record<string, string>> = en
function t(key: string, params?: Record<string, unknown>): string {
  return (dictionary[key] ?? key).replace(/\{(\w+)\}/g, (match, name: string) =>
    params && name in params ? String(params[name]) : match)
}

function memoryStorage(initial: Record<string, string> = {}): UpdatePreferenceStorage & { data: Record<string, string> } {
  const data = { ...initial }
  return {
    data,
    getItem: key => (key in data ? data[key] ?? null : null),
    setItem: (key, value) => { data[key] = value },
  }
}

function makeUseUpdate(store: UpdateStore) {
  return function useUpdate<S>(selector: (state: UpdateSnapshot) => S): S {
    return useSyncExternalStore(
      listener => store.snapshot.subscribe(listener),
      () => selector(store.snapshot.getSnapshot()),
      () => selector(store.snapshot.getSnapshot()),
    )
  }
}

function renderWorkspaceWithUpdates(store: UpdateStore) {
  const useUpdate = makeUseUpdate(store)
  const view = {
    selected: null, conversationId: null, conversationRefresh: 0, mode: 'examples' as const,
    page: 'portfolio' as const, adding: false, importing: false, welcomeOpen: false,
    directoryStage: 'all' as const, modeChosen: true, exampleDocument: emptyPortfolio(),
  }
  const portfolio = {
    document: emptyPortfolio(), examples: examplePortfolio(), loading: false, busy: false, error: null, updatedElsewhere: false,
  }
  const actions = {
    select: vi.fn(), conversation: vi.fn(), refreshConversations: vi.fn(), mode: vi.fn(),
    plugins: vi.fn(), add: vi.fn(), cancel: vi.fn(), customizeExamples: vi.fn(), directory: vi.fn(),
    openImport: vi.fn(), closeImport: vi.fn(), openWelcome: vi.fn(), dismissWelcome: vi.fn(), stage: vi.fn(),
  }
  return render(
    <>
      <Main {...({
        t,
        actions,
        useStore: <S,>(selector: (state: typeof view) => S) => selector(view),
        usePortfolio: <S,>(selector: (state: typeof portfolio) => S) => selector(portfolio),
        updateStore: store,
        save: vi.fn(async () => true),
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
        logoImage: async () => 'null',
      } as unknown as MainProps)} />
      <AppUpdates
        useUpdate={useUpdate}
        checkNow={() => store.check(true)}
        setAutoCheck={(enabled) => { store.setAutoCheck(enabled) }}
        t={t as never}
      />
    </>,
  )
}

const releaseV030 = JSON.stringify({
  enabled: true,
  currentVersion: '0.2.0',
  status: 'update-available',
  latestVersion: '0.3.0',
  downloadUrl: 'https://github.com/AGourlay-repo/partnerds-public/releases/download/v0.3.0/Partnerds-0.3.0.dmg',
  releaseUrl: 'https://github.com/AGourlay-repo/partnerds-public/releases/tag/v0.3.0',
  publishedAt: '2026-12-30T00:00:00Z',
  checkedAt: '2026-12-30T01:00:00Z',
  error: null,
})

describe('App updates UI and UpdateStore', () => {
  it('renders nothing and makes no checks when updateCheck is disabled', () => {
    const runCheck = vi.fn(async () => releaseV030)
    const store = new UpdateStore(runCheck, memoryStorage())
    store.syncConfig({ enabled: false, currentVersion: '0.2.0' })
    renderWorkspaceWithUpdates(store)

    expect(runCheck).not.toHaveBeenCalled()
    expect(screen.queryByText(en.updatesTitle)).toBeNull()
    expect(screen.queryByRole('link', { name: en.updateDownloadAction })).toBeNull()
  })

  it('auto-checks on open when enabled, shows banner and Settings card, and dismisses per version until a newer release arrives', async () => {
    let response = releaseV030
    const runCheck = vi.fn(async () => response)
    const storage = memoryStorage()
    const store = new UpdateStore(runCheck, storage)
    renderWorkspaceWithUpdates(store)

    act(() => {
      store.syncConfig({ enabled: true, currentVersion: '0.2.0' })
    })

    await waitFor(() => { expect(runCheck).toHaveBeenCalledWith(false) })
    const links = await screen.findAllByRole('link', { name: en.updateDownloadAction })
    expect(links).toHaveLength(2)
    for (const link of links) {
      expect(link.getAttribute('href')).toBe(
        'https://github.com/AGourlay-repo/partnerds-public/releases/download/v0.3.0/Partnerds-0.3.0.dmg',
      )
      expect(link.getAttribute('target')).toBe('_blank')
      expect(link.getAttribute('rel')).toContain('noopener')
    }
    expect(screen.getByText('v0.2.0')).toBeTruthy()
    expect(screen.getByLabelText<HTMLInputElement>(en.updatesAutoCheckLabel).checked).toBe(true)

    // Dismissing hides the top banner and persists the dismissed version, while keeping the Settings card intact.
    fireEvent.click(screen.getByRole('button', { name: en.updateDismiss }))
    expect(storage.data[DISMISSED_UPDATE_STORAGE_KEY]).toBe('0.3.0')
    expect(screen.queryByRole('button', { name: en.updateDismiss })).toBeNull()
    expect(screen.getAllByRole('link', { name: en.updateDownloadAction })).toHaveLength(1)

    // When v0.4.0 arrives on a manual check, the banner reappears for the newer version.
    response = JSON.stringify({
      ...JSON.parse(releaseV030) as Record<string, unknown>,
      latestVersion: '0.4.0',
      downloadUrl: 'https://github.com/AGourlay-repo/partnerds-public/releases/download/v0.4.0/Partnerds-0.4.0.dmg',
    })
    fireEvent.click(screen.getByRole('button', { name: en.updatesCheckAction }))
    await waitFor(() => { expect(runCheck).toHaveBeenCalledWith(true) })
    expect(await screen.findByRole('button', { name: en.updateDismiss })).toBeTruthy()
    expect(screen.getAllByText('Partnerds v0.4.0 is available')).toHaveLength(2)
  })

  it('respects user opt-out toggle and suppresses automatic check when disabled', () => {
    const runCheck = vi.fn(async () => releaseV030)
    const storage = memoryStorage({ [AUTO_UPDATE_STORAGE_KEY]: '0' })
    const store = new UpdateStore(runCheck, storage)
    renderWorkspaceWithUpdates(store)

    act(() => {
      store.syncConfig({ enabled: true, currentVersion: '0.2.0' })
    })
    expect(runCheck).not.toHaveBeenCalled()
    const checkbox = screen.getByLabelText<HTMLInputElement>(en.updatesAutoCheckLabel)
    expect(checkbox.checked).toBe(false)

    fireEvent.click(checkbox)
    expect(storage.data[AUTO_UPDATE_STORAGE_KEY]).toBe('1')
    expect(checkbox.checked).toBe(true)
  })

  it('fails silently on automatic startup check when offline, and shows a friendly message on manual check', async () => {
    const runCheck = vi.fn(async () => JSON.stringify({
      enabled: true,
      currentVersion: '0.2.0',
      status: 'error',
      latestVersion: null,
      downloadUrl: null,
      releaseUrl: null,
      publishedAt: null,
      checkedAt: '2026-12-30T01:00:00Z',
      error: 'offline',
    }))
    const store = new UpdateStore(runCheck, memoryStorage())
    renderWorkspaceWithUpdates(store)

    act(() => {
      store.syncConfig({ enabled: true, currentVersion: '0.2.0' })
    })
    await waitFor(() => { expect(runCheck).toHaveBeenCalledWith(false) })
    expect(screen.queryByText(en.updatesOfflineError)).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: en.updatesCheckAction }))
    await waitFor(() => { expect(runCheck).toHaveBeenCalledWith(true) })
    expect(await screen.findByText(en.updatesOfflineError)).toBeTruthy()
  })

  it('shows Up to date when running the latest version', async () => {
    const runCheck = vi.fn(async () => JSON.stringify({
      enabled: true,
      currentVersion: '0.2.0',
      status: 'up-to-date',
      latestVersion: '0.2.0',
      downloadUrl: 'https://github.com/AGourlay-repo/partnerds-public/releases/tag/v0.2.0',
      releaseUrl: 'https://github.com/AGourlay-repo/partnerds-public/releases/tag/v0.2.0',
      publishedAt: '2026-12-28T00:00:00Z',
      checkedAt: '2026-12-30T01:00:00Z',
      error: null,
    }))
    const store = new UpdateStore(runCheck, memoryStorage())
    renderWorkspaceWithUpdates(store)

    act(() => {
      store.syncConfig({ enabled: true, currentVersion: '0.2.0' })
    })
    expect(await screen.findByText(en.updatesUpToDate)).toBeTruthy()
    expect(screen.queryByRole('link', { name: en.updateDownloadAction })).toBeNull()
  })
})
