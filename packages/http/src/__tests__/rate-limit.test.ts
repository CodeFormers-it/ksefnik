import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { KsefRateLimitError } from '../errors.js'
import { RateLimiter } from '../rate-limit.js'
import { rejection, settle, useFakeClock } from './helpers/fake-ksef.js'

beforeEach(() => useFakeClock())
afterEach(() => vi.useRealTimers())

/** Runs calls one after another and returns the seconds at which they started. */
async function startTimes(limiter: RateLimiter, count: number): Promise<number[]> {
  const origin = Date.now()
  const times: number[] = []
  for (let i = 0; i < count; i++) {
    await settle(
      limiter.run('invoiceMetadata', async () => {
        times.push((Date.now() - origin) / 1000)
      }),
    )
  }
  return times
}

describe('RateLimiter', () => {
  it('keeps 8 per second and 16 per minute in sliding windows', async () => {
    const times = await startTimes(new RateLimiter(60_000), 18)
    for (const [windowSeconds, limit] of [
      [1, 8],
      [60, 16],
    ] as const) {
      for (let i = limit; i < times.length; i++) {
        expect(times[i]! - times[i - limit]!).toBeGreaterThanOrEqual(windowSeconds)
      }
    }
    expect(times[17]).toBeLessThan(63)
  })

  it('refuses the 21st metadata request within an hour, saying how long to wait', async () => {
    const limiter = new RateLimiter(60_000)
    await startTimes(limiter, 20)
    const call = vi.fn(async () => undefined)
    const error = await rejection<KsefRateLimitError>(limiter.run('invoiceMetadata', call))
    expect(error).toBeInstanceOf(KsefRateLimitError)
    expect(error.message).toContain('20 per hour')
    expect(error.retryAfter).toBeGreaterThan(3500)
    expect(error.retryAfter).toBeLessThanOrEqual(3600)
    expect(call).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(error.retryAfter * 1000)
    await settle(limiter.run('invoiceMetadata', call))
    expect(call).toHaveBeenCalledOnce()
  })

  it('counts concurrent calls', async () => {
    const limiter = new RateLimiter(60_000, { other: { perSecond: 2 } })
    const origin = Date.now()
    const times: number[] = []
    const call = async (): Promise<void> => {
      times.push(Date.now() - origin)
    }
    await settle(Promise.all([1, 2, 3, 4].map(() => limiter.run('other', call))))
    expect(times.slice(0, 2)).toEqual([0, 0])
    expect(times[2]).toBeGreaterThanOrEqual(1000)
  })

  it('counts a call from its end, because KSeF may have counted it that late', async () => {
    const limiter = new RateLimiter(60_000, { other: { perSecond: 1 } })
    const slow = limiter.run('other', () => new Promise((resolve) => setTimeout(resolve, 5000)))
    let startedAt = 0
    const next = limiter.run('other', async () => {
      startedAt = Date.now()
    })
    const origin = Date.now()
    await settle(Promise.all([slow, next]))
    expect(startedAt - origin).toBeGreaterThanOrEqual(6000)
  })

  it('leaves other groups alone', async () => {
    const limiter = new RateLimiter(0)
    await Promise.all(
      Array.from({ length: 8 }, () => limiter.run('invoiceMetadata', async () => 1)),
    )
    await expect(rejection(limiter.run('invoiceMetadata', async () => 1))).resolves.toBeInstanceOf(
      KsefRateLimitError,
    )
    await expect(limiter.run('invoiceExport', async () => 1)).resolves.toBe(1)
  })

  it('sends nothing more while KSeF blocks the group', async () => {
    const limiter = new RateLimiter(60_000)
    const refused = new KsefRateLimitError('limit', 300)
    await rejection<KsefRateLimitError>(limiter.run('other', () => Promise.reject(refused)))
    const call = vi.fn(async () => undefined)
    const error = await rejection<KsefRateLimitError>(limiter.run('other', call))
    expect(error.retryAfter).toBe(300)
    expect(call).not.toHaveBeenCalled()
  })
})
