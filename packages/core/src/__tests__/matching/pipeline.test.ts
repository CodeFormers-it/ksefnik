import { describe, expect, it } from 'vitest'
import type { Match, MatchDecision, ReconciliationPass } from '@ksefnik/shared'
import { defaultPasses } from '../../matching/index.js'
import { FOX, MILL, OAK, OWN, identifier, nrb } from '../bank/support.js'
import { OAK_ACCOUNT, cost, reconcile, sale, tx } from './support.js'

const K1 = identifier(OAK, '20270105', '0A1B2C3D4E5F')
const K2 = identifier(OAK, '20270106', '1A1B2C3D4E5F')
const K3 = identifier(OAK, '20270107', '2A1B2C3D4E5F')
const COLLECTIVE = identifier(OAK, 'IZ202701', '0A1B2C3D4E5F')

const toOak = { recipientNIP: OAK, recipientName: 'ZIELONY DĄB SP. Z O.O.' }
const fromOak = { senderNIP: OAK, senderName: 'ZIELONY DĄB SP. Z O.O.' }
const unnamed = { sellerName: undefined, buyerName: undefined }

const reasonsOf = (matches: Match[]): string => matches.flatMap((match) => match.reasons).join('\n')

describe('direction, side and currency', () => {
  it('matches a cost with money out and a sale with money in, by the NIP of the other party', async () => {
    const { pairs } = await reconcile(
      [cost('A', 12300), sale('B', 12300)],
      [tx('1', 12300, 'x', fromOak), tx('2', -12300, 'x', toOak)],
    )
    expect(pairs).toEqual(['i0-t1 exact 95', 'i1-t0 exact 95'])
  })

  it('never matches money going the wrong way, even with the right number', async () => {
    const title = `FV/A/2027 ${K1}`
    const { pairs } = await reconcile(
      [cost('A', 12300, { ksefReference: K1 })],
      [tx('1', 12300, title, fromOak)],
    )
    expect(pairs).toEqual([])
  })

  it('flips the direction for corrections', async () => {
    const { pairs } = await reconcile(
      [cost('A', -5000), sale('B', -7000)],
      [tx('1', 5000, 'zwrot', fromOak), tx('2', -7000, 'zwrot', toOak)],
    )
    expect(pairs).toEqual(['i0-t0 exact 95', 'i1-t1 exact 95'])
  })

  it('treats every invoice as a cost without the own NIP', async () => {
    const { pairs } = await reconcile([sale('B', 12300)], [tx('1', 12300, 'x', fromOak)], {
      ownNip: undefined,
    })
    expect(pairs).toEqual([])
  })

  it('requires the same currency in every pass', async () => {
    const { pairs } = await reconcile(
      [cost('A', 12300, { currency: 'EUR', ksefReference: K1 })],
      [tx('1', -12300, `FV/A/2027 ${K1}`, toOak), tx('2', -12300, 'x', { currency: 'PLN' })],
    )
    expect(pairs).toEqual([])
  })
})

