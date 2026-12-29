/** Fresh-install vault, canonical portfolio storage, and the one-time version 2 upgrade. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, mkdir, readFile, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, vi } from 'vitest'
import { ZodError } from 'zod'
import { calendarDate, createPartnership } from '../src/domain.ts'
import type { PartnershipId } from '../src/domain.ts'
import { examplePortfolio } from '../src/examples.ts'
import { defaultDashboard, parsePortfolio } from '../src/schema.ts'
import type { PortfolioDocument } from '../src/schema.ts'
import { meetingFileName } from '../src/readable-copies.ts'
import { VaultPortfolioFile, resolvePartnerdsRoot, resolvePublicPartnerdsRoot, stableIdSuffix } from '../src/vault-storage.ts'

function partner(id: string, name: string) { return createPartnership(id as PartnershipId, name, calendarDate('2026-09-11')) }

test('public storage root initializes a clean empty portfolio in Partnerds Public without touching Documents/Partnerds', async () => {
  const home = await mkdtemp(join(tmpdir(), 'partnerds-public-home-'))
  try {
    const root = resolvePublicPartnerdsRoot(undefined, home, {}, 'darwin')
    expect(root).toBe(join(home, 'Library', 'Application Support', 'Partnerds Public', 'Portfolio'))
    const file = new VaultPortfolioFile(root)
    const initial = await file.read()
    expect(initial.partners).toEqual([])
    expect(initial.revision).toBe(0)
    expect(await readdir(root)).toEqual(expect.arrayContaining(['.partnerds', 'Partnerships', 'Settings']))
    expect(await readdir(home)).not.toContain('Documents')
  } finally { await rm(home, { recursive: true, force: true }) }
})

test('fresh startup uses Documents by default and creates private canonical storage', async () => {
  const home = await mkdtemp(join(tmpdir(), 'partnerds-home-'))
  const root = resolvePartnerdsRoot(undefined, home)
  try {
    expect(root).toBe(join(home, 'Documents', 'Partnerds'))
    await new VaultPortfolioFile(root).ready()
    expect(await readdir(root)).toEqual(expect.arrayContaining(['.partnerds', 'Partnerships', 'Settings']))
    expect(JSON.parse(await readFile(join(root, '.partnerds', 'manifest.json'), 'utf8'))).toMatchObject({ version: 1, product: 'Partnerds' })
    expect(JSON.parse(await readFile(join(root, '.partnerds', 'portfolio.json'), 'utf8'))).toMatchObject({ version: 3, revision: 0, partners: [] })
    expect((await stat(root)).mode & 0o777).toBe(0o700)
    expect((await stat(join(root, '.partnerds', 'portfolio.json'))).mode & 0o777).toBe(0o600)
  } finally { await rm(home, { recursive: true, force: true }) }
})

test('dataDirectory rejects relative, empty, and filesystem-root paths', () => {
  expect(() => resolvePartnerdsRoot('relative/folder')).toThrow(/absolute/)
  expect(() => resolvePartnerdsRoot(' ')).toThrow(/absolute/)
  expect(() => resolvePartnerdsRoot('/')).toThrow(/child folder/)
})

test('readable duplicate names retain stable identity and rename in place', async () => {
  const root = await mkdtemp(join(tmpdir(), 'partnerds-vault-'))
  try {
    const file = new VaultPortfolioFile(root)
    const empty = await file.read()
    const first = partner('first', 'Northline')
    const second = partner('second', 'Northline')
    const saved = await file.write(0, JSON.stringify({ ...empty, partners: [first, second] }))
    expect((await readdir(join(root, 'Partnerships'))).sort()).toEqual([
      `Northline--${stableIdSuffix('first')}`, `Northline--${stableIdSuffix('second')}`,
    ].sort())
    const renamed = { ...first, name: 'Northline Supply' }
    await file.write(saved.revision, JSON.stringify({ ...saved, partners: [renamed, second] }))
    const folders = await readdir(join(root, 'Partnerships'))
    expect(folders).toContain(`Northline Supply--${stableIdSuffix('first')}`)
    expect(folders).not.toContain(`Northline--${stableIdSuffix('first')}`)
    expect(await readFile(join(root, 'Partnerships', `Northline Supply--${stableIdSuffix('first')}`, 'Partnership.md'), 'utf8')).toContain('# Northline Supply')
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('restart persistence and revision conflicts preserve canonical data', async () => {
  const root = await mkdtemp(join(tmpdir(), 'partnerds-restart-'))
  try {
    const file = new VaultPortfolioFile(root)
    const initial = await file.read()
    const saved = await file.write(0, JSON.stringify({ ...initial, partners: [partner('one', 'Test Partner')] }))
    assert.deepEqual(await new VaultPortfolioFile(root).read(), saved)
    await assert.rejects(file.write(0, JSON.stringify(initial)), /changed/)
    await assert.rejects(file.write(saved.revision, JSON.stringify({ ...saved, partners: examplePortfolio() })))
    expect((await file.read()).partners).toHaveLength(1)
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('a website and logo survive a restart', async () => {
  const root = await mkdtemp(join(tmpdir(), 'partnerds-logo-'))
  try {
    const file = new VaultPortfolioFile(root)
    const logo = { mediaType: 'image/png', sha256: 'b'.repeat(64), sourceUrl: 'https://www.northline.example/apple-touch-icon.png' } as const
    const record = { ...partner('one', 'Northline Outdoors'), website: 'https://www.northline.example/', logo }
    await file.write(0, JSON.stringify({ ...(await file.read()), partners: [record] }))
    expect((await new VaultPortfolioFile(root).read()).partners[0]).toMatchObject({ website: 'https://www.northline.example/', logo })
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('contact updates and cleared optional fields survive a restart', async () => {
  const root = await mkdtemp(join(tmpdir(), 'partnerds-contacts-'))
  try {
    const file = new VaultPortfolioFile(root)
    const record = {
      ...partner('one', 'Fieldwork'),
      contacts: [
        { id: 'c1', name: 'Jordan', role: null, email: null },
        { id: 'c2', name: 'Sarah Kim', role: 'Brand manager', email: 'taylor@fieldwork.example' },
      ],
    }
    const first = await file.write(0, JSON.stringify({ ...(await file.read()), partners: [record] }))
    const updated = {
      ...record,
      contacts: [
        { id: 'c1', name: 'Jordan Ellis', role: 'VP Partnerships', email: 'jordan@fieldwork.example' },
        { id: 'c2', name: 'Sarah Kim', role: null, email: null },
      ],
    }
    await file.write(first.revision, JSON.stringify({ ...first, partners: [updated] }))
    expect((await new VaultPortfolioFile(root).read()).partners[0]!.contacts).toEqual(updated.contacts)
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('malformed canonical portfolio stops startup without replacing source bytes', async () => {
  const root = await mkdtemp(join(tmpdir(), 'partnerds-source-'))
  try {
    const file = new VaultPortfolioFile(root)
    await file.ready()
    const path = join(root, '.partnerds', 'portfolio.json')
    await writeFile(path, '{broken', { mode: 0o600 })
    await expect(new VaultPortfolioFile(root).ready()).rejects.toThrow()
    expect(await readFile(path, 'utf8')).toBe('{broken')
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('missing and corrupt indexes rebuild without changing canonical files', async () => {
  const root = await mkdtemp(join(tmpdir(), 'partnerds-index-'))
  try {
    let file = new VaultPortfolioFile(root)
    const initial = await file.read()
    await file.write(0, JSON.stringify({ ...initial, partners: [partner('one', 'Indexed Partner')] }))
    const canonical = await readFile(join(root, '.partnerds', 'portfolio.json'))
    const hash = createHash('sha256').update(canonical).digest('hex')
    file.index.close()
    await rm(join(root, '.partnerds', 'index.db'), { force: true })
    file = new VaultPortfolioFile(root)
    expect((await file.read()).partners[0]?.name).toBe('Indexed Partner')
    file.index.close()
    await writeFile(join(root, '.partnerds', 'index.db'), 'not sqlite')
    file = new VaultPortfolioFile(root)
    expect((await file.read()).partners[0]?.name).toBe('Indexed Partner')
    expect((await readdir(join(root, '.partnerds', 'recovery'))).some(name => name.startsWith('index.db.corrupt-'))).toBe(true)
    expect(createHash('sha256').update(await readFile(join(root, '.partnerds', 'portfolio.json'))).digest('hex')).toBe(hash)
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('unsafe labels cannot traverse the vault and escaping symlinks are rejected', async () => {
  const root = await mkdtemp(join(tmpdir(), 'partnerds-containment-'))
  const outside = await mkdtemp(join(tmpdir(), 'partnerds-outside-'))
  try {
    const file = new VaultPortfolioFile(root)
    const empty = await file.read()
    const unsafe = partner('unsafe-id', '../../Northline/Outside')
    await file.write(0, JSON.stringify({ ...empty, partners: [unsafe] }))
    expect((await readdir(join(root, 'Partnerships')))[0]).toBe(`NorthlineOutside--${stableIdSuffix(unsafe.id)}`)
    await rm(join(root, 'Partnerships'), { recursive: true, force: true })
    await mkdir(join(root, 'Partnerships'))
    await symlink(outside, join(root, 'Partnerships', `NorthlineOutside--${stableIdSuffix(unsafe.id)}`))
    await expect(new VaultPortfolioFile(root).ready()).rejects.toThrow(/symbolic link/)
    expect(await readdir(outside)).toEqual([])
  } finally {
    await rm(root, { recursive: true, force: true })
    await rm(outside, { recursive: true, force: true })
  }
})

const v2Evidence = { documentId: 'agreement-1', version: 1, page: 1, quote: 'The partner will co-promote the launch.' }
const v2View = { group: 'attention', growth: false, health: true, touchpointDays: 30, summary: true, commitments: false }
const v2Version = { id: 'dv-1', name: 'Quarterly review', createdAt: '2026-08-01T12:00:00.000Z', prompt: 'Show renewals first', view: v2View }
const v2Dashboards = { 'real:old': { view: v2View, versions: [v2Version] } }
/** The saved version 2 dashboards as read back: the layout options added after version 2 take their defaults. */
const upgradedView = { ...defaultDashboard(), ...v2View }
const upgradedVersion = { ...v2Version, view: upgradedView }
const upgradedDashboards = { 'real:old': { view: upgradedView, versions: [upgradedVersion] } }
const v2Partner = {
  id: 'real:old', name: 'Old Partner', summary: 'Co-promotion partner', example: false, created: '2026-05-01', summaryEvidence: v2Evidence,
  stageHistory: [{ date: '2026-05-01', stage: 'prospect' }], attention: { status: 'unknown', reasons: [] },
  commitments: [{ id: 'c1', title: 'Send report', owner: 'us', due: null, completed: false, evidence: v2Evidence }],
}

