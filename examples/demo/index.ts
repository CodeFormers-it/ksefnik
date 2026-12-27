import { readFileSync } from 'node:fs'
import { createKsefnik, formatMinorUnits } from '@ksefnik/core'
import { invoiceIdFromKsefNumber } from '@ksefnik/shared'
import type { BankTransaction, Invoice } from '@ksefnik/shared'
import { createKsefSimulator } from '@ksefnik/simulator'

const OWN_NIP = '5213456784'
const MONTH = '2027-01'

// 1. Invented invoices, served by the simulator instead of KSeF. Amounts are in grosze.
function cost(ksefReference: string, fields: Partial<Invoice>): Invoice {
  return {
    id: invoiceIdFromKsefNumber(ksefReference),
    ksefReference,
    invoiceNumber: '',
    sellerNIP: '1234563218',
    sellerName: 'Zielony Dąb Sp. z o.o.',
    buyerNIP: OWN_NIP,
    grossAmount: 0,
    currency: 'PLN',
    issueDate: '2027-01-05',
    createdAt: new Date().toISOString(),
    ...fields,
  }
}

const invoices: Invoice[] = [
  cost('1234563218-20270105-0A1B2C3D4E5F-50', {
    invoiceNumber: 'ZD/1/01/2027',
    grossAmount: 123000,
  }),
  cost('1234563218-20270112-1122334455AA-1B', {
    invoiceNumber: 'ZD/2/01/2027',
    issueDate: '2027-01-12',
    grossAmount: 49200,
  }),
  cost('1234563218-20270120-00AA11BB22CC-25', {
    invoiceNumber: 'ZD/3/01/2027',
    issueDate: '2027-01-20',
    dueDate: '2027-02-19',
    grossAmount: 73800,
  }),
  {
    ...cost('5213456784-20270108-ABCDEF012345-61', {
      invoiceNumber: 'FV/1/01/2027',
      issueDate: '2027-01-08',
      grossAmount: 250000,
    }),
    sellerNIP: OWN_NIP,
    sellerName: 'Moja Firma Sp. z o.o.',
    buyerNIP: undefined,
    buyerName: 'Jezioro Sp. z o.o.',
  },
]

const { adapter } = createKsefSimulator({ scenario: 'happy-path', invoices })
const ksef = createKsefnik({ config: { nip: OWN_NIP, environment: 'test' }, adapter })

// 2. Fetch the invoices and import the statement. Pass bytes, so the encoding is detected.
const fetched = await ksef.invoices.fetch({ from: '2027-01-01', to: '2027-01-31' })
const statement = readFileSync(new URL('./wyciag.sta', import.meta.url))
const { added } = await ksef.bank.import(statement)
console.log(`${fetched.length} invoices from the simulator, ${added} transactions from the bank`)

// 3. The month report matches both sides and says what is missing.
const report = await ksef.reconciliation.month(MONTH)

const money = (amount: number, currency = 'PLN'): string =>
  `${formatMinorUnits(amount)} ${currency}`
const describeInvoice = (i: Invoice): string =>
  `${i.issueDate}  ${i.invoiceNumber}  ${money(i.grossAmount, i.currency)}  due ${i.dueDate ?? '-'}`
const describeTransaction = (t: BankTransaction): string =>
  `${t.date}  ${money(t.amount, t.currency)}  ${t.recipientName ?? t.senderName ?? '-'}  "${t.description}"`

function section(title: string, lines: string[]): void {
  console.log(`\n${title}: ${lines.length}`)
  for (const line of lines) console.log(`  ${line}`)
}

console.log(`\nReport for ${report.month}`)
console.log(`${report.costs.length} cost and ${report.sales.length} sales invoices`)
section(
  'Days without a statement',
  report.accounts.flatMap(({ account, missing }) =>
    missing.map(({ from, to }) => `${account}: ${from} to ${to}`),
  ),
)
section('Payments without an invoice', report.paymentsWithoutInvoice.map(describeTransaction))
section('Receipts without an invoice', report.receiptsWithoutInvoice.map(describeTransaction))
section('Unpaid cost invoices', report.unpaidCosts.map(describeInvoice))
section('Unpaid sales invoices', report.unpaidSales.map(describeInvoice))
section(
  'Transfers without the KSeF number required since 2027-01-01',
  report.transfersWithoutKsefNumber.map(
    ({ transaction, invoice }) =>
      `${describeTransaction(transaction)} for ${invoice.invoiceNumber}`,
  ),
)
section(
  'Other movements (fees, taxes, own transfers)',
  report.otherMovements.map(
    ({ kind, transaction }) => `${kind}: ${describeTransaction(transaction)}`,
  ),
)

// 4. Every match says why it was made.
const matching = await ksef.storage.getLatestReport()
const numbers = new Map(invoices.map((i) => [i.id, i.invoiceNumber]))
section(
  'Matched invoices',
  (matching?.matched ?? []).map(
    (m) => `${numbers.get(m.invoiceId)}  ${m.passName} (${m.confidence}%)  ${m.reasons.join('; ')}`,
  ),
)
