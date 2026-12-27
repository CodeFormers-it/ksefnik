import { generateKeyPairSync, sign, type KeyObject } from 'node:crypto'

/** Just enough DER to issue self-signed certificates without keeping keys in the repo. */
function der(tag: number, ...parts: Uint8Array[]): Buffer {
  const content = Buffer.concat(parts)
  const size = content.length
  const length = size < 128 ? [size] : size < 256 ? [0x81, size] : [0x82, size >> 8, size & 0xff]
  return Buffer.concat([Buffer.from([tag, ...length]), content])
}

const sequence = (...parts: Uint8Array[]): Buffer => der(0x30, ...parts)

function oid(value: string): Buffer {
  const [first = 0, second = 0, ...rest] = value.split('.').map(Number)
  const bytes = [first * 40 + second]
  for (const part of rest) {
    const digits = [part & 0x7f]
    for (let left = part >> 7; left > 0; left >>= 7) digits.unshift((left & 0x7f) | 0x80)
    bytes.push(...digits)
  }
  return der(0x06, Buffer.from(bytes))
}

function name(attributes: Array<[string, string]>): Buffer {
  return sequence(
    ...attributes.map(([type, value]) =>
      der(0x31, sequence(oid(type), der(0x0c, Buffer.from(value, 'utf8')))),
    ),
  )
}

function utcTime(date: Date): Buffer {
  const digits = date.toISOString().replace(/\D/g, '').slice(2, 14)
  return der(0x17, Buffer.from(`${digits}Z`))
}

export interface TestCertificate {
  certificatePem: string
  der: Buffer
  privateKey: KeyObject
  publicKey: KeyObject
}

export interface CertificateOptions {
  key?: 'ec' | 'rsa' | 'rsa-1024' | 'ec-p384'
  /** OID and value pairs, starting from the root of the name. */
  subject?: Array<[string, string]>
}

function generateKeys(type: CertificateOptions['key']) {
  if (type === 'rsa') return generateKeyPairSync('rsa', { modulusLength: 2048 })
  if (type === 'rsa-1024') return generateKeyPairSync('rsa', { modulusLength: 1024 })
  return generateKeyPairSync('ec', { namedCurve: type === 'ec-p384' ? 'P-384' : 'P-256' })
}

export function createCertificate(options: CertificateOptions = {}): TestCertificate {
  const { publicKey, privateKey } = generateKeys(options.key)
  const algorithm = options.key?.startsWith('rsa')
    ? sequence(oid('1.2.840.113549.1.1.11'), der(0x05))
    : sequence(oid('1.2.840.10045.4.3.2'))
  const subject = name(options.subject ?? [['2.5.4.3', 'Test']])
  const body = sequence(
    der(0xa0, der(0x02, Buffer.from([2]))),
    der(0x02, Buffer.from('0123456789abcdef', 'hex')),
    algorithm,
    subject,
    sequence(utcTime(new Date('2026-01-01')), utcTime(new Date('2046-01-01'))),
    subject,
    publicKey.export({ type: 'spki', format: 'der' }),
  )
  const signature = sign('sha256', body, privateKey)
  const certificate = sequence(body, algorithm, der(0x03, Buffer.from([0]), signature))
  const lines = certificate
    .toString('base64')
    .match(/.{1,64}/g)!
    .join('\n')
  return {
    certificatePem: `-----BEGIN CERTIFICATE-----\n${lines}\n-----END CERTIFICATE-----\n`,
    der: certificate,
    privateKey,
    publicKey,
  }
}
