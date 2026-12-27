import { invoiceFromFaXml } from '@ksefnik/core'
import { KsefnikError } from '@ksefnik/shared'
import { z } from 'zod'
import { saveDocuments } from '../runtime/documents.js'
import { defineTool, READS_KSEF, READS_LOCAL, WRITES_LOCAL } from './context.js'
import { amount, presentInvoice, rows, totals } from './present.js'

const day = z.iso.date()

export const syncInvoices = defineTool({
  description:
    'Fetch invoices from KSeF for a date range and store them with their XML. With saveDir also ' +
    'writes the XML (and PDF when asked) into that directory; existing files are kept. The call ' +
    'fails when any document is missing, so a success means the range is complete.',
  input: z.strictObject({
    dateFrom: day.describe('First day, YYYY-MM-DD, Europe/Warsaw'),
    dateTo: day.describe('Last day, inclusive'),
    subject: z
      .enum(['sales', 'cost'])
      .default('cost')
      .describe('sales = issued by this company, cost = received by it'),
    dateType: z
      .enum(['Invoicing', 'Issue', 'PermanentStorage'])
      .default('Invoicing')
      .describe('Invoicing = accepted by KSeF, Issue = date on the invoice'),
    counterpartyNip: z
      .string()
      .regex(/^\d{10}$/)
      .optional()
      .describe('NIP of the other party'),
    saveDir: z.string().optional().describe('Directory for the XML files'),
    pdf: z.boolean().default(false).describe('Also write PDF files, needs saveDir'),
  }),
  annotations: { ...WRITES_LOCAL, openWorldHint: true },
  async run(input, context) {
    if (input.dateFrom > input.dateTo) {
      throw new KsefnikError('DATE_RANGE', 'dateFrom is later than dateTo')
    }
    if (input.pdf && !input.saveDir) throw new KsefnikError('SAVE_DIR', 'pdf needs saveDir')
    // Checked before KSeF is asked, because downloads count against hourly limits.
    if (input.saveDir) context.files.exists(input.saveDir)

    const invoices = await context.ksef.invoices.fetch({
      from: input.dateFrom,
      to: input.dateTo,
      subjectType: input.subject === 'sales' ? 'Subject1' : 'Subject2',
      dateType: input.dateType,
      nip: input.counterpartyNip,
      includeXml: true,
    })
    const unread = invoices.filter((invoice) => !invoice.lineItems)
    return {
      subject: input.subject,
      totals: totals(invoices),
      ...rows(invoices, presentInvoice),
      onlyMetadataRead: unread.length > 0 ? unread.map((i) => i.ksefReference) : undefined,
      saved: input.saveDir
        ? await saveDocuments(context.files, context.ksef.config.environment, invoices, {
            dir: input.saveDir,
            pdf: input.pdf,
          })
        : undefined,
    }
  },
})

export const queryInvoices = defineTool({
  description:
    'Search invoices that sync-invoices stored earlier. Does not contact KSeF. Dates are issue dates.',
  input: z.strictObject({
    dateFrom: day.optional(),
    dateTo: day.optional(),
    nip: z
      .string()
      .regex(/^\d{10}$/)
      .optional()
      .describe('Seller or buyer'),
    invoiceNumber: z.string().optional(),
    ksefReference: z.string().optional(),
  }),
  annotations: READS_LOCAL,
  async run({ dateFrom, dateTo, ...query }, { ksef }) {
    const invoices = await ksef.storage.getInvoices({ from: dateFrom, to: dateTo, ...query })
    return { totals: totals(invoices), ...rows(invoices, presentInvoice) }
  },
})

export const getInvoice = defineTool({
  description:
    'Full content of one stored invoice: line items, due date, bank account, split payment. ' +
    'The invoice must have been synchronised before.',
  input: z.strictObject({ ksefReference: z.string() }),
  annotations: READS_KSEF,
  async run({ ksefReference }, { ksef }) {
    const invoice = await ksef.invoices.getDocument(ksefReference)
    const optional = (value: number | undefined) =>
      value === undefined ? undefined : amount(value)
    return {
      ...presentInvoice(invoice),
      vat: optional(invoice.vatAmount),
      salesDate: invoice.salesDate,
      paymentAccount: invoice.paymentAccount,
      splitPayment: invoice.splitPayment,
      lineItems: invoice.lineItems?.map((item) => ({
        ...item,
        unitNetPrice: optional(item.unitNetPrice),
        netAmount: optional(item.netAmount),
        grossAmount: optional(item.grossAmount),
      })),
    }
  },
})

export const validateInvoice = defineTool({
  description:
    'Check a local FA(2)/FA(3) invoice XML against 20 business rules before sending. ' +
    'It does not replace the schema validation done by KSeF.',
  input: z.strictObject({ filePath: z.string() }),
  annotations: READS_LOCAL,
  async run({ filePath }, { ksef, files }) {
    const xml = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
      files.read(filePath),
    )
    const invoice = invoiceFromFaXml(xml)
    const [report] = ksef.validation.validate([invoice])
    return {
      valid: report!.valid,
      errors: report!.results.filter((result) => !result.valid),
      invoice: presentInvoice(invoice),
    }
  },
})
