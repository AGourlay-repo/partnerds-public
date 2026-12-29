/** Keyword index of agreement page text inside the rebuildable Partnerds SQLite index. */
import { createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'

/** Tables, full-text index, and triggers that keep the full-text index equal to `agreement_passages`. */
export const AGREEMENT_SEARCH_SCHEMA = `
CREATE TABLE IF NOT EXISTS agreement_text (partnership_id TEXT NOT NULL, document_id TEXT NOT NULL, document_name TEXT NOT NULL, original_digest TEXT, extractor_version TEXT, identity TEXT NOT NULL, passage_count INTEGER NOT NULL, PRIMARY KEY (partnership_id, document_id)) STRICT;
CREATE TABLE IF NOT EXISTS agreement_passages (id INTEGER PRIMARY KEY, partnership_id TEXT NOT NULL, document_id TEXT NOT NULL, first_page INTEGER NOT NULL, last_page INTEGER NOT NULL, text TEXT NOT NULL, UNIQUE (partnership_id, document_id, first_page, last_page)) STRICT;
CREATE VIRTUAL TABLE IF NOT EXISTS agreement_passages_fts USING fts5(text, content='agreement_passages', content_rowid='id', tokenize='porter unicode61 remove_diacritics 2');
CREATE TRIGGER IF NOT EXISTS agreement_passages_insert AFTER INSERT ON agreement_passages BEGIN INSERT INTO agreement_passages_fts (rowid, text) VALUES (new.id, new.text); END;
CREATE TRIGGER IF NOT EXISTS agreement_passages_delete AFTER DELETE ON agreement_passages BEGIN INSERT INTO agreement_passages_fts (agreement_passages_fts, rowid, text) VALUES ('delete', old.id, old.text); END;
`

/** Local page text of one canonical agreement record, in original page order. */
export interface AgreementTextSource {
  /** Owning partnership id. */
  partnerId: string
  /** Agreement id. */
  documentId: string
  /** User-visible agreement name. */
  documentName: string
  /** SHA-256 of the original PDF bytes, or null for a record whose text predates local-text retention. */
  originalDigest: string | null
  /** Local reader version that produced the text, or null for a record whose text predates local-text retention. */
  extractorVersion: string | null
  /** Page text; index `i` is original page `i + 1`. */
  pages: readonly string[]
}

/** One indexed passage: a single page, or the joined end and start of two consecutive pages. */
export interface AgreementPassageRow {
  /** First original page the passage covers. */
  firstPage: number
  /** Last original page the passage covers; one more than `firstPage` for a page-boundary passage. */
  lastPage: number
  /** Passage text. */
  text: string
}

function head(text: string, characters: number): string {
  if (text.length <= characters) return text
  const cut = text.slice(0, characters)
  const space = cut.search(/\s\S*$/)
  return space > 0 ? cut.slice(0, space) : cut
}

function tail(text: string, characters: number): string {
  if (text.length <= characters) return text
  const cut = text.slice(-characters)
  const space = cut.search(/\s/)
  return space >= 0 ? cut.slice(space + 1) : cut
}

/** Split page text into one passage per non-empty page plus one page-boundary passage per pair of consecutive non-empty pages.
 * A boundary passage joins at most `boundaryCharacters` from the end of one page and the start of the next, so a clause that
 * continues across a page break is still found by a multi-word search.
 * @param pages - Page text in original page order.
 * @param boundaryCharacters - Characters taken from each side of a page break.
 * @returns Passages in page order.
 */
export function agreementPassages(pages: readonly string[], boundaryCharacters: number): AgreementPassageRow[] {
  const trimmed = pages.map(page => page.trim())
  const passages: AgreementPassageRow[] = []
  trimmed.forEach((text, index) => { if (text) passages.push({ firstPage: index + 1, lastPage: index + 1, text }) })
  trimmed.slice(1).forEach((after, index) => {
    const before = trimmed[index] as string
    if (before && after) passages.push({ firstPage: index + 1, lastPage: index + 2, text: `${tail(before, boundaryCharacters)}\n${head(after, boundaryCharacters)}` })
  })
  return passages
}

/** Digest of everything that determines a record's indexed passages; a different value means its rows are outdated.
 * @param source - Canonical agreement text.
 * @param boundaryCharacters - Configured page-boundary width.
 * @returns Hex SHA-256.
 */
export function agreementTextIdentity(source: AgreementTextSource, boundaryCharacters: number): string {
  return createHash('sha256').update(JSON.stringify([source.documentName, source.originalDigest, source.extractorVersion, source.pages, boundaryCharacters])).digest('hex')
}

/** Make the agreement text rows equal to the canonical sources: rewrite records whose identity or passage count differs and delete
 * rows of records that are no longer canonical. The caller owns the surrounding transaction.
 * @param db - Open index handle.
 * @param sources - Every canonical agreement that has page text; ids must be unique per partnership.
 * @param boundaryCharacters - Configured page-boundary width.
 * @returns Number of records rewritten or removed.
 */
export function syncAgreementText(db: DatabaseSync, sources: readonly AgreementTextSource[], boundaryCharacters: number): number {
  const stored = new Map<string, { identity: string; expected: number; actual: number }>()
  for (const row of db.prepare(`SELECT t.partnership_id AS partner, t.document_id AS document, t.identity AS identity, t.passage_count AS expected,
    (SELECT count(*) FROM agreement_passages p WHERE p.partnership_id = t.partnership_id AND p.document_id = t.document_id) AS actual
    FROM agreement_text t`).all() as { partner: string; document: string; identity: string; expected: number; actual: number }[]) {
    stored.set(JSON.stringify([row.partner, row.document]), row)
  }
  const removePassages = db.prepare('DELETE FROM agreement_passages WHERE partnership_id = ? AND document_id = ?')
  const removeText = db.prepare('DELETE FROM agreement_text WHERE partnership_id = ? AND document_id = ?')
  const insertText = db.prepare('INSERT INTO agreement_text (partnership_id, document_id, document_name, original_digest, extractor_version, identity, passage_count) VALUES (?, ?, ?, ?, ?, ?, ?)')
  const insertPassage = db.prepare('INSERT INTO agreement_passages (partnership_id, document_id, first_page, last_page, text) VALUES (?, ?, ?, ?, ?)')
  let changed = 0
  const wanted = new Set<string>()
  for (const source of sources) {
    const key = JSON.stringify([source.partnerId, source.documentId])
    wanted.add(key)
    const identity = agreementTextIdentity(source, boundaryCharacters)
    const current = stored.get(key)
    if (current && current.identity === identity && current.expected === current.actual) continue
    const passages = agreementPassages(source.pages, boundaryCharacters)
    removePassages.run(source.partnerId, source.documentId); removeText.run(source.partnerId, source.documentId)
    insertText.run(
      source.partnerId, source.documentId, source.documentName, source.originalDigest, source.extractorVersion, identity, passages.length,
    )
    for (const passage of passages) {
      insertPassage.run(source.partnerId, source.documentId, passage.firstPage, passage.lastPage, passage.text)
    }
    changed++
  }
  const orphans = db.prepare('SELECT DISTINCT partnership_id AS partner, document_id AS document FROM agreement_passages UNION SELECT partnership_id, document_id FROM agreement_text').all() as { partner: string; document: string }[]
  for (const orphan of orphans) {
    if (wanted.has(JSON.stringify([orphan.partner, orphan.document]))) continue
    removePassages.run(orphan.partner, orphan.document); removeText.run(orphan.partner, orphan.document)
    changed++
  }
  return changed
}

/** Throw when the full-text index disagrees with `agreement_passages`.
 * @param db - Open index handle.
 */
export function verifyAgreementSearch(db: DatabaseSync): void {
  db.exec("INSERT INTO agreement_passages_fts (agreement_passages_fts, rank) VALUES ('integrity-check', 1)")
}

/** Text near a search passage on the page before or after it. */
export interface AgreementSearchContext {
  /** Original page number the text comes from. */
  page: number
  /** End of the previous page or start of the next page, cut at word boundaries. */
  text: string
}

/** One ranked passage from a partnership's agreements, cited by agreement and original page. */
export interface AgreementSearchHit {
  /** Agreement id. */
  documentId: string
  /** User-visible agreement name. */
  documentName: string
  /** First original page of the passage. */
  firstPage: number
  /** Last original page of the passage; differs from `firstPage` when the match continues across a page break. */
  lastPage: number
  /** Matching part of the passage, at most the 64 tokens FTS5 returns, with `…` where it is cut. */
  excerpt: string
  /** End of the page before `firstPage`, or null when there is none or it has no text. */
  before: AgreementSearchContext | null
  /** Start of the page after `lastPage`, or null when there is none or it has no text. */
  after: AgreementSearchContext | null
}

/** Limits applied to one agreement search. */
export interface AgreementSearchLimits {
  /** Most passages returned. */
  maxPassages: number
  /** Characters of neighbouring page text returned on each side of a passage. */
  contextCharacters: number
}

/** Ranked passages and whether every search word appears in each of them. */
export interface AgreementSearchResult {
  /** `all` when every passage holds every search word; `any` when no passage did and passages holding some of the words are returned. */
  match: 'all' | 'any'
  /** Passages in rank order, best first. */
  hits: AgreementSearchHit[]
}

/** Split untrusted search text into the letter and digit words FTS5 receives, each quoted so no query syntax reaches the index.
 * @param query - Search text as typed.
 * @param maxCharacters - Longest accepted search text.
 * @returns Distinct lowercase words in typed order; throws when the text is longer than `maxCharacters`.
 */
export function agreementSearchTerms(query: string, maxCharacters: number): string[] {
  if (query.length > maxCharacters) throw new Error(`Search text is longer than ${maxCharacters} characters.`)
  return [...new Set(query.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])]
}

