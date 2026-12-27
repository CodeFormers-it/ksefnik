import { BankParseError } from '@ksefnik/shared'

const DECIMAL = /^(\d+)(?:[.,](\d{1,2}))?$/
const GROUPED = [/^(\d{1,3}(?:\.\d{3})+)(?:,(\d{1,2}))?$/, /^(\d{1,3}(?:,\d{3})+)(?:\.(\d{1,2}))?$/]

/**
 * Reads an amount as integer minor units. Accepts spaces (also non-breaking),
 * apostrophes, dots or commas as thousands separators. Returns `undefined` when
 * the text is not an amount, or when `1.234` could mean two different numbers.
 */
export function tryParseAmount(text: string): number | undefined {
  const compact = text
    .replace(/[\s']/g, '')
    .replace(/^\u2212/, '-')
    .replace(/[A-Z]{3}$/, '')
  const sign = compact.startsWith('-') ? -1 : 1
  const digits = compact.replace(/^[+-]/, '')
  let match = DECIMAL.exec(digits)
  if (!match) {
    for (const pattern of GROUPED) match ??= pattern.exec(digits)
    // A single group without a decimal part reads as 1234 or as 1.234.
    if (match && match[2] === undefined && /^\d+[.,]\d{3}$/.test(digits)) return undefined
  }
  if (!match) return undefined
  const whole = Number(match[1]!.replace(/[.,]/g, ''))
  const amount = whole * 100 + Number((match[2] ?? '').padEnd(2, '0'))
  if (!Number.isSafeInteger(amount)) return undefined
  return amount === 0 ? 0 : sign * amount
}

export function isRealDate(iso: string): boolean {
  const date = new Date(`${iso}T00:00:00Z`)
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(iso)
}

/** Reads `YYYY-MM-DD`, `YYYYMMDD`, `DD-MM-YYYY` or `DD.MM.YYYY` as an ISO date. */
export function tryParseDate(text: string): string | undefined {
  const value = text.trim()
  let match = /^(\d{4})([-./]?)(\d{2})\2(\d{2})$/.exec(value)
  let iso = match ? `${match[1]}-${match[3]}-${match[4]}` : undefined
  if (!iso) {
    match = /^(\d{2})([-./])(\d{2})\2(\d{4})$/.exec(value)
    if (match) iso = `${match[4]}-${match[3]}-${match[1]}`
  }
  return iso && isRealDate(iso) ? iso : undefined
}

export function requireAmount(text: string, where: string): number {
  const amount = tryParseAmount(text)
  if (amount === undefined) throw new BankParseError(`${where}: unreadable amount`, { value: text })
  return amount
}

export function requireDate(text: string, where: string): string {
  const date = tryParseDate(text)
  if (date === undefined) throw new BankParseError(`${where}: unreadable date`, { value: text })
  return date
}
