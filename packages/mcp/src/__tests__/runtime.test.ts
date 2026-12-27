import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { FileAccess } from '../runtime/files.js'
import { readRuntimeConfig } from '../runtime/config.js'
import { verificationUrl } from '../runtime/pdf.js'
import { OWN_NIP } from './fixtures.js'

let dir: string
beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'ksefnik-')))
})
afterEach(() => rmSync(dir, { recursive: true }))

describe('readRuntimeConfig', () => {
  const base = { KSEF_NIP: OWN_NIP, KSEF_TOKEN: 'secret-token' }

  it('defaults to the test environment, no file access list and no sending', () => {
    const config = readRuntimeConfig(base)
    expect(config).toMatchObject({ environment: 'test', simulator: false, allowedDirs: [] })
    expect(config.approval).toBeUndefined()
  })

  it('accepts KSEFNIK_* names', () => {
    const config = readRuntimeConfig({
      KSEFNIK_NIP: OWN_NIP,
      KSEFNIK_TOKEN: 't',
      KSEFNIK_ENV: 'demo',
    })
    expect(config).toMatchObject({ environment: 'demo', credentials: { token: 't' } })
  })

  it('never falls back to invented data when credentials are missing', () => {
    expect(() => readRuntimeConfig({ KSEF_NIP: OWN_NIP, KSEF_ENV: 'production' })).toThrow(
      /credentials/,
    )
    expect(readRuntimeConfig({ KSEF_NIP: OWN_NIP, KSEF_SIMULATOR: '1' }).simulator).toBe(true)
  })

  it('refuses a wrong NIP, environment or send mode', () => {
    expect(() => readRuntimeConfig({ ...base, KSEF_NIP: '1234567890' })).toThrow(/NIP/)
    expect(() => readRuntimeConfig({ ...base, KSEF_ENV: 'prod' })).toThrow(/KSEF_ENV/)
    expect(() => readRuntimeConfig({ ...base, KSEFNIK_SEND: 'yes' })).toThrow(/KSEFNIK_SEND/)
    expect(() =>
      readRuntimeConfig({
        ...base,
        KSEFNIK_SEND: 'approve',
        KSEFNIK_NOTIFY_URL: 'http://ntfy.sh/x',
      }),
    ).toThrow(/https/)
  })

  it.skipIf(process.platform === 'win32')('refuses a token file that others can read', () => {
    const path = join(dir, 'token')
    writeFileSync(path, 'from-file\n', { mode: 0o600 })
    const env = { KSEF_NIP: OWN_NIP, KSEF_TOKEN_FILE: path }
    expect(readRuntimeConfig(env).credentials).toEqual({ token: 'from-file' })
    chmodSync(path, 0o644)
    expect(() => readRuntimeConfig(env)).toThrow(/chmod 600/)
  })

  it('splits KSEFNIK_DIRS', () => {
    const config = readRuntimeConfig({ ...base, KSEFNIK_DIRS: ['/a', '/b'].join(delimiter) })
    expect(config.allowedDirs).toHaveLength(2)
  })
})

describe('FileAccess', () => {
  it('writes only inside the allowed directory', () => {
    mkdirSync(join(dir, 'in'))
    const files = new FileAccess([join(dir, 'in')])
    expect(files.writeNew(join(dir, 'in/2027/a.xml'), 'a')).toBe(true)
    expect(readFileSync(join(dir, 'in/2027/a.xml'), 'utf8')).toBe('a')
    expect(() => files.writeNew(join(dir, 'in/../out.xml'), 'a')).toThrow(/outside/)
    expect(() => files.writeNew(join(dir, 'in-other/a.xml'), 'a')).toThrow(/outside/)
    expect(() => files.read('/etc/hosts')).toThrow(/outside/)
  })

  it('follows links before deciding, in both directions', () => {
    mkdirSync(join(dir, 'in'))
    mkdirSync(join(dir, 'drive'))
    writeFileSync(join(dir, 'drive/secret'), 's')
    symlinkSync(join(dir, 'drive'), join(dir, 'in/link'))
    expect(() => new FileAccess([join(dir, 'in')]).read(join(dir, 'in/link/secret'))).toThrow(
      /outside/,
    )
    const viaLink = new FileAccess([join(dir, 'in/link')])
    expect(Buffer.from(viaLink.read(join(dir, 'in/link/secret'))).toString()).toBe('s')
  })

  it('never replaces a file with different content', () => {
    const files = new FileAccess([dir])
    files.writeNew(join(dir, 'a'), 'one')
    expect(files.writeNew(join(dir, 'a'), 'one')).toBe(false)
    expect(() => files.writeNew(join(dir, 'a'), 'two')).toThrow(/not overwritten/)
    expect(readFileSync(join(dir, 'a'), 'utf8')).toBe('one')
  })

  it('keeps hidden and private files closed inside an allowed directory', () => {
    writeFileSync(join(dir, 'books.sqlite'), 'x')
    mkdirSync(join(dir, '.secrets'))
    writeFileSync(join(dir, '.secrets/token'), 'x')
    const files = new FileAccess([dir], [join(dir, 'books.sqlite'), join(dir, 'state')])
    expect(() => files.read(join(dir, '.secrets/token'))).toThrow(/private/)
    expect(() => files.writeNew(join(dir, '.zshenv'), 'x')).toThrow(/private/)
    expect(() => files.read(join(dir, 'books.sqlite'))).toThrow(/private/)
    expect(() => files.writeNew(join(dir, 'state/STOP'), 'x')).toThrow(/private/)
  })

  it('does not open the whole disk when a client starts the server in / or at home', () => {
    expect(() => new FileAccess([], [], homedir()).exists(join(homedir(), 'x'))).toThrow(
      /KSEFNIK_DIRS/,
    )
    expect(() => new FileAccess([], [], '/').read(join(dir, 'x'))).toThrow(/KSEFNIK_DIRS/)
  })
})

describe('verificationUrl', () => {
  it('uses the seller NIP, the day-first date and the base64url hash of the XML', () => {
    expect(
      verificationUrl({ sellerNIP: OWN_NIP, issueDate: '2027-01-05' }, 'abc', 'production'),
    ).toBe(
      `https://qr.ksef.mf.gov.pl/invoice/${OWN_NIP}/05-01-2027/ungWv48Bz-pBQUDeXa4iI7ADYaOWF3qctBD_YfIAFa0`,
    )
  })
})
