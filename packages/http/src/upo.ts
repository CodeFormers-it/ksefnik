import { PATHS } from './endpoints.js'
import { KsefApiError } from './errors.js'
import type { ApiSession } from './session.js'

/** No UPO for this invoice in this session, normally because it is not generated yet. */
const UPO_NOT_FOUND = '21178'

/** Downloads the UPO (official receipt) of an invoice from the session that sent it. */
export async function fetchUpo(
  session: ApiSession,
  ksefNumber: string,
  sessionReference: string,
): Promise<{ xml: string; status: 'confirmed' | 'pending' }> {
  try {
    const xml = await session.xml({
      method: 'GET',
      path: PATHS.invoiceUpo(sessionReference, ksefNumber),
      limit: 'sessionMisc',
    })
    return { xml, status: 'confirmed' }
  } catch (error) {
    if (error instanceof KsefApiError && error.detailCode === UPO_NOT_FOUND) {
      return { xml: '', status: 'pending' }
    }
    throw error
  }
}
