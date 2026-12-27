import type { BankTransaction, Invoice, MatchingContext } from '@ksefnik/shared'
import { classifyTransaction } from '../bank/classify.js'
import type { TransactionKind } from '../bank/classify.js'
import { extractIdentifiers } from '../bank/identifiers.js'
import type { TitleIdentifiers } from '../bank/identifiers.js'
import { extractNIPs } from '../bank/nip-extractor.js'
import { normalizeTitle, parseInvoiceNumber } from './invoice-number.js'
import type { InvoiceNumber, Title } from './invoice-number.js'
import { brandIn, normalizeName, sameParty, titleMentions } from './names.js'

export type InvoiceSide = 'sales' | 'cost'

/** Movements that never pay an invoice, whatever their title says. */
const NOT_PAYMENTS: ReadonlySet<TransactionKind> = new Set([
  // Includes sweeps between the main and the VAT account, which quote the invoice.
  'own-transfer',
  'tax',
  'social-insurance',
  'salary',
])

/** An invoice seen from the bank account of the reconciled company. */
export interface InvoiceView {
  invoice: Invoice
  side: InvoiceSide
  /** Signed amount of the transfer that settles the invoice; negative = money out. */
  expected: number
  counterpartyNip?: string
  counterpartyName?: string
  /** Account the invoice asks to pay to; only for costs. */
  counterpartyAccount?: string
  number: InvoiceNumber
  /** Same for invoices whose counterparty is described identically. */
  partyKey: string
}

/**
 * Without `ownNip`, or when the company is not the seller, the invoice is a cost.
 * A correction with a negative total reverses the direction of the money.
 */
export function viewInvoice(invoice: Invoice, ownNip?: string): InvoiceView {
  const sales = ownNip !== undefined && invoice.sellerNIP === ownNip
  const counterpartyNip = sales ? invoice.buyerNIP : invoice.sellerNIP
  const counterpartyName = sales ? invoice.buyerName : invoice.sellerName
  const counterpartyAccount = sales ? undefined : invoice.paymentAccount
  return {
    invoice,
    side: sales ? 'sales' : 'cost',
    expected: sales || invoice.grossAmount === 0 ? invoice.grossAmount : -invoice.grossAmount,
    counterpartyNip,
    counterpartyName,
    counterpartyAccount,
    number: parseInvoiceNumber(invoice.invoiceNumber),
    partyKey: [counterpartyNip, counterpartyAccount, counterpartyName].join('|'),
  }
}

export interface Evidence {
  kind: 'nip' | 'account' | 'name' | 'title-name'
  reason: string
}

export function pairKey(invoiceId: string, transactionId: string): string {
  return `${invoiceId}|${transactionId}`
}

interface ScopeInput {
  /** All invoices and transactions of the run, also those matched already. */
  invoices: readonly Invoice[]
  transactions: readonly BankTransaction[]
  ownNip?: string
  /** Pairs a person rejected, as `pairKey`. */
  rejected?: ReadonlySet<string>
}

function remember<T>(
  cache: Map<string, Map<string, T>>,
  outer: string,
  inner: string,
  compute: () => T,
): T {
  let entries = cache.get(outer)
  if (!entries) {
    entries = new Map()
    cache.set(outer, entries)
  }
  if (entries.has(inner)) return entries.get(inner)!
  const value = compute()
  entries.set(inner, value)
  return value
}

/** Rules about invoice/transaction pairs that hold in every pass. */
export class ReconciliationScope {
  readonly ownNip: string | undefined
  private readonly views = new Map<string, InvoiceView>()
  private readonly byCounterparty = new Map<string, InvoiceView[]>()
  private readonly canonicalNumbers = new Map<string, number>()
  private readonly ownAccounts: string[]
  private readonly rejected: ReadonlySet<string>
  private readonly identifiers = new Map<string, TitleIdentifiers>()
  private readonly titles = new Map<string, Title>()
  private readonly titleNips = new Map<string, string[]>()
  private readonly evidence = new Map<string, Map<string, Evidence | 'conflict' | undefined>>()
  private readonly namedSiblings = new Map<string, Map<string, InvoiceView[]>>()
  private readonly words = new Map<string, string[]>()
  private readonly kinds = new Map<string, TransactionKind>()

  constructor({ invoices, transactions, ownNip, rejected }: ScopeInput) {
    this.ownNip = ownNip
    this.rejected = rejected ?? new Set()
    const ownAccounts = new Set<string>()
    for (const { account } of transactions) if (account) ownAccounts.add(account)
    for (const invoice of invoices) {
      const view = viewInvoice(invoice, ownNip)
      this.views.set(invoice.id, view)
      if (view.side === 'sales' && invoice.paymentAccount) ownAccounts.add(invoice.paymentAccount)
      const { canonical } = view.number
      this.canonicalNumbers.set(canonical, (this.canonicalNumbers.get(canonical) ?? 0) + 1)
      if (view.counterpartyNip) {
        const siblings = this.byCounterparty.get(view.counterpartyNip)
        if (siblings) siblings.push(view)
        else this.byCounterparty.set(view.counterpartyNip, [view])
      }
    }
    this.ownAccounts = [...ownAccounts]
  }

  view(invoice: Invoice): InvoiceView {
    let view = this.views.get(invoice.id)
    if (!view) {
      view = viewInvoice(invoice, this.ownNip)
      this.views.set(invoice.id, view)
    }
    return view
  }

  kind(tx: BankTransaction): TransactionKind {
    let kind = this.kinds.get(tx.id)
    if (!kind) {
      kind = classifyTransaction(tx, { ownAccounts: this.ownAccounts })
      this.kinds.set(tx.id, kind)
    }
    return kind
  }

