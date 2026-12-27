import { beforeEach, describe, expect, it, vi } from 'vitest'
import { KsefApiError } from '@ksefnik/shared'
import { KsefAdapterImpl } from '../../ksef/ksef.adapter.js'
import type { KsefClient, KsefClientConfig, KsefRawInvoice } from '../../ksef/types.js'

const raw: KsefRawInvoice = {
  ksefReferenceNumber: '5265877635-20250826-0100001AF629-AF',
  invoiceNumber: 'FV/2026/03/001',
  sellerNip: '5213456784',
  sellerName: 'Alfa',
  buyerNip: '7010002137',
  issueDate: '2026-02-28',
  acceptedAt: '2026-03-01T08:00:00+00:00',
  currency: 'EUR',
  grossAmount: 12300,
  netAmount: 10000,
  vatAmountPln: 9890,
}

const xml = `<Faktura><Podmiot1><DaneIdentyfikacyjne><NIP>5213456784</NIP></DaneIdentyfikacyjne></Podmiot1>
<Fa><KodWaluty>EUR</KodWaluty><P_1>2026-02-28</P_1><P_2>FV/2026/03/001</P_2><P_13_1>100</P_13_1><P_14_1>23</P_14_1>
<P_15>123</P_15><Platnosc><TerminPlatnosci><Termin>2026-03-14</Termin></TerminPlatnosci></Platnosc></Fa></Faktura>`

const config: KsefClientConfig = { nip: '5213456784', environment: 'test', token: 'auth-token' }

function createMockClient() {
  let sessions = 0
  return {
    initSession: vi.fn<KsefClient['initSession']>(async () => ({
      token: `session-${++sessions}`,
      nip: config.nip,
      environment: 'test',
      expiresAt: new Date(Date.now() + 3_600_000),
      referenceNumber: 'REF',
    })),
    terminateSession: vi.fn<KsefClient['terminateSession']>(async () => {}),
    fetchInvoices: vi.fn<KsefClient['fetchInvoices']>(async () => ({ invoices: [raw], total: 1 })),
    fetchInvoiceXml: vi.fn<KsefClient['fetchInvoiceXml']>(async () => xml),
    sendInvoice: vi.fn<KsefClient['sendInvoice']>(async () => ({
      ksefReferenceNumber: raw.ksefReferenceNumber,
      timestamp: '2026-03-01T10:00:00Z',
      sessionReference: 'S',
      invoiceReference: 'I',
    })),
    getUpo: vi.fn<KsefClient['getUpo']>(async () => ({ xml: '<UPO/>', status: 'confirmed' })),
  } satisfies KsefClient
}

const range = { from: '2026-03-01', to: '2026-03-31' }
const unauthorized = () => new KsefApiError('Unauthorized', 401)

describe('KsefAdapterImpl', () => {
  let client: ReturnType<typeof createMockClient>
  let adapter: KsefAdapterImpl

  beforeEach(() => {
    client = createMockClient()
    adapter = new KsefAdapterImpl(client, config)
  })

  it('keeps the issue date, the currency and leaves out VAT reported in PLN', async () => {
    const [invoice] = await adapter.fetchInvoices(range)
    expect(invoice).toMatchObject({
      issueDate: '2026-02-28',
      ksefAcceptedAt: '2026-03-01T08:00:00+00:00',
      currency: 'EUR',
      grossAmount: 12300,
      vatAmount: undefined,
    })
  })

  it('gives the same invoice the same id on every fetch', async () => {
    const [first] = await adapter.fetchInvoices(range)
    const [second] = await adapter.fetchInvoices(range)
    expect(first!.id).toBe(second!.id)
  })

  it('adds the due date and VAT from the XML', async () => {
    client.fetchInvoices.mockResolvedValue({ invoices: [{ ...raw, xml }], total: 1 })
    const [invoice] = await adapter.fetchInvoices({ ...range, includeXml: true })
    expect(invoice).toMatchObject({ dueDate: '2026-03-14', vatAmount: 2300, rawXml: xml })
  })

  it('keeps the metadata of a document that cannot be read, next to the others', async () => {
    const odd = {
      ...raw,
      ksefReferenceNumber: '5213456784-20260301-0200001AF629-1E',
      xml: '<Faktura><Fa/></Faktura>',
    }
    client.fetchInvoices.mockResolvedValue({ invoices: [odd, { ...raw, xml }], total: 2 })
    const [unread, read] = await adapter.fetchInvoices({ ...range, includeXml: true })
    expect(unread).toMatchObject({ grossAmount: 12300, rawXml: odd.xml })
    expect(unread!.lineItems).toBeUndefined()
    expect(read!.lineItems).toBeDefined()
  })

  it('authenticates again and repeats the read when KSeF drops the session', async () => {
    client.fetchInvoices.mockRejectedValueOnce(unauthorized())
    await expect(adapter.fetchInvoices(range)).resolves.toHaveLength(1)
    expect(client.initSession).toHaveBeenCalledTimes(2)
    expect(client.fetchInvoices.mock.lastCall![0].token).toBe('session-2')
  })

  it('reports a second 401 instead of looping', async () => {
    client.fetchInvoices.mockRejectedValue(unauthorized())
    await expect(adapter.fetchInvoices(range)).rejects.toThrow('Unauthorized')
    expect(client.fetchInvoices).toHaveBeenCalledTimes(2)
  })

  it('never repeats sending an invoice', async () => {
    client.sendInvoice.mockRejectedValue(unauthorized())
    await expect(adapter.sendInvoice({ xml, nip: config.nip })).rejects.toThrow('Unauthorized')
    expect(client.sendInvoice).toHaveBeenCalledTimes(1)
  })

  it('refuses to send an invoice for another company', async () => {
    await expect(adapter.sendInvoice({ xml, nip: '7010002137' })).rejects.toThrow(/7010002137/)
    expect(client.sendInvoice).not.toHaveBeenCalled()
  })

  it('asks for the UPO in the sending session', async () => {
    await expect(adapter.getUpo(raw.ksefReferenceNumber, 'S')).resolves.toMatchObject({
      status: 'confirmed',
    })
    expect(client.getUpo.mock.lastCall![0].sessionReference).toBe('S')
  })

  it('closes the session once', async () => {
    await adapter.initSession()
    await adapter.closeSession()
    await adapter.closeSession()
    expect(client.terminateSession).toHaveBeenCalledTimes(1)
    expect(adapter.getSession()).toBeNull()
  })
})
