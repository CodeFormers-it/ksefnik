import { XMLParser } from 'fast-xml-parser'
import { normalizeNrb, stableUuid } from '@ksefnik/shared'
import type { Invoice, LineItem } from '@ksefnik/shared'

const MAX_XML_CHARS = 5 * 1024 * 1024
const REPEATED = new Set([
  'FaWiersz',
  'RachunekBankowy',
  'RachunekBankowyFaktora',
  'TerminPlatnosci',
  'DaneFaKorygowanej',
  'Podmiot3',
])

export interface FaInvoice {
  /** `kodSystemowy` of the form, e.g. `FA (3)`. */
  formCode: string
  schemaVersion: string
  invoiceNumber: string
  issueDate: string
  salesDate?: string
  /** `VAT`, `KOR`, `ZAL`, `ROZ`, `UPR`, `KOR_ZAL`, `KOR_ROZ`. */
  kind?: string
  sellerNip: string
  sellerName?: string
  buyerNip?: string
  buyerName?: string
  currency: string
  grossAmount: number
  netAmount: number
  vatAmount: number
  correctedInvoices: Array<{ invoiceNumber: string; ksefReference?: string }>
  splitPayment: boolean
  paid: boolean
  dueDate?: string
  /** Seller accounts in document order; 26-digit NRB when Polish. */
  paymentAccounts: string[]
  /** Accounts of a factor who bought the claim; then the seller must not be paid. */
  factorAccounts: string[]
  paymentLink?: string
  /** Parties besides the seller and the buyer. */
  otherParties: string[]
  lineItems: LineItem[]
}

export type Node = Record<string, unknown>

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@',
  parseTagValue: false,
  parseAttributeValue: false,
  removeNSPrefix: true,
  // Also turns on numeric references: `&#75;OR` is `KOR` to every other reader.
  htmlEntities: true,
  isArray: (name) => REPEATED.has(name),
})

function child(node: Node | undefined, key: string): Node | undefined {
  const value = node?.[key]
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Node)
    : undefined
}

function children(node: Node | undefined, key: string): Node[] {
  const value = node?.[key]
  return Array.isArray(value)
    ? value.filter((v): v is Node => v !== null && typeof v === 'object')
    : []
}

function text(node: Node | undefined, key: string): string | undefined {
  const value = node?.[key]
  const raw = value !== null && typeof value === 'object' ? (value as Node)['#text'] : value
  return typeof raw === 'string' && raw !== '' ? raw : undefined
}

/** Decimal string to minor units, without going through binary fractions. */
function minorUnits(value: string | undefined): number | undefined {
  if (value === undefined) return undefined
  const match = /^([+-]?)(\d+)(?:[.,](\d+))?$/.exec(value.replace(/\s/g, ''))
  if (!match) return undefined
  const [, sign, whole, fraction = ''] = match
  const padded = fraction.padEnd(3, '0')
  const amount = Number(whole) * 100 + Number(padded.slice(0, 2)) + (padded[2]! >= '5' ? 1 : 0)
  return sign === '-' && amount !== 0 ? -amount : amount
}

function sumFields(fa: Node, pattern: RegExp): number {
  let sum = 0
  for (const key of Object.keys(fa)) {
    if (pattern.test(key)) sum += minorUnits(text(fa, key)) ?? 0
  }
  return sum
}

function partyName(identity: Node | undefined): string | undefined {
  const name = text(identity, 'Nazwa')
  if (name) return name
  const person = [text(identity, 'ImiePierwsze'), text(identity, 'Nazwisko')].filter(Boolean)
  return person.length > 0 ? person.join(' ') : undefined
}

function nipOf(identity: Node | undefined): string | undefined {
  const digits = text(identity, 'NIP')?.replace(/\D/g, '')
  return digits && digits.length === 10 ? digits : undefined
}

function lineItem(row: Node, index: number): LineItem {
  const rate = text(row, 'P_12')
  const quantity = text(row, 'P_8B')
  return {
    lineNumber: Number(text(row, 'NrWierszaFa') ?? index + 1),
    description: text(row, 'P_7') ?? '-',
    unit: text(row, 'P_8A'),
    quantity: quantity === undefined ? undefined : Number(quantity),
    unitNetPrice: minorUnits(text(row, 'P_9A')),
    netAmount: minorUnits(text(row, 'P_11')),
    grossAmount: minorUnits(text(row, 'P_11A')),
    vatRate: rate !== undefined && /^\d+$/.test(rate) ? Number(rate) : undefined,
  }
}

function accounts(payment: Node | undefined, key: string): string[] {
  return children(payment, key)
    .map((account) => text(account, 'NrRB'))
    .filter((account): account is string => account !== undefined)
    .map((account) => normalizeNrb(account) ?? account.replace(/\s/g, ''))
}

/** A DOCTYPE stands before the root element; anywhere else it is just text. */
function hasDoctype(xml: string): boolean {
  let position = 0
  for (;;) {
    while (/[\s\uFEFF]/.test(xml.charAt(position))) position++
    const end = xml.startsWith('<?', position)
      ? xml.indexOf('?>', position) + 2
      : xml.startsWith('<!--', position)
        ? xml.indexOf('-->', position + 4) + 3
        : 0
    if (end <= position) return /^<!DOCTYPE/i.test(xml.slice(position, position + 9))
    position = end
  }
}

