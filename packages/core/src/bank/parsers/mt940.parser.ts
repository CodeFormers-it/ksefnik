import { BankParseError, isValidNrb } from '@ksefnik/shared'
import type { BankStatement, BankStatementParser, BankTransaction } from '@ksefnik/shared'
import {
  NARROW_SUBFIELD,
  isStructured,
  longestTitlePart,
  readSubfields,
  splitSubfields,
} from '../structured-details.js'
import type { EntryDetails, Subfields } from '../structured-details.js'
import {
  balanceWarnings,
  buildTransaction,
  finalizeStatements,
  normalizeAccount,
} from '../transaction.js'
import { isRealDate, tryParseAmount } from '../values.js'

interface Field {
  tag: string
  /** Lines of the field, the first one still with its `:tag:` prefix. */
  lines: string[]
  lineNumber: number
}

interface Entry {
  field: Field
  details: Field[]
}

interface StatementFields {
  reference: string
  lineNumber: number
  account?: Field
  number?: Field
  opening?: Field
  closing?: Field
  currencyHint?: Field
  entries: Entry[]
  strayLines: number
}

const TAG = /^:(\d{2}[A-Z]?|NS):/
/** Some banks cut `:86:` every 65 characters, in the middle of words. */
const WRAP_WIDTH = 65
const ENVELOPE_BLOCKS = /\{[1-35]:(?:[^{}]|\{[^{}]*\})*\}/g

function tokenize(content: string): { fields: Field[]; strayLines: number } {
  const lines = content.replace(/^\ufeff/, '').split(/\r\n|\n|\r/)
  const fields: Field[] = []
  let current: Field | undefined
  let strayLines = 0
  lines.forEach((source, index) => {
    let line = source
    if (/^(?:\{\d:|-\})/.test(line)) {
      line = line.replace(/^-\}/, '').replace(ENVELOPE_BLOCKS, '').replace(/^\{4:/, '')
      current = undefined
      if (line.trim() === '') return
    }
    const tag = TAG.exec(line)?.[1]
    if (tag) {
      current = { tag, lines: [line], lineNumber: index + 1 }
      fields.push(current)
      return
    }
    if (line.trim() === '-') {
      // A lone hyphen ends the message, unless the text goes on after it.
      const next = lines.slice(index + 1).find((candidate) => candidate.trim() !== '')
      if (next === undefined || next.startsWith(':20:') || next.startsWith('{')) {
        current = undefined
        return
      }
    }
    if (line.trim() === '') return
    if (current) current.lines.push(line)
    else strayLines++
  })
  return { fields, strayLines }
}

function groupStatements(content: string): StatementFields[] {
  const { fields, strayLines } = tokenize(content)
  const statements: StatementFields[] = []
  let statement: StatementFields | undefined
  let entry: Entry | undefined
  for (const field of fields) {
    if (field.tag === '20') {
      statement = {
        reference: valueOf(field),
        lineNumber: field.lineNumber,
        entries: [],
        strayLines: 0,
      }
      statements.push(statement)
      entry = undefined
      continue
    }
    if (!statement) {
      throw new BankParseError(`MT940 line ${field.lineNumber}: field :${field.tag}: before :20:`)
    }
    switch (field.tag) {
      case '61':
        entry = { field, details: [] }
        statement.entries.push(entry)
        break
      case '86':
        // After the closing balance `:86:` describes the statement, not an entry.
        entry?.details.push(field)
        break
      case '25':
        statement.account = field
        break
      case '28':
      case '28C':
        statement.number = field
        break
      case '34F':
        statement.currencyHint ??= field
        break
      case '60F':
      case '60M':
        statement.opening = field
        break
      case '62F':
      case '62M':
        statement.closing = field
        entry = undefined
        break
      case '64':
      case '65':
        entry = undefined
        break
    }
  }
  if (statements[0]) statements[0].strayLines = strayLines
  return statements
}

function valueOf(field: Field): string {
  return field.lines[0]!.slice(field.tag.length + 2).trim()
}

function fail(field: Field, problem: string): never {
  throw new BankParseError(`MT940 line ${field.lineNumber}: ${problem}`, {
    field: field.tag,
    line: field.lineNumber,
  })
}

function isoDate(yymmdd: string, field: Field): string {
  const iso = `20${yymmdd.slice(0, 2)}-${yymmdd.slice(2, 4)}-${yymmdd.slice(4, 6)}`
  return isRealDate(iso) ? iso : fail(field, 'invalid date')
}

