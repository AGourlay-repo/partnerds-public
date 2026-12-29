/** Read-only validation of a Partnerds data folder for extensions and paid plugins. */
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { calendarDate, createPartnership } from '../src/domain.ts'
import type { PartnershipId } from '../src/domain.ts'
import { checkPartnerdsData } from '../src/data-check.ts'
import { VaultPortfolioFile } from '../src/vault-storage.ts'

async function withVault(run: (root: string, path: string) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), 'partnerds-check-'))
  try { await new VaultPortfolioFile(root).ready(); await run(root, join(root, '.partnerds', 'portfolio.json')) } finally { await rm(root, { recursive: true, force: true }) }
}

test('a valid folder passes and the check writes nothing', async () => withVault(async (root, path) => {
  const file = new VaultPortfolioFile(root)
  const empty = await file.read()
  await file.write(0, JSON.stringify({ ...empty, partners: [{ ...createPartnership('real:a' as PartnershipId, 'Alpha', calendarDate('2026-06-01')), extensions: { notes: { pinned: true } } }] }))
  const before = await readFile(path, 'utf8')
  expect(await checkPartnerdsData(root)).toEqual({ ok: true, partnerships: 1 })
  expect(await readFile(path, 'utf8')).toBe(before)
}))

test('an unresolved task link names the record and field', async () => withVault(async (root, path) => {
  const document = JSON.parse(await readFile(path, 'utf8')) as { partners: unknown[] }
  const record = createPartnership('real:b' as PartnershipId, 'Beta', calendarDate('2026-06-01'))
  document.partners = [{ ...record, commitments: [{ id: 't1', title: 'Task', owner: 'us', due: null, completed: false, evidence: null, deliverableId: 'missing', meetingId: null }] }]
  await writeFile(path, JSON.stringify(document), { mode: 0o600 })
  expect(await checkPartnerdsData(root)).toEqual({ ok: false, failure: { file: '.partnerds/portfolio.json', record: 'real:b', field: 'commitments[0].deliverableId', message: 'Unknown deliverable' } })
}))

test('a core field removed by custom code is reported', async () => withVault(async (root, path) => {
  const document = JSON.parse(await readFile(path, 'utf8')) as { partners: unknown[] }
  const { meetings: _removed, ...record } = createPartnership('real:c' as PartnershipId, 'Gamma', calendarDate('2026-06-01'))
  document.partners = [record]
  await writeFile(path, JSON.stringify(document), { mode: 0o600 })
  const result = await checkPartnerdsData(root)
  expect(result.ok).toBe(false)
  expect(result.ok ? null : result.failure).toMatchObject({ record: 'real:c', field: 'meetings' })
}))

test('a version 2 file and unreadable JSON are reported without changes', async () => withVault(async (root, path) => {
  await writeFile(path, '{broken', { mode: 0o600 })
  expect(await checkPartnerdsData(root)).toMatchObject({ ok: false, failure: { record: null, field: '(file)' } })
  await writeFile(path, JSON.stringify({ version: 2 }), { mode: 0o600 })
  expect(await checkPartnerdsData(root)).toMatchObject({ ok: false, failure: { record: null, field: 'version', message: 'Portfolio version 2 is upgraded when Partnerds next opens this folder.' } })
  expect(await readFile(path, 'utf8')).toBe(JSON.stringify({ version: 2 }))
}))

test('missing and unsupported versions and document-level failures are reported', async () => withVault(async (root, path) => {
  const document = JSON.parse(await readFile(path, 'utf8')) as { partners: unknown[] }
  const check = async (value: unknown) => { await writeFile(path, JSON.stringify(value), { mode: 0o600 }); return checkPartnerdsData(root) }
  expect(await check({})).toMatchObject({ ok: false, failure: { record: null, field: 'version', message: 'Portfolio version is missing or not an integer.' } })
  expect(await check({ version: '3' })).toMatchObject({ ok: false, failure: { field: 'version', message: 'Portfolio version is missing or not an integer.' } })
  expect(await check({ version: 3.5 })).toMatchObject({ ok: false, failure: { field: 'version', message: 'Portfolio version is missing or not an integer.' } })
  expect(await check({ version: 4 })).toMatchObject({ ok: false, failure: { record: null, field: 'version', message: 'Unsupported portfolio version 4.' } })
  const record = createPartnership('real:d' as PartnershipId, 'Delta', calendarDate('2026-06-01'))
  expect(await check({ ...document, partners: [record, record] })).toMatchObject({ ok: false, failure: { record: null, field: '(document)', message: 'Duplicate partnership' } })
  expect(await check({ ...document, view: undefined })).toMatchObject({ ok: false, failure: { record: null, field: 'view' } })
}))

