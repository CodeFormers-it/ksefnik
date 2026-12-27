import { KsefnikError } from '@ksefnik/shared'
import { z } from 'zod'
import { defineTool, READS_LOCAL, WRITES_LOCAL } from './context.js'
import { amount, presentTransaction, rows } from './present.js'

export const importBank = defineTool({
  description:
    'Import bank statement files: MT940 (ING, Santander/Erste and others), CAMT.052/053 and CSV ' +
    '(mBank, ING, PKO BP, Santander). Give file paths; never retype a statement, that corrupts ' +
    'encoding and structure. Importing a file again adds nothing.',
  input: z.strictObject({ filePaths: z.array(z.string()).min(1).max(50) }),
  annotations: WRITES_LOCAL,
  async run({ filePaths }, { ksef, files }) {
    const results = []
    for (const filePath of filePaths) {
      const { statements, added, updated } = await ksef.bank.import(files.read(filePath))
      results.push({
        filePath,
        newTransactions: added,
        alreadyImported: updated,
        statements: statements.map((s) => ({
          account: s.account,
          from: s.from,
          to: s.to,
          currency: s.currency,
          openingBalance: s.openingBalance === undefined ? undefined : amount(s.openingBalance),
          closingBalance: s.closingBalance === undefined ? undefined : amount(s.closingBalance),
          transactions: s.transactionCount,
          warnings: s.warnings.length > 0 ? s.warnings : undefined,
        })),
      })
    }
    return { files: results }
  },
})

/** `1234.5` or `-20` to minor units. */
function toMinorUnits(value: string): number {
  const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(value)
  if (!match) throw new KsefnikError('AMOUNT', `Amount must look like 1234.56, got: ${value}`)
  const minor = Number(match[2]) * 100 + Number((match[3] ?? '').padEnd(2, '0'))
  return match[1] ? -minor : minor
}

export const listTransactions = defineTool({
  description: 'Search imported bank transactions. Negative amounts are money going out.',
  input: z.strictObject({
    dateFrom: z.iso.date().optional(),
    dateTo: z.iso.date().optional(),
    account: z.string().optional().describe('Own account, 26 digits'),
    minAmount: z.string().optional().describe('Decimal, e.g. -500.00'),
    maxAmount: z.string().optional(),
    text: z.string().optional().describe('Part of the title or of the counterparty name'),
  }),
  annotations: READS_LOCAL,
  async run(input, { ksef }) {
    const found = await ksef.storage.getTransactions({
      from: input.dateFrom,
      to: input.dateTo,
      account: input.account,
      minAmount: input.minAmount === undefined ? undefined : toMinorUnits(input.minAmount),
      maxAmount: input.maxAmount === undefined ? undefined : toMinorUnits(input.maxAmount),
    })
    const text = input.text?.toLowerCase()
    const matching = text
      ? found.filter((t) =>
          [t.description, t.senderName, t.recipientName].some((v) =>
            v?.toLowerCase().includes(text),
          ),
        )
      : found
    return rows(matching, presentTransaction)
  },
})
