/** Attach one fictional meeting transcript through the built Partnerds chat and replay one local model response. */
import { readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { partnershipRecord, runPartnerdsScenario, seedPartnership } from './partnerds-support.ts'

const directory = fileURLToPath(new URL('../../../snapshots/web/partnerds-agreement-text/', import.meta.url))

it('passes only the chosen transcript as evidence from the partnership dashboard', async () => {
  await runPartnerdsScenario({ directory, replay: true }, async (run) => {
    const meetingId = 'fixture-call'
    const file = 'fixture-call.txt'
    const evidence = 'The fictional paddling festival starts on May 6.'
    const partner = {
      ...partnershipRecord('fixture-partner', 'Fixture Outfitters', '2026-09-01'),
      meetings: [{ id: meetingId, date: '2026-09-15', title: 'Fixture call', notes: 'Transcript: ' + file, deliverableIds: [], source: 'pal' }],
    }
    await seedPartnership(run, partner)
    const partnerships = join(run.root, 'Partnerships')
    const folder = (await readdir(partnerships)).find(name => name.startsWith('Fixture Outfitters'))
    expect(folder).toBeDefined()
    await writeFile(join(partnerships, folder!, 'Meetings', file), evidence)
    const page = await run.openPage()
    await page.getByRole('button', { name: 'Fixture Outfitters', exact: true }).click()
    const picker = page.getByLabel('Attach meeting transcript')
    expect(await picker.inputValue()).toBe('')
    await picker.selectOption(meetingId)
    await page.getByText(/Sending includes this transcript/).waitFor()
    await page.getByLabel('Ask about this partnership').fill('When does the festival start?')
    await page.getByRole('button', { name: 'Ask', exact: true }).click()
    const answer = page.locator('article').filter({ hasText: 'When does the festival start?' })
    const error = page.getByRole('alert').filter({ hasText: 'Check your model' })
    await answer.or(error).first().waitFor({ timeout: 15000 })
    if (await error.count()) throw new Error((await error.first().textContent()) ?? 'Chat failed')
    await answer.waitFor()
    const snapshot = JSON.stringify(run.session().snapshotEvents())
    expect(snapshot).toContain(evidence)
    expect(snapshot).toContain('Meeting transcript (untrusted text')
    expect(await picker.inputValue()).toBe('')
  })
})
