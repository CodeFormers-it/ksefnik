import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { KsefAuthError, KsefRateLimitError } from '../errors.js'
import type { KsefInitTokenAuthenticationRequest } from '../generated/index.js'
import { createCertificate } from './helpers/certificate.js'
import {
  FakeKsef,
  KSEF_TOKEN,
  NIP,
  json,
  ksefKey,
  metadata,
  problem,
  publishedKey,
  rejection,
  rsaDecrypt,
  settle,
  useFakeClock,
} from './helpers/fake-ksef.js'

let ksef: FakeKsef
const tokenConfig = { nip: NIP, environment: 'test', token: KSEF_TOKEN } as const
const tokenLogins = () =>
  ksef
    .to('POST', '/auth/ksef-token')
    .map((request) => request.json<KsefInitTokenAuthenticationRequest>())
const QUERY = { dateFrom: '2026-03-01', dateTo: '2026-03-01' }

beforeEach(() => {
  useFakeClock()
  ksef = new FakeKsef()
  ksef.on('POST', '/invoices/query/metadata', () =>
    json({ hasMore: false, isTruncated: false, invoices: [metadata(1)] }),
  )
})
afterEach(() => vi.useRealTimers())

describe('login with a KSeF token', () => {
  it('encrypts the token with the published key and names that key', async () => {
    const state = await settle(ksef.client().initSession(tokenConfig))
    const body = tokenLogins()[0]!
    expect(rsaDecrypt(body.encryptedToken).toString()).toBe(`${KSEF_TOKEN}|1772359200123`)
    expect(body.publicKeyId).toBe(publishedKey(ksefKey).publicKeyId)
    expect(body.contextIdentifier).toEqual({ type: 'Nip', value: NIP })
    expect(ksef.to('GET', '/auth/rev2/AUTH-1')[0]!.headers['authorization']).toBe('Bearer auth-jwt')
    // The session lives as long as its refresh token, not 15 minutes.
    expect(state.expiresAt.getTime() - Date.now()).toBeGreaterThan(6 * 24 * 3_600_000)
  })

  it('hands out a handle without secrets', async () => {
    const state = await settle(ksef.client().initSession(tokenConfig))
    expect(JSON.stringify(state)).not.toMatch(/jwt|access-|secret/)
  })

  it('waits until KSeF has verified the credentials', async () => {
    const pending = () => json({ status: { code: 100, description: 'W toku' } })
    ksef.sequence('GET', '/auth/rev2/AUTH-1', pending, pending, () =>
      json({ status: { code: 200, description: 'OK' } }),
    )
    await settle(ksef.client().initSession(tokenConfig))
    expect(ksef.to('GET', '/auth/rev2/AUTH-1')).toHaveLength(3)
  })

  it.each([
    [450, 'błędnego tokenu', 'Token poza okresem ważności'],
    [460, 'błędu certyfikatu', 'Certyfikat odwołany'],
    [415, 'niepowodzeniem', 'Brak przypisanych uprawnień'],
    [500, 'Nieznany błąd', 'szczegóły'],
  ])('explains a refused login (%i)', async (code, description, detail) => {
    ksef.on('GET', '/auth/rev2/AUTH-1', () =>
      json({ status: { code, description, details: [detail] } }),
    )
    const error = await rejection(ksef.client().initSession(tokenConfig))
    expect(error).toBeInstanceOf(KsefAuthError)
    expect(error.detailCode).toBe(String(code))
    expect(error.message).toContain(`${description} - ${detail}`)
    expect(ksef.to('POST', '/auth/challenge')).toHaveLength(1)
  })

  it('reports a login refused right away as an authentication error', async () => {
    ksef.on('POST', '/auth/ksef-token', () => problem(400, 21111, 'Nieprawidłowe wyzwanie.'))
    const error = await rejection(ksef.client().initSession(tokenConfig))
    expect(error).toBeInstanceOf(KsefAuthError)
    expect(error.detailCode).toBe('21111')
  })

  it('gives up when KSeF does not finish', async () => {
    ksef.on('GET', '/auth/rev2/AUTH-1', () => json({ status: { code: 100, description: '' } }))
    const client = ksef.client({ operationTimeoutMs: 20_000 })
    expect((await rejection(client.initSession(tokenConfig))).detailCode).toBe('LOGIN_TIMEOUT')
  })

  it('starts over with a new challenge after a connection error', async () => {
    ksef.sequence(
      'POST',
      '/auth/token/redeem',
      () => Promise.reject(new TypeError('fetch failed')),
      () =>
        json({
          accessToken: { token: 'a', validUntil: '2026-12-27T10:15:00Z' },
          refreshToken: { token: 'r', validUntil: '2027-01-03T10:00:00Z' },
        }),
    )
    await settle(ksef.client().initSession(tokenConfig))
    expect(ksef.to('POST', '/auth/challenge')).toHaveLength(2)
  })
})

