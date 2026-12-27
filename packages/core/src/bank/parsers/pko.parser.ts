import type { BankStatement, BankStatementParser } from '@ksefnik/shared'
import { hasCsvHeader, parseCsvStatement } from './csv-base.js'
import type { CsvLayout } from './csv-base.js'

const LAYOUT: CsvLayout = {
  bank: 'pko',
  delimiter: ',',
  columns: {
    date: 'Data operacji',
    valueDate: 'Data waluty',
    amount: 'Kwota',
    currency: 'Waluta',
    title: 'Tytuł',
    party: 'Opis nadawcy',
    nip: 'NIP',
  },
}

export class PkoParser implements BankStatementParser {
  bank = 'pko'

  canParse(content: string): boolean {
    return hasCsvHeader(content, LAYOUT)
  }

  parse(content: string): BankStatement[] {
    return parseCsvStatement(content, LAYOUT)
  }
}
