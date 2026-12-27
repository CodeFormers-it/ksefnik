import { describe, expect, it } from 'vitest'
import {
  invoiceIdFromKsefNumber,
  isValidCollectiveIdentifier,
  isValidKsefNumber,
  isValidNrb,
  normalizeNrb,
} from '../schemas/index.js'

describe('KSeF identifiers', () => {
  it('accepts the number published in the Ministry documentation', () => {
    expect(isValidKsefNumber('5265877635-20250826-0100001AF629-AF')).toBe(true)
  })

  it('rejects a changed digit, lower case and a missing checksum', () => {
    expect(isValidKsefNumber('5265877635-20250827-0100001AF629-AF')).toBe(false)
    expect(isValidKsefNumber('5265877635-20250826-0100001af629-AF')).toBe(false)
    expect(isValidKsefNumber('5265877635-20250826-0100001AF629')).toBe(false)
  })

  it('does not take an invoice number for a collective identifier', () => {
    expect(isValidCollectiveIdentifier('1111111111-IZ202607-65ED02180000-E7')).toBe(true)
    expect(isValidCollectiveIdentifier('5265877635-20250826-0100001AF629-AF')).toBe(false)
    expect(isValidKsefNumber('1111111111-IZ202607-65ED02180000-E7')).toBe(false)
  })

  it('derives the same id for the same KSeF number', () => {
    const id = invoiceIdFromKsefNumber('5265877635-20250826-0100001AF629-AF')
    expect(id).toBe(invoiceIdFromKsefNumber('5265877635-20250826-0100001AF629-AF'))
    expect(id).not.toBe(invoiceIdFromKsefNumber('5265877635-20250826-0100001AF62A-AF'))
  })
})

describe('account numbers', () => {
  it('checks the mod-97 checksum and ignores formatting', () => {
    expect(isValidNrb('PL61 1090 1014 0000 0712 1981 2874')).toBe(true)
    expect(isValidNrb('61109010140000071219812875')).toBe(false)
    expect(normalizeNrb('PL61 1090 1014 0000 0712 1981 2874')).toBe('61109010140000071219812874')
    expect(normalizeNrb('DE89370400440532013000')).toBeUndefined()
  })
})
