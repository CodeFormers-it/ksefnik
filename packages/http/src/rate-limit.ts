import { KsefRateLimitError } from './errors.js'

export interface RateLimit {
  perSecond: number
  perMinute?: number
  perHour?: number
}

/**
 * Published limits, counted by KSeF per login context and IP address in sliding
 * windows. Group names follow the API contract.
 */
export const RATE_LIMITS = {
  anonymous: { perSecond: 60 },
  invoiceMetadata: { perSecond: 8, perMinute: 16, perHour: 20 },
  invoiceExport: { perSecond: 8, perMinute: 16, perHour: 20 },
  invoiceExportStatus: { perSecond: 10, perMinute: 60, perHour: 600 },
  invoiceDownload: { perSecond: 8, perMinute: 16, perHour: 64 },
  onlineSession: { perSecond: 10, perMinute: 30, perHour: 120 },
  invoiceSend: { perSecond: 10, perMinute: 30, perHour: 180 },
  onlineSessionClose: { perSecond: 20, perMinute: 60, perHour: 240 },
  invoiceStatus: { perSecond: 30, perMinute: 120, perHour: 1200 },
  sessionInvoiceList: { perSecond: 10, perMinute: 20, perHour: 200 },
  sessionMisc: { perSecond: 10, perMinute: 120, perHour: 1200 },
  other: { perSecond: 10, perMinute: 30, perHour: 120 },
} as const satisfies Record<string, RateLimit>

export type RateLimitGroup = keyof typeof RATE_LIMITS

interface Window {
  ms: number
  limit: number
  label: string
}

interface Call {
  /** Completion time. Undefined while running: KSeF may count it at any moment until then. */
  at?: number
}

interface GroupState {
  windows: Window[]
  calls: Call[]
  blockedUntil: number
}

const HOUR_MS = 3_600_000

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function windowsOf(limit: RateLimit): Window[] {
  const windows = [{ ms: 1000, limit: limit.perSecond, label: 'second' }]
  if (limit.perMinute) windows.push({ ms: 60_000, limit: limit.perMinute, label: 'minute' })
  if (limit.perHour) windows.push({ ms: HOUR_MS, limit: limit.perHour, label: 'hour' })
  return windows
}

/** Delays calls so that they stay within the KSeF limits of their group. */
export class RateLimiter {
  private readonly groups = new Map<RateLimitGroup, GroupState>()

  constructor(
    private readonly maxWaitMs: number,
    private readonly overrides: Partial<Record<RateLimitGroup, RateLimit>> = {},
  ) {}

  /** Runs `call` when the limits allow it. Throws when that takes longer than `maxWaitMs`. */
  async run<T>(group: RateLimitGroup, call: () => Promise<T>): Promise<T> {
    const state = this.state(group)
    const entry = await this.takeSlot(group, state)
    try {
      return await call()
    } catch (error) {
      if (error instanceof KsefRateLimitError) {
        // Asking again during the block makes KSeF extend it.
        state.blockedUntil = Date.now() + error.retryAfter * 1000
      }
      throw error
    } finally {
      entry.at = Date.now()
    }
  }

  private state(group: RateLimitGroup): GroupState {
    let state = this.groups.get(group)
    if (!state) {
      const windows = windowsOf(this.overrides[group] ?? RATE_LIMITS[group])
      state = { windows, calls: [], blockedUntil: 0 }
      this.groups.set(group, state)
    }
    return state
  }

  /** Checks and registers in one go, or concurrent callers would share a slot. */
  private async takeSlot(group: RateLimitGroup, state: GroupState): Promise<Call> {
    const deadline = Date.now() + this.maxWaitMs
    for (;;) {
      const now = Date.now()
      const { until, reason } = nextSlot(state, now)
      if (until <= now) {
        const entry: Call = {}
        state.calls.push(entry)
        return entry
      }
      if (until > deadline) {
        const seconds = Math.ceil((until - now) / 1000)
        throw new KsefRateLimitError(
          `KSeF request limit reached for ${group} (${reason}). Retry in ${seconds} s.`,
          seconds,
          { context: { group } },
        )
      }
      await sleep(until - now)
    }
  }
}

function nextSlot(state: GroupState, now: number): { until: number; reason: string } {
  const slot = { until: state.blockedUntil, reason: 'blocked by KSeF' }
  state.calls = state.calls.filter((call) => call.at === undefined || call.at + HOUR_MS > now)
  const times = state.calls.map((call) => call.at ?? now).sort((a, b) => b - a)
  for (const window of state.windows) {
    // The window has room again once its limit-th most recent call leaves it.
    const oldest = times[window.limit - 1]
    if (oldest !== undefined && oldest + window.ms > slot.until) {
      slot.until = oldest + window.ms
      slot.reason = `${window.limit} per ${window.label}`
    }
  }
  return slot
}
