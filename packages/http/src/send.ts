import { parseFaXml } from '@ksefnik/core'
import { describeStatus } from './api-error.js'
import { aesEncrypt, createSymmetricKey, sha256Base64, type SymmetricKey } from './crypto.js'
import { PATHS, type KsefEnvironment } from './endpoints.js'
import { KsefApiError, KsefInvoiceRejectedError, KsefSendUncertainError } from './errors.js'
import type {
  KsefFormCode,
  KsefOpenOnlineSessionRequest,
  KsefOpenOnlineSessionResponse,
  KsefSendInvoiceRequest,
  KsefSendInvoiceResponse,
  KsefSessionInvoiceStatusResponse,
  KsefSessionInvoicesResponse,
} from './generated/index.js'
import { encryptionInfo, type PublicKeys } from './public-keys.js'
import { isTransient, poll } from './retry.js'
import type { ApiSession } from './session.js'

/** How long a document whose upload broke off is looked for in the session. */
const LOOKUP_TIMEOUT_MS = 20_000

export interface SentInvoice {
  ksefReferenceNumber: string
  timestamp: string
  sessionReference: string
  invoiceReference: string
}

function formCodeOf(xml: string, environment: KsefEnvironment): KsefFormCode {
  const unsupported = (reason: string, cause?: unknown): KsefApiError =>
    new KsefApiError(`Cannot send this document to KSeF: ${reason}`, {
      detailCode: 'UNSUPPORTED_INVOICE',
      cause,
    })

  let form: { formCode: string; schemaVersion: string }
  try {
    form = parseFaXml(xml)
  } catch (cause) {
    throw unsupported((cause as Error).message, cause)
  }
  const { formCode: systemCode, schemaVersion } = form
  if (schemaVersion !== '1-0E' || (systemCode !== 'FA (3)' && systemCode !== 'FA (2)')) {
    throw unsupported(`form ${systemCode} ${schemaVersion} is not supported, expected FA (3) 1-0E`)
  }
  if (systemCode === 'FA (2)' && environment !== 'test') {
    throw unsupported('FA (2) is accepted only by the test environment, use FA (3)')
  }
  return { systemCode, schemaVersion, value: 'FA' }
}

export interface SendOptions {
  environment: KsefEnvironment
  timeoutMs: number
  /** Last chance to cancel, right before the document leaves. */
  beforeUpload?: () => void | Promise<void>
}

/** Sends one invoice in its own online session and waits for the KSeF number. */
export async function sendInvoice(
  session: ApiSession,
  keys: PublicKeys,
  xml: string,
  { environment, timeoutMs, beforeUpload }: SendOptions,
): Promise<SentInvoice> {
  const formCode = formCodeOf(xml, environment)
  const document = Buffer.from(xml, 'utf8')
  const symmetric = createSymmetricKey()
  const sessionReference = await openSession(session, keys, formCode, symmetric)
  const upload = new InvoiceUpload(session, sessionReference, sha256Base64(document))

  let invoiceReference: string
  try {
    await beforeUpload?.()
    invoiceReference = await upload.submit(document, symmetric)
  } finally {
    await closeSession(session, sessionReference)
  }
  return upload.waitForResult(invoiceReference, timeoutMs)
}

async function openSession(
  session: ApiSession,
  keys: PublicKeys,
  formCode: KsefFormCode,
  symmetric: SymmetricKey,
): Promise<string> {
  const { referenceNumber } = await keys.use('SymmetricKeyEncryption', (publicKey) => {
    const body: KsefOpenOnlineSessionRequest = {
      formCode,
      encryption: encryptionInfo(symmetric, publicKey),
    }
    return session.json<KsefOpenOnlineSessionResponse>({
      method: 'POST',
      path: PATHS.onlineSessions,
      limit: 'onlineSession',
      body,
    })
  })
  return referenceNumber
}

/** The invoice is processed without this, and KSeF closes an idle session after 12 hours. */
async function closeSession(session: ApiSession, sessionReference: string): Promise<void> {
  try {
    await session.json({
      method: 'POST',
      path: PATHS.onlineSessionClose(sessionReference),
      limit: 'onlineSessionClose',
    })
  } catch {
    // A failure here must not hide what happened to the invoice.
  }
}

/** KSeF answered and did not take the document. Any other failure leaves that open. */
function isRefusal(error: unknown): boolean {
  if (!(error instanceof KsefApiError) || error.statusCode === undefined) return false
  return error.statusCode >= 400 && error.statusCode < 500 && error.statusCode !== 408
}

