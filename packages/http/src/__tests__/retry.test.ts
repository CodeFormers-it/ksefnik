import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { KsefApiError, KsefAuthError, KsefRateLimitError } from '../errors.js'
import { poll, withHttpRetry } from '../retry.js'
import { rejection, settle, useFakeClock } from './helpers/fake-ksef.js'

beforeEach(() => useFakeClock())
afterEach(() => vi.useRealTimers())

function failing(times: number, error: Error) {
  let calls = 0
  return vi.fn(async () => {
    if (++calls <= times) throw error
    return 'ok'
  })
}

describe('withHttpRetry', () => {
  it.each([
    ['5xx', new KsefApiError('boom', { statusCode: 503 })],
    ['network error', new KsefApiError('reset', { detailCode: 'NETWORK' })],
    ['timeout', new KsefApiError('slow', { detailCode: 'TIMEOUT' })],
  ])('repeats after a %s', async (_, error) => {
    const request = failing(2, error)
    await expect(settle(withHttpRetry(request))).resolves.toBe('ok')
    expect(request).toHaveBeenCalledTimes(3)
  })

  it.each([
    ['4xx', new KsefApiError('bad', { statusCode: 400 })],
    ['401', new KsefAuthError('no', { statusCode: 401 })],
    ['a finished operation', new KsefApiError('no', { detailCode: 'QUERY_TRUNCATED' })],
    ['a bug', new TypeError('oops')],
  ])('does not repeat after %s', async (_, error) => {
    const request = failing(1, error)
    expect(await rejection(withHttpRetry(request))).toBe(error)
    expect(request).toHaveBeenCalledTimes(1)
  })

  it('gives up after maxAttempts', async () => {
    const request = failing(9, new KsefApiError('boom', { statusCode: 500 }))
    await rejection(withHttpRetry(request, { maxAttempts: 2 }))
    expect(request).toHaveBeenCalledTimes(2)
  })

  it('waits as long as Retry-After says', async () => {
    const started = Date.now()
    const request = failing(1, new KsefRateLimitError('limit', 30))
    await settle(withHttpRetry(request))
    expect(Date.now() - started).toBeGreaterThanOrEqual(30_000)
  })

  it('throws at once when Retry-After is longer than allowed', async () => {
    const started = Date.now()
    const error = new KsefRateLimitError('limit', 61)
    const request = failing(1, error)
    expect(await rejection(withHttpRetry(request, { maxRetryAfterMs: 60_000 }))).toBe(error)
    expect(request).toHaveBeenCalledTimes(1)
    expect(Date.now() - started).toBeLessThan(1000)
  })

  it('repeats a non-repeatable request only after a 429', async () => {
    const limited = failing(1, new KsefRateLimitError('limit', 1))
    await settle(withHttpRetry(limited, { repeatable: false }))
    expect(limited).toHaveBeenCalledTimes(2)

    const broken = failing(1, new KsefApiError('reset', { detailCode: 'NETWORK' }))
    await rejection(withHttpRetry(broken, { repeatable: false }))
    expect(broken).toHaveBeenCalledTimes(1)
  })
})

describe('poll', () => {
  it('returns the first value', async () => {
    let calls = 0
    await expect(
      settle(poll(async () => (++calls === 4 ? calls : undefined), 60_000)),
    ).resolves.toBe(4)
  })

  it('returns undefined after the timeout', async () => {
    const started = Date.now()
    await expect(settle(poll(async () => undefined, 10_000))).resolves.toBeUndefined()
    expect(Date.now() - started).toBeLessThanOrEqual(10_250)
  })
})
