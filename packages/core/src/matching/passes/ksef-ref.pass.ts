import type { BankTransaction, MatchResult, ReconciliationPass } from '@ksefnik/shared'
import { findExactGroup, groupBy } from '../assignment.js'
import { matchNamedInvoices } from '../named-invoices.js'
import type { NamedTransaction } from '../named-invoices.js'
import { scopeOf } from '../scope.js'
import type { InvoiceView, ReconciliationScope } from '../scope.js'

/**
 * A collective identifier names no invoices, only their issuer. The transfer
 * must equal exactly one combination of that issuer's open invoices.
 */
function matchCollective(
  tx: BankTransaction,
  identifiers: readonly string[],
  views: readonly InvoiceView[],
  scope: ReconciliationScope,
): MatchResult[] {
  const issuers = new Set(identifiers.map((identifier) => identifier.slice(0, 10)))
  const candidates = views.filter(
    (view) =>
      issuers.has(view.invoice.sellerNIP) &&
      !view.invoice.paid &&
      scope.isPossible(view, tx) &&
      scope.counterparty(view, tx) !== 'conflict',
  )
  // For sales the issuer is the company itself, so buyers are tried one by one.
  const solutions = [
    ...groupBy(candidates, (view) => view.counterpartyNip ?? view.counterpartyName).values(),
  ]
    .map((group) =>
      findExactGroup(
        group.map((view) => ({
          item: view,
          amount: view.expected,
          date: view.invoice.issueDate,
          dueDate: view.invoice.dueDate,
        })),
        tx.amount,
        { exhaustive: true },
      ),
    )
    .filter((group) => group !== undefined)
  if (solutions.length !== 1) return []
  const group = solutions[0]!
  return group.map((view) => ({
    invoiceId: view.invoice.id,
    transactionId: tx.id,
    confidence: 88,
    reasons: [
      `Collective identifier ${identifiers.join(', ')} found in the title`,
      `Transfer equals the sum of ${group.length} open invoice(s) of ${view.invoice.sellerNIP}`,
    ],
  }))
}

export const ksefRefPass: ReconciliationPass = {
  name: 'ksef-ref',
  order: 100,

  async run(context): Promise<MatchResult[]> {
    const scope = scopeOf(context)
    const views = context.invoices.map((invoice) => scope.view(invoice))
    const byReference = groupBy(
      views.filter((view) => view.invoice.ksefReference),
      (view) => view.invoice.ksefReference!,
    )
    const named: NamedTransaction[] = []
    const collective: Array<{ tx: BankTransaction; identifiers: string[] }> = []
    for (const tx of context.transactions) {
      const { ksefReferences, collectiveIdentifiers } = scope.identifiersOf(tx)
      const invoices = ksefReferences.flatMap((reference) =>
        (byReference.get(reference) ?? [])
          .filter((view) => scope.isPossible(view, tx))
          .map((view) => ({
            view,
            reason: `KSeF number ${reference} found in the title`,
            counterpartyConfirmed: true,
            penalty: 0,
          })),
      )
      if (invoices.length > 0) {
        named.push({ tx, invoices, unknown: ksefReferences.length - invoices.length })
      } else if (collectiveIdentifiers.length > 0 && ksefReferences.length === 0) {
        collective.push({ tx, identifiers: collectiveIdentifiers })
      }
    }

    const results = matchNamedInvoices(named, {
      exact: 99,
      installments: 97,
      differentAmount: 75,
    })
    const settled = new Set(results.map((result) => result.invoiceId))
    const open = views.filter((view) => !settled.has(view.invoice.id))
    const groups = collective.map(({ tx, identifiers }) =>
      matchCollective(tx, identifiers, open, scope),
    )
    const claims = groupBy(groups.flat(), (result) => result.invoiceId)
    for (const group of groups) {
      if (group.every((result) => claims.get(result.invoiceId)!.length === 1))
        results.push(...group)
    }
    return results
  },
}