describe('KSeF numbers', () => {
  it('wins over the amount and the date', async () => {
    const { pairs } = await reconcile(
      [cost('A', 12300, { ksefReference: K1 }), cost('B', 12300, { ksefReference: K2 })],
      [tx('1', -12300, K2, toOak), tx('2', -12300, `${K1.slice(0, 15)} ${K1.slice(15)}`, toOak)],
    )
    expect(pairs).toEqual(['i0-t1 ksef-ref 99', 'i1-t0 ksef-ref 99'])
  })

  it('reports a different amount with a lower confidence', async () => {
    const { pairs, matched } = await reconcile(
      [cost('A', 12300, { ksefReference: K1 })],
      [tx('1', -12000, K1)],
    )
    expect(pairs).toEqual(['i0-t0 ksef-ref 75'])
    expect(reasonsOf(matched)).toContain('Different amount: transfer -12000, invoice -12300')
  })

  it('pays several invoices named in one transfer, also net of a correction', async () => {
    const { pairs, unmatchedTransactions } = await reconcile(
      [
        cost('A', 10000, { ksefReference: K1 }),
        cost('B', 5000, { ksefReference: K2 }),
        cost('C', -2000, { ksefReference: K3 }),
      ],
      [tx('1', -13000, `${K1} ${K2} ${K3}`)],
    )
    expect(pairs).toEqual(['i0-t0 ksef-ref 99', 'i1-t0 ksef-ref 99', 'i2-t0 ksef-ref 99'])
    expect(unmatchedTransactions).toEqual([])
  })

  it('says so when the named invoices do not add up or are not all known', async () => {
    const { pairs, matched } = await reconcile(
      [cost('A', 10000, { ksefReference: K1 }), cost('B', 5000, { ksefReference: K2 })],
      [tx('1', -16000, `${K1} ${K2} ${K3}`)],
    )
    expect(pairs).toEqual(['i0-t0 ksef-ref 70', 'i1-t0 ksef-ref 70'])
    expect(reasonsOf(matched)).toMatch(/2 named invoices -15000\n1 other KSeF number/)
  })

  it('joins instalments that name the same invoice', async () => {
    const { pairs } = await reconcile(
      [cost('A', 10000, { ksefReference: K1 })],
      [tx('1', -6000, K1), tx('2', -4000, K1)],
    )
    expect(pairs).toEqual(['i0-t0+t1 ksef-ref 97'])
  })

  it('does not give a second payment of a settled invoice to another invoice', async () => {
    const { pairs, unmatchedTransactions } = await reconcile(
      [cost('A', 10000, { ksefReference: K1 }), cost('B', 10000, { ksefReference: K2 })],
      [tx('1', -10000, K1, toOak), tx('2', -10000, K1, { ...toOak, date: '2027-02-10' })],
    )
    expect(pairs).toEqual(['i0-t0 ksef-ref 99'])
    expect(unmatchedTransactions).toHaveLength(1)
  })

  it('resolves a collective identifier to the only combination with the exact sum', async () => {
    const invoices = [
      cost('A', 10000),
      cost('B', 5100, { issueDate: '2027-01-08' }),
      cost('C', 7700, { issueDate: '2027-01-12' }),
      cost('D', 17700, { sellerNIP: FOX }),
    ]
    const { pairs } = await reconcile(invoices, [tx('1', -17700, COLLECTIVE)])
    expect(pairs).toEqual(['i0-t0 ksef-ref 88', 'i2-t0 ksef-ref 88'])

    const ambiguous = [...invoices.slice(0, 3), cost('E', 2600), cost('F', 10000 - 2600)]
    const second = await reconcile(ambiguous, [tx('1', -17700, COLLECTIVE)])
    expect(second.pairs).toEqual([])
  })
})

describe('invoice numbers', () => {
  it('does not find 1/01/2027 inside 11/01/2027', async () => {
    const { pairs } = await reconcile(
      [
        cost('A', 10000, { invoiceNumber: '1/01/2027', ...unnamed }),
        cost('B', 10000, { invoiceNumber: '11/01/2027', ...unnamed }),
      ],
      [tx('1', -10000, 'FV 11/01/2027')],
    )
    expect(pairs).toEqual(['i1-t0 invoice-ref 90'])
  })

  it('takes the invoice named in the title among equal ones of the same seller', async () => {
    const { pairs, matched } = await reconcile(
      [cost('A', 10000), cost('B', 10000)],
      [tx('1', -10000, 'FV/B/2027', toOak)],
    )
    expect(pairs).toEqual(['i1-t0 exact 95'])
    expect(matched).toHaveLength(1)
  })

  it('needs the counterparty when the amount differs', async () => {
    const invoice = cost('A', 10000, { invoiceNumber: '1/01/2027' })
    const title = 'zaplata 1/01/2027'
    const other = { recipientNIP: FOX, recipientName: 'RUDY LIS S.A.' }
    expect((await reconcile([invoice], [tx('1', -9000, title)])).pairs).toEqual([])
    expect((await reconcile([invoice], [tx('1', -10000, title, other)])).pairs).toEqual([])
    const { pairs, matched } = await reconcile([invoice], [tx('1', -9000, title, toOak)])
    expect(pairs).toEqual(['i0-t0 invoice-ref 75'])
    expect(reasonsOf(matched)).toContain('Different amount')
  })

  it('accepts a missing month zero only when no other invoice could be meant', async () => {
    const invoice = cost('A', 10000, { invoiceNumber: '1/01/2027', ...unnamed })
    const twin = cost('B', 10000, { invoiceNumber: '1/1/2027', sellerNIP: FOX, ...unnamed })
    const loose = [tx('1', -10000, 'faktura 1 /1/20 27', { recipientName: 'X' })]
    expect((await reconcile([invoice], loose)).pairs).toEqual(['i0-t0 invoice-ref 82'])
    expect(
      (await reconcile([invoice, twin], loose, { passes: defaultPasses.slice(0, 3) })).pairs,
    ).toEqual([])
  })

  it('pays several numbered invoices with one transfer', async () => {
    const { pairs } = await reconcile(
      [cost('A', 10000), cost('B', 2500), cost('C', 12500)],
      [tx('1', -12500, 'FV/A/2027, FV/B/2027', toOak)],
    )
    expect(pairs).toEqual(['i0-t0 invoice-ref 90', 'i1-t0 invoice-ref 90'])
  })
})

