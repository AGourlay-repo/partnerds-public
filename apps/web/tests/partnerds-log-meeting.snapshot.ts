/** Partnerds logs a meeting with a new task from the Overview and writes its readable Markdown copy, with no model call. */
import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { captureStableAria, compareOrRefreshGolden } from './scaffold.ts'
import { partnershipRecord, runPartnerdsScenario, seedPartnership } from './partnerds-support.ts'

const directory = fileURLToPath(new URL('../../../snapshots/web/partnerds-log-meeting/', import.meta.url))
/** Fixed so the golden and the file name do not depend on the current date; the real clock is later than this day. */
const MEETING_DATE = '2026-09-15'

it('logs a meeting with a new task from the Overview and writes its readable copy', async () => {
  await runPartnerdsScenario({ directory }, async (run) => {
    const partner = {
      ...partnershipRecord('fixture-partner', 'Fixture Outfitters', '2026-09-01'),
      deliverables: [{
        id: 'fixture-deliverable', title: 'Spring cleanup event', start: null, due: '2027-04-15', color: 'lime', source: 'manual', evidence: null,
      }],
    }
    await seedPartnership(run, partner)
    const page = await run.openPage()
    await page.getByRole('button', { name: 'Partnerships', exact: true }).click()
    await page.getByRole('searchbox', { name: 'Search by name' }).fill('Fixture Outfitters')
    await page.getByRole('button', { name: /^Fixture Outfitters/ }).click()
    await page.getByRole('button', { name: 'Log meeting', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Log a meeting' })
    await dialog.getByLabel('Meeting date').fill(MEETING_DATE)
    await dialog.getByLabel('Meeting title').fill('Planning call')
    await dialog.getByLabel('Notes').fill('We agreed to host the cleanup in April.')
    await dialog.getByRole('checkbox', { name: 'Spring cleanup event' }).check()
    await dialog.getByRole('group', { name: 'Task 1' }).getByLabel('Task', { exact: true }).fill('Send the venue shortlist')
    await dialog.getByRole('group', { name: 'Task 1' }).getByRole('combobox', { name: 'Goal' }).selectOption({ label: 'Spring cleanup event' })
    const filled = await captureStableAria(page, '[role="dialog"]', run.root)
    await compareOrRefreshGolden(join(directory, 'dialog.expected.md'), filled, run.scaffold.mode)
    await dialog.getByRole('button', { name: 'Save changes', exact: true }).click()
    await dialog.waitFor({ state: 'hidden' })
    const recent = page.getByRole('region', { name: 'Recent meetings' })
    await recent.getByText('Planning call', { exact: true }).click()
    await recent.getByText('We agreed to host the cleanup in April.', { exact: true }).waitFor()
    await recent.getByText('Send the venue shortlist', { exact: true }).waitFor()
    const timeline = page.getByRole('region', { name: 'Timeline' })
    await timeline.getByRole('button', { name: 'Show tasks for Spring cleanup event' }).click()
    await timeline.getByText('Send the venue shortlist', { exact: true }).waitFor()

    const partnerships = join(run.root, 'Partnerships')
    const [folder] = (await readdir(partnerships)).filter(name => name.startsWith('Fixture Outfitters'))
    expect(folder).toBeDefined()
    const meetings = await readdir(join(partnerships, folder!, 'Meetings'))
    expect(meetings).toHaveLength(1)
    expect(meetings[0]).toMatch(new RegExp(`^${MEETING_DATE} Planning call--[0-9a-f]{12}\\.md$`))
    const copy = await readFile(join(partnerships, folder!, 'Meetings', meetings[0]!), 'utf8')
    expect(copy).toContain('We agreed to host the cleanup in April.')
    expect(copy).toContain('Send the venue shortlist')
  })
})