async function writeRecord(path: string, change: Record<string, unknown>) {
  const document = JSON.parse(await readFile(path, 'utf8')) as { partners: unknown[] }
  const record = createPartnership('real:e' as PartnershipId, 'Epsilon', calendarDate('2026-06-01'))
  document.partners = [{ ...record, ...change }]
  await writeFile(path, JSON.stringify(document), { mode: 0o600 })
}
const task = { id: 't1', title: 'Task', owner: 'us', due: null, completed: false, evidence: null, deliverableId: null, meetingId: null }
const differs = (field: string) => ({ ok: false, failure: { file: '.partnerds/portfolio.json', record: 'real:e', field, message: 'Stored value differs from its saved form.' } })

test('a stored value that its saved form would change is reported', async () => withVault(async (root, path) => {
  await writeRecord(path, { name: '  Zed  ' })
  expect(await checkPartnerdsData(root)).toEqual(differs('name'))
  await writeRecord(path, { commitments: [{ ...task, title: ' Task ' }] })
  expect(await checkPartnerdsData(root)).toEqual(differs('commitments[0].title'))
}))

test('an invalid date names the record and field', async () => withVault(async (root, path) => {
  await writeRecord(path, { commitments: [{ ...task, due: 'soon' }] })
  expect(await checkPartnerdsData(root)).toEqual({ ok: false, failure: { file: '.partnerds/portfolio.json', record: 'real:e', field: 'commitments[0].due', message: 'Expected YYYY-MM-DD' } })
  await writeRecord(path, { created: '2026-13-45' })
  expect(await checkPartnerdsData(root)).toEqual({ ok: false, failure: { file: '.partnerds/portfolio.json', record: 'real:e', field: 'created', message: 'Invalid calendar date' } })
}))

test('record-level and identity failures are reported', async () => withVault(async (root, path) => {
  await writeRecord(path, { example: true })
  expect(await checkPartnerdsData(root)).toEqual({ ok: false, failure: { file: '.partnerds/portfolio.json', record: 'real:e', field: '(record)', message: 'Examples cannot enter real storage' } })
  await writeRecord(path, { id: undefined })
  expect(await checkPartnerdsData(root)).toMatchObject({ ok: false, failure: { record: null, field: 'id' } })
}))

test('a relative data folder is rejected', async () => {
  await expect(checkPartnerdsData('relative/dir')).rejects.toThrow(/absolute/)
})

async function writeNested(path: string, depth: number) {
  const record = { ...createPartnership('real:f' as PartnershipId, 'Phi', calendarDate('2026-06-01')), extensions: { x: 'DEEP' } }
  const document = JSON.parse(await readFile(path, 'utf8')) as { partners: unknown[] }
  document.partners = [record]
  await writeFile(path, JSON.stringify(document).replace('"DEEP"', '{"a":'.repeat(depth) + '1' + '}'.repeat(depth)), { mode: 0o600 })
}
const overflow = { ok: false, failure: { file: '.partnerds/portfolio.json', record: null, field: '(document)', message: expect.stringContaining('Maximum call stack size exceeded') as string } }

test('a document too deeply nested to validate is reported instead of thrown', async () => withVault(async (root, path) => {
  await writeNested(path, 5000)
  expect(await checkPartnerdsData(root)).toMatchObject(overflow)
}))

test('documents nested near the validation limit are reported instead of thrown', async () => withVault(async (root, path) => {
  // Validation overflows at a stack-dependent depth and the saved-form comparison at a smaller one; sweep across both.
  for (let depth = 800; depth <= 4000; depth += 100) {
    await writeNested(path, depth)
    const result = await checkPartnerdsData(root)
    expect(result, `depth ${depth}`).toMatchObject(result.ok ? { ok: true } : overflow)
  }
}))
