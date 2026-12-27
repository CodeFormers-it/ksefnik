import type { MatchResult, ReconciliationPass } from '@ksefnik/shared'
import { findExactGroup, groupBy, isWithin, timingOf } from '../assignment.js'
import { scopeOf } from '../scope.js'
import type { Evidence } from '../scope.js'

/** Several transfers of one counterparty that add up to exactly one invoice. */
export const partialPass: ReconciliationPass = {
  name: 'partial',
  order: 450,

  async run(context): Promise<MatchResult[]> {
    const scope = scopeOf(context)
    const results: MatchResult[] = []
    for (const invoice of context.invoices) {
      if (invoice.paid) continue
      const view = scope.view(invoice)
      let evidence: Evidence | undefined
      const payments = context.transactions.filter((tx) => {
        if (Math.sign(tx.amount) !== Math.sign(view.expected)) return false
        if (!scope.isPossible(view, tx)) return false
        const known = scope.counterparty(view, tx)
        if (!known || known === 'conflict') return false
        if (known.kind !== 'nip' && known.kind !== 'account') return false
        evidence ??= known
        return isWithin(timingOf(view, tx), 60, 180) && !scope.namesAnotherInvoice(view, tx)
      })
      const group = findExactGroup(
        payments.map((tx) => ({ item: tx, amount: tx.amount, date: tx.date })),
        view.expected,
      )
      if (!group || !evidence) continue
      const ids = group.map((tx) => tx.id)
      results.push({
        invoiceId: invoice.id,
        transactionId: ids[0]!,
        transactionIds: ids,
        confidence: 70,
        reasons: [evidence.reason, `${ids.length} transfers add up to the exact amount`],
      })
    }
    const claims = groupBy(
      results.flatMap((result) => result.transactionIds!),
      (id) => id,
    )
    return results.filter((result) =>
      result.transactionIds!.every((id) => claims.get(id)!.length === 1),
    )
  },
}
