/** Local text durability through real Partnerds processing and a keyless agent loop. */
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import DefaultModel from '@deepseek-ai/dsh-agent-default-model'
import { LlmAdapter, type GenerateOptions, type StreamChunk } from '@deepseek-ai/dsh-llm'
import Partnerds from '../src/index.ts'
import { AgreementFiles } from '../src/attachments.ts'
import { reportSchema, validateExtraction } from '../src/agreement-context.ts'
import { calendarDate, createPartnership, type PartnershipId } from '../src/domain.ts'
import { VaultPortfolioFile } from '../src/vault-storage.ts'
import { defaultDashboard } from '../src/schema.ts'
import * as pdfText from '../src/pdf-text.ts'
import { searchablePdf } from './pdf-fixture.ts'

class FixtureAdapter extends LlmAdapter {
  requests: GenerateOptions[] = []
  cancelOnRequest?: AbortController
  output = JSON.stringify({ answer: 'not extraction JSON', dashboard: null })
  override listModels() { return Promise.resolve([{ provider: 'fixture', id: 'fixture', name: 'Fixture' }]) }
  async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.requests.push(options)
    this.cancelOnRequest?.abort(new Error('Synthetic in-flight cancellation'))
    options.signal?.throwIfAborted()
    const text = this.output
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text }
    yield { type: 'block-end', index: 0, block: { type: 'text', text } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

test('document limits resolve independently and reject non-positive configuration', () => {
  expect(Partnerds.Config({ maxContextCharacters: 1000 } as never)).toMatchObject({
    documentMaxBytes: 5242880, documentMaxPages: 200, documentMaxCharacters: 1000000, documentTimeoutMs: 30000,
  })
  for (const field of ['documentMaxBytes', 'documentMaxPages', 'documentMaxCharacters', 'documentTimeoutMs']) {
    expect(() => Partnerds.Config({ [field]: 0 } as never)).toThrow()
  }
})

test('local pages survive model failure and cancellation, and restart retries reuse current text', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'partnerds-processing-'))
  const ctx = new Context()
  const readPages = vi.spyOn(pdfText, 'pdfPages')
  try {
    await mountAgentLoopTestDependencies(ctx)
    await mountAgentLoopTestHarness(ctx)
    await ctx.plugin(DefaultModel, { provider: 'fixture', model: 'fixture' })
    const adapter = new FixtureAdapter()
    ctx.effect(() => ctx.llm.registerAdapter(['fixture'], adapter))
    const portfolio = new VaultPortfolioFile(directory)
    const empty = await portfolio.read()
    const partner = createPartnership('fixture-partner' as PartnershipId, 'Fixture partner', calendarDate('2026-10-02'))
    await portfolio.write(0, JSON.stringify({ ...empty, partners: [partner] }))
    const limits = { dataDirectory: directory, timeoutMs: 5000, maxTokens: 4096, maxContextCharacters: 60000,
      sparsePageCharacters: 40, documentMaxBytes: 5242880, documentMaxPages: 200,
      documentMaxCharacters: 1000000, documentTimeoutMs: 30000, externalRefreshMs: 3000,
      logoTimeoutMs: 15000, logoPageMaxBytes: 1048576, logoImageMaxBytes: 2097152, logoMaxCandidates: 6,
      searchContextCharacters: 240, searchMaxPassages: 10, searchMaxQueryCharacters: 200,
      summaryMaxTranscriptCharacters: 200000, summaryMaxContextCharacters: 240000, summaryContextLines: 4,
      summaryMaxTokens: 16000, extractionMaxTokens: 16000, extractionTimeoutMs: 5000, autoSummarize: false,
      pro: false, examplePortfolioOnly: false, defaultMode: 'real' as const, storageScope: 'default' as const,
      allowExternalLogoLookup: true, deviceSharingEnabled: true }
    const service = new Partnerds(ctx, limits)
    const files = new AgreementFiles(directory, limits.documentMaxBytes, limits.searchContextCharacters)
    const original = searchablePdf(['Report due December 1, 2026.', 'Payment is CAD 100.'])
    const item = await files.add(partner.id, 'fixture.pdf', original.toString('base64'))
    const signal = new AbortController().signal
    const failed = reportSchema.parse(JSON.parse(await service.processAgreement(partner.id, item.id, false, signal)))
    expect(failed).toMatchObject({ status: 'error', pages: ['Report due December 1, 2026.', 'Payment is CAD 100.'], extraction: null })
    const savedText = await files.localText(partner.id, item.id)
    expect(savedText).toMatchObject({ originalDigest: pdfText.pdfDigest(original.toString('base64')), extractorVersion: pdfText.PDF_TEXT_VERSION, pages: failed.pages })
    expect(readPages).toHaveBeenCalledTimes(1)
    expect(adapter.requests).toHaveLength(1)
    const input = adapter.requests[0]?.messages.flatMap(message => message.content)
      .filter(block => block.type === 'text').map(block => block.text).join('\n')
    expect(input).toContain('"page":2,"text":"Payment is CAD 100."')

    const canceled = new AbortController()
    canceled.abort()
    const canceledReport = reportSchema.parse(JSON.parse(await service.processAgreement(partner.id, item.id, false, canceled.signal)))
    expect(canceledReport).toMatchObject({ status: 'error', pages: failed.pages, extraction: null })
    expect(await files.localText(partner.id, item.id)).toEqual(savedText)
    expect(readPages).toHaveBeenCalledTimes(1)
    expect(adapter.requests).toHaveLength(1)

    await ctx.fiber.dispose()
    const restarted = new Context()
    try {
      await mountAgentLoopTestDependencies(restarted)
      await mountAgentLoopTestHarness(restarted)
      await restarted.plugin(DefaultModel, { provider: 'fixture', model: 'fixture' })
      adapter.output = JSON.stringify({ answer: JSON.stringify({ summary: 'A reporting and payment agreement.', value: null, items: [] }), dashboard: null })
      restarted.effect(() => restarted.llm.registerAdapter(['fixture'], adapter))
      const resumed = new Partnerds(restarted, limits)
      const ready = reportSchema.parse(JSON.parse(await resumed.processAgreement(partner.id, item.id, false, signal)))
      expect(ready).toMatchObject({ status: 'ready', pages: failed.pages, reviewed: false })
      expect(ready.sessionId).toMatch(/^partnerds-agreement-reading-/)
      expect(readPages).toHaveBeenCalledTimes(1)
      const reopened = new AgreementFiles(directory, limits.documentMaxBytes, limits.searchContextCharacters)
      expect(await reopened.localText(partner.id, item.id)).toEqual(savedText)
      expect((await files.read(partner.id, item.id)).base64).toBe(original.toString('base64'))
      expect(restarted.agents.list()).toHaveLength(0)
      await resumed.processAgreement(partner.id, item.id, true, signal)
      const confirmed = reportSchema.parse(JSON.parse(await resumed.processAgreement(partner.id, item.id, false, canceled.signal)))
      expect(confirmed).toMatchObject({ status: 'ready', reviewed: true, extraction: ready.extraction })
      expect(adapter.requests).toHaveLength(2)

      const longPages = Array.from({ length: 80 }, (_, index) => `The reporting clause is retained locally. Source page ${index + 1}.`)
      const longOriginal = searchablePdf(longPages)
      const longItem = await files.add(partner.id, 'long.pdf', longOriginal.toString('base64'))
      const smallModel = new Partnerds(restarted.isolate('partnerds'), { ...limits, maxContextCharacters: 1000 })
      const overBudget = reportSchema.parse(JSON.parse(await smallModel.processAgreement(partner.id, longItem.id, false, signal)))
      expect(longPages.join('').length).toBeGreaterThan(1000)
      expect(overBudget).toMatchObject({ status: 'error', pages: longPages, extraction: null })
      expect(overBudget.error).toContain('too much context')
      expect((await files.localText(partner.id, longItem.id))?.pages).toEqual(longPages)
      expect(adapter.requests).toHaveLength(2)
      expect(readPages).toHaveBeenCalledTimes(2)
      const retried = reportSchema.parse(JSON.parse(await resumed.processAgreement(partner.id, longItem.id, false, signal)))
      expect(retried.status).toBe('ready')
      expect(readPages).toHaveBeenCalledTimes(2)
      expect((await files.read(partner.id, longItem.id)).base64).toBe(longOriginal.toString('base64'))
      for (const scanned of [false, true]) {
        const noTextOriginal = searchablePdf([''], scanned ? { imagePages: [1] } : {})
        const noTextItem = await files.add(partner.id, scanned ? 'scanned.pdf' : 'blank.pdf', noTextOriginal.toString('base64'))
        const noText = reportSchema.parse(JSON.parse(await resumed.processAgreement(partner.id, noTextItem.id, false, signal)))
        expect(noText).toMatchObject({ status: 'error', pages: [''], pageStates: [{ page: 1, status: scanned ? 'suspected-scanned' : 'sparse' }] })
        expect(noText.error).toContain('No readable PDF text')
        expect(adapter.requests).toHaveLength(3)
        expect((await files.localText(partner.id, noTextItem.id))?.pages).toEqual([''])
        expect((await files.read(partner.id, noTextItem.id)).base64).toBe(noTextOriginal.toString('base64'))
      }
      // A pypdf-generated encrypted original; its synthetic password is not provided to local reading.
      const encrypted = (await readFile(new URL('./fixtures/password-protected.pdf.base64', import.meta.url), 'utf8')).trim()
      const encryptedItem = await files.add(partner.id, 'encrypted.pdf', encrypted)
      const encryptedReport = reportSchema.parse(JSON.parse(await resumed.processAgreement(partner.id, encryptedItem.id, false, signal)))
      expect(encryptedReport).toMatchObject({ status: 'error', pages: [], extraction: null })
      expect(encryptedReport.error).toContain('Password-protected PDFs are not supported')
      expect(await files.localText(partner.id, encryptedItem.id)).toBeNull()
      expect(adapter.requests).toHaveLength(3)
      expect((await files.read(partner.id, encryptedItem.id)).base64).toBe(encrypted)
      const interruptedOriginal = searchablePdf(['Reporting continues after the model request is canceled.'])
      const interruptedItem = await files.add(partner.id, 'interrupted.pdf', interruptedOriginal.toString('base64'))
      const inFlight = new AbortController()
      adapter.cancelOnRequest = inFlight
      try {
        const interrupted = reportSchema.parse(JSON.parse(
          await resumed.processAgreement(partner.id, interruptedItem.id, false, inFlight.signal),
        ))
        expect(inFlight.signal.aborted).toBe(true)
        expect(adapter.requests).toHaveLength(4)
        expect(interrupted).toMatchObject({ status: 'error',
          pages: ['Reporting continues after the model request is canceled.'], extraction: null })
        expect((await files.localText(partner.id, interruptedItem.id))?.pages).toEqual(interrupted.pages)
        expect((await files.read(partner.id, interruptedItem.id)).base64).toBe(interruptedOriginal.toString('base64'))
        expect(restarted.agents.list()).toHaveLength(0)
      } finally { delete adapter.cancelOnRequest }
    } finally { await restarted.fiber.dispose() }
  } finally {
    readPages.mockRestore()
    await ctx.fiber.dispose()
    await rm(directory, { recursive: true, force: true })
  }
})

