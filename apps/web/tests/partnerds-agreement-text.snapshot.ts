/** Partnerds text retention through the real Web Loader and authenticated Remote calls. */
import { createHash } from 'node:crypto'
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import {
  formatSystemPromptSnapshot, formatToolSchemasSnapshot, normalizedSystemPrompts, normalizedToolSchemas,
} from '@deepseek-ai/dsh-session-snapshot'
import { searchablePdf } from '../../../packages/experimental/partnerds/tests/pdf-fixture.ts'
import { captureStableAria, compareOrRefreshGolden } from './scaffold.ts'
import {
  attachAgreement, compareRecordedSession, partnershipRecord, processAgreement, runPartnerdsScenario, seedPartnership,
  successfulValue,
} from './partnerds-support.ts'

const directory = fileURLToPath(new URL('../../../snapshots/web/partnerds-agreement-text/', import.meta.url))

it('reports the configured folder over Remote after canonical loading fails', async () => {
  const prepareData = async (root: string): Promise<void> => {
    await mkdir(join(root, '.partnerds'))
    await writeFile(join(root, '.partnerds', 'portfolio.json'), '{broken')
  }
  await runPartnerdsScenario({ directory, prepareData }, async (run) => {
    const path = join(run.root, '.partnerds', 'portfolio.json')
    expect((await run.call('read') as { result: { ok: boolean } }).result.ok).toBe(false)
    const info = JSON.parse(String(successfulValue(await run.call('storageInfo')))) as { absolutePath: string; canOpen: boolean }
    expect(info.absolutePath).toBe(run.root)
    expect(typeof info.canOpen).toBe('boolean')
    expect(await readFile(path, 'utf8')).toBe('{broken')
  })
})

it('retains original-labelled local pages after an invalid model extraction', async () => {
  await runPartnerdsScenario({ directory, replay: true }, async (run) => {
    const partner = partnershipRecord('fixture-partner', 'Fixture partner', '2026-10-02')
    await seedPartnership(run, partner)
    const sourceText = 'The partner must provide a complete report by December 1, 2026.'
    const original = searchablePdf(['', sourceText, 'Signed', ''], { imagePages: [4], rotatedPages: [2] })
    const id = await attachAgreement(run, 'fixture-partner', original)
    const report = await processAgreement<{ status: string; pages: string[]; pageStates: unknown[]; extraction: unknown }>(run, 'fixture-partner', id)
    expect(report).toMatchObject({ status: 'error', pages: ['', sourceText, 'Signed', ''], extraction: null })
    const partnerDirectory = join(run.root, '.partnerds', 'agreements', createHash('sha256').update('fixture-partner').digest('hex').slice(0, 12))
    const saved = JSON.parse(await readFile(join(partnerDirectory, `${id}.json`), 'utf8')) as { localText: { originalDigest: string; extractorVersion: string; pages: string[]; extractedAt: string }; report: typeof report }
    expect(saved.localText.originalDigest).toBe(createHash('sha256').update(original).digest('hex'))
    expect(saved.localText.pages).toEqual(report.pages)
    expect(Number.isFinite(Date.parse(saved.localText.extractedAt))).toBe(true)
    const download = JSON.parse(String(await run.invoke('agreementFiles', { partner: 'fixture-partner', id }))) as { base64: string }
    expect(download.base64).toBe(original.toString('base64'))
    const { extractedAt: _extractedAt, ...localText } = saved.localText
    await compareOrRefreshGolden(join(directory, 'local-text.expected.json'), JSON.stringify({ localText, report: { status: saved.report.status, pages: saved.report.pages, pageStates: saved.report.pageStates, extraction: saved.report.extraction } }, null, 2), run.scaffold.mode)
    const { raw, context } = await compareRecordedSession(run)
    const prompts = normalizedSystemPrompts(raw, context)
    const schemas = normalizedToolSchemas(raw, context)
    await compareOrRefreshGolden(join(directory, 'system-prompt.expected.md'), formatSystemPromptSnapshot(prompts[0] ?? '', prompts.slice(1)).trimEnd(), run.scaffold.mode)
    await compareOrRefreshGolden(join(directory, 'tool-schemas.expected.json'), formatToolSchemasSnapshot(schemas[0] ?? [], schemas.slice(1)).trimEnd(), run.scaffold.mode)
    const page = await run.openPage()
    await page.getByRole('button', { name: 'Partnerships', exact: true }).click()
    await page.getByRole('searchbox', { name: 'Search by name' }).fill('Fixture partner')
    await page.getByRole('button', { name: /^Fixture partner/ }).click()
    await page.getByText('Page reading results', { exact: true }).click()
    await page.getByText('Page 4: Image-only, may need text recognition', { exact: true }).waitFor()
    const reading = await captureStableAria(page, 'details:has(> summary:text-is("Page reading results"))', run.root)
    await compareOrRefreshGolden(join(directory, 'reading.expected.md'), reading, run.scaffold.mode)
    await page.getByRole('button', { name: 'Agreement', exact: true }).click()
    await page.locator('section:has(> h2:text-is("Agreement files")) > p').waitFor()
    const help = await captureStableAria(page, 'section:has(> h2:text-is("Agreement files")) > p', run.root)
    await compareOrRefreshGolden(join(directory, 'upload-help.expected.md'), help, run.scaffold.mode)
    expect((await readdir(partnerDirectory)).filter(name => name.endsWith('.json'))).toEqual([`${id}.json`])
  })
})
