import { describe, expect, it } from 'vitest'
import type { BankTransaction } from '@ksefnik/shared'
import { classifyTransaction } from '../../bank/index.js'
import type { TransactionKind } from '../../bank/index.js'
import { nrb } from './support.js'

const COMPANY = nrb('33330000', '1')
const OTHER_OWN = nrb('22220000', '2')

function tx(description: string, overrides: Partial<BankTransaction> = {}): BankTransaction {
  return {
    id: '00000000-0000-8000-8000-000000000001',
    date: '2027-01-04',
    amount: -10000,
    description,
    bank: 'mt940',
    raw: '',
    createdAt: '2027-01-04T10:00:00Z',
    ...overrides,
  }
}

describe('classifyTransaction', () => {
  const to = (counterpartyAccount: string) => ({ counterpartyAccount })
  const cases: Array<[TransactionKind, string, Partial<BankTransaction>]> = [
    ['tax', 'cokolwiek', to(nrb('10100071', '2221000000000000'))],
    ['tax', '/TI/N5213456784/OKR/26M12/SFP/VAT-7', {}],
    ['tax', 'PIT-4R za grudzien', to(COMPANY)],
    ['transfer', 'Faktura 5/2027 rozliczenie PIT-11', to(COMPANY)],
    ['social-insurance', 'cokolwiek', to(nrb('60000002', '0260000000000001'))],
    ['social-insurance', 'Składka ZUS 12/2026', {}],
    ['fee', 'Prowizja za przewalutowanie dot. karty', {}],
    ['fee', 'Opłata za przelew', {}],
    ['transfer', 'Opłata za hosting', to(COMPANY)],
    ['interest', 'Kapitalizacja odsetek', { amount: 12 }],
    ['interest', 'ODS - KRED. RACH. BIEŻ.', { recipientName: 'BANK' }],
    ['salary', 'Wynagrodzenie za grudzień', to(COMPANY)],
    ['transfer', 'Wynagrodzenie, faktura 5/2027', to(COMPANY)],
    ['card', 'Płatność kartą 04.01.2027', {}],
    ['card', 'DOP. MC 512345******1234 SKLEP', {}],
    ['cash', 'Wypłata gotówki w bankomacie', {}],
    ['own-transfer', 'Zasilenie', to(OTHER_OWN)],
    ['own-transfer', 'Przelew środków własnych', to(COMPANY)],
    ['transfer', 'FV/1/2027', { recipientName: 'ZIELONY DĄB' }],
    ['other', 'xyz', {}],
  ]
  for (const [kind, title, overrides] of cases) {
    it(`${kind}: ${title}`, () => {
      expect(classifyTransaction(tx(title, overrides), { ownAccounts: [OTHER_OWN] })).toBe(kind)
    })
  }
})
