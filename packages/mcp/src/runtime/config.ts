import { readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, join, resolve } from 'node:path'
import { KsefnikError, isValidNIP } from '@ksefnik/shared'
import type { KsefnikConfig } from '@ksefnik/shared'
import type { KsefCertificateCredentials } from '@ksefnik/core'

export type Environment = Record<string, string | undefined>

export type Credentials =
  | { token: string; certificate?: undefined }
  | { certificate: KsefCertificateCredentials; token?: undefined }

export interface ApprovalConfig {
  /** Port on 127.0.0.1; 0 = any free one. */
  port: number
  /** Address of an https proxy in front of the page, for deciding on a phone. */
  publicUrl?: string
  /** ntfy-compatible topic that receives a notice without invoice data. */
  notifyUrl?: string
}

export interface RuntimeConfig {
  nip: string
  environment: KsefnikConfig['environment']
  /** Absent only in simulator mode. */
  credentials?: Credentials
  simulator: boolean
  /** SQLite file; data lives in memory when absent. */
  databasePath?: string
  /** Directories the tools may read from and write to. */
  allowedDirs: string[]
  /** Private state: PIN hash, STOP switch, audit log. */
  home: string
  /** Files that tools must not touch even inside the allowed directories. */
  privatePaths: string[]
  /** Sending invoices is off unless this is set. */
  approval?: ApprovalConfig
}

function invalid(message: string): KsefnikError {
  return new KsefnikError('CONFIG', message)
}

/** Every setting is read as `KSEF_*` first, then as `KSEFNIK_*`. */
function reader(env: Environment): (name: string) => string | undefined {
  return (name) => (env[`KSEF_${name}`] || env[`KSEFNIK_${name}`])?.trim() || undefined
}

/** Reads a secret from a file that nobody but its owner can read. */
export function readSecretFile(path: string): string {
  const stat = statSync(path, { throwIfNoEntry: false })
  if (!stat?.isFile()) throw invalid(`Secret file not found: ${path}`)
  if (process.platform !== 'win32' && (stat.mode & 0o077) !== 0) {
    throw invalid(`Secret file ${path} is readable by other users. Run: chmod 600 "${path}"`)
  }
  const secret = readFileSync(path, 'utf8').trim()
  if (!secret) throw invalid(`Secret file is empty: ${path}`)
  return secret
}

function readCredentials(get: (name: string) => string | undefined): Credentials | undefined {
  const tokenFile = get('TOKEN_FILE')
  const token = tokenFile ? readSecretFile(tokenFile) : get('TOKEN')
  const certFile = get('CERT_FILE')
  const keyFile = get('CERT_KEY_FILE')
  if (token && (certFile || keyFile)) {
    throw invalid('Set either a KSeF token or a KSeF certificate, not both')
  }
  if (token) return { token }
  if (!certFile && !keyFile) return undefined
  if (!certFile || !keyFile) {
    throw invalid('A certificate login needs both KSEF_CERT_FILE and KSEF_CERT_KEY_FILE')
  }
  const passwordFile = get('CERT_KEY_PASSWORD_FILE')
  return {
    certificate: {
      certificatePem: readFileSync(certFile, 'utf8'),
      privateKeyPem: readSecretFile(keyFile),
      passphrase: passwordFile ? readSecretFile(passwordFile) : undefined,
    },
  }
}

function readApproval(env: Environment): ApprovalConfig | undefined {
  const mode = env['KSEFNIK_SEND']?.trim() || 'off'
  if (mode === 'off') return undefined
  if (mode !== 'approve') {
    throw invalid(`KSEFNIK_SEND must be "off" or "approve", got: ${mode}`)
  }
  const port = Number(env['KSEFNIK_APPROVAL_PORT'] || 0)
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw invalid('KSEFNIK_APPROVAL_PORT must be a port number')
  }
  const urls = { publicUrl: env['KSEFNIK_APPROVAL_URL'], notifyUrl: env['KSEFNIK_NOTIFY_URL'] }
  for (const [name, value] of Object.entries(urls)) {
    if (!value) continue
    const url = URL.canParse(value) ? new URL(value) : undefined
    const local = url?.hostname === 'localhost' || url?.hostname === '127.0.0.1'
    if (!url || (url.protocol !== 'https:' && !(url.protocol === 'http:' && local))) {
      throw invalid(`${name} must be an https address`)
    }
  }
  if (urls.publicUrl && new URL(urls.publicUrl).pathname !== '/') {
    throw invalid('KSEFNIK_APPROVAL_URL must not contain a path')
  }
  return {
    port,
    publicUrl: urls.publicUrl?.replace(/\/+$/, '') || undefined,
    notifyUrl: urls.notifyUrl || undefined,
  }
}

export function readRuntimeConfig(env: Environment): RuntimeConfig {
  const get = reader(env)
  const simulator = env['KSEF_SIMULATOR'] === '1' || env['KSEFNIK_SIMULATOR'] === '1'
  const nip = get('NIP')
  if (!nip) throw invalid('Set KSEF_NIP to the NIP of the company')
  if (!isValidNIP(nip)) throw invalid('KSEF_NIP is not a valid NIP')

  const environment = get('ENV') ?? 'test'
  if (environment !== 'production' && environment !== 'demo' && environment !== 'test') {
    throw invalid(`KSEF_ENV must be production, demo or test, got: ${environment}`)
  }

  const credentials = simulator ? undefined : readCredentials(get)
  if (!simulator && !credentials) {
    throw invalid(
      'No KSeF credentials. Set KSEF_TOKEN_FILE (or KSEF_TOKEN), or KSEF_CERT_FILE with ' +
        'KSEF_CERT_KEY_FILE. To try without KSeF set KSEF_SIMULATOR=1.',
    )
  }

  const databasePath = env['KSEFNIK_DB']?.trim() || undefined
  const home = resolve(env['KSEFNIK_HOME']?.trim() || join(homedir(), '.ksefnik'))
  const secretFiles = ['TOKEN_FILE', 'CERT_FILE', 'CERT_KEY_FILE', 'CERT_KEY_PASSWORD_FILE'].map(
    get,
  )

  return {
    nip,
    environment,
    credentials,
    simulator,
    databasePath,
    allowedDirs: (env['KSEFNIK_DIRS'] ?? '')
      .split(delimiter)
      .filter((dir) => dir.trim() !== '')
      .map((dir) => resolve(dir)),
    home,
    privatePaths: [home, databasePath, ...secretFiles].filter((path) => path !== undefined),
    approval: readApproval(env),
  }
}
