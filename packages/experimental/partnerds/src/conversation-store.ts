/** Canonical partnership chats and generated Markdown transcripts. */
import { randomUUID } from 'node:crypto'
import { readFile, readdir } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { z } from 'zod'
import { withFileLock } from '@deepseek-ai/dsh-atomic-write'
import { conversationTurn } from './assistant-types.ts'
import type { ConversationTurn } from './assistant-types.ts'
import {
  canonicalJsonFiles, ensureVault, findPartnershipFolder, partnerMetadataDirectory,
  renderChat, stableIdSuffix, VaultIndex, vaultPaths, writePrivateJson,
} from './vault-storage.ts'

const conversationFile = z.object({
  id: z.union([z.literal('original'), z.uuid()]), partnerId: z.string().min(1), title: z.string().max(200),
  createdAt: z.iso.datetime(), updatedAt: z.iso.datetime(), turns: z.array(conversationTurn),
  archived: z.boolean().optional(),
}).strict()
type ConversationFile = z.infer<typeof conversationFile>
/** Chat metadata shown in the partnership sidebar. */
export type ConversationSummary = Omit<ConversationFile, 'turns' | 'partnerId'>

/** Stores real chats in the vault and fictional example chats in memory. */
export class ConversationStore {
  private readonly paths
  private readonly index
  private readonly examples = new Map<string, ConversationFile>()
  constructor(root: string) { this.paths = vaultPaths(root); this.index = new VaultIndex(this.paths) }

