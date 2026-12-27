import type { BankTransaction, Invoice, Match } from '@ksefnik/shared'

export function transactionIdsOf(
  match: Pick<Match, 'transactionId' | 'transactionIds'>,
): readonly string[] {
  return match.transactionIds && match.transactionIds.length > 0
    ? match.transactionIds
    : [match.transactionId]
}

export function getUnmatchedInvoices(invoices: Invoice[], matched: Match[]): Invoice[] {
  const matchedIds = new Set(matched.map((match) => match.invoiceId))
  return invoices.filter((invoice) => !matchedIds.has(invoice.id))
}

export function getUnmatchedTransactions(
  transactions: BankTransaction[],
  matched: Match[],
): BankTransaction[] {
  const matchedIds = new Set(matched.flatMap(transactionIdsOf))
  return transactions.filter((tx) => !matchedIds.has(tx.id))
}
