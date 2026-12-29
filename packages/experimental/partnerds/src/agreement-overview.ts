/** Pure projections for the compact agreement overview. */
import type { AgreementExtraction } from './agreement-context.ts'
import type { CalendarDate } from './domain.ts'

type Fact = AgreementExtraction['items'][number]

/**
 * A cited agreement start or end date. `item` is the extracted item a fallback date came from, or null when the date came from the
 * extraction's own term.
 */
export interface TermFact { date: CalendarDate; page: number; quote: string; item: Fact | null }

/** Account-neutral agreement facts arranged for visual presentation. */
export interface AgreementOverview {
  value: string | null
  term: { start: CalendarDate | null; end: CalendarDate | null }
  milestones: (Fact & { due: string })[]
  relative: Fact[]
  ours: Fact[]
  partner: Fact[]
  shared: Fact[]
}

function normalized(value: string) { return value.toLocaleLowerCase('en').replace(/[^a-z0-9]+/g, ' ').trim() }

/** Name the party an extracted owner refers to.
 * @param owner - Owner text as extracted, or null when the agreement names none.
 * @param partnerName - Current partnership display name.
 * @returns `partner` when only the partner is named, `ours` when only our organization is named, otherwise `shared`.
 */
export function agreementParty(owner: string | null, partnerName: string): 'ours' | 'partner' | 'shared' {
  if (!owner) return 'shared'
  const candidate = normalized(owner)
  const partner = normalized(partnerName)
  const namesPartner = /\b(partner|sponsor|licensee)\b/.test(candidate) || (partner.length > 1 && candidate.includes(partner))
  const namesOurs = /\b(our team|our organization)\b/.test(candidate)
  if (/\b(both|joint|jointly|each party|parties)\b/.test(candidate) || (namesPartner && namesOurs)) return 'shared'
  if (namesPartner) return 'partner'
  if (namesOurs) return 'ours'
  return 'shared'
}

function legacyValue(extraction: AgreementExtraction) {
  for (const fact of extraction.items) {
    const match = fact.quote.match(
      /total\s+(?:(?:partnership|contract|agreement)\s+)?value\s+(?:of\s+|is\s+|:\s*)?((?:CA)?\$\s?\d[\d,]*(?:\.\d{2})?(?:\s?(CAD|USD))?)/i,
    )
    if (match?.[1]) return match[1].replace(/\s+/g, ' ')
  }
  return null
}

/** Whether an extracted item restates the agreement's own effective or end date rather than an obligation.
 * @param fact - Extracted item.
 * @returns True for titles such as `Agreement effective date` or `Contract expiry`.
 */
export function isTermItem(fact: Fact): boolean {
  return /\b(agreement|contract)\s+(effective|commencement|start|expir\w*|terminat\w*|end date)\b/i.test(fact.title)
}

/**
 * Agreement start and end with their citations, decided per side. A side uses the extraction's own term when it states that date;
 * otherwise it falls back to the earliest dated effective, commencement, or start item (start) or the latest dated expiry,
 * termination, or end-date item (end), which is how reports saved before term extraction are read. `item` is null for a side taken
 * from the extraction's own term.
 * @param extraction - Validated agreement extraction.
 * @returns Start and end facts, each null when neither the term nor a dated item states it.
 */
export function agreementTermFacts(extraction: AgreementExtraction): { start: TermFact | null; end: TermFact | null } {
  const { start, end } = extraction.term
  const dated = (extraction.review ? [] : extraction.items)
    .filter((fact): fact is Fact & { due: CalendarDate } => fact.due !== null)
    .sort((left, right) => left.due.localeCompare(right.due))
  const fact = (item: (Fact & { due: CalendarDate }) | undefined): TermFact | null =>
    item ? { date: item.due, page: item.page, quote: item.quote, item } : null
  return {
    start: start ? { ...start, item: null } : fact(dated.find(item => /\b(effective|commencement|start)\b/i.test(item.title))),
    end: end ? { ...end, item: null } : fact(dated.filter(item => /\b(expir\w*|terminat\w*|end date)\b/i.test(item.title)).at(-1)),
  }
}

/** Group one agreement without assuming a specific partner account.
 * @param partnerName - Current partnership display name.
 * @param extraction - Validated, source-backed agreement extraction.
 * @returns Dates, responsibilities, term, and total value for the overview.
 */
export function agreementOverview(partnerName: string, extraction: AgreementExtraction): AgreementOverview {
  const milestones = extraction.items
    .filter((fact): fact is Fact & { due: string } => fact.due !== null)
    .sort((left, right) => left.due.localeCompare(right.due))
  const relative = extraction.items.filter(fact => fact.due === null && fact.timing !== null)
  const facts = agreementTermFacts(extraction)
  const ours: Fact[] = []
  const partner: Fact[] = []
  const shared: Fact[] = []
  for (const fact of extraction.items.filter(fact => !isTermItem(fact))) {
    ({ ours, partner, shared }[agreementParty(fact.owner, partnerName)]).push(fact)
  }
  return {
    value: extraction.value?.display ?? legacyValue(extraction),
    term: { start: facts.start?.date ?? null, end: facts.end?.date ?? null },
    milestones, relative, ours, partner, shared,
  }
}
