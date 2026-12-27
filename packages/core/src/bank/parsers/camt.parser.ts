import { XMLParser } from 'fast-xml-parser'
import { BankParseError, isValidNIP } from '@ksefnik/shared'
import type { BankStatement, BankStatementParser, BankTransaction } from '@ksefnik/shared'
import {
  NARROW_SUBFIELD,
  isStructured,
  longestTitlePart,
  readSubfields,
  splitSubfields,
} from '../structured-details.js'
import {
  balanceWarnings,
  buildTransaction,
  finalizeStatements,
  normalizeAccount,
} from '../transaction.js'
import { requireAmount, tryParseDate } from '../values.js'

type Node = Record<string, unknown>

const REPEATED = new Set(['Stmt', 'Rpt', 'Bal', 'Ntry', 'NtryDtls', 'TxDtls', 'Ustrd', 'Strd'])
/** Lengths at which banks cut an unstructured title into several elements. */
const TITLE_CHUNKS = new Set([35, 140])

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@',
  parseTagValue: false,
  parseAttributeValue: false,
  removeNSPrefix: true,
  isArray: (name) => REPEATED.has(name),
})

function child(node: Node | undefined, ...path: string[]): Node | undefined {
  let current: unknown = node
  for (const key of path) {
    if (current === null || typeof current !== 'object') return undefined
    const next: unknown = (current as Node)[key]
    current = Array.isArray(next) ? next[0] : next
  }
  return current !== null && typeof current === 'object' ? (current as Node) : undefined
}

function list(node: Node | undefined, key: string): Node[] {
  const value = node?.[key]
  // An empty element is parsed to an empty string.
  return Array.isArray(value)
    ? value.map((item: unknown) =>
        typeof item === 'object' && item !== null ? (item as Node) : {},
      )
    : []
}

function asText(value: unknown): string | undefined {
  const raw = value !== null && typeof value === 'object' ? (value as Node)['#text'] : value
  return typeof raw === 'string' && raw.trim() !== '' ? raw.trim() : undefined
}

function text(node: Node | undefined, ...path: string[]): string | undefined {
  const parent = path.length > 1 ? child(node, ...path.slice(0, -1)) : node
  const value = parent?.[path.at(-1)!]
  return asText(Array.isArray(value) ? value[0] : value)
}

function texts(node: Node | undefined, key: string): string[] {
  const value = node?.[key]
  const items: unknown[] = Array.isArray(value) ? value : [value]
  return items.map(asText).filter((item): item is string => item !== undefined)
}

interface Money {
  amount: number
  currency?: string
}

function money(node: Node | undefined, where: string): Money | undefined {
  const value = text(node, 'Amt')
  if (value === undefined) return undefined
  // Schemas allow up to 5 decimals; trailing zeros carry no information.
  const amount = requireAmount(value.replace(/(\.\d\d)0+$/, '$1'), where)
  return { amount, currency: text(child(node, 'Amt'), '@Ccy') }
}

function direction(node: Node | undefined): 1 | -1 | undefined {
  const indicator = text(node, 'CdtDbtInd')
  return indicator === 'CRDT' ? 1 : indicator === 'DBIT' ? -1 : undefined
}

function requireDirection(node: Node, where: string): 1 | -1 {
  const sign = direction(node)
  if (!sign) throw new BankParseError(`${where}: missing or unknown CdtDbtInd`)
  return sign
}

function dateOf(node: Node | undefined): string | undefined {
  const value = text(node, 'Dt') ?? text(node, 'DtTm')
  return value === undefined ? undefined : tryParseDate(value.slice(0, 10))
}

function accountOf(node: Node | undefined): string | undefined {
  return normalizeAccount(text(node, 'Id', 'IBAN') ?? text(node, 'Id', 'Othr', 'Id'))
}

/** The party itself is one level deeper (`Pty`) since version .04. */
function party(related: Node | undefined, role: 'Dbtr' | 'Cdtr'): Node | undefined {
  const node = child(related, role)
  return child(node, 'Pty') ?? node ?? child(related, `Ultmt${role}`)
}

function titleOf(details: Node | undefined): string {
  const remittance = child(details, 'RmtInf')
  let title = ''
  let previous = ''
  for (const part of texts(remittance, 'Ustrd')) {
    title += (title === '' || TITLE_CHUNKS.has(previous.length) ? '' : ' ') + part
    previous = part
  }
  if (title !== '') return title
  return list(remittance, 'Strd')
    .flatMap((node) => [
      text(node, 'RfrdDocInf', 'Nb'),
      text(node, 'CdtrRefInf', 'Ref'),
      ...texts(node, 'AddtlRmtInf'),
    ])
    .filter((part) => part !== undefined)
    .join(' ')
}

