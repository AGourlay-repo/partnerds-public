/** Synthetic PDF originals with explicit text streams and byte offsets. */

interface PdfFixtureOptions {
  imagePages?: number[]
  rotatedPages?: number[]
  brokenPages?: number[]
}

/** Create a searchable PDF without customer data or an external document service.
 * @param pages - ASCII page text; empty strings create blank pages.
 * @param options - Original page numbers with images, rotation, or invalid page objects.
 * @returns Original PDF bytes.
 */
export function searchablePdf(pages: string[], options: PdfFixtureOptions = {}): Buffer {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${4 + i * 2} 0 R`).join(' ')}] >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ]
  for (const [index, text] of pages.entries()) {
    const image = options.imagePages?.includes(index + 1) === true
    const imageResource = image ? ` /XObject << /Im1 ${4 + pages.length * 2} 0 R >>` : ''
    const rotate = options.rotatedPages?.includes(index + 1) ? ' /Rotate 90' : ''
    objects.push(options.brokenPages?.includes(index + 1)
      ? '<< /Type /Pages /Parent 2 0 R /Count 1 /Kids [null] >>'
      : `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >>${imageResource} >> /Contents ${5 + index * 2} 0 R${rotate} >>`)
    const escaped = text.replace(/[\\()]/g, '\\$&')
    const stream = `BT /F1 12 Tf 40 740 Td (${escaped}) Tj ET${image ? ' q 200 0 0 200 40 400 cm /Im1 Do Q' : ''}`
    objects.push(`<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`)
  }
  if (options.imagePages?.length) {
    objects.push('<< /Type /XObject /Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceGray /BitsPerComponent 8 /Length 1 >>\nstream\nx\nendstream')
  }
  let pdf = '%PDF-1.7\n'
  const offsets = [0]
  for (const [index, object] of objects.entries()) {
    offsets.push(Buffer.byteLength(pdf))
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`
  }
  const xref = Buffer.byteLength(pdf)
  pdf += `xref\n0 ${offsets.length}\n0000000000 65535 f \n`
  pdf += offsets.slice(1).map(offset => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')
  pdf += `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(pdf)
}