/** Parses the document into nested objects; attributes start with `@`. */
export function readFaTree(xml: string): Node {
  if (xml.length > MAX_XML_CHARS) {
    throw new Error(`Invoice XML exceeds the ${MAX_XML_CHARS} character limit (${xml.length})`)
  }
  if (hasDoctype(xml)) throw new Error('Invoice XML must not contain a DOCTYPE')
  return parser.parse(xml.replace(/^\uFEFF/, '')) as Node
}

/** Reads an FA(2)/FA(3) structured invoice. Throws on anything else. */
export function parseFaXml(xml: string): FaInvoice {
  const root = child(readFaTree(xml), 'Faktura')
  const fa = child(root, 'Fa')
  if (!root || !fa) throw new Error('Invalid invoice XML: missing Faktura/Fa element')

  const invoiceNumber = text(fa, 'P_2')
  const issueDate = text(fa, 'P_1')
  const grossAmount = minorUnits(text(fa, 'P_15'))
  const currency = text(fa, 'KodWaluty')
  const seller = child(child(root, 'Podmiot1'), 'DaneIdentyfikacyjne')
  const buyer = child(child(root, 'Podmiot2'), 'DaneIdentyfikacyjne')
  const sellerNip = nipOf(seller)
  if (!invoiceNumber || !issueDate || !currency || !sellerNip || grossAmount === undefined) {
    throw new Error('Invalid invoice XML: P_1, P_2, P_15, KodWaluty and seller NIP are required')
  }

  const form = child(child(root, 'Naglowek'), 'KodFormularza')
  const payment = child(fa, 'Platnosc')
  const dueDates = children(payment, 'TerminPlatnosci')
    .map((term) => text(term, 'Termin'))
    .filter((date): date is string => date !== undefined)
    .sort()

  return {
    formCode: text(form, '@kodSystemowy') ?? '',
    schemaVersion: text(form, '@wersjaSchemy') ?? '',
    invoiceNumber,
    issueDate,
    salesDate: text(fa, 'P_6'),
    kind: text(fa, 'RodzajFaktury'),
    sellerNip,
    sellerName: partyName(seller),
    buyerNip: nipOf(buyer),
    buyerName: partyName(buyer),
    currency,
    grossAmount,
    netAmount: sumFields(fa, /^P_13_/),
    // P_14_1W and similar repeat the VAT converted to PLN.
    vatAmount: sumFields(fa, /^P_14_\d+$/),
    correctedInvoices: children(fa, 'DaneFaKorygowanej').map((ref) => ({
      invoiceNumber: text(ref, 'NrFaKorygowanej') ?? '',
      ksefReference: text(ref, 'NrKSeFFaKorygowanej'),
    })),
    splitPayment: text(child(fa, 'Adnotacje'), 'P_18A') === '1',
    paid: text(payment, 'Zaplacono') === '1',
    dueDate: dueDates.at(-1),
    paymentAccounts: accounts(payment, 'RachunekBankowy'),
    factorAccounts: accounts(payment, 'RachunekBankowyFaktora'),
    paymentLink: text(payment, 'LinkDoPlatnosci'),
    otherParties: children(root, 'Podmiot3').map((party) => {
      const identity = child(party, 'DaneIdentyfikacyjne')
      const nip = nipOf(identity)
      return `${partyName(identity) ?? '-'}${nip ? ` (NIP ${nip})` : ''}`
    }),
    lineItems: children(fa, 'FaWiersz').map(lineItem),
  }
}

function documentFields(fa: FaInvoice, xml: string) {
  return {
    netAmount: fa.netAmount,
    vatAmount: fa.vatAmount,
    salesDate: fa.salesDate,
    dueDate: fa.dueDate,
    paymentAccount: fa.paymentAccounts[0],
    splitPayment: fa.splitPayment,
    paid: fa.paid,
    lineItems: fa.lineItems,
    rawXml: xml,
  } satisfies Partial<Invoice>
}

/**
 * Completes KSeF metadata with what only the document itself contains. PEF and
 * FA_RR documents, and any that cannot be read, keep metadata only, so that one
 * odd document does not block the others. They have `rawXml` but no `lineItems`.
 */
export function applyFaXml(invoice: Invoice, xml: string): Invoice {
  try {
    return { ...invoice, ...documentFields(parseFaXml(xml), xml) }
  } catch {
    return { ...invoice, rawXml: xml }
  }
}

/** Builds an invoice from a local FA document that has no KSeF number yet. */
export function invoiceFromFaXml(xml: string): Invoice {
  const fa = parseFaXml(xml)
  return {
    id: stableUuid(`fa:${fa.sellerNip}:${fa.invoiceNumber}`),
    invoiceNumber: fa.invoiceNumber,
    sellerNIP: fa.sellerNip,
    sellerName: fa.sellerName,
    buyerNIP: fa.buyerNip,
    buyerName: fa.buyerName,
    grossAmount: fa.grossAmount,
    currency: fa.currency,
    issueDate: fa.issueDate,
    invoiceType: fa.kind,
    createdAt: new Date().toISOString(),
    ...documentFields(fa, xml),
  }
}