function parseBalance(field: Field): { date: string; currency: string; amount: number } {
  const match = /^([CD])(\d{6})([A-Z]{3})(\d+(?:[,.]\d{0,2})?)$/.exec(valueOf(field))
  if (!match) return fail(field, 'unreadable balance')
  const amount = tryParseAmount(match[4]!.replace(/[,.]$/, '')) ?? fail(field, 'unreadable balance')
  return {
    date: isoDate(match[2]!, field),
    currency: match[3]!,
    amount: match[1] === 'D' && amount !== 0 ? -amount : amount,
  }
}

const ENTRY =
  /^(\d{6})(\d{4})?(RC|RD|EC|ED|C|D)([A-Z])?(\d+(?:[,.]\d{0,2})?)([A-Z][A-Z0-9]{3})(.*?)(?:\/\/(.*))?$/

/** Booking date has no year; it is the one closest to the value date. */
function bookingDate(valueDate: string, mmdd: string, field: Field): string {
  const year = Number(valueDate.slice(0, 4))
  const target = Date.parse(valueDate)
  let best: string | undefined
  for (const candidateYear of [year, year - 1, year + 1]) {
    const iso = `${candidateYear}-${mmdd.slice(0, 2)}-${mmdd.slice(2, 4)}`
    if (!isRealDate(iso)) continue
    if (!best || Math.abs(Date.parse(iso) - target) < Math.abs(Date.parse(best) - target))
      best = iso
  }
  return best ?? fail(field, 'invalid booking date')
}

interface EntryLine {
  date: string
  valueDate: string
  amount: number
  typeCode: string
  bankReference?: string
}

function parseEntryLine(field: Field): EntryLine {
  const match = ENTRY.exec(valueOf(field))
  if (!match) return fail(field, 'unreadable :61: entry')
  const [, value, booking, mark, , amountText, typeCode, ownReference, bankReference] = match
  const amount =
    tryParseAmount(amountText!.replace(/[,.]$/, '')) ?? fail(field, 'unreadable amount')
  const valueDate = isoDate(value!, field)
  // RC takes back a credit and RD takes back a debit, so the direction flips.
  const incoming = mark === 'C' || mark === 'RD' || mark === 'EC'
  // With an S code (SWIFT message type or bank operation code) ING puts its own
  // number in the first reference and a mass payment id, not unique, after `//`.
  const reference = /^S\d{3}$/.test(typeCode!) ? ownReference : bankReference
  const cleaned = reference?.trim()
  return {
    date: booking ? bookingDate(valueDate, booking, field) : valueDate,
    valueDate,
    amount: incoming || amount === 0 ? amount : -amount,
    typeCode: typeCode!,
    ...(cleaned && cleaned !== 'NONREF' && { bankReference: cleaned }),
  }
}

/** Undoes bank line wrapping of one `:86:` field. */
function unwrap(field: Field): string {
  let text = field.lines[0]!.slice(field.tag.length + 2)
  for (let i = 1; i < field.lines.length; i++) {
    const line = field.lines[i]!
    const hardWrapped = field.lines[i - 1]!.length >= WRAP_WIDTH
    const separator = hardWrapped || /^[~>?<^|]\d\d/.test(line) ? '' : ' '
    text += separator + line
  }
  return text
}

const PLAIN_ACCOUNT = /(?<![\dA-Z])(?:PL)?\d{2}(?: ?\d{4}){6}(?!\d)/g

function readPlain(texts: readonly string[], ownAccount: string | undefined): EntryDetails {
  // ING repeats the operation code in a field of its own; it is not a title.
  const title = texts
    .filter((text) => !/^\d{3}$/.test(text.trim()))
    .join(' ')
    .trim()
  const accounts = new Set(
    [...title.matchAll(PLAIN_ACCOUNT)]
      .filter(([account]) => isValidNrb(account))
      .map(([account]) => normalizeAccount(account)!),
  )
  if (ownAccount) accounts.delete(ownAccount)
  const [counterpartyAccount] = accounts
  return accounts.size === 1 ? { title, counterpartyAccount } : { title }
}

interface EntryText {
  subfields?: Subfields
  plain: string[]
}

