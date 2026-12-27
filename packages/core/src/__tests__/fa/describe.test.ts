import { describe, expect, it } from 'vitest'
import { describeInvoice, formatMinorUnits } from '../../fa/index.js'

const xml = (body = '', account = '61109010140000071219812874') => `<Faktura>
<Podmiot1><DaneIdentyfikacyjne><NIP>5213456784</NIP><Nazwa>Alfa</Nazwa></DaneIdentyfikacyjne></Podmiot1>
<Podmiot2><DaneIdentyfikacyjne><NIP>7010002137</NIP><Nazwa>Beta</Nazwa></DaneIdentyfikacyjne></Podmiot2>
<Fa><KodWaluty>PLN</KodWaluty><P_1>2027-01-05</P_1><P_2>1/01/2027</P_2><P_13_1>1000</P_13_1><P_14_1>230</P_14_1><P_15>1230</P_15>
${body}<Platnosc><TerminPlatnosci><Termin>2027-01-12</Termin></TerminPlatnosci><RachunekBankowy><NrRB>${account}</NrRB></RachunekBankowy></Platnosc></Fa></Faktura>`

describe('describeInvoice', () => {
  it('names the parties, the total, the due date and the account', () => {
    const { lines, warnings } = describeInvoice(xml(), '2027-01-05')
    const text = lines.join('\n')
    expect(text).toContain('Nabywca: Beta (NIP 7010002137)')
    expect(text).toContain('Do zapłaty: 1 230,00 PLN (netto 1 000,00 PLN, VAT 230,00 PLN)')
    expect(text).toContain('Termin płatności: 2027-01-12\nRachunek: 61109010140000071219812874')
    expect(warnings).toEqual([])
  })

  it('shows every account, the factor, a payment link and other parties', () => {
    const second = '27114020040000300201355387'
    const { lines, warnings } = describeInvoice(
      xml()
        .replace(
          '<Fa>',
          '<Podmiot3><DaneIdentyfikacyjne><NIP>1234563218</NIP><Nazwa>Gamma</Nazwa></DaneIdentyfikacyjne></Podmiot3><Fa>',
        )
        .replace(
          '</Platnosc>',
          `<Zaplacono>1</Zaplacono><RachunekBankowyFaktora><NrRB>${second}</NrRB></RachunekBankowyFaktora><LinkDoPlatnosci>https://pay.example/1</LinkDoPlatnosci></Platnosc>`,
        ),
      '2027-01-05',
    )
    const text = lines.join('\n')
    expect(text).toContain('Dodatkowy podmiot: Gamma (NIP 1234563218)')
    expect(text).toContain('Rachunek: 61109010140000071219812874')
    expect(text).toContain(`Rachunek faktora: ${second}`)
    expect(text).toContain('Link do płatności: https://pay.example/1')
    expect(warnings).toEqual(['Faktura podaje 2 rachunki do zapłaty'])
  })

  it('warns about accounts and links hidden in notes', () => {
    const note =
      '</Fa><Stopka><Informacje><StopkaFaktury>Nowe konto: 27 1140 2004 0000 3002 0135 5387, http://pay.example</StopkaFaktury></Informacje></Stopka>'
    const { warnings } = describeInvoice(xml().replace('</Fa>', note), '2027-01-05')
    expect(warnings).toEqual([
      'W treści jest rachunek spoza danych do płatności: 27114020040000300201355387',
      'W treści jest link: http://pay.example',
    ])
  })

  it('reads character references the way KSeF does and refuses other encodings', () => {
    const { lines, warnings } = describeInvoice(
      xml('<RodzajFaktury>&#75;OR</RodzajFaktury><Adnotacje><P_18A>&#x31;</P_18A></Adnotacje>'),
      '2027-01-05',
    )
    expect(lines[0]).toMatch(/^Faktura korygująca/)
    expect(lines.join()).toContain('podzielonej płatności: tak')
    expect(warnings).toEqual([])
    expect(
      describeInvoice(xml('<RodzajFaktury>XYZ</RodzajFaktury>'), '2027-01-05').warnings,
    ).toEqual(['Nieznany rodzaj faktury: XYZ'])
    expect(() => describeInvoice(`<?xml version="1.0" encoding="UTF-7"?>${xml()}`, '')).toThrow(
      /UTF-8/,
    )
  })

  it('warns about a mistyped account and another issue date', () => {
    const { warnings } = describeInvoice(xml('', '61109010140000071219812875'), '2027-01-06')
    expect(warnings).toHaveLength(2)
  })

  it('shows names without terminal codes and direction overrides', () => {
    const { lines } = describeInvoice(xml().replace('Beta', 'Be\u202Eta\u001B[2J'), '2027-01-05')
    expect(lines.join('\n')).toContain('Nabywca: Beta [2J (NIP 7010002137)')
  })
})

describe('formatMinorUnits', () => {
  it.each([
    [0, '0,00'],
    [5, '0,05'],
    [-123456, '-1 234,56'],
    [123456789, '1 234 567,89'],
  ])('%i -> %s', (value, text) => expect(formatMinorUnits(value)).toBe(text))
})
