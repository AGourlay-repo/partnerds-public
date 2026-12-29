// @vitest-environment jsdom
/** The Edit partnership dialog edits the record and its logo together, and saves a chosen logo file before the record. */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { PartnerEditDialog } from '../src/client/PartnerEditDialog.tsx'
import { en } from '../src/client/locales.ts'
import { calendarDate, createPartnership } from '../src/domain.ts'
import type { Partnership, PartnershipId } from '../src/domain.ts'

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

// jsdom reads files but does not decode images.
function stubDecoder() {
  const decode = vi.fn(async () => {})
  vi.stubGlobal('Image', class { decode = decode })
  return decode
}
const dictionary: Readonly<Record<string, string>> = en
function t(key: string, params?: Record<string, unknown>): string {
  return (dictionary[key] ?? key).replace(/\{(\w+)\}/g, (match, name: string) => params && name in params ? String(params[name]) : match)
}
const today = calendarDate('2026-10-13')
const northline = (): Partnership => createPartnership('real:northline' as PartnershipId, 'Northline Outdoors', calendarDate('2026-10-01'))
const logo = { mediaType: 'image/png', sha256: 'a'.repeat(64), sourceUrl: 'https://www.northline.example/android-chrome-512x512.png' } as const
const candidates = [
  { sourceUrl: 'https://www.northline.example/logo.svg', kind: 'logo', base64: 'AAAA', width: 256, height: 233 },
  { sourceUrl: 'https://www.northline.example/apple-touch-icon.png', kind: 'app-icon', base64: 'BBBB', width: 180, height: 180 },
]
const dialog = () => screen.getByRole('dialog', { name: 'Edit partnership' })
const field = (name: string) => within(dialog()).getByLabelText<HTMLInputElement>(name)
const press = (name: string) => { fireEvent.click(within(dialog()).getByRole('button', { name })) }

type Save = (record: Partnership) => Promise<boolean>
type Find = (website: string, signal: AbortSignal) => Promise<string>
type Keep = (partner: string, base64: string, sourceUrl: string | null) => Promise<string>
interface Options { partner?: Partnership; save?: Save; findLogos?: Find; saveLogo?: Keep }

function open(options: Options = {}) {
  const save = vi.fn<Save>(options.save ?? (async () => true))
  const findLogos = vi.fn<Find>(options.findLogos ?? (async () => JSON.stringify(candidates)))
  const saveLogo = vi.fn<Keep>(options.saveLogo ?? (async () => JSON.stringify(logo)))
  const onClose = vi.fn()
  render(<PartnerEditDialog partner={options.partner ?? northline()} busy={false} save={save} onClose={onClose} t={t as never} today={today}
    findLogos={findLogos} saveLogo={saveLogo} logoImage={vi.fn(async () => 'null')} groups={['Breweries', 'Retail']} />)
  return { save, findLogos, saveLogo, onClose }
}

test('name, summary, stage, attention, and website save together as one record', async () => {
  const { save, onClose } = open()
  expect(document.activeElement).toBe(field('Partnership name'))
  fireEvent.change(field('Partnership name'), { target: { value: '  Northline  ' } })
  fireEvent.change(field('Relationship summary'), { target: { value: 'Outdoor gear partner' } })
  fireEvent.change(field('Stage'), { target: { value: 'active' } })
  fireEvent.change(field('Attention'), { target: { value: 'on-track' } })
  fireEvent.change(field('Assessment reason'), { target: { value: 'Renewal signed' } })
  fireEvent.change(field('Website'), { target: { value: 'northline.example' } })
  press('Save changes')
  await waitFor(() => { expect(onClose).toHaveBeenCalled() })
  expect(save.mock.calls[0]![0]).toMatchObject({
    name: 'Northline', summary: 'Outdoor gear partner', website: 'https://northline.example/', logo: null,
    attention: { status: 'on-track', reasons: ['Renewal signed'] },
    stageHistory: [{ date: '2026-10-01', stage: 'prospect' }, { date: '2026-10-13', stage: 'active' }],
  })
})

test('the stage field is labelled Stage and the reason appears only once an assessment is chosen', () => {
  open()
  expect(field('Stage')).toBeTruthy()
  expect(within(dialog()).queryByLabelText('Assessment reason')).toBeNull()
  fireEvent.change(field('Attention'), { target: { value: 'at-risk' } })
  press('Save changes')
  expect(within(dialog()).getByRole('alert').textContent).toBe('Add a reason for this assessment.')
})

