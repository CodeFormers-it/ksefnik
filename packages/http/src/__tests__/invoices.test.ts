import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { KsefRateLimitError } from '../errors.js'
import type { KsefInvoiceMetadata, KsefInvoiceQueryFilters } from '../generated/index.js'
import { toRawInvoice } from '../invoices.js'
import {
  FakeKsef,
  json,
  ksefNumber,
  metadata,
  rejection,
  settle,
  useFakeClock,
} from './helpers/fake-ksef.js'

const PATH = '/invoices/query/metadata'
let ksef: FakeKsef

beforeEach(() => {
  useFakeClock()
  ksef = new FakeKsef()
})
afterEach(() => vi.useRealTimers())

describe('toRawInvoice', () => {
  it('maps every field to its own source', () => {
    expect(
      toRawInvoice(
        metadata(1, {
          issueDate: '2026-02-27',
          invoicingDate: '2026-03-01T08:30:00.1234560+00:00',
          currency: 'EUR',
          netAmount: 1003.7,
          grossAmount: 1234.55,
          vatAmount: 985.12,
          invoiceType: 'Kor',
        }),
      ),
    ).toEqual({
      ksefReferenceNumber: ksefNumber(1),
      invoiceNumber: 'FV/1',
      sellerNip: '5252344078',
      sellerName: 'Fikcyjny Sprzedawca',
      buyerNip: '7010002137',
      buyerName: 'Fikcyjny Nabywca',
      issueDate: '2026-02-27',
      acceptedAt: '2026-03-01T08:30:00.1234560+00:00',
      invoiceType: 'Kor',
      currency: 'EUR',
      netAmount: 100370,
      grossAmount: 123455,
      vatAmountPln: 98512,
    })
  })

  it.each([
    [{ type: 'VatUe', value: 'DE123456789' }],
    [{ type: 'Other', value: '5252344078' }],
    [{ type: 'None', value: null }],
  ] as const)('does not take %j for a NIP', (identifier) => {
    const raw = toRawInvoice(metadata(1, { buyer: { identifier, name: 'Kunde' } }))
    expect(raw.buyerNip).toBeUndefined()
    expect(raw.buyerName).toBe('Kunde')
  })

  it('keeps zero and negative amounts', () => {
    const raw = toRawInvoice(metadata(1, { grossAmount: -12.3, netAmount: -10, vatAmount: 0 }))
    expect(raw).toMatchObject({ grossAmount: -1230, netAmount: -1000, vatAmountPln: 0 })
  })

  it.each(['grossAmount', 'issueDate', 'currency', 'invoiceNumber'] as const)(
    'rejects a record without %s',
    (field) => {
      const record = { ...metadata(1), [field]: undefined } as unknown as KsefInvoiceMetadata
      expect(() => toRawInvoice(record)).toThrow(
        expect.objectContaining({
          detailCode: 'INVALID_METADATA',
          message: expect.stringContaining(field),
        }),
      )
    },
  )
})

/** Metadata query over fixed records, with the KSeF rules for ranges and truncation. */
function serve(records: KsefInvoiceMetadata[], technicalLimit = 10_000) {
  ksef.on('POST', PATH, (request) => {
    const { url } = request
    const { from, to, dateType } = request.json<{
      dateRange: { from: string; to: string; dateType: 'Issue' | 'Invoicing' }
    }>().dateRange
    const field = dateType === 'Issue' ? 'issueDate' : 'invoicingDate'
    expect(Date.parse(to) - Date.parse(from)).toBeLessThanOrEqual(100 * 24 * 3_600_000)
    const matching = records.filter((record) =>
      dateType === 'Issue'
        ? record[field] >= from.slice(0, 10) && record[field] <= to.slice(0, 10)
        : Date.parse(record[field]) >= Date.parse(from) &&
          Date.parse(record[field]) <= Date.parse(to),
    )
    const pageSize = Number(url.searchParams.get('pageSize'))
    const start = Number(url.searchParams.get('pageOffset')) * pageSize
    const end = Math.min(start + pageSize, technicalLimit)
    return json({
      hasMore: end < matching.length,
      isTruncated: end === technicalLimit && end < matching.length,
      invoices: matching.slice(start, end),
    })
  })
}

const filters = () =>
  ksef.to('POST', PATH).map((request) => request.json<KsefInvoiceQueryFilters>())

const numbers = (invoices: Array<{ ksefReferenceNumber: string }>) =>
  invoices.map((invoice) => invoice.ksefReferenceNumber)

