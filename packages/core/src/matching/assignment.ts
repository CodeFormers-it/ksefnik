import type { BankTransaction, MatchResult } from '@ksefnik/shared'
import type { InvoiceView } from './scope.js'

const DAY = 86_400_000
/** How many days closer to the due date a candidate must be to win. */
const DECISIVE_DAYS = 3

export function clampConfidence(score: number): number {
  return Math.max(0, Math.min(100, Math.round(score)))
}

export function groupBy<T, K>(items: Iterable<T>, keyOf: (item: T) => K): Map<K, T[]> {
  const groups = new Map<K, T[]>()
  for (const item of items) {
    const key = keyOf(item)
    const group = groups.get(key)
    if (group) group.push(item)
    else groups.set(key, [item])
  }
  return groups
}

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(to) - Date.parse(from)) / DAY)
}

export interface Timing {
  /** Days before the issue date; 0 when not earlier. */
  early: number
  /** Days after the due date (issue date when there is none); 0 when not later. */
  late: number
  /** Distance from the due date in either direction. */
  toDueDate: number
}

export function timingOf(view: InvoiceView, tx: BankTransaction): Timing {
  const { issueDate, dueDate } = view.invoice
  const due = dueDate && dueDate > issueDate ? dueDate : issueDate
  return {
    early: Math.max(0, daysBetween(tx.date, issueDate)),
    late: Math.max(0, daysBetween(due, tx.date)),
    toDueDate: Math.abs(daysBetween(due, tx.date)),
  }
}

export function isWithin(timing: Timing, maxEarly: number, maxLate: number): boolean {
  return timing.early <= maxEarly && timing.late <= maxLate
}

/** Points taken off when the payment is far from the time it was expected. */
export function timingPenalty({ early, late }: Timing): number {
  // Weeks before the invoice existed. With a monthly fee it is often the payment
  // of an earlier invoice, so a person should look at it.
  if (early > 14) return 25
  return late <= 14 ? 0 : late <= 45 ? 5 : 10
}

export interface Candidate {
  view: InvoiceView
  tx: BankTransaction
  confidence: number
  reasons: string[]
  /** The title names this invoice. */
  named?: boolean
}

/** Positive when `a` is decisively better, 0 when the two are equally good. */
function compare(a: Candidate, b: Candidate): number {
  const rank = (c: Candidate): number => (c.named ? 2 : 0) + (c.view.invoice.paid ? 0 : 1)
  if (rank(a) !== rank(b)) return rank(a) - rank(b)
  const left = timingOf(a.view, a.tx)
  const right = timingOf(b.view, b.tx)
  const outside = right.early + right.late - (left.early + left.late)
  if (outside !== 0) return outside
  const difference = right.toDueDate - left.toDueDate
  return Math.abs(difference) >= DECISIVE_DAYS ? difference : 0
}

/**
 * Pairs an invoice with a transaction only when each is decisively the best
 * choice for the other. Equally good candidates stay unmatched for a person.
 */
export function assignUnique(candidates: readonly Candidate[]): MatchResult[] {
  const byInvoice = groupBy(candidates, (c) => c.view.invoice.id)
  const byTransaction = groupBy(candidates, (c) => c.tx.id)
  const taken = new Set<string>()
  const results: MatchResult[] = []
  const isFree = (c: Candidate): boolean => !taken.has(c.view.invoice.id) && !taken.has(c.tx.id)

  let pending = [...candidates]
  for (let progress = true; progress;) {
    progress = false
    for (const candidate of pending) {
      if (!isFree(candidate)) continue
      const rivals = [
        ...byInvoice.get(candidate.view.invoice.id)!,
        ...byTransaction.get(candidate.tx.id)!,
      ].filter((other) => other !== candidate && isFree(other))
      if (!rivals.every((rival) => compare(candidate, rival) > 0)) continue
      taken.add(candidate.view.invoice.id)
      taken.add(candidate.tx.id)
      results.push({
        invoiceId: candidate.view.invoice.id,
        transactionId: candidate.tx.id,
        confidence: clampConfidence(candidate.confidence),
        reasons:
          rivals.length > 0
            ? [...candidate.reasons, tieBreakReason(candidate, rivals)]
            : candidate.reasons,
      })
      progress = true
    }
    pending = pending.filter(isFree)
  }
  return results
}

function tieBreakReason(candidate: Candidate, rivals: readonly Candidate[]): string {
  const { toDueDate } = timingOf(candidate.view, candidate.tx)
  return candidate.named && rivals.every((rival) => !rival.named)
    ? `Chosen over ${rivals.length} other candidate(s): the title names this invoice`
    : `Chosen over ${rivals.length} other candidate(s): ${toDueDate} day(s) from the due date is closest`
}

export interface GroupItem<T> {
  item: T
  amount: number
  /** Dates by which items naturally belong together. */
  date: string
  dueDate?: string
}

const MAX_RUN_DATES = 40
const MAX_EXHAUSTIVE = 18

/**
 * Finds the items whose exact sum is `target`, provided there is only one such
 * choice among natural groups: everything open, one issue date, one due date,
 * or consecutive dates. `exhaustive` also tries any subset and is meant for
 * cases where it is certain that some subset was paid.
 */
export function findExactGroup<T>(
  items: readonly GroupItem<T>[],
  target: number,
  { exhaustive = false } = {},
): T[] | undefined {
  const minimum = exhaustive ? 1 : 2
  const solutions = new Map<string, GroupItem<T>[]>()
  const indices = new Map(items.map((item, index) => [item, index]))
  const consider = (group: readonly GroupItem<T>[]): void => {
    if (group.length < minimum) return
    if (group.reduce((sum, { amount }) => sum + amount, 0) !== target) return
    const sorted = [...group].sort((a, b) => indices.get(a)! - indices.get(b)!)
    solutions.set(sorted.map((item) => indices.get(item)).join(','), sorted)
  }

  consider(items)
  for (const group of groupBy(items, (item) => item.dueDate).values()) consider(group)
  const byDate = [...groupBy(items, (item) => item.date)].sort(([a], [b]) => (a < b ? -1 : 1))
  if (byDate.length <= MAX_RUN_DATES) {
    for (let start = 0; start < byDate.length; start++) {
      const run: GroupItem<T>[] = []
      for (let end = start; end < byDate.length; end++) {
        run.push(...byDate[end]![1])
        consider(run)
      }
    }
  }
  if (solutions.size === 0 && exhaustive && items.length <= MAX_EXHAUSTIVE) {
    for (let mask = 1; mask < 2 ** items.length && solutions.size < 2; mask++) {
      let sum = 0
      for (let i = 0; i < items.length; i++) if (mask & (1 << i)) sum += items[i]!.amount
      if (sum === target) consider(items.filter((_, i) => mask & (1 << i)))
    }
  }
  if (solutions.size !== 1) return undefined
  return [...solutions.values()][0]!.map(({ item }) => item)
}
