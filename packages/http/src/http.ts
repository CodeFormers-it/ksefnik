import { toApiError } from './api-error.js'
import { sha256Base64 } from './crypto.js'
import { KsefApiError } from './errors.js'
import { RateLimiter, type RateLimit, type RateLimitGroup } from './rate-limit.js'
import { DEFAULT_MAX_RETRY_AFTER_MS, withHttpRetry, type HttpRetryOptions } from './retry.js'
import { USER_AGENT } from './version.js'

export interface ApiRequest {
  method: 'GET' | 'POST' | 'DELETE'
  path: string
  limit: RateLimitGroup
  query?: Record<string, string | number>
  headers?: Record<string, string>
  /** A string is sent as it is, anything else as JSON. */
  body?: unknown
  bearer?: string
  /** False when running the request twice could do harm. Default true. */
  repeatable?: boolean
}

export interface HttpClientOptions {
  baseUrl: string
  fetchImpl?: typeof fetch
  userAgent?: string
  /** Limit for one request including its body. Default 30 s. */
  timeoutMs?: number
  retry?: HttpRetryOptions
  rateLimits?: Partial<Record<RateLimitGroup, RateLimit>>
}

interface Exchange {
  response: Response
  body: Buffer
}

interface RequestTarget {
  method: string
  path: string
}

/** A 50 MB package part has to fit on a slow connection. */
const DOWNLOAD_TIMEOUT_MS = 5 * 60_000

async function readBody(response: Response, maxBytes: number): Promise<Buffer> {
  if (!response.body) return Buffer.alloc(0)
  const chunks: Uint8Array[] = []
  let size = 0
  for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
    size += chunk.byteLength
    if (size > maxBytes) {
      throw new KsefApiError(`Response is larger than the expected ${maxBytes} bytes`, {
        detailCode: 'INTEGRITY',
      })
    }
    chunks.push(chunk)
  }
  return Buffer.concat(chunks, size)
}

function networkReason(error: unknown, authorization: string | undefined): string {
  if (!(error instanceof Error)) return 'unknown reason'
  const cause = error.cause as { code?: string; message?: string } | undefined
  const reason = cause?.code ?? cause?.message ?? error.message
  // `fetch` quotes a header it finds invalid.
  return authorization ? reason.replaceAll(authorization, '***') : reason
}

/**
 * Decodes a document so that `Buffer.from(result, 'utf8')` gives back the same
 * bytes. KSeF hashes and verification links are computed over them.
 */
export function decodeXml(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  } catch (cause) {
    throw new KsefApiError('Document is not valid UTF-8', { detailCode: 'INTEGRITY', cause })
  }
}

/** Requests to one KSeF environment, paced and repeated according to its limits. */
export class HttpClient {
  private readonly baseUrl: string
  private readonly fetchImpl: typeof fetch
  private readonly limiter: RateLimiter

  constructor(private readonly opts: HttpClientOptions) {
    this.baseUrl = opts.baseUrl.replace(/\/$/, '')
    this.fetchImpl = opts.fetchImpl ?? globalThis.fetch
    this.limiter = new RateLimiter(
      opts.retry?.maxRetryAfterMs ?? DEFAULT_MAX_RETRY_AFTER_MS,
      opts.rateLimits,
    )
  }

  /** Response parsed as JSON; undefined for an empty one (204). */
  async json<T>(request: ApiRequest): Promise<T> {
    const { response, body } = await this.call(request, 'application/json')
    const text = body.toString('utf8')
    if (text === '') return undefined as T
    try {
      return JSON.parse(text) as T
    } catch (cause) {
      throw new KsefApiError(`KSeF answered ${request.method} ${request.path} with invalid JSON`, {
        statusCode: response.status,
        detailCode: 'INVALID_RESPONSE',
        cause,
      })
    }
  }

