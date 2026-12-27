import type { KsefCertificateCredentials } from '@ksefnik/core'
import { describeStatus } from './api-error.js'
import { rsaOaepEncrypt } from './crypto.js'
import { PATHS } from './endpoints.js'
import { KsefApiError, KsefAuthError } from './errors.js'
import type {
  KsefAuthenticationChallengeResponse,
  KsefAuthenticationInitResponse,
  KsefAuthenticationStatusResponse,
  KsefAuthenticationTokenRefreshResponse,
  KsefAuthenticationTokensResponse,
  KsefInitTokenAuthenticationRequest,
  KsefTokenInfo,
} from './generated/index.js'
import type { ApiRequest, HttpClient } from './http.js'
import type { PublicKeys } from './public-keys.js'
import { poll } from './retry.js'
import { readCredentials, signAuthTokenRequest } from './xades.js'

export type Credentials = { token: string } | { certificate: KsefCertificateCredentials }

/** Renew the access token this long before it expires, so it survives the request. */
const REFRESH_MARGIN_MS = 60_000

function expiry({ validUntil }: KsefTokenInfo): number {
  const time = Date.parse(validUntil)
  if (Number.isNaN(time)) {
    throw new KsefApiError(`KSeF returned an invalid token expiry: ${validUntil}`, {
      detailCode: 'INVALID_RESPONSE',
    })
  }
  return time
}

/** KSeF answers 400 when credentials are the problem. Leaves other errors alone. */
function asAuthError(error: unknown, summary: string, statusCode: number): unknown {
  if (!(error instanceof KsefApiError) || error.statusCode !== 400) return error
  const { requestId, detailCode, context } = error
  return new KsefAuthError(`${summary}. ${error.message}`, {
    statusCode,
    requestId,
    detailCode,
    context,
  })
}

/** Requests on behalf of one login. Keeps its access token fresh. */
export class ApiSession {
  readonly expiresAt: Date
  private access: { token: string; expiresAt: number }
  private readonly refreshToken: string
  private refreshing?: Promise<string>

  constructor(
    private readonly http: HttpClient,
    readonly referenceNumber: string,
    tokens: KsefAuthenticationTokensResponse,
  ) {
    this.access = { token: tokens.accessToken.token, expiresAt: expiry(tokens.accessToken) }
    this.refreshToken = tokens.refreshToken.token
    this.expiresAt = new Date(expiry(tokens.refreshToken))
  }

  json<T>(request: ApiRequest): Promise<T> {
    return this.authorized((bearer) => this.http.json<T>({ ...request, bearer }))
  }

  xml(request: ApiRequest): Promise<string> {
    return this.authorized((bearer) => this.http.xml({ ...request, bearer }))
  }

  download(url: string, size: number): Promise<Buffer> {
    return this.http.download(url, size)
  }

  /** Ends the login in KSeF. */
  async revoke(): Promise<void> {
    await this.http.json({
      method: 'DELETE',
      path: PATHS.authSessionCurrent,
      limit: 'other',
      // Unlike the access token, it is still valid after a long pause.
      bearer: this.refreshToken,
    })
  }

  private async authorized<T>(call: (bearer: string) => Promise<T>): Promise<T> {
    const { token, expiresAt } = this.access
    const bearer = expiresAt - Date.now() > REFRESH_MARGIN_MS ? token : await this.refresh(token)
    try {
      return await call(bearer)
    } catch (error) {
      if (!(error instanceof KsefAuthError) || error.statusCode !== 401) throw error
      // A 401 comes before any processing, so even a sent invoice may be repeated.
      return call(await this.refresh(bearer))
    }
  }

  /** Replaces the `used` access token. Concurrent callers share one request. */
  private async refresh(used: string): Promise<string> {
    if (this.access.token !== used) return this.access.token
    this.refreshing ??= this.requestAccessToken().finally(() => {
      this.refreshing = undefined
    })
    return this.refreshing
  }

