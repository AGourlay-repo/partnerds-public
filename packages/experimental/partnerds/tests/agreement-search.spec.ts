/** Partner-scoped agreement keyword search with page citations. */
import { createHash } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import DefaultModel from '@deepseek-ai/dsh-agent-default-model'
import Partnerds from '../src/index.ts'
import { agreementSearchTerms } from '../src/agreement-search.ts'
import type { AgreementSearchResult } from '../src/agreement-search.ts'
import { AgreementFiles } from '../src/attachments.ts'
import { calendarDate, createPartnership } from '../src/domain.ts'
import type { PartnershipId } from '../src/domain.ts'
import { stableIdSuffix, VaultPortfolioFile } from '../src/vault-storage.ts'

const LIMITS = { maxPassages: 10, contextCharacters: 30 }

async function vault() {
  const root = await mkdtemp(join(tmpdir(), 'partnerds-search-'))
  const portfolio = new VaultPortfolioFile(root)
  const empty = await portfolio.read()
  const northline = createPartnership('northline' as PartnershipId, 'Northline', calendarDate('2026-10-16'))
  const harbour = createPartnership('harbour' as PartnershipId, 'Harbour', calendarDate('2026-10-16'))
  await portfolio.write(0, JSON.stringify({ ...empty, partners: [northline, harbour] }))
  portfolio.index.close()
  const files = new AgreementFiles(root, 5242880, 30)
  const original = Buffer.from('%PDF-1.7\nSearch fixture')
  const digest = createHash('sha256').update(original).digest('hex')
  const save = (partner: PartnershipId, id: string, pages: string[]) => files.saveLocalText(partner, id, {
    originalDigest: digest, extractorVersion: 'fixture/1', pages, extractedAt: '2026-10-16T00:00:00.000Z',
  })
  const add = async (partner: PartnershipId, name: string, pages: string[]) => {
    const item = await files.add(partner, name, original.toString('base64'))
    await save(partner, item.id, pages)
    return item
  }
  const search = (partner: PartnershipId, query: string) => files.search(partner, query, 200, LIMITS)
  return { root, files, northline, harbour, add, save, search }
}

const cites = (result: AgreementSearchResult) => result.hits.map(hit => [hit.documentName, hit.firstPage, hit.lastPage])

test('search words are letters and digits only, so no FTS5 syntax reaches the index', () => {
  expect(agreementSearchTerms('"Payment" OR NEAR(due, 5) * col:x -Renewal', 200)).toEqual(['payment', 'or', 'near', 'due', '5', 'col', 'x', 'renewal'])
  expect(agreementSearchTerms('Café  café CAFÉ', 200)).toEqual(['café'])
  expect(agreementSearchTerms('  ""  ', 200)).toEqual([])
  expect(() => agreementSearchTerms('x'.repeat(201), 200)).toThrow('longer than 200')
})

