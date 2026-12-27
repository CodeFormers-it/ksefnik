import type { MatchResult, ReconciliationPass } from '@ksefnik/shared'
import { assignUnique, isWithin, timingOf, timingPenalty } from '../assignment.js'
import type { Candidate } from '../assignment.js'
import { scopeOf } from '../scope.js'

export const exactPass: ReconciliationPass = {
  name: 'exact',
  order: 200,

  async run(context): Promise<MatchResult[]> {
    const scope = scopeOf(context)
    const candidates: Candidate[] = []
    for (const invoice of context.invoices) {
      const view = scope.view(invoice)
      for (const tx of context.transactions) {
        if (tx.amount !== view.expected || !scope.isPossible(view, tx)) continue
        const evidence = scope.counterparty(view, tx)
        if (!evidence || evidence === 'conflict') continue
        if (evidence.kind !== 'nip' && evidence.kind !== 'account') continue
        const timing = timingOf(view, tx)
        if (!isWithin(timing, 60, 180) || scope.namesAnotherInvoice(view, tx)) continue
        candidates.push({
          view,
          tx,
          named: scope.namesInvoice(view, tx) !== undefined,
          confidence: 95 - timingPenalty(timing),
          reasons: [`Exact amount: ${tx.amount}`, evidence.reason],
        })
      }
    }
    return assignUnique(candidates)
  },
}
