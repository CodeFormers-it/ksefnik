import {
  KsefnikError,
  isValidCollectiveIdentifier,
  isValidKsefNumber,
  isValidNIP,
  isValidNrb,
  normalizeNrb,
} from '@ksefnik/shared'
import { encodeSingleByte } from '../bank/encoding.js'
import { isRealDate } from '../bank/values.js'

export interface PaymentOrder {
  /** Execution date, `YYYY-MM-DD`. */
  date: string
  /** Gross amount in grosze. */
  amount: number
  /** The format carries only PLN; anything else is rejected. */
  currency?: string
  fromAccount: string
  toAccount: string
  senderName: string
  /** Up to two lines, separated by a line break or wrapped automatically. */
  senderAddress?: string
  recipientName: string
  recipientAddress?: string
  /**
   * Transfer title. For split payment: the invoice number when there is no KSeF
   * number, otherwise a free text. For the tax office: `/TI/…/OKR/…/SFP/…`.
   */
  title?: string
  /** KSeF numbers or collective identifiers of the paid invoices. */
  ksefReferences?: string[]
  splitPayment?: { vatAmount: number; nip: string }
  /** Own reference, up to 32 characters. */
  reference?: string
}

export interface ElixirPackageOpts {
  encoding?: 'cp852' | 'windows-1250'
}

export interface PaymentProblem {
  /** Position of the order in the input, from 0. */
  order: number
  field: string
  message: string
}

/** Lists every problem of every order; no file is produced. */
export class PaymentPackageError extends KsefnikError {
  constructor(public readonly problems: readonly PaymentProblem[]) {
    super(
      'PAYMENT_PACKAGE_INVALID',
      `Payment package has ${problems.length} problem(s): ` +
        problems.map((p) => `order ${p.order + 1}, ${p.field}: ${p.message}`).join('; '),
      { problems },
    )
    this.name = 'PaymentPackageError'
  }
}