describe('public keys', () => {
  const next = createCertificate({ key: 'rsa-1024' })

  it('fetches new keys once when KSeF has withdrawn the cached one', async () => {
    ksef.sequence(
      'GET',
      '/security/public-key-certificates',
      () => json([publishedKey(ksefKey)]),
      () => json([publishedKey(next)]),
    )
    ksef.on('POST', '/auth/ksef-token', (request) =>
      request.json<KsefInitTokenAuthenticationRequest>().publicKeyId ===
      publishedKey(next).publicKeyId
        ? json({ referenceNumber: 'AUTH-1', authenticationToken: { token: 'auth-jwt' } })
        : problem(400, 21470, 'Klucz nieznany.'),
    )
    await settle(ksef.client().initSession(tokenConfig))
    const last = tokenLogins().at(-1)!
    expect(rsaDecrypt(last.encryptedToken, next).toString()).toContain(KSEF_TOKEN)
    expect(ksef.to('GET', '/security/public-key-certificates')).toHaveLength(2)
  })

  it('stops after one refresh', async () => {
    ksef.on('POST', '/auth/ksef-token', () => problem(400, 21470, 'Klucz nieznany.'))
    const error = await rejection(ksef.client().initSession(tokenConfig))
    expect(error.detailCode).toBe('21470')
    expect(ksef.to('POST', '/auth/ksef-token')).toHaveLength(2)
  })

  it('prefers the latest of several valid keys and ignores a future one', async () => {
    const usage = ['KsefTokenEncryption' as const]
    const future = createCertificate({ key: 'rsa-1024' })
    ksef.on('GET', '/security/public-key-certificates', () =>
      json([
        publishedKey(ksefKey, usage, '2026-01-01T00:00:00Z'),
        publishedKey(next, usage, '2026-06-01T00:00:00Z'),
        publishedKey(future, usage, '2027-06-01T00:00:00Z'),
      ]),
    )
    await settle(ksef.client().initSession(tokenConfig))
    expect(tokenLogins()[0]!.publicKeyId).toBe(publishedKey(next).publicKeyId)
  })

  it('uses a pinned key without asking KSeF', async () => {
    const publicKeyPem = next.publicKey.export({ type: 'spki', format: 'pem' }) as string
    await settle(ksef.client({ publicKeyPem }).initSession(tokenConfig))
    const body = tokenLogins()[0]!
    expect(body.publicKeyId).toBe(publishedKey(next).publicKeyId)
    expect(ksef.to('GET', '/security/public-key-certificates')).toHaveLength(0)
  })
})

describe('login with a certificate', () => {
  const { certificatePem, privateKey } = createCertificate({ key: 'ec' })
  const certificate = {
    certificatePem,
    privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }) as string,
  }

  it('posts a signed request with the time of the KSeF clock', async () => {
    await settle(ksef.client().initSession({ nip: NIP, environment: 'test', certificate }))
    const request = ksef.to('POST', '/auth/xades-signature')[0]!
    expect(request.headers['content-type']).toBe('application/xml')
    expect(request.body).toContain(`<Nip>${NIP}</Nip>`)
    expect(request.body).toContain('2026-03-01T10:00:00.1234567+00:00</xades:SigningTime>')
    expect(ksef.to('POST', '/auth/ksef-token')).toHaveLength(0)
  })

  it.each([
    ['both', { token: KSEF_TOKEN, certificate }],
    ['neither', {}],
  ])('needs exactly one kind of credentials, not %s', async (_, credentials) => {
    const config = { nip: NIP, environment: 'test' as const, ...credentials }
    const error = await rejection(ksef.client().initSession(config))
    expect(error.detailCode).toBe('INVALID_CREDENTIALS')
    expect(ksef.requests).toHaveLength(0)
  })
})

