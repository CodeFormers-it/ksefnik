import type { MatchResult, ReconciliationPass } from '@ksefnik/shared'
import { assignUnique, isWithin, timingOf, timingPenalty } from '../assignment.js'
import type { Candidate } from '../assignment.js'
import { scopeOf } from '../scope.js'

export const fuzzyPass: ReconciliationPass = {
  name: 'fuzzy',
  order: 400,

  async run(context): Promise<MatchResult[]> {
    const scope = scopeOf(context)
    const candidates: Candidate[] = []
    for (const invoice of context.invoices) {
      const view = scope.view(invoice)
      for (const tx of context.transactions) {
        if (tx.amount !== view.expected || !scope.isPossible(view, tx)) continue
        const evidence = scope.counterparty(view, tx)
        if (!evidence || evidence === 'conflict') continue
        // What NIP or account could not settle must not be settled by the name.
        if (evidence.kind !== 'name' && evidence.kind !== 'title-name') continue
        const timing = timingOf(view, tx)
        if (!isWithin(timing, 45, 90) || scope.namesAnotherInvoice(view, tx)) continue
        candidates.push({
          view,
          tx,
          confidence: (evidence.kind === 'title-name' ? 70 : 80) - timingPenalty(timing),
          reasons: [evidence.reason, `Exact amount: ${tx.amount}`],
        })
      }
    }
    return assignUnique(candidates)
  },
}