function matchElements(xml: string, name: string): string[] {
  const pattern = new RegExp(
    `<((?:[\\w.-]+:)?)${name}(?:\\s[^>]*)?>[\\s\\S]*?</\\1${name}\\s*>`,
    'g',
  )
  return xml.match(pattern) ?? []
}

interface Context {
  account?: string
  currency: string
  where: string
}

function buildEntry(
  entry: Node,
  details: Node | undefined,
  amount: number,
  raw: string,
  context: Context,
): BankTransaction {
  const booked = dateOf(child(entry, 'BookgDt'))
  const valueDate = dateOf(child(entry, 'ValDt'))
  const date = booked ?? valueDate
  if (!date) throw new BankParseError(`${context.where}: no readable booking or value date`)

  const related = child(details, 'RltdPties')
  // A returned transfer may keep the roles of the original one, so the account
  // owner is recognised by the account number and never reported as counterparty.
  const roles = amount < 0 ? (['Cdtr', 'Dbtr'] as const) : (['Dbtr', 'Cdtr'] as const)
  const role =
    roles.find((candidate) => {
      const account = accountOf(child(related, `${candidate}Acct`))
      const known = account !== undefined || party(related, candidate) !== undefined
      return known && (account === undefined || account !== context.account)
    }) ?? roles[0]
  const counterparty = party(related, role)
  const organisationId = text(counterparty, 'Id', 'OrgId', 'Othr', 'Id')?.replace(/^PL/, '')

  let title = titleOf(details)
  let partyText = text(counterparty, 'Nm')
  let counterpartyAccount = accountOf(child(related, `${role}Acct`))
  if (title === '') {
    const additional =
      text(details, 'AddtlTxInf') ?? text(entry, 'AddtlNtryInf') ?? text(details, 'AddtlNtryInf')
    if (additional && isStructured(additional)) {
      // Statements converted from SWIFT keep the content of the `:86:` field here.
      const subfields = splitSubfields(additional.replace(/[\r\n]+/g, ''))
      const width = longestTitlePart(subfields) > NARROW_SUBFIELD ? 35 : NARROW_SUBFIELD
      const read = readSubfields(subfields, width)
      title = read.title
      partyText ??= read.party
      counterpartyAccount ??= read.counterpartyAccount
    } else {
      title = additional ?? ''
    }
  }

  return buildTransaction({
    date,
    ...(valueDate && { valueDate }),
    amount,
    currency: context.currency,
    title,
    ...(partyText && { party: partyText }),
    ...(organisationId && isValidNIP(organisationId) && { partyNip: organisationId }),
    ...(context.account && { account: context.account }),
    ...(counterpartyAccount && { counterpartyAccount }),
    bankReference:
      text(details, 'Refs', 'AcctSvcrRef') ?? text(entry, 'AcctSvcrRef') ?? text(entry, 'NtryRef'),
    bank: 'camt',
    raw,
  })
}

/** Amount of one payment inside a batch, in the currency of the account. */
function detailAmount(details: Node, sign: 1 | -1, context: Context): number | undefined {
  const amounts = child(details, 'AmtDtls')
  const found = [
    money(details, context.where),
    money(child(amounts, 'TxAmt'), context.where),
    money(child(amounts, 'InstdAmt'), context.where),
  ].find((value) => value && (value.currency ?? context.currency) === context.currency)
  return found && (direction(details) ?? sign) * found.amount
}

function balance(statement: Node, code: string, where: string): Money | undefined {
  const node = list(statement, 'Bal').find((bal) => text(bal, 'Tp', 'CdOrPrtry', 'Cd') === code)
  const value = money(node, where)
  if (!node || !value) return undefined
  return { ...value, amount: requireDirection(node, where) * value.amount || 0 }
}

function balanceDate(statement: Node, code: string): string | undefined {
  const node = list(statement, 'Bal').find((bal) => text(bal, 'Tp', 'CdOrPrtry', 'Cd') === code)
  const date = text(node, 'Dt', 'Dt') ?? text(node, 'Dt', 'DtTm')
  return tryParseDate(date?.slice(0, 10) ?? '')
}

function earliest(...dates: Array<string | undefined>): string | undefined {
  return dates.filter((date) => date !== undefined).sort()[0]
}

