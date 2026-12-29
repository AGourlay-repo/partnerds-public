/** Modal for local CSV and Markdown partner import (no AI required). */
import { useEffect, useId, useRef, useState } from 'react'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import { Button, Modal } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { CalendarDate, Partnership, PartnershipId } from '../domain.ts'
import {
  SAMPLE_CSV_TEMPLATE,
  SAMPLE_MARKDOWN_TEMPLATE,
  buildImportedPartnership,
  parsePartnerImport,
} from '../partner-import.ts'
import type { ImportWarningCode, ParsedPartnerImport, PartnerImportResult } from '../partner-import.ts'
import { formatCurrency } from './format.ts'
import type { PartnerdsKey } from './locales.ts'
import styles from './ImportPartnersDialog.module.css'

/** Maximum accepted import file size in bytes (2 MB). */
const MAX_IMPORT_BYTES = 2 * 1024 * 1024

/** Props of {@link ImportPartnersDialog}. */
export interface ImportPartnersDialogProps extends PropsLocale<'partnerds'> {
  open: boolean
  examples: boolean
  today: CalendarDate
  busy: boolean
  existingNames: readonly string[]
  onImport: (records: Partnership[]) => Promise<boolean>
  onClose: () => void
}

function warningKey(code: ImportWarningCode): PartnerdsKey {
  switch (code) {
    case 'invalid-website': return 'importWarnWebsite'
    case 'invalid-annual-value': return 'importWarnAnnualValue'
    case 'invalid-stage': return 'importWarnStage'
    case 'invalid-contact-email': return 'importWarnContactEmail'
    case 'name-truncated': return 'importWarnNameTruncated'
    case 'group-truncated': return 'importWarnGroupTruncated'
    case 'duplicate-in-file': return 'importWarnDuplicateFile'
    case 'duplicate-in-portfolio': return 'importWarnDuplicatePortfolio'
  }
}

function downloadTemplate(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => { URL.revokeObjectURL(url) }, 1000)
}

/** Render the local CSV and Markdown partner importer with preview and downloadable templates.
 * @param props - Open state, target portfolio context, existing partner names, and save handler.
 * @returns Import modal when open, or null when closed.
 */
