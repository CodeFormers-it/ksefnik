import { KsefnikError, isValidNIP, isValidNrb, normalizeNrb } from '@ksefnik/shared'

const BASE_URL = 'https://wykazpodatnikowvat.mf.gov.pl/api'
const TIMEOUT_MS = 15_000

export interface WhitelistCheck {
  nip: string
  account: string
  date: string
  /** Whether the account is registered for this active VAT payer. */
  assigned: boolean
  /** Proof of the query for the tax office; keep it with the payment. */
  requestId: string
}

/**
 * Asks the public register of VAT payers (biała lista) whether an account
 * belongs to the given NIP. A negative answer is not proof of fraud: the payee
 * may not be an active VAT payer or may use an account the register does not list.
 */
export async function checkWhitelist(
  query: { nip: string; account: string; date: string },
  fetchImpl: typeof fetch = fetch,
): Promise<WhitelistCheck> {
  const account = normalizeNrb(query.account)
  if (!isValidNIP(query.nip) || !account || !isValidNrb(account)) {
    throw new KsefnikError(
      'WHITELIST_INPUT',
      'White list check needs a valid NIP and a Polish account number',
    )
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(query.date)) {
    throw new KsefnikError('WHITELIST_INPUT', `Date must be YYYY-MM-DD, got: ${query.date}`)
  }

  let response: Response
  let body: {
    result?: { accountAssigned?: string; requestId?: string }
    message?: string
    code?: string
  }
  try {
    response = await fetchImpl(
      `${BASE_URL}/check/nip/${query.nip}/bank-account/${account}?date=${query.date}`,
      {
        headers: { Accept: 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      },
    )
    body = (await response.json()) as typeof body
  } catch (error) {
    throw new KsefnikError('WHITELIST_UNAVAILABLE', 'White list of VAT payers did not answer', {
      cause: error instanceof Error ? error.message : String(error),
    })
  }

  const { accountAssigned, requestId } = body.result ?? {}
  if (!response.ok || !requestId || (accountAssigned !== 'TAK' && accountAssigned !== 'NIE')) {
    throw new KsefnikError(
      'WHITELIST_ERROR',
      `White list of VAT payers refused the query: ${body.message ?? `HTTP ${response.status}`}`,
      { code: body.code, status: response.status },
    )
  }
  return {
    nip: query.nip,
    account,
    date: query.date,
    assigned: accountAssigned === 'TAK',
    requestId,
  }
}
