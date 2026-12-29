/** Host controller for the opt-in Partnerds profile. */
import { Context } from '@deepseek-ai/cordis'
import Schema from '@deepseek-ai/schemastery'
import { canOpenNativePath, nativeFileManager, openNativePath } from '@deepseek-ai/dsh-native-command'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import {
  STORAGE_SCOPES,
  VaultPortfolioFile,
  resolvePartnerdsRoot,
  resolvePublicPartnerdsRoot,
  storageDisplayName,
  vaultPaths,
} from './vault-storage.ts'
import type { StorageScope } from './vault-storage.ts'
import { PartnershipAssistant } from './assistant.ts'
import { ConversationStore } from './conversation-store.ts'
import { assistantRequest, modelSelection as modelSelectionSchema } from './assistant-types.ts'
import type { AssistantRequest } from './assistant-types.ts'
import type {} from '@deepseek-ai/dsh-settings'
import type {} from '@deepseek-ai/dsh-client-connection'
import type {} from '@deepseek-ai/dsh-host-webserver'
import { installLan, validateLanTlsConfig, type LanTlsConfig } from './lan.ts'
import { conversationTask, modelTask } from './model-task.ts'
import type { ModelTask } from './model-task.ts'
import { MODEL_JOBS_SCHEMA, MODEL_JOBS_SETTINGS_NAMESPACE, jobSelection } from './model-jobs.ts'
import type { JobModel, JobModels } from './model-jobs.ts'
import { TAILSCALE_MODES, TAILSCALE_PAIR_PATH, TAILSCALE_SETTINGS_NAMESPACE, type TailscaleMode } from './tailscale-types.ts'
import {
  MockTailscaleRunner,
  SystemTailscaleRunner,
  TAILSCALE_SETTINGS_SCHEMA,
  TailscaleManager,
  type TailscaleRunner,
  type TailscaleSettings,
} from './tailscale.ts'
import {
  hasSummary, keepDecisions, meetingSummaryPrompt, parseSummaryAnswer, sameTitle, suggestionsFrom, transcriptContext, transcriptFileName,
  withSummary,
} from './meeting-summary.ts'
import { MeetingSummaries } from './meeting-summaries.ts'
import type { MeetingSummaryRecord } from './meeting-summaries.ts'
import type { ActionItem, DeliverableSuggestion } from './meeting-summary.ts'
import { readMeetingTranscript } from './meeting-transcript.ts'
import { examplePortfolio } from './examples.ts'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { AgreementFiles, decodePdfUpload } from './attachments.ts'
import { currentPdfText, pdfDigest, pdfPages, PDF_TEXT_VERSION } from './pdf-text.ts'
import type { PdfReadingLimits } from './pdf-text.ts'
import { AGREEMENT_REVIEW_PROMPT, chatExtraction, EXTRACTION_PROMPT, validateExtraction } from './agreement-context.ts'
import type { AgreementExtraction } from './agreement-context.ts'
import type { PdfPageState } from './pdf-text-record.ts'
import type { AgreementSearchLimits } from './agreement-search.ts'
import { calendarDate, createPartnership, isCanonicalWebsite } from './domain.ts'
import { LogoFiles } from './logo-files.ts'
import { findLogoCandidates, LogoError } from './logo-finder.ts'
import type { LogoLookupLimits } from './logo-finder.ts'
import type { Meeting, Partnership, PartnershipId } from './domain.ts'
import { PARTNERSHIP_NAME_MAX, defaultDashboard, emptyPortfolio } from './schema.ts'
import { applyPartnerdsIndexMetadata, PARTNERDS_WEB_MANIFEST } from './web-metadata.ts'
import { resolveUpdateCheckConfig, UpdateChecker, type UpdateCheckConfig } from './update-checker.ts'

declare module '@deepseek-ai/cordis' {
  interface Context { partnerds: Partnerds }
}

/** Host configuration for Partnerds storage and model requests. */
export interface Config {
  /** Absolute Partnerds data directory; defaults to the platform user's Documents folder. */
  dataDirectory?: string
  /** Maximum model request duration in milliseconds. */
  timeoutMs: number
  /** Maximum output tokens for a Partnerds model request. */
  maxTokens: number
  /** Maximum assembled model-context length in characters. */
  maxContextCharacters: number
  /** Minimum local text characters for a page to be classified as readable rather than sparse. */
  sparsePageCharacters: number
  /** Maximum decoded PDF upload size in bytes. */
  documentMaxBytes: number
  /** Maximum pages accepted for local PDF reading. */
  documentMaxPages: number
  /** Maximum characters accepted for local PDF reading. */
  documentMaxCharacters: number
  /** Local PDF reading deadline in milliseconds; cleanup is awaited after expiry. */
  documentTimeoutMs: number
  /** How often, in milliseconds, an open client asks whether another program changed the portfolio file; at least 500. */
  externalRefreshMs: number
  /** Deadline for one website logo lookup in milliseconds. */
  logoTimeoutMs: number
  /** Bytes of a website homepage or web app manifest read during a logo lookup; later bytes are ignored. */
  logoPageMaxBytes: number
  /** Largest logo image downloaded or saved, in bytes. */
  logoImageMaxBytes: number
  /** Most images one logo lookup downloads. */
  logoMaxCandidates: number
  /** Characters of neighbouring page text joined across a page break in the agreement search index, and shown around a search passage. */
  searchContextCharacters: number
  /** Most passages one agreement search returns. */
  searchMaxPassages: number
  /** Longest accepted agreement search text in characters. */
  searchMaxQueryCharacters: number
  /** Longest Partnerds Pal transcript, in characters, that a meeting summary reads. */
  summaryMaxTranscriptCharacters: number
  /** Maximum assembled model-context length in characters for a meeting summary, which includes its whole transcript. */
  summaryMaxContextCharacters: number
  /** Transcript lines shown before and after the line a suggested action item came from. */
  summaryContextLines: number
  /** Longest meeting summary answer in model output tokens; it holds every suggested task, so it is larger than `maxTokens`. */
  summaryMaxTokens: number
  /** Longest agreement extraction answer in model output tokens; it quotes every goal and task, so it is larger than `maxTokens`. */
  extractionMaxTokens: number
  /** Longest agreement extraction request in milliseconds; a complete extraction is a long answer, so it is longer than `timeoutMs`. */
  extractionTimeoutMs: number
  /** Whether Partnerds summarizes each new Partnerds Pal meeting by itself, sending its transcript to the summary model. */
  autoSummarize: boolean
  /** Provider of the model meeting summaries use until a model is chosen for that job on the Models page; with `summaryModel`, or
   * neither for the default model. */
  summaryProvider?: string
  /** Model meeting summaries use until a model is chosen for that job on the Models page; with `summaryProvider`, or neither for the
   * default model. */
  summaryModel?: string
  /** Whether this installation unlocks Pro plugins such as Partnerds Pal; a local switch until accounts exist. */
  pro: boolean
  /** Whether this build ships with the fictional example portfolio only and refuses local real-portfolio reads and writes. */
  examplePortfolioOnly: boolean
  /** Initial workspace mode offered on first launch (`real` or `examples`). */
  defaultMode: 'real' | 'examples'
  /** Storage isolation scope (`default` uses Documents/Partnerds; `public` isolates into Partnerds Public). */
  storageScope: StorageScope
  /** Whether website logo lookups may make outbound HTTPS requests. */
  allowExternalLogoLookup: boolean
  /** Whether private Tailscale device access controls are enabled on this installation (always off by default until clicked). */
  deviceSharingEnabled: boolean
  /** Whether private home Same Wi-Fi sharing is mounted; stays false in the public app. */
  lanSharingEnabled?: boolean
  /** Tailscale command runner mode (`system` uses the installed Tailscale CLI; `mock` stays offline in memory). */
  tailscaleMode?: TailscaleMode
  /** Optional browser-trusted home-only HTTPS hostname and PEM certificate files for Same Wi-Fi. */
  lanTls?: LanTlsConfig | undefined
  /** Optional anonymous GitHub Releases update checker configuration; disabled by default. */
  updateCheck?: UpdateCheckConfig | undefined
}

/** One meeting's summary state as the dashboard shows it. */
export type MeetingInsights =
  | { state: 'unavailable' }
  | { state: 'none' }
  | { state: 'summarizing' }
  | { state: 'error'; error: string }
  | { state: 'ready'; summary: string; deliverables: DeliverableSuggestion[]; items: ActionItem[] }

/** The suggestions in a record still waiting for a decision. An item whose suggested deliverable was added points at that
 * deliverable; one whose suggested deliverable was dismissed offers that deliverable's title as a new goal name. A suggested
 * deliverable the partnership already has, or an item the meeting already has as a task, is left out, so a summary run again
 * after the user added work by hand does not offer it twice. */
