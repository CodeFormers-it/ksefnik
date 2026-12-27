import { randomUUID } from 'node:crypto'
import type { KsefClient, KsefClientConfig, KsefRawInvoice, KsefSessionState } from '@ksefnik/core'
import { ENDPOINTS, type KsefEnvironment } from './endpoints.js'
import { KsefAuthError } from './errors.js'
import { exportBatches } from './export.js'
import { HttpClient } from './http.js'
import { collectInvoices, fetchInvoiceXml, metadataBatches, type InvoiceQuery } from './invoices.js'
import { PublicKeys } from './public-keys.js'
import type { RateLimit, RateLimitGroup } from './rate-limit.js'
import { withHttpRetry, type HttpRetryOptions } from './retry.js'
import { sendInvoice, type SentInvoice } from './send.js'
import { login, type ApiSession, type Credentials } from './session.js'
import { fetchUpo } from './upo.js'

export interface KsefHttpClientOptions {
  environment: KsefEnvironment
  /**
   * Ministry of Finance key (PEM, public key or certificate) that KSeF tokens are
   * encrypted with. By default the client uses the one published by KSeF and
   * follows its rotation.
   */
  publicKeyPem?: string
  baseUrl?: string
  fetchImpl?: typeof fetch
  userAgent?: string
  /** Limit for one request including its body. Default 30 s. */
  timeoutMs?: number
  /** How long to wait for KSeF to finish a login, an export or an invoice. Default 10 min. */
  operationTimeoutMs?: number
  retry?: HttpRetryOptions
  /** For a context with limits different from the published ones (`GET /rate-limits`). */
  rateLimits?: Partial<Record<RateLimitGroup, RateLimit>>
}

function credentialsOf({ token, certificate }: KsefClientConfig): Credentials {
  if (token && !certificate) return { token }
  if (certificate && !token) return { certificate }
  throw new KsefAuthError('KSeF login needs exactly one of: token, certificate', {
    detailCode: 'INVALID_CREDENTIALS',
  })
}

/** KSeF 2.0 client. Request limits are tracked per instance, so use one per company. */
export class KsefHttpClient implements KsefClient {
  private readonly http: HttpClient
  private readonly keys: PublicKeys
  private readonly operationTimeoutMs: number
  /** Logins by the handle given to the caller, which carries no secret. */
  private readonly sessions = new Map<string, ApiSession>()

  constructor(private readonly opts: KsefHttpClientOptions) {
    this.http = new HttpClient({ ...opts, baseUrl: opts.baseUrl ?? ENDPOINTS[opts.environment] })
    this.keys = new PublicKeys(this.http, opts.publicKeyPem)
    this.operationTimeoutMs = opts.operationTimeoutMs ?? 10 * 60_000
  }

  async initSession(config: KsefClientConfig): Promise<KsefSessionState> {
    const credentials = credentialsOf(config)
    // A challenge and its tokens work once, so a broken login starts over as a whole.
    // Request limits have been waited for inside.
    const session = await withHttpRetry(
      () => login(this.http, this.keys, config.nip, credentials, this.operationTimeoutMs),
      { ...this.opts.retry, maxRetryAfterMs: 0 },
    )

    for (const [handle, { expiresAt }] of this.sessions) {
      if (expiresAt.getTime() <= Date.now()) this.sessions.delete(handle)
    }
    const token = randomUUID()
    this.sessions.set(token, session)
    return {
      token,
      nip: config.nip,
      environment: this.opts.environment,
      expiresAt: session.expiresAt,
      referenceNumber: session.referenceNumber,
    }
  }

  /** Best effort: a failure to log out must not replace the result of the work done. */
  async terminateSession(token: string): Promise<void> {
    const session = this.sessions.get(token)
    this.sessions.delete(token)
    await session?.revoke().catch(() => undefined)
  }

  /**
   * Fetches invoices of a range of any length. With `includeXml` they come from a
   * KSeF export, otherwise from the metadata query. The call rejects rather than
   * return an incomplete list.
   */
  async fetchInvoices(
    params: InvoiceQuery & { token: string; includeXml?: boolean },
  ): Promise<{ invoices: KsefRawInvoice[]; total: number }> {
    const session = this.session(params.token)
    const invoices = await collectInvoices(
      params,
      params.includeXml
        ? exportBatches(session, this.keys, this.operationTimeoutMs)
        : metadataBatches(session),
    )
    return { invoices, total: invoices.length }
  }

  /** The document exactly as KSeF stores it. */
  async fetchInvoiceXml(params: { token: string; ksefNumber: string }): Promise<string> {
    return fetchInvoiceXml(this.session(params.token), params.ksefNumber)
  }

  /**
   * Sends one FA (3) invoice and waits for its KSeF number.
   *
   * @throws KsefInvoiceRejectedError when KSeF refuses the document
   * @throws KsefSendUncertainError when it is not known whether KSeF has it
   */
  async sendInvoice(params: {
    token: string
    xml: string
    beforeUpload?: () => void | Promise<void>
  }): Promise<SentInvoice> {
    return sendInvoice(this.session(params.token), this.keys, params.xml, {
      environment: this.opts.environment,
      timeoutMs: this.operationTimeoutMs,
      beforeUpload: params.beforeUpload,
    })
  }

  async getUpo(params: {
    token: string
    ksefReferenceNumber: string
    sessionReference: string
  }): Promise<{ xml: string; status: 'confirmed' | 'pending' | 'rejected' }> {
    return fetchUpo(this.session(params.token), params.ksefReferenceNumber, params.sessionReference)
  }

  private session(token: string): ApiSession {
    const session = this.sessions.get(token)
    if (session) return session
    // 401 makes the adapter log in again.
    throw new KsefAuthError('Unknown or closed KSeF session. Call initSession() first.', {
      statusCode: 401,
      detailCode: 'UNKNOWN_SESSION',
    })
  }
}
