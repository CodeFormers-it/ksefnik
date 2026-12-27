import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createHttpAdapter } from '../adapter.js'
import {
  BASE_URL,
  FakeKsef,
  KSEF_TOKEN,
  NIP,
  json,
  metadata,
  settle,
  useFakeClock,
} from './helpers/fake-ksef.js'

const certificate = { certificatePem: 'c', privateKeyPem: 'k' }

describe('createHttpAdapter', () => {
  it.each([
    ['no NIP', { nip: '', token: KSEF_TOKEN }, /nip is required/],
    ['no credentials', { nip: NIP }, /exactly one/],
    ['two kinds of credentials', { nip: NIP, token: KSEF_TOKEN, certificate }, /exactly one/],
  ])('refuses %s', (_, options, message) => {
    expect(() => createHttpAdapter({ environment: 'test', ...options })).toThrow(message)
  })
})

describe('adapter over HTTP', () => {
  beforeEach(() => {
    useFakeClock()
  })
  afterEach(() => vi.useRealTimers())

  it('logs in again when KSeF has ended the session', async () => {
    const ksef = new FakeKsef()
    ksef.on('POST', '/invoices/query/metadata', () =>
      json({ hasMore: false, isTruncated: false, invoices: [metadata(1)] }),
    )
    const adapter = createHttpAdapter({
      nip: NIP,
      token: KSEF_TOKEN,
      environment: 'test',
      client: { baseUrl: BASE_URL, fetchImpl: ksef.fetch },
    })
    const range = { from: '2026-03-01', to: '2026-03-31' }
    await settle(adapter.fetchInvoices(range))

    await vi.advanceTimersByTimeAsync(20 * 60_000)
    ksef.on('POST', '/auth/token/refresh', () =>
      json({ errors: [{ code: 21301, description: 'Brak autoryzacji.' }] }, 400),
    )
    const [invoice] = await settle(adapter.fetchInvoices(range))
    expect(invoice).toMatchObject({ issueDate: '2026-02-28', grossAmount: 12300, vatAmount: 2300 })
    expect(ksef.to('POST', '/auth/ksef-token')).toHaveLength(2)
  })
})