function pendingSuggestions(
  stored: MeetingSummaryRecord, partner: Pick<Partnership, 'deliverables' | 'commitments'>,
): { deliverables: DeliverableSuggestion[]; items: ActionItem[] } {
  const deliverables = stored.deliverables.filter(item => item.status === 'pending'
    && !partner.deliverables.some(existing => sameTitle(existing.title, item.title)))
  const tasks = partner.commitments.filter(task => task.meetingId === stored.meetingId)
  const items = stored.actionItems.filter(item => item.status === 'pending'
    && !tasks.some(task => sameTitle(task.title, item.title))).map((item) => {
    const suggested = stored.deliverables.find(entry => entry.id === item.suggestedDeliverableId)
    if (item.deliverableId === null && suggested?.deliverableId) return { ...item, deliverableId: suggested.deliverableId }
    if (suggested?.status === 'dismissed') return { ...item, goalTitle: item.goalTitle ?? suggested.title }
    return item
  })
  return { deliverables, items }
}

/** Longest meeting notes the portfolio accepts, in characters. */
const MEETING_NOTES_MAX = 20000

/** Build the one-shot record a draft extraction is scoped to; its id is never stored.
 * @param name - Proposed partnership name.
 * @returns A blank partnership under a fresh `draft:` id; throws when the name is empty or longer than the portfolio allows.
 */
function draftRecord(name: string): Partnership {
  if (name.trim().length > PARTNERSHIP_NAME_MAX) throw new Error('Partnership name is too long.')
  return createPartnership(`draft:${randomUUID()}` as PartnershipId, name, calendarDate(new Date().toISOString().slice(0, 10)))
}

/** Versioned JSON persistence over the harness's authenticated Remote transport. */
export class Partnerds extends TypertRemoteService {
  static inject = ['agents', 'sessions', 'agentDefaultModel', 'llm', 'tools', 'systemPrompt']
  static Config: Schema<Config> = Schema.object({
    dataDirectory: Schema.string(),
    timeoutMs: Schema.number().min(1000).default(120000),
    maxTokens: Schema.number().min(256).default(4096),
    maxContextCharacters: Schema.number().min(1000).default(60000),
    sparsePageCharacters: Schema.number().min(1).step(1).default(40),
    documentMaxBytes: Schema.number().min(1).step(1).default(5242880),
    documentMaxPages: Schema.number().min(1).step(1).default(200),
    documentMaxCharacters: Schema.number().min(1).step(1).default(1000000),
    documentTimeoutMs: Schema.number().min(1).step(1).default(30000),
    externalRefreshMs: Schema.number().min(500).step(1).default(3000),
    logoTimeoutMs: Schema.number().min(1000).step(1).default(15000),
    logoPageMaxBytes: Schema.number().min(1024).step(1).default(1048576),
    logoImageMaxBytes: Schema.number().min(1024).step(1).default(2097152),
    logoMaxCandidates: Schema.number().min(1).max(20).step(1).default(8),
    searchContextCharacters: Schema.number().min(20).step(1).default(240),
    searchMaxPassages: Schema.number().min(1).max(50).step(1).default(10),
    searchMaxQueryCharacters: Schema.number().min(1).step(1).default(200),
    summaryMaxTranscriptCharacters: Schema.number().min(1000).step(1).default(200000),
    summaryMaxContextCharacters: Schema.number().min(1000).step(1).default(240000),
    summaryContextLines: Schema.number().min(0).max(50).step(1).default(4),
    summaryMaxTokens: Schema.number().min(256).step(1).default(16000),
    extractionMaxTokens: Schema.number().min(256).step(1).default(16000),
    extractionTimeoutMs: Schema.number().min(1000).step(1).default(240000),
    autoSummarize: Schema.boolean().default(false),
    summaryProvider: Schema.string(),
    summaryModel: Schema.string(),
    pro: Schema.boolean().default(false),
    examplePortfolioOnly: Schema.boolean().default(false),
    defaultMode: Schema.union([Schema.const('real'), Schema.const('examples')]).default('real'),
    storageScope: Schema.union(STORAGE_SCOPES.map(scope => Schema.const(scope))).default('default'),
    allowExternalLogoLookup: Schema.boolean().default(true),
    deviceSharingEnabled: Schema.boolean().default(true),
    lanSharingEnabled: Schema.boolean().default(false),
    tailscaleMode: Schema.union(TAILSCALE_MODES.map(mode => Schema.const(mode))).default('system'),
    lanTls: Schema.union([
      Schema.object({
        hostname: Schema.string().required(),
        certPath: Schema.string().required(),
        keyPath: Schema.string().required(),
        expiryWarningDays: Schema.number().min(1).max(365).step(1),
      }),
      Schema.const(undefined),
    ]),
    updateCheck: Schema.union([
      Schema.object({
        enabled: Schema.boolean(),
        repo: Schema.string(),
        currentVersion: Schema.string(),
        timeoutMs: Schema.number().min(500).max(60000).step(1),
        apiBaseUrl: Schema.string(),
      }),
      Schema.const(undefined),
    ]),
  })
  private readonly file: VaultPortfolioFile
  private readonly assistant: PartnershipAssistant
  private readonly conversations: ConversationStore
  private readonly agreements: AgreementFiles
  private readonly logos: LogoFiles
  private readonly logoLimits: LogoLookupLimits
  private readonly extractor: PartnershipAssistant
  private readonly summarizer: PartnershipAssistant
  private readonly summaryMaxTranscriptCharacters: number
  private readonly summaries: MeetingSummaries
  private readonly summaryContextLines: number
  private readonly autoSummarize: boolean
  /** Reads the model chosen for each job: the Models page setting over the composition's summary model. */
  private jobModels: () => JobModels
  /** Reads the persisted Tailscale auto-reconnect preference. */
  private tailscaleSettings: () => TailscaleSettings
  private readonly tailscale: TailscaleManager
  private readonly updateChecker: UpdateChecker
  private readonly background = new AbortController()
  /** Summary runs in progress, keyed by partnership and meeting id, so a click and the automatic pass share one model request. */
  private readonly inflight = new Map<string, Promise<MeetingSummaryRecord>>()
  /** The automatic summary pass that is running, if any. */
  private summarizing: Promise<void> | undefined
  /** Whether another pass should start when the running one ends, because the portfolio changed meanwhile. */
  private summarizeAgain = false
  private readonly processing = new Set<string>()
  private readonly sparsePageCharacters: number
  private readonly documentMaxBytes: number
  private readonly documentMaxCharacters: number
  private readonly readingLimits: PdfReadingLimits
  private draftPagesExpiry: ReturnType<typeof setTimeout> | undefined
  private draftPages: { digest: string; result: { pages: string[]; pageStates: PdfPageState[] } } | null = null
  private readonly externalRefreshMs: number
  private readonly pro: boolean
  private readonly examplePortfolioOnly: boolean
  private readonly defaultMode: 'real' | 'examples'
  private readonly allowExternalLogoLookup: boolean
  private readonly deviceSharingEnabled: boolean
  private readonly lanSharingEnabled: boolean
  private readonly tailscaleMode: TailscaleMode
  private readonly searchLimits: AgreementSearchLimits
  private readonly searchMaxQueryCharacters: number
  private readonly root: string
  private readonly rootError: Error | undefined
  /** The initialization attempt that is running or succeeded; a failed attempt is dropped so the next request retries. */
  private attempt: Promise<void> | undefined

