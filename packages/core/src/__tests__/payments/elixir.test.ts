import { describe, expect, it } from 'vitest'
import { decodeBankFile } from '../../bank/index.js'
import { extractKsefNumbers, parseSplitPayment } from '../../bank/identifiers.js'
import { PaymentPackageError, buildElixirPackage } from '../../payments/index.js'
import type { PaymentOrder } from '../../payments/index.js'
import { FOX, OAK, OWN, identifier, nrb } from '../bank/support.js'

const FROM = nrb('11110000', '1')
const TO = nrb('33330000', '101')
const K1 = identifier(OAK, '20270105', '0A1B2C3D4E5F')
const K2 = identifier(FOX, '20270106', '1A1B2C3D4E5F')

const order: PaymentOrder = {
  date: '2027-01-15',
  amount: 123000,
  fromAccount: FROM,
  toAccount: `PL ${TO}`,
  senderName: 'Firma Testowa Sp. z o.o.',
  recipientName: 'Żółta Łąka Sp. z o.o.',
  recipientAddress: 'ul. Leśna 12\n00-001 Źródłowo',
  title: 'Faktura FV/1/01/2027',
}

const build = (...orders: PaymentOrder[]): string => decodeBankFile(buildElixirPackage(orders))
const titleOf = (record: string): string => /,\d{8},"([^"]*)","","",/.exec(record)![1]!
const problemsOf = (...orders: PaymentOrder[]): string[] => {
  try {
    buildElixirPackage(orders)
  } catch (error) {
    if (error instanceof PaymentPackageError) {
      return error.problems.map((problem) => `${problem.order}:${problem.field}`)
    }
    throw error
  }
  return []
}

describe('buildElixirPackage', () => {
  it('writes the documented record', () => {
    expect(build({ ...order, reference: 'ZAM-1' })).toBe(
      `110,20270115,123000,11110000,0,"${FROM}","${TO}",` +
        '"Firma Testowa Sp. z o.o.|||","Żółta Łąka Sp. z o.o.||ul. Leśna 12|00-001 Źródłowo",' +
        '0,33330000,"Faktura FV/1/01/2027|||","","","51","ZAM-1"\r\n',
    )
  })

  it('encodes CP852 by default and windows-1250 on request', () => {
    const only = (bytes: Uint8Array): string[] =>
      [...bytes].filter((byte) => byte > 127).map((byte) => byte.toString(16))
    const named = { ...order, recipientName: 'Łąka', recipientAddress: undefined }
    expect(only(buildElixirPackage([named]))).toEqual(['9d', 'a5'])
    expect(only(buildElixirPackage([named], { encoding: 'windows-1250' }))).toEqual(['a3', 'b9'])
  })

  it('gives every KSeF number a line of its own', () => {
    const title = titleOf(build({ ...order, title: 'uslugi', ksefReferences: [K1, K2] }))
    expect(title).toBe(`${K1}|${K2}|uslugi|`)
    expect(extractKsefNumbers(title.replaceAll('|', ''))).toEqual([K1, K2])
  })

  it('puts the KSeF number of a split payment into /INV/', () => {
    const record = build({
      ...order,
      title: 'usluga',
      ksefReferences: [K1],
      splitPayment: { vatAmount: 23005, nip: OAK },
    })
    const lines = titleOf(record).split('|')
    expect(record).toContain(',"53"\r\n')
    expect(lines).toHaveLength(4)
    expect(lines.every((line) => line.length <= 35)).toBe(true)
    expect(lines.join('')).toBe(`/VAT/230,05/IDC/${OAK}/INV/${K1}/TXT/usluga`)
    expect(parseSplitPayment(lines.join(''))).toMatchObject({ vatAmount: 23005, invoiceNumber: K1 })
  })

  it('marks a transfer to the tax office with class 71', () => {
    const title = `/TI/N${OWN}/OKR/26M12/SFP/VAT-7/TXT/doplata`
    const record = build({ ...order, title })
    expect(record).toContain(',"71"\r\n')
    expect(titleOf(record).replaceAll('|', '')).toBe(title)
  })

  it('collects the problems of all orders and never truncates', () => {
    expect(
      problemsOf(
        { ...order, amount: 0, toAccount: FROM, currency: 'EUR', date: '2027-02-30' },
        { ...order, fromAccount: TO.replace(/^../, '00'), title: 'cytat "x" | y' },
        { ...order, title: 'slowo '.repeat(30), recipientName: 'x'.repeat(71) },
        { ...order, title: '', ksefReferences: [`${K1.slice(0, -2)}ZZ`] },
      ),
    ).toEqual([
      '0:date',
      '0:amount',
      '0:currency',
      '0:toAccount',
      '1:fromAccount',
      '1:title',
      '2:recipientName',
      '2:title',
      '3:ksefReferences',
    ])
    expect(problemsOf()).toEqual(['0:orders'])
  })

  it('validates split payment and tax titles', () => {
    const split = { vatAmount: 23000, nip: OAK }
    expect(
      problemsOf(
        { ...order, splitPayment: { vatAmount: 123001, nip: '7000000016' } },
        { ...order, splitPayment: split, ksefReferences: [K1, K2] },
        { ...order, splitPayment: split, title: 'x'.repeat(36) },
        { ...order, splitPayment: split, title: undefined },
        { ...order, title: '/TI/N1/OKR/zle' },
      ),
    ).toEqual([
      '0:splitPayment.vatAmount',
      '0:splitPayment.nip',
      '1:ksefReferences',
      '2:title',
      '3:title',
      '4:title',
    ])
  })
})