  /** XML document, checked against the hash KSeF publishes in the headers. */
  async xml(request: ApiRequest): Promise<string> {
    const { response, body } = await this.call(request, 'application/xml')
    const expected = response.headers.get('x-ms-meta-hash')
    if (expected && expected !== sha256Base64(body)) {
      throw new KsefApiError(
        `Document from ${request.path} does not match the SHA-256 published by KSeF`,
        { detailCode: 'INTEGRITY', context: { path: request.path, expected } },
      )
    }
    return decodeXml(body)
  }

  /**
   * Downloads a file from a URL KSeF returned. KSeF guarantees that its host is
   * the one of the environment, so any other URL is refused. The URL carries its
   * own authorization: it gets no token and does not appear in errors.
   */
  async download(url: string, size: number): Promise<Buffer> {
    const target = new URL(url)
    if (target.protocol !== 'https:' || target.host !== new URL(this.baseUrl).host) {
      throw new KsefApiError(`Refused to download from ${target.protocol}//${target.host}`, {
        detailCode: 'UNTRUSTED_URL',
      })
    }
    const context = { method: 'GET', path: target.pathname }
    return withHttpRetry(async () => {
      const { response, body } = await this.exchange(url, {}, context, DOWNLOAD_TIMEOUT_MS, size)
      if (!response.ok) throw toApiError(response, '', context)
      return body
    }, this.opts.retry)
  }

  private call(request: ApiRequest, accept: string): Promise<Exchange> {
    const url = new URL(this.baseUrl + request.path)
    for (const [key, value] of Object.entries(request.query ?? {})) {
      url.searchParams.set(key, String(value))
    }
    const isText = typeof request.body === 'string'
    const headers: Record<string, string> = {
      Accept: accept,
      // Without it KSeF folds several errors into the deprecated `exception` format.
      'X-Error-Format': 'problem-details',
      ...(request.body === undefined
        ? {}
        : { 'Content-Type': isText ? 'application/xml' : 'application/json' }),
      ...(request.bearer ? { Authorization: `Bearer ${request.bearer}` } : {}),
      ...request.headers,
    }
    const body = isText ? (request.body as string) : JSON.stringify(request.body)
    const context = { method: request.method, path: request.path }
    const timeoutMs = this.opts.timeoutMs ?? 30_000

    return withHttpRetry(
      () =>
        this.limiter.run(request.limit, async () => {
          const exchange = await this.exchange(url.href, { headers, body }, context, timeoutMs)
          if (exchange.response.ok) return exchange
          throw toApiError(exchange.response, exchange.body.toString('utf8'), context)
        }),
      { ...this.opts.retry, repeatable: request.repeatable },
    )
  }

  /** One request. Resolves for every answer except a redirect. */
  private async exchange(
    url: string,
    init: { headers?: Record<string, string>; body?: string },
    context: RequestTarget,
    timeoutMs: number,
    maxBytes = Infinity,
  ): Promise<Exchange> {
    const label = `${context.method} ${context.path}`
    const controller = new AbortController()
    // Runs until the body is read: a stalled download is a timeout too.
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const response = await this.fetchImpl(url, {
        method: context.method,
        headers: { ...init.headers, 'User-Agent': this.opts.userAgent ?? USER_AGENT },
        body: init.body,
        // Following a redirect could hand the token or the invoice to another host.
        redirect: 'manual',
        signal: controller.signal,
      })
      if (response.status >= 300 && response.status < 400) {
        throw new KsefApiError(`${label} was redirected (${response.status}); not followed`, {
          statusCode: response.status,
          detailCode: 'UNEXPECTED_REDIRECT',
          context: { ...context },
        })
      }
      return { response, body: await readBody(response, response.ok ? maxBytes : Infinity) }
    } catch (error) {
      if (error instanceof KsefApiError) throw error
      if (controller.signal.aborted) {
        throw new KsefApiError(`${label} timed out after ${timeoutMs} ms`, {
          detailCode: 'TIMEOUT',
          context: { ...context },
        })
      }
      const reason = networkReason(error, init.headers?.['Authorization'])
      throw new KsefApiError(`${label} failed: ${reason}`, {
        detailCode: 'NETWORK',
        context: { ...context },
      })
    } finally {
      clearTimeout(timer)
    }
  }
}
