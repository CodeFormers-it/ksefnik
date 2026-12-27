import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { BankParseError } from '@ksefnik/shared'
import { parseBankStatements } from '../../bank/index.js'
import { FOX, LAKE, OAK, fixturesDir, identifier, nrb } from './support.js'

const load = (name: string): Buffer => readFileSync(join(fixturesDir, 'camt', name))

describe('CAMT.053', () => {
  it('reads version .02 with a returned transfer and a fee without a title', () => {
    const [parsed] = parseBankStatements(load('camt053-v02.xml'))
    const ksef = identifier(OAK, '20270105', '0A1B2C3D4E5F')
    expect(parsed).toMatchObject({
      format: 'camt',
      account: nrb('11110000', '1'),
      currency: 'PLN',
      statementNumber: '1',
      from: '2027-01-01',
      to: '2027-01-31',
      openingBalance: 1000000,
      closingBalance: 924700,
      warnings: [],
    })
    const [payment, returned, fee] = parsed!.transactions
    expect(payment).toMatchObject({
      date: '2027-01-11',
      valueDate: '2027-01-10',
      amount: -123000,
      bank: 'camt',
      bankReference: 'REF1',
      recipientName: 'ZIELONY DĄB SP. Z O.O.',
      recipientNIP: OAK,
      counterpartyAccount: nrb('33330000', '101'),
      ksefReferences: [ksef],
    })
    expect(payment!.raw).toMatch(/^<Ntry>[\s\S]*<\/Ntry>$/)
    // The roles of a returned transfer stay as in the original one.
    expect(returned).toMatchObject({ amount: 49200, senderName: 'RUDY LIS S.A.' })
    expect(fee).toMatchObject({ amount: -1500, description: 'Opłata za prowadzenie rachunku' })
  })

  it('reads version .08 with a prefix, splits a batch and keeps its total', () => {
    const [parsed] = parseBankStatements(load('camt053-v08.xml'))
    const txs = parsed!.transactions
    expect(txs.map((tx) => tx.amount)).toEqual([-123000, -49200, 30000])
    expect(txs[1]).toMatchObject({
      recipientName: 'RUDY LIS S.A.',
      recipientNIP: FOX,
      description: 'FV/7/2027',
      bankReference: 'BATCH1',
    })
    expect(txs[2]!.description).toBe('FS/1/2027 FS/2/2027')
    expect(new Set(txs.map((tx) => tx.id)).size).toBe(3)
    expect(parsed!.warnings).toHaveLength(2)
    expect(parsed!.warnings.join()).toMatch(/Entry 2 is a batch.*1 entries not booked/)
  })

  it('refuses a DOCTYPE and broken XML', () => {
    const xml = load('camt053-v02.xml').toString()
    const doctype = xml.replace('<Document', '<!DOCTYPE x [<!ENTITY a "b">]><Document')
    expect(() => parseBankStatements(doctype)).toThrow(BankParseError)
    expect(() => parseBankStatements(xml.replace('</Stmt>', ''))).toThrow(BankParseError)
  })

  it('fails on an entry without direction or with an unreadable amount', () => {
    const xml = load('camt053-v02.xml').toString()
    const entry = xml.indexOf('<Ntry>\n')
    const change = (from: string, to: string): string =>
      xml.slice(0, entry) + xml.slice(entry).replace(from, to)
    expect(() => parseBankStatements(change('<CdtDbtInd>DBIT</CdtDbtInd>', ''))).toThrow(
      /CdtDbtInd/,
    )
    expect(() => parseBankStatements(change('1230.00', '12x'))).toThrow(/unreadable amount/)
  })

  it('decodes many escaped characters', () => {
    const xml = load('camt053-v02.xml').toString()
    const title = 'A&amp;B '.repeat(3000)
    const [parsed] = parseBankStatements(xml.replace('usluga styczen', title))
    expect(parsed!.transactions[0]!.description).toContain('A&B A&B')
  })
})

describe('CAMT.052', () => {
  it('reads versions .02 and .08 without balances', () => {
    const [older] = parseBankStatements(load('camt052-v02.xml'))
    expect(older).toMatchObject({ format: 'camt', warnings: [] })
    expect(older!.transactions[0]).toMatchObject({ amount: -49200, recipientNIP: FOX })
    const [newer] = parseBankStatements(load('camt052-v08.xml'))
    expect(newer!.transactions[0]).toMatchObject({ amount: 250000, senderNIP: LAKE })
  })
})
