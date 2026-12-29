/** Local PDF reading preserves original page numbers and independent page outcomes. */
import { expect, test, vi } from 'vitest'
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs'
import { pdfPages } from '../src/pdf-text.ts'
import { localPdfTextSchema } from '../src/pdf-text-record.ts'
import { reportSchema } from '../src/agreement-context.ts'
import { searchablePdf } from './pdf-fixture.ts'

const limits = { maxPages: 200, maxCharacters: 1000000, timeoutMs: 30000, sparseCharacters: 40 }

vi.mock('pdfjs-dist/legacy/build/pdf.mjs', { spy: true })

test('blank covers, short signatures, and scanned pages do not discard searchable pages', async () => {
  const text = 'The partner must provide a complete report by December 1, 2026.'
  const result = await pdfPages(searchablePdf(['', text, 'Signed', ''], { imagePages: [4], rotatedPages: [2] }).toString('base64'), limits, new AbortController().signal)
  expect(result.pages).toEqual(['', text, 'Signed', ''])
  expect(result.pageStates).toEqual([
    { page: 1, status: 'sparse', error: null },
    { page: 2, status: 'readable', error: null },
    { page: 3, status: 'sparse', error: null },
    { page: 4, status: 'suspected-scanned', error: null },
  ])
})

test('a failed page retains the other pages and its original position', async () => {
  const result = await pdfPages(searchablePdf(['First page', '', 'Third page'], { brokenPages: [2] }).toString('base64'), limits, new AbortController().signal)
  expect(result.pages).toEqual(['First page', '', 'Third page'])
  expect(result.pageStates.map(state => ({ page: state.page, status: state.status }))).toEqual([
    { page: 1, status: 'sparse' }, { page: 2, status: 'failed' }, { page: 3, status: 'sparse' },
  ])
  expect(result.pageStates[1]?.error).toBeTruthy()
})

test('durable local text rejects mismatched page outcomes and accepts older text records', () => {
  const record = { originalDigest: 'a'.repeat(64), extractorVersion: 'fixture/1', pages: ['Source'], extractedAt: '2026-10-02T00:00:00.000Z' }
  expect(localPdfTextSchema.parse(record)).toEqual(record)
  expect(() => localPdfTextSchema.parse({ ...record, pageStates: [] })).toThrow()
  expect(() => localPdfTextSchema.parse({ ...record, pageStates: [{ page: 2, status: 'sparse', error: null }] })).toThrow()
  const report = { status: 'error', reviewed: false, error: 'Model unavailable', pages: record.pages, extraction: null, processedAt: record.extractedAt, sessionId: null }
  expect(() => reportSchema.parse({ ...report, pageStates: [] })).toThrow()
})

test('page and local text limits reject whole reading rather than silently truncate pages', async () => {
  const base64 = searchablePdf(['First', 'Second']).toString('base64')
  const signal = new AbortController().signal
  await expect(pdfPages(base64, { ...limits, maxPages: 1 }, signal)).rejects.toThrow('2 pages')
  await expect(pdfPages(base64, { ...limits, maxCharacters: 5 }, signal)).rejects.toThrow('local reading limit of 5')
  await expect(pdfPages(Buffer.from('%PDF-not-readable').toString('base64'), limits, signal)).rejects.toThrow('could not be opened locally')
  const canceled = new AbortController()
  canceled.abort()
  await expect(pdfPages(base64, limits, canceled.signal)).rejects.toThrow()
})

test('a password-required PDF.js result explains the unsupported local reading', async () => {
  // PDF.js declares its Error base as any; this fixture keeps the concrete error type.
  const failure = new pdfjs.PasswordException('No password given', pdfjs.PasswordResponses.NEED_PASSWORD) as unknown as Error
  const task = { promise: Promise.reject(failure), destroy: vi.fn(async () => {}) }
  // PDF.js keeps private task fields; the fixture implements only its consumed public operations.
  const create = vi.spyOn(pdfjs, 'getDocument').mockReturnValue(task as unknown as ReturnType<typeof pdfjs.getDocument>)
  try {
    await expect(pdfPages(searchablePdf(['Source']).toString('base64'), limits, new AbortController().signal)).rejects.toThrow('Password-protected PDFs are not supported')
    expect(task.destroy).toHaveBeenCalledTimes(1)
  } finally { create.mockRestore() }
})

test.each(['deadline', 'caller'] as const)('local reading %s waits for PDF.js destruction before returning', async (mode) => {
  vi.useFakeTimers()
  const load = Promise.withResolvers<Awaited<ReturnType<typeof pdfjs.getDocument>['promise']>>()
  const destroyStarted = Promise.withResolvers<undefined>()
  const finishDestroy = Promise.withResolvers<undefined>()
  const caller = new AbortController()
  const task = { promise: load.promise, destroy: vi.fn(async () => {
    destroyStarted.resolve(undefined)
    await finishDestroy.promise
    load.reject(new Error('Destroyed fixture'))
  }) }
  // PDF.js keeps private task fields; the fixture implements only its consumed public operations.
  const create = vi.spyOn(pdfjs, 'getDocument').mockReturnValue(task as unknown as ReturnType<typeof pdfjs.getDocument>)
  let settled = false
  let result: Promise<unknown> | undefined
  try {
    result = pdfPages(searchablePdf(['Source']).toString('base64'), { ...limits, timeoutMs: 20 }, caller.signal)
      .then(() => { settled = true }, (error: unknown) => { settled = true; return error })
    if (mode === 'deadline') await vi.advanceTimersByTimeAsync(20)
    else caller.abort(new Error('Caller canceled local reading'))
    await destroyStarted.promise
    expect(settled).toBe(false)
    expect(task.destroy).toHaveBeenCalledTimes(1)
    finishDestroy.resolve(undefined)
    expect(await result).toBeInstanceOf(Error)
    expect(String(await result)).toContain(mode === 'deadline' ? 'processing time limit' : 'Caller canceled local reading')
  } finally {
    caller.abort()
    finishDestroy.resolve(undefined)
    await result
    create.mockRestore()
    vi.useRealTimers()
  }
})