const LINE = 35
const LINES = 4
const MAX_AMOUNT = 999_999_999_999_999
/** `/VAT/` holds up to 10 digits of zlotys. */
const MAX_VAT = 999_999_999_999
const NOT_ALLOWED = /[^A-Za-z0-9ąćęłńóśźżĄĆĘŁŃÓŚŹŻ \\\-@$<>,.()[\]{}/=_%~&^']/gu
const TAX_TITLE =
  /^\/TI\/[NRP123][^/]{1,14}\/OKR\/\d{2}(?:[MPRKDJ]\d{0,4})\/SFP\/[^/]{1,7}(?:\/TXT\/[^/]{1,40})?$/
const CODE_WORD = /\/(?:VAT|IDC|INV|TXT|TI|OKR|SFP|NIP)\//

type Report = (field: string, message: string) => void

function checkText(text: string, field: string, report: Report): void {
  const invalid = [...new Set(text.match(NOT_ALLOWED) ?? [])]
  if (invalid.length === 0) return
  const shown = invalid.map((char) => JSON.stringify(char)).join(', ')
  report(field, `characters not accepted by the bank: ${shown}`)
}

/** Breaks at spaces; only a word longer than a whole line is cut. */
function wrap(text: string): string[] {
  const lines: string[] = []
  let line = ''
  for (let word of text.split(/\s+/).filter((part) => part !== '')) {
    if (line !== '' && line.length + 1 + word.length > LINE) {
      lines.push(line)
      line = ''
    }
    while (word.length > LINE) {
      lines.push(word.slice(0, LINE))
      word = word.slice(LINE)
    }
    line = line === '' ? word : `${line} ${word}`
  }
  if (line !== '') lines.push(line)
  return lines
}

/** Coded titles are continuous text that breaks exactly after every 35th character. */
function cut(text: string): string[] {
  return text.match(/.{1,35}/gs) ?? []
}

function partyLines(
  name: string,
  address: string | undefined,
  field: 'sender' | 'recipient',
  report: Report,
): string[] {
  const nameLines = wrap(name)
  const addressLines = (address ?? '').split(/\r?\n/).flatMap(wrap)
  if (nameLines.length === 0) report(`${field}Name`, 'is required')
  if (nameLines.length > 2) report(`${field}Name`, 'does not fit in 2 lines of 35 characters')
  if (addressLines.length > 2) {
    report(`${field}Address`, 'does not fit in 2 lines of 35 characters')
  }
  checkText(name.replace(/\s+/g, ' '), `${field}Name`, report)
  checkText((address ?? '').replace(/\s+/g, ' '), `${field}Address`, report)
  return [nameLines[0] ?? '', nameLines[1] ?? '', addressLines[0] ?? '', addressLines[1] ?? '']
}

function splitPaymentTitle(
  order: PaymentOrder,
  splitPayment: NonNullable<PaymentOrder['splitPayment']>,
  title: string,
  references: readonly string[],
  report: Report,
): string[] {
  const { vatAmount, nip } = splitPayment
  if (!Number.isSafeInteger(vatAmount) || vatAmount <= 0 || vatAmount > MAX_VAT) {
    report('splitPayment.vatAmount', 'must be a positive integer in grosze')
  } else if (vatAmount > order.amount) {
    report('splitPayment.vatAmount', 'is higher than the amount of the transfer')
  }
  if (!isValidNIP(nip)) report('splitPayment.nip', 'is not a valid NIP')
  if (CODE_WORD.test(title)) report('title', 'must not contain code words such as /VAT/')
  if (references.length > 1) {
    report(
      'ksefReferences',
      'split payment holds one number; use a KSeF collective identifier for several invoices',
    )
  }
  const invoice = references[0] ?? title
  const text = references.length > 0 ? title : ''
  if (invoice === '') report('title', 'split payment needs a KSeF number or an invoice number')
  if (invoice.length > LINE) report('title', 'invoice number is longer than 35 characters')
  if (text.length > 33) report('title', 'is longer than 33 characters allowed in /TXT/')
  const vat = `${Math.trunc(vatAmount / 100)},${String(vatAmount % 100).padStart(2, '0')}`
  return cut(`/VAT/${vat}/IDC/${nip}/INV/${invoice}${text === '' ? '' : `/TXT/${text}`}`)
}

function titleLines(
  order: PaymentOrder,
  report: Report,
): { lines: string[]; classification: '51' | '53' | '71' } {
  const title = (order.title ?? '').replace(/\s+/g, ' ').trim()
  const references = [...new Set(order.ksefReferences ?? [])]
  checkText(title, 'title', report)
  for (const reference of references) {
    if (!isValidKsefNumber(reference) && !isValidCollectiveIdentifier(reference)) {
      report('ksefReferences', `"${reference}" is not a valid KSeF number or collective identifier`)
    }
  }
  if (order.splitPayment) {
    const lines = splitPaymentTitle(order, order.splitPayment, title, references, report)
    return { lines, classification: '53' }
  }
  if (title.startsWith('/TI/')) {
    if (!TAX_TITLE.test(title)) {
      report('title', 'tax transfer must follow /TI/…/OKR/…/SFP/… with an optional /TXT/…')
    }
    if (references.length > 0) report('ksefReferences', 'do not belong in a tax transfer')
    return { lines: cut(title), classification: '71' }
  }

  // A KSeF number fills a line of 35 characters exactly, so it is never broken.
  const missing = references.filter((reference) => !title.includes(reference))
  const lines = [...missing, ...wrap(title)]
  if (lines.length === 0) report('title', 'a title or a KSeF number is required')
  if (lines.length > LINES) {
    report(
      'title',
      `needs ${lines.length} lines of 35 characters, the limit is ${LINES}` +
        (references.length > 1 ? '; consider a KSeF collective identifier' : ''),
    )
  }
  return { lines, classification: '51' }
}

function checkAccount(value: string, field: string, report: Report): string {
  if (!isValidNrb(value)) report(field, 'is not a valid Polish account number (NRB)')
  return normalizeNrb(value) ?? ''
}

function buildRecord(order: PaymentOrder, report: Report): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(order.date) || !isRealDate(order.date)) {
    report('date', 'is not a valid YYYY-MM-DD date')
  }
  if (!Number.isSafeInteger(order.amount) || order.amount <= 0 || order.amount > MAX_AMOUNT) {
    report('amount', 'must be a positive integer in grosze')
  }
  if (order.currency !== undefined && order.currency !== 'PLN') {
    report('currency', 'only PLN is supported')
  }
  const from = checkAccount(order.fromAccount, 'fromAccount', report)
  const to = checkAccount(order.toAccount, 'toAccount', report)
  if (from !== '' && from === to) report('toAccount', 'is the same as fromAccount')
  const sender = partyLines(order.senderName, order.senderAddress, 'sender', report)
  const recipient = partyLines(order.recipientName, order.recipientAddress, 'recipient', report)
  const { lines, classification } = titleLines(order, report)
  if (order.reference !== undefined) {
    if (order.reference.length > 32) report('reference', 'is longer than 32 characters')
    checkText(order.reference, 'reference', report)
  }

  const quoted = (value: string): string => `"${value}"`
  const block = (parts: readonly string[]): string =>
    quoted(Array.from({ length: LINES }, (_, i) => parts[i] ?? '').join('|'))
  return [
    '110',
    order.date.replaceAll('-', ''),
    String(order.amount),
    from.slice(2, 10),
    '0',
    quoted(from),
    quoted(to),
    block(sender),
    block(recipient),
    '0',
    to.slice(2, 10),
    block(lines),
    quoted(''),
    quoted(''),
    quoted(classification),
    ...(order.reference ? [quoted(order.reference)] : []),
  ].join(',')
}

/**
 * Builds a MultiCash PLI (Elixir-0) file with domestic PLN transfers for import
 * in internet banking. Only builds the file: a person imports and authorises it.
 * Throws `PaymentPackageError` with all problems found.
 */
export function buildElixirPackage(
  orders: readonly PaymentOrder[],
  opts: ElixirPackageOpts = {},
): Uint8Array {
  const problems: PaymentProblem[] = []
  if (orders.length === 0) {
    problems.push({ order: 0, field: 'orders', message: 'at least one order is required' })
  }
  const records = orders.map((order, index) =>
    buildRecord(order, (field, message) => problems.push({ order: index, field, message })),
  )
  if (problems.length > 0) throw new PaymentPackageError(problems)
  return encodeSingleByte(
    records.map((record) => `${record}\r\n`).join(''),
    opts.encoding ?? 'cp852',
  )
}
