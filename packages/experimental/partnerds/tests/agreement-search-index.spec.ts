/** Agreement page text in the rebuildable SQLite index follows the canonical agreement records. */
import { createHash } from 'node:crypto'
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { expect, test } from 'vitest'
import { agreementPassages } from '../src/agreement-search.ts'
import { AgreementFiles } from '../src/attachments.ts'
import { calendarDate, createPartnership } from '../src/domain.ts'
import type { PartnershipId } from '../src/domain.ts'
import { stableIdSuffix, VaultPortfolioFile } from '../src/vault-storage.ts'

interface PassageRow {
  partner: string
  document: string
  name: string
  first: number
  last: number
  text: string
  digest: string | null
  version: string | null
}

function indexRows(root: string): PassageRow[] {
  const db = new DatabaseSync(join(root, '.partnerds', 'index.db'))
  try {
    return db.prepare(`SELECT p.partnership_id AS partner, p.document_id AS document, t.document_name AS name, p.first_page AS first, p.last_page AS last,
      p.text AS text, t.original_digest AS digest, t.extractor_version AS version
      FROM agreement_passages p JOIN agreement_text t USING (partnership_id, document_id) ORDER BY partner, document, first, last`).all() as unknown as PassageRow[]
  } finally { db.close() }
}

function ftsMatches(root: string, term: string): number {
  const db = new DatabaseSync(join(root, '.partnerds', 'index.db'))
  try { return (db.prepare('SELECT count(*) AS n FROM agreement_passages_fts WHERE agreement_passages_fts MATCH ?').get(term) as { n: number }).n } finally { db.close() }
}

async function vault() {
  const root = await mkdtemp(join(tmpdir(), 'partnerds-search-index-'))
  const portfolio = new VaultPortfolioFile(root)
  const empty = await portfolio.read()
  const one = createPartnership('one' as PartnershipId, 'Northline', calendarDate('2026-10-16'))
  const two = createPartnership('two' as PartnershipId, 'Harbour', calendarDate('2026-10-16'))
  await portfolio.write(0, JSON.stringify({ ...empty, partners: [one, two] }))
  portfolio.index.close()
  const files = new AgreementFiles(root, 5242880, 40)
  const original = Buffer.from('%PDF-1.7\nSearch fixture')
  const digest = createHash('sha256').update(original).digest('hex')
  const add = async (partner: PartnershipId, name: string, pages: string[]) => {
    const item = await files.add(partner, name, original.toString('base64'))
    await files.saveLocalText(partner, item.id, { originalDigest: digest, extractorVersion: 'fixture/1', pages, extractedAt: '2026-10-16T00:00:00.000Z' })
    return item
  }
  return { root, files, one, two, digest, add }
}

test('passages hold each non-empty page and each break between two non-empty pages', () => {
  expect(agreementPassages(['  Payment is due quarterly.  ', '', 'Reports are due in March.', 'Termination needs notice.'], 12)).toEqual([
    { firstPage: 1, lastPage: 1, text: 'Payment is due quarterly.' },
    { firstPage: 3, lastPage: 3, text: 'Reports are due in March.' },
    { firstPage: 4, lastPage: 4, text: 'Termination needs notice.' },
    { firstPage: 3, lastPage: 4, text: 'in March.\nTermination' },
  ])
  expect(agreementPassages([], 12)).toEqual([])
  expect(agreementPassages(['Signature-and-countersignature', 'Schedule-A-applies-throughout'], 8)).toContainEqual(
    { firstPage: 1, lastPage: 2, text: 'ignature\nSchedule' },
  )
})