  /** @param ctx - Host context.
   * @param config - Optional explicit local storage home.
   * @param tailscaleRunner - Optional runner override for isolated tests.
   */
  constructor(ctx: Context, config: Config, tailscaleRunner?: TailscaleRunner) {
    super(ctx, 'partnerds')
    let storageError: Error | undefined
    let root: string
    const resolveRoot = (override?: string): string => config.storageScope === 'public'
      ? resolvePublicPartnerdsRoot(override)
      : resolvePartnerdsRoot(override)
    try { root = resolveRoot(config.dataDirectory) } catch (error) {
      storageError = error instanceof Error ? error : new Error(String(error))
      root = config.storageScope === 'public'
        ? resolvePublicPartnerdsRoot(undefined, undefined, {})
        : resolvePartnerdsRoot()
    }
    this.root = root
    this.rootError = storageError
    this.file = new VaultPortfolioFile(root)
    this.agreements = new AgreementFiles(root, config.documentMaxBytes, config.searchContextCharacters)
    this.logos = new LogoFiles(root, config.logoImageMaxBytes)
    this.logoLimits = { timeoutMs: config.logoTimeoutMs, pageMaxBytes: config.logoPageMaxBytes,
      imageMaxBytes: config.logoImageMaxBytes, maxCandidates: config.logoMaxCandidates }
    this.conversations = new ConversationStore(root)
    this.assistant = new PartnershipAssistant(ctx, root, config, this.conversations)
    this.extractor = new PartnershipAssistant(ctx, root, {
      ...config, maxTokens: config.extractionMaxTokens, timeoutMs: config.extractionTimeoutMs,
    })
    this.summarizer = new PartnershipAssistant(ctx, root, {
      ...config, maxContextCharacters: config.summaryMaxContextCharacters, maxTokens: config.summaryMaxTokens,
    })
    this.summaryMaxTranscriptCharacters = config.summaryMaxTranscriptCharacters
    this.summaries = new MeetingSummaries(vaultPaths(root))
    this.summaryContextLines = config.summaryContextLines
    this.autoSummarize = config.autoSummarize
    if ((config.summaryProvider === undefined) !== (config.summaryModel === undefined)) {
      throw new Error('Set both summaryProvider and summaryModel, or neither.')
    }
    const composed: JobModels = config.summaryProvider === undefined || config.summaryModel === undefined
      ? {} : { 'meeting-summary': { provider: config.summaryProvider, model: config.summaryModel } }
    this.jobModels = () => composed
    const defaultTailscaleSettings: TailscaleSettings = { autoConnect: false }
    this.tailscaleSettings = () => defaultTailscaleSettings
    const tailscaleMode: TailscaleMode = config.deviceSharingEnabled ? (config.tailscaleMode ?? 'system') : 'mock'
    this.tailscaleMode = tailscaleMode
    const runner = tailscaleRunner ?? (tailscaleMode === 'mock' ? new MockTailscaleRunner() : new SystemTailscaleRunner())
    const lanEnabled = config.lanSharingEnabled === true
    const lanTls = config.deviceSharingEnabled && lanEnabled && config.lanTls
      ? validateLanTlsConfig(config.lanTls)
      : undefined
    if (config.deviceSharingEnabled && lanEnabled) {
      ctx.inject(['webServer', 'connection'], (local) => {
        local.effect(() => installLan(local.webServer, local.connection, tailscaleMode, lanTls), 'partnerds: local device access')
      })
    }
    this.tailscale = new TailscaleManager({
      mode: tailscaleMode,
      runner,
      getPort: () => this.ctx.get('webServer')?.port,
      getConnection: () => this.ctx.get('connection'),
      getAutoConnect: () => this.tailscaleSettings().autoConnect,
      setAutoConnect: async (value) => {
        const settings = this.ctx.get('settings')
        if (!settings?.writable) return
        await settings.mutate(TAILSCALE_SETTINGS_NAMESPACE, [{ op: 'set', path: ['autoConnect'], value }])
      },
      isSettingsWritable: () => this.ctx.get('settings')?.writable === true,
    })
    this.updateChecker = new UpdateChecker(resolveUpdateCheckConfig(config.updateCheck))
    if (config.deviceSharingEnabled) {
      ctx.inject(['webServer'], (local) => {
        local.effect(
          () => local.webServer.register({
            kind: 'exact',
            path: TAILSCALE_PAIR_PATH,
            handler: (req, res) => { this.tailscale.handlePairRequest(req, res) },
          }),
          'partnerds: tailscale qr handoff',
        )
      })
    }
    ctx.inject(['webServer'], (local) => {
      if (typeof local.webServer.tapIndex === 'function') {
        local.effect(
          () => local.webServer.tapIndex(applyPartnerdsIndexMetadata),
          'partnerds: web index metadata',
        )
      }
      if (typeof local.webServer.register === 'function') {
        local.effect(
          () => local.webServer.register({
            kind: 'exact',
            path: '/manifest.webmanifest',
            handler: (req, res) => {
              if (req.method !== 'GET' && req.method !== 'HEAD') {
                res.writeHead(405, { allow: 'GET, HEAD' })
                res.end()
                return
              }
              res.writeHead(200, {
                'cache-control': 'no-cache',
                'content-type': 'application/manifest+json; charset=utf-8',
              })
              res.end(req.method === 'HEAD' ? undefined : PARTNERDS_WEB_MANIFEST)
            },
          }),
          'partnerds: web manifest',
        )
      }
    })
    ctx.inject(['settings'], (settingsCtx) => {
      settingsCtx.settings.installSection(ctx, MODEL_JOBS_SETTINGS_NAMESPACE, MODEL_JOBS_SCHEMA, composed, {
        setSource: (current) => { this.jobModels = current },
        // Every request reads through modelFor(), so a change needs no rebuild.
        onChange: () => {},
      })
      settingsCtx.settings.installSection(ctx, TAILSCALE_SETTINGS_NAMESPACE, TAILSCALE_SETTINGS_SCHEMA, defaultTailscaleSettings, {
        setSource: (current) => { this.tailscaleSettings = current },
        onChange: () => {},
      })
    })
    ctx.effect(() => () => this.tailscale.disposeOnQuit(), 'partnerds: tailscale teardown')
    ctx.effect(() => () => { this.background.abort() }, 'partnerds: automatic summaries')
    ctx.effect(() => () => {
      clearTimeout(this.draftPagesExpiry)
      this.draftPages = null
    }, 'partnerds: draft agreement preflight')
    this.examplePortfolioOnly = config.examplePortfolioOnly
    this.defaultMode = config.examplePortfolioOnly ? 'examples' : config.defaultMode
    this.allowExternalLogoLookup = config.allowExternalLogoLookup
    this.deviceSharingEnabled = config.deviceSharingEnabled
    this.lanSharingEnabled = config.lanSharingEnabled === true
    if (!config.examplePortfolioOnly) void this.ready.catch(() => undefined)
    this.externalRefreshMs = config.externalRefreshMs
    this.pro = config.pro
    this.searchLimits = { maxPassages: config.searchMaxPassages, contextCharacters: config.searchContextCharacters }
    this.searchMaxQueryCharacters = config.searchMaxQueryCharacters
    this.sparsePageCharacters = config.sparsePageCharacters
    this.documentMaxBytes = config.documentMaxBytes
    this.documentMaxCharacters = config.documentMaxCharacters
    this.readingLimits = { maxPages: config.documentMaxPages, maxCharacters: config.documentMaxCharacters,
      timeoutMs: config.documentTimeoutMs, sparseCharacters: config.sparsePageCharacters }
  }

  /** Resolves once storage is initialized. Callers share the one attempt in flight; after a failure
   * (a held writer lock, an unavailable drive) the next request starts a new attempt, so the Host recovers without a restart.
   * A misconfigured data folder rejects every request. */
  private get ready(): Promise<void> {
    if (this.examplePortfolioOnly) {
      return Promise.reject(new Error('Local portfolio storage is unavailable in example-only preview mode.'))
    }
    if (this.rootError) return Promise.reject(this.rootError)
    if (this.attempt === undefined) {
      const attempt = this.initialize()
      this.attempt = attempt
      // The failure itself reaches the callers awaiting `attempt`; this handler only forgets it so a later call retries.
      attempt.catch(() => { this.attempt = undefined })
    }
    return this.attempt
  }

  private async initialize(): Promise<void> {
    await this.file.ready()
    await this.conversations.ready()
    await this.agreements.ready()
    this.startAutoSummaries()
  }

  /** Start an automatic summary pass, or ask the running pass to look again when it ends. */
  private startAutoSummaries(): void {
    if (!this.autoSummarize || this.background.signal.aborted) return
    if (this.summarizing) { this.summarizeAgain = true; return }
    this.summarizing = this.autoSummarizePass().finally(() => {
      this.summarizing = undefined
      if (this.summarizeAgain) { this.summarizeAgain = false; this.startAutoSummaries() }
    })
  }

  /** Summarize, one at a time, each Pal meeting with a transcript that has no summary in its notes and no stored attempt,
   * then put each summary at the start of that meeting's notes. A failed attempt is stored and not retried automatically.
   * Failures reading storage end the pass; the next portfolio change starts another. */
  private async autoSummarizePass(): Promise<void> {
    try {
      const document = await this.file.read()
      for (const partner of document.partners) {
        for (const meeting of partner.meetings) {
          if (this.background.signal.aborted) return
          if (meeting.source !== 'pal' || transcriptFileName(meeting.notes) === null || hasSummary(meeting.notes)) continue
          if (await this.summaries.read(partner.id, meeting.id) !== null) continue
          try {
            await this.summarizeOnce(partner, meeting, this.modelFor('meeting-summary'), this.background.signal)
          } catch {
            // summarizeOnce stored this meeting's failure, or the model was unavailable and the next pass retries; other meetings go on.
            continue
          }
        }
      }
    } catch {
      // A storage failure ends this pass; summary failures were already stored by runSummary, and the next change starts a new pass.
    }
  }

