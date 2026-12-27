import type { BankStatement, BankStatementParser } from '@ksefnik/shared'
import { hasCsvHeader, parseCsvStatement } from './csv-base.js'
import type { CsvLayout } from './csv-base.js'

const LAYOUT: CsvLayout = {
  bank: 'santander',
  delimiter: ';',
  columns: {
    date: 'Data operacji',
    valueDate: 'Data waluty',
    amount: 'Kwota operacji',
    title: 'Tytuł',
    party: 'Nadawca/Odbiorca',
    account: 'Numer rachunku',
  },
}

export class SantanderParser implements BankStatementParser {
  bank = 'santander'

  canParse(content: string): boolean {
    return hasCsvHeader(content, LAYOUT)
  }

  parse(content: string): BankStatement[] {
    return parseCsvStatement(content, LAYOUT)
  }
}
