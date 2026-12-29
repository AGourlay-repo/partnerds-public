/** Four-share props composed by the slot renderer. */
import type { InjectFace, PropsLocale, PropsRenderSlots, PropsRuntime, PropsStore } from '@deepseek-ai/dsh-client-ui-slots'
import type { SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type { PortfolioSnapshot } from './model.ts'
import type { UpdateStore } from './update-store.ts'
import type { PortfolioDocument } from '../schema.ts'
import type { Partnership } from '../domain.ts'
import type { createViewStore } from './view.ts'
import type {} from './locales.ts'
import type { AssistantRequest } from '../assistant-types.ts'

/** Callbacks and observable records supplied by the owning plugin. */
export interface Injected {
  storageInfo(): Promise<string>
  plan(): Promise<string>
  openDataFolder(signal: AbortSignal): Promise<void>
  files(partner: string, id: string | null): Promise<string>
  attach(partner: string, name: string, base64: string): Promise<string>
  readAgreementDraft(base64: string, signal: AbortSignal): Promise<string>
  extractAgreementDraft(name: string, base64: string, signal: AbortSignal): Promise<string>
  extractContextDraft(name: string, text: string, signal: AbortSignal): Promise<string>
  attachReviewed(partner: string, id: string, name: string, base64: string, extractionJson: string): Promise<string>
  processAgreement(partner: string, id: string, review: boolean, signal: AbortSignal): Promise<string>
  summarizeMeeting(partner: string, meetingId: string, modelJson: string | null, signal: AbortSignal): Promise<string>
  meetingSuggestions(partner: string): Promise<string>
  meetingInsights(partner: string, meetingId: string): Promise<string>
  summarizeMeetingNow(partner: string, meetingId: string, modelJson: string | null, again: boolean, signal: AbortSignal): Promise<string>
  actionItemContext(partner: string, meetingId: string, itemId: string): Promise<string>
  openMeetingTranscript(partner: string, meetingId: string, signal: AbortSignal): Promise<void>
  resolveSuggestion(partner: string, meetingId: string, itemId: string, status: 'added' | 'dismissed'): Promise<string>
  resolveDeliverableSuggestion(
    partner: string, meetingId: string, suggestionId: string, status: 'added' | 'dismissed', deliverableId: string | null, itemIdsJson: string,
  ): Promise<string>
  findLogos(website: string, signal: AbortSignal): Promise<string>
  saveLogo(partner: string, base64: string, sourceUrl: string | null): Promise<string>
  logoImage(partner: string): Promise<string>
  hooks: { portfolio: SnapshotStore<PortfolioSnapshot> }
  /** Optional public update checker store for rendering the dismissible top update banner. */
  updateStore?: UpdateStore
  save(document: PortfolioDocument): Promise<boolean>
  examples(partners: Partnership[]): void
  /** Reset the in-memory example portfolio back to its shipped fictional records. */
  resetExamples?(): void
  reload(): void
  open(): void
  toggleSidebar(): void
  /** Open the Settings dialog and select the Models section when available. */
  openModelsSettings?(): void
  /** Optional local credential-connect handler for the welcome screen's API-key form. */
  connectWelcomeKey?(provider: string, key: string): Promise<string | undefined>
  ask(request: AssistantRequest, signal: AbortSignal): Promise<string>
  models(): Promise<string>
  history(scope: string | null, examples: boolean, conversationId?: string, exampleName?: string): Promise<string>
  listConversations(scope: string, examples: boolean, exampleName?: string): Promise<string>
  createConversation(scope: string, examples: boolean, exampleName?: string): Promise<string>
  archiveConversation(scope: string, examples: boolean, id: string, archived: boolean, exampleName?: string): Promise<void>
}
/** Shared projection and view actions. */
export type SharedProps = InjectFace<Injected> & PropsStore<ReturnType<typeof createViewStore>> & PropsLocale<'partnerds'>
/** Root panel receives no implicit Session binding. */
export type MainProps = PropsRuntime<'main'> & SharedProps
/** Sidebar preserves the harness settings seat. */
export type SidebarProps = PropsRuntime<'sidebar'> & PropsRenderSlots<'sidebar.settings' | 'sidebar.footer.action'> & SharedProps
