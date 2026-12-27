import { ReconciliationError } from '@ksefnik/shared'
import type {
  BankTransaction,
  Invoice,
  Match,
  MatchDecision,
  MatchResult,
  MatchingContext,
  ReconciliationPass,
  ReconciliationReport,
} from '@ksefnik/shared'
import { clampConfidence, groupBy } from './assignment.js'
import { getUnmatchedInvoices, getUnmatchedTransactions, transactionIdsOf } from './context.js'
import { ReconciliationScope, attachScope, pairKey } from './scope.js'

export interface RunPipelineOpts {
  /** NIP of the reconciled company; without it every invoice is treated as a cost. */
  ownNip?: string
  /** Matches below this confidence are dropped, their invoices stay unmatched. */
  minConfidence?: number
  /** Decisions of a person: confirmed pairs come first, rejected ones never match. */
  decisions?: readonly MatchDecision[]
}

const DECISION_PASS = 'decision'

function toMatch(result: MatchResult, passName: string, confirmed: boolean): Match {
  return {
    id: crypto.randomUUID(),
    invoiceId: result.invoiceId,
    transactionId: result.transactionId,
    ...(result.transactionIds && { transactionIds: result.transactionIds }),
    confidence: clampConfidence(result.confidence),
    passName,
    reasons: result.reasons,
    confirmed,
    createdAt: new Date().toISOString(),
  }
}

/** Decisions about data outside of this run are ignored. */
function matchConfirmed(
  decisions: readonly MatchDecision[],
  invoices: ReadonlyMap<string, Invoice>,
  transactions: ReadonlyMap<string, BankTransaction>,
): Match[] {
  const confirmed = decisions.filter(
    ({ invoiceId, transactionId }) => invoices.has(invoiceId) && transactions.has(transactionId),
  )
  return [...groupBy(confirmed, ({ invoiceId }) => invoiceId)].map(([invoiceId, pairs]) => {
    const ids = pairs.map(({ transactionId }) => transactionId)
    return toMatch(
      {
        invoiceId,
        transactionId: ids[0]!,
        ...(ids.length > 1 && { transactionIds: ids }),
        confidence: 100,
        reasons: ['Confirmed by a person'],
      },
      DECISION_PASS,
      true,
    )
  })
}

/**
 * Keeps results that do not contradict each other or earlier matches. Several
 * invoices may share a transaction only when it pays their exact sum or names
 * each of them; an invoice proposed twice with equal confidence stays open.
 */
function acceptResults(
  results: readonly MatchResult[],
  context: MatchingContext,
  scope: ReconciliationScope,
  rejected: ReadonlySet<string>,
  minConfidence: number,
): MatchResult[] {
  const invoices = new Map(context.invoices.map((invoice) => [invoice.id, invoice]))
  const transactions = new Map(context.transactions.map((tx) => [tx.id, tx]))
  const available = results.filter(
    (result) =>
      clampConfidence(result.confidence) >= minConfidence &&
      invoices.has(result.invoiceId) &&
      transactionIdsOf(result).every(
        (id) => transactions.has(id) && !rejected.has(pairKey(result.invoiceId, id)),
      ),
  )
  const best: MatchResult[] = []
  for (const proposals of groupBy(available, (result) => result.invoiceId).values()) {
    const top = Math.max(...proposals.map((result) => result.confidence))
    const leaders = proposals.filter((result) => result.confidence === top)
    if (leaders.length === 1) best.push(leaders[0]!)
  }

  const accepted: MatchResult[] = []
  const used = new Set<string>()
  const isFree = (result: MatchResult): boolean =>
    transactionIdsOf(result).every((id) => !used.has(id))
  const accept = (group: readonly MatchResult[]): void => {
    accepted.push(...group)
    for (const result of group) for (const id of transactionIdsOf(result)) used.add(id)
  }
  const groups = [
    ...groupBy(best, (result) => [...transactionIdsOf(result)].sort().join()).values(),
  ]
  const strongestFirst = groups
    .map((group) => ({ group, top: Math.max(...group.map((result) => result.confidence)) }))
    .sort((a, b) => b.top - a.top)
  for (const { group, top } of strongestFirst) {
    if (!isFree(group[0]!)) continue
    if (group.length > 1) {
      const views = group.map((result) => scope.view(invoices.get(result.invoiceId)!))
      const paid = transactionIdsOf(group[0]!).map((id) => transactions.get(id)!)
      const expected = views.reduce((sum, view) => sum + view.expected, 0)
      const joint =
        expected === paid.reduce((sum, tx) => sum + tx.amount, 0) ||
        views.every((view) => paid.some((tx) => scope.namesInvoice(view, tx)))
      if (!joint) {
        const leaders = group.filter((result) => result.confidence === top)
        if (leaders.length === 1) accept(leaders)
        continue
      }
    }
    accept(group)
  }
  return accepted
}

