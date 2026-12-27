import type { KsefRawInvoice } from '@ksefnik/core'
import type { InvoiceDateType, InvoiceSubjectType } from '@ksefnik/shared'
import { splitRange, startOfDay, toDateRange, type DateRange } from './date-range.js'
import { PATHS } from './endpoints.js'
import { KsefApiError } from './errors.js'
import type {
  KsefInvoiceMetadata,
  KsefInvoiceQueryFilters,
  KsefQueryInvoicesMetadataResponse,
} from './generated/index.js'
import type { ApiSession } from './session.js'

/** Largest page KSeF serves. Every page costs one of 20 requests per hour. */
const PAGE_SIZE = 250

export interface InvoiceQuery {
  dateFrom: string
  dateTo: string
  counterpartyNip?: string
  subjectType?: InvoiceSubjectType
  dateType?: InvoiceDateType
}

export interface InvoiceBatch {
  invoices: KsefRawInvoice[]
  /**
   * Set when KSeF cut the result at its size limit: date of the last returned
   * record, in the kind the query filters by.
   */
  truncatedAt?: string
}

/** Fetches one batch: everything matching the filters, up to the KSeF size limit. */
export type FetchBatch = (filters: KsefInvoiceQueryFilters) => Promise<InvoiceBatch>

function counterpartyFilter(
  subjectType: InvoiceSubjectType,
  nip: string | undefined,
): Partial<KsefInvoiceQueryFilters> {
  if (!nip) return {}
  return subjectType === 'Subject1'
    ? { buyerIdentifier: { type: 'Nip', value: nip } }
    : { sellerNip: nip }
}

/**
 * Collects all invoices of a range of any length, each one once.
 *
 * A truncated batch continues from its last date and not after it, because other
 * invoices with the same date may have been cut off.
 */
export async function collectInvoices(
  query: InvoiceQuery,
  fetchBatch: FetchBatch,
): Promise<KsefRawInvoice[]> {
  const subjectType = query.subjectType ?? 'Subject2'
  const dateType = query.dateType ?? 'Invoicing'
  const collected = new Map<string, KsefRawInvoice>()

  for (const window of splitRange(toDateRange(query.dateFrom, query.dateTo))) {
    let from: string | undefined = window.from
    while (from) {
      const batch: InvoiceBatch = await fetchBatch({
        subjectType,
        dateRange: { dateType, from, to: window.to },
        ...counterpartyFilter(subjectType, query.counterpartyNip),
      })
      for (const invoice of batch.invoices) collected.set(invoice.ksefReferenceNumber, invoice)
      from = batch.truncatedAt && continuation({ from, to: window.to }, batch.truncatedAt)
    }
  }
  return [...collected.values()]
}

function continuation(range: DateRange, truncatedAt: string): string {
  // KSeF reports the same moment with different precision in different places.
  // Rounding down to milliseconds overlaps a little, rounding up would lose records.
  const next = truncatedAt.includes('T')
    ? new Date(truncatedAt).toISOString()
    : startOfDay(truncatedAt)
  if (Date.parse(next) > Date.parse(range.from)) return next
  throw new KsefApiError(
    `More invoices share the date ${truncatedAt} than KSeF returns for one query. ` +
      'Query by the "Invoicing" date, which has a time, or narrow the range.',
    { detailCode: 'QUERY_TRUNCATED', context: { ...range, truncatedAt } },
  )
}

/** Reads metadata pages until KSeF has no more or reaches its limit of 10 000 records. */
export function metadataBatches(session: ApiSession): FetchBatch {
  return async (filters) => {
    const invoices: KsefRawInvoice[] = []
    for (let pageOffset = 0; ; pageOffset++) {
      const page = await session.json<KsefQueryInvoicesMetadataResponse>({
        method: 'POST',
        path: PATHS.invoiceMetadata,
        limit: 'invoiceMetadata',
        query: { sortOrder: 'Asc', pageSize: PAGE_SIZE, pageOffset },
        body: filters,
      })
      invoices.push(...page.invoices.map(toRawInvoice))
      if (!page.hasMore) return { invoices }

      const last = page.invoices.at(-1)
      if (!last) {
        throw new KsefApiError('KSeF announced more invoices but returned an empty page', {
          detailCode: 'INVALID_RESPONSE',
          context: { filters, pageOffset },
        })
      }
      if (page.isTruncated) return { invoices, truncatedAt: dateOf(last, filters) }
    }
  }
}

function dateOf(metadata: KsefInvoiceMetadata, { dateRange }: KsefInvoiceQueryFilters): string {
  if (dateRange.dateType === 'Issue') return metadata.issueDate
  if (dateRange.dateType === 'Invoicing') return metadata.invoicingDate
  return metadata.permanentStorageDate
}

function minorUnits(amount: number): number {
  return Math.round(amount * 100)
}

/** Maps metadata without filling gaps: a wrong amount or date would end up in the books. */
export function toRawInvoice(metadata: KsefInvoiceMetadata): KsefRawInvoice {
  const { ksefNumber, invoiceNumber, issueDate, currency, grossAmount, netAmount } = metadata
  const { seller, buyer, vatAmount } = metadata
  const missing = Object.entries({
    ksefNumber,
    invoiceNumber,
    issueDate,
    currency,
    'seller.nip': seller?.nip,
  })
    .filter(([, value]) => !value)
    .map(([field]) => field)
  if (!Number.isFinite(grossAmount)) missing.push('grossAmount')
  if (missing.length > 0) {
    throw new KsefApiError(
      `KSeF metadata of invoice ${ksefNumber ?? '(no number)'} lacks ${missing.join(', ')}`,
      { detailCode: 'INVALID_METADATA', context: { ksefNumber, missing } },
    )
  }
  return {
    ksefReferenceNumber: ksefNumber,
    invoiceNumber,
    sellerNip: seller.nip,
    sellerName: seller.name ?? undefined,
    buyerNip: buyer?.identifier?.type === 'Nip' ? (buyer.identifier.value ?? undefined) : undefined,
    buyerName: buyer?.name ?? undefined,
    issueDate,
    acceptedAt: metadata.invoicingDate,
    invoiceType: metadata.invoiceType,
    currency,
    grossAmount: minorUnits(grossAmount),
    netAmount: Number.isFinite(netAmount) ? minorUnits(netAmount) : undefined,
    vatAmountPln: Number.isFinite(vatAmount) ? minorUnits(vatAmount) : undefined,
  }
}

export function fetchInvoiceXml(session: ApiSession, ksefNumber: string): Promise<string> {
  return session.xml({
    method: 'GET',
    path: PATHS.invoiceByKsefNumber(ksefNumber),
    limit: 'invoiceDownload',
  })
}
