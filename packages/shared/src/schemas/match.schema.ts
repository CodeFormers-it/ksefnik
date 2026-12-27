import { z } from 'zod'

export const MatchSchema = z.object({
  id: z.uuid(),
  invoiceId: z.uuid(),
  transactionId: z.uuid(),
  transactionIds: z.array(z.uuid()).optional(),
  confidence: z.number().int().min(0).max(100),
  passName: z.string(),
  reasons: z.array(z.string()),
  confirmed: z.boolean().default(false),
  createdAt: z.iso.datetime(),
})

export type Match = z.infer<typeof MatchSchema>
