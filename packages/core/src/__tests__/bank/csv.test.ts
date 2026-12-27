import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { BankParseError, UnsupportedBankFormatError } from '@ksefnik/shared'
import { detectBankFormat, parseBankStatements, readBankStatements } from '../../bank/index.js'
import { fixturesDir } from './support.js'

const HEADER =
  '#Data operacji;#Data księgowania;#Opis operacji;#Tytuł;#Nadawca/Odbiorca;#Numer konta;#Kwota;#Saldo po operacji;'
const row = (amount: string, date = '2027-01-04', balance = '1,00'): string =>
  `${date};${date};PRZELEW;Oplata;FIRMA;;${amount};${balance};`
const parse = (...rows: string[]) => parseBankStatements([HEADER, ...rows].join('\n'))[0]!

describe('CSV parsers', () => {
  const expected = {
    mbank: [-123000, -450000, 1500000, -89050, -780000],
    ing: [-123000, 1500000, -780000, 2250000],
    pko: [-123000, 1500000, -780000, 2250000],
    santander: [-123000, 1500000, -780000, 2250000],
  }
  for (const [bank, amounts] of Object.entries(expected)) {
    it(`detects and reads ${bank}`, async () => {
      const [parsed] = await readBankStatements(join(fixturesDir, `csv/${bank}-sample.csv`))
      expect(parsed!.format).toBe(bank)
      expect(parsed!.transactions.map((tx) => tx.amount)).toEqual(amounts)
      expect(parsed!.transactions[0]).toMatchObject({
        date: '2026-03-01',
        recipientName: 'TECHSOLUTIONS SP Z OO',
        currency: 'PLN',
      })
      expect(
        parsed!.transactions[1]!.amount < 0 || parsed!.transactions[1]!.senderName,
      ).toBeTruthy()
    })
  }

  it('reads thousands separators, also non-breaking spaces', () => {
    const texts = [
      '-1 230,00',
      '-1\u00a0230,00',
      '-1\u202f230,00',
      '-1.230,00',
      '-1,230.00',
      '-1230',
    ]
    expect(parse(...texts.map((text) => row(text))).transactions.map((tx) => tx.amount)).toEqual(
      texts.map(() => -123000),
    )
  })

  it('fails on an unreadable or ambiguous amount and on an unreadable date', () => {
    expect(() => parse(row('abc'))).toThrow(BankParseError)
    expect(() => parse(row('1.230'))).toThrow(BankParseError)
    expect(() => parse(row('1,00', '2027-02-30'))).toThrow(BankParseError)
    expect(() => parse(row('1,00', ''))).toThrow(BankParseError)
  })

  it('skips closing lines and reports a row without a booked amount', () => {
    const parsed = parse(
      row('-1,00'),
      row(''),
      ';;;;;;#Saldo końcowe;1,00;',
      'Dokument informacyjny',
    )
    expect(parsed.transactions).toHaveLength(1)
    expect(parsed.warnings).toHaveLength(1)
  })

  it('gives overlapping exports the same ids and keeps identical rows apart', () => {
    const first = parse(row('-2,50'), row('-2,50')).transactions.map((tx) => tx.id)
    const longer = parse(row('-2,50'), row('-2,50'), row('-9,00')).transactions.map((tx) => tx.id)
    expect(new Set(first).size).toBe(2)
    expect(longer.slice(0, 2)).toEqual(first)
  })

  it('rejects unknown content', () => {
    expect(detectBankFormat('random')).toBeNull()
    expect(() => parseBankStatements('random')).toThrow(UnsupportedBankFormatError)
  })
})
