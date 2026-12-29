import { describe, expect, it } from 'vitest'
import {
  extendArchiveManifest,
  parseArchiveManifest,
  renderArchiveManifest,
  validateArchiveArtifacts,
  validateArchiveManifestExtension,
  type ArchiveManifest,
} from './archived-agent-notes.ts'
import { isArchivedAgentNotePath } from './repo-files.ts'

const PATH = 'process/2026-07-26-example.md'

function fixture(): Map<string, Buffer> {
  return new Map([[PATH, Buffer.from('# Agent Note: Example\n\nStatus: implemented\nArchived: 2026-07-26\n\n## Problem\n\nExample.\n')]])
}

describe('archived Agent Notes', () => {
  it('recognizes archived paths with POSIX and Windows separators', () => {
    expect(isArchivedAgentNotePath('.agents/notes/archived/process/example.md')).toBe(true)
    expect(isArchivedAgentNotePath('.agents\\notes\\archived\\process\\example.md')).toBe(true)
    expect(isArchivedAgentNotePath('.agents/notes/implemented/process/example.md')).toBe(false)
  })

  it('accepts one implemented note with matching archive metadata', () => {
    expect(validateArchiveArtifacts(fixture())).toEqual([])
  })

  it('rejects other file kinds and invalid archive headers', () => {
    const artifacts = fixture()
    artifacts.set('process/2026-07-26-example.draft.md', Buffer.from('# Agent Note: exemple\n'))
    artifacts.set(PATH, Buffer.from('# Agent Note: Example\n\nStatus: proposed\nArchived: yesterday\n'))
    const errors = validateArchiveArtifacts(artifacts).join('\n')
    expect(errors).toMatch(/2026-07-26-example\.draft\.md: expected \{kind\}\/yyyy-mm-dd-topic\.md/)
    expect(errors).toMatch(/line 3 must be `Status: implemented`/)
    expect(errors).toMatch(/line 4 must be `Archived: YYYY-MM-DD`/)
  })

  it('extends the manifest without permitting a sealed change or removal', () => {
    const artifacts = fixture()
    const first = extendArchiveManifest({ version: 2, files: {} }, artifacts)
    expect(first.errors).toEqual([])
    expect(first.added).toEqual([PATH])

    const sealed: ArchiveManifest = { version: 2, files: first.files }
    const changed = new Map(artifacts)
    changed.set(PATH, Buffer.from('changed'))
    expect(extendArchiveManifest(sealed, changed).errors).toEqual([`${PATH}: sealed content hash changed`])
    changed.delete(PATH)
    expect(extendArchiveManifest(sealed, changed).errors).toContain(`${PATH}: sealed artifact is missing`)
  })

  it('rejects replacing manifest seals alongside changed archive content', () => {
    const artifacts = fixture()
    const baseline: ArchiveManifest = { version: 2, files: extendArchiveManifest({ version: 2, files: {} }, artifacts).files }
    const changedArtifacts = new Map(artifacts)
    changedArtifacts.set(PATH, Buffer.from('changed'))
    const current: ArchiveManifest = { version: 2, files: extendArchiveManifest({ version: 2, files: {} }, changedArtifacts).files }

    expect(extendArchiveManifest(current, changedArtifacts).errors).toEqual([])
    expect(validateArchiveManifestExtension(baseline, current)).toEqual([`${PATH}: sealed manifest hash changed`])
    expect(validateArchiveManifestExtension(baseline, { version: 2, files: {} })).toEqual([`${PATH}: sealed manifest entry is missing`])
  })

  it('reseals once when a version 1 manifest becomes version 2, then keeps the seals', () => {
    const hash = (fill: string) => `sha256:${fill.repeat(64)}`
    const baseline: ArchiveManifest = {
      version: 1,
      files: { [PATH]: hash('a'), 'process/2026-07-26-example-companion.md': hash('b') },
    }
    expect(validateArchiveManifestExtension(baseline, { version: 2, files: { [PATH]: hash('d') } })).toEqual([])
    expect(validateArchiveManifestExtension(baseline, { version: 2, files: {} })).toEqual([])
    expect(validateArchiveManifestExtension({ version: 2, files: {} }, { version: 1, files: {} }))
      .toEqual(['archived/manifest.json: manifest version cannot decrease'])
  })

  it('round-trips the deterministic manifest schema', () => {
    const content = renderArchiveManifest({ 'process/z.md': `sha256:${'a'.repeat(64)}` })
    expect(parseArchiveManifest(content)).toEqual({
      version: 2,
      files: { 'process/z.md': `sha256:${'a'.repeat(64)}` },
    })
    expect(() => parseArchiveManifest('{"version":3,"files":{}}')).toThrow('unsupported manifest version')
  })
})
