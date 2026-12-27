import { KsefApiError, KsefRateLimitError } from './errors.js'
import { sleep } from './rate-limit.js'

export interface HttpRetryOptions {
  /** Attempts per request, including the first one. Default 3. */
  maxAttempts?: number
  /** First delay after a network error, timeout or 5xx; doubles every time. Default 1 s. */
  baseDelayMs?: number
  /** Default 10 s. */
  maxDelayMs?: number
  /**
   * Longest wait for a KSeF request limit, both announced in `Retry-After` and
   * predicted by the client. A longer one throws `KsefRateLimitError` at once.
   * Default 60 s, enough to sit out every per-minute limit.
   */
  maxRetryAfterMs?: number
}

export const DEFAULT_MAX_RETRY_AFTER_MS = 60_000

/** Network error, timeout or 5xx: the request may succeed later, and may have been executed. */
export function isTransient(error: unknown): boolean {
  if (!(error instanceof KsefApiError)) return false
  if (error.statusCode !== undefined) return error.statusCode >= 500
  return error.detailCode === 'NETWORK' || error.detailCode === 'TIMEOUT'
}

/**
 * Repeats one request. Wrap single requests, not loops: repeating a finished
 * page costs a call from an hourly limit of 20.
 *
 * `repeatable: false` is for requests that must not run twice. They are still
 * repeated after a 429, because KSeF refuses those before processing them.
 */
export async function withHttpRetry<T>(
  request: () => Promise<T>,
  opts: HttpRetryOptions & { repeatable?: boolean } = {},
): Promise<T> {
  const {
    maxAttempts = 3,
    baseDelayMs = 1000,
    maxDelayMs = 10_000,
    maxRetryAfterMs = DEFAULT_MAX_RETRY_AFTER_MS,
    repeatable = true,
  } = opts

  for (let attempt = 1; ; attempt++) {
    try {
      return await request()
    } catch (error) {
      if (attempt >= maxAttempts) throw error
      if (error instanceof KsefRateLimitError) {
        const waitMs = error.retryAfter * 1000
        if (waitMs > maxRetryAfterMs) throw error
        await sleep(waitMs)
      } else if (isTransient(error) && repeatable) {
        const jitter = 1 + Math.random() * 0.1
        await sleep(Math.min(baseDelayMs * 2 ** (attempt - 1) * jitter, maxDelayMs))
      } else {
        throw error
      }
    }
  }
}

/** Repeats `check` with growing delays until it returns a value. Undefined after `timeoutMs`. */
export async function poll<T>(
  check: () => Promise<T | undefined>,
  timeoutMs: number,
): Promise<T | undefined> {
  const deadline = Date.now() + timeoutMs
  for (let delayMs = 500; ; delayMs = Math.min(delayMs * 1.5, 5000)) {
    const result = await check()
    if (result !== undefined) return result
    if (Date.now() + delayMs > deadline) return undefined
    await sleep(delayMs)
  }
}
