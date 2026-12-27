import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { BankParseError } from '@ksefnik/shared'
import { parseBankStatements } from '../../bank/index.js'
import { FOX, LAKE, MILL, OAK, OWN, fixturesDir, identifier, nrb } from './support.js'

const load = (name: string): Uint8Array => readFileSync(join(fixturesDir, 'mt940', name))
const OWN_ACCOUNT = nrb('11110000', '1')

function statement(entries: string, closing = 'C270104PLN100,00'): string {
  return [
    ':20:MT940',
    `:25:/PL${OWN_ACCOUNT}`,
    ':28C:00001',
    ':60F:C270104PLN100,00',
    entries,
    `:62F:${closing}`,
    '-',
    '',
  ].join('\r\n')
}

describe('MT940: ING layout in CP852', () => {
  const [parsed, ...rest] = parseBankStatements(load('ing-cp852.sta'))
  const txs = parsed!.transactions

  it('reads the statement and skips the informational S940 entry', () => {
    expect(rest).toEqual([])
    expect(parsed).toMatchObject({
      format: 'mt940',
      account: OWN_ACCOUNT,
      currency: 'PLN',
      statementNumber: '00007',
      from: '2026-12-30',
      to: '2027-01-07',
      openingBalance: 1000000,
      closingBalance: 787301,
      warnings: [],
    })
    expect(txs).toHaveLength(8)
  })

  it('rebuilds a split payment cut into subfields and across the year end', () => {
    const ksef = identifier(OAK, '20270105', '0A1B2C3D4E5F')
    expect(txs[0]).toMatchObject({
      date: '2027-01-02',
      valueDate: '2026-12-31',
      amount: -123000,
      currency: 'PLN',
      account: OWN_ACCOUNT,
      counterpartyAccount: nrb('33330000', '101'),
      bankReference: '0020000000001',
      description: `/VAT/230,00/IDC/${OAK}/INV/${ksef}/TXT/usluga styczen`,
      recipientName: 'ZIELONY DĄB SPÓŁKA Z OGRANICZONĄ ODPOWIEDZIALNOŚCIĄ',
      recipientNIP: OAK,
      ksefReferences: [ksef],
      splitPayment: { vatAmount: 23000, nip: OAK, invoiceNumber: ksef, text: 'usluga styczen' },
    })
    expect(txs[0]!.raw.startsWith(':61:2612310102D1230,00')).toBe(true)
  })

  it('separates a KSeF number on its own line from the next words', () => {
    const ksef = identifier(FOX, '20270108', '1122334455AA')
    expect(txs[1]).toMatchObject({
      description: `${ksef} usluga utrzymania serwera i kopii zapasowych`,
      recipientName: 'RUDY LIS S.A.',
      recipientNIP: FOX,
    })
  })

  it('joins a word cut at the 35th character and takes the NIP out of the name', () => {
    expect(txs[2]).toMatchObject({
      amount: 250000,
      description: 'Zapłata za fakturę FV/1/01/2027 zgodnie z umową',
      senderName: 'JEZIORO SP. Z O.O.',
      senderNIP: LAKE,
    })
  })

  it('drops card data from the merchant and keeps bank-internal accounts out', () => {
    expect(txs[3]).toMatchObject({
      description: 'Płatność kartą 05.01.2027 89,99 PLN Karta',
      recipientName: 'SKLEP PAPIERNICZY ŚWIERK 616',
    })
    expect(txs[3]).not.toHaveProperty('counterpartyAccount')
    expect(txs[3]).not.toHaveProperty('recipientNIP')
  })

  it('does not take the payer in a tax title for the counterparty', () => {
    expect(txs[6]!.description).toBe(`/TI/N${OWN}/OKR/26M12/SFP/VAT-7`)
    expect(txs[6]).not.toHaveProperty('recipientNIP')
  })

  it('uses the operation number, not the mass payment id, as the bank reference', () => {
    expect(txs[7]).toMatchObject({ bankReference: '0020000000008', description: 'INV 200/03/F' })
  })
})

