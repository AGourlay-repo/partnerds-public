/** Saved partner logo images, stored visibly as `Logo.png` in each partnership folder. */
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { PartnerLogo } from './domain.ts'
import { LogoError, normalizeLogo } from './logo-finder.ts'
import { assertSafeVaultPath, ensureVault, findPartnershipFolder, vaultPaths, writePrivateBytes } from './vault-storage.ts'

/** File name of a saved logo inside its partnership folder. */
export const LOGO_FILE_NAME = 'Logo.png'

/** Decode Remote-transport image bytes against a size limit.
 * @param base64 - Canonical base64 image bytes.
 * @param maxBytes - Largest decoded size.
 * @returns Decoded bytes; oversized or non-canonical base64 throws a {@link LogoError}.
 */
export function decodeLogoUpload(base64: string, maxBytes: number): Buffer {
  if (base64.length > Math.ceil(maxBytes / 3) * 4) throw new LogoError('too-large')
  const bytes = Buffer.from(base64, 'base64')
  if (bytes.length > maxBytes) throw new LogoError('too-large')
  if (bytes.length === 0 || bytes.toString('base64') !== base64) throw new LogoError('unreadable')
  return bytes
}

/** Writes and reads the one logo image of each partnership. */
export class LogoFiles {
  private readonly paths
  constructor(private readonly root: string, private readonly maxBytes: number) { this.paths = vaultPaths(root) }

  private async path(partner: string): Promise<string> {
    const folder = await findPartnershipFolder(this.paths, partner)
    if (!folder) throw new Error('Partnership folder not found.')
    return assertSafeVaultPath(this.paths, join(folder, LOGO_FILE_NAME))
  }

  /** Redraw an image and replace the partnership's saved logo; the portfolio record is the caller's to update.
   * @param partner - Existing partnership id.
   * @param base64 - Image bytes chosen from a lookup or supplied by the user.
   * @param sourceUrl - Https address the image came from, or null for a user-supplied image.
   * @returns Logo record describing the saved file.
   */
  async save(partner: string, base64: string, sourceUrl: string | null): Promise<PartnerLogo> {
    await ensureVault(this.root)
    const logo = await normalizeLogo(decodeLogoUpload(base64, this.maxBytes))
    await writePrivateBytes(await this.path(partner), logo.png)
    return { mediaType: 'image/png', sha256: logo.sha256, sourceUrl }
  }

  /** Read a saved logo when the file still matches its record.
   * @param partner - Existing partnership id.
   * @param logo - The partnership's logo record.
   * @returns Base64 PNG bytes, or null when the file is missing or no longer hashes to `logo.sha256`.
   */
  async read(partner: string, logo: PartnerLogo): Promise<string | null> {
    const bytes = await readFile(await this.path(partner)).catch((error: unknown) => {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw error
    })
    if (bytes === null || createHash('sha256').update(bytes).digest('hex') !== logo.sha256) return null
    return bytes.toString('base64')
  }
}
