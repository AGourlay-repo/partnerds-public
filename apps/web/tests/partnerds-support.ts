/**
 * Shared plumbing for the Partnerds recorded-session snapshot tests: scenario setup and cleanup, authenticated Remote calls,
 * partnership records, and Harness Session capture. Each test keeps its own scenario steps and assertions.
 */
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect } from 'vitest'
import { chromium, type Browser, type Page } from 'playwright'
import {
  normalizeSessionSnapshots, redactSessionSnapshotIds, scrubSessionSnapshot, type NormalizeContext,
} from '@deepseek-ai/dsh-session-snapshot'
import { prepareSessionSnapshotFixtureForComparison } from '@deepseek-ai/dsh-llm-replay'
import { sessionFormatCatalog } from '@deepseek-ai/dsh-session-format-catalog'
import type { Session } from '@deepseek-ai/dsh-session'
import type { SessionFormatEvent } from '@deepseek-ai/dsh-session-format'
import { compareOrRefreshGolden, launchWebScaffold, normalizeWebSessionVolatiles, type WebScaffold } from './scaffold.ts'
import { newEnglishPage } from './support.ts'

const PARTNERDS_PACKAGE_JSON = fileURLToPath(new URL('../../../packages/experimental/partnerds/package.json', import.meta.url))

/**
 * Read the value of a successful Partnerds Remote response.
 * @param body - Parsed Remote response body.
 * @returns the response's `result.value`; the calling test fails when `result.ok` is not true.
 */
export function successfulValue(body: unknown): unknown {
  const result = body as { result?: { ok?: boolean; value?: unknown } }
  expect(result.result?.ok, JSON.stringify(body)).toBe(true)
  return result.result?.value
}

/**
 * Build a stored partnership with no term, deliverables, tasks, or meetings.
 * @param id - Partnership id.
 * @param name - Partnership name.
 * @param created - Creation date as `YYYY-MM-DD`; it is also the first stage-history date.
 * @returns a partnership record in the stored portfolio format.
 */
export function partnershipRecord(id: string, name: string, created: string): object {
  return {
    id, name, summary: '', example: false, created, summaryEvidence: null,
    stageHistory: [{ date: created, stage: 'prospect' }], attention: { status: 'unknown', reasons: [] }, commitments: [],
    term: { start: null, startEvidence: null, end: null, endEvidence: null, value: null, valueEvidence: null },
    deliverables: [], meetings: [], extensions: {},
  }
}

/** One booted Partnerds scenario: its folders, authenticated Remote calls, browser page, and replayed Session. */
export interface PartnerdsRun {
  /** Scenario folder holding `cordis.patch.yml` and the goldens. */
  readonly directory: string
  /** Temporary Partnerds data folder; `.partnerds/portfolio.json` is written here. */
  readonly root: string
  /** The booted Web scaffold. */
  readonly scaffold: WebScaffold
  /**
   * Call a Partnerds Remote method and require HTTP 200.
   * @param method - Method name below `partnerds/`.
   * @param args - Method arguments.
   * @returns the parsed response body, whether or not the call succeeded.
   */
  call(method: string, args?: Record<string, unknown>): Promise<unknown>
  /**
   * Call a Partnerds Remote method and require `result.ok`.
   * @param method - Method name below `partnerds/`.
   * @param args - Method arguments.
   * @returns the response's `result.value`.
   */
  invoke(method: string, args?: Record<string, unknown>): Promise<unknown>
  /**
   * Open the scaffold's authenticated page in a new English-language browser; the run closes the browser on exit.
   * @returns the loaded page.
   */
  openPage(): Promise<Page>
  /**
   * The Harness Session the replayed model call created.
   * @returns that Session; throws when the run replays no fixture or no Session was created.
   */
  session(): Session
}

/** Options for {@link runPartnerdsScenario}. */
export interface PartnerdsScenarioOptions {
  /** Scenario folder under `snapshots/web/`. */
  directory: string
  /** Replay `session.v3.jsonl` from the scenario folder as the extraction model's answer; defaults to no model fixture. */
  replay?: boolean
  /** Prepare the temporary data folder before the scaffold boots. */
  prepareData?: (root: string) => Promise<void>
}

/**
 * Boot the Partnerds Web scaffold over a temporary data folder, run one scenario, and release every resource afterwards.
 * `PARTNERDS_TEST_DATA` points at the temporary folder for the duration of the run and is restored before returning.
 * @param options - Scenario folder, model replay, and data-folder preparation.
 * @param body - Scenario steps; a failure is rethrown together with any cleanup failures.
 */