test('Enter in the website field finds logos without saving, and the chosen logo is saved to the folder before the record', async () => {
  const { save, findLogos, saveLogo, onClose } = open()
  fireEvent.change(field('Website'), { target: { value: 'northline.example' } })
  fireEvent.keyDown(field('Website'), { key: 'Enter' })
  await waitFor(() => { expect(within(dialog()).getAllByRole('button', { name: /^Option \d/ })).toHaveLength(2) })
  expect(findLogos.mock.calls[0]![0]).toBe('https://northline.example/')
  expect(save).not.toHaveBeenCalled()
  expect(within(dialog()).getByRole('button', { name: 'Option 1: Site logo' }).getAttribute('aria-pressed')).toBe('true')
  press('Option 2: App icon')
  press('Save changes')
  await waitFor(() => { expect(onClose).toHaveBeenCalled() })
  expect(saveLogo).toHaveBeenCalledWith('real:northline', 'BBBB', 'https://www.northline.example/apple-touch-icon.png')
  expect(saveLogo.mock.invocationCallOrder[0]!).toBeLessThan(save.mock.invocationCallOrder[0]!)
  expect(save.mock.calls[0]![0]).toMatchObject({ website: 'https://northline.example/', logo })
})

test('Remove logo clears the logo only when the form saves, and Cancel keeps it', async () => {
  const partner = { ...northline(), website: 'https://northline.example/', logo }
  const first = open({ partner })
  expect(field('Website').value).toBe(partner.website)
  press('Cancel')
  expect(first.save).not.toHaveBeenCalled()
  cleanup()
  const { save, saveLogo, onClose } = open({ partner })
  fireEvent.change(field('Website'), { target: { value: 'northline.example' } })
  fireEvent.keyDown(field('Website'), { key: 'Enter' })
  await waitFor(() => { expect(within(dialog()).getByRole('button', { name: 'Remove logo' })).toBeTruthy() })
  press('Remove logo')
  press('Save changes')
  await waitFor(() => { expect(onClose).toHaveBeenCalled() })
  expect(saveLogo).not.toHaveBeenCalled()
  expect(save.mock.calls[0]![0].logo).toBeNull()
})

test('the empty website field and missing page hint use the same example', async () => {
  open({ findLogos: async () => { throw new Error('logo:page-missing') } })
  const website = field('Website')
  expect(website.value).toBe('')
  expect(website.placeholder).toBe('partnerds.ing')
  fireEvent.change(website, { target: { value: 'example.org/missing' } })
  fireEvent.keyDown(website, { key: 'Enter' })
  await waitFor(() => { expect(within(dialog()).getByRole('alert').textContent).toContain('like partnerds.ing.') })
  expect(website.value).toBe('https://example.org/missing')
})

test('lookup and save failures show plain sentences and keep the dialog open', async () => {
  const { onClose } = open({ findLogos: async () => { throw new Error('logo:not-found') }, saveLogo: async () => { throw new Error('logo:too-small') } })
  fireEvent.change(field('Website'), { target: { value: 'not a website' } })
  fireEvent.keyDown(field('Website'), { key: 'Enter' })
  expect(within(dialog()).getByRole('alert').textContent).toBe("That doesn't look like a website address. Try something like partnerds.ing.")
  fireEvent.change(field('Website'), { target: { value: 'nowhere.ca' } })
  fireEvent.keyDown(field('Website'), { key: 'Enter' })
  await waitFor(() => { expect(within(dialog()).getByRole('alert').textContent).toBe("There's no website at that address. Check the spelling.") })
  stubDecoder()
  const file = new File(['png'], 'logo.png', { type: 'image/png' })
  fireEvent.change(within(dialog()).getByLabelText('Upload an image'), { target: { files: [file] } })
  await waitFor(() => { expect(within(dialog()).getByRole('region', { name: 'Logo' }).querySelector('img')).not.toBeNull() })
  expect(within(dialog()).queryByRole('alert')).toBeNull()
  fireEvent.change(field('Website'), { target: { value: '' } })
  press('Save changes')
  await waitFor(() => { expect(within(dialog()).getByRole('alert').textContent).toBe('That image is too small to use as a logo.') })
  expect(onClose).not.toHaveBeenCalled()
})

