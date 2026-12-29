/** Shared navigation state; business records belong to PortfolioModel. */
import { defineStore } from '@deepseek-ai/dsh-client-store'
import type { PartnershipId, Stage } from '../domain.ts'
import { emptyPortfolio } from '../schema.ts'
import type { PortfolioDocument } from '../schema.ts'
import { shouldShowWelcomeOnLaunch } from './welcome-visibility.ts'

/** LocalStorage key retaining an explicit workspace mode choice across reloads. */
export const WORKSPACE_MODE_STORAGE_KEY = 'partnerds:workspace-mode'

function readSavedWorkspaceMode(): 'real' | 'examples' | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null
    const value = window.localStorage.getItem(WORKSPACE_MODE_STORAGE_KEY)
    return value === 'real' || value === 'examples' ? value : null
  } catch {
    // Storage access can fail in restricted browser contexts; fall back to session defaults.
    return null
  }
}

function saveWorkspaceMode(mode: 'real' | 'examples'): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(WORKSPACE_MODE_STORAGE_KEY, mode)
    }
  } catch {
    // Ignoring storage write refusal keeps in-memory mode switching functional.
  }
}

/** Build one store shared by the sidebar and main panel registrations.
 * @returns Navigation and editor state for this mounted workspace.
 */
export function createViewStore(): ReturnType<typeof viewStore> {
  return viewStore()
}

function viewStore() {
  return defineStore({
    init: () => {
      const savedMode = readSavedWorkspaceMode()
      return {
        selected: null as PartnershipId | null,
        conversationId: null as string | null,
        conversationRefresh: 0,
        mode: (savedMode ?? 'real') as 'real' | 'examples',
        modeChosen: savedMode !== null,
        page: 'portfolio' as 'portfolio' | 'directory' | 'chat' | 'conversation' | 'plugins',
        directoryStage: '' as Stage | '',
        adding: false,
        importing: false,
        welcomeOpen: shouldShowWelcomeOnLaunch(),
        exampleDocument: emptyPortfolio(),
      }
    },
    actions: {
      select: (s, id: PartnershipId | null) => { s.selected = id; s.conversationId = null; s.page = 'portfolio'; s.adding = false; s.importing = false },
      conversation: (s, id: PartnershipId, conversationId: string) => { s.selected = id; s.conversationId = conversationId; s.page = 'conversation'; s.adding = false; s.importing = false },
      refreshConversations: (s) => { s.conversationRefresh++ },
      mode: (s, mode: 'real' | 'examples') => {
        s.mode = mode; s.modeChosen = true; saveWorkspaceMode(mode)
        s.selected = null; s.conversationId = null; s.page = 'portfolio'; s.adding = false; s.importing = false
      },
      chat: (s) => { s.page = 'chat'; s.selected = null; s.conversationId = null; s.adding = false; s.importing = false },
      directory: (s, stage: Stage | '' = '') => { s.page = 'directory'; s.directoryStage = stage; s.selected = null; s.conversationId = null; s.adding = false; s.importing = false },
      stage: (s, stage: Stage | '') => { s.directoryStage = stage },
      plugins: (s) => { s.page = 'plugins'; s.adding = false; s.importing = false },
      add: (s) => { s.adding = true; s.importing = false; s.selected = null; s.conversationId = null },
      cancel: (s) => { s.adding = false },
      openImport: (s) => { s.importing = true; s.adding = false },
      closeImport: (s) => { s.importing = false },
      openWelcome: (s) => { s.welcomeOpen = true },
      dismissWelcome: (s) => { s.welcomeOpen = false },
      customizeExamples: (s, document: PortfolioDocument) => { s.exampleDocument = document },
    },
  })
}