  private exampleKey(scope: string, id: string): string { return `${scope}\0${id}` }
  private filename(scope: string, id: string): string {
    z.union([z.literal('original'), z.uuid()]).parse(id)
    return join(partnerMetadataDirectory(this.paths.chats, scope), `${id}.json`)
  }
  private async partnerFolder(scope: string): Promise<string> {
    const folder = await findPartnershipFolder(this.paths, scope)
    if (!folder) throw new Error('Partnership folder not found.')
    return folder
  }
  private async load(scope: string, id: string): Promise<ConversationFile> {
    let json: string
    try { json = await readFile(this.filename(scope, id), 'utf8') } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT' || id !== 'original') throw error
      const now = new Date().toISOString()
      const initial = { id: 'original', partnerId: scope, title: '', createdAt: now, updatedAt: now, turns: [] }
      await writePrivateJson(this.filename(scope, id), initial)
      json = JSON.stringify(initial)
    }
    const parsed = conversationFile.parse(JSON.parse(json))
    if (parsed.partnerId !== scope) throw new Error('Conversation does not belong to this partnership.')
    return parsed
  }
  private async project(scope: string, row: ConversationFile): Promise<void> {
    await renderChat(this.paths, await this.partnerFolder(scope), row.id, row.title, row.turns, row.archived ?? false)
  }

  /** Validate canonical chats, regenerate transcripts, and rebuild chat index rows. */
  async ready(): Promise<void> {
    await ensureVault(this.paths.root)
    const rows: { id: string; partnerId: string; title: string; path: string; json: string }[] = []
    for (const file of await canonicalJsonFiles(this.paths.chats)) {
      await withFileLock(file.path, async () => {
        const parsed = conversationFile.parse(JSON.parse(await readFile(file.path, 'utf8')))
        if (file.partnerKey !== stableIdSuffix(parsed.partnerId)) {
          throw new Error('Conversation partnership path does not match its canonical record.')
        }
        const projection = await renderChat(
          this.paths, await this.partnerFolder(parsed.partnerId), parsed.id, parsed.title, parsed.turns, parsed.archived ?? false,
        )
        rows.push({
          id: parsed.id, partnerId: parsed.partnerId, title: parsed.title,
          path: relative(this.paths.root, projection), json: JSON.stringify(parsed),
        })
      })
    }
    await this.index.reconcileChats(rows)
  }

  /** Return one partnership's chats without exposing turns.
   * @param scope - Partnership id.
   * @param _name - Partnership label retained by the Remote interface.
   * @param examples - Whether to use the memory-only example store.
   * @returns Chat summaries ordered by last update.
   */
  async list(scope: string, _name: string, examples: boolean): Promise<ConversationSummary[]> {
    const rows = examples
      ? [...this.examples.values()].filter(row => row.partnerId === scope)
      : await this.realRows(scope)
    return rows.map(({ turns: _turns, partnerId: _partnerId, ...summary }) => summary)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  }

  private async realRows(scope: string): Promise<ConversationFile[]> {
    await this.ready()
    const directory = partnerMetadataDirectory(this.paths.chats, scope)
    const entries = await readdir(directory).catch((error: unknown) => {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [] as string[]
      throw error
    })
    return Promise.all(entries.filter(entry => entry.endsWith('.json')).map(async (entry) => {
      const row = conversationFile.parse(JSON.parse(await readFile(join(directory, entry), 'utf8')))
      if (row.partnerId !== scope) throw new Error('Conversation does not belong to this partnership.')
      return row
    }))
  }

  /** Create an empty partnership conversation.
   * @param scope - Partnership id.
   * @param _name - Partnership label retained by the Remote interface.
   * @param examples - Whether to use the memory-only example store.
   * @returns New chat metadata.
   */
  async create(scope: string, _name: string, examples: boolean): Promise<ConversationSummary> {
    const now = new Date().toISOString()
    const row: ConversationFile = {
      id: randomUUID(), partnerId: scope, title: '', createdAt: now, updatedAt: now, turns: [],
    }
    if (examples) this.examples.set(this.exampleKey(scope, row.id), row)
    else {
      await this.partnerFolder(scope)
      await writePrivateJson(this.filename(scope, row.id), row)
      await this.project(scope, row)
      await this.ready()
    }
    const { turns: _turns, partnerId: _partnerId, ...summary } = row
    return summary
  }

  /** Read completed turns from exactly one conversation.
   * @param scope - Partnership id.
   * @param _name - Partnership label retained by the Remote interface.
   * @param examples - Whether to use the memory-only example store.
   * @param id - Chat id.
   * @returns Completed turns from this chat only.
   */
  async read(scope: string, _name: string, examples: boolean, id: string): Promise<ConversationTurn[]> {
    const row = examples ? this.examples.get(this.exampleKey(scope, id)) : await this.load(scope, id)
    if (!row) throw new Error('Conversation not found.')
    if (row.archived) throw new Error('Restore this conversation before continuing it.')
    return row.turns
  }

  /** Archive or restore one chat without removing its messages or transcripts.
   * @param scope - Partnership id.
   * @param examples - Whether to use the memory-only example store.
   * @param id - Existing chat id.
   * @param archived - Whether to remove the chat from active navigation.
   */
  async setArchived(scope: string, examples: boolean, id: string, archived: boolean): Promise<void> {
    const filename = this.filename(scope, id)
    if (examples) {
      const key = this.exampleKey(scope, id)
      const current = this.examples.get(key)
      if (!current) throw new Error('Conversation not found.')
      this.examples.set(key, { ...current, archived })
      return
    }
    await withFileLock(filename, async () => {
      // Archive only existing records; load() may create the original chat on first read.
      const current = conversationFile.parse(JSON.parse(await readFile(filename, 'utf8')))
      if (current.partnerId !== scope) throw new Error('Conversation does not belong to this partnership.')
      await writePrivateJson(filename, { ...current, archived })
    })
    await this.ready()
  }

  /** Append one completed turn and derive the first readable title.
   * @param scope - Partnership id.
   * @param _name - Partnership label retained by the Remote interface.
   * @param examples - Whether to use the memory-only example store.
   * @param id - Chat id.
   * @param turn - Completed attributed turn.
   * @param signal - Optional caller cancellation before commit.
   */
  async append(
    scope: string, _name: string, examples: boolean, id: string,
    turn: ConversationTurn, signal?: AbortSignal,
  ): Promise<void> {
    if (examples) {
      const key = this.exampleKey(scope, id)
      const current = this.examples.get(key)
      if (!current) throw new Error('Conversation not found.')
      if (current.archived) throw new Error('Restore this conversation before continuing it.')
      signal?.throwIfAborted()
      this.examples.set(key, {
        ...current, title: current.title || turn.prompt.slice(0, 80),
        updatedAt: turn.createdAt, turns: [...current.turns, turn],
      })
      return
    }
    const filename = this.filename(scope, id)
    await withFileLock(filename, async () => {
      const current = await this.load(scope, id)
      if (current.archived) throw new Error('Restore this conversation before continuing it.')
      signal?.throwIfAborted()
      const next = {
        ...current, title: current.title || turn.prompt.slice(0, 80),
        updatedAt: turn.createdAt, turns: [...current.turns, turn],
      }
      await writePrivateJson(filename, next)
      await this.project(scope, next)
    })
    await this.ready()
  }
}
