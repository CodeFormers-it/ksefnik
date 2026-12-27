import { createDecipheriv } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { KsefApiError, KsefInvoiceRejectedError, KsefSendUncertainError } from '../errors.js'
import type { KsefOpenOnlineSessionRequest, KsefSendInvoiceRequest } from '../generated/index.js'
import {
  FakeKsef,
  json,
  ksefKey,
  ksefNumber,
  problem,
  publishedKey,
  rejection,
  rsaDecrypt,
  settle,
  sha256,
  useFakeClock,
} from './helpers/fake-ksef.js'

function fa(version: 2 | 3, wersjaSchemy = '1-0E'): string {
  return `\uFEFF<?xml version="1.0" encoding="UTF-8"?>
<Faktura xmlns="http://crd.gov.pl/wzor/2025/06/25/13775/">
  <Naglowek>
    <KodFormularza kodSystemowy="FA (${version})" wersjaSchemy="${wersjaSchemy}">FA</KodFormularza>
  </Naglowek>
  <Podmiot1><DaneIdentyfikacyjne><NIP>5252344078</NIP><Nazwa>Żółć</Nazwa></DaneIdentyfikacyjne></Podmiot1>
  <Podmiot2><DaneIdentyfikacyjne><NIP>7010002137</NIP></DaneIdentyfikacyjne></Podmiot2>
  <Fa><KodWaluty>PLN</KodWaluty><P_1>2026-03-01</P_1><P_2>FV/1</P_2><P_15>123.00</P_15></Fa>
</Faktura>`
}

const XML = fa(3)
const SESSION = 'SESSION-1'
const INVOICES = `/sessions/online/${SESSION}/invoices`
const CLOSE = `/sessions/online/${SESSION}/close`
const STATUS = `/sessions/${SESSION}/invoices/INVOICE-1`
const LIST = `/sessions/${SESSION}/invoices`

let ksef: FakeKsef

const status = (code: number, extra: object = {}) =>
  json({
    ordinalNumber: 1,
    referenceNumber: 'INVOICE-1',
    invoiceHash: sha256(XML),
    invoicingDate: '2026-03-01T10:00:00+00:00',
    status: { code, description: `Status ${code}` },
    ...extra,
  })

const accepted = () =>
  status(200, { ksefNumber: ksefNumber(1), acquisitionDate: '2026-03-01T10:00:01+00:00' })

beforeEach(() => {
  useFakeClock()
  ksef = new FakeKsef()
  ksef.on('POST', '/sessions/online', () =>
    json({ referenceNumber: SESSION, validUntil: '2026-12-27T22:00:00Z' }, 201),
  )
  ksef.on('POST', INVOICES, () => json({ referenceNumber: 'INVOICE-1' }, 202))
  ksef.on('POST', CLOSE, () => new Response(null, { status: 204 }))
  ksef.on('GET', STATUS, accepted)
})
afterEach(() => vi.useRealTimers())

async function send(xml = XML, options: Parameters<FakeKsef['loggedIn']>[0] = {}) {
  const { client, token } = await ksef.loggedIn(options)
  return client.sendInvoice({ token, xml })
}

