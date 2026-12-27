import { describe, expect, it } from 'vitest'
import { decodeBankFile, encodeSingleByte } from '../../bank/encoding.js'
import type { SingleByteEncoding } from '../../bank/encoding.js'

const LOWER = 'Zażółć gęślą jaźń, łódź i źdźbło'
const UPPER = 'ŻÓŁTY ŁABĘDŹ, ĆMA I ŚWIĄTYNIA ŃŹ'

describe('decodeBankFile', () => {
  it('maps the Polish letters of CP852 to the documented bytes', () => {
    // Order of the IBM 852 code page chart.
    const bytes = encodeSingleByte('ąćęłńóśźżĄĆĘŁŃÓŚŹŻ', 'cp852')
    expect(Buffer.from(bytes).toString('hex')).toBe('a586a988e4a298abbea48fa89de3e0978dbd')
  })

  for (const encoding of ['cp852', 'windows-1250', 'iso-8859-2'] as SingleByteEncoding[]) {
    it(`recognises ${encoding}`, () => {
      for (const text of [LOWER, UPPER, `${LOWER}\n${UPPER}`]) {
        expect(decodeBankFile(encodeSingleByte(text, encoding))).toBe(text)
      }
    })
  }

  it('prefers valid UTF-8 and drops byte order marks', () => {
    expect(decodeBankFile(new TextEncoder().encode(LOWER))).toBe(LOWER)
    expect(decodeBankFile(new TextEncoder().encode(`\ufeff${LOWER}`))).toBe(LOWER)
    const utf16 = Buffer.from(`\ufeff${LOWER}`, 'utf16le')
    expect(decodeBankFile(utf16)).toBe(LOWER)
  })

  it('refuses to encode a character missing from the code page', () => {
    expect(() => encodeSingleByte('€', 'cp852')).toThrow(RangeError)
  })
})
