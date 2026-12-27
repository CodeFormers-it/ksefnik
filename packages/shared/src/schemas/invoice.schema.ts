import { z } from 'zod'
import { nipSchema } from './helpers.js'

/** Amounts are integers in the minor unit of the invoice currency (1.00 = 100). */
export const LineItemSchema = z.object({
  lineNumber: z.number().int().positive(),
  description: z.string().min(1),
  unit: z.string().optional(),
  quantity: z.number().optional(),
  unitNetPrice: z.number().int().optional(),
  netAmount: z.number().int().optional(),
  grossAmount: z.number().int().optional(),
  vatRate: z.number().int().min(0).max(100).optional(),
})

export const InvoiceSchema = z.object({
  id: z.uuid(),
  invoiceNumber: z.string().min(1),
  sellerNIP: nipSchema,
  buyerNIP: nipSchema.optional(),
  /** Negative for corrections that lower the original amount. */
  grossAmount: z.number().int(),
  netAmount: z.number().int().optional(),
  vatAmount: z.number().int().optional(),
  currency: z.string().regex(/^[A-Z]{3}$/, 'Currency must be an ISO 4217 code'),
  /** Date on the invoice (field P_1), not the date KSeF received it. */
  issueDate: z.iso.date(),
  salesDate: z.iso.date().optional(),
  dueDate: z.iso.date().optional(),
  ksefReference: z.string().optional(),
  /** When KSeF accepted the document for processing. */
  ksefAcceptedAt: z.iso.datetime({ offset: true }).optional(),
  /** KSeF invoice type, e.g. `Vat`, `Kor`, `Zal`, `Roz`. */
  invoiceType: z.string().optional(),
  sellerName: z.string().optional(),
  buyerName: z.string().optional(),
  /** Seller account (26-digit NRB or a foreign IBAN) from the invoice. */
  paymentAccount: z.string().optional(),
  /** True when the invoice requires split payment (mechanizm podzielonej płatności). */
  splitPayment: z.boolean().optional(),
  /** True when the invoice itself states that it has been paid. */
  paid: z.boolean().optional(),
  description: z.string().optional(),
  lineItems: z.array(LineItemSchema).optional(),
  rawXml: z.string().optional(),
  createdAt: z.iso.datetime(),
})

export type Invoice = z.infer<typeof InvoiceSchema>
export type LineItem = z.infer<typeof LineItemSchema>