describe('sendInvoice', () => {
  it('sends the exact bytes, closes the session and returns the KSeF number', async () => {
    await expect(settle(send())).resolves.toEqual({
      ksefReferenceNumber: ksefNumber(1),
      timestamp: '2026-03-01T10:00:01+00:00',
      sessionReference: SESSION,
      invoiceReference: 'INVOICE-1',
    })
    expect(ksef.requests.map(({ method, path }) => `${method} ${path}`)).toEqual([
      'POST /sessions/online',
      `POST ${INVOICES}`,
      `POST ${CLOSE}`,
      `GET ${STATUS}`,
    ])

    const opened = ksef.to('POST', '/sessions/online')[0]!.json<KsefOpenOnlineSessionRequest>()
    expect(opened.formCode).toEqual({ systemCode: 'FA (3)', schemaVersion: '1-0E', value: 'FA' })
    expect(opened.encryption.publicKeyId).toBe(publishedKey(ksefKey).publicKeyId)

    const sent = ksef.to('POST', INVOICES)[0]!.json<KsefSendInvoiceRequest>()
    const encrypted = Buffer.from(sent.encryptedInvoiceContent, 'base64')
    const decipher = createDecipheriv(
      'aes-256-cbc',
      rsaDecrypt(opened.encryption.encryptedSymmetricKey),
      Buffer.from(opened.encryption.initializationVector, 'base64'),
    )
    const document = Buffer.concat([decipher.update(encrypted), decipher.final()])
    expect(document.equals(Buffer.from(XML, 'utf8'))).toBe(true)
    expect(sent).toMatchObject({
      invoiceHash: sha256(document),
      invoiceSize: document.length,
      encryptedInvoiceHash: sha256(encrypted),
      encryptedInvoiceSize: encrypted.length,
    })
  })

  it('uploads nothing when the caller cancels at the last moment', async () => {
    const { client, token } = await ksef.loggedIn()
    const beforeUpload = () => {
      throw new Error('stopped')
    }
    await expect(settle(client.sendInvoice({ token, xml: XML, beforeUpload }))).rejects.toThrow(
      'stopped',
    )
    const paths = ksef.requests.map((request) => request.path)
    expect(paths).not.toContain(INVOICES)
    expect(paths).toContain(CLOSE)
  })

  it('waits until KSeF has processed the invoice', async () => {
    ksef.sequence(
      'GET',
      STATUS,
      () => status(100),
      () => status(150),
      accepted,
    )
    await settle(send())
    expect(ksef.to('GET', STATUS)).toHaveLength(3)
  })

  it('accepts FA (2) only on the test environment', async () => {
    await settle(send(fa(2)))
    ksef.requests.length = 0
    const error = await rejection(send(fa(2), { environment: 'production' }))
    expect(error.detailCode).toBe('UNSUPPORTED_INVOICE')
    expect(ksef.requests).toHaveLength(0)
  })

  it.each([
    ['another schema version', fa(3, '2-0E')],
    ['another document', '<Order/>'],
    ['something that is not XML', 'FV/1'],
  ])('refuses %s before opening a session', async (_, xml) => {
    expect((await rejection(send(xml))).detailCode).toBe('UNSUPPORTED_INVOICE')
    expect(ksef.requests).toHaveLength(0)
  })
})

describe('an invoice refused by KSeF', () => {
  it('names the original of a duplicate', async () => {
    ksef.on('GET', STATUS, () =>
      status(440, {
        status: {
          code: 440,
          description: 'Duplikat faktury',
          details: ['Faktura została już przesłana'],
          extensions: {
            originalKsefNumber: ksefNumber(9),
            originalSessionReferenceNumber: 'SESSION-0',
          },
        },
      }),
    )
    const error = await rejection<KsefInvoiceRejectedError>(send())
    expect(error).toBeInstanceOf(KsefInvoiceRejectedError)
    expect(error).toMatchObject({
      detailCode: '440',
      originalKsefNumber: ksefNumber(9),
      originalSessionReference: 'SESSION-0',
      sessionReference: SESSION,
      invoiceReference: 'INVOICE-1',
    })
    expect(error.message).toContain('Duplikat faktury - Faktura została już przesłana')
  })

  it('explains a semantic error', async () => {
    ksef.on('GET', STATUS, () =>
      status(450, { status: { code: 450, description: 'Błąd semantyki', details: ['P_15'] } }),
    )
    const error = await rejection(send())
    expect(error).toBeInstanceOf(KsefInvoiceRejectedError)
    expect(error.message).toContain('Błąd semantyki - P_15')
  })

  it('passes on a refused upload and still closes the session', async () => {
    ksef.on('POST', INVOICES, () => problem(400, 21403, 'Nieprawidłowy skrót pliku.'))
    const error = await rejection(send())
    expect(error).not.toBeInstanceOf(KsefSendUncertainError)
    expect(error.detailCode).toBe('21403')
    expect(ksef.to('POST', INVOICES)).toHaveLength(1)
    expect(ksef.to('POST', CLOSE)).toHaveLength(1)
  })
})

