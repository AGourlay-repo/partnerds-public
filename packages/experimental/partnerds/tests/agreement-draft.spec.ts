/** Draft reading and extraction store nothing; a reviewed agreement is stored only for an existing partnership. */
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import DefaultModel from '@deepseek-ai/dsh-agent-default-model'
import { LlmAdapter, type GenerateOptions, type StreamChunk } from '@deepseek-ai/dsh-llm'
import Partnerds from '../src/index.ts'
import { AgreementFiles } from '../src/attachments.ts'
import { reportSchema } from '../src/agreement-context.ts'
import { calendarDate, createPartnership, type PartnershipId } from '../src/domain.ts'
import { VaultPortfolioFile } from '../src/vault-storage.ts'
import { searchablePdf } from './pdf-fixture.ts'

class FixtureAdapter extends LlmAdapter {
  requests: GenerateOptions[] = []
  output = ''
  failure: Error | undefined
  override listModels() { return Promise.resolve([{ provider: 'fixture', id: 'fixture', name: 'Fixture' }]) }
  async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.requests.push(options)
    if (this.failure) throw this.failure
    const text = this.output
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text }
    yield { type: 'block-end', index: 0, block: { type: 'text', text } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

const pages = ['Report due December 1, 2026.', 'Payment is CAD 100.']
const extraction = {
  summary: 'A reporting and payment agreement.', value: null, term: { start: null, end: null }, deliverables: [],
  items: [{ title: 'Send the report', owner: null, due: '2026-12-01', timing: null, deliverable: null, page: 1, quote: 'Report due December 1, 2026.' }],
}
const limits = { timeoutMs: 5000, maxTokens: 4096, maxContextCharacters: 60000,
  sparsePageCharacters: 40, documentMaxBytes: 5242880, documentMaxPages: 200,
  documentMaxCharacters: 1000000, documentTimeoutMs: 30000, externalRefreshMs: 3000,
  logoTimeoutMs: 15000, logoPageMaxBytes: 1048576, logoImageMaxBytes: 2097152, logoMaxCandidates: 6,
  searchContextCharacters: 240, searchMaxPassages: 10, searchMaxQueryCharacters: 200,
  summaryMaxTranscriptCharacters: 200000, summaryMaxContextCharacters: 240000, summaryContextLines: 4,
  summaryMaxTokens: 16000, extractionMaxTokens: 16000, extractionTimeoutMs: 5000, autoSummarize: false, pro: false,
  examplePortfolioOnly: false, defaultMode: 'real' as const, storageScope: 'default' as const,
  allowExternalLogoLookup: true, deviceSharingEnabled: true }
const signal = new AbortController().signal
const pdf = () => searchablePdf(pages).toString('base64')
const requestText = (adapter: FixtureAdapter) => adapter.requests[0]?.messages.flatMap(m => m.content)
  .filter(block => block.type === 'text').map(block => block.text).join('\n') ?? ''

interface Env {
  service: Partnerds
  adapter: FixtureAdapter
  directory: string
  partnerId: PartnershipId
}

async function withService(run: (env: Env) => Promise<void>, config: Partial<typeof limits> = {}): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), 'partnerds-draft-'))
  const ctx = new Context()
  try {
    await mountAgentLoopTestDependencies(ctx)
    await mountAgentLoopTestHarness(ctx)
    await ctx.plugin(DefaultModel, { provider: 'fixture', model: 'fixture' })
    const adapter = new FixtureAdapter()
    adapter.output = JSON.stringify({ answer: JSON.stringify(extraction), dashboard: null })
    ctx.effect(() => ctx.llm.registerAdapter(['fixture'], adapter))
    const portfolio = new VaultPortfolioFile(directory)
    const partner = createPartnership('fixture-partner' as PartnershipId, 'Fixture partner', calendarDate('2026-10-02'))
    await portfolio.write(0, JSON.stringify({ ...await portfolio.read(), partners: [partner] }))
    const service = new Partnerds(ctx, { dataDirectory: directory, ...limits, ...config })
    await service.agreementFiles(partner.id, null)
    await run({ service, adapter, directory, partnerId: partner.id })
  } finally {
    await ctx.fiber.dispose()
    await rm(directory, { recursive: true, force: true })
  }
}

type Draft = { pages: string[]; pageStates: unknown[]; extraction: { summary: string; items: unknown[] } }
const listing = (directory: string) => readdir(directory, { recursive: true }).then(names => names.sort())

test('reading a draft returns pages and states and stores nothing', async () => {
  await withService(async ({ service, directory }) => {
    const before = await listing(directory)
    const read = (JSON.parse(await service.readAgreementDraft(pdf(), signal)) as Draft)
    expect(read).toEqual({ pages, pageStates: [{ page: 1, status: 'readable', error: null }, { page: 2, status: 'readable', error: null }] })
    expect(await listing(directory)).toEqual(before)
    await expect(service.readAgreementDraft(searchablePdf(['']).toString('base64'), signal)).rejects.toThrow('No readable PDF text was found')
    await expect(service.readAgreementDraft('not a pdf', signal)).rejects.toThrow('valid base64')
  }, { sparsePageCharacters: 10 })
})

