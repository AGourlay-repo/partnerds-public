/** Local PDF text extraction; scanned pages require OCR before ingestion. */
import { createHash } from 'node:crypto'
import { getDocument, InvalidPDFException, OPS, PasswordException, version } from 'pdfjs-dist/legacy/build/pdf.mjs'
import type { LocalPdfText, PdfPageText } from './pdf-text-record.ts'

/** PDF.js release and Partnerds page-text algorithm revision used for cache reuse. */
export const PDF_TEXT_VERSION = `pdfjs/${version};partnerds/2`

/** Local reading limits do not depend on a model's input budget. */
export interface PdfReadingLimits {
  /** Maximum original page count admitted before reading. */
  maxPages: number
  /** Maximum retained page-text characters; exceeding it rejects the whole reading. */
  maxCharacters: number
  /** Deadline for asynchronous reading; does not preempt synchronous PDF.js computation. */
  timeoutMs: number
  /** Minimum characters for a readable page label. */
  sparseCharacters: number
}

/** Identify the original bytes rather than its display name or model result.
 * @param base64 - Original PDF bytes transported as base64.
 * @returns SHA-256 digest of the decoded original.
 */
export function pdfDigest(base64: string): string {
  return createHash('sha256').update(Buffer.from(base64, 'base64')).digest('hex')
}

/** Reuse text only for the same original and local extraction implementation.
 * @param text - Previously persisted local text, if available.
 * @param base64 - Current original PDF bytes.
 * @param sparseCharacters - Current page-classification threshold.
 * @returns Whether the saved text is current.
 */
export function currentPdfText(text: LocalPdfText | null, base64: string, sparseCharacters: number): text is LocalPdfText {
  return text !== null && text.originalDigest === pdfDigest(base64)
    && text.extractorVersion === PDF_TEXT_VERSION && text.pageStates !== undefined
    && text.sparseCharacters === sparseCharacters
}

/** Extract page-labelled text without executing PDF scripts.
 * @param base64 - Original PDF bytes.
 * @param limits - Validated local page, text, time, and confidence limits.
 * @param signal - Caller cancellation; PDF.js cleanup completes before return.
 * @returns One text entry and outcome per original page; page failures retain other pages.
 */
export async function pdfPages(base64: string, limits: PdfReadingLimits, signal: AbortSignal): Promise<PdfPageText> {
  signal.throwIfAborted()
  const task = getDocument({ data: new Uint8Array(Buffer.from(base64, 'base64')), useSystemFonts: false, stopAtErrors: true })
  const deadline = new AbortController()
  const readingSignal = AbortSignal.any([signal, deadline.signal])
  const cancellation = Promise.withResolvers<never>()
  const abort = () => { cancellation.reject(readingSignal.reason) }
  readingSignal.addEventListener('abort', abort, { once: true })
  const timer = setTimeout(() => { deadline.abort(new Error('Local PDF reading exceeded the configured processing time limit. No partial reading was saved.')) }, limits.timeoutMs)
  const withinDeadline = <T>(operation: Promise<T>): Promise<T> => Promise.race([operation, cancellation.promise])
  try {
    const pdf = await withinDeadline(task.promise)
    if (pdf.numPages > limits.maxPages) throw new Error(`PDF has ${pdf.numPages} pages; the local reading limit is ${limits.maxPages}. No partial reading was saved.`)
    const result: PdfPageText = { pages: [], pageStates: [] }
    let length = 0
    for (let number = 1; number <= pdf.numPages; number++) {
      readingSignal.throwIfAborted()
      let text = ''
      let status: PdfPageText['pageStates'][number]['status'] = 'failed'
      let error: string | null = null
      try {
        const page = await withinDeadline(pdf.getPage(number))
        try {
          const content = await withinDeadline(page.getTextContent())
          text = content.items.map(item => 'str' in item ? item.str + (item.hasEOL ? '\n' : ' ') : '').join('').trim()
          status = text.length < limits.sparseCharacters ? 'sparse' : 'readable'
          if (!text) {
            const operators = await withinDeadline(page.getOperatorList())
            if (operators.fnArray.some(op => op === OPS.paintImageXObject
              || op === OPS.paintInlineImageXObject || op === OPS.paintImageMaskXObject)) {
              status = 'suspected-scanned'
            }
          }
        } finally { page.cleanup() }
      } catch (failure) {
        readingSignal.throwIfAborted()
        text = ''
        status = 'failed'
        error = failure instanceof Error ? failure.message : String(failure)
      }
      length += text.length
      if (length > limits.maxCharacters) throw new Error(`PDF text exceeds the local reading limit of ${limits.maxCharacters} characters. No partial reading was saved.`)
      result.pages.push(text)
      result.pageStates.push({ page: number, status, error })
    }
    readingSignal.throwIfAborted()
    return result
  } catch (error) {
    if (error instanceof PasswordException) throw new Error('Password-protected PDFs are not supported for local reading. Upload an unlocked copy as a separate original.')
    if (error instanceof InvalidPDFException) throw new Error('This PDF could not be opened locally. The original is unchanged; try a readable PDF copy.')
    throw error
  } finally {
    clearTimeout(timer)
    readingSignal.removeEventListener('abort', abort)
    await task.destroy()
  }
}