  /** Summarize a meeting and put its summary in the notes, sharing one run between the automatic pass and a click in the dashboard.
   * @param partner - Partnership that owns the meeting.
   * @param meeting - Pal meeting whose notes name a transcript.
   * @param selection - Model to use, or undefined for the default model.
   * @param signal - Cancellation for a newly started run.
   * @param replaceNotes - Replace a summary already at the start of the notes instead of keeping it.
   * @returns The stored record; a failure is stored and then thrown.
   */
  private summarizeOnce(
    partner: Partnership, meeting: Meeting, selection: { provider: string; model: string } | undefined, signal: AbortSignal,
    replaceNotes = false,
  ): Promise<MeetingSummaryRecord> {
    const key = `${partner.id}\n${meeting.id}`
    const running = this.inflight.get(key)
    if (running) return running
    const run = (async () => {
      const record = await this.runSummary(partner, meeting, selection, signal, true)
      const { summary } = record
      if (summary !== null) await this.saveSummaryToNotes(partner.id, meeting.id, summary, replaceNotes)
      return record
    })().finally(() => { this.inflight.delete(key) })
    this.inflight.set(key, run)
    return run
  }

  /** Put a summary at the start of a meeting's notes through a locked write; skipped when the notes would be too long, or when they
   * already start with a summary and `replace` is false. */
  private async saveSummaryToNotes(partnerId: string, meetingId: string, summary: string, replace: boolean): Promise<void> {
    await this.file.modify((current) => {
      const stored = current.partners.find(item => item.id === partnerId)
      const target = stored?.meetings.find(item => item.id === meetingId)
      if (!stored || !target || (!replace && hasSummary(target.notes))) return null
      const notes = withSummary(target.notes, summary)
      if (notes.length > MEETING_NOTES_MAX) return null
      const updated = { ...stored, meetings: stored.meetings.map(item => item.id === meetingId ? { ...item, notes } : item) }
      return { ...current, partners: current.partners.map(item => item.id === partnerId ? updated : item) }
    })
  }

  /** Describe one meeting's summary and pending suggestions for the dashboard. */
  private async insightsFor(partner: Partnership, meeting: Meeting): Promise<MeetingInsights> {
    if (meeting.source !== 'pal' || transcriptFileName(meeting.notes) === null) return { state: 'unavailable' }
    const stored = await this.summaries.read(partner.id, meeting.id)
    if (stored === null) return { state: this.inflight.has(`${partner.id}\n${meeting.id}`) ? 'summarizing' : 'none' }
    if (stored.status === 'error') return { state: 'error', error: stored.error ?? 'The summary failed.' }
    return { state: 'ready', summary: stored.summary ?? '', ...pendingSuggestions(stored, partner) }
  }

  /** Resolves when no automatic summary pass is running. */
  async whenSummariesIdle(): Promise<void> {
    while (this.summarizing) await this.summarizing
  }

  /** Summarize one Pal meeting's transcript and store the summary record with its suggested action items.
   * @param record - Partnership that owns the meeting.
   * @param meeting - Pal meeting whose notes name a transcript.
   * @param selection - Model to use, or undefined for the default model.
   * @param signal - Cancellation.
   * @param recordFailure - Store a failed attempt instead of keeping the previous record.
   * @returns The stored record; a failure throws after it is stored or skipped.
   */
  private async runSummary(
    record: Partnership, meeting: Meeting, selection: { provider: string; model: string } | undefined, signal: AbortSignal,
    recordFailure: boolean,
  ): Promise<MeetingSummaryRecord> {
    const base = {
      version: 1 as const, meetingId: meeting.id, transcript: transcriptFileName(meeting.notes) ?? 'unknown',
      provider: selection?.provider ?? null, model: selection?.model ?? null, createdAt: new Date().toISOString(),
    }
    // A model that is not available yet (for example before its provider signs in) is not a stored failure; the next pass retries.
    await this.assertModelAvailable(selection)
    try {
      const transcript = await readMeetingTranscript(vaultPaths(this.root), record.id, meeting, this.summaryMaxTranscriptCharacters)
      const tasks = record.commitments.filter(task => task.meetingId === meeting.id).map(task => task.title)
      const request: AssistantRequest = {
        scope: record.id, examples: false, mode: 'ask', view: defaultDashboard(),
        prompt: meetingSummaryPrompt({
          partner: record.name, callDate: meeting.date, goals: record.deliverables.map(item => item.title), tasks,
        }),
        ...(selection === undefined ? {} : { modelSelection: selection }),
      }
      let turn
      try {
        turn = await this.summarizer.ask(request, [record], signal, { kind: 'transcript', text: `${transcript.name}\n${transcript.text}` }, 'meeting-summary')
      } finally { this.summarizer.forget(record.id, false) }
      const { summary, ...drafts } = parseSummaryAnswer(turn.answer, { callDate: meeting.date, tasks, partner: record.name })
      if (summary === '') throw new Error('The model returned an empty summary.')
      const stored: MeetingSummaryRecord = {
        ...base, status: 'ready', error: null, summary, sessionId: turn.sessionId, provider: turn.provider, model: turn.model,
        ...keepDecisions(suggestionsFrom(record.deliverables, drafts, randomUUID), await this.summaries.read(record.id, meeting.id)),
      }
      await this.summaries.save(record.id, stored)
      return stored
    } catch (error) {
      if (recordFailure && !signal.aborted) {
        const message = error instanceof Error ? error.message : String(error)
        await this.summaries.save(record.id, {
          ...base, status: 'error', error: message, summary: null, deliverables: [], actionItems: [], sessionId: null,
        })
      }
      throw error
    }
  }

  /** Read the authoritative local portfolio.
   * @returns Validated JSON document, including its revision.
   */
  @Remote
  async read(): Promise<string> {
    if (this.examplePortfolioOnly) return JSON.stringify(emptyPortfolio())
    await this.ready
    return JSON.stringify(await this.file.read())
  }

  /** Report the revision stored in `portfolio.json`, first rebuilding the readable copies when another program stored a newer one.
   * Cheap enough to poll: an unchanged revision costs one small file read. Storage failures reject this request.
   * @returns JSON `{ revision }`: the stored revision.
   */
  @Remote
  async portfolioRevision(): Promise<string> {
    if (this.examplePortfolioOnly) return JSON.stringify({ revision: 0 })
    try {
      await this.ready
      if (await this.file.refreshProjection()) this.startAutoSummaries()
      return JSON.stringify({ revision: await this.file.storedRevision() })
    } catch (error) {
      throw new RemoteError('gateway/bad-request', error instanceof Error ? error.message : String(error), {})
    }
  }

  /** Report how often clients should call `portfolioRevision`. Independent of storage, so it answers while the data folder is unavailable.
   * @returns JSON `{ refreshMs }`: the configured `externalRefreshMs`.
   */
  @Remote
  refreshInterval(): Promise<string> { return Promise.resolve(JSON.stringify({ refreshMs: this.externalRefreshMs })) }

  /** Report which plan and public-edition capabilities this installation runs without reading storage or invoking Tailscale.
   * @returns JSON capability and in-memory Tailscale session summary.
   */
  @Remote
  plan(): Promise<string> {
    return Promise.resolve(JSON.stringify({
      pro: this.pro,
      subscriptionRequired: !this.pro,
      examplePortfolioOnly: this.examplePortfolioOnly,
      defaultMode: this.defaultMode,
      allowExternalLogoLookup: this.allowExternalLogoLookup,
      deviceSharingEnabled: this.deviceSharingEnabled,
      lanSharingEnabled: this.lanSharingEnabled,
      tailscaleMode: this.tailscaleMode,
      tailscaleSession: this.tailscale.getSessionSnapshot(),
      updateCheck: this.updateChecker.getInfo(),
    }))
  }

  /** Check GitHub Releases for a newer public Partnerds version when enabled on the Host.
   * Sends no tokens, user identifiers, or telemetry; returns structured status JSON without throwing on network errors.
   * @param force - When true, bypasses the in-memory session cache and performs a fresh lookup.
   * @returns Serialized {@link UpdateCheckResult} JSON.
   */
  @Remote
  async checkUpdate(force: boolean): Promise<string> {
    return JSON.stringify(await this.updateChecker.check({ force }))
  }

  /** Describe the configured Host folder independently of portfolio initialization.
   * Invalid directory configuration rejects this request.
   * @returns Serialized Host storage information.
   */
  @Remote
  storageInfo(): Promise<string> {
    if (this.examplePortfolioOnly) {
      return Promise.resolve(JSON.stringify({ displayPath: '', absolutePath: '', canOpen: false, fileManager: '' }))
    }
    if (this.rootError) return Promise.reject(this.rootError)
    return Promise.resolve(JSON.stringify({
      displayPath: storageDisplayName(this.root), absolutePath: this.root,
      canOpen: canOpenNativePath(), fileManager: nativeFileManager(),
    }))
  }

  /** Open the configured data folder on the serving Host even when portfolio initialization fails.
   * Invalid directory configuration and native opener failures reject this request.
   * @param signal - Caller cancellation for the native command.
   */
  @Remote
  async openDataFolder(signal: AbortSignal): Promise<void> {
    if (this.examplePortfolioOnly) throw new Error('Local portfolio folder access is unavailable in example-only preview mode.')
    if (this.rootError) throw this.rootError
    if (!canOpenNativePath()) throw new Error('The serving Host has no available desktop folder opener.')
    await openNativePath(this.root, signal)
  }

