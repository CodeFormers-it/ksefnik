import { z } from 'zod'
import { preparePayments } from '../runtime/payments.js'
import { defineTool, WRITES_LOCAL } from './context.js'
import { amount } from './present.js'

export const preparePaymentsTool = defineTool({
  description:
    'Write a file with transfers for cost invoices (MultiCash PLI / Elixir-0) that the owner ' +
    'imports and signs in the bank. No money moves here. The KSeF number goes into the title. ' +
    'Refuses when an invoice looks paid, is already in an earlier file, was corrected, or when its ' +
    'account is not in the public register of VAT payers (biała lista). Only the owner can ' +
    'override that, in their own terminal, with `ksefnik pay`.',
  input: z.strictObject({
    ksefReferences: z.array(z.string()).min(1).max(100),
    fromAccount: z.string().describe('Own account, 26 digits'),
    senderName: z.string(),
    date: z.iso.date().describe('Execution date'),
    filePath: z.string().describe('New file, e.g. przelewy-2027-01-10.pli'),
    encoding: z.enum(['cp852', 'windows-1250']).default('cp852'),
  }),
  annotations: { ...WRITES_LOCAL, idempotentHint: false, openWorldHint: true },
  async run(input, { ksef, files }) {
    const { filePath, total, payments, warnings } = await preparePayments(ksef, files, input)
    return {
      filePath,
      total: amount(total),
      payments: payments.map(({ invoice, account, whitelistRequestId }) => ({
        ksefReference: invoice.ksefReference,
        invoiceNumber: invoice.invoiceNumber,
        recipient: invoice.sellerName,
        account,
        amount: amount(invoice.grossAmount),
        splitPayment: invoice.splitPayment ?? false,
        whitelistRequestId,
      })),
      warnings,
    }
  },
})