test('extracting a draft validates cited facts for an unknown name and stores nothing', async () => {
  await withService(async ({ service, adapter, directory }) => {
    const before = await listing(directory)
    const draft = (JSON.parse(await service.extractAgreementDraft('  Brand new partner ', pdf(), signal)) as Draft)
    expect(draft.pages).toEqual(pages)
    expect(draft.pageStates).toHaveLength(2)
    expect(draft.extraction).toMatchObject({ summary: extraction.summary, items: [{ title: 'Send the report', page: 1 }] })
    expect(adapter.requests).toHaveLength(1)
    expect(requestText(adapter)).toContain('Uploaded agreement')
    expect(await listing(directory)).toEqual(before)
    await expect(service.extractAgreementDraft('  ', pdf(), signal)).rejects.toThrow('Partnership name is required')
    expect(adapter.requests).toHaveLength(1)
    await expect(service.extractAgreementDraft('x'.repeat(201), pdf(), signal)).rejects.toThrow('Partnership name is too long.')
    await expect(service.extractContextDraft(' '.repeat(5) + 'x'.repeat(201), 'Some context.', signal)).rejects.toThrow('Partnership name is too long.')
    expect(adapter.requests).toHaveLength(1)
  }, { sparsePageCharacters: 10 })
})

test('a model failure rejects draft extraction', async () => {
  await withService(async ({ service, adapter }) => {
    adapter.failure = new Error('Synthetic provider outage')
    await expect(service.extractAgreementDraft('Partner', pdf(), signal)).rejects.toThrow()
    await expect(service.extractContextDraft('Partner', 'Some context.', signal)).rejects.toThrow()
  })
})

test('pasted context is sent as page 1 and stores nothing', async () => {
  await withService(async ({ service, adapter, directory }) => {
    const before = await listing(directory)
    const result = (JSON.parse(await service.extractContextDraft('New partner', '  Report due December 1, 2026.  ', signal)) as Draft)
    expect(Object.keys(result)).toEqual(['extraction'])
    expect(result.extraction.items).toHaveLength(1)
    expect(requestText(adapter)).toContain('Pasted partnership context')
    expect(requestText(adapter)).toContain('"page":1,"text":"Report due December 1, 2026."')
    expect(await listing(directory)).toEqual(before)
    await expect(service.extractContextDraft('New partner', '   ', signal)).rejects.toThrow('Paste some context first.')
    await expect(service.extractContextDraft('New partner', 'x'.repeat(31), signal)).rejects.toThrow('The pasted context is too long.')
    expect(adapter.requests).toHaveLength(1)
  }, { documentMaxCharacters: 30 })
})

test('a reviewed agreement is stored under its chosen id and refuses forged or reused input', async () => {
  await withService(async ({ service, partnerId, directory }) => {
    const id = '11111111-2222-4333-8444-555555555555'
    const summary = (JSON.parse(await service.attachReviewedAgreement(partnerId, id, 'signed.pdf', pdf(), JSON.stringify(extraction))) as unknown)
    expect(summary).toMatchObject({ id, name: 'signed.pdf', report: { status: 'ready', reviewed: true, sessionId: null } })
    const listed = (JSON.parse(await service.agreementFiles(partnerId, null)) as { id: string; report?: unknown }[])
    expect(listed).toHaveLength(1)
    expect(reportSchema.parse(listed[0]?.report)).toMatchObject({ reviewed: true, pages, status: 'ready' })
    const files = new AgreementFiles(directory, limits.documentMaxBytes, limits.searchContextCharacters)
    expect((await files.localText(partnerId, id))?.pages).toEqual(pages)
    expect((await files.read(partnerId, id)).base64).toBe(pdf())

    const forged = { ...extraction, items: [{ ...extraction.items[0], quote: 'Pay a million dollars.' }] }
    const other = '22222222-2222-4333-8444-555555555555'
    await expect(service.attachReviewedAgreement(partnerId, other, 'forged.pdf', pdf(), JSON.stringify(forged))).rejects.toThrow('could not be verified')
    await expect(service.attachReviewedAgreement(partnerId, id, 'again.pdf', pdf(), JSON.stringify(extraction))).rejects.toThrow('This agreement is already stored.')
    await expect(service.attachReviewedAgreement(partnerId, 'not-a-uuid', 'bad.pdf', pdf(), JSON.stringify(extraction))).rejects.toThrow()
    await expect(service.attachReviewedAgreement('missing', other, 'x.pdf', pdf(), JSON.stringify(extraction))).rejects.toThrow('Partnership not found')
    expect((JSON.parse(await service.agreementFiles(partnerId, null)) as unknown[])).toHaveLength(1)
  }, { sparsePageCharacters: 10 })
})

test('draft reading enforces the configured upload limit like an attachment', async () => {
  const original = pdf()
  const bytes = Buffer.from(original, 'base64').length
  await withService(async ({ service }) => {
    await expect(service.readAgreementDraft(original, signal)).rejects.toThrow('configured upload limit')
  }, { documentMaxBytes: Math.floor(bytes / 2) })
  // base64 just short enough to pass the encoded-length check yet longer than the decoded limit
  const padded = Buffer.concat([Buffer.from(original, 'base64'), Buffer.alloc(3 - (bytes % 3 || 3) + 1)])
  await withService(async ({ service }) => {
    await expect(service.readAgreementDraft(padded.toString('base64'), signal)).rejects.toThrow('configured upload limit')
  }, { documentMaxBytes: padded.length - 1 })
})

test('draft extractions leave no in-memory history behind', async () => {
  await withService(async ({ service, adapter }) => {
    const history = () => (service as unknown as { extractor: { transientHistory: Map<string, unknown> } }).extractor.transientHistory
    await service.extractAgreementDraft('Partner', pdf(), signal)
    await service.extractContextDraft('Partner', 'Report due December 1, 2026.', signal)
    expect(adapter.requests).toHaveLength(2)
    expect(history().size).toBe(0)
    adapter.failure = new Error('Synthetic provider outage')
    await expect(service.extractContextDraft('Partner', 'Some context.', signal)).rejects.toThrow()
    expect(history().size).toBe(0)
  }, { sparsePageCharacters: 10 })
})