describe('equal candidates', () => {
  it('leaves two identical invoices and one transfer to a person', async () => {
    const { pairs, unmatchedInvoices } = await reconcile(
      [cost('A', 10000), cost('B', 10000)],
      [tx('1', -10000, 'x', toOak)],
    )
    expect(pairs).toEqual([])
    expect(unmatchedInvoices).toHaveLength(2)
  })

  it('pairs a monthly subscription by due date and explains the choice', async () => {
    const months = ['2027-01', '2027-02', '2027-03']
    const invoices = months.map((month) =>
      cost(month, 4900, { issueDate: `${month}-01`, dueDate: `${month}-15` }),
    )
    const payments = [...months]
      .reverse()
      .map((month) => tx(`p${month}`, -4900, 'abonament', { ...toOak, date: `${month}-14` }))
    const { pairs, matched } = await reconcile(invoices, payments)
    expect(pairs).toEqual(['i0-t2 exact 95', 'i1-t1 exact 95', 'i2-t0 exact 95'])
    expect(reasonsOf(matched)).toContain('from the due date is closest')
  })
})

describe('invoices that need no transfer', () => {
  it('leaves zero totals alone and gives the transfer to the unpaid invoice', async () => {
    const { pairs } = await reconcile(
      [cost('A', 0, unnamed), cost('B', 10000, { paid: true }), cost('C', 10000)],
      [tx('1', 0, 'x', toOak), tx('2', -10000, 'x', toOak)],
    )
    expect(pairs).toEqual(['i2-t1 exact 95'])
  })

  it('does not match a paid invoice by amount alone', async () => {
    const paid = cost('A', 10000, { paid: true, ...unnamed })
    expect((await reconcile([paid], [tx('1', -10000)])).pairs).toEqual([])
    expect((await reconcile([paid], [tx('1', -10000, 'x', toOak)])).pairs).toEqual([
      'i0-t0 exact 95',
    ])
  })
})

