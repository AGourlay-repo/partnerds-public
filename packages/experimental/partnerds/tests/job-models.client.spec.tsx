// @vitest-environment jsdom
/** The Models page card lists every Partnerds job and saves a job's model as soon as it is chosen. */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { JobModels } from '../src/client/JobModels.tsx'
import type { JobModelChoices } from '../src/client/JobModels.tsx'
import { en } from '../src/client/locales.ts'

afterEach(cleanup)

function translate(key: keyof typeof en, params?: Record<string, string>): string {
  return Object.entries(params ?? {}).reduce<string>((text, [name, value]) => text.replace(`{${name}}`, value), en[key])
}

const catalog = {
  default: { provider: 'acme', model: 'quick' },
  groups: [{ id: 'acme', name: 'Acme', models: [{ id: 'quick', name: 'Quick' }, { id: 'strong', name: 'Strong' }] }],
}
const choices = (jobs: Partial<JobModelChoices['jobs']> = {}, writable = true): string => JSON.stringify({
  jobs: { 'agreement-reading': null, 'context-import': null, question: null, 'dashboard-suggestion': null, 'meeting-summary': null, ...jobs },
  catalog, writable,
})
const strong = JSON.stringify({ provider: 'acme', model: 'strong' })

it('shows every job on the default model, then saves the model chosen for one job', async () => {
  const setJobModel = vi.fn(async () => choices({ 'agreement-reading': { provider: 'acme', model: 'strong' } }))
  render(<JobModels t={translate as never} jobModelChoices={async () => choices()} setJobModel={setJobModel} />)
  const agreements = await screen.findByRole('combobox', { name: new RegExp(en.jobAgreementReading) })
  expect(screen.getAllByRole('combobox')).toHaveLength(5)
  expect((agreements as HTMLSelectElement).value).toBe('')
  expect(screen.getAllByRole('option', { name: 'Default model (Quick)' })).toHaveLength(5)
  fireEvent.change(agreements, { target: { value: strong } })
  expect(await screen.findByText('Saved. Reading agreements uses this model from the next request.')).toBeTruthy()
  expect(setJobModel).toHaveBeenCalledWith('agreement-reading', strong)
  expect((agreements as HTMLSelectElement).value).toBe(strong)
})

it('sets a job back to the default model with null', async () => {
  const setJobModel = vi.fn(async () => choices())
  const saved = choices({ 'meeting-summary': { provider: 'acme', model: 'strong' } })
  render(<JobModels t={translate as never} jobModelChoices={async () => saved} setJobModel={setJobModel} />)
  const summaries = await screen.findByRole('combobox', { name: new RegExp(en.jobMeetingSummary) })
  expect((summaries as HTMLSelectElement).value).toBe(strong)
  fireEvent.change(summaries, { target: { value: '' } })
  await screen.findByRole('status')
  expect(setJobModel).toHaveBeenCalledWith('meeting-summary', null)
})

it('marks a chosen model the catalog no longer lists', async () => {
  const gone = choices({ question: { provider: 'acme', model: 'retired' } })
  render(<JobModels t={translate as never} jobModelChoices={async () => gone} setJobModel={vi.fn()} />)
  expect(await screen.findByRole('option', { name: 'retired · not available' })).toBeTruthy()
})

it('shows a failed save and a failed load', async () => {
  const setJobModel = vi.fn(async () => { throw new Error('The selected model is no longer available. Choose another model.') })
  const { unmount } = render(<JobModels t={translate as never} jobModelChoices={async () => choices()} setJobModel={setJobModel} />)
  fireEvent.change(await screen.findByRole('combobox', { name: new RegExp(en.jobQuestion) }), { target: { value: strong } })
  expect(await screen.findByText('The selected model is no longer available. Choose another model.')).toBeTruthy()
  unmount()
  render(<JobModels t={translate as never} jobModelChoices={async () => { throw new Error('offline') }} setJobModel={vi.fn()} />)
  expect(await screen.findByText('Loading model choices failed: offline')).toBeTruthy()
})

it('disables every choice where settings cannot be saved', async () => {
  render(<JobModels t={translate as never} jobModelChoices={async () => choices({}, false)} setJobModel={vi.fn()} />)
  expect(await screen.findByText(en.jobModelsReadOnly)).toBeTruthy()
  for (const select of screen.getAllByRole('combobox')) expect((select as HTMLSelectElement).disabled).toBe(true)
})
