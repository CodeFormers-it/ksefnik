import type { BankTransaction, MatchResult } from '@ksefnik/shared'
import { assignUnique, clampConfidence, groupBy } from './assignment.js'
import type { Candidate } from './assignment.js'
import type { InvoiceView } from './scope.js'

export interface NamedInvoice {
  view: InvoiceView
  /** What in the title identifies the invoice. */
  reason: string
  /** Same or unknown counterparty is enough when the amount agrees, not otherwise. */
  counterpartyConfirmed: boolean
  /** Taken off the confidence when the number was recognised only approximately. */
  penalty: number
}

export interface NamedTransaction {
  tx: BankTransaction
  invoices: NamedInvoice[]
  /** Identifiers in the title that belong to none of the open invoices. */
  unknown: number
}

export interface NamedConfidence {
  exact: number
  installments: number
  differentAmount: number
}

const sumOf = (invoices: readonly NamedInvoice[]): number =>
  invoices.reduce((sum, { view }) => sum + view.expected, 0)

/**
 * Settles invoices with transactions whose titles name them: one transfer for
 * one invoice, one for several, several for one, and last the pairs where the
 * number is right but the amount is not.
 */
export function matchNamedInvoices(
  transactions: readonly NamedTransaction[],
  confidence: NamedConfidence,
): MatchResult[] {
  const results: MatchResult[] = []
  const settled = new Set<string>()
  const used = new Set<string>()
  const add = (result: MatchResult): void => {
    results.push(result)
    settled.add(result.invoiceId)
    for (const id of result.transactionIds ?? [result.transactionId]) used.add(id)
  }
  const open = (): NamedTransaction[] =>
    transactions
      .filter(({ tx }) => !used.has(tx.id))
      .map((entry) => ({
        ...entry,
        invoices: entry.invoices.filter(({ view }) => !settled.has(view.invoice.id)),
      }))
      .filter(({ invoices }) => invoices.length > 0)

  // One transfer for several invoices. The same set paid twice is ambiguous.
  const joint = transactions.flatMap(({ tx, invoices }) => {
    if (invoices.length < 2) return []
    const groups = [...groupBy(invoices, ({ view }) => view.counterpartyNip).values()].filter(
      (group) => group.length > 1 && sumOf(group) === tx.amount,
    )
    return groups.length === 1 ? [{ tx, invoices: groups[0]! }] : []
  })
  const claims = new Map<string, number>()
  for (const { invoices } of joint) {
    for (const { view } of invoices) {
      claims.set(view.invoice.id, (claims.get(view.invoice.id) ?? 0) + 1)
    }
  }
  for (const { tx, invoices } of joint) {
    if (invoices.some(({ view }) => claims.get(view.invoice.id)! > 1)) continue
    for (const { view, reason, penalty } of invoices) {
      add({
        invoiceId: view.invoice.id,
        transactionId: tx.id,
        confidence: clampConfidence(confidence.exact - penalty),
        reasons: [
          reason,
          `Transfer equals the sum of the ${invoices.length} invoices named in the title`,
        ],
      })
    }
  }

  const exact: Candidate[] = open().flatMap(({ tx, invoices }) =>
    invoices
      .filter(({ view }) => view.expected === tx.amount)
      .map(({ view, reason, penalty }) => ({
        view,
        tx,
        named: true,
        confidence: confidence.exact - penalty,
        reasons: [reason, 'Exact amount'],
      })),
  )
  const ambiguous = new Set(exact.flatMap(({ view, tx }) => [view.invoice.id, tx.id]))
  for (const result of assignUnique(exact)) add(result)

  const remaining = open().filter(({ tx }) => !ambiguous.has(tx.id))
  const single = remaining.flatMap(({ tx, invoices, unknown }) =>
    invoices.length === 1 && unknown === 0 ? [{ tx, named: invoices[0]! }] : [],
  )
  for (const group of groupBy(single, ({ named }) => named.view.invoice.id).values()) {
    const sure = group.filter(({ named }) => named.counterpartyConfirmed)
    const payments = sure.length > 0 ? sure : group
    const { view, reason, penalty, counterpartyConfirmed } = payments[0]!.named
    if (payments.length < 2 || ambiguous.has(view.invoice.id)) continue
    if (payments.some(({ tx }) => Math.sign(tx.amount) !== Math.sign(view.expected))) continue
    const total = payments.reduce((sum, { tx }) => sum + tx.amount, 0)
    const complete = total === view.expected
    if (!complete && (Math.abs(total) > Math.abs(view.expected) || !counterpartyConfirmed)) continue
    const ids = payments.map(({ tx }) => tx.id)
    add({
      invoiceId: view.invoice.id,
      transactionId: ids[0]!,
      transactionIds: ids,
      confidence: clampConfidence(
        (complete ? confidence.installments : confidence.differentAmount) - penalty,
      ),
      reasons: [
        reason,
        complete
          ? `Paid in ${ids.length} transfers that add up to the exact amount`
          : `Different amount: ${ids.length} transfers of ${total} in total, invoice ${view.expected}`,
      ],
    })
  }

  const different: Candidate[] = open()
    .filter(({ tx }) => !ambiguous.has(tx.id))
    .flatMap(({ tx, invoices, unknown }) => {
      const eligible = invoices.filter(
        ({ view, counterpartyConfirmed }) =>
          counterpartyConfirmed && !ambiguous.has(view.invoice.id),
      )
      const total = sumOf(eligible)
      if (eligible.length === 0 || Math.sign(total) !== Math.sign(tx.amount)) return []
      return eligible.map(({ view, reason, penalty }) => ({
        view,
        tx,
        named: true,
        confidence: confidence.differentAmount - penalty - (eligible.length > 1 ? 5 : 0),
        reasons: [
          reason,
          `Different amount: transfer ${tx.amount}, ` +
            (eligible.length > 1
              ? `${eligible.length} named invoices ${total}`
              : `invoice ${total}`),
          ...(unknown > 0
            ? [`${unknown} other KSeF number(s) in the title match none of the open invoices`]
            : []),
        ],
      }))
    })
  // Several invoices may share the transaction, but an invoice named by several
  // transactions with different amounts stays open.
  for (const candidates of groupBy(different, ({ view }) => view.invoice.id).values()) {
    if (candidates.length !== 1) continue
    const { view, tx, confidence: score, reasons } = candidates[0]!
    add({
      invoiceId: view.invoice.id,
      transactionId: tx.id,
      confidence: clampConfidence(score),
      reasons,
    })
  }
  return results
}
