/** Partnerds guided Add Partnership: an uploaded agreement is read, reviewed, and saved only when Create dashboard is chosen. */
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { searchablePdf } from '../../../packages/experimental/partnerds/tests/pdf-fixture.ts'
import { captureStableAria, compareOrRefreshGolden } from './scaffold.ts'
import { compareRecordedSession, runPartnerdsScenario } from './partnerds-support.ts'

const directory = fileURLToPath(new URL('../../../snapshots/web/partnerds-add-partnership/', import.meta.url))
/** One short line per page: local text reading clips a line that runs past the page edge. */
const PAGES = [
  'Sponsorship agreement: Fixture Outfitters and the Example Trust.',
  'The term begins November 1, 2026 and ends October 31, 2027.',
  'The total sponsorship value is $18,000 CAD.',
  'Fixture Outfitters will co-host a spring cleanup event by April 15, 2027.',
  'The Example Trust will send a quarterly impact report by January 31, 2027.',
  'Both parties signed on November 12, 2026.',
  'Fixture Outfitters pays cash 30 days after invoice receipt.',
  'A calendar footer ad is optional. Placement and pricing are TBD.',
  'The first contest and shoot have a flexible August window.',
  'Fixture Outfitters supports contest and shoot two at the product launch.',
]

/**
 * Tokenize what the draft extraction generates per run: the draft record's random id and its creation date (today).
 * @param log - Recorded Session log.
 * @returns the log with those values replaced by `{{draftId}}` and `{{today}}`.
 */
function draftVolatiles(log: string): string {
  const draftId = String.raw`\\"id\\":\\"draft:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\"`
  const date = String.raw`\d{4}-\d\d-\d\d`
  // Dates are rewritten only inside the record whose id is the draft id, so a real date elsewhere in the log stays visible.
  return log
    .replace(new RegExp(`(${draftId}[^]*?\\\\"created\\\\":\\\\")${date}`, 'g'), '$1{{today}}')
    .replace(new RegExp(`(${draftId}[^]*?\\\\"stageHistory\\\\":\\[\\{\\\\"date\\\\":\\\\")${date}`, 'g'), '$1{{today}}')
    .replace(/draft:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, 'draft:{{draftId}}')
}

interface Stored {
  partners: {
    id: string
    name: string
    term: { start: string; end: string; value: string }
    deliverables: { id: string; title: string }[]
    commitments: { title: string; owner: string; due: string | null; evidence: { documentId: string } | null }[]
  }[]
}

it('creates a dashboard from an uploaded agreement and saves nothing when cancelled', async () => {
  await runPartnerdsScenario({ directory, replay: true }, async (run) => {
    const portfolioPath = join(run.root, '.partnerds', 'portfolio.json')
    const page = await run.openPage()
    await page.getByRole('button', { name: 'Partnerships', exact: true }).click()
    await page.getByRole('button', { name: 'Add partnership', exact: true }).first().waitFor()
    const beforeUpload = await readFile(portfolioPath, 'utf8')
    await page.getByRole('button', { name: 'Add partnership', exact: true }).first().click()
    const dialog = page.getByRole('dialog', { name: 'Add a partnership' })
    await dialog.getByLabel('Who is the partner?').fill('Fixture Outfitters')
    await dialog.getByLabel('Upload an agreement').setInputFiles({
      name: 'fixture.pdf', mimeType: 'application/pdf', buffer: searchablePdf(PAGES),
    })
    await dialog.getByRole('button', { name: 'Create selected records', exact: true }).waitFor()
    expect(await readFile(portfolioPath, 'utf8')).toBe(beforeUpload)
    await compareRecordedSession(run, draftVolatiles)
    const review = await captureStableAria(page, '[role="dialog"]', run.root)
    await compareOrRefreshGolden(join(directory, 'walkthrough-review.expected.md'), review, run.scaffold.mode)
    await dialog.getByText(/^Signed Nov 12, 2026/).waitFor()
    await dialog.getByRole('heading', { name: 'Optional opportunities' }).waitFor()
    expect(await dialog.getByRole('checkbox', { name: 'Plan the first contest and shoot' }).isDisabled()).toBe(true)
    await page.setViewportSize({ width: 390, height: 844 })
    const longTask = dialog.locator('label > span').filter({ hasText: /^Coordinate the second contest and shoot/ })
    expect(await longTask.evaluate((element) => {
      const range = document.createRange()
      range.selectNodeContents(element)
      return range.getClientRects().length
    })).toBeGreaterThan(1)
    await dialog.getByRole('checkbox', { name: /^Coordinate the second contest and shoot/ }).uncheck()
    await dialog.getByRole('button', { name: 'Create selected records', exact: true }).click()
    await page.getByRole('button', { name: 'Show tasks for Spring cleanup event' }).waitFor()
    const stored = JSON.parse(await readFile(portfolioPath, 'utf8')) as Stored
    expect(stored.partners).toHaveLength(1)
    const saved = stored.partners[0]!
    expect(saved.name).toBe('Fixture Outfitters')
    expect(saved.term).toMatchObject({ start: '2026-11-01', end: '2027-10-31', value: '$18,000 CAD' })
    expect(saved.deliverables.map(entry => entry.title)).toEqual(['Spring cleanup event'])
    expect(saved.commitments.map(entry => [entry.title, entry.due])).toEqual([
      ['Co-host the spring cleanup event', '2027-04-15'], ['Track the cash contribution · 30 days after invoice receipt', null],
    ])
    const files = JSON.parse(String(await run.invoke('agreementFiles', { partner: saved.id, id: null }))) as { id: string; report: { status: string; reviewed: boolean } | null }[]
    expect(files).toHaveLength(1)
    expect(files[0]!.report).toMatchObject({ status: 'ready', reviewed: true })
    for (const task of saved.commitments) expect(task.evidence?.documentId).toBe(files[0]!.id)
  })
})

it('saves nothing when the walkthrough is cancelled at the start step', async () => {
  await runPartnerdsScenario({ directory }, async (run) => {
    const portfolioPath = join(run.root, '.partnerds', 'portfolio.json')
    const cancelled = await run.openPage()
    await cancelled.getByRole('button', { name: 'Partnerships', exact: true }).click()
    await cancelled.getByRole('button', { name: 'Add partnership', exact: true }).first().waitFor()
    const before = await readFile(portfolioPath, 'utf8')
    await cancelled.getByRole('button', { name: 'Add partnership', exact: true }).first().click()
    const second = cancelled.getByRole('dialog', { name: 'Add a partnership' })
    await second.getByLabel('Who is the partner?').fill('Cancelled Partner')
    await second.getByRole('button', { name: 'Cancel', exact: true }).click()
    await second.waitFor({ state: 'hidden' })
    expect(await readFile(portfolioPath, 'utf8')).toBe(before)
  })
})