  identifiersOf(tx: BankTransaction): TitleIdentifiers {
    let found = this.identifiers.get(tx.id)
    if (!found) {
      const inTitle = extractIdentifiers(tx.description)
      found = {
        ksefReferences: tx.ksefReferences ?? inTitle.ksefReferences,
        collectiveIdentifiers: tx.collectiveIdentifiers ?? inTitle.collectiveIdentifiers,
      }
      this.identifiers.set(tx.id, found)
    }
    return found
  }

  private title(tx: BankTransaction): Title {
    let title = this.titles.get(tx.id)
    if (title === undefined) {
      title = normalizeTitle(tx.description)
      this.titles.set(tx.id, title)
    }
    return title
  }

  private nipsInTitle(tx: BankTransaction): string[] {
    let nips = this.titleNips.get(tx.id)
    if (!nips) {
      nips = extractNIPs(tx.description)
      this.titleNips.set(tx.id, nips)
    }
    return nips
  }

  /** The invoice may be settled by this transaction as far as basic facts go. */
  isPossible(view: InvoiceView, tx: BankTransaction): boolean {
    return (
      view.expected !== 0 &&
      tx.amount !== 0 &&
      (tx.currency ?? 'PLN') === view.invoice.currency &&
      !NOT_PAYMENTS.has(this.kind(tx)) &&
      !this.rejected.has(pairKey(view.invoice.id, tx.id))
    )
  }

  namesInvoice(view: InvoiceView, tx: BankTransaction): 'ksef' | 'number' | 'loose' | undefined {
    const { ksefReference } = view.invoice
    if (ksefReference && this.identifiersOf(tx).ksefReferences.includes(ksefReference)) {
      return 'ksef'
    }
    const title = this.title(tx)
    if (view.number.isIn(title)) return 'number'
    const unambiguous = (this.canonicalNumbers.get(view.number.canonical) ?? 0) <= 1
    return unambiguous && view.number.isLooselyIn(title) ? 'loose' : undefined
  }

  /**
   * The title points at a different invoice, so amount and counterparty must
   * not pair the transaction with this one: a second payment of an invoice that
   * is matched already, or an invoice from before the reconciled period.
   */
  namesAnotherInvoice(view: InvoiceView, tx: BankTransaction): boolean {
    if (this.namesInvoice(view, tx)) return false
    if (view.invoice.ksefReference && this.identifiersOf(tx).ksefReferences.length > 0) return true
    if (view.number.hasSiblingIn(this.title(tx))) return true
    if (!view.counterpartyNip) return false
    const named = remember(this.namedSiblings, view.counterpartyNip, tx.id, () => {
      const title = this.title(tx)
      const siblings = this.byCounterparty.get(view.counterpartyNip!) ?? []
      return siblings.filter((sibling) => sibling.number.isIn(title))
    })
    return named.some((other) => other !== view)
  }

  private normalized(name: string): string[] {
    let words = this.words.get(name)
    if (!words) {
      words = normalizeName(name)
      this.words.set(name, words)
    }
    return words
  }

  /** Why the counterparty of both is the same; `conflict` when the NIPs differ. */
  counterparty(view: InvoiceView, tx: BankTransaction): Evidence | 'conflict' | undefined {
    return remember(this.evidence, view.partyKey, tx.id, () => this.findEvidence(view, tx))
  }

  /** Trace of the counterparty for payments made by card or through an intermediary. */
  brand(view: InvoiceView, tx: BankTransaction): string | undefined {
    if (!view.counterpartyName) return undefined
    const text = `${counterpartyNameOf(tx) ?? ''} ${tx.description}`
    return brandIn(text, this.normalized(view.counterpartyName))
  }

  private findEvidence(view: InvoiceView, tx: BankTransaction): Evidence | 'conflict' | undefined {
    const stated = tx.amount < 0 ? tx.recipientNIP : tx.senderNIP
    const nip = stated === this.ownNip ? undefined : stated
    if (view.counterpartyNip) {
      if (nip === view.counterpartyNip) return { kind: 'nip', reason: `NIP match: ${nip}` }
      if (nip === undefined && this.nipsInTitle(tx).includes(view.counterpartyNip)) {
        return { kind: 'nip', reason: `NIP ${view.counterpartyNip} found in the title` }
      }
    }
    if (view.counterpartyAccount && view.counterpartyAccount === tx.counterpartyAccount) {
      return { kind: 'account', reason: 'Paid to the account given on the invoice' }
    }
    if (nip !== undefined && view.counterpartyNip) return 'conflict'
    if (!view.counterpartyName) return undefined
    const name = counterpartyNameOf(tx)
    const score = name
      ? sameParty(this.normalized(view.counterpartyName), this.normalized(name))
      : undefined
    if (score !== undefined) {
      return {
        kind: 'name',
        reason: `Similar name: "${view.counterpartyName}" ~ "${name}" (score: ${score})`,
      }
    }
    return titleMentions(this.normalized(tx.description), this.normalized(view.counterpartyName))
      ? { kind: 'title-name', reason: `Name "${view.counterpartyName}" found in the title` }
      : undefined
  }
}

export function counterpartyNameOf(tx: BankTransaction): string | undefined {
  return tx.amount < 0 ? tx.recipientName : tx.senderName
}

const scopes = new WeakMap<MatchingContext, ReconciliationScope>()

/** Passes see only what is still unmatched; the scope keeps the whole run in view. */
export function attachScope(context: MatchingContext, scope: ReconciliationScope): void {
  scopes.set(context, scope)
}

export function scopeOf(context: MatchingContext): ReconciliationScope {
  let scope = scopes.get(context)
  if (!scope) {
    scope = new ReconciliationScope(context)
    scopes.set(context, scope)
  }
  return scope
}
