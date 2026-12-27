import { stableUuid } from '@ksefnik/shared'
import type {
  BankTransaction,
  Invoice,
  ReconciliationPass,
  ReconciliationReport,
} from '@ksefnik/shared'
import { defaultPasses, runPipeline } from '../../matching/index.js'
import type { RunPipelineOpts } from '../../matching/index.js'
import { OAK, OWN, nrb } from '../bank/support.js'

export const OAK_ACCOUNT = nrb('33330000', '101')

/** Cost invoice of an invented supplier; `amount` in grosze. */
export function cost(id: string, amount: number, overrides: Partial<Invoice> = {}): Invoice {
  return {
    id: stableUuid(id),
    invoiceNumber: `FV/${id}/2027`,
    sellerNIP: OAK,
    sellerName: 'Zielony Dąb Sp. z o.o.',
    buyerNIP: OWN,
    grossAmount: amount,
    currency: 'PLN',
    issueDate: '2027-01-05',
    dueDate: '2027-01-19',
    createdAt: '2027-01-05T10:00:00Z',
    ...overrides,
  }
}

/** Sales invoice of the own company. */
export function sale(id: string, amount: number, overrides: Partial<Invoice> = {}): Invoice {
  return cost(id, amount, {
    sellerNIP: OWN,
    sellerName: 'Firma Testowa Sp. z o.o.',
    buyerNIP: OAK,
    buyerName: 'Zielony Dąb Sp. z o.o.',
    ...overrides,
  })
}

export function tx(
  id: string,
  amount: number,
  description = 'przelew',
  overrides: Partial<BankTransaction> = {},
): BankTransaction {
  return {
    id: stableUuid(id),
    date: '2027-01-19',
    amount,
    description,
    bank: 'mt940',
    raw: '',
    createdAt: '2027-01-19T10:00:00Z',
    ...overrides,
  }
}

export async function reconcile(
  invoices: Invoice[],
  transactions: BankTransaction[],
  opts: RunPipelineOpts & { passes?: ReconciliationPass[] } = {},
): Promise<ReconciliationReport & { pairs: string[] }> {
  const names = new Map<string, string>()
  const { passes = defaultPasses, ...rest } = opts
  const report = await runPipeline(invoices, transactions, passes, { ownNip: OWN, ...rest })
  for (const [i, invoice] of invoices.entries()) names.set(invoice.id, `i${i}`)
  for (const [i, transaction] of transactions.entries()) names.set(transaction.id, `t${i}`)
  const pairs = report.matched
    .map(
      (match) =>
        `${names.get(match.invoiceId)}-` +
        (match.transactionIds ?? [match.transactionId]).map((id) => names.get(id)).join('+') +
        ` ${match.passName} ${match.confidence}`,
    )
    .sort()
  return { ...report, pairs }
}
