import { join } from 'node:path'
import { KsefnikError } from '@ksefnik/shared'
import type { Invoice, KsefnikConfig } from '@ksefnik/shared'
import type { FileAccess } from './files.js'
import { renderInvoicePdf } from './pdf.js'

export interface SavedDocuments {
  directory: string
  xmlWritten: number
  xmlAlreadyThere: number
  pdfWritten: number
  /** The XML is the invoice, so a failed picture of it does not stop the rest. */
  pdfErrors?: string[]
}

/** Writes documents named by their KSeF number. Files already there are kept. */
export async function saveDocuments(
  files: FileAccess,
  environment: KsefnikConfig['environment'],
  invoices: Invoice[],
  { dir, pdf }: { dir: string; pdf: boolean },
): Promise<SavedDocuments> {
  const result = { directory: dir, xmlWritten: 0, xmlAlreadyThere: 0, pdfWritten: 0 }
  const pdfErrors: string[] = []
  for (const invoice of invoices) {
    const { ksefReference, rawXml } = invoice
    if (!ksefReference || !rawXml) {
      throw new KsefnikError('XML_MISSING', `No XML for invoice ${invoice.invoiceNumber}`)
    }
    if (files.writeNew(join(dir, `${ksefReference}.xml`), rawXml)) result.xmlWritten++
    else result.xmlAlreadyThere++

    const pdfPath = join(dir, `${ksefReference}.pdf`)
    if (!pdf || files.exists(pdfPath)) continue
    try {
      files.writeNew(
        pdfPath,
        await renderInvoicePdf({ ...invoice, ksefReference, rawXml }, environment),
      )
      result.pdfWritten++
    } catch (error) {
      pdfErrors.push(`${ksefReference}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  return pdfErrors.length > 0 ? { ...result, pdfErrors } : result
}
