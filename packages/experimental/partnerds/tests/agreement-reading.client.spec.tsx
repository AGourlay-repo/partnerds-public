// @vitest-environment jsdom
/** Partial local reading is visible beside a retained original. */
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, test } from 'vitest'
import { AgreementFiles } from '../src/client/AgreementFiles.tsx'
import { en } from '../src/client/locales.ts'
import type { AgreementReport } from '../src/agreement-context.ts'
import { calendarDate, createPartnership } from '../src/domain.ts'
import type { PartnershipId } from '../src/domain.ts'

afterEach(cleanup)

const dictionary: Readonly<Record<string, string>> = en

function translate(key: string, params?: Record<string, unknown>): string {
  return (dictionary[key] ?? key).replace(/\{(\w+)\}/g, (match, name: string) => params && name in params ? String(params[name]) : match)
}

test.each(['error', 'ready'] as const)('%s reports show blank, image-only, and failed page results', async (status) => {
  const report: AgreementReport = {
    status, reviewed: false, error: status === 'error' ? 'Model unavailable' : null, pages: ['', 'Readable', '', ''],
    pageStates: [
      { page: 1, status: 'sparse', error: null }, { page: 2, status: 'readable', error: null },
      { page: 3, status: 'suspected-scanned', error: null }, { page: 4, status: 'failed', error: 'Invalid page' },
    ],
    extraction: status === 'ready' ? { summary: 'Partial source text', value: null, term: { start: null, end: null }, deliverables: [], items: [] } : null,
    processedAt: '2026-10-02T00:00:00.000Z', sessionId: null,
  }
  render(<AgreementFiles partner={createPartnership('fixture' as PartnershipId, 'Fixture', calendarDate('2026-10-02'))} busy={false} update={async () => true} onReview={() => {}} compact={false} t={translate}
    files={async () => JSON.stringify([{ id: 'fixture-pdf', name: 'fixture.pdf', bytes: 100, createdAt: '2026-10-02', report }])}
    attach={async () => ''} processAgreement={async () => ''} />)
  expect(await screen.findByText(en.readingCoverage)).toBeTruthy()
  expect(screen.getByText(en.readingIncomplete)).toBeTruthy()
  expect(screen.getByText('Page 1: Sparse or blank')).toBeTruthy()
  expect(screen.getByText('Page 2: Readable text')).toBeTruthy()
  expect(screen.getByText('Page 3: Image-only, may need text recognition')).toBeTruthy()
  expect(screen.getByText('Page 4: Reading failed')).toBeTruthy()
  expect(screen.getByRole('button', { name: en.downloadOriginal })).toBeTruthy()
})
