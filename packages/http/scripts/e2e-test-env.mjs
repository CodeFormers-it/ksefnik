/**
 * End-to-end run of the built package against the KSeF TEST environment.
 *
 *   pnpm --filter @ksefnik/http build && node packages/http/scripts/e2e-test-env.mjs
 *
 * It needs no credentials: the test environment accepts self-signed certificates,
 * so the script invents a company, logs in as it and works on its own data. The
 * environment is fixed on purpose. Do not point this at demo or production.
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomBytes, randomInt } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  ENDPOINTS,
  KsefAuthError,
  KsefHttpClient,
  KsefInvoiceRejectedError,
} from '../dist/index.js'

const ENVIRONMENT = 'test'
const API = 'https://api-test.ksef.mf.gov.pl/v2'
assert.equal(ENDPOINTS[ENVIRONMENT], API)
if (process.argv.length > 2) {
  console.error('This script takes no arguments and runs only against the KSeF test environment.')
  process.exit(2)
}

function randomNip() {
  for (;;) {
    const digits = Array.from({ length: 9 }, () => randomInt(1, 10))
    const weights = [6, 5, 7, 2, 3, 4, 5, 6, 7]
    const check = digits.reduce((sum, digit, i) => sum + digit * weights[i], 0) % 11
    if (check < 10) return [...digits, check].join('')
  }
}

/** Self-signed certificate with an encrypted key, like the ones KSeF issues. */
function createCertificate(keyArgs, subject) {
  const dir = mkdtempSync(join(tmpdir(), 'ksefnik-e2e-'))
  const passphrase = randomBytes(16).toString('hex')
  try {
    execFileSync(
      'openssl',
      ['req', '-x509', '-utf8', '-days', '2', '-newkey', ...keyArgs, '-subj', subject]
        .concat(['-keyout', join(dir, 'key.pem'), '-out', join(dir, 'cert.pem')])
        .concat(['-passout', 'env:E2E_PASSPHRASE']),
      { env: { ...process.env, E2E_PASSPHRASE: passphrase }, stdio: ['ignore', 'ignore', 'pipe'] },
    )
    return {
      certificatePem: readFileSync(join(dir, 'cert.pem'), 'utf8'),
      privateKeyPem: readFileSync(join(dir, 'key.pem'), 'utf8'),
      passphrase,
    }
  } finally {
    rmSync(dir, { recursive: true })
  }
}

function invoiceXml({ seller, buyer, number, issueDate }) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<Faktura xmlns="http://crd.gov.pl/wzor/2025/06/25/13775/">
  <Naglowek>
    <KodFormularza kodSystemowy="FA (3)" wersjaSchemy="1-0E">FA</KodFormularza>
    <WariantFormularza>3</WariantFormularza>
    <DataWytworzeniaFa>${new Date().toISOString()}</DataWytworzeniaFa>
    <SystemInfo>ksefnik e2e</SystemInfo>
  </Naglowek>
  <Podmiot1>
    <DaneIdentyfikacyjne><NIP>${seller}</NIP><Nazwa>Zmyślona Żółć Testowa sp. z o.o.</Nazwa></DaneIdentyfikacyjne>
    <Adres><KodKraju>PL</KodKraju><AdresL1>ul. Przykładowa 1, 00-001 Warszawa</AdresL1></Adres>
  </Podmiot1>
  <Podmiot2>
    <DaneIdentyfikacyjne><NIP>${buyer}</NIP><Nazwa>Fikcyjny Nabywca S.A.</Nazwa></DaneIdentyfikacyjne>
    <Adres><KodKraju>PL</KodKraju><AdresL1>ul. Nieistniejąca 2, 00-002 Warszawa</AdresL1></Adres>
    <JST>2</JST>
    <GV>2</GV>
  </Podmiot2>
  <Fa>
    <KodWaluty>PLN</KodWaluty>
    <P_1>${issueDate}</P_1>
    <P_2>${number}</P_2>
    <P_6>${issueDate}</P_6>
    <P_13_1>1003.70</P_13_1>
    <P_14_1>230.85</P_14_1>
    <P_15>1234.55</P_15>
    <Adnotacje>
      <P_16>2</P_16><P_17>2</P_17><P_18>2</P_18><P_18A>2</P_18A>
      <Zwolnienie><P_19N>1</P_19N></Zwolnienie>
      <NoweSrodkiTransportu><P_22N>1</P_22N></NoweSrodkiTransportu>
      <P_23>2</P_23>
      <PMarzy><P_PMarzyN>1</P_PMarzyN></PMarzy>
    </Adnotacje>
    <RodzajFaktury>VAT</RodzajFaktury>
    <FaWiersz>
      <NrWierszaFa>1</NrWierszaFa>
      <P_7>Usługa testowa</P_7>
      <P_8A>szt.</P_8A>
      <P_8B>1</P_8B>
      <P_9A>1003.70</P_9A>
      <P_11>1003.70</P_11>
      <P_12>23</P_12>
    </FaWiersz>
  </Fa>