function readStatement(statement: Node, position: number, rawEntries: string[]): BankStatement {
  const where = `CAMT statement ${position}`
  const account = accountOf(child(statement, 'Acct'))
  // `PRCD` is the closing balance of the previous statement.
  const opening = balance(statement, 'OPBD', where) ?? balance(statement, 'PRCD', where)
  const closing = balance(statement, 'CLBD', where)
  const entries = list(statement, 'Ntry')
  const currency =
    text(statement, 'Acct', 'Ccy') ??
    opening?.currency ??
    closing?.currency ??
    text(child(entries[0], 'Amt'), '@Ccy')
  if (!currency) throw new BankParseError(`${where}: account currency is missing`)

  const warnings: string[] = []
  const transactions: BankTransaction[] = []
  let total = 0
  let notBooked = 0
  entries.forEach((entry, index) => {
    const raw = rawEntries[index]!
    const status = text(entry, 'Sts') ?? text(entry, 'Sts', 'Cd')
    if (status !== undefined && status !== 'BOOK') {
      notBooked++
      return
    }
    const entryWhere = `${where}, entry ${index + 1}`
    const value = money(entry, entryWhere)
    if (!value) throw new BankParseError(`${entryWhere}: missing amount`)
    const context: Context = {
      ...(account && { account }),
      currency: value.currency ?? currency,
      where: entryWhere,
    }
    if (context.currency !== currency) {
      throw new BankParseError(`${entryWhere}: currency differs from the account currency`)
    }
    // CdtDbtInd is the direction of this entry also when RvslInd is set; the
    // reversal flag only says that the original booking went the other way.
    const sign = requireDirection(entry, entryWhere)
    const amount = sign * value.amount || 0
    total += amount

    const details = list(entry, 'NtryDtls').flatMap((node) => list(node, 'TxDtls'))
    if (details.length <= 1) {
      transactions.push(buildEntry(entry, details[0], amount, raw, context))
      return
    }
    const amounts = details.map((node) => detailAmount(node, sign, context))
    const sum = amounts.reduce<number>((acc, part) => acc + (part ?? 0), 0)
    if (amounts.includes(undefined) || sum !== amount) {
      warnings.push(
        `Entry ${index + 1} is a batch of ${details.length} payments whose amounts do not add up ` +
          'to the entry; it was kept as one transaction',
      )
      const summary = { RmtInf: { Ustrd: details.map(titleOf).filter((title) => title !== '') } }
      transactions.push(buildEntry(entry, summary, amount, raw, context))
      return
    }
    const rawDetails = matchElements(raw, 'TxDtls')
    details.forEach((node, i) => {
      transactions.push(buildEntry(entry, node, amounts[i]!, rawDetails[i] ?? raw, context))
    })
  })

  if (notBooked > 0) warnings.push(`${notBooked} entries not booked yet were skipped`)
  warnings.push(...balanceWarnings(opening?.amount, closing?.amount, total))

  // The period is optional; without it the statement covers what it reports.
  const dates = transactions.map(({ date }) => date).sort()
  const from =
    tryParseDate(text(statement, 'FrToDt', 'FrDtTm')?.slice(0, 10) ?? '') ??
    earliest(balanceDate(statement, 'OPBD'), dates[0])
  const to =
    tryParseDate(text(statement, 'FrToDt', 'ToDtTm')?.slice(0, 10) ?? '') ??
    balanceDate(statement, 'CLBD') ??
    dates.at(-1)
  const statementNumber =
    text(statement, 'ElctrncSeqNb') ?? text(statement, 'LglSeqNb') ?? text(statement, 'Id')
  return {
    format: 'camt',
    ...(account && { account }),
    currency,
    ...(statementNumber && { statementNumber }),
    ...(from && { from }),
    ...(to && { to }),
    ...(opening && { openingBalance: opening.amount }),
    ...(closing && { closingBalance: closing.amount }),
    transactions,
    warnings,
  }
}

/** ISO 20022 CAMT.052 (account report) and CAMT.053 (statement), all versions. */
export class CamtParser implements BankStatementParser {
  bank = 'camt'

  canParse(content: string): boolean {
    return /<(?:[\w.-]+:)?(?:BkToCstmrStmt|BkToCstmrAcctRpt)[\s>/]/.test(content)
  }

  parse(content: string): BankStatement[] {
    if (/<!DOCTYPE/i.test(content)) {
      throw new BankParseError('CAMT file must not contain a DOCTYPE')
    }
    const xml = content.replace(/<!--[\s\S]*?-->/g, '')
    let document: Node | undefined
    try {
      document = child(parser.parse(xml, true) as Node, 'Document')
    } catch (error) {
      throw new BankParseError('CAMT file is not well-formed XML', {
        cause: error instanceof Error ? error.message : String(error),
      })
    }
    const statements = [
      ...list(child(document, 'BkToCstmrStmt'), 'Stmt'),
      ...list(child(document, 'BkToCstmrAcctRpt'), 'Rpt'),
    ]
    if (statements.length === 0) throw new BankParseError('CAMT file contains no statement')

    const rawEntries = matchElements(xml, 'Ntry')
    let offset = 0
    const result = statements.map((statement, index) => {
      const count = list(statement, 'Ntry').length
      const slice = rawEntries.slice(offset, offset + count)
      offset += count
      if (slice.length !== count) {
        throw new BankParseError(`CAMT statement ${index + 1}: entries could not be separated`)
      }
      return readStatement(statement, index + 1, slice)
    })
    return finalizeStatements(result)
  }
}