test('a single result is still offered as a choice, and the current logo stays one click away', async () => {
  const logoImage = vi.fn(async () => JSON.stringify({ base64: 'CCCC' }))
  const save = vi.fn<Save>(async () => true)
  const onClose = vi.fn()
  // Avatars cache loaded logos by partnership and hash for the whole page, so this test uses a hash no other test loads.
  const current = { ...logo, sha256: 'c'.repeat(64) }
  render(<PartnerEditDialog partner={{ ...northline(), website: 'https://northline.example/', logo: current }} busy={false} save={save} onClose={onClose} t={t as never}
    today={today} findLogos={vi.fn(async () => JSON.stringify(candidates.slice(0, 1)))} saveLogo={vi.fn()} logoImage={logoImage} />)
  press('Find logo')
  await waitFor(() => { expect(within(dialog()).getByRole('button', { name: 'Current' })).toBeTruthy() })
  expect(within(dialog()).getByRole('button', { name: 'Option 1: Site logo' }).getAttribute('aria-pressed')).toBe('true')
  press('Current')
  expect(within(dialog()).getByRole('button', { name: 'Current' }).getAttribute('aria-pressed')).toBe('true')
  press('Save changes')
  await waitFor(() => { expect(onClose).toHaveBeenCalled() })
  expect(save.mock.calls[0]![0]).toMatchObject({ logo: current })
})

test('example partnerships have no logo section', () => {
  open({ partner: { ...northline(), example: true } })
  expect(within(dialog()).queryByLabelText('Website')).toBeNull()
})

test('the group is saved trimmed, offers groups already in use, and a blank group removes it', async () => {
  const { save, onClose } = open({ partner: { ...northline(), group: 'Retail' } })
  expect(field('Group').value).toBe('Retail')
  expect([...document.querySelectorAll('#partnerds-groups option')].map(item => item.getAttribute('value'))).toEqual(['Breweries', 'Retail'])
  fireEvent.change(field('Group'), { target: { value: '  Breweries ' } })
  press('Save changes')
  await waitFor(() => { expect(onClose).toHaveBeenCalled() })
  expect(save.mock.calls[0]![0].group).toBe('Breweries')

  cleanup()
  const second = open({ partner: { ...northline(), group: 'Retail' } })
  fireEvent.change(field('Group'), { target: { value: '   ' } })
  press('Save changes')
  await waitFor(() => { expect(second.onClose).toHaveBeenCalled() })
  expect(second.save.mock.calls[0]![0].group).toBeNull()
})

test('marking a partner as an internal working group swaps stage and attention for purpose, meetings, and teammates', async () => {
  const { save, onClose } = open()
  fireEvent.click(field('Internal working group'))
  expect(within(dialog()).queryByLabelText('Stage')).toBeNull()
  expect(within(dialog()).queryByLabelText('Attention')).toBeNull()
  fireEvent.change(field('Purpose'), { target: { value: 'Plan the spring campaign' } })
  fireEvent.change(field('Meets'), { target: { value: ' Mondays ' } })
  press('+ Add teammate')
  fireEvent.change(field('Teammate name'), { target: { value: ' Alex ' } })
  fireEvent.change(field('Role'), { target: { value: 'Lead' } })
  fireEvent.change(field('Email'), { target: { value: 'alex@example' } })
  press('Save changes')
  expect(await within(dialog()).findByRole('alert')).toHaveProperty('textContent', 'Check the email address for Alex.')
  fireEvent.change(field('Email'), { target: { value: 'alex@example.org' } })
  press('+ Add teammate')
  press('Save changes')
  await waitFor(() => { expect(onClose).toHaveBeenCalled() })
  const record = save.mock.calls[0]![0]
  expect(record).toMatchObject({ summary: 'Plan the spring campaign', attention: { status: 'unknown', reasons: [] }, stageHistory: northline().stageHistory })
  expect(record.workingGroup?.meets).toBe('Mondays')
  expect(record.workingGroup?.teammates.map(({ name, role, email }) => ({ name, role, email })))
    .toEqual([{ name: 'Alex', role: 'Lead', email: 'alex@example.org' }])
})

test('a teammate needs a name, and unmarking a working group saves it as a partnership again', async () => {
  const team = { ...northline(), workingGroup: { meets: null, teammates: [{ id: 'a', name: 'Avery', role: null, email: null }] } }
  const { save, onClose } = open({ partner: team })
  expect(field('Internal working group').checked).toBe(true)
  fireEvent.change(field('Teammate name'), { target: { value: '' } })
  fireEvent.change(field('Role'), { target: { value: 'Lead' } })
  press('Save changes')
  expect(await within(dialog()).findByRole('alert')).toHaveProperty('textContent', 'Enter a name for each teammate.')
  press('Remove Teammate name')
  fireEvent.click(field('Internal working group'))
  expect(field('Stage')).toBeTruthy()
  press('Save changes')
  await waitFor(() => { expect(onClose).toHaveBeenCalled() })
  expect(save.mock.calls[0]![0].workingGroup).toBeNull()
})