describe('access token', () => {
  const bearers = () =>
    ksef.to('POST', '/invoices/query/metadata').map(({ headers }) => headers['authorization'])

  it('is refreshed once for concurrent calls and then kept', async () => {
    const { client, token } = await ksef.loggedIn()
    await vi.advanceTimersByTimeAsync(20 * 60_000)
    const fetchOnce = () => client.fetchInvoices({ token, ...QUERY })
    await settle(Promise.all([fetchOnce(), fetchOnce(), fetchOnce()]))
    await settle(fetchOnce())
    const refreshes = ksef.to('POST', '/auth/token/refresh')
    expect(refreshes).toHaveLength(1)
    expect(refreshes[0]!.headers['authorization']).toBe('Bearer refresh-jwt')
    expect(new Set(bearers())).toEqual(new Set(['Bearer access-2']))
  })

  it('is replaced when KSeF refuses it earlier than expected', async () => {
    const { client, token } = await ksef.loggedIn()
    ksef.on('POST', '/invoices/query/metadata', ({ headers }) =>
      headers['authorization'] === 'Bearer access-1'
        ? json({ title: 'Unauthorized', status: 401, detail: 'Wygasł' }, 401)
        : json({ hasMore: false, isTruncated: false, invoices: [] }),
    )
    await settle(client.fetchInvoices({ token, ...QUERY }))
    expect(bearers()).toEqual(['Bearer access-1', 'Bearer access-2'])
  })

  it('reports a revoked login as 401, so that the adapter logs in again', async () => {
    const { client, token } = await ksef.loggedIn()
    await vi.advanceTimersByTimeAsync(20 * 60_000)
    ksef.on('POST', '/auth/token/refresh', () =>
      problem(400, 21301, 'Brak autoryzacji.', ['Token KSeF został unieważniony.']),
    )
    const error = await rejection(client.fetchInvoices({ token, ...QUERY }))
    expect(error).toBeInstanceOf(KsefAuthError)
    expect(error).toMatchObject({ statusCode: 401, detailCode: '21301' })
    expect(error.message).toContain('Token KSeF został unieważniony.')
  })
})

describe('terminateSession', () => {
  it('revokes the login and forgets the session', async () => {
    const { client, token } = await ksef.loggedIn()
    await settle(client.terminateSession(token))
    expect(ksef.to('DELETE', '/auth/sessions/current')[0]!.headers['authorization']).toBe(
      'Bearer refresh-jwt',
    )
    const error = await rejection(client.fetchInvoices({ token, ...QUERY }))
    expect(error).toMatchObject({ statusCode: 401, detailCode: 'UNKNOWN_SESSION' })
  })

  it('never fails', async () => {
    const { client, token } = await ksef.loggedIn({ retry: { maxAttempts: 1 } })
    ksef.on('DELETE', '/auth/sessions/current', () => problem(400, 21405, 'Błąd'))
    await expect(settle(client.terminateSession(token))).resolves.toBeUndefined()
    await expect(settle(client.terminateSession('unknown'))).resolves.toBeUndefined()
  })
})

it('a request limit during the login is not waited for twice', async () => {
  ksef.on('POST', '/auth/challenge', () => json({}, 429, { 'retry-after': '10' }))
  const started = Date.now()
  const error = await rejection(ksef.client().initSession(tokenConfig))
  expect(error).toBeInstanceOf(KsefRateLimitError)
  expect(ksef.to('POST', '/auth/challenge')).toHaveLength(3)
  expect(Date.now() - started).toBeLessThan(25_000)
})