  /** Find the logo images a website publishes, redrawn as small PNGs; nothing is saved.
   * @param website - Canonical public https website.
   * @param signal - Caller cancellation.
   * @returns JSON array of `{ sourceUrl, base64, width, height }` candidates in preference order.
   */
  @Remote
  async findLogos(website: string, signal: AbortSignal): Promise<string> {
    if (!this.allowExternalLogoLookup) throw new LogoError('disabled')
    if (!isCanonicalWebsite(website)) throw new LogoError('invalid')
    return JSON.stringify(await findLogoCandidates(website, this.logoLimits, signal))
  }

  /** Redraw and save a partnership's logo image; the client records the returned logo in its next portfolio write.
   * @param partner - Existing real partnership id.
   * @param base64 - Image bytes from a lookup candidate or chosen by the user.
   * @param sourceUrl - Https address the image came from, or null for a user-supplied image.
   * @returns JSON logo record `{ mediaType, sha256, sourceUrl }`.
   */
  @Remote
  async saveLogo(partner: string, base64: string, sourceUrl: string | null): Promise<string> {
    await this.ready
    if (!(await this.file.read()).partners.some(record => record.id === partner)) throw new Error('Partnership not found')
    if (sourceUrl !== null && !isCanonicalWebsite(sourceUrl)) throw new Error('A logo source must be a public https address.')
    return JSON.stringify(await this.logos.save(partner, base64, sourceUrl))
  }

  /** Read a partnership's saved logo image.
   * @param partner - Existing real partnership id.
   * @returns JSON `{ base64 }`, or JSON null when the partnership has no logo or its file no longer matches the record.
   */
  @Remote
  async logoImage(partner: string): Promise<string> {
    if (this.examplePortfolioOnly) return 'null'
    await this.ready
    const record = (await this.file.read()).partners.find(item => item.id === partner)
    if (!record) throw new Error('Partnership not found')
    const base64 = record.logo === null ? null : await this.logos.read(partner, record.logo)
    return JSON.stringify(base64 === null ? null : { base64 })
  }

  /** List or retrieve a partnership's attached originals.
   * @param partner - Existing real partnership id.
   * @param id - Attachment id, or null to list metadata.
   * @returns Validated attachment JSON.
   */
  @Remote
  async agreementFiles(partner: string, id: string | null): Promise<string> {
    if (this.examplePortfolioOnly) return '[]'
    await this.ready
    if (!(await this.file.read()).partners.some(record => record.id === partner)) throw new Error('Partnership not found')
    return JSON.stringify(id === null ? await this.agreements.list(partner) : await this.agreements.read(partner, id))
  }

  /** Find keyword matches in one real partnership's agreement page text. Reads only the local index; sends nothing to a model.
   * @param partner - Existing real partnership id; other partnerships' agreements are never searched.
   * @param query - Untrusted search text; only its letter and digit words are used.
   * @returns JSON `{ match, hits }`: `match` is `all` when every hit holds every word, otherwise `any`; each hit carries
   * `documentId`, `documentName`, `firstPage`, `lastPage`, `excerpt`, and the neighbouring page text `before` and `after`, or null.
   */
  @Remote
  async searchAgreements(partner: string, query: string): Promise<string> {
    await this.ready
    if (!(await this.file.read()).partners.some(record => record.id === partner)) throw new Error('Partnership not found')
    return JSON.stringify(await this.agreements.search(partner, query, this.searchMaxQueryCharacters, this.searchLimits))
  }

  /** Attach an original without extracting or approving facts.
   * @param partner - Existing real partnership id.
   * @param name - Display file name.
   * @param base64 - Original PDF bytes.
   * @returns New attachment metadata as JSON.
   */
  @Remote
  async attachAgreement(partner: string, name: string, base64: string): Promise<string> {
    await this.ready
    if (!(await this.file.read()).partners.some(record => record.id === partner)) throw new Error('Partnership not found')
    return JSON.stringify(await this.agreements.add(partner, name, base64))
  }

  /** Save local PDF text before model extraction, or confirm already-extracted facts.
   * @param partner - Existing real partnership id.
   * @param id - Immutable original identifier.
   * @param review - Confirm a ready report instead of invoking the model.
   * @param signal - Caller cancellation.
   * @returns Persisted report; model failure retains local text for a retry.
   */
  @Remote
  async processAgreement(partner: string, id: string, review: boolean, signal: AbortSignal): Promise<string> {
    await this.ready
    const record = (await this.file.read()).partners.find(item => item.id === partner)
    if (!record) throw new Error('Partnership not found')
    const original = await this.agreements.read(partner, id)
    const key = partner + ':' + id
    if (this.processing.has(key)) throw new Error('This agreement is already processing.')
    this.processing.add(key)
    try {
      const existing = await this.agreements.report(partner, id)
      if (existing?.status === 'ready') {
        if (review) await this.agreements.saveReport(partner, id, { ...existing, reviewed: true })
        return JSON.stringify({ ...existing, reviewed: review || existing.reviewed })
      }
      if (review) throw new Error('Process this agreement before confirming its facts.')
      let localText = await this.agreements.localText(partner, id)
      try {
        if (!currentPdfText(localText, original.base64, this.sparsePageCharacters)) {
          localText = null
          localText = {
            originalDigest: pdfDigest(original.base64), extractorVersion: PDF_TEXT_VERSION,
            ...await pdfPages(original.base64, this.readingLimits, signal),
            sparseCharacters: this.sparsePageCharacters,
            extractedAt: new Date().toISOString(),
          }
          await this.agreements.saveLocalText(partner, id, localText)
        }
        const pages = localText.pages
        const pageStates = localText.pageStates
        if (!pages.some(text => text.length > 0)) {
          throw new Error('No readable PDF text was found. Image-only pages may need text recognition; review the page reading results.')
        }
        const { extraction, sessionId } = await this.extractPages(record, original.name, id, pages, pageStates, 'agreement-reading', signal)
        signal.throwIfAborted()
        await this.agreements.saveReport(partner, id, { status: 'ready', reviewed: false, error: null, pages, pageStates, extraction, processedAt: new Date().toISOString(), sessionId })
      } catch (error) {
        await this.agreements.saveReport(partner, id, { status: 'error', reviewed: false, error: error instanceof Error ? error.message : String(error), pages: localText?.pages ?? [], pageStates: localText?.pageStates, extraction: null, processedAt: new Date().toISOString(), sessionId: null })
      }
      return JSON.stringify(await this.agreements.report(partner, id))
    } finally { this.processing.delete(key) }
  }

  /** Extract for a one-shot draft scope; its in-memory turn is dropped so no document-derived text is retained. */
  private async extractDraftPages(
    record: Partnership, documentName: string, pages: string[], pageStates: PdfPageState[], task: ModelTask, signal: AbortSignal,
  ): Promise<AgreementExtraction> {
    try { return (await this.extractPages(record, documentName, record.id, pages, pageStates, task, signal)).extraction } finally {
      this.extractor.forget(record.id, false)
    }
  }

  private async extractPages(
    record: Partnership, documentName: string, scope: string, pages: string[], pageStates: PdfPageState[] | undefined, task: ModelTask,
    signal: AbortSignal,
  ): Promise<{ extraction: AgreementExtraction; sessionId: string }> {
    const selection = this.modelFor(task)
    await this.assertModelAvailable(selection, true)
    const turn = await this.extractor.ask({
      scope, examples: false, mode: 'ask', view: defaultDashboard(), prompt: task === 'agreement-reading' ? AGREEMENT_REVIEW_PROMPT : EXTRACTION_PROMPT,
      ...(selection === undefined ? {} : { modelSelection: selection }),
    }, [record], signal, { kind: 'agreement', text: JSON.stringify({ document: documentName, pageStates, pages: pages.map((text, i) => ({ page: i + 1, text })) }) }, task)
    return { extraction: validateExtraction(JSON.parse(turn.answer), pages), sessionId: turn.sessionId }
  }

  private async readLocalPages(base64: string, signal: AbortSignal): Promise<{ pages: string[]; pageStates: PdfPageState[] }> {
    decodePdfUpload(base64, this.documentMaxBytes)
    const { pages, pageStates } = await pdfPages(base64, this.readingLimits, signal)
    if (!pages.some(text => text.length > 0)) {
      throw new Error('No readable PDF text was found. Image-only pages may need text recognition; review the page reading results.')
    }
    return { pages, pageStates }
  }

