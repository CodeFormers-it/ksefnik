import { join } from 'node:path'

export const fixturesDir = join(import.meta.dirname, '../../../../../tests/fixtures')

function crc8(text: string): string {
  let crc = 0
  for (const char of text) {
    crc ^= char.charCodeAt(0)
    for (let bit = 0; bit < 8; bit++)
      crc = crc & 0x80 ? ((crc << 1) ^ 0x07) & 0xff : (crc << 1) & 0xff
  }
  return crc.toString(16).toUpperCase().padStart(2, '0')
}

/** Invented KSeF number (`20270105`) or collective identifier (`IZ202701`) with a valid checksum. */
export function identifier(nip: string, middle: string, technical: string): string {
  const body = `${nip}-${middle}-${technical}`
  return `${body}-${crc8(body)}`
}

/** Invented account number with valid check digits. */
export function nrb(bank: string, account: string): string {
  const body = bank + account.padStart(16, '0')
  return `${String(98n - (BigInt(`${body}252100`) % 97n)).padStart(2, '0')}${body}`
}

/** Invented companies; the tax numbers have valid checksums. */
export const OWN = '5213456784'
export const OAK = '7000000015'
export const FOX = '7000000127'
export const LAKE = '7000000239'
export const MILL = '7000000340'
