import { describe, expect, it } from 'vitest'
import { normalizeTitle, parseInvoiceNumber } from '../../matching/invoice-number.js'

const strict = (number: string, title: string): boolean =>
  parseInvoiceNumber(number).isIn(normalizeTitle(title))
const loose = (number: string, title: string): boolean =>
  parseInvoiceNumber(number).isLooselyIn(normalizeTitle(title))

describe('invoice number in a title', () => {
  it('needs token boundaries on both sides', () => {
    for (const title of [
      '11/01/2027',
      'FV 11/01/2027',
      '1/01/20271',
      'K/1/01/2027',
      '3/1/01/2027',
      '1/01/2027/K',
      '1/01/2027-2',
      'A1/01/2027',
    ]) {
      expect([title, strict('1/01/2027', title), loose('1/01/2027', title)]).toEqual([
        title,
        false,
        false,
      ])
    }
  })

  it('accepts usual surroundings, spacing and separators', () => {
    for (const title of [
      '1/01/2027',
      'zaplata za fv 1/01/2027, dziekuje',
      'FV/1/01/2027.',
      'FV1/01/2027',
      'nr.1/01/2027',
      '1 / 01 / 2027',
      '1_01_2027',
      '/VAT/23,00/IDC/7000000015/INV/1/01/2027/TXT/usluga',
    ]) {
      expect([title, strict('1/01/2027', title)]).toEqual([title, true])
    }
  })

  it('accepts month zeros, a missing prefix and broken digits only loosely', () => {
    for (const [number, title] of [
      ['1/01/2027', 'fv 1/1/2027'],
      ['1/1/2027', 'fv 1/01/2027'],
      ['FV/2027/03/7', '2027/3/7'],
      ['1/01/2027', '1/01/20 27'],
    ] as const) {
      expect([title, strict(number, title), loose(number, title)]).toEqual([title, false, true])
    }
    // Zeros outside of the month are part of the number.
    expect(loose('FV/2027/03/007', 'FV/2027/03/7')).toBe(false)
  })

  it('recognises another number of the same series, but not a month', () => {
    const sibling = (number: string, title: string): boolean =>
      parseInvoiceNumber(number).hasSiblingIn(normalizeTitle(title))
    expect(sibling('F0080796961/011/26', '/TXT/F-A F0080796961 009 26')).toBe(true)
    expect(sibling('2305/11/2027', 'Faktura nr: 2240/10/2027')).toBe(true)
    expect(sibling('12/2027', 'czynsz 11/2027')).toBe(false)
    expect(sibling('1/11/2027', 'zaplata z dnia 05.11.2027')).toBe(false)
  })

  it('stays fast for numbers crafted to slow it down', () => {
    const digits = normalizeTitle('1'.repeat(400))
    const started = performance.now()
    for (const separator of [' ', '/', '-', '.']) {
      for (const groups of [8, 60]) {
        const number = parseInvoiceNumber([...Array(groups).fill('111'), 'X'].join(separator))
        number.isIn(digits)
        number.isLooselyIn(digits)
        number.hasSiblingIn(digits)
      }
    }
    expect(performance.now() - started).toBeLessThan(2000)
  })

  it('accepts a number quoted without the office at its end only loosely', () => {
    expect(strict('400/10/2027/ADM', 'doplata FV 400/10/2027 738,00')).toBe(false)
    expect(loose('400/10/2027/ADM', 'doplata FV 400/10/2027 738,00')).toBe(true)
  })

  it('never matches a number without digits', () => {
    expect(strict('BRAK', 'brak')).toBe(false)
    expect(parseInvoiceNumber('7').weak).toBe(true)
  })
})