  /** Reuse the most recent preflight by file digest, including when the provider needs a retry. */
  private async readDraftPages(base64: string, signal: AbortSignal) {
    signal.throwIfAborted()
    const digest = base64.length <= Math.ceil(this.documentMaxBytes / 3) * 4 ? pdfDigest(base64) : null
    if (digest === null) return this.readLocalPages(base64, signal)
    const cached = this.draftPages
    if (cached?.digest === digest) return cached.result
    const result = await this.readLocalPages(base64, signal)
    signal.throwIfAborted()
    clearTimeout(this.draftPagesExpiry)
    this.draftPages = { digest, result }
    this.draftPagesExpiry = setTimeout(() => { this.draftPages = null }, 300_000)
    this.draftPagesExpiry.unref()
    return result
  }

  /** Read an uploaded PDF locally before any partnership exists; stores nothing.
   * Writes no Partnerds data and sends no model request. The latest preflight stays in memory for up to five minutes.
   * @param base64 - PDF bytes.
   * @param signal - Caller cancellation.
   * @returns JSON `{ pages, pageStates }`.
   */
  @Remote
  async readAgreementDraft(base64: string, signal: AbortSignal): Promise<string> {
    await this.ready
    return JSON.stringify(await this.readDraftPages(base64, signal))
  }

  /** Read an uploaded PDF and extract cited facts for a not-yet-created partnership; stores nothing.
   * Writes no Partnerds data; the model request is logged as a Harness session like any other extraction and no in-memory history is kept.
   * @param name - Proposed partnership name.
   * @param base64 - PDF bytes.
   * @param signal - Caller cancellation.
   * @returns JSON `{ pages, pageStates, extraction }`; model and validation failures reject.
   */
  @Remote
  async extractAgreementDraft(name: string, base64: string, signal: AbortSignal): Promise<string> {
    await this.ready
    const record = draftRecord(name)
    const { pages, pageStates } = await this.readDraftPages(base64, signal)
    const extraction = await this.extractDraftPages(record, 'Uploaded agreement', pages, pageStates, 'agreement-reading', signal)
    return JSON.stringify({ pages, pageStates, extraction })
  }

  /** Extract cited facts from pasted context for a not-yet-created partnership; stores nothing.
   * Writes no Partnerds data; the model request is logged as a Harness session like any other extraction and no in-memory history is kept.
   * @param name - Proposed partnership name.
   * @param text - Context pasted from another tool; treated as untrusted evidence.
   * @param signal - Caller cancellation.
   * @returns JSON `{ extraction }`; model and validation failures reject.
   */
  @Remote
  async extractContextDraft(name: string, text: string, signal: AbortSignal): Promise<string> {
    await this.ready
    const record = draftRecord(name)
    const page = text.trim()
    if (!page) throw new Error('Paste some context first.')
    if (page.length > this.documentMaxCharacters) throw new Error('The pasted context is too long.')
    const extraction = await this.extractDraftPages(record, 'Pasted partnership context', [page], [{ page: 1, status: 'readable', error: null }], 'context-import', signal)
    return JSON.stringify({ extraction })
  }

  /** Store an upload and an already-reviewed extraction after the partnership exists.
   * @param partner - Existing real partnership id.
   * @param id - Client-chosen UUID not yet used by this partnership.
   * @param name - Display file name.
   * @param base64 - Original PDF bytes.
   * @param extractionJson - Reviewed extraction; refused unless every cited quote is on its page.
   * @returns New attachment metadata as JSON.
   */
  @Remote
  async attachReviewedAgreement(partner: string, id: string, name: string, base64: string, extractionJson: string): Promise<string> {
    await this.ready
    if (!(await this.file.read()).partners.some(record => record.id === partner)) throw new Error('Partnership not found')
    // Local reading has no caller signal here; the reading deadline is the same one pdfPages enforces for processAgreement.
    const signal = AbortSignal.timeout(this.readingLimits.timeoutMs)
    const local = await this.readLocalPages(base64, signal)
    const extraction = validateExtraction(JSON.parse(extractionJson), local.pages)
    const summary = await this.agreements.add(partner, name, base64, id)
    await this.agreements.saveLocalText(partner, summary.id, {
      originalDigest: pdfDigest(base64), extractorVersion: PDF_TEXT_VERSION, ...local,
      sparseCharacters: this.sparsePageCharacters, extractedAt: new Date().toISOString(),
    })
    const report = { status: 'ready' as const, reviewed: true, error: null, ...local, extraction, processedAt: new Date().toISOString(), sessionId: null }
    await this.agreements.saveReport(partner, summary.id, report)
    return JSON.stringify({ ...summary, report })
  }

  /** Read the selected conversation without including other partnerships.
   * @param scope - Null for portfolio, otherwise partnership id.
   * @param examples - Separate example history.
   * @param conversationId - Optional partnership chat id.
   * @param exampleName - Name supplied for a memory-only example partner.
   * @returns Completed conversation as JSON.
   */
  @Remote
  async conversation(scope: string | null, examples: boolean, conversationId?: string, exampleName?: string): Promise<string> {
    const useExamples = this.examplePortfolioOnly ? true : examples
    if (!useExamples) await this.ready
    if (conversationId === undefined) return JSON.stringify(await this.assistant.read(scope, useExamples))
    const partner = await this.findPartner(scope, useExamples, exampleName)
    return JSON.stringify(await this.conversations.read(partner.id, partner.name, useExamples, conversationId))
  }

  private async findPartner(scope: string | null, examples: boolean, exampleName?: string) {
    const partner = (examples ? examplePortfolio() : (await this.file.read()).partners).find(item => item.id === scope)
    if (!partner && examples && scope && exampleName && exampleName.length <= 200) return { id: scope, name: exampleName }
    if (!partner) throw new Error('Partnership not found')
    return partner
  }

  /** List the conversations beneath a partnership folder.
   * @param scope - Partnership id.
   * @param examples - Whether to use memory-only examples.
   * @param exampleName - Name supplied for a memory-only example partner.
   * @returns Serialized conversation summaries.
   */
  @Remote
  async conversationList(scope: string, examples: boolean, exampleName?: string): Promise<string> {
    const useExamples = this.examplePortfolioOnly ? true : examples
    if (!useExamples) await this.ready
    const partner = await this.findPartner(scope, useExamples, exampleName)
    return JSON.stringify(await this.conversations.list(partner.id, partner.name, useExamples))
  }

  /** Create a separate conversation beneath a partnership folder.
   * @param scope - Partnership id.
   * @param examples - Whether to use memory-only examples.
   * @param exampleName - Name supplied for a memory-only example partner.
   * @returns Serialized new conversation metadata.
   */
  @Remote
  async conversationCreate(scope: string, examples: boolean, exampleName?: string): Promise<string> {
    const useExamples = this.examplePortfolioOnly ? true : examples
    if (!useExamples) await this.ready
    const partner = await this.findPartner(scope, useExamples, exampleName)
    return JSON.stringify(await this.conversations.create(partner.id, partner.name, useExamples))
  }

  /** Archive or restore a selected partnership conversation without deleting its messages.
   * @param scope - Partnership id.
   * @param examples - Whether to use memory-only examples.
   * @param id - Existing conversation id.
   * @param archived - Whether the conversation is archived.
   * @param exampleName - Name supplied for a memory-only example partner.
   */
  @Remote
  async conversationArchive(scope: string, examples: boolean, id: string, archived: boolean, exampleName?: string): Promise<void> {
    const useExamples = this.examplePortfolioOnly ? true : examples
    if (!useExamples) await this.ready
    const partner = await this.findPartner(scope, useExamples, exampleName)
    await this.conversations.setArchived(partner.id, useExamples, id, archived)
  }

  private async modelCatalog() {
    const groups = (await Promise.all(this.ctx.llm.listProviders().map(async (provider) => {
      try {
        return {
          id: provider.id,
          name: provider.name,
          models: (await this.ctx.llm.listModels(provider.id)).map(model => ({ id: model.id, name: model.name })),
        }
      } catch { return null }
    }))).filter((group): group is { id: string; name: string; models: { id: string; name: string }[] } => group !== null)
      .filter(group => group.models.length > 0)
    return { default: this.ctx.agentDefaultModel.currentSelection(), groups }
  }

  /** Resolve the model one job uses when its request names none.
   * @param task - Job the request performs.
   * @returns The model chosen for the job on the Models page, else the composition's summary model for meeting summaries, else
   *   undefined, which means the default model.
   */
  private modelFor(task: ModelTask): JobModel | undefined { return jobSelection(this.jobModels(), task) }

  /** Refuse a model the catalog no longer lists.
   * @param selection - Model to check; undefined means the default model and is not checked.
   * @param chosenForJob - Whether the model came from the per-job setting, which names the Models page in the error.
   */
  private async assertModelAvailable(selection: AssistantRequest['modelSelection'], chosenForJob = false): Promise<void> {
    if (selection === undefined) return
    const catalog = await this.modelCatalog()
    const available = catalog.groups.some(group => group.id === selection.provider
      && group.models.some(model => model.id === selection.model))
    if (available) return
    throw new Error(chosenForJob
      ? 'The model chosen for this job on the Models page is no longer available. Choose another model there.'
      : 'The selected model is no longer available. Choose another model.')
  }

