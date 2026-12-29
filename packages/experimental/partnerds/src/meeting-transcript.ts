/** Host-side reading of Partnerds Pal transcripts from a partner's Meetings folder. */
import { lstat, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Meeting } from './domain.ts'
import { transcriptFileName } from './meeting-summary.ts'
import { assertSafeVaultPath, findPartnershipFolder } from './vault-storage.ts'
import type { VaultPaths } from './vault-storage.ts'

/** A transcript read for one meeting: its file name, checked absolute path, and text. */
export interface MeetingTranscript { name: string; path: string; text: string }

/** Read the transcript Partnerds Pal saved for a meeting.
 * @param paths - Configured vault paths, used to find the partner folder and reject traversal and symbolic links.
 * @param partnerId - Partnership that owns the meeting.
 * @param meeting - A meeting Partnerds Pal logged, whose notes name its transcript.
 * @param maxCharacters - Longest transcript accepted.
 * @returns The transcript's file name, path, and text; throws a user-facing error when the meeting has no readable transcript.
 */
export async function readMeetingTranscript(
  paths: VaultPaths, partnerId: string, meeting: Meeting, maxCharacters: number,
): Promise<MeetingTranscript> {
  const name = meeting.source === 'pal' ? transcriptFileName(meeting.notes) : null
  if (name === null) throw new Error('This meeting has no Partnerds Pal transcript.')
  const folder = await findPartnershipFolder(paths, partnerId)
  if (folder === null) throw new Error('The partnership folder was not found.')
  const path = await assertSafeVaultPath(paths, join(folder, 'Meetings', name))
  const file = await lstat(path).catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new Error(`The transcript ${name} is no longer in this partner's Meetings folder.`)
    throw error
  })
  if (!file.isFile()) throw new Error(`The transcript ${name} is not a file.`)
  const text = (await readFile(path, 'utf8')).trim()
  if (text === '') throw new Error(`The transcript ${name} is empty.`)
  if (text.length > maxCharacters) throw new Error('This transcript is too long to summarize.')
  return { name, path, text }
}