test('a partnership lists its contacts, and each contact needs a name', async () => {
  const { save, onClose } = open()
  press('+ Add contact')
  fireEvent.change(field('Role'), { target: { value: 'Brand manager' } })
  press('Save changes')
  expect(await within(dialog()).findByRole('alert')).toHaveProperty('textContent', 'Enter a name for each contact.')
  fireEvent.change(field('Contact name'), { target: { value: ' Sarah Kim ' } })
  fireEvent.change(field('Email'), { target: { value: 'taylor@harbour.example' } })
  press('Save changes')
  await waitFor(() => { expect(onClose).toHaveBeenCalled() })
  expect(save.mock.calls[0]![0].contacts.map(({ name, role, email }) => ({ name, role, email })))
    .toEqual([{ name: 'Sarah Kim', role: 'Brand manager', email: 'taylor@harbour.example' }])
})

test('annual value parses formatted dollars, rejects invalid input, and clears back to null', async () => {
  const first = open()
  fireEvent.change(field(en.annualValueField), { target: { value: '-250' } })
  press('Save changes')
  expect(await within(dialog()).findByRole('alert')).toHaveProperty('textContent', en.annualValueInvalid)
  expect(first.save).not.toHaveBeenCalled()

  fireEvent.change(field(en.annualValueField), { target: { value: '$25,500.50' } })
  press('Save changes')
  await waitFor(() => { expect(first.onClose).toHaveBeenCalled() })
  expect(first.save.mock.calls[0]![0].annualValue).toBe(25500.5)

  cleanup()
  const second = open({ partner: { ...northline(), annualValue: 25500.5 } })
  expect(field(en.annualValueField).value).toBe('25500.5')
  fireEvent.change(field(en.annualValueField), { target: { value: '   ' } })
  press('Save changes')
  await waitFor(() => { expect(second.onClose).toHaveBeenCalled() })
  expect(second.save.mock.calls[0]![0].annualValue).toBeNull()
})

test('a dropped image previews locally and saves with no source URL only on Save changes', async () => {
  stubDecoder()
  const { saveLogo, save } = open()
  const region = within(dialog()).getByRole('region', { name: 'Logo' })
  const dataTransfer = { types: ['Files'], files: [new File(['png'], 'ridge.png', { type: 'image/png' })] }
  expect(fireEvent.dragOver(region, { dataTransfer })).toBe(false)
  expect(region.textContent).toContain('Release to preview')
  fireEvent.dragLeave(region)
  expect(region.textContent).toContain('or drop it here')
  expect(fireEvent.drop(field('Website'), { dataTransfer })).toBe(false)
  expect(within(dialog()).getByRole<HTMLButtonElement>('button', { name: 'Save changes' }).disabled).toBe(true)
  await waitFor(() => { expect(region.querySelector('img')?.src).toBe('data:image/png;base64,cG5n') })
  expect(saveLogo).not.toHaveBeenCalled()
  press('Save changes')
  await waitFor(() => { expect(save).toHaveBeenCalled() })
  expect(saveLogo).toHaveBeenCalledWith(northline().id, 'cG5n', null)
  expect(save.mock.calls[0]![0].logo).toEqual(logo)
})

test('invalid drops leave the selected logo intact and Cancel writes nothing', async () => {
  const decode = stubDecoder()
  const { saveLogo, save, onClose } = open()
  const region = within(dialog()).getByRole('region', { name: 'Logo' })
  const file = new File(['png'], 'ridge.png', { type: 'image/png' })
  const drop = (...files: File[]) => fireEvent.drop(region, { dataTransfer: { files } })
  fireEvent.change(within(dialog()).getByLabelText('Upload an image'), { target: { files: [file] } })
  await waitFor(() => { expect(region.querySelector('img')).not.toBeNull() })
  expect(drop()).toBe(true)
  drop(file, file)
  expect(within(region).getByRole('alert').textContent).toBe(en.logoSingleFile)
  drop(new File(['text'], 'note.txt', { type: 'text/plain' }))
  expect(within(region).getByRole('alert').textContent).toBe(en.logoUnsupported)
  decode.mockRejectedValueOnce(new Error('bad image'))
  drop(new File(['bad'], 'bad.png', { type: 'image/png' }))
  await waitFor(() => { expect(within(region).getByRole('alert').textContent).toBe(en.logoUnreadable) })
  expect(region.querySelector('img')?.src).toBe('data:image/png;base64,cG5n')
  press('Cancel')
  expect(onClose).toHaveBeenCalled()
  expect(saveLogo).not.toHaveBeenCalled()
  expect(save).not.toHaveBeenCalled()
})
