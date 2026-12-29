/** Partnerds turns a reviewed agreement extraction into timeline items through the real Web Loader and authenticated Remote calls. */
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { searchablePdf } from '../../../packages/experimental/partnerds/tests/pdf-fixture.ts'
import { captureStableAria, compareOrRefreshGolden } from './scaffold.ts'
import {
  attachAgreement, compareRecordedSession, partnershipRecord, processAgreement, runPartnerdsScenario, seedPartnership,
} from './partnerds-support.ts'

const directory = fileURLToPath(new URL('../../../snapshots/web/partnerds-agreement-review/', import.meta.url))
/** One short line per page: local text reading clips a line that runs past the page edge. */
const PAGES = [
  'Sponsorship agreement: Fixture Outfitters and the Example Trust.',
  'The term begins November 1, 2026 and ends October 31, 2027.',
  'The total sponsorship value is $18,000 CAD.',
  'Fixture Outfitters will co-host a spring cleanup event by April 15, 2027.',
  'The Example Trust will send a quarterly impact report by January 31, 2027.',
]

it('reviews an agreement, confirms an unspecified team, and adds selected tasks to the partner timeline', async () => {
  await runPartnerdsScenario({ directory, replay: true }, async (run) => {
    await seedPartnership(run, partnershipRecord('fixture-partner', 'Fixture Outfitters', '2026-10-02'))
    const id = await attachAgreement(run, 'fixture-partner', searchablePdf(PAGES))
    const report = await processAgreement<{ status: string; pages: string[]; extraction: { deliverables: unknown[]; items: unknown[] } | null }>(run, 'fixture-partner', id)
    expect(report.pages).toEqual(PAGES)
    expect(report.status).toBe('ready')
    expect(report.extraction?.deliverables).toHaveLength(1)
    expect(report.extraction?.items).toHaveLength(2)
    await compareRecordedSession(run)
    const page = await run.openPage()
    await page.getByRole('button', { name: 'Partnerships', exact: true }).click()
    await page.getByRole('searchbox', { name: 'Search by name' }).fill('Fixture Outfitters')
    await page.getByRole('button', { name: /^Fixture Outfitters/ }).click()
    await page.getByText('Ready to review. Add its term, goals, and tasks to your dashboard.', { exact: true }).waitFor()
    await page.getByRole('button', { name: 'Review', exact: true }).click()
    const review = await captureStableAria(page, 'section[aria-label="Add to your dashboard"]', run.root)
    await compareOrRefreshGolden(join(directory, 'review.expected.md'), review, run.scaffold.mode)
    const reportTask = page.getByRole('listitem').filter({ has: page.getByRole('checkbox', { name: 'Send the quarterly impact report' }) })
    await reportTask.getByText('Choose a team to include', { exact: true }).click()
    await reportTask.getByLabel('Owner').selectOption('us')
    await page.getByRole('button', { name: 'Create selected records', exact: true }).click()
    await page.getByRole('status').filter({ hasText: 'Added to your dashboard' }).waitFor()
    const stored = JSON.parse(await readFile(join(run.root, '.partnerds', 'portfolio.json'), 'utf8')) as { partners: { term: { start: string; end: string; value: string }; deliverables: { id: string; title: string }[]; commitments: { title: string; owner: string; deliverableId: string | null }[] }[] }
    const saved = stored.partners[0]!
    expect(saved.term).toMatchObject({ start: '2026-11-01', end: '2027-10-31', value: '$18,000 CAD' })
    expect(saved.deliverables.map(entry => entry.title)).toEqual(['Spring cleanup event'])
    expect(saved.commitments.map(entry => [entry.title, entry.owner, entry.deliverableId])).toEqual([
      ['Co-host the spring cleanup event', 'partner', `${id}:deliverable:1`],
      ['Send the quarterly impact report', 'us', null],
    ])
    await page.getByRole('button', { name: 'Overview', exact: true }).click()
    await page.getByRole('button', { name: 'Show tasks for Spring cleanup event' }).waitFor()
    await page.getByText('$18,000 CAD', { exact: true }).first().waitFor()
  })
})
