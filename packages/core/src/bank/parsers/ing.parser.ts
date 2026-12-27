import type { BankStatement, BankStatementParser } from '@ksefnik/shared'
import { hasCsvHeader, parseCsvStatement } from './csv-base.js'
import type { CsvLayout } from './csv-base.js'

const LAYOUT: CsvLayout = {
  bank: 'ing',
  delimiter: ';',
  columns: {
    date: 'Data transakcji',
    amount: 'Kwota transakcji (waluta rachunku)',
    currency: 'Waluta',
    title: 'Tytuł',
    party: 'Dane kontrahenta',
    details: 'Szczegóły',
    account: 'Nr rachunku',
  },
}

export class IngParser implements BankStatementParser {
  bank = 'ing'

  canParse(content: string): boolean {
    return hasCsvHeader(content, LAYOUT)
  }

  parse(content: string): BankStatement[] {
    return parseCsvStatement(content, LAYOUT)
  }
}