describe('names, sums and amounts', () => {
  it('matches by the account from the invoice and by a similar name', async () => {
    const { pairs } = await reconcile(
      [
        cost('A', 10000, { paymentAccount: OAK_ACCOUNT }),
        cost('B', 20000),
        cost('C', 30000, { sellerNIP: FOX, sellerName: 'Papiernia Świerk S.A.' }),
      ],
      [
        tx('1', -10000, 'x', { counterpartyAccount: OAK_ACCOUNT }),
        tx('2', -20000, 'x', { recipientName: 'ZIELONY DAB SPOLKA Z O.O.' }),
        tx('3', -30000, 'Platnosc karta PAPIERNIA SWIERK KRAKOW'),
      ],
    )
    expect(pairs).toEqual(['i0-t0 exact 95', 'i1-t1 fuzzy 80', 'i2-t2 fuzzy 70'])
  })

  it('pays all open invoices of one counterparty with one transfer', async () => {
    const invoices = [
      cost('A', 1234),
      cost('B', 5678, { issueDate: '2027-01-09' }),
      cost('C', 9999, { sellerNIP: FOX, sellerName: 'Rudy Lis S.A.' }),
    ]
    const sum = tx('1', -6912, 'faktury', { recipientName: 'ZIELONY DĄB SP. Z O.O.' })
    expect((await reconcile(invoices, [sum])).pairs).toEqual([
      'i0-t0 collective 70',
      'i1-t0 collective 70',
    ])
    expect((await reconcile(invoices, [{ ...sum, amount: -6911 }])).pairs).toEqual([])
    expect((await reconcile(invoices, [{ ...sum, amount: 6912 }])).pairs).toEqual([])
  })

  it('joins partial payments only when they add up exactly and go the right way', async () => {
    const parts = [tx('1', -6000, 'cz. 1', toOak), tx('2', -4000, 'cz. 2', toOak)]
    expect((await reconcile([cost('A', 10000)], parts)).pairs).toEqual(['i0-t0+t1 partial 70'])
    expect((await reconcile([cost('A', 10100)], parts)).pairs).toEqual([])
    const wrongWay = [parts[0]!, tx('2', 4000, 'zwrot', fromOak)]
    expect((await reconcile([cost('A', 10000)], wrongWay)).pairs).toEqual([])
  })

  it('uses the amount alone only when exact, unique and the counterparty is unknown', async () => {
    const invoice = cost('A', 10000)
    expect((await reconcile([invoice], [tx('1', -10000)])).pairs).toEqual(['i0-t0 proximity 65'])
    expect((await reconcile([invoice], [tx('1', -9999)])).pairs).toEqual([])
    expect((await reconcile([invoice], [tx('1', 10000)])).pairs).toEqual([])
    const stranger = tx('1', -10000, 'x', { recipientName: 'JAN PRZYKŁADOWY' })
    expect((await reconcile([invoice], [stranger])).pairs).toEqual([])
    expect((await reconcile([invoice], [tx('1', -10000), tx('2', -10000)])).pairs).toEqual([])
  })

  it('uses the first word of the name for cards and payment intermediaries', async () => {
    const pine = (id: string, issueDate: string) =>
      cost(id, 7900, {
        sellerNIP: FOX,
        sellerName: 'Sosna eCommerce Sp. z o.o.',
        issueDate,
        dueDate: issueDate,
      })
    const viaAgent = (id: string, date: string) =>
      tx(id, -7900, 'Platnosc BLIK www.sosna24.example', { recipientName: 'Posrednik S.A.', date })
    const { pairs } = await reconcile(
      [pine('A', '2027-01-04'), pine('B', '2027-01-14'), cost('C', 7900, { paid: true })],
      [viaAgent('1', '2027-01-13'), viaAgent('2', '2027-01-03')],
    )
    expect(pairs).toEqual(['i0-t1 proximity 75', 'i1-t0 proximity 75'])
    const bank = cost('D', 7900, { sellerName: 'Bank Kominek S.A.' })
    const other = tx('3', -7900, 'x', { recipientName: 'Bank Inny S.A.' })
    expect((await reconcile([bank], [other])).pairs).toEqual([])
  })

  it('doubts a payment made weeks before the invoice and refuses one for another month', async () => {
    const invoice = cost('A', 9500, { invoiceNumber: 'F0080/011/27', issueDate: '2027-02-10' })
    const early = tx('1', -9500, 'uslugi', { ...toOak, date: '2027-01-11' })
    expect((await reconcile([invoice], [early])).pairs).toEqual(['i0-t0 exact 70'])
    // The invoice of the earlier month is not known here.
    const named = { ...early, description: '/TXT/F-A F0080 009 27' }
    expect((await reconcile([invoice], [named])).pairs).toEqual([])
  })

  it('does not let the VAT sweep of a split payment disturb instalments', async () => {
    const [main, vat] = [nrb('11110000', '1'), nrb('11110000', '2')]
    const { pairs } = await reconcile(
      [
        cost('A', 10000),
        sale('B', 12300, { invoiceNumber: 'FV/A/2027', buyerNIP: FOX, buyerName: 'Lis' }),
      ],
      [
        tx('1', -6000, 'cz. FV/A/2027', { ...toOak, account: main }),
        tx('2', -4000, 'doplata FV/A/2027', { ...toOak, account: main }),
        tx('3', -2300, '/VAT/23,00/INV/FV/A/2027', { account: main, counterpartyAccount: vat }),
        tx('4', 2300, '/VAT/23,00/INV/FV/A/2027', { account: vat, counterpartyAccount: main }),
        tx('5', 12300, 'FV/A/2027', { account: main, senderNIP: FOX }),
      ],
    )
    expect(pairs).toEqual(['i0-t0+t1 invoice-ref 85', 'i1-t4 exact 95'])
  })

  it('does not match fees, own transfers, taxes and social insurance by amount', async () => {
    const own = nrb('11110000', '1')
    const second = nrb('22220000', '2')
    const movements = [
      tx('1', -10000, 'Opłata za prowadzenie rachunku'),
      tx('2', -10000, 'zasilenie', { account: own, counterpartyAccount: second }),
      tx('3', -10000, 'xyz', { counterpartyAccount: nrb('10100071', '2221000000000000') }),
      tx('4', -10000, 'xyz', { counterpartyAccount: nrb('60000002', '0260000000000000') }),
    ]
    const elsewhere = tx('5', -1, 'xyz', { account: second })
    for (const movement of movements) {
      const { pairs } = await reconcile([cost('A', 10000, unnamed)], [movement, elsewhere])
      expect(pairs).toEqual([])
    }
  })
})

