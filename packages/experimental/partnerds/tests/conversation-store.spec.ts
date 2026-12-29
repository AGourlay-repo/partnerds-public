import { expect, test, vi } from 'vitest'
import { mkdtemp, readFile, readdir, rename, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ConversationStore } from '../src/conversation-store.ts'
import type { ConversationTurn } from '../src/assistant-types.ts'
import { calendarDate, createPartnership } from '../src/domain.ts'
import type { PartnershipId } from '../src/domain.ts'
import { stableIdSuffix, VaultPortfolioFile } from '../src/vault-storage.ts'
import * as vaultStorage from '../src/vault-storage.ts'
import { withFileLock } from '@deepseek-ai/dsh-atomic-write'

const turn: ConversationTurn = { id: 'turn-1', prompt: 'Prepare for renewal', answer: 'Review the agreement.', dashboard: null, createdAt: '2026-09-20T12:00:00.000Z', sessionId: 'session-1', provider: 'fixture', model: 'fixture' }

test('real chats persist as canonical JSON and readable Markdown with partner isolation', async () => {
  const root = await mkdtemp(join(tmpdir(), 'partnerds-chats-'))
  try {
    const portfolio = new VaultPortfolioFile(root)
    const empty = await portfolio.read()
    const northline = createPartnership('northline-id' as PartnershipId, 'Northline', calendarDate('2026-09-20'))
    const other = createPartnership('other-id' as PartnershipId, 'Other', calendarDate('2026-09-20'))
    await portfolio.write(0, JSON.stringify({ ...empty, partners: [northline, other] }))
    const store = new ConversationStore(root)
    const created = await store.create(northline.id, northline.name, false)
    await store.append(northline.id, northline.name, false, created.id, turn)
    expect(await new ConversationStore(root).read(northline.id, northline.name, false, created.id)).toEqual([turn])
    await expect(store.read(other.id, other.name, false, created.id)).rejects.toThrow()
    const canonical: unknown = JSON.parse(await readFile(
      join(root, '.partnerds', 'chats', stableIdSuffix(northline.id), `${created.id}.json`), 'utf8',
    ))
    expect(canonical).toMatchObject({ id: created.id, partnerId: northline.id, title: turn.prompt, turns: [turn] })
    const visible = await readdir(join(root, 'Partnerships', `Northline--${stableIdSuffix(northline.id)}`, 'Chats'))
    expect(visible).toEqual([`Prepare for renewal--${stableIdSuffix(created.id)}.md`])
    expect(await readFile(join(root, 'Partnerships', `Northline--${stableIdSuffix(northline.id)}`, 'Chats', visible[0]!), 'utf8')).toContain('fixture/fixture')
    await expect(store.setArchived(other.id, false, created.id, true)).rejects.toThrow()
    await expect(store.setArchived(northline.id, false, '../escape', true)).rejects.toThrow()
    await store.setArchived(northline.id, false, created.id, true)
    const partnerFolder = join(root, 'Partnerships', `Northline--${stableIdSuffix(northline.id)}`)
    const transcript = visible[0]!
    expect(await readdir(join(partnerFolder, 'Chats'))).toEqual([])
    expect(await readdir(join(partnerFolder, 'Archived chats'))).toEqual([transcript])
    // Simulate a transcript written by the status-only archive implementation.
    await rename(join(partnerFolder, 'Archived chats', transcript), join(partnerFolder, 'Chats', transcript))
    const reopened = new ConversationStore(root)
    expect(await reopened.list(northline.id, northline.name, false)).toMatchObject([{ id: created.id, archived: true }])
    await expect(reopened.read(northline.id, northline.name, false, created.id)).rejects.toThrow('Restore')
    await expect(reopened.append(northline.id, northline.name, false, created.id, turn)).rejects.toThrow('Restore')
    expect(await readdir(join(partnerFolder, 'Chats'))).toEqual([])
    expect(await readFile(join(partnerFolder, 'Archived chats', transcript), 'utf8')).toContain(turn.answer)
    await reopened.setArchived(northline.id, false, created.id, false)
    expect(await reopened.read(northline.id, northline.name, false, created.id)).toEqual([turn])
    expect(await readdir(join(partnerFolder, 'Archived chats'))).toEqual([])
    expect(await readdir(join(partnerFolder, 'Chats'))).toEqual([transcript])
    expect((await portfolio.read()).partners).toEqual([northline, other])
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('reconciliation re-reads archive status after capturing a stale directory snapshot', async () => {
  const root = await mkdtemp(join(tmpdir(), 'partnerds-chat-race-'))
  const captured = Promise.withResolvers<undefined>()
  const release = Promise.withResolvers<undefined>()
  const original = vaultStorage.canonicalJsonFiles
  let pending: Promise<void> | undefined
  let restoreSpy: (() => void) | undefined
  try {
    const portfolio = new VaultPortfolioFile(root)
    const empty = await portfolio.read()
    const partner = createPartnership('race' as PartnershipId, 'Race', calendarDate('2026-09-20'))
    await portfolio.write(0, JSON.stringify({ ...empty, partners: [partner] }))
    const store = new ConversationStore(root)
    const chat = await store.create(partner.id, partner.name, false)
    const filename = join(root, '.partnerds', 'chats', stableIdSuffix(partner.id), `${chat.id}.json`)
    const spy = vi.spyOn(vaultStorage, 'canonicalJsonFiles').mockImplementation(async (base) => {
      const files = await original(base)
      captured.resolve(undefined)
      await release.promise
      return files
    })
    restoreSpy = () => { spy.mockRestore() }
    pending = store.ready()
    await captured.promise
    await withFileLock(filename, async () => {
      const record = JSON.parse(await readFile(filename, 'utf8')) as Record<string, unknown>
      await vaultStorage.writePrivateJson(filename, { ...record, archived: true })
    })
    release.resolve(undefined)
    await pending
    const folder = join(root, 'Partnerships', `Race--${stableIdSuffix(partner.id)}`)
    expect(await readdir(join(folder, 'Chats'))).toEqual([])
    expect(await readdir(join(folder, 'Archived chats'))).toHaveLength(1)
  } finally {
    release.resolve(undefined)
    try { await pending } finally { restoreSpy?.(); await rm(root, { recursive: true, force: true }) }
  }
})

test.skipIf(process.platform === 'win32')('rejects an archived-folder symlink without changing the active transcript', async () => {
  // Windows symlink creation requires privileges not granted to the ordinary test lane.
  const root = await mkdtemp(join(tmpdir(), 'partnerds-chat-link-'))
  const outside = await mkdtemp(join(tmpdir(), 'partnerds-chat-outside-'))
  try {
    const paths = await vaultStorage.ensureVault(root)
    const folder = join(paths.partnerships, 'Fixture')
    const active = await vaultStorage.renderChat(paths, folder, 'fixture', 'Fixture', [turn], false)
    const before = await readFile(active)
    expect(before.toString()).toContain('_Metadata: fixture/fixture at 2026-09-20T12:00:00.000Z_')
    const labelled = await vaultStorage.renderChat(paths, folder, 'labelled', 'Labelled', [{ ...turn, task: 'question' }], false)
    expect(await readFile(labelled, 'utf8')).toContain('_Metadata: fixture/fixture (question) at 2026-09-20T12:00:00.000Z_')
    await symlink(outside, join(folder, 'Archived chats'), 'dir')
    await expect(vaultStorage.renderChat(paths, folder, 'fixture', 'Fixture', [turn], true)).rejects.toThrow('symbolic links')
    expect(await readFile(active)).toEqual(before)
    expect(await readdir(outside)).toEqual([])
  } finally {
    await rm(root, { recursive: true, force: true })
    await rm(outside, { recursive: true, force: true })
  }
})

test('example chats stay in memory and never enter the real vault', async () => {
  const root = await mkdtemp(join(tmpdir(), 'partnerds-example-chats-'))
  try {
    const store = new ConversationStore(root)
    const created = await store.create('example-id', 'Example', true)
    await store.append('example-id', 'Example', true, created.id, turn)
    expect(await store.read('example-id', 'Example', true, created.id)).toEqual([turn])
    await store.setArchived('example-id', true, created.id, true)
    expect(await store.list('example-id', 'Example', true)).toMatchObject([{ archived: true }])
    await expect(store.append('example-id', 'Example', true, created.id, turn)).rejects.toThrow('Restore')
    await store.setArchived('example-id', true, created.id, false)
    expect(await store.read('example-id', 'Example', true, created.id)).toEqual([turn])
    await expect(readdir(join(root, '.partnerds', 'chats'))).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await new ConversationStore(root).list('example-id', 'Example', true)).toEqual([])
  } finally { await rm(root, { recursive: true, force: true }) }
})