  /** Report the model chosen for each job, with the models it may be set to.
   * @returns JSON `{ jobs, catalog, writable }`: `jobs` maps each job to `{ provider, model }`, or to null when it follows the default
   *   model; `catalog` is the routable model list with the default model; `writable` is whether {@link setJobModel} can save.
   */
  @Remote
  async jobModelChoices(): Promise<string> {
    const jobs = Object.fromEntries(modelTask.options.map(task => [task, this.modelFor(task) ?? null]))
    return JSON.stringify({ jobs, catalog: await this.modelCatalog(), writable: this.ctx.get('settings')?.writable === true })
  }

  /** Choose the model one job uses when its request names none, or set it to follow the default model.
   * @param task - Job name.
   * @param modelJson - JSON `{ provider, model }` from the catalog, or null for the default model.
   * @returns The same JSON as {@link jobModelChoices} after the save.
   */
  @Remote
  async setJobModel(task: string, modelJson: string | null): Promise<string> {
    try {
      const job = modelTask.parse(task)
      const selection = modelJson === null ? null : modelSelectionSchema.parse(JSON.parse(modelJson))
      if (selection !== null) await this.assertModelAvailable(selection)
      const settings = this.ctx.get('settings')
      if (!settings?.writable) throw new Error('Model choices cannot be saved here.')
      await settings.mutate(MODEL_JOBS_SETTINGS_NAMESPACE, [{ op: 'set', path: [job], value: selection }])
      return await this.jobModelChoices()
    } catch (error) {
      throw new RemoteError('gateway/bad-request', error instanceof Error ? error.message : String(error), {})
    }
  }

  /** List models available to the partnership prompt.
   * @returns The current provider catalog as JSON.
   */
  @Remote
  async models(): Promise<string> {
    if (!this.examplePortfolioOnly) await this.ready
    return JSON.stringify(await this.modelCatalog())
  }

  /** Answer a scoped question or propose a dashboard change through the configured model. An explicitly attached
   * meeting transcript is read from the selected partnership and provided in place of agreement evidence.
   * @param json - Validated request JSON.
   * @param signal - Caller cancellation.
   * @returns Completed response with an optional inert dashboard proposal.
   */
  @Remote
  async ask(json: string, signal: AbortSignal): Promise<string> {
    try {
      const parsed = assistantRequest.parse(JSON.parse(json))
      if (this.examplePortfolioOnly && !parsed.examples) {
        throw new Error('This public preview uses the fictional example portfolio only.')
      }
      if (!this.examplePortfolioOnly) await this.ready
      const chosen = parsed.modelSelection === undefined ? this.modelFor(conversationTask(parsed.mode)) : undefined
      const request = chosen === undefined ? parsed : { ...parsed, modelSelection: chosen }
      await this.assertModelAvailable(request.modelSelection, chosen !== undefined)
      const records = request.examples ? (request.exampleRecords ?? examplePortfolio()) : (await this.file.read()).partners
      const scoped = request.scope === null ? records : records.filter(partner => partner.id === request.scope)
      if (request.scope !== null && scoped.length !== 1) throw new Error('Partnership not found')
      if (request.transcriptMeetingId !== undefined) {
        const partner = scoped[0]
        const meeting = partner?.meetings.find(item => item.id === request.transcriptMeetingId)
        if (!partner || !meeting) throw new Error('This transcript was not found in the selected partnership.')
        const transcript = await readMeetingTranscript(vaultPaths(this.root), partner.id, meeting, this.summaryMaxTranscriptCharacters)
        const text = JSON.stringify({ meeting: meeting.title, date: meeting.date, file: transcript.name, transcript: transcript.text })
        return JSON.stringify(await this.assistant.ask(request, scoped, signal, { kind: 'transcript', text }))
      }
      const evidence = !request.examples && request.scope !== null ? await this.agreements.list(request.scope) : []
      const context = evidence.length ? JSON.stringify(evidence.map(item => ({ document: item.name, documentId: item.id, status: item.report?.status ?? 'not processed', reviewed: item.report?.reviewed ?? false, pageStates: item.report?.pageStates, pages: item.report?.pages.map((text, i) => ({ page: i + 1, text })), extraction: chatExtraction(item.report?.extraction) }))) : undefined
      return JSON.stringify(await this.assistant.ask(request, scoped, signal, context === undefined ? undefined : { kind: 'agreement', text: context }))
    } catch (error) {
      throw new RemoteError('gateway/bad-request', error instanceof Error ? error.message : String(error), {})
    }
  }

  /** Summarize the transcript Partnerds Pal saved for one meeting, replacing its stored summary record and suggested action items.
   * The meeting's notes are unchanged; the client places the summary in the notes field for review. The model request is logged as a
   * Harness Session and no in-memory history is kept. A failure keeps the previous record.
   * @param partner - Existing real partnership id.
   * @param meetingId - A meeting Partnerds Pal logged for that partnership.
   * @param modelJson - JSON `{ provider, model }` to use, or null for the model chosen for meeting summaries (or the default model when
   *   none is chosen).
   * @param signal - Caller cancellation.
   * @returns JSON `{ summary, actionItems }`: plain text for the meeting's notes and the suggested action items.
   */
  @Remote
  async summarizeMeeting(partner: string, meetingId: string, modelJson: string | null, signal: AbortSignal): Promise<string> {
    try {
      await this.ready
      const selection = modelJson === null ? this.modelFor('meeting-summary') : modelSelectionSchema.parse(JSON.parse(modelJson))
      const record = (await this.file.read()).partners.find(item => item.id === partner)
      if (!record) throw new Error('Partnership not found')
      const meeting = record.meetings.find(item => item.id === meetingId)
      if (!meeting) throw new Error('Meeting not found')
      const stored = await this.runSummary(record, meeting, selection, signal, false)
      return JSON.stringify({ summary: stored.summary, deliverables: stored.deliverables, actionItems: stored.actionItems })
    } catch (error) {
      throw new RemoteError('gateway/bad-request', error instanceof Error ? error.message : String(error), {})
    }
  }

  /** Read one meeting's summary and the suggestions still waiting for a decision. Reads local files only.
   * @param partner - Existing real partnership id.
   * @param meetingId - Meeting id.
   * @returns JSON `MeetingInsights`: `unavailable` for a meeting without a Pal transcript, `none` before any summary, `summarizing`
   *   while one runs, `error` with the stored failure, or `ready` with the summary text and pending `deliverables` and `items`.
   */
  @Remote
  async meetingInsights(partner: string, meetingId: string): Promise<string> {
    if (this.examplePortfolioOnly) return JSON.stringify({ state: 'unavailable' })
    try {
      await this.ready
      const { record, meeting } = await this.findMeeting(partner, meetingId)
      return JSON.stringify(await this.insightsFor(record, meeting))
    } catch (error) {
      throw new RemoteError('gateway/bad-request', error instanceof Error ? error.message : String(error), {})
    }
  }

  /** Summarize one Pal meeting now and put the summary in its notes, as the automatic pass would; a run already in progress is shared.
   * A failure is stored and returned as the `error` state. Any earlier summary record is replaced, keeping decisions already made.
   * @param partner - Existing real partnership id.
   * @param meetingId - Pal meeting whose notes name a transcript.
   * @param modelJson - JSON `{ provider, model }` to use, or null for the model chosen for meeting summaries (or the default model when
   *   none is chosen).
   * @param again - Summarize a meeting that already has a summary, replacing the summary in its notes.
   * @param signal - Caller cancellation.
   * @returns JSON `MeetingInsights` after the run.
   */
  @Remote
  async summarizeMeetingNow(
    partner: string, meetingId: string, modelJson: string | null, again: boolean, signal: AbortSignal,
  ): Promise<string> {
    try {
      await this.ready
      const selection = modelJson === null ? this.modelFor('meeting-summary') : modelSelectionSchema.parse(JSON.parse(modelJson))
      const { record, meeting } = await this.findMeeting(partner, meetingId)
      try { await this.summarizeOnce(record, meeting, selection, signal, again) } catch {
        // The failure is stored, or the model is unavailable; insightsFor reports the stored state either way.
      }
      const { record: latest, meeting: current } = await this.findMeeting(partner, meetingId)
      return JSON.stringify(await this.insightsFor(latest, current))
    } catch (error) {
      throw new RemoteError('gateway/bad-request', error instanceof Error ? error.message : String(error), {})
    }
  }

