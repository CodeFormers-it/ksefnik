import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createKsefnik } from '@ksefnik/core'
import { createKsefSimulator } from '@ksefnik/simulator'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Invoice } from '@ksefnik/shared'
import { ApprovalGate, ApprovalPage, OwnerState } from '../approval/index.js'
import { FileAccess } from '../runtime/files.js'
import { createMcpServer } from '../server.js'
import { ACCOUNT, costInvoice, faXml, KSEF_NUMBER, OWN_NIP } from './fixtures.js'

const OWN_ACCOUNT = '27114020040000300201355387'
const STATEMENT = `:20:X
:25:PL${OWN_ACCOUNT}
:28C:1/1
:60F:C270101PLN1000,00
:61:2701100110D123,00NTRFNONREF//B1
:86:020~00Przelew~20${KSEF_NUMBER.slice(0, 27)}~21${KSEF_NUMBER.slice(27)}~32Beta
:62F:C270131PLN877,00
-
`

let dir: string
let close: () => Promise<void>

async function connect(invoices: Invoice[], withApproval = false) {
  const { adapter } = createKsefSimulator({ scenario: 'happy-path', invoices })
  const ksef = createKsefnik({ config: { nip: OWN_NIP, environment: 'test' }, adapter })
  const gate = new ApprovalGate({
    nip: OWN_NIP,
    environment: 'test',
    owner: new OwnerState(join(dir, 'home')),
    send: async () => {
      throw new Error('must not be called')
    },
  })
  const page = new ApprovalPage(gate, { port: 0 })
  const server = createMcpServer({
    ksef,
    files: new FileAccess([dir]),
    approval: withApproval ? { gate, page } : undefined,
  })
  const client = new Client({ name: 'test', version: '1' })
  const [a, b] = InMemoryTransport.createLinkedPair()
  await Promise.all([server.connect(a), client.connect(b)])
  close = async () => {
    page.close()
    await client.close()
  }

  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const result = await client.callTool({ name, arguments: args })
    const [{ text }] = result.content as [{ text: string }]
    return {
      isError: result.isError === true,
      text,
      data: result.isError ? undefined : JSON.parse(text),
    }
  }
  return { client, call, gate }
}

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'ksefnik-mcp-')))
})
afterEach(async () => {
  vi.restoreAllMocks()
  await close()
  rmSync(dir, { recursive: true })
})

