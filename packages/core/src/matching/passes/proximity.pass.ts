import type { MatchResult, ReconciliationPass } from '@ksefnik/shared'
import { assignUnique, isWithin, timingOf } from '../assignment.js'
import type { Candidate } from '../assignment.js'
import { counterpartyNameOf, scopeOf } from '../scope.js'

const MAX_DAYS = 30
/** Kinds of movement that may pay an invoice although nothing says which one. */
const PAYING_KINDS = new Set(['transfer', 'card', 'other'])

/**
 * Amount and date, supported by the first word of the name (`OVHcloud`,
 * `www.dhl24.pl`) or, when the counterparty is unknown, by nothing else.
 */
export const proximityPass: ReconciliationPass = {
  name: 'proximity',
  order: 500,

  async run(context): Promise<MatchResult[]> {
    const scope = scopeOf(context)
    const branded: Candidate[] = []
    const unknown: Candidate[] = []
    for (const invoice of context.invoices) {
      const view = scope.view(invoice)
      for (const tx of context.transactions) {
        if (tx.amount !== view.expected || !scope.isPossible(view, tx)) continue
        if (!PAYING_KINDS.has(scope.kind(tx))) continue
        // Evidence that survived the earlier passes was ambiguous.
        if (scope.counterparty(view, tx) || scope.namesAnotherInvoice(view, tx)) continue

        const timing = timingOf(view, tx)
        const closeness = 1 - Math.min(timing.toDueDate, MAX_DAYS) / MAX_DAYS
        const amount = `Exact amount: ${tx.amount}`
        const brand = scope.brand(view, tx)
        if (brand && isWithin(timing, 14, MAX_DAYS)) {
          branded.push({
            view,
            tx,
            confidence: 60 + 15 * closeness,
            reasons: [amount, `"${brand}" appears in the payment`],
          })
          continue
        }
        // Two known names that are not similar speak against the pair.
        const namesDiffer = view.counterpartyName && counterpartyNameOf(tx)
        if (invoice.paid || namesDiffer || !isWithin(timing, 3, MAX_DAYS)) continue
        unknown.push({
          view,
          tx,
          confidence: 50 + 15 * closeness,
          reasons: [amount, `Counterparty unknown, ${timing.toDueDate} day(s) from the due date`],
        })
      }
    }
    const results = assignUnique(branded)
    const taken = new Set(results.flatMap((r) => [r.invoiceId, r.transactionId]))
    const free = unknown.filter(({ view, tx }) => !taken.has(view.invoice.id) && !taken.has(tx.id))
    return [...results, ...assignUnique(free)]
  },
}