export async function runPartnerdsScenario(
  options: PartnerdsScenarioOptions,
  body: (run: PartnerdsRun) => Promise<void>,
): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), 'partnerds-snapshot-'))
  const previous = process.env.PARTNERDS_TEST_DATA
  process.env.PARTNERDS_TEST_DATA = root
  let scaffold: WebScaffold | undefined
  const browsers: Browser[] = []
  let failure: unknown
  try {
    await options.prepareData?.(root)
    scaffold = await launchWebScaffold({
      extraOverlayPath: join(options.directory, 'cordis.patch.yml'),
      extraInstallAnchors: [PARTNERDS_PACKAGE_JSON],
      ...(options.replay === true
        ? { replayFixture: join(options.directory, 'session.v3.jsonl'), compareReplaySession: false }
        : {}),
    })
    const booted = scaffold
    let created: Session | undefined
    if (options.replay === true) booted.ctx.on('session/created', (session) => { created = session })
    const call = async (method: string, args: Record<string, unknown> = {}): Promise<unknown> => {
      const response = await booted.hostFetch(`/api/partnerds/${method}`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ type: 'client-request', rpcId: `fixture-${method}`, method: `partnerds/${method}`, payload: { args } }),
      })
      expect(response.status).toBe(200)
      return await response.json()
    }
    await body({
      directory: options.directory,
      root,
      scaffold: booted,
      call,
      invoke: async (method, args) => successfulValue(await call(method, args)),
      openPage: async () => {
        const browser = await chromium.launch()
        browsers.push(browser)
        const page = await newEnglishPage(browser)
        await page.goto(booted.authenticatedUrl, { waitUntil: 'load' })
        return page
      },
      session: () => {
        if (created === undefined) throw new Error('Partnerds extraction created no Harness Session')
        return created
      },
    })
  } catch (error) {
    failure = error
    throw error
  } finally {
    const cleanupErrors: unknown[] = []
    for (const browser of browsers) await browser.close().catch((error: unknown) => { cleanupErrors.push(error) })
    await scaffold?.close().catch((error: unknown) => { cleanupErrors.push(error) })
    if (previous === undefined) delete process.env.PARTNERDS_TEST_DATA
    else process.env.PARTNERDS_TEST_DATA = previous
    await rm(root, { recursive: true, force: true }).catch((error: unknown) => { cleanupErrors.push(error) })
    if (cleanupErrors.length) {
      throw new AggregateError(failure === undefined ? cleanupErrors : [failure, ...cleanupErrors], 'Partnerds snapshot cleanup failed')
    }
  }
}

/**
 * Replace the portfolio with one partnership.
 * @param run - The booted scenario.
 * @param partner - Partnership record, such as the result of {@link partnershipRecord}.
 */
export async function seedPartnership(run: PartnerdsRun, partner: object): Promise<void> {
  const empty = JSON.parse(String(await run.invoke('read', {}))) as { revision: number; partners: unknown[] }
  await run.invoke('write', { revision: empty.revision, json: JSON.stringify({ ...empty, partners: [partner] }) })
}

/**
 * Store a PDF as the partnership's agreement named `fixture.pdf`.
 * @param run - The booted scenario.
 * @param partner - Partnership id.
 * @param pdf - Original PDF bytes.
 * @returns the stored agreement id.
 */
export async function attachAgreement(run: PartnerdsRun, partner: string, pdf: Buffer): Promise<string> {
  const stored = JSON.parse(String(await run.invoke('attachAgreement', { partner, name: 'fixture.pdf', base64: pdf.toString('base64') }))) as { id: string }
  return stored.id
}

/**
 * Process a stored agreement without review.
 * @param run - The booted scenario.
 * @param partner - Partnership id.
 * @param id - Stored agreement id.
 * @returns the parsed processing report, typed by the caller.
 */
export async function processAgreement<Report>(run: PartnerdsRun, partner: string, id: string): Promise<Report> {
  return JSON.parse(String(await run.invoke('processAgreement', { partner, id, review: false }))) as Report
}

/**
 * Compare the Harness Session the run created with the scenario's `session.v3.jsonl`; refresh mode rewrites that file first.
 * @param run - A booted scenario that replays a model fixture.
 * @param volatile - Optional rewrite of values the product generates per run, applied to the recorded log before comparison.
 * @returns the raw Session log and normalization context, for goldens derived from the request.
 */
export async function compareRecordedSession(
  run: PartnerdsRun, volatile: (log: string) => string = log => log,
): Promise<{ raw: string; context: NormalizeContext }> {
  const session = run.session()
  const raw = [
    JSON.stringify(sessionFormatCatalog.encodeCurrentHeader(
      { ...session.header, delegationDepth: 0 }, session.inheritedEventCount,
    )),
    ...(session.snapshotEvents() as readonly SessionFormatEvent[])
      .map(event => JSON.stringify(sessionFormatCatalog.encodeCurrentEvent(event))),
    '',
  ].join('\n')
  const currentDate = /(\\"today\\":\\")\d{4}-\d{2}-\d{2}/g
  const normalized = volatile(normalizeWebSessionVolatiles(raw)).replace(currentDate, '$1{{today}}')
  const prepared = prepareSessionSnapshotFixtureForComparison(normalized)
  const context = { sessionIds: [String(session.id)], cwd: run.root }
  const stable = redactSessionSnapshotIds([scrubSessionSnapshot(prepared)])[0]
  if (stable === undefined) throw new Error('Partnerds extraction produced no comparable Session')
  const sessionPath = join(run.directory, 'session.v3.jsonl')
  if (run.scaffold.mode === 'refresh') {
    await compareOrRefreshGolden(sessionPath, stable.trimEnd(), run.scaffold.mode)
  }
  const expectedSession = await readFile(sessionPath, 'utf8')
  expect(normalizeSessionSnapshots([stable], { sessionIds: ['{{session:1}}'], cwd: '{{cwd}}' }))
    .toEqual(normalizeSessionSnapshots([expectedSession], { sessionIds: ['{{session:1}}'], cwd: '{{cwd}}' }))
  return { raw, context }
}