describe('MCP tools', () => {
  it('offers sending only when the owner enabled it', async () => {
    const { client } = await connect([])
    const names = (await client.listTools()).tools.map((tool) => tool.name)
    expect(names).toContain('month-report')
    expect(names).not.toContain('send-invoice')
  })

  it('rejects a misspelled filter instead of ignoring it', async () => {
    const { call } = await connect([costInvoice()])
    const result = await call('query-invoices', { from: '2030-01-01' })
    expect(result.isError).toBe(true)
    expect(result.text).toContain('from')
  })

  it('saves XML once and returns readable amounts without the documents', async () => {
    const { call } = await connect([costInvoice()])
    const args = { dateFrom: '2027-01-01', dateTo: '2027-01-31', saveDir: join(dir, '01.2027') }
    const first = await call('sync-invoices', args)
    expect(first.data).toMatchObject({
      count: 1,
      totals: { PLN: '123.00' },
      saved: { xmlWritten: 1 },
    })
    expect(first.text).not.toContain('<Faktura')
    expect((await call('sync-invoices', args)).data.saved).toMatchObject({
      xmlWritten: 0,
      xmlAlreadyThere: 1,
    })
    expect(readFileSync(join(dir, '01.2027', `${KSEF_NUMBER}.xml`), 'utf8')).toBe(
      costInvoice().rawXml,
    )
    expect((await call('query-invoices')).data.count).toBe(1)
  })

  it('refuses to save outside the allowed directories before asking KSeF', async () => {
    const { call } = await connect([costInvoice()])
    const result = await call('sync-invoices', {
      dateFrom: '2027-01-01',
      dateTo: '2027-01-31',
      saveDir: '/etc/ksefnik',
    })
    expect(result.text).toMatch(/outside the allowed directories/)
    expect((await call('query-invoices')).data.count).toBe(0)
  })

  it('closes a month: finds the paid invoice, the uncovered days and nothing else', async () => {
    const { call } = await connect([costInvoice()])
    const path = join(dir, 'january.sta')
    writeFileSync(path, STATEMENT)
    await call('sync-invoices', { dateFrom: '2027-01-01', dateTo: '2027-01-31' })
    expect((await call('import-bank', { filePaths: [path] })).data.files[0].newTransactions).toBe(1)
    expect((await call('import-bank', { filePaths: [path] })).data.files[0]).toMatchObject({
      newTransactions: 0,
      alreadyImported: 1,
    })
    const { data } = await call('month-report', { month: '2027-01' })
    expect(data.unpaidCosts.count).toBe(0)
    expect(data.paymentsWithoutInvoice.count).toBe(0)
    expect(data.transfersWithoutKsefNumber.count).toBe(0)
  })

  it('writes a transfer file with the KSeF number after the white list check', async () => {
    const { call } = await connect([costInvoice()])
    await call('sync-invoices', { dateFrom: '2027-01-01', dateTo: '2027-01-31' })
    const answer = (accountAssigned: string) =>
      vi
        .spyOn(globalThis, 'fetch')
        .mockImplementation(async () =>
          Response.json({ result: { accountAssigned, requestId: 'proof' } }),
        )
    const filePath = join(dir, 'transfers.pli')
    const args = {
      ksefReferences: [KSEF_NUMBER],
      fromAccount: OWN_ACCOUNT,
      senderName: 'Alfa',
      date: '2027-01-10',
      filePath,
    }

    answer('NIE')
    const refused = await call('prepare-payments', args)
    expect(refused.text).toMatch(/white list/)
    expect(() => readFileSync(filePath)).toThrow()

    answer('TAK')
    const written = await call('prepare-payments', args)
    expect(written.data).toMatchObject({
      total: '123.00',
      payments: [{ account: ACCOUNT, whitelistRequestId: 'proof' }],
    })
    expect(readFileSync(filePath, 'latin1').replaceAll('|', '')).toContain(KSEF_NUMBER)
  })

  it('refuses a transfer file whenever paying could be a mistake', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      Response.json({ result: { accountAssigned: 'TAK', requestId: 'proof' } }),
    )
    let files = 0
    const refusal = async (invoices: Invoice[], statement?: string, extension = 'pli') => {
      const filePath = join(dir, `x${++files}.${extension}`)
      const { call } = await connect(invoices)
      await call('sync-invoices', { dateFrom: '2027-01-01', dateTo: '2027-01-31' })
      if (statement) {
        const path = join(dir, 'statement.sta')
        writeFileSync(path, statement)
        await call('import-bank', { filePaths: [path] })
      }
      const args = { fromAccount: OWN_ACCOUNT, senderName: 'Alfa', date: '2027-01-20', filePath }
      const first = await call('prepare-payments', { ...args, ksefReferences: [KSEF_NUMBER] })
      const again = { ...args, ksefReferences: [KSEF_NUMBER], filePath: `${filePath}.pli` }
      return first.isError ? first.text : (await call('prepare-payments', again)).text
    }
    const account = (nrb: string) => `<RachunekBankowy><NrRB>${nrb}</NrRB></RachunekBankowy>`
    const withPayment = (xml: string) => {
      const base = costInvoice()
      return [{ ...base, rawXml: base.rawXml!.replace('</Platnosc>', `${xml}</Platnosc>`) }]
    }
    const factor = `<RachunekBankowyFaktora><NrRB>${OWN_ACCOUNT}</NrRB></RachunekBankowyFaktora>`
    const correction = costInvoice({
      invoiceNumber: 'KOR/1',
      invoiceType: 'Kor',
      grossAmount: -2300,
      ksefReference: 'OTHER',
      rawXml: costInvoice().rawXml!.replace(
        '<FaWiersz>',
        `<DaneFaKorygowanej><NrKSeFFaKorygowanej>${KSEF_NUMBER}</NrKSeFFaKorygowanej></DaneFaKorygowanej><FaWiersz>`,
      ),
      lineItems: [],
    })
    const unnamed = STATEMENT.replace(/~20.*~32Beta/, '~20zakupy~32Zupelnie Inny')

    expect(await refusal([costInvoice()])).toMatch(/already in the file .*x1\.pli/)
    expect(await refusal(withPayment(account(OWN_ACCOUNT)))).toMatch(/gives 2 accounts/)
    expect(await refusal(withPayment(factor))).toMatch(/factor/)
    expect(await refusal([costInvoice(), correction])).toMatch(/corrected by KOR\/1/)
    expect(await refusal([costInvoice()], unnamed)).toMatch(/same amount on 2027-01-10/)
    const elsewhere = STATEMENT.replace(OWN_ACCOUNT, ACCOUNT)
      .replace('D123,00', 'D1,00')
      .replace('877,00', '999,00')
    expect(await refusal([costInvoice()], elsewhere)).toMatch(/No imported statement belongs/)
    expect(await refusal([costInvoice()], undefined, 'sh')).toMatch(/\.pli or \.txt/)
  })

  it('does not prepare a second payment for a paid invoice', async () => {
    const { call } = await connect([costInvoice()])
    const path = join(dir, 'january.sta')
    writeFileSync(path, STATEMENT)
    await call('sync-invoices', { dateFrom: '2027-01-01', dateTo: '2027-01-31' })
    await call('import-bank', { filePaths: [path] })
    const result = await call('prepare-payments', {
      ksefReferences: [KSEF_NUMBER],
      fromAccount: OWN_ACCOUNT,
      senderName: 'Alfa',
      date: '2027-01-20',
      filePath: join(dir, 'again.pli'),
    })
    expect(result.text).toMatch(/already paid by transaction/)
  })

  it('only asks for approval: the call itself sends nothing', async () => {
    const { call, gate } = await connect([], true)
    gate.owner.setPin('482913')
    const path = join(dir, 'invoice.xml')
    writeFileSync(path, faXml())
    const { data } = await call('send-invoice', { filePath: path })
    expect(data).toMatchObject({ status: 'waiting' })
    expect(data.approvalUrl).toContain(`/a/${data.approvalId}`)
    expect((await call('send-status', { approvalId: data.approvalId })).data.status).toBe('waiting')
  })
})
