/** Local CSV and Markdown partner import parser and template validation. */
import { expect, test } from 'vitest'
import { calendarDate } from '../src/domain.ts'
import type { PartnershipId } from '../src/domain.ts'
import {
  SAMPLE_CSV_TEMPLATE,
  SAMPLE_MARKDOWN_TEMPLATE,
  buildImportedPartnership,
  detectImportFormat,
  parsePartnerImport,
} from '../src/partner-import.ts'
import { emptyPortfolio, parsePortfolio } from '../src/schema.ts'

const TODAY = calendarDate('2026-12-24')

test('sample CSV template parses cleanly and builds schema-valid partnerships', () => {
  const result = parsePartnerImport(SAMPLE_CSV_TEMPLATE, { fileName: 'partnerds-import-template.csv' })
  expect(result.format).toBe('csv')
  expect(result.skippedRows).toBe(0)
  expect(result.partners).toHaveLength(3)

  expect(result.partners[0]).toMatchObject({
    name: 'Pinecone Outdoor Gear',
    website: 'https://pinecone.example/',
    annualValue: 45000,
    stage: 'active',
    group: 'Strategic',
    contact: { name: 'Maya Chen', role: 'VP Partnerships', email: 'maya@pinecone.example' },
    warnings: [],
  })
  expect(result.partners[1]).toMatchObject({
    name: 'Brightside Roasters',
    website: 'https://brightside.example/',
    annualValue: 18500,
    stage: 'renewal',
    group: 'Hospitality',
    warnings: [],
  })

  const records = result.partners.map((item, i) =>
    buildImportedPartnership(item, `partner:csv-${i}` as PartnershipId, TODAY),
  )
  const doc = parsePortfolio(JSON.stringify({ ...emptyPortfolio(), partners: records }))
  expect(doc.partners).toHaveLength(3)
  expect(doc.partners[0]!.annualValue).toBe(45000)
})

test('sample Markdown template parses headings, bullets, inline contacts, and builds schema-valid partnerships', () => {
  const result = parsePartnerImport(SAMPLE_MARKDOWN_TEMPLATE, { fileName: 'partnerds-import-template.md' })
  expect(result.format).toBe('markdown')
  expect(result.skippedRows).toBe(0)
  expect(result.partners).toHaveLength(3)

  expect(result.partners[0]).toMatchObject({
    name: 'Pinecone Outdoor Gear',
    website: 'https://pinecone.example/',
    annualValue: 45000,
    stage: 'active',
    group: 'Strategic',
    contact: { name: 'Maya Chen', role: 'VP Partnerships', email: 'maya@pinecone.example' },
    notes: 'Co-branded spring campaign and quarterly retail drops.',
    warnings: [],
  })

  const records = result.partners.map((item, i) =>
    buildImportedPartnership(item, `partner:md-${i}` as PartnershipId, TODAY),
  )
  const doc = parsePortfolio(JSON.stringify({ ...emptyPortfolio(), partners: records }))
  expect(doc.partners).toHaveLength(3)
})

test('Markdown pipe tables parse with the same flexible columns as CSV', () => {
  const markdownTable = [
    '# Partner Roster',
    '',
    '| Organization | URL | ARR | Status | Tier | Primary Contact | Notes |',
    '| --- | --- | --- | --- | --- | --- | --- |',
    '| Summit Bikes | http://summitbikes.example | $25k | Active | Gold | Alex Rivera - alex@summitbikes.example | Trail demo days |',
    '| Harbor Press | harborpress.example | CA$1.2M | Closed | Media | Sam Lee (Editor) | Past sponsorship |',
  ].join('\n')

  const result = parsePartnerImport(markdownTable, { fileName: 'roster.md' })
  expect(result.format).toBe('markdown')
  expect(result.partners).toHaveLength(2)
  expect(result.partners[0]).toMatchObject({
    name: 'Summit Bikes',
    website: 'https://summitbikes.example/',
    annualValue: 25000,
    stage: 'active',
    group: 'Gold',
    contact: { name: 'Alex Rivera', role: null, email: 'alex@summitbikes.example' },
    notes: 'Trail demo days',
  })
  expect(result.partners[1]).toMatchObject({
    name: 'Harbor Press',
    website: 'https://harborpress.example/',
    annualValue: 1_200_000,
    stage: 'closed',
    group: 'Media',
    contact: { name: 'Sam Lee', role: 'Editor', email: null },
  })
})

test('CSV parser handles BOM, quoted commas, escaped quotes, multiline notes, and per-row warnings', () => {
  const csv = '\uFEFF' + [
    'Partner Name,Website,Annual Value,Status,Tier,Primary Contact,Contact Email,Notes',
    '"Cedar, ""Oak"" & Co.",not-a-url,bogus,Mystery,Premier,Jordan Ellis,bad-email,"Line one\nLine two"',
    '"Cedar, ""Oak"" & Co.",https://cedar.example,$10000/yr,Active,Premier,Jordan Ellis,jordan@cedar.example,Duplicate row',
    ',https://missing-name.example,$5000,Prospect,Test,Nobody,,Skipped row',
  ].join('\r\n')

  const result = parsePartnerImport(csv, { existingNames: ['cedar, "oak" & co.'] })
  expect(result.format).toBe('csv')
  expect(result.skippedRows).toBe(1)
  expect(result.partners).toHaveLength(2)

  expect(result.partners[0]).toMatchObject({
    name: 'Cedar, "Oak" & Co.',
    website: null,
    annualValue: null,
    stage: 'prospect',
    contact: { name: 'Jordan Ellis', role: null, email: null },
    notes: 'Line one\nLine two',
  })
  expect(result.partners[0]!.warnings).toEqual(expect.arrayContaining([
    'duplicate-in-portfolio',
    'invalid-website',
    'invalid-annual-value',
    'invalid-stage',
    'invalid-contact-email',
  ]))
  expect(result.partners[1]!.warnings).toEqual(expect.arrayContaining([
    'duplicate-in-file',
    'duplicate-in-portfolio',
  ]))
})

test('detectImportFormat infers format from file extension or content', () => {
  expect(detectImportFormat('partners.csv', '# Heading')).toBe('csv')
  expect(detectImportFormat('partners.md', 'Name,Website')).toBe('markdown')
  expect(detectImportFormat('partners.txt', '## Alpha Co\n- Website: alpha.example')).toBe('markdown')
  expect(detectImportFormat('partners.txt', 'Name,Website\nAlpha,alpha.example')).toBe('csv')
})
