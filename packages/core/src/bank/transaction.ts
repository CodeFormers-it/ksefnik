import { normalizeNrb, stableUuid } from '@ksefnik/shared'
import type { BankStatement, BankTransaction } from '@ksefnik/shared'
import { extractIdentifiers, parseSplitPayment, repairIdentifiers } from './identifiers.js'
import { extractLabelledNIPs } from './nip-extractor.js'
import { partyName } from './party.js'

export interface EntryInput {
  date: string
  valueDate?: string
  amount: number
  currency: string
  title: string
  /** Name and address of the other party as delivered. */
  party?: string
  /** Further text about the other party, searched only for its NIP. */
  partyDetails?: string
  /** NIP of the other party when the bank states it in a separate field. */
  partyNip?: string
  account?: string
  counterpartyAccount?: string
  bankReference?: string
  bank: BankTransaction['bank']
  raw: string
}

const TAX_TRANSFER = /\/\s*TI\s*\//

function counterpartyNip(
  entry: EntryInput,
  title: string,
  issuers: readonly string[],
  splitPaymentNip: string | undefined,
): string | undefined {
  const fromParty =
    entry.partyNip ?? extractLabelledNIPs(`${entry.party ?? ''}\n${entry.partyDetails ?? ''}`)[0]
  if (fromParty) return fromParty
  if (entry.amount < 0) {
    // `/IDC/` and the first part of a KSeF number belong to the invoice issuer.
    // For money coming in the issuer is the account owner, not the counterparty.
    if (splitPaymentNip && /^\d{10}$/.test(splitPaymentNip)) return splitPaymentNip
    if (new Set(issuers).size === 1) return issuers[0]
  }
  // In a tax transfer the NIP identifies the payer.
  return TAX_TRANSFER.test(title) ? undefined : extractLabelledNIPs(title)[0]
}

/** Builds a transaction from what a file format provides; the id is assigned later. */
export function buildTransaction(entry: EntryInput): BankTransaction {
  const { ksefReferences, collectiveIdentifiers } = extractIdentifiers(entry.title)
  const identifiers = [...ksefReferences, ...collectiveIdentifiers]
  const description = repairIdentifiers(entry.title.replace(/\s+/g, ' ').trim(), identifiers)
  const splitPayment = parseSplitPayment(description)
  const name = entry.party === undefined ? undefined : partyName(entry.party)
  const nip = counterpartyNip(
    entry,
    description,
    identifiers.map((identifier) => identifier.slice(0, 10)),
    splitPayment?.nip,
  )
  const party =
    entry.amount < 0
      ? { ...(name && { recipientName: name }), ...(nip && { recipientNIP: nip }) }
      : { ...(name && { senderName: name }), ...(nip && { senderNIP: nip }) }

  return {
    id: '',
    date: entry.date,
    ...(entry.valueDate && { valueDate: entry.valueDate }),
    amount: entry.amount,
    currency: entry.currency,
    description,
    ...(entry.account && { account: entry.account }),
    ...(entry.counterpartyAccount && { counterpartyAccount: entry.counterpartyAccount }),
    ...(entry.bankReference && { bankReference: entry.bankReference }),
    ...party,
    ...(ksefReferences.length > 0 && { ksefReferences }),
    ...(collectiveIdentifiers.length > 0 && { collectiveIdentifiers }),
    ...(splitPayment && { splitPayment }),
    bank: entry.bank,
    raw: entry.raw,
    createdAt: new Date().toISOString(),
  }
}

function identityOf(tx: BankTransaction): string {
  const origin = tx.bankReference ? `ref:${tx.bankReference}` : `raw:${tx.raw.replace(/\s+/g, '')}`
  return [tx.account ?? '', tx.date, tx.amount, tx.currency ?? 'PLN', origin].join('|')
}

/**
 * Gives every transaction an id that depends only on its content and on its
 * position among identical entries, counted over the whole file. Importing the
 * same or an overlapping export again produces the same ids, while two genuine
 * identical fees stay two. A statement repeated inside one file is dropped,
 * because counting it again would invent new entries.
 */
export function finalizeStatements(statements: BankStatement[]): BankStatement[] {
  const occurrences = new Map<string, number>()
  const seen = new Map<string, BankStatement>()
  const result: BankStatement[] = []
  for (const statement of statements) {
    const identities = statement.transactions.map(identityOf)
    if (statement.account && statement.statementNumber) {
      const { account, statementNumber, from, to, openingBalance, closingBalance } = statement
      const signature = JSON.stringify([
        account,
        statement.currency,
        statementNumber,
        from,
        to,
        openingBalance,
        closingBalance,
        identities,
      ])
      const original = seen.get(signature)
      if (original) {
        original.warnings.push(
          `Statement ${statementNumber} appears more than once in the file; the copy was ignored`,
        )
        continue
      }
      seen.set(signature, statement)
    }
    statement.transactions.forEach((tx, index) => {
      const identity = identities[index]!
      const occurrence = occurrences.get(identity) ?? 0
      occurrences.set(identity, occurrence + 1)
      tx.id = stableUuid(`bank:${identity}|${occurrence}`)
    })
    result.push(statement)
  }
  return result
}

/** Warns when opening balance + entries differs from the closing balance. */
export function balanceWarnings(
  openingBalance: number | undefined,
  closingBalance: number | undefined,
  total: number,
): string[] {
  if (openingBalance === undefined || closingBalance === undefined) return []
  const difference = closingBalance - (openingBalance + total)
  if (difference === 0) return []
  return [
    `Balance does not add up: opening ${openingBalance} + entries ${total} differs from ` +
      `closing ${closingBalance} by ${difference} (minor units)`,
  ]
}

/** Polish NRB, otherwise a foreign IBAN; `undefined` for internal bank numbers. */
export function normalizeAccount(value: string | undefined): string | undefined {
  if (!value) return undefined
  const nrb = normalizeNrb(value)
  if (nrb) return nrb
  const compact = value.replace(/[\s-]/g, '').toUpperCase()
  return /^(?!PL)[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(compact) ? compact : undefined
}
