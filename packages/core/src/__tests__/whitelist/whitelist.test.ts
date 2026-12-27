import { describe, expect, it, vi } from 'vitest'
import { checkWhitelist } from '../../whitelist/index.js'

const query = {
  nip: '5213456784',
  account: 'PL61 1090 1014 0000 0712 1981 2874',
  date: '2027-01-05',
}
const answer = (body: unknown, status = 200) =>
  vi.fn<typeof fetch>(async () => new Response(JSON.stringify(body), { status }))

describe('checkWhitelist', () => {
  it('asks about the normalised account and keeps the proof of the query', async () => {
    const fetchImpl = answer({ result: { accountAssigned: 'TAK', requestId: 'abc' } })
    expect(await checkWhitelist(query, fetchImpl)).toMatchObject({
      assigned: true,
      requestId: 'abc',
    })
    expect(String(fetchImpl.mock.lastCall![0])).toBe(
      'https://wykazpodatnikowvat.mf.gov.pl/api/check/nip/5213456784/bank-account/61109010140000071219812874?date=2027-01-05',
    )
  })

  it('never turns an unclear answer into a verdict', async () => {
    await expect(
      checkWhitelist(query, answer({ message: 'Limit', code: 'WL-191' }, 429)),
    ).rejects.toThrow(/Limit/)
    await expect(
      checkWhitelist(query, answer({ result: { accountAssigned: '?', requestId: 'x' } })),
    ).rejects.toThrow(/refused/)
    await expect(
      checkWhitelist(query, vi.fn<typeof fetch>().mockRejectedValue(new TypeError('offline'))),
    ).rejects.toThrow(/did not answer/)
  })

  it('refuses an account with a wrong checksum without asking', async () => {
    const fetchImpl = answer({})
    await expect(
      checkWhitelist({ ...query, account: '61109010140000071219812875' }, fetchImpl),
    ).rejects.toThrow(/valid NIP/)
    expect(fetchImpl).not.toHaveBeenCalled()
  })
})
