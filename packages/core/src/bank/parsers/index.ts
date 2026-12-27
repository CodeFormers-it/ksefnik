import type { BankStatementParser } from '@ksefnik/shared'
import { CamtParser } from './camt.parser.js'
import { IngParser } from './ing.parser.js'
import { MbankParser } from './mbank.parser.js'
import { Mt940Parser } from './mt940.parser.js'
import { PkoParser } from './pko.parser.js'
import { SantanderParser } from './santander.parser.js'

export { CamtParser, IngParser, MbankParser, Mt940Parser, PkoParser, SantanderParser }

const defaultParsers: readonly BankStatementParser[] = [
  new CamtParser(),
  new Mt940Parser(),
  new MbankParser(),
  new IngParser(),
  new PkoParser(),
  new SantanderParser(),
]

export function getDefaultParsers(): BankStatementParser[] {
  return [...defaultParsers]
}