</Faktura>
`
}

/** Requests made by the client. Also the source of an access token for calls it does not wrap. */
const requests = []
let accessToken
const recordingFetch = (url, init) => {
  const { host, pathname } = new URL(url)
  const authorization = init.headers['Authorization']
  requests.push({ method: init.method, host, pathname, authorized: Boolean(authorization) })
  if (/^\/v2\/(invoices|sessions)\//.test(pathname) && authorization) accessToken = authorization
  return fetch(url, init)
}

async function api(method, path, body) {
  const response = await fetch(API + path, {
    method,
    headers: { Authorization: accessToken, 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body),
  })
  const text = await response.text()
  assert.ok(response.ok, `${method} ${path}: ${response.status} ${text}`)
  return text ? JSON.parse(text) : undefined
}

async function until(check, what, timeoutMs = 120_000) {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const result = await check()
    if (result) return result
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`)
    await new Promise((resolve) => setTimeout(resolve, 5000))
  }
}

let stepNumber = 0
async function step(name, run) {
  const started = Date.now()
  const label = `${String(++stepNumber).padStart(2)}. ${name}`
  try {
    const result = await run()
    console.log(`PASS ${label} (${((Date.now() - started) / 1000).toFixed(1)} s)`)
    return result
  } catch (error) {
    console.log(`FAIL ${label}`)
    throw error
  }
}

const nip = randomNip()
const buyer = randomNip()
const issueDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Warsaw' }).format(new Date())
const client = new KsefHttpClient({ environment: ENVIRONMENT, fetchImpl: recordingFetch })
const login = (credentials) => client.initSession({ nip, environment: ENVIRONMENT, ...credentials })

console.log(`KSeF ${ENVIRONMENT} (${API}), invented company NIP ${nip}`)

const seal = await step('log in with an EC P-256 certificate', () =>
  login({
    certificate: createCertificate(
      ['ec', '-pkeyopt', 'ec_paramgen_curve:P-256'],
      `/C=PL/O=Zmyślona Żółć, Testowa sp. z o.o./organizationIdentifier=VATPL-${nip}/CN=ksefnik e2e`,
    ),
  }),
)

await step('log in with an RSA 2048 certificate', async () => {
  const session = await login({
    certificate: createCertificate(
      ['rsa:2048'],
      `/C=PL/GN=Jan/SN=Testowy/serialNumber=TINPL-${nip}/CN=Jan Testowy`,
    ),
  })
  await client.terminateSession(session.token)
})

const ksefToken = await step('generate a KSeF token', async () => {
  await client.fetchInvoices({ token: seal.token, dateFrom: issueDate, dateTo: issueDate })
  const created = await api('POST', '/tokens/rev2', {
    permissions: ['InvoiceRead', 'InvoiceWrite'],
    description: 'ksefnik e2e',
  })
  await until(async () => {
    const { status } = await api('GET', `/tokens/rev2/${created.referenceNumber}`)
    return status.code === 'Active'
  }, 'the KSeF token to become active')
  return created
})

const session = await step('log in with the KSeF token', () => login({ token: ksefToken.token }))