export function ImportPartnersDialog({
  open, examples, today, busy, existingNames, onImport, onClose, t,
}: ImportPartnersDialogProps) {
  const fileInputRef = useRef<HTMLInputElement>(null)
  const inputId = useId()
  const [fileName, setFileName] = useState('')
  const [result, setResult] = useState<PartnerImportResult | null>(null)
  const [selected, setSelected] = useState<Set<number>>(new Set())
  const [error, setError] = useState('')
  const [dragging, setDragging] = useState(false)
  const [copiedKind, setCopiedKind] = useState<'csv' | 'markdown' | null>(null)

  useEffect(() => {
    if (!open) {
      setFileName('')
      setResult(null)
      setSelected(new Set())
      setError('')
      setDragging(false)
      setCopiedKind(null)
    }
  }, [open])

  if (!open) return null

  const loadText = (name: string, text: string): void => {
    const parsed = parsePartnerImport(text, { fileName: name, existingNames })
    setFileName(name)
    setResult(parsed)
    if (parsed.partners.length === 0) {
      setSelected(new Set())
      setError(t('importNoPartnersFound'))
      return
    }
    setError('')
    const defaults = new Set<number>()
    parsed.partners.forEach((item, index) => {
      const isDuplicate = item.warnings.includes('duplicate-in-portfolio') || item.warnings.includes('duplicate-in-file')
      if (!isDuplicate) defaults.add(index)
    })
    // If every row is a duplicate, still keep them unchecked so the user opts in explicitly.
    setSelected(defaults)
  }

  const handleFile = async (file: File | undefined): Promise<void> => {
    if (!file) return
    if (file.size > MAX_IMPORT_BYTES) {
      setError(t('importFileTooLarge'))
      return
    }
    try {
      const text = await file.text()
      loadText(file.name, text)
    } catch {
      setError(t('fileReadError'))
    }
  }

  const copyTemplate = (kind: 'csv' | 'markdown'): void => {
    const text = kind === 'csv' ? SAMPLE_CSV_TEMPLATE : SAMPLE_MARKDOWN_TEMPLATE
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(text).then(() => {
        setCopiedKind(kind)
        setTimeout(() => { setCopiedKind(current => current === kind ? null : current) }, 2000)
      }).catch(() => undefined)
    }
  }

  const toggleIndex = (index: number): void => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(index)) next.delete(index)
      else next.add(index)
      return next
    })
  }

  const toggleAll = (): void => {
    if (!result) return
    if (selected.size === result.partners.length) {
      setSelected(new Set())
    } else {
      setSelected(new Set(result.partners.map((_, i) => i)))
    }
  }

  const confirmImport = async (): Promise<void> => {
    if (!result || selected.size === 0 || busy) return
    const prefix = examples ? 'example:' : 'partner:'
    const chosen: ParsedPartnerImport[] = result.partners.filter((_, i) => selected.has(i))
    const records = chosen.map(item => buildImportedPartnership(
      item,
      `${prefix}${randomUUID()}` as PartnershipId,
      today,
      { example: examples, contactId: randomUUID() },
    ))
    const saved = await onImport(records)
    if (saved) onClose()
  }

  const selectedCount = selected.size

  return (
    <Modal open title={t('importTitle')} closeLabel={t('close')} onClose={onClose} {...styles.dialog === undefined ? {} : { className: styles.dialog }}>
      <div className={styles.body}>
        <p className={styles.lead}>{t('importSubtitle')}</p>

        {result === null || result.partners.length === 0 ? (
          <>
            <div
              className={styles.dropzone}
              data-dragging={dragging}
              onDragOver={(event) => { event.preventDefault(); setDragging(true) }}
              onDragLeave={() => { setDragging(false) }}
              onDrop={(event) => {
                event.preventDefault()
                setDragging(false)
                void handleFile(event.dataTransfer.files[0])
              }}
            >
              <input
                ref={fileInputRef}
                id={inputId}
                className={styles.fileInput}
                type="file"
                accept=".csv,.md,.markdown,text/csv,text/markdown"
                onChange={(event) => {
                  const file = event.target.files?.[0]
                  void handleFile(file)
                  event.target.value = ''
                }}
              />
              <p className={styles.dropTitle}>{t('importDropTitle')}</p>
              <p className={styles.dropHelp}>{t('importDropHelp')}</p>
              <Button variant="primary" onClick={() => { fileInputRef.current?.click() }}>
                {t('importChooseFile')}
              </Button>
            </div>

            {error && <p role="alert" className={styles.error}>{error}</p>}

            <section className={styles.templates} aria-label={t('importTemplatesHeading')}>
              <div className={styles.templateHead}>
                <h3>{t('importTemplatesHeading')}</h3>
                <p>{t('importTemplatesHelp')}</p>
              </div>
              <div className={styles.templateActions}>
                <Button onClick={() => { downloadTemplate('partnerds-import-template.csv', SAMPLE_CSV_TEMPLATE, 'text/csv;charset=utf-8') }}>
                  {t('importDownloadCsv')}
                </Button>
                <Button onClick={() => { downloadTemplate('partnerds-import-template.md', SAMPLE_MARKDOWN_TEMPLATE, 'text/markdown;charset=utf-8') }}>
                  {t('importDownloadMd')}
                </Button>
                <Button onClick={() => { copyTemplate('csv') }}>
                  {copiedKind === 'csv' ? t('copied') : t('importCopyCsv')}
                </Button>
                <Button onClick={() => { copyTemplate('markdown') }}>
                  {copiedKind === 'markdown' ? t('copied') : t('importCopyMd')}
                </Button>
              </div>
            </section>

            <div className={styles.footer}>
              <Button onClick={onClose}>{t('cancel')}</Button>
            </div>
          </>
        ) : (
          <>
            <div className={styles.previewBar}>
              <div>
                <strong>{t('importFoundCount', { count: result.partners.length, file: fileName })}</strong>
                {result.skippedRows > 0 && (
                  <span className={styles.skipped}>{t('importSkippedRows', { count: result.skippedRows })}</span>
                )}
              </div>
              <button type="button" className={styles.toggleAll} onClick={toggleAll}>
                {selectedCount === result.partners.length ? t('importDeselectAll') : t('importSelectAll')}
              </button>
            </div>

            {error && <p role="alert" className={styles.error}>{error}</p>}

            <ul className={styles.previewList}>
              {result.partners.map((item, index) => (
                <li key={`${item.sourceLine}-${item.name}`} className={styles.previewRow} data-selected={selected.has(index)}>
                  <label className={styles.rowCheck}>
                    <input
                      type="checkbox"
                      checked={selected.has(index)}
                      onChange={() => { toggleIndex(index) }}
                    />
                    <span className={styles.rowMain}>
                      <span className={styles.rowTop}>
                        <strong>{item.name}</strong>
                        <span className={styles.pill}>{t(item.stage)}</span>
                        {item.group && <span className={styles.pillMuted}>{item.group}</span>}
                        {item.annualValue !== null && (
                          <span className={styles.value}>{t('annualValuePerYear', { amount: formatCurrency(item.annualValue) })}</span>
                        )}
                      </span>
                      <span className={styles.rowMeta}>
                        {item.website && <span>{item.website.replace(/^https:\/\//, '').replace(/\/$/, '')}</span>}
                        {item.contact && (
                          <span>
                            {item.contact.name}
                            {item.contact.role ? ` (${item.contact.role})` : ''}
                            {item.contact.email ? ` · ${item.contact.email}` : ''}
                          </span>
                        )}
                      </span>
                      {item.notes && <span className={styles.rowNotes}>{item.notes}</span>}
                      {item.warnings.length > 0 && (
                        <span className={styles.warnings}>
                          {item.warnings.map(code => (
                            <span key={code} className={styles.warningTag}>{t(warningKey(code))}</span>
                          ))}
                        </span>
                      )}
                    </span>
                  </label>
                </li>
              ))}
            </ul>

            <div className={styles.footer}>
              <Button onClick={() => { setResult(null); setFileName(''); setSelected(new Set()); setError('') }}>
                {t('importChooseAnother')}
              </Button>
              <div className={styles.footerRight}>
                <Button onClick={onClose}>{t('cancel')}</Button>
                <Button variant="primary" disabled={busy || selectedCount === 0} onClick={() => { void confirmImport() }}>
                  {busy ? t('saving') : t('importConfirm', { count: selectedCount })}
                </Button>
              </div>
            </div>
          </>
        )}
      </div>
    </Modal>
  )
}
