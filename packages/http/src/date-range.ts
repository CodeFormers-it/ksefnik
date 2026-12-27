import { KsefApiError } from './errors.js'

export interface DateRange {
  /** ISO 8601 with an offset, inclusive. */
  from: string
  /** ISO 8601 with an offset, inclusive. */
  to: string
}

const DATE = /^\d{4}-\d{2}-\d{2}$/
const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/

/** KSeF refuses more than 100 days. The last millisecond allows for finer digits in `to`. */
const MAX_WINDOW_MS = 100 * 24 * 3_600_000 - 1

const warsawOffset = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Europe/Warsaw',
  timeZoneName: 'longOffset',
})

function invalid(message: string): KsefApiError {
  return new KsefApiError(message, { detailCode: 'INVALID_DATE_RANGE' })
}

/** Adds the offset that Poland has at the given local time (`YYYY-MM-DDTHH:mm:ss`). */
function withWarsawOffset(local: string): string {
  const found = ['+01:00', '+02:00'].find((offset) => {
    const zone = warsawOffset.formatToParts(new Date(local + offset))
    return zone.some((part) => part.type === 'timeZoneName' && part.value === `GMT${offset}`)
  })
  if (!found) throw invalid(`Cannot place ${local} in the Europe/Warsaw time zone`)
  return local + found
}

/** First instant of a day in Poland. */
export function startOfDay(date: string): string {
  const time = Date.parse(`${date}T00:00:00Z`)
  if (Number.isNaN(time) || new Date(time).toISOString().slice(0, 10) !== date) {
    throw invalid(`Invalid date: ${date}`)
  }
  return withWarsawOffset(`${date}T00:00:00`)
}

/** Last instant of a day in Poland, at the 100 ns resolution KSeF works with. */
function endOfDay(date: string): string {
  startOfDay(date)
  return withWarsawOffset(`${date}T23:59:59.9999999`)
}

function bound(value: string, ofDate: (date: string) => string): string {
  if (DATE.test(value)) return ofDate(value)
  if (DATE_TIME.test(value) && !Number.isNaN(Date.parse(value))) return value
  throw invalid(`Invalid date: ${value}. Expected YYYY-MM-DD or ISO 8601 with an offset`)
}

/** Dates cover whole days in Poland. Values with a time and an offset stay as they are. */
export function toDateRange(from: string, to: string): DateRange {
  const range = { from: bound(from, startOfDay), to: bound(to, endOfDay) }
  if (Date.parse(range.from) > Date.parse(range.to)) {
    throw invalid(`Date range ends before it starts: ${from} - ${to}`)
  }
  return range
}

/**
 * Splits a range into windows KSeF accepts. Neighbours share their boundary, so
 * no instant is left out; the caller drops what appears twice.
 */
export function splitRange({ from, to }: DateRange): DateRange[] {
  const windows: DateRange[] = []
  const end = Date.parse(to)
  let start = from
  let next = Date.parse(from) + MAX_WINDOW_MS
  while (next < end) {
    const boundary = new Date(next).toISOString()
    windows.push({ from: start, to: boundary })
    start = boundary
    next += MAX_WINDOW_MS
  }
  windows.push({ from: start, to })
  return windows
}
