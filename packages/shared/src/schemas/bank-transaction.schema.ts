import { z } from 'zod'

const nip = z.string().regex(/^\d{10}$/)

/** Fields of a Polish split-payment transfer title (`/VAT/…/IDC/…/INV/…/TXT/…`). */
export const SplitPaymentSchema = z.object({
  vatAmount: z.number().int(),
  nip: z.string(),
  invoiceNumber: z.string().optional(),
  text: z.string().optional(),
})

export const BankTransactionSchema = z.object({
  id: z.uuid(),
  /** Booking date. */
  date: z.iso.date(),
  valueDate: z.iso.date().optional(),
  /** Minor units; negative = money out. */
  amount: z.number().int(),
  /** ISO 4217 code; absent means PLN. */
  currency: z
    .string()
    .regex(/^[A-Z]{3}$/)
    .optional(),
  /** Transfer title with bank line breaks and subfield tags removed. */
  description: z.string(),
  /** Own account this transaction belongs to (26-digit NRB). */
  account: z.string().optional(),
  counterpartyAccount: z.string().optional(),
  /** Reference assigned by the bank, unique per booking when present. */
  bankReference: z.string().optional(),
  senderName: z.string().optional(),
  senderNIP: nip.optional(),
  recipientName: z.string().optional(),
  recipientNIP: nip.optional(),
  /** KSeF numbers found in the title, checksum verified. */
  ksefReferences: z.array(z.string()).optional(),
  /** KSeF collective identifiers (identyfikator zbiorczy) found in the title. */
  collectiveIdentifiers: z.array(z.string()).optional(),
  splitPayment: SplitPaymentSchema.optional(),
  bank: z.enum(['mt940', 'camt', 'mbank', 'ing', 'pko', 'santander', 'other']),
  /** Statement entry as delivered by the bank. */
  raw: z.string(),
  createdAt: z.iso.datetime(),
})

export type BankTransaction = z.infer<typeof BankTransactionSchema>
export type SplitPayment = z.infer<typeof SplitPaymentSchema>

export interface BankStatement {
  format: BankTransaction['bank']
  /** 26-digit NRB. */
  account?: string
  currency: string
  statementNumber?: string
  from?: string
  to?: string
  openingBalance?: number
  closingBalance?: number
  transactions: BankTransaction[]
  /** Problems the reader must know about, e.g. a balance that does not add up. */
  warnings: string[]
}
