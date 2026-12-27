import { describe, expect, it } from 'vitest'
import { splitRange, toDateRange } from '../date-range.js'

const DAY = 24 * 3_600_000

describe('toDateRange', () => {
  it.each([
    ['winter', '2026-01-15', '2026-01-15T00:00:00+01:00', '2026-01-15T23:59:59.9999999+01:00'],
    ['summer', '2026-07-15', '2026-07-15T00:00:00+02:00', '2026-07-15T23:59:59.9999999+02:00'],
    ['23-hour day', '2026-03-29', '2026-03-29T00:00:00+01:00', '2026-03-29T23:59:59.9999999+02:00'],
    ['25-hour day', '2026-10-25', '2026-10-25T00:00:00+02:00', '2026-10-25T23:59:59.9999999+01:00'],
  ])('covers a whole day in Poland: %s', (_, date, from, to) => {
    expect(toDateRange(date, date)).toEqual({ from, to })
  })

  it('keeps values that have a time and an offset', () => {
    const from = '2026-03-01T10:15:00.1234567+05:30'
    const to = '2026-03-02T00:00:00Z'
    expect(toDateRange(from, to)).toEqual({ from, to })
  })

  it.each([
    ['a day that does not exist', '2026-02-30', '2026-03-01'],
    ['a time without an offset', '2026-02-01T10:00:00', '2026-03-01'],
    ['another format', '01.02.2026', '2026-03-01'],
    ['an end before the start', '2026-03-02', '2026-03-01'],
  ])('rejects %s', (_, from, to) => {
    expect(() => toDateRange(from, to)).toThrow(
      expect.objectContaining({ detailCode: 'INVALID_DATE_RANGE' }),
    )
  })
})

describe('splitRange', () => {
  it('keeps exactly 100 days in one window', () => {
    const range = { from: '2026-01-01T00:00:00Z', to: '2026-04-11T00:00:00Z' }
    expect(Date.parse(range.to) - Date.parse(range.from)).toBe(100 * DAY)
    expect(splitRange(toDateRange('2026-01-01', '2026-04-10'))).toHaveLength(1)
  })

  it('splits a year into adjacent windows of at most 100 days', () => {
    const range = toDateRange('2026-01-01', '2026-12-31')
    const windows = splitRange(range)
    expect(windows).toHaveLength(4)
    expect(windows[0]!.from).toBe(range.from)
    expect(windows.at(-1)!.to).toBe(range.to)
    for (const [index, window] of windows.entries()) {
      expect(Date.parse(window.to) - Date.parse(window.from)).toBeLessThanOrEqual(100 * DAY)
      if (index > 0) expect(window.from).toBe(windows[index - 1]!.to)
    }
  })
})
