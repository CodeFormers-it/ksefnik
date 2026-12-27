import type { BankStatement } from '../schemas/index.js'

export interface BankStatementParser {
  bank: string
  /** `content` is already decoded to text; encoding is detected by the importer. */
  canParse(content: string): boolean
  parse(content: string): BankStatement[]
}