class InvoiceUpload {
  constructor(
    private readonly session: ApiSession,
    private readonly sessionReference: string,
    private readonly invoiceHash: string,
  ) {}

  /** Uploads the document once. Returns its reference in the session. */
  async submit(document: Buffer, symmetric: SymmetricKey): Promise<string> {
    const encrypted = aesEncrypt(document, symmetric)
    const body: KsefSendInvoiceRequest = {
      invoiceHash: this.invoiceHash,
      invoiceSize: document.length,
      encryptedInvoiceHash: sha256Base64(encrypted),
      encryptedInvoiceSize: encrypted.length,
      encryptedInvoiceContent: encrypted.toString('base64'),
      offlineMode: false,
    }
    try {
      const { referenceNumber } = await this.session.json<KsefSendInvoiceResponse>({
        method: 'POST',
        path: PATHS.onlineSessionInvoices(this.sessionReference),
        limit: 'invoiceSend',
        body,
        repeatable: false,
      })
      return referenceNumber
    } catch (error) {
      if (isRefusal(error)) throw error
      return this.findReference(error)
    }
  }

  async waitForResult(invoiceReference: string, timeoutMs: number): Promise<SentInvoice> {
    let final: KsefSessionInvoiceStatusResponse | undefined
    try {
      final = await poll(async () => {
        const invoice = await this.session.json<KsefSessionInvoiceStatusResponse>({
          method: 'GET',
          path: PATHS.sessionInvoice(this.sessionReference, invoiceReference),
          limit: 'invoiceStatus',
        })
        return invoice.status.code < 200 ? undefined : invoice
      }, timeoutMs)
    } catch (cause) {
      throw this.uncertain(
        'KSeF took the invoice, but its result cannot be read',
        cause,
        invoiceReference,
      )
    }
    if (!final) {
      const message = `KSeF took the invoice, but did not process it within ${timeoutMs / 1000} s`
      throw this.uncertain(message, undefined, invoiceReference)
    }

    const { status, ksefNumber } = final
    if (status.code === 200 && ksefNumber) {
      return {
        ksefReferenceNumber: ksefNumber,
        timestamp: final.acquisitionDate ?? final.invoicingDate,
        sessionReference: this.sessionReference,
        invoiceReference,
      }
    }
    throw new KsefInvoiceRejectedError(
      `KSeF rejected the invoice (${status.code}): ${describeStatus(status)}`,
      this.sessionReference,
      invoiceReference,
      {
        detailCode: String(status.code),
        context: { sessionReference: this.sessionReference, invoiceReference, status },
        originalKsefNumber: status.extensions?.['originalKsefNumber'] ?? undefined,
        originalSessionReference:
          status.extensions?.['originalSessionReferenceNumber'] ?? undefined,
      },
    )
  }

  /** Looks for a document whose upload ended without an answer. */
  private async findReference(uploadError: unknown): Promise<string> {
    let reference: string | undefined
    try {
      reference = await poll(() => this.lookUp(), LOOKUP_TIMEOUT_MS)
    } catch {
      // The upload error below says more than a failed lookup.
    }
    if (reference) return reference
    throw this.uncertain('KSeF did not confirm that it received the invoice', uploadError)
  }

  private async lookUp(): Promise<string | undefined> {
    try {
      const { invoices } = await this.session.json<KsefSessionInvoicesResponse>({
        method: 'GET',
        path: PATHS.sessionInvoices(this.sessionReference),
        limit: 'sessionInvoiceList',
      })
      return invoices.find(({ invoiceHash }) => invoiceHash === this.invoiceHash)?.referenceNumber
    } catch (error) {
      // The connection that broke the upload may need a moment to come back.
      if (isTransient(error)) return undefined
      throw error
    }
  }

  private uncertain(
    message: string,
    cause: unknown,
    invoiceReference?: string,
  ): KsefSendUncertainError {
    const reason = cause instanceof Error ? ` (${cause.message})` : ''
    return new KsefSendUncertainError(
      `${message}${reason}. Check session ${this.sessionReference}. Sending the same document ` +
        'again is safe: KSeF answers a duplicate with code 440 and the original KSeF number.',
      this.sessionReference,
      this.invoiceHash,
      invoiceReference,
      cause,
    )
  }
}
