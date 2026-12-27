import { isValidNrb, normalizeNrb } from '@ksefnik/shared'
import { parseFaXml, readFaTree } from './parser.js'
import type { FaInvoice } from './parser.js'

export interface InvoiceDescription {
  invoice: FaInvoice
  /** Plain Polish sentences for the person who decides about sending. */
  lines: string[]
  /** Things worth a second look; sending is still possible. */
  warnings: string[]
}

const KIND: Record<string, string> = {
  VAT: 'Faktura',
  KOR: 'Faktura korygująca',
  ZAL: 'Faktura zaliczkowa',
  ROZ: 'Faktura rozliczeniowa',
  UPR: 'Faktura uproszczona',
  KOR_ZAL: 'Korekta faktury zaliczkowej',
  KOR_ROZ: 'Korekta faktury rozliczeniowej',
}

/** `123456` -> `1 234,56` */
export function formatMinorUnits(amount: number): string {
  const digits = Math.abs(amount).toString().padStart(3, '0')
  const whole = digits.slice(0, -2).replace(/\B(?=(\d{3})+$)/g, ' ')
  return `${amount < 0 ? '-' : ''}${whole},${digits.slice(-2)}`
}

/**
 * Text from invoices and banks made safe to show to a person. Terminal escape
 * codes and direction overrides could make it look like something else.
 */
export function printableText(text: string): string {
  return text.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ').replace(/\p{Cf}/gu, '')
}

/** Everything a reader of the document could see, attributes excluded. */
function* textsOf(value: unknown): Generator<string> {
  if (typeof value === 'string') yield value
  else if (Array.isArray(value)) for (const item of value) yield* textsOf(item)
  else if (value !== null && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) if (!key.startsWith('@')) yield* textsOf(item)
  }
}

const ACCOUNT_IN_TEXT = /(?<![\dA-Z])(?:PL ?)?\d{2}(?: ?\d{4}){6}(?!\d)/g
const LINK_IN_TEXT = /(?:https?:\/\/|www\.)[^\s<>"]+/gi
const MAX_ITEMS = 30

/** Accounts and links hidden in free text, such as notes and the footer. */
function hiddenPaymentDetails(xml: string, invoice: FaInvoice): string[] {
  const shown = new Set([...invoice.paymentAccounts, ...invoice.factorAccounts])
  const found = new Set<string>()
  for (const text of textsOf(readFaTree(xml))) {
    for (const [account] of text.matchAll(ACCOUNT_IN_TEXT)) {
      const nrb = normalizeNrb(account)
      if (nrb && isValidNrb(nrb) && !shown.has(nrb)) {
        found.add(`W treści jest rachunek spoza danych do płatności: ${nrb}`)
      }
    }
    for (const [link] of text.matchAll(LINK_IN_TEXT)) {
      if (link !== invoice.paymentLink) found.add(`W treści jest link: ${link}`)
    }
  }
  return [...found]
}

/** Explains what an invoice says, so nobody has to approve raw XML. */
export function describeInvoice(xml: string, today: string): InvoiceDescription {
  // The description reads UTF-8. Another declared encoding could change the meaning.
  const encoding = /^\uFEFF?<\?xml[^>]*?encoding\s*=\s*["']([^"']*)["']/i.exec(xml)?.[1]
  if (encoding !== undefined && encoding.toUpperCase() !== 'UTF-8') {
    throw new Error(`Invoice XML must be encoded in UTF-8, not ${encoding}`)
  }
  const invoice = parseFaXml(xml)
  const money = (amount: number): string => `${formatMinorUnits(amount)} ${invoice.currency}`
  const kind = KIND[invoice.kind ?? 'VAT']

  const lines = [
    `${kind ?? 'Faktura'} nr ${invoice.invoiceNumber} z dnia ${invoice.issueDate}`,
    `Sprzedawca: ${invoice.sellerName ?? '-'} (NIP ${invoice.sellerNip})`,
    `Nabywca: ${invoice.buyerName ?? '-'}${invoice.buyerNip ? ` (NIP ${invoice.buyerNip})` : ''}`,
    ...invoice.otherParties.map((party) => `Dodatkowy podmiot: ${party}`),
    `Do zapłaty: ${money(invoice.grossAmount)} (netto ${money(invoice.netAmount)}, VAT ${money(invoice.vatAmount)})`,
    invoice.paid ? 'Oznaczona jako zapłacona' : `Termin płatności: ${invoice.dueDate ?? 'brak'}`,
    ...invoice.paymentAccounts.map((account) => `Rachunek: ${account}`),
    ...invoice.factorAccounts.map((account) => `Rachunek faktora: ${account}`),
  ]
  if (invoice.paymentLink) lines.push(`Link do płatności: ${invoice.paymentLink}`)
  if (invoice.splitPayment) lines.push('Mechanizm podzielonej płatności: tak')
  for (const { description, netAmount, grossAmount } of invoice.lineItems.slice(0, MAX_ITEMS)) {
    const amount =
      netAmount !== undefined
        ? `, netto ${money(netAmount)}`
        : grossAmount !== undefined
          ? `, brutto ${money(grossAmount)}`
          : ''
    lines.push(`Pozycja: ${description}${amount}`)
  }
  for (const ref of invoice.correctedInvoices) {
    lines.push(`Koryguje fakturę ${ref.invoiceNumber || ref.ksefReference || 'bez numeru'}`)
  }

  const warnings: string[] = []
  if (!kind) warnings.push(`Nieznany rodzaj faktury: ${invoice.kind}`)
  if (invoice.issueDate !== today) {
    warnings.push(`Data wystawienia ${invoice.issueDate} jest inna niż dzisiejsza (${today})`)
  }
  if (invoice.netAmount + invoice.vatAmount !== invoice.grossAmount) {
    warnings.push('Suma netto i VAT różni się od kwoty do zapłaty')
  }
  if (!invoice.buyerNip) warnings.push('Faktura nie zawiera polskiego NIP nabywcy')
  if (invoice.buyerNip === invoice.sellerNip) warnings.push('Sprzedawca i nabywca to ta sama firma')
  const accounts = [...invoice.paymentAccounts, ...invoice.factorAccounts]
  if (!invoice.paid && accounts.length === 0) warnings.push('Brak rachunku bankowego')
  if (accounts.length > 1) warnings.push(`Faktura podaje ${accounts.length} rachunki do zapłaty`)
  for (const nrb of accounts) {
    if (/^\d{26}$/.test(nrb) && !isValidNrb(nrb)) {
      warnings.push(`Rachunek ${nrb} ma błędną sumę kontrolną`)
    }
  }
  if (invoice.lineItems.length > MAX_ITEMS) {
    warnings.push(`Nie pokazano ${invoice.lineItems.length - MAX_ITEMS} pozycji`)
  }
  warnings.push(...hiddenPaymentDetails(xml, invoice))
  return { invoice, lines: lines.map(printableText), warnings: warnings.map(printableText) }
}
