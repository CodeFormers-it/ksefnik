import { isValidCollectiveIdentifier, isValidKsefNumber, isValidNIP } from '@ksefnik/shared'
import type { SplitPayment } from '@ksefnik/shared'
import { tryParseAmount } from './values.js'

/**
 * Hyphens are required: without them any longer digit string, such as an
 * account number, would be a candidate and an 8-bit checksum is too weak alone.
 */
const IDENTIFIER = /[1-9]\d{9}-(?:20\d{6}|IZ20\d{4})-[0-9A-F]{12}-[0-9A-F]{2}/g

export interface TitleIdentifiers {
  ksefReferences: string[]
  collectiveIdentifiers: string[]
}

/**
 * Finds KSeF numbers and collective identifiers, also when the bank broke them
 * with spaces, line ends or the `//` continuation mark of the Elixir format.
 */
export function extractIdentifiers(text: string): TitleIdentifiers {
  const ksefReferences = new Set<string>()
  const collectiveIdentifiers = new Set<string>()
  const compact = text
    .replace(/\s+|\|?\/\//g, '')
    .replace(/[\u2010-\u2015]/g, '-')
    .toUpperCase()
  for (const [candidate] of compact.matchAll(IDENTIFIER)) {
    if (!isValidNIP(candidate.slice(0, 10))) continue
    if (isValidKsefNumber(candidate)) ksefReferences.add(candidate)
    else if (isValidCollectiveIdentifier(candidate)) collectiveIdentifiers.add(candidate)
  }
  return {
    ksefReferences: [...ksefReferences],
    collectiveIdentifiers: [...collectiveIdentifiers],
  }
}

export function extractKsefNumbers(text: string): string[] {
  return extractIdentifiers(text).ksefReferences
}

export function extractCollectiveIdentifiers(text: string): string[] {
  return extractIdentifiers(text).collectiveIdentifiers
}

/** Rewrites identifiers that contain bank line breaks in their unbroken form. */
export function repairIdentifiers(text: string, identifiers: readonly string[]): string {
  let result = text
  for (const identifier of identifiers) {
    if (result.includes(identifier)) continue
    const broken = new RegExp([...identifier].join('(?:\\s|\\|?//)*'), 'i')
    result = result.replace(broken, identifier)
  }
  return result
}

const tag = (name: string): string => `/\\s*${[...name].join('\\s*')}\\s*/`
const SPLIT_PAYMENT = new RegExp(
  `${tag('VAT')}([\\d\\s.,]+)${tag('IDC')}([^/]*)${tag('INV')}(.*?)(?:${tag('TXT')}(.*))?$`,
  'is',
)

/** Reads `/VAT/…/IDC/…/INV/…/TXT/…`; `undefined` when the title is not a split payment. */
export function parseSplitPayment(title: string): SplitPayment | undefined {
  const match = SPLIT_PAYMENT.exec(title)
  if (!match) return undefined
  const vatAmount = tryParseAmount(match[1]!)
  if (vatAmount === undefined) return undefined
  const invoice = match[3]!.trim()
  const { ksefReferences, collectiveIdentifiers } = extractIdentifiers(invoice)
  const invoiceNumber = ksefReferences[0] ?? collectiveIdentifiers[0] ?? invoice
  const text = match[4]?.trim()
  return {
    vatAmount,
    nip: match[2]!.replace(/[\s-]/g, '').replace(/^PL(?=\d{10}$)/i, ''),
    ...(invoiceNumber ? { invoiceNumber } : {}),
    ...(text ? { text } : {}),
  }
}
