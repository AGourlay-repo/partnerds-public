/** Durable local PDF text, independent of model-produced agreement facts. */
import { z } from 'zod'

/** Reading confidence for one original page; sparse text alone is not a failure. */
export const pdfPageStateSchema = z.object({
  page: z.number().int().positive(),
  status: z.enum(['readable', 'sparse', 'suspected-scanned', 'failed']),
  error: z.string().nullable(),
}).strict()

/** Original page number and local-reading outcome. */
export type PdfPageState = z.infer<typeof pdfPageStateSchema>

/** Retained text and reading outcomes use the original page order. */
export interface PdfPageText {
  pages: string[]
  pageStates: PdfPageState[]
}

/** Local text belongs to its enclosing agreement id and original-byte digest. */
export const localPdfTextSchema = z.object({
  originalDigest: z.string().regex(/^[a-f0-9]{64}$/),
  extractorVersion: z.string().min(1),
  pages: z.array(z.string()).min(1),
  pageStates: z.array(pdfPageStateSchema).optional(),
  sparseCharacters: z.number().int().positive().optional(),
  extractedAt: z.iso.datetime(),
}).strict().superRefine((text, ctx) => {
  if (text.pageStates !== undefined && (text.pageStates.length !== text.pages.length
    || text.pageStates.some((state, index) => state.page !== index + 1))) {
    ctx.addIssue({ code: 'custom', message: 'PDF reading outcomes must match the original page order.' })
  }
})

/** Page-number-ordered local text retained across failed model attempts. */
export type LocalPdfText = z.infer<typeof localPdfTextSchema>
