import { describe, expect, it } from 'vitest'
import { extractFirstNIP, extractNIPs } from '../../bank/nip-extractor.js'
import { FOX, OAK } from './support.js'

describe('extractNIPs', () => {
  it('reads labelled, coded, hyphenated and bare numbers', () => {
    expect(extractNIPs(`/VAT/230,00/IDC/${OAK}/INV/1`)).toEqual([OAK])
    expect(extractNIPs('NIP: 700-000-00-15')).toEqual([OAK])
    expect(extractNIPs(`FIRMANIP${OAK}`)).toEqual([OAK])
    expect(extractNIPs(`${OAK} oraz NIP PL${FOX}`)).toEqual([FOX, OAK])
  })

  it('rejects a wrong checksum and parts of longer numbers', () => {
    expect(extractNIPs('NIP 7000000016, tel 7000000016')).toEqual([])
    expect(extractNIPs(`1${OAK} ${OAK}2`)).toEqual([])
    expect(extractFirstNIP('brak')).toBeUndefined()
  })
})
