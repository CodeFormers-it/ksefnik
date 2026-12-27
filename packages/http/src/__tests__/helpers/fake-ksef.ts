import { constants, createHash, privateDecrypt } from 'node:crypto'
import { vi } from 'vitest'
import { KsefHttpClient, type KsefHttpClientOptions } from '../../client.js'
import type { KsefApiError } from '../../errors.js'
import type { KsefInvoiceMetadata, KsefPublicKeyCertificateUsage } from '../../generated/index.js'
import { createCertificate, type TestCertificate } from './certificate.js'

export const BASE_URL = 'https://ksef.example.test/v2'
export const NIP = '5252344078'
export const KSEF_TOKEN = 'secret-ksef-token'

export interface FakeRequest {
  method: string
  url: URL
  /** Path after the base URL. */
  path: string
  headers: Record<string, string>
  body: string
  json: <T>() => T
  init: RequestInit
}

type Handler = (request: FakeRequest) => Response | Promise<Response>

export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  })
}

export function problem(status: number, code: number, description: string, details: string[] = []) {
  return json(
    {
      title: 'Bad Request',
      status,
      detail: 'Żądanie jest nieprawidłowe.',
      errors: [{ code, description, details }],
      traceId: 'trace-1',
    },
    status,
  )
}

export const sha256 = (data: string | Uint8Array): string =>
  createHash('sha256').update(data).digest('base64')

const inMinutes = (minutes: number): string => new Date(Date.now() + minutes * 60_000).toISOString()

/** Key KSeF publishes. Short, because generating a real one is slow. */
export const ksefKey = createCertificate({ key: 'rsa-1024' })

export function publishedKey(
  certificate: TestCertificate,
  usage: KsefPublicKeyCertificateUsage[] = ['KsefTokenEncryption', 'SymmetricKeyEncryption'],
  validFrom = '2026-01-01T00:00:00+00:00',
) {
  return {
    certificate: certificate.der.toString('base64'),
    certificateId: sha256(certificate.der),
    publicKeyId: sha256(certificate.publicKey.export({ type: 'spki', format: 'der' })),
    validFrom,
    validTo: '2046-01-01T00:00:00+00:00',
    usage,
  }
}

export function rsaDecrypt(base64: string, certificate = ksefKey): Buffer {
  return privateDecrypt(
    {
      key: certificate.privateKey,
      padding: constants.RSA_PKCS1_OAEP_PADDING,
      oaepHash: 'sha256',
    },
    Buffer.from(base64, 'base64'),
  )
}

/** Scriptable KSeF. Answers the login by default, everything else has to be set up. */
export class FakeKsef {
  readonly requests: FakeRequest[] = []
  private readonly routes: Array<{ method: string; path: RegExp; handler: Handler }> = []
  private accessTokens = 0

  constructor() {
    this.on('GET', '/security/public-key-certificates', () => json([publishedKey(ksefKey)]))
    this.on('POST', '/auth/challenge', () =>
      json({
        challenge: '20260301-CR-461EA5B000-537A6BA15D-D7',
        timestamp: '2026-03-01T10:00:00.1234567+00:00',
        timestampMs: 1772359200123,
        clientIp: '192.0.2.1',
      }),
    )
    const accepted = (): Response =>
      json(
        {
          referenceNumber: 'AUTH-1',
          authenticationToken: { token: 'auth-jwt', validUntil: inMinutes(5) },
        },
        202,
      )
    this.on('POST', '/auth/ksef-token', accepted)
    this.on('POST', '/auth/xades-signature', accepted)
    this.on('GET', '/auth/rev2/AUTH-1', () => json({ status: { code: 200, description: 'OK' } }))
    const accessToken = () => ({
      token: `access-${++this.accessTokens}`,
      validUntil: inMinutes(15),
    })
    this.on('POST', '/auth/token/redeem', () =>
      json({
        accessToken: accessToken(),
        refreshToken: { token: 'refresh-jwt', validUntil: inMinutes(7 * 24 * 60) },
      }),
    )
    this.on('POST', '/auth/token/refresh', () => json({ accessToken: accessToken() }))
    this.on('DELETE', '/auth/sessions/current', () => new Response(null, { status: 204 }))
  }

