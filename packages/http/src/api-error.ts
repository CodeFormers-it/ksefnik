import { KsefApiError, KsefAuthError, KsefRateLimitError, type KsefErrorInfo } from './errors.js'
import type {
  KsefBadRequestProblem,
  KsefExceptionResponse,
  KsefForbiddenProblem,
} from './generated/index.js'

/** Every error body KSeF sends: Problem Details, `exception` and `status`. */
interface ErrorBody extends Partial<Pick<KsefBadRequestProblem, 'title' | 'detail' | 'errors'>> {
  reasonCode?: KsefForbiddenProblem['reasonCode']
  security?: KsefForbiddenProblem['security']
  traceId?: string | null
  exception?: KsefExceptionResponse['exception']
  /** An object in the original format of 429, the HTTP status in Problem Details. */
  status?: number | Entry
}

interface Entry {
  code?: number | string
  description?: string | null
  details?: string[] | null
}

/** One minute covers the per-minute limits when KSeF does not say how long to wait. */
const FALLBACK_RETRY_AFTER_S = 60

export function describeStatus({ description, details }: Entry): string {
  return [description, details?.filter(Boolean).join('; ')].filter(Boolean).join(' - ')
}

function entriesOf(body: ErrorBody): Entry[] {
  if (body.exception?.exceptionDetailList?.length) {
    return body.exception.exceptionDetailList.map((entry) => ({
      code: entry.exceptionCode,
      description: entry.exceptionDescription,
      details: entry.details,
    }))
  }
  if (body.errors?.length) return body.errors
  if (body.title || body.detail) {
    const permissions = body.security?.['requiredAnyOfPermissions']
    const required = Array.isArray(permissions)
      ? [`Required permission, any of: ${permissions.join(', ')}`]
      : []
    return [
      {
        code: body.reasonCode,
        description: body.title,
        details: [body.detail ?? '', ...required],
      },
    ]
  }
  // Its code only repeats the HTTP status.
  if (typeof body.status === 'object') return [{ ...body.status, code: undefined }]
  return []
}

/** Seconds from a `Retry-After` header in either of its forms: seconds or an HTTP date. */
function retryAfterSeconds(headers: Headers): number {
  const value = headers.get('retry-after')?.trim()
  if (!value) return FALLBACK_RETRY_AFTER_S
  if (/^\d+$/.test(value)) return Number(value)
  const until = Date.parse(value)
  if (Number.isNaN(until)) return FALLBACK_RETRY_AFTER_S
  // Relative to the server clock when it is known, the local one may be off.
  const now = Date.parse(headers.get('date') ?? '')
  return Math.max(0, Math.ceil((until - (Number.isNaN(now) ? Date.now() : now)) / 1000))
}

/** Turns an unsuccessful response into a typed error with everything KSeF said about it. */
export function toApiError(
  response: Response,
  text: string,
  target: { method: string; path: string },
): KsefApiError {
  const { status: statusCode, headers } = response
  const context: Record<string, unknown> = { ...target }
  let body: ErrorBody = {}
  try {
    const parsed: unknown = JSON.parse(text)
    if (parsed !== null && typeof parsed === 'object') body = parsed
  } catch {
    // Not KSeF but something in front of it, such as an HTML page of the firewall.
    context.body = text.slice(0, 500)
  }

  const entries = entriesOf(body)
  const code = entries.find((entry) => entry.code !== undefined)?.code
  const reason = entries.map(describeStatus).filter(Boolean).join('; ')
  const message = `KSeF answered ${statusCode}${code === undefined ? '' : ` (${code})`}: ${
    reason || 'no details given'
  }`
  const info: KsefErrorInfo = {
    statusCode,
    requestId: body.traceId ?? body.exception?.serviceCode ?? undefined,
    detailCode: code === undefined ? undefined : String(code),
    context: { ...context, payload: body },
  }

  if (statusCode === 429) {
    return new KsefRateLimitError(message, retryAfterSeconds(headers), {
      requestId: info.requestId,
      context: info.context,
    })
  }
  if (statusCode === 401 || statusCode === 403) return new KsefAuthError(message, info)
  return new KsefApiError(message, info)
}