/** Version 2 document with one partner, saved dashboard history, and evidence, at the given revision. */
function v2Document(revision: number, partner: Record<string, unknown> = v2Partner): Record<string, unknown> {
  return {
    version: 2, revision, partners: [partner],
    view: { group: 'stage', growth: true, health: true, touchpointDays: null, summary: true, commitments: true },
    dashboardVersions: [v2Version], partnerDashboards: v2Dashboards,
  }
}

/** Stored version 2 document with one partner, at the given revision. */
function storedV2(revision: number): string { return JSON.stringify(v2Document(revision), null, 2) + '\n' }

/** Names of the version 2 recovery copies in a vault. */
async function v2Backups(root: string): Promise<string[]> {
  return (await readdir(join(root, '.partnerds', 'recovery'))).filter(name => name.startsWith('portfolio.v2-'))
}

test('a stored version 2 portfolio upgrades once and keeps a byte-identical owner-only recovery copy', async () => {
  const root = await mkdtemp(join(tmpdir(), 'partnerds-upgrade-'))
  try {
    await new VaultPortfolioFile(root).ready()
    const path = join(root, '.partnerds', 'portfolio.json')
    const v2 = storedV2(4)
    await writeFile(path, v2, { mode: 0o600 })
    const file = new VaultPortfolioFile(root)
    const read = await file.read()
    expect(read.version).toBe(3)
    expect(read.revision).toBe(4)
    expect(read.partners[0]).toMatchObject({ id: 'real:old', deliverables: [], meetings: [], extensions: {} })
    expect(read.partners[0]!.commitments[0]).toMatchObject({ id: 'c1', deliverableId: null, meetingId: null })
    expect(read.dashboardVersions).toEqual([upgradedVersion])
    expect(read.partnerDashboards).toEqual(upgradedDashboards)
    expect(read.partners[0]!.summaryEvidence).toEqual(v2Evidence)
    expect(read.partners[0]!.commitments[0]!.evidence).toEqual(v2Evidence)
    const stored = JSON.parse(await readFile(path, 'utf8')) as { version: number; dashboardVersions: unknown; partnerDashboards: unknown; partners: { summaryEvidence: unknown; commitments: { evidence: unknown }[] }[] }
    expect(stored.version).toBe(3)
    expect(stored.dashboardVersions).toEqual([upgradedVersion])
    expect(stored.partnerDashboards).toEqual(upgradedDashboards)
    expect(stored.partners[0]!.summaryEvidence).toEqual(v2Evidence)
    expect(stored.partners[0]!.commitments[0]!.evidence).toEqual(v2Evidence)
    const backups = await v2Backups(root)
    expect(backups).toHaveLength(1)
    const backupPath = join(root, '.partnerds', 'recovery', backups[0]!)
    expect(await readFile(backupPath, 'utf8')).toBe(v2)
    expect((await stat(backupPath)).mode & 0o777).toBe(0o600)
    await new VaultPortfolioFile(root).ready()
    expect(await v2Backups(root)).toHaveLength(1)
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('the recovery copy keeps the exact bytes of a version 2 file that contains invalid UTF-8', async () => {
  const root = await mkdtemp(join(tmpdir(), 'partnerds-upgrade-bytes-'))
  try {
    await new VaultPortfolioFile(root).ready()
    const path = join(root, '.partnerds', 'portfolio.json')
    const marker = 'AAAA#BBBB'
    const text = Buffer.from(JSON.stringify(v2Document(3, { ...v2Partner, summary: marker }), null, 2) + '\n')
    const at = text.indexOf(marker) + 'AAAA'.length
    const original = Buffer.concat([text.subarray(0, at), Buffer.from([0xff]), text.subarray(at + 1)])
    expect(Buffer.compare(Buffer.from(original.toString('utf8')), original)).not.toBe(0)
    await writeFile(path, original, { mode: 0o600 })
    await new VaultPortfolioFile(root).ready()
    const backups = await v2Backups(root)
    expect(backups).toHaveLength(1)
    expect(Buffer.compare(await readFile(join(root, '.partnerds', 'recovery', backups[0]!)), original)).toBe(0)
    expect((JSON.parse(await readFile(path, 'utf8')) as { version: number }).version).toBe(3)
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('concurrent startups upgrade a stored version 2 portfolio exactly once', async () => {
  const root = await mkdtemp(join(tmpdir(), 'partnerds-concurrent-'))
  try {
    await new VaultPortfolioFile(root).ready()
    const path = join(root, '.partnerds', 'portfolio.json')
    const v2 = storedV2(2)
    await writeFile(path, v2, { mode: 0o600 })
    await Promise.all([new VaultPortfolioFile(root).ready(), new VaultPortfolioFile(root).ready(), new VaultPortfolioFile(root).ready()])
    const backups = await v2Backups(root)
    expect(backups).toHaveLength(1)
    expect(await readFile(join(root, '.partnerds', 'recovery', backups[0]!), 'utf8')).toBe(v2)
    expect((JSON.parse(await readFile(path, 'utf8')) as { version: number }).version).toBe(3)
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('a write over a stored version 2 portfolio keeps the recovery copy before the first version 3 write', async () => {
  const root = await mkdtemp(join(tmpdir(), 'partnerds-write-v2-'))
  try {
    await new VaultPortfolioFile(root).ready()
    const path = join(root, '.partnerds', 'portfolio.json')
    const v2 = storedV2(4)
    await writeFile(path, v2, { mode: 0o600 })
    const written = await new VaultPortfolioFile(root).write(4, JSON.stringify(parsePortfolio(v2)))
    expect(written).toMatchObject({ version: 3, revision: 5 })
    expect((JSON.parse(await readFile(path, 'utf8')) as { version: number }).version).toBe(3)
    const backups = await v2Backups(root)
    expect(backups).toHaveLength(1)
    expect(await readFile(join(root, '.partnerds', 'recovery', backups[0]!), 'utf8')).toBe(v2)
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('an orphaned writer lock stops a first projection after the wait, but not reads of an already projected revision', async () => {
  const root = await mkdtemp(join(tmpdir(), 'partnerds-stale-lock-'))
  try {
    const projected = new VaultPortfolioFile(root)
    await projected.ready()
    const lock = join(root, '.partnerds', 'portfolio.json.lock')
    await writeFile(lock, '99999\n', { mode: 0o600, flag: 'wx' })
    expect((await projected.read()).version).toBe(3)
    await expect(new VaultPortfolioFile(root).read()).rejects.toThrow(/timed out waiting for the writer lock/)
    expect(await readFile(lock, 'utf8')).toBe('99999\n')
    await rm(lock)
    expect((await new VaultPortfolioFile(root).read()).version).toBe(3)
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('a malformed version 2 portfolio stops startup without a recovery copy or rewrite', async () => {
  const root = await mkdtemp(join(tmpdir(), 'partnerds-bad-v2-'))
  try {
    await new VaultPortfolioFile(root).ready()
    const path = join(root, '.partnerds', 'portfolio.json')
    const bad = JSON.stringify({ version: 2, revision: 0, partners: [{ id: 'x' }], view: {}, dashboardVersions: [], partnerDashboards: {} })
    await writeFile(path, bad, { mode: 0o600 })
    await expect(new VaultPortfolioFile(root).ready()).rejects.toBeInstanceOf(ZodError)
    expect(await readFile(path, 'utf8')).toBe(bad)
    expect(await v2Backups(root)).toHaveLength(0)
  } finally { await rm(root, { recursive: true, force: true }) }
})

/** Names and contents of every file in a folder, for idempotence checks. */
async function folderSnapshot(folder: string): Promise<Record<string, string>> {
  const result: Record<string, string> = {}
  for (const name of (await readdir(folder)).sort()) result[name] = await readFile(join(folder, name), 'utf8')
  return result
}

test('meeting copies are written, renamed, removed, idempotent, and leave other files alone', async () => {
  const root = await mkdtemp(join(tmpdir(), 'partnerds-meetings-'))
  try {
    const file = new VaultPortfolioFile(root)
    const empty = await file.read()
    const base = { ...examplePortfolio().find(item => item.name === 'Northline Outdoors')!, example: false }
    const first = base.meetings[0]!
    let saved = await file.write(0, JSON.stringify({ ...empty, partners: [base] }))
    const folder = join(root, 'Partnerships', `Northline Outdoors--${stableIdSuffix(base.id)}`)
    const meetings = join(folder, 'Meetings')
    expect(await readdir(meetings)).toHaveLength(4)
    expect(await readFile(join(meetings, meetingFileName(first)), 'utf8')).toContain('# Kickoff call')
    const partnership = await readFile(join(folder, 'Partnership.md'), 'utf8')
    expect(partnership).toContain('## Term')
    expect(partnership).toContain('### Fall event')
    expect(partnership).toContain('## Meetings')

    await writeFile(join(meetings, 'Pal transcript.md'), 'kept', { mode: 0o600 })
    await writeFile(join(meetings, 'Notes--abc.md'), 'kept too', { mode: 0o600 })
    const before = await folderSnapshot(meetings)
    saved = await file.write(saved.revision, JSON.stringify(saved))
    expect(await folderSnapshot(meetings)).toEqual(before)
    expect(await readFile(join(folder, 'Partnership.md'), 'utf8')).toBe(partnership)

    const renamed = { ...first, title: 'Launch call' }
    const renamedPartner = { ...base, meetings: [renamed, ...base.meetings.slice(1)] }
    saved = await file.write(saved.revision, JSON.stringify({ ...saved, partners: [renamedPartner] }))
    const afterRename = await readdir(meetings)
    expect(afterRename).toContain(meetingFileName(renamed))
    expect(afterRename).not.toContain(meetingFileName(first))
    expect(afterRename).toHaveLength(6)

    const remaining = base.meetings.slice(1)
    const commitments = base.commitments.map(item => item.meetingId === first.id ? { ...item, meetingId: null } : item)
    saved = await file.write(saved.revision, JSON.stringify({ ...saved, partners: [{ ...base, meetings: remaining, commitments }] }))
    const afterRemove = await readdir(meetings)
    expect(afterRemove).not.toContain(meetingFileName(renamed))
    expect(afterRemove.sort()).toEqual([...remaining.map(meetingFileName), 'Notes--abc.md', 'Pal transcript.md'].sort())
    expect(await readFile(join(meetings, 'Pal transcript.md'), 'utf8')).toBe('kept')
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('a symbolic link in the Meetings folder is not followed or deleted', async () => {
  const root = await mkdtemp(join(tmpdir(), 'partnerds-meetings-link-'))
  const outside = await mkdtemp(join(tmpdir(), 'partnerds-meetings-outside-'))
  try {
    const file = new VaultPortfolioFile(root)
    const empty = await file.read()
    const base = { ...examplePortfolio().find(item => item.name === 'Harbour Supply')!, example: false }
    const saved = await file.write(0, JSON.stringify({ ...empty, partners: [base] }))
    const meetings = join(root, 'Partnerships', `Harbour Supply--${stableIdSuffix(base.id)}`, 'Meetings')
    await writeFile(join(outside, 'secret.md'), 'secret')
    await symlink(join(outside, 'secret.md'), join(meetings, `Stale--${'0'.repeat(12)}.md`))
    await expect(file.write(saved.revision, JSON.stringify(saved))).rejects.toThrow(/symbolic link/)
    expect(await readFile(join(outside, 'secret.md'), 'utf8')).toBe('secret')
  } finally {
    await rm(root, { recursive: true, force: true })
    await rm(outside, { recursive: true, force: true })
  }
})

/** Rewrite the portfolio file the way Partnerds Pal does: another program replaces it directly, one revision higher. */
async function rewriteExternally(root: string, change: (document: PortfolioDocument) => PortfolioDocument): Promise<PortfolioDocument> {
  const path = join(root, '.partnerds', 'portfolio.json')
  const next = change(parsePortfolio(await readFile(path, 'utf8')))
  const written = { ...next, revision: next.revision + 1 }
  await writeFile(path, JSON.stringify(written, null, 2) + '\n', { mode: 0o600 })
  return written
}

test('an external change shows in the stored revision and rebuilds the readable copies once', async () => {
  const root = await mkdtemp(join(tmpdir(), 'partnerds-external-'))
  try {
    const file = new VaultPortfolioFile(root)
    const saved = await file.write(0, JSON.stringify({ ...await file.read(), partners: [partner('one', 'First Partner')] }))
    expect(await file.storedRevision()).toBe(saved.revision)
    expect(await file.refreshProjection()).toBe(false)

    const added = partner('pal-added', 'Added By Pal')
    const external = await rewriteExternally(root, document => ({ ...document, partners: [...document.partners, added] }))
    expect(await file.storedRevision()).toBe(external.revision)
    const folder = join(root, 'Partnerships', `Added By Pal--${stableIdSuffix(added.id)}`)
    await expect(readFile(join(folder, 'Partnership.md'), 'utf8')).rejects.toThrow(/ENOENT/)

    expect(await file.refreshProjection()).toBe(true)
    expect(await readFile(join(folder, 'Partnership.md'), 'utf8')).toContain('# Added By Pal')
    expect((await file.read()).partners.map(item => item.name)).toEqual(['First Partner', 'Added By Pal'])

    await rm(join(folder, 'Partnership.md'))
    expect(await file.refreshProjection()).toBe(false)
    await expect(readFile(join(folder, 'Partnership.md'), 'utf8')).rejects.toThrow(/ENOENT/)
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('a meeting Pal appends gets its readable meeting copy', async () => {
  const root = await mkdtemp(join(tmpdir(), 'partnerds-external-meeting-'))
  try {
    const file = new VaultPortfolioFile(root)
    const base = partner('with-meeting', 'Meeting Partner')
    await file.write(0, JSON.stringify({ ...await file.read(), partners: [base] }))
    const meeting = { id: 'pal-meeting-1', date: calendarDate('2026-10-08'), title: 'Pal recorded call', notes: 'Agreed next steps.', deliverableIds: [], source: 'pal' as const }
    const task = { id: 'pal-task-1', title: 'Send the recap', owner: 'us' as const, due: null, completed: false, evidence: null, deliverableId: null, meetingId: meeting.id }
    await rewriteExternally(root, document => ({
      ...document, partners: [{ ...base, meetings: [meeting], commitments: [task] }],
    }))
    expect(await file.refreshProjection()).toBe(true)
    const copy = join(root, 'Partnerships', `Meeting Partner--${stableIdSuffix(base.id)}`, 'Meetings', meetingFileName(meeting))
    const text = await readFile(copy, 'utf8')
    expect(text).toContain('# Pal recorded call')
    expect(text).toContain('Send the recap')
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('refreshing the projection reports a malformed or missing stored portfolio', async () => {
  const root = await mkdtemp(join(tmpdir(), 'partnerds-external-bad-'))
  try {
    const file = new VaultPortfolioFile(root)
    await file.ready()
    const path = join(root, '.partnerds', 'portfolio.json')
    await writeFile(path, JSON.stringify({ version: 3, revision: 4, partners: 'broken' }))
    expect(await file.storedRevision()).toBe(4)
    await expect(file.refreshProjection()).rejects.toBeInstanceOf(ZodError)
    await writeFile(path, '{broken')
    await expect(file.storedRevision()).rejects.toThrow()
    await rm(path)
    await expect(file.storedRevision()).rejects.toThrow(/missing/)
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('a revision-conflicting save after an external change fails without overwriting it', async () => {
  const root = await mkdtemp(join(tmpdir(), 'partnerds-external-conflict-'))
  try {
    const file = new VaultPortfolioFile(root)
    const observed = await file.write(0, JSON.stringify({ ...await file.read(), partners: [partner('one', 'First Partner')] }))
    const external = await rewriteExternally(root, document => ({ ...document, partners: [...document.partners, partner('two', 'Second Partner')] }))
    await expect(file.write(observed.revision, JSON.stringify({ ...observed, partners: [] }))).rejects.toThrow('Portfolio changed. Reload before saving again.')
    expect(parsePortfolio(await readFile(join(root, '.partnerds', 'portfolio.json'), 'utf8'))).toEqual(external)
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('callers that notice the same external change together project it once', async () => {
  const root = await mkdtemp(join(tmpdir(), 'partnerds-external-race-'))
  try {
    const file = new VaultPortfolioFile(root)
    await file.ready()
    await rewriteExternally(root, document => ({ ...document, partners: [partner('raced', 'Raced Partner')] }))
    const results = await Promise.all([file.refreshProjection(), file.refreshProjection(), file.refreshProjection()])
    expect(results.filter(Boolean)).toHaveLength(1)
    expect(await file.refreshProjection()).toBe(false)
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('read returns the revision and partners of one document even when another program saves during the projection', async () => {
  const root = await mkdtemp(join(tmpdir(), 'partnerds-external-consistent-'))
  try {
    const file = new VaultPortfolioFile(root)
    await file.ready()
    await rewriteExternally(root, document => ({ ...document, partners: [partner('a', 'Alpha')] }))
    const reconcile = file.index.reconcilePartners.bind(file.index)
    const spy = vi.spyOn(file.index, 'reconcilePartners').mockImplementationOnce(async (partners, folderFor) => {
      await rewriteExternally(root, document => ({ ...document, partners: [...document.partners, partner('b', 'Beta')] }))
      await reconcile(partners, folderFor)
    })
    const first = await file.read()
    expect(spy).toHaveBeenCalledTimes(1)
    expect({ revision: first.revision, names: first.partners.map(item => item.name) }).toEqual({ revision: 1, names: ['Alpha'] })

    expect(await file.storedRevision()).toBe(2)
    const second = await file.read()
    expect({ revision: second.revision, names: second.partners.map(item => item.name) }).toEqual({ revision: 2, names: ['Alpha', 'Beta'] })
    expect(await file.refreshProjection()).toBe(false)
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('a projection waiting on an orphaned lock runs exactly once after the lock is removed', async () => {
  const root = await mkdtemp(join(tmpdir(), 'partnerds-external-lock-'))
  try {
    const file = new VaultPortfolioFile(root)
    await file.ready()
    await rewriteExternally(root, document => ({ ...document, partners: [partner('locked', 'Locked Partner')] }))
    const projections = vi.spyOn(file.index, 'reconcilePartners')
    const lock = join(root, '.partnerds', 'portfolio.json.lock')
    await writeFile(lock, '99999\n', { mode: 0o600, flag: 'wx' })
    const waiting = [file.refreshProjection(), file.refreshProjection()]
    await new Promise(resolve => setTimeout(resolve, 150))
    expect(projections).not.toHaveBeenCalled()
    await rm(lock)
    expect((await Promise.all(waiting)).filter(Boolean)).toHaveLength(1)
    expect(projections).toHaveBeenCalledTimes(1)
    expect((await file.read()).partners.map(item => item.name)).toEqual(['Locked Partner'])
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('two first reads of a new revision project it once', async () => {
  const root = await mkdtemp(join(tmpdir(), 'partnerds-first-reads-'))
  try {
    await new VaultPortfolioFile(root).ready()
    const file = new VaultPortfolioFile(root)
    const projections = vi.spyOn(file.index, 'reconcilePartners')
    const [first, second] = await Promise.all([file.read(), file.read()])
    expect(first).toEqual(second)
    expect(projections).toHaveBeenCalledTimes(1)
  } finally { await rm(root, { recursive: true, force: true }) }
})
