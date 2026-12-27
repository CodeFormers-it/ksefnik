import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createProgram } from '../main.js'

const STATEMENT = `:20:X
:25:PL27114020040000300201355387
:28C:1/1
:60F:C270101PLN1000,00
:61:2701100110D123,00NTRFNONREF//B1
:86:020~00Przelew~20Hosting~32Beta
:62F:C270131PLN877,00
-
`

let dir: string
let output: string

async function run(...args: string[]): Promise<string> {
  output = ''
  await createProgram()
    .exitOverride()
    .parseAsync(['node', 'ksefnik', ...args])
  return output
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ksefnik-cli-'))
  vi.stubEnv('KSEF_NIP', '5213456784')
  vi.stubEnv('KSEF_TOKEN', '')
  vi.stubEnv('KSEFNIK_HOME', join(dir, 'home'))
  vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
    output += String(chunk)
    return true
  })
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  rmSync(dir, { recursive: true })
})

describe('ksefnik command line', () => {
  it('reports the version of the package', async () => {
    const manifest = JSON.parse(
      readFileSync(join(import.meta.dirname, '../../package.json'), 'utf8'),
    ) as { version: string }
    expect(createProgram().version()).toBe(manifest.version)
  })

  it('reads a statement without any KSeF settings', async () => {
    vi.stubEnv('KSEF_NIP', '')
    const path = join(dir, 'a.sta')
    writeFileSync(path, STATEMENT)
    expect(await run('bank', path)).toContain('1 000,00 -> 877,00 PLN')
  })

  it('reconciles fetched invoices with statements', async () => {
    const path = join(dir, 'a.sta')
    writeFileSync(path, STATEMENT)
    const text = await run(
      '--simulator',
      'reconcile',
      '--from',
      '2027-01-01',
      '--to',
      '2027-01-31',
      '--bank',
      path,
    )
    expect(text).toContain('Transactions without an invoice: 1')
  })

  it('fails without credentials instead of using invented data', async () => {
    await expect(run('fetch', '--from', '2027-01-01', '--to', '2027-01-31')).rejects.toThrow(
      /credentials/,
    )
  })

  it('reports from stored data without credentials', async () => {
    const path = join(dir, 'a.sta')
    writeFileSync(path, STATEMENT)
    const text = await run('month', '2027-01', '--offline', '--bank', path)
    expect(text).toContain('Payments without an invoice: 1')
  })

  it('does not send without a terminal or --yes, nor while stopped', async () => {
    const path = join(dir, 'invoice.xml')
    writeFileSync(path, INVOICE)
    await expect(run('--simulator', 'send', path)).rejects.toThrow(/Not sent/)
    await run('stop')
    await expect(run('--simulator', 'send', path, '--yes')).rejects.toThrow(/stopped/)
    await run('resume')
    expect(await run('--simulator', 'send', path, '--yes')).toContain('ksefReference')
  })
})

const INVOICE = `<Faktura><Naglowek><KodFormularza kodSystemowy="FA (3)" wersjaSchemy="1-0E">FA</KodFormularza></Naglowek>
<Podmiot1><DaneIdentyfikacyjne><NIP>5213456784</NIP><Nazwa>Alfa</Nazwa></DaneIdentyfikacyjne></Podmiot1>
<Podmiot2><DaneIdentyfikacyjne><NIP>1234563218</NIP><Nazwa>Beta</Nazwa></DaneIdentyfikacyjne></Podmiot2>
<Fa><KodWaluty>PLN</KodWaluty><P_1>2027-01-05</P_1><P_2>1/01/2027</P_2><P_13_1>100</P_13_1><P_14_1>23</P_14_1><P_15>123</P_15></Fa></Faktura>`