export async function runPipeline(
  allInvoices: Invoice[],
  allTransactions: BankTransaction[],
  passes: ReconciliationPass[],
  opts: RunPipelineOpts = {},
): Promise<ReconciliationReport> {
  const startTime = Date.now()
  const { ownNip, minConfidence = 0 } = opts
  // The last decision about a pair wins.
  const decisions = [
    ...new Map(
      (opts.decisions ?? []).map((decision) => [
        pairKey(decision.invoiceId, decision.transactionId),
        decision,
      ]),
    ).values(),
  ]
  const rejected = new Set(
    decisions
      .filter(({ confirmed }) => !confirmed)
      .map(({ invoiceId, transactionId }) => pairKey(invoiceId, transactionId)),
  )
  // Overlapping imports repeat records under the same id.
  const invoicesById = new Map(allInvoices.map((invoice) => [invoice.id, invoice]))
  const transactionsById = new Map(allTransactions.map((tx) => [tx.id, tx]))
  const invoices = [...invoicesById.values()]
  const transactions = [...transactionsById.values()]
  const scope = new ReconciliationScope({ invoices, transactions, ownNip, rejected })

  const matched = matchConfirmed(
    decisions.filter(({ confirmed }) => confirmed),
    invoicesById,
    transactionsById,
  )
  const passBreakdown: Record<string, number> = {}
  if (matched.length > 0) passBreakdown[DECISION_PASS] = matched.length

  for (const pass of [...passes].sort((a, b) => a.order - b.order)) {
    const context: MatchingContext = {
      invoices: getUnmatchedInvoices(invoices, matched),
      transactions: getUnmatchedTransactions(transactions, matched),
      alreadyMatched: [...matched],
      ...(ownNip !== undefined && { ownNip }),
    }
    if (context.invoices.length === 0 || context.transactions.length === 0) break
    attachScope(context, scope)

    const results = await pass.run(context)
    for (const result of results) {
      const known =
        invoicesById.has(result.invoiceId) &&
        transactionIdsOf(result).every((id) => transactionsById.has(id))
      if (!known) {
        throw new ReconciliationError(
          `Pass "${pass.name}" returned an unknown invoice or transaction`,
          { invoiceId: result.invoiceId, transactionId: result.transactionId },
        )
      }
    }
    const accepted = acceptResults(results, context, scope, rejected, minConfidence)
    if (accepted.length === 0) continue
    matched.push(...accepted.map((result) => toMatch(result, pass.name, false)))
    passBreakdown[pass.name] = (passBreakdown[pass.name] ?? 0) + accepted.length
  }

  const unmatchedInvoices = getUnmatchedInvoices(invoices, matched)
  const unmatchedTransactions = getUnmatchedTransactions(transactions, matched)
  const totalConfidence = matched.reduce((sum, match) => sum + match.confidence, 0)

  return {
    id: crypto.randomUUID(),
    matched,
    unmatchedInvoices,
    unmatchedTransactions,
    summary: {
      totalInvoices: invoices.length,
      totalTransactions: transactions.length,
      matchedCount: matched.length,
      unmatchedInvoiceCount: unmatchedInvoices.length,
      unmatchedTransactionCount: unmatchedTransactions.length,
      averageConfidence:
        matched.length > 0 ? Math.round((totalConfidence / matched.length) * 100) / 100 : 0,
      passBreakdown,
    },
    runAt: new Date().toISOString(),
    durationMs: Date.now() - startTime,
  }
}