describe('fetchInvoices', () => {
  const march = { dateFrom: '2026-03-01', dateTo: '2026-03-31' }

  it('asks for whole days in Poland, purchases by default', async () => {
    serve([])
    const { client, token } = await ksef.loggedIn()
    await settle(client.fetchInvoices({ token, ...march }))
    expect(filters()[0]).toEqual({
      subjectType: 'Subject2',
      dateRange: {
        dateType: 'Invoicing',
        from: '2026-03-01T00:00:00+01:00',
        to: '2026-03-31T23:59:59.9999999+02:00',
      },
    })
  })

  it('filters by the other party of the invoice', async () => {
    serve([])
    const { client, token } = await ksef.loggedIn()
    const nip = '7010002137'
    for (const subjectType of ['Subject1', 'Subject2'] as const) {
      await settle(client.fetchInvoices({ token, ...march, subjectType, counterpartyNip: nip }))
    }
    expect(filters()[0]!.buyerIdentifier).toEqual({ type: 'Nip', value: nip })
    expect(filters()[1]!.sellerNip).toBe(nip)
  })

  it('collects all pages', async () => {
    const records = Array.from({ length: 600 }, (_, i) => metadata(i))
    serve(records)
    const { client, token } = await ksef.loggedIn()
    const { invoices, total } = await settle(client.fetchInvoices({ token, ...march }))
    expect(numbers(invoices)).toEqual(records.map((record) => record.ksefNumber))
    expect(total).toBe(600)
    expect(ksef.requests.map(({ url }) => url.searchParams.get('pageOffset'))).toEqual([
      '0',
      '1',
      '2',
    ])
  })

  it('repeats only the page that failed', async () => {
    const page = (index: number, hasMore: boolean) => () =>
      json({ hasMore, isTruncated: false, invoices: [metadata(index)] })
    ksef.sequence(
      'POST',
      PATH,
      page(1, true),
      () => json({}, 429, { 'retry-after': '2' }),
      () => json({}, 503),
      page(2, false),
    )
    const { client, token } = await ksef.loggedIn()
    const { invoices } = await settle(client.fetchInvoices({ token, ...march }))
    expect(numbers(invoices)).toEqual([ksefNumber(1), ksefNumber(2)])
    expect(ksef.requests.map(({ url }) => url.searchParams.get('pageOffset'))).toEqual([
      '0',
      '1',
      '1',
      '1',
    ])
  })

  it('splits long ranges and lists an invoice on the boundary once', async () => {
    const boundary = new Date(Date.parse('2026-01-01T00:00:00+01:00') + 100 * 86_400_000 - 1)
    const records = [
      metadata(1, { invoicingDate: '2026-01-01T00:00:00+01:00' }),
      metadata(2, { invoicingDate: boundary.toISOString() }),
      metadata(3, { invoicingDate: '2026-12-31T23:59:59.999+01:00' }),
    ]
    serve(records)
    const { client, token } = await ksef.loggedIn()
    const { invoices } = await settle(
      client.fetchInvoices({ token, dateFrom: '2026-01-01', dateTo: '2026-12-31' }),
    )
    expect(numbers(invoices)).toEqual(records.map((record) => record.ksefNumber))
    expect(ksef.requests).toHaveLength(4)
  })

  it('continues a truncated result without losing invoices with the same time', async () => {
    // Groups of 7 share a time, so the limit of 500 always cuts through a group.
    const records = Array.from({ length: 1300 }, (_, i) => {
      const accepted = new Date(Date.parse('2026-03-05T10:00:00Z') + Math.floor(i / 7) * 1000)
      return metadata(i, { invoicingDate: accepted.toISOString().replace('Z', '9999+00:00') })
    })
    serve(records, 500)
    const { client, token } = await ksef.loggedIn()
    const { invoices } = await settle(client.fetchInvoices({ token, ...march }))
    expect(numbers(invoices).sort()).toEqual(records.map((record) => record.ksefNumber))
  })

  it('continues a truncated result by issue date', async () => {
    const records = Array.from({ length: 900 }, (_, i) =>
      metadata(i, { issueDate: `2026-03-${String(1 + Math.floor(i / 300)).padStart(2, '0')}` }),
    )
    serve(records, 500)
    const { client, token } = await ksef.loggedIn()
    const { total } = await settle(client.fetchInvoices({ token, ...march, dateType: 'Issue' }))
    expect(total).toBe(900)
    expect(filters().at(-1)!.dateRange.from).toBe('2026-03-03T00:00:00+01:00')
  })

  it('fails instead of looping when one date holds more than KSeF returns', async () => {
    serve(
      Array.from({ length: 600 }, (_, i) => metadata(i, { issueDate: '2026-03-01' })),
      500,
    )
    const { client, token } = await ksef.loggedIn()
    const error = await rejection(client.fetchInvoices({ token, ...march, dateType: 'Issue' }))
    expect(error.detailCode).toBe('QUERY_TRUNCATED')
    expect(ksef.requests.length).toBeLessThan(5)
  })

  it('fails when KSeF announces more but sends nothing', async () => {
    ksef.on('POST', PATH, () => json({ hasMore: true, isTruncated: false, invoices: [] }))
    const { client, token } = await ksef.loggedIn()
    const error = await rejection(client.fetchInvoices({ token, ...march }))
    expect(error.detailCode).toBe('INVALID_RESPONSE')
  })

  it('stops before the hourly limit instead of provoking a block', async () => {
    serve([])
    const { client, token } = await ksef.loggedIn()
    for (let i = 0; i < 20; i++) await settle(client.fetchInvoices({ token, ...march }))
    const error = await rejection<KsefRateLimitError>(client.fetchInvoices({ token, ...march }))
    expect(error.name).toBe('KsefRateLimitError')
    expect(error.retryAfter).toBeGreaterThan(3400)
    expect(ksef.requests).toHaveLength(20)
  })
})