const xml = invoiceXml({ seller: nip, buyer, number: `E2E/${Date.now()}`, issueDate })
const sent = await step('send an FA (3) invoice and get its KSeF number', async () => {
  const result = await client.sendInvoice({ token: session.token, xml })
  assert.ok(result.ksefReferenceNumber.startsWith(`${nip}-`))
  return result
})

await step('sending it again is rejected as a duplicate of the same number', async () => {
  await assert.rejects(client.sendInvoice({ token: session.token, xml }), (error) => {
    assert.ok(error instanceof KsefInvoiceRejectedError, String(error))
    assert.equal(error.detailCode, '440')
    assert.equal(error.originalKsefNumber, sent.ksefReferenceNumber)
    return true
  })
})

await step('download the UPO', async () => {
  const upo = await until(async () => {
    const result = await client.getUpo({
      token: session.token,
      ksefReferenceNumber: sent.ksefReferenceNumber,
      sessionReference: sent.sessionReference,
    })
    return result.status === 'confirmed' && result
  }, 'the UPO')
  assert.ok(upo.xml.includes(sent.ksefReferenceNumber))
})

const query = { dateFrom: issueDate, dateTo: issueDate, subjectType: 'Subject1' }

await step('find it in the metadata', async () => {
  const invoice = await until(async () => {
    const { invoices } = await client.fetchInvoices({ token: session.token, ...query })
    return invoices.find((found) => found.ksefReferenceNumber === sent.ksefReferenceNumber)
  }, 'the invoice to be listed')
  assert.equal(invoice.issueDate, issueDate)
  assert.equal(invoice.grossAmount, 123455)
  assert.equal(invoice.netAmount, 100370)
  assert.equal(invoice.vatAmountPln, 23085)
  assert.equal(invoice.currency, 'PLN')
  assert.equal(invoice.sellerNip, nip)
  assert.equal(invoice.buyerNip, buyer)
})

await step('download its XML through an export', async () => {
  const { invoices } = await client.fetchInvoices({
    token: session.token,
    ...query,
    includeXml: true,
  })
  assert.equal(invoices.length, 1)
  assert.equal(invoices[0].ksefReferenceNumber, sent.ksefReferenceNumber)
  assert.equal(invoices[0].xml, xml)
  const download = requests.find(({ pathname }) => /\.(aes|zip)/.test(pathname))
  assert.ok(download, 'the package comes from a download URL')
  assert.equal(download.authorized, false)
})

await step('download its XML by KSeF number', async () => {
  const document = await client.fetchInvoiceXml({
    token: session.token,
    ksefNumber: sent.ksefReferenceNumber,
  })
  assert.equal(document, xml)
})

await step('refresh the access token when it expires', async () => {
  const before = accessToken
  const realNow = Date.now
  Date.now = () => realNow() + 20 * 60_000
  try {
    await client.fetchInvoiceXml({ token: session.token, ksefNumber: sent.ksefReferenceNumber })
  } finally {
    Date.now = realNow
  }
  assert.ok(requests.some(({ pathname }) => pathname === '/v2/auth/token/refresh'))
  assert.notEqual(accessToken, before)
})

await step('a revoked KSeF token gives a clear login error', async () => {
  await client.fetchInvoiceXml({ token: seal.token, ksefNumber: sent.ksefReferenceNumber })
  await api('DELETE', `/tokens/${ksefToken.referenceNumber}`)
  const error = await until(async () => {
    try {
      await client.terminateSession((await login({ token: ksefToken.token })).token)
      return undefined
    } catch (refusal) {
      return refusal
    }
  }, 'the token to be revoked')
  assert.ok(error instanceof KsefAuthError, String(error))
  assert.equal(error.detailCode, '450')
  console.log(`     ${error.message}`)
})

await step('log out', async () => {
  await client.terminateSession(session.token)
  await client.terminateSession(seal.token)
  const logouts = requests.filter(({ method }) => method === 'DELETE')
  assert.ok(logouts.length >= 3)
})

console.log('All steps passed.')
