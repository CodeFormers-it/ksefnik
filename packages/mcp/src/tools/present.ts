import type { BankTransaction, Invoice, Match } from '@ksefnik/shared'

/** Lists longer than this are cut; the full count is always reported. */
const MAX_ROWS = 200

/** Decimal string: models misread amounts given in grosze. */
export function amount(minorUnits: number): string {
  const digits = Math.abs(minorUnits).toString().padStart(3, '0')
  return `${minorUnits < 0 ? '-' : ''}${digits.slice(0, -2)}.${digits.slice(-2)}`
}

export function presentInvoice(invoice: Invoice) {
  return {
    ksefReference: invoice.ksefReference,
    invoiceNumber: invoice.invoiceNumber,
    issueDate: invoice.issueDate,
    dueDate: invoice.dueDate,
    seller: { nip: invoice.sellerNIP, name: invoice.sellerName },
    buyer: { nip: invoice.buyerNIP, name: invoice.buyerName },
    gross: amount(invoice.grossAmount),
    net: invoice.netAmount === undefined ? undefined : amount(invoice.netAmount),
    currency: invoice.currency,
    type: invoice.invoiceType,
    paid: invoice.paid || undefined,
  }
}

export function presentTransaction(transaction: BankTransaction) {
  const outgoing = transaction.amount < 0
  return {
    id: transaction.id,
    date: transaction.date,
    amount: amount(transaction.amount),
    currency: transaction.currency ?? 'PLN',
    title: transaction.description,
    counterparty: outgoing ? transaction.recipientName : transaction.senderName,
    counterpartyNip: outgoing ? transaction.recipientNIP : transaction.senderNIP,
    account: transaction.account,
    ksefReferences: transaction.ksefReferences,
    collectiveIdentifiers: transaction.collectiveIdentifiers,
  }
}

export function presentMatch(
  match: Match,
  invoices: Map<string, Invoice>,
  transactions: Map<string, BankTransaction>,
) {
  const invoice = invoices.get(match.invoiceId)
  const transaction = transactions.get(match.transactionId)
  return {
    matchId: match.id,
    confidence: match.confidence,
    reasons: match.reasons,
    invoice: invoice && {
      ksefReference: invoice.ksefReference,
      invoiceNumber: invoice.invoiceNumber,
      gross: amount(invoice.grossAmount),
      seller: invoice.sellerName,
      buyer: invoice.buyerName,
    },
    transaction: transaction && {
      id: transaction.id,
      date: transaction.date,
      amount: amount(transaction.amount),
      title: transaction.description,
    },
    furtherTransactions: match.transactionIds?.filter((id) => id !== match.transactionId),
  }
}

export function rows<T, R>(items: T[], present: (item: T) => R) {
  return {
    count: items.length,
    items: items.slice(0, MAX_ROWS).map(present),
    truncated: items.length > MAX_ROWS || undefined,
  }
}

/** Sums per currency, because amounts in different currencies do not add up. */
export function totals(invoices: Invoice[]): Record<string, string> {
  const sums = new Map<string, number>()
  for (const { currency, grossAmount } of invoices) {
    sums.set(currency, (sums.get(currency) ?? 0) + grossAmount)
  }
  return Object.fromEntries([...sums].map(([currency, sum]) => [currency, amount(sum)]))
}