describe('an upload without an answer', () => {
  const listed = (hash: string) => () =>
    json({ invoices: [{ referenceNumber: 'INVOICE-1', invoiceHash: hash }] })

  it.each<[string, () => Response | Promise<Response>]>([
    ['a connection error', () => Promise.reject(new TypeError('fetch failed'))],
    ['a 502', () => json({}, 502)],
    ['an unreadable answer', () => new Response('<html>', { status: 200 })],
  ])('finds the document in the session after %s and never uploads twice', async (_, answer) => {
    ksef.on('POST', INVOICES, answer)
    ksef.sequence('GET', LIST, () => json({ invoices: [] }), listed(sha256(XML)))
    await expect(settle(send())).resolves.toMatchObject({ ksefReferenceNumber: ksefNumber(1) })
    expect(ksef.to('POST', INVOICES)).toHaveLength(1)
  })

  it('reports the uncertainty when the session does not list the document', async () => {
    ksef.on('POST', INVOICES, () => Promise.reject(new TypeError('fetch failed')))
    ksef.on('GET', LIST, listed(sha256('another document')))
    const error = await rejection<KsefSendUncertainError>(send())
    expect(error).toBeInstanceOf(KsefSendUncertainError)
    expect(error).toMatchObject({
      detailCode: 'SEND_UNCERTAIN',
      sessionReference: SESSION,
      invoiceHash: sha256(XML),
      invoiceReference: undefined,
    })
    expect(error.cause).toBeInstanceOf(KsefApiError)
    expect(ksef.to('POST', INVOICES)).toHaveLength(1)
    expect(ksef.to('POST', CLOSE)).toHaveLength(1)
  })

  it('keeps looking while the connection is down', async () => {
    ksef.on('POST', INVOICES, () => Promise.reject(new TypeError('fetch failed')))
    const down = () => Promise.reject(new TypeError('fetch failed'))
    ksef.sequence('GET', LIST, down, down, down, listed(sha256(XML)))
    await expect(settle(send())).resolves.toMatchObject({ invoiceReference: 'INVOICE-1' })
  })

  it('repeats an upload that KSeF turned away with a 429', async () => {
    ksef.sequence(
      'POST',
      INVOICES,
      () => json({}, 429, { 'retry-after': '3' }),
      () => json({ referenceNumber: 'INVOICE-1' }, 202),
    )
    await settle(send())
    expect(ksef.to('POST', INVOICES)).toHaveLength(2)
  })
})

describe('an uploaded invoice whose result is not known', () => {
  it.each<[string, () => Response | Promise<Response>]>([
    ['stays in processing', () => status(150)],
    ['cannot be read', () => problem(400, 21405, 'Błąd')],
  ])('is reported as uncertain with its reference when it %s', async (_, answer) => {
    ksef.on('GET', STATUS, answer)
    const error = await rejection<KsefSendUncertainError>(send(XML, { operationTimeoutMs: 20_000 }))
    expect(error).toBeInstanceOf(KsefSendUncertainError)
    expect(error).toMatchObject({ sessionReference: SESSION, invoiceReference: 'INVOICE-1' })
  })
})

it('returns the KSeF number even when closing the session fails', async () => {
  ksef.on('POST', CLOSE, () => problem(400, 21180, 'Status sesji'))
  await expect(settle(send())).resolves.toMatchObject({ ksefReferenceNumber: ksefNumber(1) })
})

describe('getUpo', () => {
  const UPO = `/sessions/${SESSION}/invoices/ksef/${ksefNumber(1)}/upo`
  const getUpo = async () => {
    const { client, token } = await ksef.loggedIn()
    return client.getUpo({
      token,
      ksefReferenceNumber: ksefNumber(1),
      sessionReference: SESSION,
    })
  }

  it('downloads the UPO from the session that sent the invoice', async () => {
    ksef.on(
      'GET',
      UPO,
      () =>
        new Response('<Potwierdzenie/>', {
          headers: { 'x-ms-meta-hash': sha256('<Potwierdzenie/>') },
        }),
    )
    await expect(settle(getUpo())).resolves.toEqual({
      xml: '<Potwierdzenie/>',
      status: 'confirmed',
    })
  })

  it('is pending while KSeF has none', async () => {
    ksef.on('GET', UPO, () => problem(400, 21178, 'Nie znaleziono UPO dla podanych kryteriów'))
    await expect(settle(getUpo())).resolves.toEqual({ xml: '', status: 'pending' })
  })

  it('does not hide other errors', async () => {
    ksef.on('GET', UPO, () => problem(400, 21405, 'Błąd walidacji'))
    expect((await rejection(getUpo())).detailCode).toBe('21405')
  })
})
