import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseFaXml } from '../../fa/index.js'

const fa2 = readFileSync(join(import.meta.dirname, 'fixtures/fa2-invoice.xml'), 'utf8')

function fa3(body: string, extra = ''): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<tns:Faktura xmlns:tns="http://crd.gov.pl/wzor/2025/06/25/13775/">
  <tns:Naglowek><tns:KodFormularza kodSystemowy="FA (3)" wersjaSchemy="1-0E">FA</tns:KodFormularza></tns:Naglowek>
  <tns:Podmiot1><tns:DaneIdentyfikacyjne><tns:NIP>5213456784</tns:NIP><tns:Nazwa>Alfa &amp; Beta</tns:Nazwa></tns:DaneIdentyfikacyjne></tns:Podmiot1>
  <tns:Podmiot2><tns:DaneIdentyfikacyjne><tns:BrakID>1</tns:BrakID></tns:DaneIdentyfikacyjne></tns:Podmiot2>
  <tns:Fa>${body}</tns:Fa>${extra}
</tns:Faktura>`
}

const required =
  '<tns:KodWaluty>EUR</tns:KodWaluty><tns:P_1>2027-01-05</tns:P_1><tns:P_2>1/01/2027</tns:P_2>'

describe('parseFaXml', () => {
  it('reads the header of an FA(2) invoice', () => {
    expect(parseFaXml(fa2)).toMatchObject({
      invoiceNumber: 'FV/2026/03/42',
      issueDate: '2026-03-15',
      sellerNip: '5252344078',
      sellerName: 'Acme Sp. z o.o.',
      buyerNip: '7010002137',
      currency: 'PLN',
      grossAmount: 123456,
    })
  })

  it('reads amounts, split payment, due date and accounts of an FA(3) invoice', () => {
    const invoice = parseFaXml(
      fa3(`${required}<tns:P_13_1>1000.10</tns:P_13_1><tns:P_14_1>230.02</tns:P_14_1><tns:P_14_1W>980.55</tns:P_14_1W>
        <tns:P_13_2>100</tns:P_13_2><tns:P_14_2>8</tns:P_14_2><tns:P_15>1338.12</tns:P_15>
        <tns:Adnotacje><tns:P_18A>1</tns:P_18A></tns:Adnotacje><tns:RodzajFaktury>VAT</tns:RodzajFaktury>
        <tns:FaWiersz><tns:NrWierszaFa>1</tns:NrWierszaFa><tns:P_7>Usługa</tns:P_7><tns:P_9A>1.005</tns:P_9A><tns:P_11>1000.1</tns:P_11><tns:P_12>23</tns:P_12></tns:FaWiersz>
        <tns:Platnosc><tns:TerminPlatnosci><tns:Termin>2027-01-12</tns:Termin></tns:TerminPlatnosci>
        <tns:TerminPlatnosci><tns:Termin>2027-01-19</tns:Termin></tns:TerminPlatnosci>
        <tns:RachunekBankowy><tns:NrRB>PL61 1090 1014 0000 0712 1981 2874</tns:NrRB></tns:RachunekBankowy></tns:Platnosc>`),
    )
    expect(invoice).toMatchObject({
      formCode: 'FA (3)',
      sellerName: 'Alfa & Beta',
      buyerNip: undefined,
      currency: 'EUR',
      netAmount: 110010,
      vatAmount: 23802,
      grossAmount: 133812,
      splitPayment: true,
      paid: false,
      dueDate: '2027-01-19',
      paymentAccounts: ['61109010140000071219812874'],
    })
    expect(invoice.lineItems).toEqual([
      expect.objectContaining({
        description: 'Usługa',
        unitNetPrice: 101,
        netAmount: 100010,
        vatRate: 23,
      }),
    ])
  })

  it('keeps the sign and the reference of a correction', () => {
    const invoice = parseFaXml(
      fa3(`${required}<tns:P_13_1>-10</tns:P_13_1><tns:P_14_1>-2.30</tns:P_14_1><tns:P_15>-12.30</tns:P_15>
        <tns:RodzajFaktury>KOR</tns:RodzajFaktury><tns:DaneFaKorygowanej><tns:NrFaKorygowanej>9/12/2026</tns:NrFaKorygowanej>
        <tns:NrKSeFFaKorygowanej>5213456784-20261201-0100001AF629-AF</tns:NrKSeFFaKorygowanej></tns:DaneFaKorygowanej>`),
    )
    expect(invoice).toMatchObject({
      kind: 'KOR',
      grossAmount: -1230,
      netAmount: -1000,
      vatAmount: -230,
    })
    expect(invoice.correctedInvoices).toEqual([
      { invoiceNumber: '9/12/2026', ksefReference: '5213456784-20261201-0100001AF629-AF' },
    ])
  })

  it('refuses a DOCTYPE, a foreign root and a missing total', () => {
    expect(() => parseFaXml('<!DOCTYPE x [<!ENTITY a "b">]><Faktura/>')).toThrow(/DOCTYPE/)
    expect(() => parseFaXml('<?xml version="1.0"?> <!-- x --> <!doctype x><Faktura/>')).toThrow(
      /DOCTYPE/,
    )
    const mentioned = `<!-- <!DOCTYPE x> -->${fa3(`${required}<tns:P_15>1&#48;</tns:P_15>`, '<!-- <!DOCTYPE -->')}`
    expect(parseFaXml(mentioned).grossAmount).toBe(1000)
    expect(() => parseFaXml('<NotFaktura/>')).toThrow(/Faktura/)
    expect(() => parseFaXml(fa3(required))).toThrow(/P_15/)
  })
})