  /** List the suggested deliverables and action items still waiting for a decision, grouped by the meeting that produced them,
   * newest meeting first. An item whose suggested deliverable was added reports that deliverable as its `deliverableId`.
   * @param partner - Existing real partnership id.
   * @returns JSON array of `{ meetingId, title, date, deliverables, items }`; meetings that were deleted or have nothing pending are
   *   left out.
   */
  @Remote
  async meetingSuggestions(partner: string): Promise<string> {
    if (this.examplePortfolioOnly) return '[]'
    await this.ready
    const record = (await this.file.read()).partners.find(item => item.id === partner)
    if (!record) throw new Error('Partnership not found')
    const records = await this.summaries.list(partner)
    const groups = record.meetings.toSorted((a, b) => b.date.localeCompare(a.date)).flatMap((meeting) => {
      const stored = records.find(entry => entry.meetingId === meeting.id)
      if (!stored) return []
      const { deliverables, items } = pendingSuggestions(stored, record)
      if (deliverables.length === 0 && items.length === 0) return []
      return [{ meetingId: meeting.id, title: meeting.title, date: meeting.date, deliverables, items }]
    })
    return JSON.stringify(groups)
  }

  /** Find a stored real partnership's meeting, or throw.
   * @returns The partnership record and the meeting. */
  private async findMeeting(partner: string, meetingId: string): Promise<{ record: Partnership; meeting: Meeting }> {
    const record = (await this.file.read()).partners.find(item => item.id === partner)
    if (!record) throw new Error('Partnership not found')
    const meeting = record.meetings.find(item => item.id === meetingId)
    if (!meeting) throw new Error('Meeting not found')
    return { record, meeting }
  }

  /** Show the transcript lines around the line a suggested action item came from. Reads the local transcript; sends nothing to a model.
   * @param partner - Existing real partnership id.
   * @param meetingId - Meeting whose summary suggested the item.
   * @param itemId - Suggested action item id.
   * @returns JSON `{ transcript, lines }`: the transcript file name and up to `summaryContextLines` lines before and after the best
   *   matching line, each `{ text, match }`; `lines` is empty when the item has no quote or no transcript line shares a word with it.
   */
  @Remote
  async actionItemContext(partner: string, meetingId: string, itemId: string): Promise<string> {
    try {
      await this.ready
      const { meeting } = await this.findMeeting(partner, meetingId)
      const item = (await this.summaries.read(partner, meetingId))?.actionItems.find(entry => entry.id === itemId)
      if (!item) throw new Error('Suggested action item not found')
      const transcript = await readMeetingTranscript(vaultPaths(this.root), partner, meeting, this.summaryMaxTranscriptCharacters)
      const lines = item.quote === null ? [] : transcriptContext(transcript.text, item.quote, this.summaryContextLines)
      return JSON.stringify({ transcript: transcript.name, lines })
    } catch (error) {
      throw new RemoteError('gateway/bad-request', error instanceof Error ? error.message : String(error), {})
    }
  }

  /** Open a Pal meeting's full transcript in the serving Host's default app for text files.
   * @param partner - Existing real partnership id.
   * @param meetingId - Pal meeting whose notes name its transcript.
   * @param signal - Caller cancellation for the native command.
   */
  @Remote
  async openMeetingTranscript(partner: string, meetingId: string, signal: AbortSignal): Promise<void> {
    try {
      await this.ready
      if (!canOpenNativePath()) throw new Error('The serving Host has no available desktop file opener.')
      const { meeting } = await this.findMeeting(partner, meetingId)
      const transcript = await readMeetingTranscript(vaultPaths(this.root), partner, meeting, this.summaryMaxTranscriptCharacters)
      await openNativePath(transcript.path, signal)
    } catch (error) {
      throw new RemoteError('gateway/bad-request', error instanceof Error ? error.message : String(error), {})
    }
  }

  /** Record that the user added a suggested deliverable, with the action items added as tasks under it, or dismissed it.
   * @param partner - Existing real partnership id.
   * @param meetingId - Meeting whose summary suggested the deliverable.
   * @param suggestionId - Suggested deliverable id.
   * @param status - `added` or `dismissed`.
   * @param deliverableId - Id of the deliverable the client saved, required when added and refused when dismissed.
   * @param itemIdsJson - JSON array of the action item ids added as tasks with it; empty when dismissed.
   * @returns JSON of the updated suggestion.
   */
  @Remote
  async resolveDeliverableSuggestion(
    partner: string, meetingId: string, suggestionId: string, status: string, deliverableId: string | null, itemIdsJson: string,
  ): Promise<string> {
    await this.ready
    if (status !== 'added' && status !== 'dismissed') throw new Error('Unknown suggestion status')
    const itemIds = z.array(z.string().min(1)).parse(JSON.parse(itemIdsJson))
    const record = (await this.file.read()).partners.find(item => item.id === partner)
    if (!record) throw new Error('Partnership not found')
    if (status === 'added' && !record.deliverables.some(item => item.id === deliverableId)) throw new Error('Deliverable not found')
    if (status === 'dismissed' && (deliverableId !== null || itemIds.length > 0)) throw new Error('A dismissed deliverable adds nothing')
    return JSON.stringify(await this.summaries.resolveDeliverable(partner, meetingId, suggestionId, status, deliverableId, itemIds))
  }

  /** Record that the user added a suggested action item as a task, or dismissed it.
   * @param partner - Existing real partnership id.
   * @param meetingId - Meeting whose summary suggested the item.
   * @param itemId - Suggested action item id.
   * @param status - `added` or `dismissed`.
   * @returns JSON of the updated item.
   */
  @Remote
  async resolveSuggestion(partner: string, meetingId: string, itemId: string, status: string): Promise<string> {
    await this.ready
    if (status !== 'added' && status !== 'dismissed') throw new Error('Unknown suggestion status')
    if (!(await this.file.read()).partners.some(record => record.id === partner)) throw new Error('Partnership not found')
    return JSON.stringify(await this.summaries.resolve(partner, meetingId, itemId, status))
  }

  /** Save a reviewed manual edit without overwriting a concurrent change.
   * @param revision - Last observed revision.
   * @param json - Proposed versioned portfolio JSON.
   * @returns Committed JSON document.
   */
  @Remote
  async write(revision: number, json: string): Promise<string> {
    if (this.examplePortfolioOnly) {
      throw new RemoteError('gateway/bad-request', 'This public preview uses the fictional example portfolio only.', {})
    }
    try { await this.ready; return JSON.stringify(await this.file.write(revision, json)) } catch (error) {
      throw new RemoteError('gateway/bad-request', error instanceof Error ? error.message : String(error), {})
    }
  }

  /** Inspect Tailscale installation, sign-in, and connection status for Other devices settings.
   * @param signal - Caller cancellation.
   * @returns Serialized {@link TailscaleStatus}.
   */
  @Remote
  async tailscaleStatus(signal: AbortSignal): Promise<string> {
    if (!this.deviceSharingEnabled) {
      return JSON.stringify({
        mode: 'mock',
        state: 'not-installed',
        url: null,
        hostname: null,
        approvalUrl: null,
        autoConnect: false,
        writable: false,
        detail: 'Device sharing is turned off in this public build.',
      })
    }
    try { return JSON.stringify(await this.tailscale.status(signal)) } catch (error) {
      throw new RemoteError('gateway/bad-request', error instanceof Error ? error.message : String(error), {})
    }
  }

  /** Connect Tailscale to this running Partnerds server and persist auto-reconnect.
   * @param signal - Caller cancellation.
   * @returns Serialized {@link TailscaleStatus} after connecting.
   */
  @Remote
  async tailscaleConnect(signal: AbortSignal): Promise<string> {
    if (!this.deviceSharingEnabled) {
      throw new RemoteError('gateway/bad-request', 'Device sharing is turned off in this public build.', {})
    }
    try { return JSON.stringify(await this.tailscale.connect(signal)) } catch (error) {
      throw new RemoteError('gateway/bad-request', error instanceof Error ? error.message : String(error), {})
    }
  }

  /** Disconnect Tailscale access and turn off auto-reconnect.
   * @param signal - Caller cancellation.
   * @returns Serialized {@link TailscaleStatus} after disconnecting.
   */
  @Remote
  async tailscaleDisconnect(signal: AbortSignal): Promise<string> {
    if (!this.deviceSharingEnabled) {
      throw new RemoteError('gateway/bad-request', 'Device sharing is turned off in this public build.', {})
    }
    try { return JSON.stringify(await this.tailscale.disconnect(signal)) } catch (error) {
      throw new RemoteError('gateway/bad-request', error instanceof Error ? error.message : String(error), {})
    }
  }

  /** Mint an on-demand authenticated pairing URL for the currently connected Tailscale address.
   * @param signal - Caller cancellation.
   * @returns Serialized `{ url, pairingUrl }`; the launch token is never logged or persisted.
   */
  @Remote
  async tailscalePairingLink(signal: AbortSignal): Promise<string> {
    if (!this.deviceSharingEnabled) {
      throw new RemoteError('gateway/bad-request', 'Device sharing is turned off in this public build.', {})
    }
    try { return JSON.stringify(await this.tailscale.pairingLink(signal)) } catch (error) {
      throw new RemoteError('gateway/bad-request', error instanceof Error ? error.message : String(error), {})
    }
  }
}

export default Partnerds
