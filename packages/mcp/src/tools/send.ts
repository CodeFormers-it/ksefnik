import { invoiceFromFaXml } from '@ksefnik/core'
import type { Ksefnik } from '@ksefnik/core'
import { invoiceIdFromKsefNumber, KsefnikError } from '@ksefnik/shared'
import type { SendInvoiceResult } from '@ksefnik/shared'
import { z } from 'zod'
import type { Approval } from '../approval/index.js'
import { defineTool, READS_KSEF, READS_LOCAL } from './context.js'
import type { ToolContext } from './context.js'

/** Sends and stores the invoice, so it takes part in reconciliation right away. */
export async function sendAndStore(
  ksef: Ksefnik,
  xml: string,
  beforeUpload: () => void,
): Promise<SendInvoiceResult> {
  const invoice = invoiceFromFaXml(xml)
  if (invoice.sellerNIP !== ksef.config.nip) {
    throw new KsefnikError(
      'WRONG_SELLER',
      `The seller on the invoice is NIP ${invoice.sellerNIP}, not ${ksef.config.nip}`,
    )
  }
  const result = await ksef.invoices.send({ xml, nip: ksef.config.nip, beforeUpload })
  try {
    await ksef.storage.saveInvoices([
      {
        ...invoice,
        id: invoiceIdFromKsefNumber(result.ksefReference),
        ksefReference: result.ksefReference,
        ksefAcceptedAt: result.timestamp,
      },
    ])
  } catch (error) {
    // The invoice is in KSeF, so this must not look like a failed sending. The
    // next synchronisation stores it.
    process.stderr.write(
      `ksefnik: ${result.ksefReference} was sent but not stored: ${String(error)}\n`,
    )
  }
  return result
}

function requireApproval({ approval }: ToolContext) {
  if (!approval) throw new KsefnikError('SEND_OFF', 'Sending invoices is turned off')
  return approval
}

function present(approval: Approval) {
  const { id, status, expiresAt, environment, lines, warnings, result, error } = approval
  return { approvalId: id, status, expiresAt, environment, summary: lines, warnings, result, error }
}

export const sendInvoice = defineTool({
  description:
    'Ask the owner to approve sending an FA(3) invoice XML to KSeF. Nothing is sent by this call: ' +
    'the owner opens approvalUrl, reads the summary and confirms with a PIN. No answer within 15 ' +
    'minutes means the invoice is not sent. An invoice in KSeF cannot be deleted, only corrected. ' +
    'Show approvalUrl to the user, never open it or ask for the PIN yourself.',
  input: z.strictObject({ filePath: z.string().describe('FA(3) XML file') }),
  annotations: {
    readOnlyHint: false,
    destructiveHint: true,
    idempotentHint: true,
    openWorldHint: true,
  },
  async run({ filePath }, context) {
    const { gate, page } = requireApproval(context)
    const xml = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
      context.files.read(filePath),
    )
    // First, because a request that nobody can open would only block the number.
    await page.start()
    const approval = gate.request(xml)
    const { url, notified } = await page.present(approval)
    return { ...present(approval), approvalUrl: url, ownerNotified: notified }
  },
})

export const sendStatus = defineTool({
  description: 'Check whether the owner decided about an invoice, optionally waiting for it.',
  input: z.strictObject({
    approvalId: z.string(),
    waitSeconds: z.number().int().min(0).max(50).default(0),
  }),
  annotations: READS_LOCAL,
  async run({ approvalId, waitSeconds }, context) {
    const approval = await requireApproval(context).gate.wait(approvalId, waitSeconds * 1000)
    if (!approval) {
      throw new KsefnikError(
        'NO_APPROVAL',
        'Unknown request. Requests do not survive a restart; an unknown request sent nothing after it.',
      )
    }
    return present(approval)
  },
})

export const getUpo = defineTool({
  description:
    'Official confirmation of receipt (UPO) for an invoice sent by this company. ' +
    'sessionReference comes from the result of send-status.',
  input: z.strictObject({
    ksefReference: z.string(),
    sessionReference: z.string(),
    filePath: z.string().optional().describe('Where to save the UPO XML'),
  }),
  annotations: READS_KSEF,
  async run({ ksefReference, sessionReference, filePath }, { ksef, files }) {
    if (filePath && !/\.xml$/i.test(filePath)) {
      throw new KsefnikError('UPO_FILE', 'The file with the UPO must end with .xml')
    }
    if (filePath) files.exists(filePath)
    const upo = await ksef.invoices.getUpo(ksefReference, sessionReference)
    if (upo.status !== 'confirmed') return { status: upo.status }
    if (!filePath) return { status: upo.status, upoXml: upo.upoXml }
    files.writeNew(filePath, upo.upoXml)
    return { status: upo.status, filePath }
  },
})
