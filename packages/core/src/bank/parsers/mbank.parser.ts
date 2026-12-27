import type { BankStatement, BankStatementParser } from '@ksefnik/shared'
import { hasCsvHeader, parseCsvStatement } from './csv-base.js'
import type { CsvLayout } from './csv-base.js'

const LAYOUT: CsvLayout = {
  bank: 'mbank',
  delimiter: ';',
  columns: {
    date: '#Data operacji',
    valueDate: '#Data księgowania',
    amount: '#Kwota',
    title: '#Tytuł',
    party: '#Nadawca/Odbiorca',
    account: '#Numer konta',
  },
}

export class MbankParser implements BankStatementParser {
  bank = 'mbank'

  canParse(content: string): boolean {
    return hasCsvHeader(content, LAYOUT)
  }

  parse(content: string): BankStatement[] {
    return parseCsvStatement(content, LAYOUT)
  }
}
