import { createHash } from 'node:crypto'

/** 35-character KSeF 2.0 number: `{seller NIP}-{YYYYMMDD}-{12 hex}-{CRC-8}`. */
const KSEF_NUMBER = /^[1-9]\d{9}-20\d{6}-[0-9A-F]{12}-[0-9A-F]{2}$/

/** 35-character collective identifier: `{seller NIP}-IZ{YYYYMM}-{12 hex}-{CRC-8}`. */
const COLLECTIVE_IDENTIFIER = /^[1-9]\d{9}-IZ20\d{4}-[0-9A-F]{12}-[0-9A-F]{2}$/

/** CRC-8 (polynomial 0x07, initial value 0x00) used by the KSeF number checksum. */
function crc8(text: string): number {
  let crc = 0
  for (let i = 0; i < text.length; i++) {
    crc ^= text.charCodeAt(i)
    for (let bit = 0; bit < 8; bit++) {
      crc = crc & 0x80 ? ((crc << 1) ^ 0x07) & 0xff : (crc << 1) & 0xff
    }
  }
  return crc
}

function hasValidChecksum(value: string): boolean {
  return crc8(value.slice(0, 32)) === parseInt(value.slice(33), 16)
}

export function isValidKsefNumber(value: string): boolean {
  return KSEF_NUMBER.test(value) && hasValidChecksum(value)
}

export function isValidCollectiveIdentifier(value: string): boolean {
  return COLLECTIVE_IDENTIFIER.test(value) && hasValidChecksum(value)
}

/**
 * Stable invoice id derived from the KSeF number, so fetching the same invoice
 * twice updates one record instead of creating a second one.
 */
export function invoiceIdFromKsefNumber(ksefNumber: string): string {
  return stableUuid(`ksef:${ksefNumber}`)
}

/** Deterministic RFC 9562 version 8 UUID of the given key. */
export function stableUuid(key: string): string {
  const hash = createHash('sha256').update(key).digest()
  hash[6] = (hash[6]! & 0x0f) | 0x80
  hash[8] = (hash[8]! & 0x3f) | 0x80
  const hex = hash.toString('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`
}

/** Strips spaces and the `PL` prefix. Returns the 26-digit NRB or `undefined`. */
export function normalizeNrb(value: string): string | undefined {
  const digits = value.replace(/[\s-]/g, '').replace(/^PL/i, '')
  return /^\d{26}$/.test(digits) ? digits : undefined
}

/** Checks the ISO 13616 mod-97 checksum of a Polish account number (NRB). */
export function isValidNrb(value: string): boolean {
  const nrb = normalizeNrb(value)
  if (!nrb) return false
  // PL = 2521; check digits move to the end.
  return BigInt(`${nrb.slice(2)}2521${nrb.slice(0, 2)}`) % 97n === 1n
}
