import type { BankStatementInfo } from '@ksefnik/shared'

/**
 * Completes `existing` with every field present in `incoming`. A later
 * metadata-only sync must not erase what was read from the invoice XML.
 */
export function mergeRecord<T extends { createdAt: string }>(existing: T, incoming: T): T {
  const merged = { ...existing }
  for (const key of Object.keys(incoming) as Array<keyof T>) {
    if (incoming[key] !== undefined) merged[key] = incoming[key]
  }
  merged.createdAt = existing.createdAt
  return merged
}

/** Two imports of the same statement share this key. */
export function statementKey(statement: BankStatementInfo): string {
  return [
    statement.format,
    statement.account ?? '',
    statement.currency,
    statement.from ?? '',
    statement.to ?? '',
    statement.statementNumber ?? '',
  ].join('|')
}
