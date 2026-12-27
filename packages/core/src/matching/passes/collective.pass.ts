import type { MatchResult, ReconciliationPass } from '@ksefnik/shared'
import { findExactGroup, groupBy, isWithin, timingOf } from '../assignment.js'
import { scopeOf } from '../scope.js'
import type { Evidence } from '../scope.js'

/** One transfer for all or a natural group of open invoices of one counterparty. */
export const collectivePass: ReconciliationPass = {
  name: 'collective',
  order: 425,

  async run(context): Promise<MatchResult[]> {
    const scope = scopeOf(context)
    const groups = [
      ...groupBy(
        context.invoices
          .filter((invoice) => !invoice.paid)
          .map((invoice) => scope.view(invoice))
          .filter((view) => view.counterpartyNip ?? view.counterpartyName),
        (view) => `${view.side}|${view.counterpartyNip ?? view.counterpartyName}`,
      ).values(),
    ].filter((group) => group.length > 1)

    const found: MatchResult[][] = []
    for (const tx of context.transactions) {
      const solutions = groups.flatMap((group) => {
        let evidence: Evidence | undefined
        const eligible = group.filter((view) => {
          if (!scope.isPossible(view, tx)) return false
          const known = scope.counterparty(view, tx)
          if (!known || known === 'conflict') return false
          evidence ??= known
          return isWithin(timingOf(view, tx), 3, 180) && !scope.namesAnotherInvoice(view, tx)
        })
        const paid = findExactGroup(
          eligible.map((view) => ({
            item: view,
            amount: view.expected,
            date: view.invoice.issueDate,
            dueDate: view.invoice.dueDate,
          })),
          tx.amount,
        )
        return paid && evidence ? [{ paid, evidence }] : []
      })
      if (solutions.length !== 1) continue
      const { paid, evidence } = solutions[0]!
      const sure = evidence.kind === 'nip' || evidence.kind === 'account'
      found.push(
        paid.map((view) => ({
          invoiceId: view.invoice.id,
          transactionId: tx.id,
          confidence: sure ? 80 : 70,
          reasons: [
            evidence.reason,
            `Transfer equals the exact sum of ${paid.length} open invoices of this counterparty`,
          ],
        })),
      )
    }
    // Two transfers that could each pay the same invoice are left to a person.
    const claims = groupBy(found.flat(), (result) => result.invoiceId)
    return found
      .filter((group) => group.every(({ invoiceId }) => claims.get(invoiceId)!.length === 1))
      .flat()
  },
}