describe('decisions of a person', () => {
  const decide = (invoice: string, transaction: string, confirmed: boolean): MatchDecision => ({
    invoiceId: invoice,
    transactionId: transaction,
    confirmed,
    decidedAt: '2027-02-01T10:00:00Z',
  })

  it('come first, may join any records, and rejected pairs never return', async () => {
    const [a, b] = [cost('A', 10000), cost('B', 10000, { sellerNIP: MILL, sellerName: 'Młyn' })]
    const [t1, t2, t3] = [tx('1', -10000, 'x', toOak), tx('2', 300), tx('3', -9000)]
    const { pairs, matched, summary } = await reconcile([a, b], [t1, t2, t3], {
      decisions: [
        decide(a.id, t1.id, false),
        decide(b.id, t2.id, true),
        decide(b.id, t3.id, true),
        decide(a.id, t3.id, true),
        decide(a.id, t3.id, false),
      ],
    })
    expect(pairs).toEqual(['i1-t1+t2 decision 100'])
    expect(matched[0]!.confirmed).toBe(true)
    expect(summary.passBreakdown).toEqual({ decision: 1 })
  })

  it('a rejected pair makes room for the next candidate', async () => {
    const invoice = cost('A', 10000)
    const near = tx('1', -10000, 'x', toOak)
    const far = tx('2', -10000, 'x', { ...toOak, date: '2027-01-30' })
    const { pairs } = await reconcile([invoice], [near, far], {
      decisions: [decide(invoice.id, near.id, false)],
    })
    expect(pairs).toEqual(['i0-t1 exact 95'])
  })
})

describe('pipeline', () => {
  const plugin = (results: ReturnType<ReconciliationPass['run']>): ReconciliationPass => ({
    name: 'plugin',
    order: 50,
    run: () => results,
  })

  it('drops matches below minConfidence', async () => {
    const run = (minConfidence: number) =>
      reconcile([cost('A', 10000)], [tx('1', -10000)], { minConfidence })
    expect((await run(65)).matched).toHaveLength(1)
    expect((await run(66)).unmatchedInvoices).toHaveLength(1)
  })

  it('keeps one invoice per transaction when a plugin pass has no reason to share it', async () => {
    const [a, b, t] = [cost('A', 100), cost('B', 100), tx('1', -100)]
    const { pairs } = await reconcile([a, b], [t], {
      passes: [
        plugin(
          Promise.resolve([
            { invoiceId: a.id, transactionId: t.id, confidence: 60, reasons: [] },
            { invoiceId: b.id, transactionId: t.id, confidence: 70, reasons: [] },
          ]),
        ),
      ],
    })
    expect(pairs).toEqual(['i1-t0 plugin 70'])
  })

  it('rejects results about unknown records', async () => {
    const result = { invoiceId: 'x', transactionId: 'y', confidence: 60, reasons: [] }
    await expect(
      reconcile([cost('A', 100)], [tx('1', -100)], { passes: [plugin(Promise.resolve([result]))] }),
    ).rejects.toThrow(/unknown invoice/)
  })

  it('counts a record imported twice once', async () => {
    const invoice = cost('A', 10000)
    const payment = tx('1', -10000, 'x', toOak)
    const { pairs, summary } = await reconcile([invoice, invoice], [payment, { ...payment }])
    expect(pairs).toHaveLength(1)
    expect(summary).toMatchObject({ totalInvoices: 1, totalTransactions: 1, matchedCount: 1 })
  })
})