test('results come only from the selected partnership', async () => {
  const { root, northline, harbour, add, search } = await vault()
  try {
    await add(northline.id, 'Northline sponsorship.pdf', ['Northline pays the sponsorship fee each quarter.'])
    await add(harbour.id, 'Harbour sponsorship.pdf', ['Harbour pays the sponsorship fee each year.', 'Harbour logo placement.'])
    expect(cites(await search(northline.id, 'sponsorship fee'))).toEqual([['Northline sponsorship.pdf', 1, 1]])
    expect(cites(await search(harbour.id, 'sponsorship fee'))).toEqual([['Harbour sponsorship.pdf', 1, 1]])
    expect((await search(northline.id, 'harbour logo')).hits).toEqual([])
    expect((await search('unknown' as PartnershipId, 'sponsorship')).hits).toEqual([])
    expect(await search(northline.id, '   ')).toEqual({ match: 'all', hits: [] })
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('several agreements are ranked and each hit cites its agreement and original page', async () => {
  const { root, northline, add, search } = await vault()
  try {
    const main = await add(northline.id, 'Main agreement.pdf', ['Definitions apply.', '', 'Reports are due quarterly. Reports include attendance.'])
    const amendment = await add(northline.id, 'Amendment.pdf', ['The amendment changes the report due date.'])
    const result = await search(northline.id, 'reports')
    expect(result.match).toBe('all')
    expect(cites(result)).toEqual([['Main agreement.pdf', 3, 3], ['Amendment.pdf', 1, 1]])
    expect(result.hits[0]).toMatchObject({ documentId: main.id, excerpt: 'Reports are due quarterly. Reports include attendance.', before: null, after: null })
    expect(result.hits[1]?.documentId).toBe(amendment.id)
    expect(cites(await search(northline.id, 'terminate'))).toEqual([])
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('a clause across a page break cites both pages once, with nearby text from the neighbouring pages', async () => {
  const { root, northline, add, search } = await vault()
  try {
    await add(northline.id, 'Agreement.pdf', [
      'Section 1. The partner receives logo placement on all printed materials.',
      'Section 9. Either party may end this agreement by giving written',
      'notice sixty days in advance. Section 10. Payments stop on that date.',
      'Signatures.',
    ])
    const spanning = await search(northline.id, 'written notice')
    expect(spanning.match).toBe('all')
    expect(spanning.hits).toHaveLength(1)
    expect(spanning.hits[0]).toMatchObject({
      documentName: 'Agreement.pdf', firstPage: 2, lastPage: 3,
      before: { page: 1, text: 'on all printed materials.' }, after: { page: 4, text: 'Signatures.' },
    })
    expect(spanning.hits[0]?.excerpt).toContain('giving written\nnotice sixty')
    const single = await search(northline.id, 'payments stop')
    expect(cites(single)).toEqual([['Agreement.pdf', 3, 3]])
    expect(single.hits[0]).toMatchObject({ before: { page: 2, text: 'agreement by giving written' }, after: { page: 4, text: 'Signatures.' } })
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('passages holding any word are returned when none holds every word', async () => {
  const { root, northline, add, search } = await vault()
  try {
    await add(northline.id, 'Agreement.pdf', ['Insurance certificate required.', '', 'Venue access is provided.'])
    const result = await search(northline.id, 'insurance venue catering')
    expect(result.match).toBe('any')
    expect(cites(result).map(cite => cite[1]).sort()).toEqual([1, 3])
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('updated and removed agreements never return stale text, and search recovers a damaged index', async () => {
  const { root, northline, add, save, search } = await vault()
  try {
    const item = await add(northline.id, 'Agreement.pdf', ['The fee is paid monthly.'])
    await add(northline.id, 'Other.pdf', ['The fee schedule is attached.'])
    await save(northline.id, item.id, ['The fee is paid yearly.'])
    expect((await search(northline.id, 'monthly')).hits).toEqual([])
    expect(cites(await search(northline.id, 'fee'))).toHaveLength(2)
    await rm(join(root, '.partnerds', 'agreements', stableIdSuffix(northline.id), `${item.id}.json`))
    expect(cites(await search(northline.id, 'fee'))).toEqual([['Other.pdf', 1, 1]])
    for (const suffix of ['', '-wal', '-shm']) await rm(join(root, '.partnerds', `index.db${suffix}`), { force: true })
    await writeFile(join(root, '.partnerds', 'index.db'), 'not sqlite')
    const reopened = new AgreementFiles(root, 5242880, 30)
    expect(cites(await reopened.search(northline.id, 'fee schedule', 200, LIMITS))).toEqual([['Other.pdf', 1, 1]])
    await expect(reopened.search(northline.id, 'x'.repeat(201), 200, LIMITS)).rejects.toThrow('longer than 200')
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('the Host search request answers only for a stored partnership', async () => {
  const { root, northline, add } = await vault()
  const ctx = new Context()
  try {
    await add(northline.id, 'Agreement.pdf', ['Reports are due every March.'])
    await mountAgentLoopTestDependencies(ctx)
    await mountAgentLoopTestHarness(ctx)
    await ctx.plugin(DefaultModel, { provider: 'fixture', model: 'fixture' })
    const service = new Partnerds(ctx, Partnerds.Config({ dataDirectory: root, maxContextCharacters: 1000 } as never))
    const result = JSON.parse(await service.searchAgreements(northline.id, 'march reports')) as AgreementSearchResult
    expect(result).toMatchObject({ match: 'all', hits: [{ documentName: 'Agreement.pdf', firstPage: 1, lastPage: 1, excerpt: 'Reports are due every March.' }] })
    await expect(service.searchAgreements('missing', 'march')).rejects.toThrow('Partnership not found')
    expect(Partnerds.Config({ maxContextCharacters: 1000 } as never))
      .toMatchObject({ searchContextCharacters: 240, searchMaxPassages: 10, searchMaxQueryCharacters: 200 })
    expect(() => Partnerds.Config({ searchMaxPassages: 51 } as never)).toThrow()
  } finally {
    await ctx.fiber.dispose()
    await rm(root, { recursive: true, force: true })
  }
})