  private async requestAccessToken(): Promise<string> {
    try {
      const { accessToken } = await this.http.json<KsefAuthenticationTokenRefreshResponse>({
        method: 'POST',
        path: PATHS.authRefresh,
        limit: 'anonymous',
        bearer: this.refreshToken,
      })
      this.access = { token: accessToken.token, expiresAt: expiry(accessToken) }
      return accessToken.token
    } catch (error) {
      // KSeF reports a revoked login as 400 here; callers log in again on 401.
      throw asAuthError(error, 'KSeF ended the session', 401)
    }
  }
}

async function requestChallenge(http: HttpClient): Promise<KsefAuthenticationChallengeResponse> {
  const challenge = await http.json<KsefAuthenticationChallengeResponse>({
    method: 'POST',
    path: PATHS.authChallenge,
    limit: 'anonymous',
  })
  if (!challenge?.challenge || !Number.isSafeInteger(challenge.timestampMs)) {
    throw new KsefApiError('KSeF returned an incomplete login challenge', {
      detailCode: 'INVALID_RESPONSE',
    })
  }
  return challenge
}

function startTokenLogin(
  http: HttpClient,
  keys: PublicKeys,
  nip: string,
  ksefToken: string,
): Promise<KsefAuthenticationInitResponse> {
  return keys.use('KsefTokenEncryption', async (publicKey) => {
    const { challenge, timestampMs } = await requestChallenge(http)
    const body: KsefInitTokenAuthenticationRequest = {
      challenge,
      contextIdentifier: { type: 'Nip', value: nip },
      encryptedToken: rsaOaepEncrypt(Buffer.from(`${ksefToken}|${timestampMs}`), publicKey.key),
      publicKeyId: publicKey.id,
    }
    return http.json<KsefAuthenticationInitResponse>({
      method: 'POST',
      path: PATHS.authKsefToken,
      limit: 'anonymous',
      body,
      repeatable: false,
    })
  })
}

async function startCertificateLogin(
  http: HttpClient,
  nip: string,
  certificate: KsefCertificateCredentials,
): Promise<KsefAuthenticationInitResponse> {
  const credentials = readCredentials(certificate)
  const { challenge, timestamp } = await requestChallenge(http)
  return http.json<KsefAuthenticationInitResponse>({
    method: 'POST',
    path: PATHS.authXadesSignature,
    limit: 'anonymous',
    // KSeF's own time: a signature from a fast local clock would lie in the future.
    body: signAuthTokenRequest({ challenge, nip, signingTime: timestamp }, credentials),
    repeatable: false,
  })
}

/** Waits until KSeF has verified the credentials. */
async function waitForLogin(
  http: HttpClient,
  { referenceNumber, authenticationToken }: KsefAuthenticationInitResponse,
  timeoutMs: number,
): Promise<void> {
  const done = await poll(async () => {
    const { status } = await http.json<KsefAuthenticationStatusResponse>({
      method: 'GET',
      path: PATHS.authStatus(referenceNumber),
      limit: 'anonymous',
      bearer: authenticationToken.token,
    })
    if (status.code === 200) return true
    if (status.code < 200) return undefined
    throw new KsefAuthError(`KSeF login failed (${status.code}): ${describeStatus(status)}`, {
      detailCode: String(status.code),
      context: { referenceNumber, status },
    })
  }, timeoutMs)
  if (!done) {
    throw new KsefAuthError(`KSeF did not finish the login within ${timeoutMs / 1000} s`, {
      detailCode: 'LOGIN_TIMEOUT',
      context: { referenceNumber },
    })
  }
}

export async function login(
  http: HttpClient,
  keys: PublicKeys,
  nip: string,
  credentials: Credentials,
  timeoutMs: number,
): Promise<ApiSession> {
  try {
    const started =
      'token' in credentials
        ? await startTokenLogin(http, keys, nip, credentials.token)
        : await startCertificateLogin(http, nip, credentials.certificate)
    await waitForLogin(http, started, timeoutMs)
    const tokens = await http.json<KsefAuthenticationTokensResponse>({
      method: 'POST',
      path: PATHS.authRedeem,
      limit: 'anonymous',
      bearer: started.authenticationToken.token,
      // The tokens are handed out once.
      repeatable: false,
    })
    return new ApiSession(http, started.referenceNumber, tokens)
  } catch (error) {
    throw asAuthError(error, 'KSeF refused the login', 400)
  }
}