  /** Sets the answer for a path. The latest one wins. */
  on(method: string, path: string | RegExp, handler: Handler): this {
    const pattern =
      typeof path === 'string'
        ? new RegExp(`^${path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`)
        : path
    this.routes.unshift({ method, path: pattern, handler })
    return this
  }

  /** Answers with the given handlers in turn, repeating the last one. */
  sequence(method: string, path: string | RegExp, ...handlers: Handler[]): this {
    let index = 0
    return this.on(method, path, (request) =>
      handlers[Math.min(index++, handlers.length - 1)]!(request),
    )
  }

  readonly fetch: typeof fetch = async (input, init = {}) => {
    const url = new URL(String(input))
    const body = typeof init.body === 'string' ? init.body : ''
    const request: FakeRequest = {
      method: init.method ?? 'GET',
      url,
      path: url.pathname.replace(/^\/v2/, ''),
      headers: Object.fromEntries(new Headers(init.headers)),
      body,
      json: <T>() => JSON.parse(body) as T,
      init,
    }
    this.requests.push(request)
    const route = this.routes.find(
      ({ method, path }) => method === request.method && path.test(request.path),
    )
    if (!route) throw new Error(`No answer set for ${request.method} ${request.path}`)
    return route.handler(request)
  }

  to(method: string, path: string | RegExp): FakeRequest[] {
    return this.requests.filter(
      (request) =>
        request.method === method &&
        (typeof path === 'string' ? request.path === path : path.test(request.path)),
    )
  }

  client(options: Partial<KsefHttpClientOptions> = {}): KsefHttpClient {
    return new KsefHttpClient({
      environment: 'test',
      baseUrl: BASE_URL,
      fetchImpl: this.fetch,
      ...options,
    })
  }

  /** Client with an open session; the login does not count in `requests`. */
  async loggedIn(options: Partial<KsefHttpClientOptions> = {}) {
    const client = this.client(options)
    const { token } = await client.initSession({ nip: NIP, environment: 'test', token: KSEF_TOKEN })
    this.requests.length = 0
    return { client, token }
  }
}

/** Fakes the clock; `settle` moves it. */
export function useFakeClock(now = '2026-12-27T10:00:00Z'): void {
  vi.useFakeTimers({ now: new Date(now), toFake: ['setTimeout', 'clearTimeout', 'Date'] })
}

/** Lets time pass until the promise settles. */
export async function settle<T>(promise: Promise<T>): Promise<T> {
  let pending = true
  const done = (): void => {
    pending = false
  }
  promise.then(done, done)
  for (let step = 0; pending; step = Math.min(step * 2 + 1, 255)) {
    await vi.advanceTimersByTimeAsync(step)
  }
  return promise
}

/** The error a promise rejects with. */
export async function rejection<T extends Error = KsefApiError>(
  promise: Promise<unknown>,
): Promise<T> {
  return settle(
    promise.then(
      () => {
        throw new Error('Expected a rejection')
      },
      (error: T) => error,
    ),
  )
}

export function ksefNumber(index: number): string {
  return `${NIP}-20260301-${index.toString(16).toUpperCase().padStart(12, '0')}-AB`
}

export function metadata(
  index: number,
  overrides: Partial<KsefInvoiceMetadata> = {},
): KsefInvoiceMetadata {
  const accepted = new Date(Date.parse('2026-03-01T10:00:00Z') + index * 1000).toISOString()
  return {
    ksefNumber: ksefNumber(index),
    invoiceNumber: `FV/${index}`,
    issueDate: '2026-02-28',
    invoicingDate: accepted,
    acquisitionDate: accepted,
    permanentStorageDate: accepted,
    seller: { nip: NIP, name: 'Fikcyjny Sprzedawca' },
    buyer: { identifier: { type: 'Nip', value: '7010002137' }, name: 'Fikcyjny Nabywca' },
    netAmount: 100,
    grossAmount: 123,
    vatAmount: 23,
    currency: 'PLN',
    invoicingMode: 'Online',
    invoiceType: 'Vat',
    formCode: { systemCode: 'FA (3)', schemaVersion: '1-0E', value: 'FA' },
    isSelfInvoicing: false,
    hasAttachment: false,
    invoiceHash: sha256(`<Faktura>${index}</Faktura>`),
    ...overrides,
  }
}
