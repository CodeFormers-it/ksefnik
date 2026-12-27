import { Option } from 'commander'
import { formatMinorUnits, printableText } from '@ksefnik/core'
import type { BankTransaction, Invoice } from '@ksefnik/shared'

export type Format = 'table' | 'json'

export const formatOption = (): Option =>
  new Option('--format <format>', 'Output format').choices(['table', 'json']).default('table')

export function printJson(data: unknown): void {
  process.stdout.write(`${JSON.stringify(data, null, 2)}\n`)
}

/** Lines may quote invoices and errors, so terminal codes are taken out. */
export function printable(text: string): string {
  return text.split('\n').map(printableText).join('\n')
}

export function printLine(line = ''): void {
  process.stdout.write(`${printable(line)}\n`)
}

export function formatTable(rows: Array<Record<string, string>>): string {
  const [first] = rows
  if (!first) return '(none)'
  const keys = Object.keys(first)
  const cells = rows.map((row) => keys.map((key) => printableText(row[key] ?? '')))
  const widths = keys.map((key, i) => Math.max(key.length, ...cells.map((row) => row[i]!.length)))
  const line = (row: string[]): string =>
    row
      .map((cell, i) => cell.padEnd(widths[i]!))
      .join('  ')
      .trimEnd()
  return [line(keys), line(widths.map((width) => '-'.repeat(width))), ...cells.map(line)].join('\n')
}

const cut = (text: string | undefined, length: number): string => (text ?? '').slice(0, length)

export function invoiceRow(invoice: Invoice): Record<string, string> {
  return {
    issued: invoice.issueDate,
    number: invoice.invoiceNumber,
    seller: cut(invoice.sellerName ?? invoice.sellerNIP, 32),
    gross: `${formatMinorUnits(invoice.grossAmount)} ${invoice.currency}`,
    ksef: invoice.ksefReference ?? '',
  }
}

export function transactionRow(transaction: BankTransaction): Record<string, string> {
  return {
    date: transaction.date,
    amount: `${formatMinorUnits(transaction.amount)} ${transaction.currency ?? 'PLN'}`,
    counterparty: cut(transaction.recipientName ?? transaction.senderName, 32),
    title: cut(transaction.description, 60),
  }
}
