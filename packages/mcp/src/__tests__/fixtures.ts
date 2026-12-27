import type { Invoice } from '@ksefnik/shared'

export const OWN_NIP = '5213456784'
export const SUPPLIER_NIP = '1234563218'
export const KSEF_NUMBER = '5265877635-20250826-0100001AF629-AF'
export const ACCOUNT = '61109010140000071219812874'

export function faXml(
  overrides: { number?: string; seller?: string; buyer?: string } = {},
): string {
  const { number = '1/01/2027', seller = OWN_NIP, buyer = SUPPLIER_NIP } = overrides
  return `<?xml version="1.0" encoding="UTF-8"?>
<Faktura xmlns="http://crd.gov.pl/wzor/2025/06/25/13775/">
<Naglowek><KodFormularza kodSystemowy="FA (3)" wersjaSchemy="1-0E">FA</KodFormularza><WariantFormularza>3</WariantFormularza></Naglowek>
<Podmiot1><DaneIdentyfikacyjne><NIP>${seller}</NIP><Nazwa>Alfa &lt;b&gt;</Nazwa></DaneIdentyfikacyjne></Podmiot1>
<Podmiot2><DaneIdentyfikacyjne><NIP>${buyer}</NIP><Nazwa>Beta</Nazwa></DaneIdentyfikacyjne></Podmiot2>
<Fa><KodWaluty>PLN</KodWaluty><P_1>2027-01-05</P_1><P_2>${number}</P_2><P_13_1>100</P_13_1><P_14_1>23</P_14_1><P_15>123</P_15>
<Adnotacje><P_18A>2</P_18A></Adnotacje><RodzajFaktury>VAT</RodzajFaktury>
<FaWiersz><NrWierszaFa>1</NrWierszaFa><P_7>Usługa</P_7><P_11>100</P_11><P_12>23</P_12></FaWiersz>
<Platnosc><TerminPlatnosci><Termin>2027-01-12</Termin></TerminPlatnosci><RachunekBankowy><NrRB>${ACCOUNT}</NrRB></RachunekBankowy></Platnosc></Fa></Faktura>`
}

export function costInvoice(overrides: Partial<Invoice> = {}): Invoice {
  return {
    id: crypto.randomUUID(),
    invoiceNumber: '1/01/2027',
    sellerNIP: SUPPLIER_NIP,
    sellerName: 'Beta',
    buyerNIP: OWN_NIP,
    grossAmount: 12300,
    currency: 'PLN',
    issueDate: '2027-01-05',
    ksefReference: KSEF_NUMBER,
    rawXml: faXml({ seller: SUPPLIER_NIP, buyer: OWN_NIP }),
    paymentAccount: ACCOUNT,
    lineItems: [{ lineNumber: 1, description: 'Usługa', netAmount: 10000, vatRate: 23 }],
    createdAt: '2027-01-05T10:00:00Z',
    ...overrides,
  }
}
