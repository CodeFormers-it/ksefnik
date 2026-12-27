/** Separators that banks and people swap for one another. */
const SEPARATOR = '[/\\\\_.-]'
const PREFIXES = new Set([
  'F',
  'FA',
  'FV',
  'FVS',
  'FAKTURA',
  'FAKTURY',
  'NR',
  'NUMER',
  'INV',
  'TXT',
])
const DROPPABLE_PREFIXES = new Set(['F', 'FA', 'FV', 'FVS'])

const isAlphanumeric = (char: string | undefined): boolean =>
  char !== undefined && /[\p{L}\d]/u.test(char)
const isSeparator = (char: string | undefined): boolean =>
  char !== undefined && /[/\\_.-]/.test(char)

function endsWithPrefix(text: string, end: number): boolean {
  const letters = /(?<![\p{L}\d])\p{L}+$/u.exec(text.slice(Math.max(0, end - 10), end))?.[0]
  return letters !== undefined && PREFIXES.has(letters)
}

/** `1/01/2027` must not be found inside `11/01/2027` or `K/1/01/2027`. */
function startsAtBoundary(text: string, start: number): boolean {
  const before = text[start - 1]
  if (before === undefined) return true
  if (isAlphanumeric(before)) return endsWithPrefix(text, start)
  if (!isSeparator(before) || !isAlphanumeric(text[start - 2])) return true
  if (/\d/.test(text[start - 2]!)) return false
  return before === '.' || endsWithPrefix(text, start - 1)
}

function endsAtBoundary(text: string, end: number): boolean {
  const after = text[end]
  if (isAlphanumeric(after)) return false
  if (!isSeparator(after) || !isAlphanumeric(text[end + 1])) return true
  if (after === '.') return !/\d/.test(text[end + 1]!)
  return /^\/\s*TXT\s*\//.test(text.slice(end, end + 12))
}

function occursIn(pattern: RegExp, text: string): boolean {
  for (const match of text.matchAll(pattern)) {
    if (
      startsAtBoundary(text, match.index) &&
      endsAtBoundary(text, match.index + match[0].length)
    ) {
      return true
    }
  }
  return false
}

export interface InvoiceNumber {
  /** Same for numbers that differ only in separators, spacing, prefix, suffix or month zeros. */
  canonical: string
  /** Too short to identify an invoice without further evidence. */
  weak: boolean
  /** Written as on the invoice; spacing and the kind of separator may differ. */
  isIn(title: Title): boolean
  /** Also accepts broken words, `1/1/2027` for `1/01/2027`, a missing `FV` or office suffix. */
  isLooselyIn(title: Title): boolean
  /** The title has a number built like this one, such as the invoice of another month. */
  hasSiblingIn(title: Title): boolean
}

export interface Title {
  text: string
  /** Without spaces, for a quick check before the pattern is tried. */
  compact: string
}

export function normalizeTitle(title: string): Title {
  const text = title.toUpperCase()
  return { text, compact: text.replace(/\s+/g, '') }
}

const MAX_SERIES_SEGMENTS = 8

/**
 * Matches numbers with the same letters and separators and similar digits.
 * Undefined when that shape is too common: `12/2027` may be just a month.
 */
function seriesPattern(invoiceNumber: string, segments: readonly string[]): RegExp | undefined {
  const digits = segments.map((segment) => /\d+/.exec(segment)?.[0].length ?? 0)
  if (segments.length < 2 || segments.length > MAX_SERIES_SEGMENTS) return undefined
  if (segments.length === 2 && Math.max(...digits) < 5) return undefined
  // Digit groups are always kept apart by a mandatory character. Were it optional,
  // a crafted number would make the pattern try every split of a long digit run.
  const source = invoiceNumber
    .trim()
    .toUpperCase()
    .replace(/\d+|\s+|[^\p{L}\d\s]/gu, (part) => {
      if (/^\s/.test(part)) return '\\s'
      // Banks turn separators into spaces.
      if (!/^\d/.test(part)) return `[\\${part}\\s]`
      return part.length < 4 ? `\\d{1,${part.length + 1}}` : `\\d{${part.length}}`
    })
  return new RegExp(source, 'g')
}

export function parseInvoiceNumber(invoiceNumber: string): InvoiceNumber {
  const segments = invoiceNumber.toUpperCase().match(/[\p{L}\d]+/gu) ?? []
  const isYear = (segment: string | undefined): boolean => /^20\d\d$/.test(segment ?? '')
  const isMonth = (index: number): boolean =>
    /^(?:0?[1-9]|1[0-2])$/.test(segments[index]!) &&
    (isYear(segments[index + 1]) || isYear(segments[index - 1]))

  const loose = segments.map((segment, index) => ({
    text: isMonth(index) ? segment.replace(/^0/, '') : segment,
    month: isMonth(index),
  }))
  if (loose.length > 2 && DROPPABLE_PREFIXES.has(loose[0]!.text)) loose.shift()
  // `400/10/2027/ADM` is often quoted as `400/10/2027`.
  if (loose.length > 3 && /^\p{L}+$/u.test(loose.at(-1)!.text)) loose.pop()

  const compact = segments.join('')
  const strictPattern = new RegExp(segments.join(`\\s*(?:${SEPARATOR}\\s*)*`), 'gu')
  const loosePattern = new RegExp(
    loose
      .map(({ text, month }) => (month ? '(?:0\\s?)?' : '') + [...text].join('\\s?'))
      .join(`(?:\\s|${SEPARATOR})+`),
    'gu',
  )
  const usable = /\d/.test(compact)
  const series = seriesPattern(invoiceNumber, segments)
  return {
    canonical: loose.map(({ text }) => text).join('/'),
    weak: !usable || compact.length < 4,
    isIn: (title) =>
      usable &&
      segments.every((segment) => title.text.includes(segment)) &&
      occursIn(strictPattern, title.text),
    isLooselyIn: (title) =>
      usable &&
      loose.every(({ text }) => title.compact.includes(text)) &&
      occursIn(loosePattern, title.text),
    hasSiblingIn: (title) => series !== undefined && occursIn(series, title.text),
  }
}
