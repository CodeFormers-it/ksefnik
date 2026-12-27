import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import manifest from '../../package.json' with { type: 'json' }
import { PATHS } from '../endpoints.js'
import { KsefApiError, KsefAuthError, KsefRateLimitError } from '../errors.js'
import { HttpClient, type ApiRequest } from '../http.js'
import {
  BASE_URL,
  FakeKsef,
  json,
  rejection,
  settle,
  sha256,
  useFakeClock,
} from './helpers/fake-ksef.js'

let ksef: FakeKsef
let http: HttpClient
const request: ApiRequest = { method: 'GET', path: '/thing', limit: 'other', bearer: 'secret-jwt' }

beforeEach(() => {
  useFakeClock()
  ksef = new FakeKsef()
  http = new HttpClient({ baseUrl: BASE_URL, fetchImpl: ksef.fetch, retry: { maxAttempts: 1 } })
})
afterEach(() => vi.useRealTimers())

async function errorFor<T extends KsefApiError = KsefApiError>(
  body: unknown,
  status: number,
  headers?: Record<string, string>,
): Promise<T> {
  ksef.on('GET', '/thing', () => json(body, status, headers))
  return rejection<T>(http.json(request))
}

describe('errors from KSeF', () => {
  it('reads the exception format with a numeric code', async () => {
    const error = await errorFor(
      {
        exception: {
          exceptionDetailList: [
            { exceptionCode: 21405, exceptionDescription: 'Błąd walidacji.', details: ['A', 'B'] },
            { exceptionCode: 21001, exceptionDescription: 'Nieczytelna treść.' },
          ],
          serviceCode: 'svc-1',
        },
      },
      400,
    )
    expect(error).toBeInstanceOf(KsefApiError)
    expect(error).toMatchObject({ statusCode: 400, detailCode: '21405', requestId: 'svc-1' })
    expect(error.message).toBe(
      'KSeF answered 400 (21405): Błąd walidacji. - A; B; Nieczytelna treść.',
    )
  })

  it('reads the list of errors from Problem Details', async () => {
    const error = await errorFor(
      {
        title: 'Bad Request',
        status: 400,
        detail: 'Żądanie jest nieprawidłowe.',
        errors: [{ code: 21183, description: 'Zakres', details: ['Za późno'] }],
        traceId: 'trace-1',
      },
      400,
    )
    expect(error).toMatchObject({ detailCode: '21183', requestId: 'trace-1' })
    expect(error.message).toContain('Zakres - Za późno')
  })

  it('says which permission is missing on 403', async () => {
    const error = await errorFor(
      {
        title: 'Forbidden',
        status: 403,
        detail: 'Brak wymaganych uprawnień.',
        reasonCode: 'missing-permissions',
        security: { requiredAnyOfPermissions: ['InvoiceRead', 'InvoiceWrite'] },
      },
      403,
    )
    expect(error).toBeInstanceOf(KsefAuthError)
    expect(error.detailCode).toBe('missing-permissions')
    expect(error.message).toContain('Brak wymaganych uprawnień.')
    expect(error.message).toContain('InvoiceRead, InvoiceWrite')
  })

  it('reads the status format of a 429', async () => {
    const error = await errorFor<KsefRateLimitError>(
      {
        status: {
          code: 429,
          description: 'Too Many Requests',
          details: ['Przekroczono limit 20 żądań na minutę.'],
        },
      },
      429,
      { 'retry-after': '30' },
    )
    expect(error).toBeInstanceOf(KsefRateLimitError)
    expect(error.retryAfter).toBe(30)
    expect(error.message).toContain('Too Many Requests - Przekroczono limit 20 żądań na minutę.')
  })

  it('accepts Retry-After as an HTTP date, relative to the server clock', async () => {
    const error = await errorFor<KsefRateLimitError>({}, 429, {
      date: 'Sun, 27 Dec 2026 12:00:00 GMT',
      'retry-after': 'Sun, 27 Dec 2026 12:01:30 GMT',
    })
    expect(error.retryAfter).toBe(90)
  })

  it('survives an answer that is not from KSeF', async () => {
    ksef.on('GET', '/thing', () => new Response('<html>blocked</html>', { status: 503 }))
    const error = await rejection(http.json(request))
    expect(error).toMatchObject({ statusCode: 503, detailCode: undefined })
    expect(error.context?.['body']).toBe('<html>blocked</html>')
  })
})