interface HitRow { documentId: string; documentName: string; firstPage: number; lastPage: number; excerpt: string }

/** Rank one partnership's passages for the search words. A page-boundary passage is returned only when neither of its pages
 * matches by itself, so one clause is never cited twice. When no passage holds every word, passages holding any word are ranked.
 * @param db - Open index handle.
 * @param partnerId - Partnership whose agreements are searched; passages of other partnerships are never read.
 * @param terms - Words from `agreementSearchTerms`.
 * @param limits - Passage count and neighbouring-context size.
 * @returns Ranked passages with their citations and nearby page text.
 */
export function searchAgreementText(
  db: DatabaseSync, partnerId: string, terms: readonly string[], limits: AgreementSearchLimits,
): AgreementSearchResult {
  if (terms.length === 0) return { match: 'all', hits: [] }
  const select = db.prepare(`WITH matched AS (
      SELECT p.document_id AS documentId, t.document_name AS documentName, p.first_page AS firstPage, p.last_page AS lastPage,
        snippet(agreement_passages_fts, 0, '', '', '…', 64) AS excerpt, bm25(agreement_passages_fts) AS score
      FROM agreement_passages_fts
      JOIN agreement_passages p ON p.id = agreement_passages_fts.rowid
      JOIN agreement_text t ON t.partnership_id = p.partnership_id AND t.document_id = p.document_id
      WHERE agreement_passages_fts MATCH ? AND p.partnership_id = ?)
    SELECT documentId, documentName, firstPage, lastPage, excerpt FROM matched m
    WHERE m.firstPage = m.lastPage OR NOT EXISTS (SELECT 1 FROM matched s WHERE s.documentId = m.documentId
      AND s.firstPage = s.lastPage AND s.firstPage IN (m.firstPage, m.lastPage))
    ORDER BY score, documentName, documentId, firstPage, lastPage LIMIT ?`)
  const quoted = terms.map(term => `"${term}"`)
  let match: 'all' | 'any' = 'all'
  let rows = select.all(quoted.join(' AND '), partnerId, limits.maxPassages) as unknown as HitRow[]
  if (rows.length === 0 && terms.length > 1) {
    match = 'any'
    rows = select.all(quoted.join(' OR '), partnerId, limits.maxPassages) as unknown as HitRow[]
  }
  const page = db.prepare('SELECT text FROM agreement_passages WHERE partnership_id = ? AND document_id = ? AND first_page = ? AND last_page = ?')
  const neighbour = (documentId: string, number: number, side: 'before' | 'after'): AgreementSearchContext | null => {
    const row = page.get(partnerId, documentId, number, number) as { text: string } | undefined
    if (!row) return null
    return { page: number, text: side === 'before' ? tail(row.text, limits.contextCharacters) : head(row.text, limits.contextCharacters) }
  }
  return {
    match,
    hits: rows.map(row => ({
      documentId: row.documentId, documentName: row.documentName, firstPage: row.firstPage, lastPage: row.lastPage, excerpt: row.excerpt,
      before: neighbour(row.documentId, row.firstPage - 1, 'before'), after: neighbour(row.documentId, row.lastPage + 1, 'after'),
    })),
  }
}
