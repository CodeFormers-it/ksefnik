import { KsefApiError as SharedKsefApiError } from '@ksefnik/shared'

export interface KsefErrorInfo {
  /** HTTP status; absent when KSeF gave no HTTP answer or the operation itself failed. */
  statusCode?: number
  /** Trace id to quote in a report to the KSeF help desk. */
  requestId?: string
  /** KSeF exception or operation code (`'21178'`), or a code of this client (`'TIMEOUT'`). */
  detailCode?: string
  context?: Record<string, unknown>
  cause?: unknown
}

export class KsefApiError extends SharedKsefApiError {
  readonly requestId?: string
  readonly detailCode?: string

  constructor(message: string, info: KsefErrorInfo = {}) {
    super(message, info.statusCode, info.context)
    this.name = 'KsefApiError'
    this.requestId = info.requestId
    this.detailCode = info.detailCode
    if (info.cause !== undefined) this.cause = info.cause
  }
}

/** Login failed, the session is gone or it lacks a permission. */
export class KsefAuthError extends KsefApiError {
  constructor(message: string, info: KsefErrorInfo = {}) {
    super(message, info)
    this.name = 'KsefAuthError'
  }
}

/** A KSeF request limit is used up, reported by KSeF or predicted by the client. */
export class KsefRateLimitError extends KsefApiError {
  constructor(
    message: string,
    /** Seconds to wait before the next request. */
    readonly retryAfter: number,
    info: Omit<KsefErrorInfo, 'statusCode' | 'detailCode'> = {},
  ) {
    super(message, { ...info, statusCode: 429, detailCode: 'RATE_LIMIT' })
    this.name = 'KsefRateLimitError'
  }
}

/** KSeF processed the document and refused it. `detailCode` is the KSeF status code. */
export class KsefInvoiceRejectedError extends KsefApiError {
  /** Set for a duplicate (440): number of the invoice KSeF already has. */
  readonly originalKsefNumber?: string
  /** Set for a duplicate (440): session to download the UPO of the original from. */
  readonly originalSessionReference?: string

  constructor(
    message: string,
    readonly sessionReference: string,
    readonly invoiceReference: string,
    info: KsefErrorInfo & { originalKsefNumber?: string; originalSessionReference?: string },
  ) {
    super(message, info)
    this.name = 'KsefInvoiceRejectedError'
    this.originalKsefNumber = info.originalKsefNumber
    this.originalSessionReference = info.originalSessionReference
  }
}

/** The document may or may not have reached KSeF. `detailCode` is `'SEND_UNCERTAIN'`. */
export class KsefSendUncertainError extends KsefApiError {
  constructor(
    message: string,
    readonly sessionReference: string,
    /** SHA-256 of the document in Base64, as listed by KSeF in the session. */
    readonly invoiceHash: string,
    /** Set when KSeF took the document but its result is not known. */
    readonly invoiceReference: string | undefined,
    cause: unknown,
  ) {
    super(message, {
      detailCode: 'SEND_UNCERTAIN',
      context: { sessionReference, invoiceHash, invoiceReference },
      cause,
    })
    this.name = 'KsefSendUncertainError'
  }
}