describe('transport', () => {
  it('sends the package version and asks for Problem Details', async () => {
    ksef.on('GET', '/thing', () => json({}))
    await settle(http.json(request))
    expect(ksef.requests[0]!.headers).toMatchObject({
      'user-agent': `ksefnik-http/${manifest.version}`,
      'x-error-format': 'problem-details',
      authorization: 'Bearer secret-jwt',
    })
  })

  it('times out while the body is still coming', async () => {
    ksef.on('GET', '/thing', ({ init }) => {
      const stalled = new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('{"a":'))
          init.signal!.addEventListener('abort', () => controller.error(init.signal!.reason))
        },
      })
      return new Response(stalled)
    })
    const started = Date.now()
    const error = await rejection(http.json(request))
    expect(error.detailCode).toBe('TIMEOUT')
    expect(Date.now() - started).toBeGreaterThanOrEqual(30_000)
  })

  it('does not follow redirects', async () => {
    ksef.on(
      'GET',
      '/thing',
      () => new Response(null, { status: 302, headers: { location: 'https://evil.example/' } }),
    )
    const error = await rejection(http.json(request))
    expect(error.detailCode).toBe('UNEXPECTED_REDIRECT')
    expect(ksef.requests).toHaveLength(1)
    expect(ksef.requests[0]!.init.redirect).toBe('manual')
  })

  it('keeps the token out of network errors', async () => {
    const leaky = new HttpClient({
      baseUrl: BASE_URL,
      fetchImpl: () => Promise.reject(new TypeError('"Bearer secret-jwt" is an invalid header')),
      retry: { maxAttempts: 1 },
    })
    const error = await rejection(leaky.json(request))
    expect(error.detailCode).toBe('NETWORK')
    expect(`${error.stack} ${JSON.stringify(error)}`).not.toContain('secret-jwt')
  })

  it('rejects a successful answer that is not JSON', async () => {
    ksef.on('GET', '/thing', () => new Response('<html>'))
    expect((await rejection(http.json(request))).detailCode).toBe('INVALID_RESPONSE')
  })
})

describe('documents', () => {
  const document = '\uFEFF<Faktura>Zażółć gęślą jaźń\r\n</Faktura>'

  it('returns the exact text, byte order mark included', async () => {
    ksef.on(
      'GET',
      '/thing',
      () => new Response(document, { headers: { 'x-ms-meta-hash': sha256(document) } }),
    )
    const xml = await settle(http.xml(request))
    expect(Buffer.from(xml, 'utf8').equals(Buffer.from(document, 'utf8'))).toBe(true)
  })

  it('rejects a document that does not match the published hash', async () => {
    ksef.on(
      'GET',
      '/thing',
      () => new Response(document, { headers: { 'x-ms-meta-hash': sha256('other') } }),
    )
    expect((await rejection(http.xml(request))).detailCode).toBe('INTEGRITY')
  })

  it('rejects bytes that are not UTF-8 instead of replacing them', async () => {
    ksef.on('GET', '/thing', () => new Response(new Uint8Array([0x3c, 0xb3, 0x3e])))
    expect((await rejection(http.xml(request))).detailCode).toBe('INTEGRITY')
  })
})

describe('PATHS', () => {
  it.each(['../../etc/passwd', 'a/b', 'a?b', ''])('refuses %j as a reference', (value) => {
    expect(() => PATHS.invoiceByKsefNumber(value)).toThrow(/Invalid ksefNumber/)
    expect(() => PATHS.invoiceUpo(value, 'KSEF-1')).toThrow(/Invalid sessionReference/)
  })
})