describe('MT940: UTF-8 with lines wrapped at 65 characters', () => {
  const pages = parseBankStatements(load('santander-wrapped.mt940x'))
  const txs = pages.flatMap((page) => page.transactions)

  it('reads both pages and their balances', () => {
    expect(pages.map((page) => page.statementNumber)).toEqual(['27001/1', '27001/2'])
    expect(pages.flatMap((page) => page.warnings)).toEqual([])
    expect(txs.map((tx) => tx.amount)).toEqual([-61500, -250, -250, -250, 100000, -20000])
  })

  it('undoes the wrapping inside words, numbers and tags', () => {
    const collective = identifier(MILL, 'IZ202701', '0F0E0D0C0B0A')
    expect(txs[0]).toMatchObject({
      description: `Zapłata zbiorcza za faktury ze stycznia ${collective}`,
      collectiveIdentifiers: [collective],
      recipientName: 'MŁYN WODNY Spółka z o.o.',
      recipientNIP: MILL,
      counterpartyAccount: nrb('44440000', '104'),
    })
  })

  it('does not report the own NIP as the sender of an incoming split payment', () => {
    expect(txs[4]).toMatchObject({
      senderName: 'JEZIORO SP. Z O.O.',
      splitPayment: { vatAmount: 18699, nip: OWN },
    })
    expect(txs[4]).not.toHaveProperty('senderNIP')
  })

  it('keeps a separator character that is part of the title', () => {
    expect(txs[5]).toMatchObject({
      description: 'Dostawa >20 kg i >10 sztuk, zamówienie nr 77',
      recipientName: 'JAN PRZYKŁADOWY',
    })
  })

  it('keeps identical fees apart, also across pages, and repeats ids on import', () => {
    expect(new Set(txs.map((tx) => tx.id)).size).toBe(6)
    const again = parseBankStatements(load('santander-wrapped.mt940x'))
    expect(again.flatMap((page) => page.transactions.map((tx) => tx.id))).toEqual(
      txs.map((tx) => tx.id),
    )
  })
})

describe('MT940: SWIFT envelope and other styles', () => {
  const [parsed] = parseBankStatements(load('sample.mt940'))
  const txs = parsed!.transactions

  it('reads bank references, 35-character subfields and plain text', () => {
    expect(parsed!.warnings).toEqual([])
    expect(txs[0]).toMatchObject({
      bankReference: 'BNK0001',
      description: 'FV/2026/03/001',
      recipientName: 'TECHSOLUTIONS SP Z OO',
    })
    expect(txs[1]).toMatchObject({
      description: 'Zaplata za uslugi reklamowe wykonane w lutym FV/2026/02/015',
      recipientName: 'KOLOROWE KREDKI SA',
    })
    expect(txs[2]).toMatchObject({
      senderNIP: '7000000564',
      counterpartyAccount: nrb('44440000', '103'),
    })
  })

  it('reverses the direction for RC and RD', () => {
    expect(txs.slice(3).map((tx) => tx.amount)).toEqual([-20000, 123000])
  })
})

describe('MT940: strictness', () => {
  it('warns about a balance that does not add up but returns the entries', () => {
    const [parsed] = parseBankStatements(
      statement(':61:2701040104D1,00NTRFNONREF\r\n:86:Zakup', 'C270104PLN98,00'),
    )
    expect(parsed!.transactions).toHaveLength(1)
    expect(parsed!.warnings).toHaveLength(1)
    expect(parsed!.warnings[0]).toContain('by -100')
  })

  it('accepts a funds code, no booking date and a debit balance', () => {
    const [parsed] = parseBankStatements(
      statement(':61:270104DN300,5NTRFNONREF\r\n:86:Zakup', 'D270104PLN200,50'),
    )
    expect(parsed).toMatchObject({ closingBalance: -20050, warnings: [] })
    expect(parsed!.transactions[0]).toMatchObject({ date: '2027-01-04', amount: -30050 })
  })

  it('does not attach statement information to the last entry', () => {
    const [parsed] = parseBankStatements(
      statement(':61:2701040104C0,01NTRFNONREF\r\n:86:Zakup', 'C270104PLN100,01') +
        ':86:NAME ACCOUNT OWNER:X',
    )
    expect(parsed!.transactions[0]!.description).toBe('Zakup')
  })

  it('fails on an unreadable entry, balance or date and names the line', () => {
    const parse = (text: string) => () => parseBankStatements(text)
    expect(parse(statement(':61:rubbish'))).toThrow(/line 5/)
    expect(parse(statement(':61:2713040104D1,00NTRFNONREF'))).toThrow(BankParseError)
    expect(parse(statement(':61:2701040104D1,00NTRFNONREF', 'C27PLN'))).toThrow(BankParseError)
  })

  it('covers the days up to the one the file was made on', () => {
    const covered = (reference: string) => {
      const text = statement(':61:2701020102C5,00NTRFNONREF', 'C270104PLN105,00')
      const [parsed] = parseBankStatements(text.replace(':20:MT940', `:20:${reference}`))
      return [parsed!.from, parsed!.to]
    }
    expect(covered('27020109025')).toEqual(['2027-01-02', '2027-01-31'])
    expect(covered('MT940')).toEqual(['2027-01-02', '2027-01-04'])
    expect(covered('99887766554')).toEqual(['2027-01-02', '2027-01-04'])
  })

  it('ignores a statement repeated in one file but keeps a repeated entry', () => {
    const fee = ':61:2701040104D1,00NTRFNONREF\r\n:86:Oplata'
    const text = statement(`${fee}\r\n${fee}`, 'C270104PLN98,00')
    const parsed = parseBankStatements(text + text)
    expect(parsed).toHaveLength(1)
    expect(parsed[0]!.transactions).toHaveLength(2)
    expect(parsed[0]!.warnings).toHaveLength(1)
  })
})
