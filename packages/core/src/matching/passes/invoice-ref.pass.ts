import type { MatchResult, ReconciliationPass } from '@ksefnik/shared'
import { matchNamedInvoices } from '../named-invoices.js'
import type { NamedInvoice, NamedTransaction } from '../named-invoices.js'
import { scopeOf } from '../scope.js'

const LOOSE_PENALTY = 8

export const invoiceRefPass: ReconciliationPass = {
  name: 'invoice-ref',
  order: 300,

  async run(context): Promise<MatchResult[]> {
    const scope = scopeOf(context)
    const views = context.invoices.map((invoice) => scope.view(invoice))
    const named: NamedTransaction[] = []
    for (const tx of context.transactions) {
      const strict: NamedInvoice[] = []
      const loose: NamedInvoice[] = []
      for (const view of views) {
        if (!scope.isPossible(view, tx)) continue
        const how = scope.namesInvoice(view, tx)
        if (how !== 'number' && how !== 'loose') continue
        // The title names a KSeF number of a different document.
        if (view.invoice.ksefReference && scope.identifiersOf(tx).ksefReferences.length > 0)
          continue
        const evidence = scope.counterparty(view, tx)
        if (evidence === 'conflict' || (view.number.weak && !evidence)) continue
        const reason = `Invoice number "${view.invoice.invoiceNumber}" found in the title`
        const target = how === 'number' ? strict : loose
        target.push({
          view,
          reason: how === 'number' ? reason : `${reason} in a different notation`,
          counterpartyConfirmed: evidence !== undefined,
          penalty: how === 'number' ? 0 : LOOSE_PENALTY,
        })
      }
      const found = strict.length > 0 ? strict : loose
      // Companies number alike: `1/10/2027` may be a sale and a cost at once.
      const confirmed = found.filter(({ counterpartyConfirmed }) => counterpartyConfirmed)
      const invoices = confirmed.length > 0 ? confirmed : found
      if (invoices.length > 0) named.push({ tx, invoices, unknown: 0 })
    }
    return matchNamedInvoices(named, { exact: 90, installments: 85, differentAmount: 75 })
  },
}
