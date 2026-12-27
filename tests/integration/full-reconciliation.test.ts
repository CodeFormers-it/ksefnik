import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createKsefnik } from '@ksefnik/core'
import { invoiceIdFromKsefNumber } from '@ksefnik/shared'
import type { Invoice } from '@ksefnik/shared'
import { createKsefSimulator } from '@ksefnik/simulator'

const fixture = (name: string): Buffer =>
  readFileSync(join(import.meta.dirname, '../fixtures', name))

const OWN = '5213456784'
const OAK_KSEF = '7000000015-20270105-0A1B2C3D4E5F-B2'
const FOX_KSEF = '7000000127-20270108-1122334455AA-51'
const SALE_KSEF = '5213456784-20270110-ABCDEF012345-E9'

function invoice(ksefReference: string, overrides: Partial<Invoice>): Invoice {
  return {
    id: invoiceIdFromKsefNumber(ksefReference),
    invoiceNumber: 'FV/1',
    sellerNIP: ksefReference.slice(0, 10),
    buyerNIP: OWN,
    grossAmount: 0,
    currency: 'PLN',
    issueDate: '2027-01-05',
    ksefReference,
    createdAt: '2027-01-05T10:00:00Z',
    ...overrides,
  }
}

const invoices: Invoice[] = [
  invoice(OAK_KSEF, { invoiceNumber: 'ZD/17/2027', grossAmount: 123000 }),
  invoice(FOX_KSEF, { invoiceNumber: 'RL-3', grossAmount: 49200 }),
  invoice(SALE_KSEF, {
    invoiceNumber: 'FV/1/01/2027',
    buyerNIP: '7000000239',
    buyerName: 'Jezioro Sp. z o.o.',
    grossAmount: 250000,
  }),
  // Same amount as the card payment in the statement, but another seller.
  invoice('7000000340-20270105-AAAAAAAAAAAA-00', {
    invoiceNumber: 'M/9',
    sellerName: 'Młyn Wodny Sp. z o.o.',
    grossAmount: 8999,
  }),
]

describe('from KSeF and a bank file to a reconciled month', () => {
  it('matches an ING statement in CP852 and never duplicates on a second import', async () => {
    const { adapter } = createKsefSimulator({ scenario: 'happy-path', invoices })
    const ksef = createKsefnik({ config: { nip: OWN, environment: 'test' }, adapter })
    await ksef.invoices.fetch({ from: '2027-01-01', to: '2027-01-31' })

    const statement = fixture('mt940/ing-cp852.sta')
    await ksef.bank.import(statement)
    await ksef.bank.import(statement)
    const transactions = await ksef.bank.list()
    expect(transactions).toHaveLength(8)

    const report = await ksef.reconciliation.run(await ksef.invoices.list(), transactions)
    const matched = new Map(report.matched.map((match) => [match.invoiceId, match]))
    expect(matched.get(invoices[0]!.id)).toMatchObject({ passName: 'ksef-ref', confidence: 99 })
    expect(matched.get(invoices[1]!.id)).toMatchObject({ passName: 'ksef-ref', confidence: 99 })
    expect(matched.get(invoices[2]!.id)).toMatchObject({ passName: 'exact', confidence: 95 })
    expect(report.unmatchedInvoices.map((left) => left.invoiceNumber)).toEqual(['M/9'])
    expect(report.unmatchedTransactions).toHaveLength(5)
  })
})
