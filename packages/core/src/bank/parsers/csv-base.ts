import { BankParseError } from '@ksefnik/shared'
import type { BankStatement, BankTransaction } from '@ksefnik/shared'
import { buildTransaction, finalizeStatements, normalizeAccount } from '../transaction.js'
import { requireAmount, requireDate, tryParseDate } from '../values.js'

export interface CsvRow {
  cells: string[]
  /** Line on which the row starts, counted from 1. */
  line: number
  raw: string
}

export function parseCsv(content: string, delimiter: string): CsvRow[] {
  const rows: CsvRow[] = []
  let cells: string[] = []
  let cell = ''
  let quoted = false
  let line = 1
  let rowLine = 1
  let rowStart = 0
  const endRow = (end: number): void => {
    cells.push(cell.trim())
    if (cells.some((value) => value !== '')) {
      rows.push({ cells, line: rowLine, raw: content.slice(rowStart, end) })
    }
    cells = []
    cell = ''
  }
  for (let i = 0; i < content.length; i++) {
    const char = content[i]!
    if (char === '\n') line++
    if (quoted) {
      if (char !== '"') cell += char
      else if (content[i + 1] === '"') {
        cell += '"'
        i++
      } else quoted = false
    } else if (char === '"') {
      quoted = true
    } else if (char === delimiter) {
      cells.push(cell.trim())
      cell = ''
    } else if (char === '\n') {
      endRow(content[i - 1] === '\r' ? i - 1 : i)
      rowStart = i + 1
      rowLine = line
    } else {
      cell += char
    }
  }
  if (quoted) throw new BankParseError(`CSV line ${rowLine}: quoted field is not closed`)
  if (rowStart < content.length) endRow(content.length)
  return rows
}

export interface CsvLayout {
  bank: BankTransaction['bank']
  delimiter: string
  /** Header names; the first match counts when a name repeats. */
  columns: {
    date: string
    valueDate?: string
    amount: string
    currency?: string
    title: string
    party: string
    /** Extra column that may hold the NIP of the counterparty. */
    details?: string
    nip?: string
    account?: string
  }
}

export function hasCsvHeader(content: string, layout: CsvLayout): boolean {
  const { date, amount, title, party } = layout.columns
  return content
    .slice(0, 20_000)
    .split(/\r?\n/)
    .some((line) => [date, amount, title, party].every((name) => line.includes(name)))
}

/**
 * Reads a bank CSV by its header names. A row that looks like a transaction but
 * has an unreadable date or amount fails the import instead of being skipped.
 */
export function parseCsvStatement(content: string, layout: CsvLayout): BankStatement[] {
  const { columns, bank } = layout
  const rows = parseCsv(content.replace(/^\ufeff/, ''), layout.delimiter)
  const headerIndex = rows.findIndex(
    ({ cells }) => cells.includes(columns.date) && cells.includes(columns.amount),
  )
  const header = rows[headerIndex]?.cells
  if (!header) throw new BankParseError(`${bank} CSV: header row not found`)
  const columnIndex = (name: string | undefined): number =>
    name === undefined ? -1 : header.indexOf(name)
  const index = {
    date: columnIndex(columns.date),
    valueDate: columnIndex(columns.valueDate),
    amount: columnIndex(columns.amount),
    currency: columnIndex(columns.currency),
    title: columnIndex(columns.title),
    party: columnIndex(columns.party),
    details: columnIndex(columns.details),
    nip: columnIndex(columns.nip),
    account: columnIndex(columns.account),
  }
  if (index.title < 0 || index.party < 0) {
    throw new BankParseError(`${bank} CSV: title or counterparty column is missing`)
  }

  const transactions: BankTransaction[] = []
  const warnings: string[] = []
  for (const { cells, line, raw } of rows.slice(headerIndex + 1)) {
    const cell = (position: number): string => cells[position] ?? ''
    const dateText = cell(index.date)
    const amountText = cell(index.amount)
    const filled = cells.filter((value) => value !== '').length
    // Closing lines: a remark in one cell, or `;;;#Saldo końcowe;123,45`.
    if (tryParseDate(dateText) === undefined) {
      if (filled <= 1 || (dateText === '' && cells.some((value) => value.startsWith('#')))) continue
    } else if (amountText === '') {
      warnings.push(`Line ${line}: no booked amount (card hold?), row skipped`)
      continue
    }

    const where = `${bank} CSV line ${line}`
    const currency = cell(index.currency) || 'PLN'
    if (!/^[A-Z]{3}$/.test(currency)) {
      throw new BankParseError(`${where}: unreadable currency`, { value: currency })
    }
    const valueDateText = cell(index.valueDate)
    const nip = /^\d{10}$/.exec(cell(index.nip))?.[0]
    const counterpartyAccount = normalizeAccount(cell(index.account))
    transactions.push(
      buildTransaction({
        date: requireDate(dateText, where),
        ...(valueDateText && { valueDate: requireDate(valueDateText, where) }),
        amount: requireAmount(amountText, where),
        currency,
        title: cell(index.title),
        party: cell(index.party),
        ...(nip && { partyNip: nip }),
        ...(counterpartyAccount && { counterpartyAccount }),
        bank,
        raw,
        ...(index.details >= 0 && { partyDetails: cell(index.details) }),
      }),
    )
  }

  const dates = transactions.map((tx) => tx.date).sort()
  const from = dates[0]
  const to = dates.at(-1)
  return finalizeStatements([
    {
      format: bank,
      currency: transactions[0]?.currency ?? 'PLN',
      ...(from && { from }),
      ...(to && { to }),
      transactions,
      warnings,
    },
  ])
}