function readDetails(entry: Entry): EntryText {
  const plain: string[] = []
  let subfields: Subfields | undefined
  for (const field of entry.details) {
    const text = unwrap(field)
    if (!isStructured(text)) {
      plain.push(text)
      continue
    }
    subfields = new Map([...(subfields ?? []), ...splitSubfields(text)])
  }
  return subfields ? { subfields, plain } : { plain }
}

const DAY_MS = 86_400_000

/**
 * Days the statement speaks for. ING dates both balances with the day the file
 * was made, Santander with the last movement but starts `:20:` with that day.
 */
function coveredDays(
  reference: string,
  opening: string,
  closing: string,
  transactions: readonly BankTransaction[],
): { from: string; to: string } {
  const dates = transactions.map(({ date }) => date).sort()
  const first = dates[0]
  const from = first !== undefined && first < opening ? first : opening
  const made = reference.replace(/^(\d\d)(\d\d)(\d\d).*$/, '20$1-$2-$3')
  if (!isRealDate(made)) return { from, to: closing }
  const age = (Date.parse(made) - Date.parse(closing)) / DAY_MS
  // Any other reference starting with digits is hardly ever a date this close.
  const isDayMade = age > 0 && age <= 31
  return {
    from,
    to: isDayMade ? new Date(Date.parse(made) - DAY_MS).toISOString().slice(0, 10) : closing,
  }
}

function buildStatement(source: StatementFields): BankStatement {
  const opening = source.opening && parseBalance(source.opening)
  const closing = source.closing && parseBalance(source.closing)
  const currency =
    opening?.currency ??
    closing?.currency ??
    (source.currencyHint && /^[A-Z]{3}/.exec(valueOf(source.currencyHint))?.[0])
  if (!currency) {
    throw new BankParseError(
      `MT940 line ${source.lineNumber}: statement has neither a balance nor a currency`,
    )
  }
  // `/PL29…`, `PL29…`, `29…` or `BANKBIC/29…`
  const accountText = source.account ? valueOf(source.account) : ''
  const account = normalizeAccount(accountText.slice(accountText.lastIndexOf('/') + 1))

  const entries = source.entries.map((entry) => ({
    line: parseEntryLine(entry.field),
    text: readDetails(entry),
    raw: [entry.field, ...entry.details].flatMap((field) => field.lines).join('\n'),
  }))
  const longest = Math.max(
    0,
    ...entries.map(({ text }) => (text.subfields ? longestTitlePart(text.subfields) : 0)),
  )
  const titleWidth = longest > NARROW_SUBFIELD ? 35 : NARROW_SUBFIELD

  const transactions: BankTransaction[] = []
  let total = 0
  for (const { line, text, raw } of entries) {
    // ING adds a zero entry with code S940 that carries available balances.
    if (line.typeCode === 'S940' && line.amount === 0) continue
    total += line.amount
    const details = text.subfields
      ? readSubfields(text.subfields, titleWidth)
      : readPlain(text.plain, account)
    transactions.push(
      buildTransaction({
        date: line.date,
        valueDate: line.valueDate,
        amount: line.amount,
        currency,
        ...details,
        account,
        bankReference: line.bankReference,
        bank: 'mt940',
        raw,
      }),
    )
  }

  const warnings = balanceWarnings(opening?.amount, closing?.amount, total)
  if (!opening || !closing) warnings.push('Statement has no opening or closing balance to check')
  if (source.strayLines > 0) {
    warnings.push(`${source.strayLines} line(s) outside of any field were ignored`)
  }
  if (accountText && !account) warnings.push('Account number of the statement is not an IBAN')

  return {
    format: 'mt940',
    ...(account && { account }),
    currency,
    statementNumber: source.number ? valueOf(source.number) : source.reference,
    ...(opening &&
      closing &&
      coveredDays(source.reference, opening.date, closing.date, transactions)),
    ...(opening && { openingBalance: opening.amount }),
    ...(closing && { closingBalance: closing.amount }),
    transactions,
    warnings,
  }
}

export class Mt940Parser implements BankStatementParser {
  bank = 'mt940'

  canParse(content: string): boolean {
    return /^(?:\ufeff?\{\d:.*)?:20:/m.test(content) && /^:(?:60[FM]|61):/m.test(content)
  }

  parse(content: string): BankStatement[] {
    const statements = groupStatements(content)
    if (statements.length === 0) throw new BankParseError('MT940 file contains no statement')
    return finalizeStatements(statements.map(buildStatement))
  }
}