test('agreement text is indexed with partner, document, name, original page, and version identity', async () => {
  const { root, files, one, two, digest, add } = await vault()
  try {
    const first = await add(one.id, 'Sponsorship.pdf', ['Payment of CAD 5,000 is due quarterly.', '', 'Reports are due every March.'])
    const second = await add(two.id, 'Harbour.pdf', ['Harbour reports are due every June.'])
    const rows = indexRows(root)
    expect(rows).toEqual(expect.arrayContaining([
      { partner: one.id, document: first.id, name: 'Sponsorship.pdf', first: 1, last: 1, text: 'Payment of CAD 5,000 is due quarterly.', digest, version: 'fixture/1' },
      { partner: one.id, document: first.id, name: 'Sponsorship.pdf', first: 3, last: 3, text: 'Reports are due every March.', digest, version: 'fixture/1' },
      { partner: two.id, document: second.id, name: 'Harbour.pdf', first: 1, last: 1, text: 'Harbour reports are due every June.', digest, version: 'fixture/1' },
    ]))
    expect(rows).toHaveLength(3)
    expect(ftsMatches(root, 'quarterly')).toBe(1)
    expect(ftsMatches(root, 'report')).toBe(2)
    await files.ready()
    expect(indexRows(root)).toEqual(rows)
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('changed text replaces its rows and removed records leave no hits', async () => {
  const { root, files, one, digest, add } = await vault()
  try {
    const item = await add(one.id, 'Sponsorship.pdf', ['Old payment clause.'])
    await files.saveLocalText(one.id, item.id, { originalDigest: digest, extractorVersion: 'fixture/2', pages: ['New payment clause.', 'Renewal terms.'], extractedAt: '2026-10-16T01:00:00.000Z' })
    const rows = indexRows(root)
    expect(rows.map(row => [row.first, row.last, row.text, row.version])).toEqual([
      [1, 1, 'New payment clause.', 'fixture/2'], [1, 2, 'New payment clause.\nRenewal terms.', 'fixture/2'], [2, 2, 'Renewal terms.', 'fixture/2'],
    ])
    expect(ftsMatches(root, 'old')).toBe(0)
    expect(ftsMatches(root, 'payment')).toBe(2)
    await rm(join(root, '.partnerds', 'agreements', stableIdSuffix(one.id), `${item.id}.json`))
    await files.ready()
    expect(indexRows(root)).toEqual([])
    expect(ftsMatches(root, 'payment')).toBe(0)
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('a report saved before local text was retained is indexed without version identity', async () => {
  const { root, files, one } = await vault()
  try {
    const item = await files.add(one.id, 'Older.pdf', Buffer.from('%PDF-1.7\nOlder').toString('base64'))
    expect(indexRows(root)).toEqual([])
    await files.saveReport(one.id, item.id, { status: 'ready', reviewed: false, error: null, pages: ['Older report clause.'], extraction: null, processedAt: '2026-09-14T00:00:00.000Z', sessionId: null })
    expect(indexRows(root)).toEqual([{ partner: one.id, document: item.id, name: 'Older.pdf', first: 1, last: 1, text: 'Older report clause.', digest: null, version: null }])
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('missing, outdated, corrupt, and partly emptied indexes rebuild from canonical records', async () => {
  const { root, one, add } = await vault()
  const index = join(root, '.partnerds', 'index.db')
  try {
    await add(one.id, 'Sponsorship.pdf', ['Payment is due quarterly.', 'Reports are due every March.'])
    const expected = indexRows(root)
    expect(expected).toHaveLength(3)
    const reopen = () => new AgreementFiles(root, 5242880, 40).ready()

    await rm(index); await rm(`${index}-wal`, { force: true }); await rm(`${index}-shm`, { force: true })
    await reopen()
    expect(indexRows(root)).toEqual(expected)

    let db = new DatabaseSync(index); db.exec('PRAGMA user_version = 1'); db.close()
    await reopen()
    expect(indexRows(root)).toEqual(expected)

    db = new DatabaseSync(index)
    const row = db.prepare('SELECT id FROM agreement_passages ORDER BY id LIMIT 1').get() as { id: number }
    db.prepare("INSERT INTO agreement_passages_fts (agreement_passages_fts, rowid, text) VALUES ('delete', ?, 'unrelated words')").run(row.id)
    db.close()
    await reopen()
    expect(indexRows(root)).toEqual(expected)
    expect(ftsMatches(root, 'quarterly')).toBe(2)

    db = new DatabaseSync(index); db.exec('DELETE FROM agreement_passages WHERE first_page = 2'); db.close()
    await reopen()
    expect(indexRows(root)).toEqual(expected)

    await rm(`${index}-wal`, { force: true }); await rm(`${index}-shm`, { force: true })
    await writeFile(index, 'not sqlite')
    await reopen()
    expect(indexRows(root)).toEqual(expected)
    const recovered = await readdir(join(root, '.partnerds', 'recovery'))
    expect(recovered.filter(name => name.startsWith('index.db.corrupt-'))).toHaveLength(3)
  } finally { await rm(root, { recursive: true, force: true }) }
})
