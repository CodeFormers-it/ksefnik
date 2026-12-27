import { readFile } from 'node:fs/promises'
import { UnsupportedBankFormatError } from '@ksefnik/shared'
import type { BankStatement, BankStatementParser } from '@ksefnik/shared'
import { decodeBankFile } from './encoding.js'
import { getDefaultParsers } from './parsers/index.js'

export { classifyTransaction } from './classify.js'
export type { TransactionKind } from './classify.js'
export { decodeBankFile } from './encoding.js'
export {
  extractCollectiveIdentifiers,
  extractKsefNumbers,
  parseSplitPayment,
} from './identifiers.js'
export { extractFirstNIP, extractNIPs } from './nip-extractor.js'
export * from './parsers/index.js'

export interface ParseBankStatementsOpts {
  /** Tried in order; the first one that recognises the content is used. */
  parsers?: BankStatementParser[]
}

function findParser(
  content: string,
  parsers: readonly BankStatementParser[],
): BankStatementParser | undefined {
  return parsers.find((parser) => parser.canParse(content))
}

/** Name of the parser that recognises the content, or `null`. */
export function detectBankFormat(content: string): string | null {
  return findParser(content, getDefaultParsers())?.bank ?? null
}

/** Pass bytes whenever possible: only then can the encoding be detected. */
export function parseBankStatements(
  content: string | Uint8Array,
  opts?: ParseBankStatementsOpts,
): BankStatement[] {
  const text = typeof content === 'string' ? content : decodeBankFile(content)
  const parser = findParser(text, opts?.parsers ?? getDefaultParsers())
  if (!parser) throw new UnsupportedBankFormatError('unknown')
  return parser.parse(text)
}

export async function readBankStatements(
  filePath: string,
  opts?: ParseBankStatementsOpts,
): Promise<BankStatement[]> {
  return parseBankStatements(await readFile(filePath), opts)
}