test('saved text rejects a different original or extractor version for reuse', () => {
  const base64 = searchablePdf(['Original']).toString('base64')
  const text = { originalDigest: pdfText.pdfDigest(base64), extractorVersion: pdfText.PDF_TEXT_VERSION, sparseCharacters: 40, pages: ['Original'], pageStates: [{ page: 1, status: 'sparse' as const, error: null }], extractedAt: '2026-10-02T00:00:00.000Z' }
  expect(pdfText.currentPdfText(text, base64, 40)).toBe(true)
  expect(pdfText.currentPdfText(null, base64, 40)).toBe(false)
  expect(pdfText.currentPdfText(text, searchablePdf(['Different']).toString('base64'), 40)).toBe(false)
  expect(pdfText.currentPdfText({ ...text, extractorVersion: 'older' }, base64, 40)).toBe(false)
  expect(pdfText.currentPdfText(text, base64, 20)).toBe(false)
})

test('chat agreement evidence omits the term, deliverables, and item links that extraction now reads', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'partnerds-chat-evidence-'))
  const ctx = new Context()
  try {
    await mountAgentLoopTestDependencies(ctx)
    await mountAgentLoopTestHarness(ctx)
    await ctx.plugin(DefaultModel, { provider: 'fixture', model: 'fixture' })
    const adapter = new FixtureAdapter()
    adapter.output = JSON.stringify({ answer: 'Noted.', dashboard: null })
    ctx.effect(() => ctx.llm.registerAdapter(['fixture'], adapter))
    const portfolio = new VaultPortfolioFile(directory)
    const partner = createPartnership('fixture-partner' as PartnershipId, 'Fixture partner', calendarDate('2026-10-02'))
    await portfolio.write(0, JSON.stringify({ ...await portfolio.read(), partners: [partner] }))
    const limits = { dataDirectory: directory, timeoutMs: 5000, maxTokens: 4096, maxContextCharacters: 60000,
      sparsePageCharacters: 40, documentMaxBytes: 5242880, documentMaxPages: 200,
      documentMaxCharacters: 1000000, documentTimeoutMs: 30000, externalRefreshMs: 3000,
      logoTimeoutMs: 15000, logoPageMaxBytes: 1048576, logoImageMaxBytes: 2097152, logoMaxCandidates: 6,
      searchContextCharacters: 240, searchMaxPassages: 10, searchMaxQueryCharacters: 200,
      summaryMaxTranscriptCharacters: 200000, summaryMaxContextCharacters: 240000, summaryContextLines: 4,
      summaryMaxTokens: 16000, extractionMaxTokens: 16000, extractionTimeoutMs: 5000, autoSummarize: false,
      pro: false, examplePortfolioOnly: false, defaultMode: 'real' as const, storageScope: 'default' as const,
      allowExternalLogoLookup: true, deviceSharingEnabled: true }
    const page = 'The term begins November 1, 2026. The partner will host a spring event by April 15, 2027.'
    const extraction = validateExtraction({
      summary: 'A spring event.',
      value: null,
      term: { start: { date: '2026-11-01', page: 1, quote: 'The term begins November 1, 2026' }, end: null },
      deliverables: [{ title: 'Spring event', start: null, due: '2027-04-15', page: 1, quote: 'host a spring event by April 15, 2027' }],
      items: [{ title: 'Host the spring event', owner: 'Partner', due: '2027-04-15', timing: null, deliverable: 'Spring event', page: 1, quote: 'The partner will host a spring event by April 15, 2027.' }],
    }, [page])
    const files = new AgreementFiles(directory, limits.documentMaxBytes, limits.searchContextCharacters)
    const item = await files.add(partner.id, 'fixture.pdf', searchablePdf([page]).toString('base64'))
    await files.saveReport(partner.id, item.id, {
      status: 'ready', reviewed: true, error: null, pages: [page], extraction, processedAt: '2026-10-08T00:00:00.000Z', sessionId: null,
    })
    const service = new Partnerds(ctx, limits)
    await service.ask(JSON.stringify({ scope: partner.id, examples: false, mode: 'ask', prompt: 'What does the agreement promise?', view: defaultDashboard() }), new AbortController().signal)
    const input = adapter.requests[0]?.messages.flatMap(message => message.content)
      .filter(block => block.type === 'text').map(block => block.text).join('\n') ?? ''
    const evidence = input.slice(input.indexOf('Agreement evidence'))
    expect(evidence).toContain('"extraction":' + JSON.stringify({
      summary: 'A spring event.',
      value: null,
      items: [{ title: 'Host the spring event', owner: 'Partner', due: '2027-04-15', timing: null, page: 1, quote: 'The partner will host a spring event by April 15, 2027.' }],
    }) + '}]')
    expect(evidence).not.toMatch(/"(term|deliverables?)"/)
  } finally {
    await ctx.fiber.dispose()
    await rm(directory, { recursive: true, force: true })
  }
})
