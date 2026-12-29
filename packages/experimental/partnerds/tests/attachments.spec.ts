/** Agreement originals remain byte-identical and partner scoped. */
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { AgreementFiles } from '../src/attachments.ts'
import { calendarDate, createPartnership } from '../src/domain.ts'
import type { PartnershipId } from '../src/domain.ts'
import { stableIdSuffix, VaultPortfolioFile, writePrivateJson } from '../src/vault-storage.ts'

test('PDF originals survive restart, report review, and download without byte changes', async () => {
  const root = await mkdtemp(join(tmpdir(), 'partnerds-pdf-'))
  try {
    const portfolio = new VaultPortfolioFile(root)
    const empty = await portfolio.read()
    const one = createPartnership('one' as PartnershipId, 'Northline', calendarDate('2026-09-20'))
    const two = createPartnership('two' as PartnershipId, 'Other', calendarDate('2026-09-20'))
    await portfolio.write(0, JSON.stringify({ ...empty, partners: [one, two] }))
    const files = new AgreementFiles(root, 5242880, 240)
    const source = Buffer.from('%PDF-1.7\nExample original\0bytes')
    const item = await files.add(one.id, 'agreement.pdf', source.toString('base64'))
    const pdf = join(root, 'Partnerships', `Northline--${stableIdSuffix(one.id)}`, 'Agreements', `agreement--${stableIdSuffix(item.id)}.pdf`)
    expect(await readFile(pdf)).toEqual(source)
    const hash = createHash('sha256').update(await readFile(pdf)).digest('hex')
    expect(await new AgreementFiles(root, 5242880, 240).read(one.id, item.id)).toMatchObject({ name: 'agreement.pdf', base64: source.toString('base64') })
    expect(await files.list(one.id)).toEqual([item])
    expect(await files.list(two.id)).toEqual([])
    await expect(files.read(two.id, item.id)).rejects.toThrow()
    await expect(files.read(one.id, '../outside')).rejects.toThrow()
    await expect(files.add(one.id, 'wrong.pdf', Buffer.from('not a PDF').toString('base64'))).rejects.toThrow()
    const report = { status: 'ready' as const, reviewed: false, error: null, pages: ['Northline report due December 1.'], extraction: { summary: 'Reporting', value: null, term: { start: null, end: null }, deliverables: [], items: [] }, processedAt: '2026-09-14T00:00:00.000Z', sessionId: 'test-session' }
    await files.saveReport(one.id, item.id, report)
    await files.saveReport(one.id, item.id, { ...report, reviewed: true })
    const metadataPath = join(root, '.partnerds', 'agreements', stableIdSuffix(one.id), `${item.id}.json`)
    const legacy = JSON.parse(await readFile(metadataPath, 'utf8')) as Record<string, unknown>
    delete legacy.localText
    await writePrivateJson(metadataPath, legacy)
    expect(await new AgreementFiles(root, 5242880, 240).localText(one.id, item.id)).toBeNull()
    const text = { originalDigest: hash, extractorVersion: 'fixture/1', pages: report.pages, extractedAt: '2026-10-02T00:00:00.000Z' }
    await files.saveLocalText(one.id, item.id, text)
    expect(await new AgreementFiles(root, 5242880, 240).localText(one.id, item.id)).toEqual(text)
    await expect(files.localText(two.id, item.id)).rejects.toThrow()
    await expect(files.saveLocalText(one.id, item.id, { ...text, originalDigest: 'invalid' })).rejects.toThrow()
    expect((await new AgreementFiles(root, 5242880, 240).list(one.id))[0]?.report).toMatchObject({ reviewed: true, pages: report.pages })
    expect(createHash('sha256').update(await readFile(pdf)).digest('hex')).toBe(hash)
    const metadata = await readFile(metadataPath, 'utf8')
    expect(metadata).not.toContain(source.toString('base64'))
    const beforeOversized = await files.list(one.id)
    await expect(new AgreementFiles(root, source.length - 1, 240).add(one.id, 'oversized.pdf', source.toString('base64'))).rejects.toThrow('upload limit')
    await expect(files.add(one.id, 'over-five-mib.pdf', Buffer.concat([source, Buffer.alloc(5242880)]).toString('base64'))).rejects.toThrow('upload limit')
    expect(await files.list(one.id)).toEqual(beforeOversized)
    expect((await readdir(join(root, 'Partnerships', `Northline--${stableIdSuffix(one.id)}`, 'Agreements'))).some(name => name.endsWith('.extraction.md'))).toBe(true)
  } finally { await rm(root, { recursive: true, force: true }) }
})
