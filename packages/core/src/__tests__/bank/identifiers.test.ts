import { describe, expect, it } from 'vitest'
import {
  extractCollectiveIdentifiers,
  extractKsefNumbers,
  parseSplitPayment,
} from '../../bank/identifiers.js'
import { FOX, OAK, identifier, nrb } from './support.js'

const KSEF = identifier(OAK, '20270105', '0A1B2C3D4E5F')
const OTHER = identifier(FOX, '20270108', '1122334455AA')
const COLLECTIVE = identifier(OAK, 'IZ202701', 'ABCDEF012345')

describe('identifier extraction', () => {
  it('finds a number broken at any position by a line end, space or continuation mark', () => {
    for (const mark of [' ', '\n', '\r\n', '|//', ' \n ']) {
      for (let at = 1; at < KSEF.length; at++) {
        const title = `Faktura ${KSEF.slice(0, at)}${mark}${KSEF.slice(at)} dziekujemy`
        expect(extractKsefNumbers(title)).toEqual([KSEF])
      }
    }
  })

  it('finds several numbers glued together, in lower case, and keeps kinds apart', () => {
    const title = `${KSEF}${OTHER}${COLLECTIVE}`.toLowerCase()
    expect(extractKsefNumbers(title)).toEqual([KSEF, OTHER])
    expect(extractCollectiveIdentifiers(title)).toEqual([COLLECTIVE])
  })

  it('rejects a wrong checksum, a wrong NIP and account numbers', () => {
    const last = KSEF.endsWith('0') ? '1' : '0'
    expect(extractKsefNumbers(KSEF.slice(0, -1) + last)).toEqual([])
    expect(extractKsefNumbers(identifier('7000000016', '20270105', '0A1B2C3D4E5F'))).toEqual([])
    const accounts = Array.from({ length: 300 }, (_, i) => nrb('10100071', String(i * 7919)))
    expect(extractKsefNumbers(accounts.join(' '))).toEqual([])
    expect(extractCollectiveIdentifiers(accounts.join(''))).toEqual([])
  })
})

describe('parseSplitPayment', () => {
  it('reads the fields and repairs a broken KSeF number', () => {
    const broken = `${KSEF.slice(0, 20)} ${KSEF.slice(20)}`
    expect(parseSplitPayment(`/VAT/1234,56/IDC/${OAK}/IN V/${broken}/TXT/usluga 1/2027`)).toEqual({
      vatAmount: 123456,
      nip: OAK,
      invoiceNumber: KSEF,
      text: 'usluga 1/2027',
    })
  })

  it('keeps slashes of an ordinary invoice number', () => {
    expect(parseSplitPayment(`/VAT/23,00/IDC/${OAK}/INV/FV/1/01/2027`)).toEqual({
      vatAmount: 2300,
      nip: OAK,
      invoiceNumber: 'FV/1/01/2027',
    })
  })

  it('returns undefined for other titles', () => {
    expect(parseSplitPayment('faktura VAT 12/2027')).toBeUndefined()
  })
})
