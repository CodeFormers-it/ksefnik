export type SingleByteEncoding = 'cp852' | 'windows-1250' | 'iso-8859-2'

/** Characters 0x80-0xFF of code page 852, which TextDecoder does not support. */
const CP852_HIGH =
  '\u00c7\u00fc\u00e9\u00e2\u00e4\u016f\u0107\u00e7\u0142\u00eb\u0150\u0151\u00ee\u0179\u00c4\u0106' +
  '\u00c9\u0139\u013a\u00f4\u00f6\u013d\u013e\u015a\u015b\u00d6\u00dc\u0164\u0165\u0141\u00d7\u010d' +
  '\u00e1\u00ed\u00f3\u00fa\u0104\u0105\u017d\u017e\u0118\u0119\u00ac\u017a\u010c\u015f\u00ab\u00bb' +
  '\u2591\u2592\u2593\u2502\u2524\u00c1\u00c2\u011a\u015e\u2563\u2551\u2557\u255d\u017b\u017c\u2510' +
  '\u2514\u2534\u252c\u251c\u2500\u253c\u0102\u0103\u255a\u2554\u2569\u2566\u2560\u2550\u256c\u00a4' +
  '\u0111\u0110\u010e\u00cb\u010f\u0147\u00cd\u00ce\u011b\u2518\u250c\u2588\u2584\u0162\u016e\u2580' +
  '\u00d3\u00df\u00d4\u0143\u0144\u0148\u0160\u0161\u0154\u00da\u0155\u0170\u00fd\u00dd\u0163\u00b4' +
  '\u00ad\u02dd\u02db\u02c7\u02d8\u00a7\u00f7\u00b8\u00b0\u00a8\u02d9\u0171\u0158\u0159\u25a0\u00a0'

const POLISH = new Set('ąćęłńóśźżĄĆĘŁŃÓŚŹŻ')

const highTables = new Map<SingleByteEncoding, string>([['cp852', CP852_HIGH]])

function highTable(encoding: SingleByteEncoding): string {
  let table = highTables.get(encoding)
  if (table === undefined) {
    const bytes = Uint8Array.from({ length: 128 }, (_, i) => i + 128)
    table = new TextDecoder(encoding).decode(bytes)
    highTables.set(encoding, table)
  }
  return table
}

function decodeSingleByte(bytes: Uint8Array, encoding: SingleByteEncoding): string {
  const table = highTable(encoding)
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    .toString('latin1')
    .replace(/[\x80-\xff]/g, (char) => table[char.charCodeAt(0) - 0x80]!)
}

function isUpper(char: string): boolean {
  return char !== char.toLowerCase()
}

function isLetter(char: string): boolean {
  return char.toLowerCase() !== char.toUpperCase()
}

/**
 * How much the text decoded this way looks Polish. The same byte is `ą` in one
 * code page and `Ą` in another, so letter case of the neighbours breaks ties.
 */
function polishScore(bytes: Uint8Array, encoding: SingleByteEncoding): number {
  const table = highTable(encoding)
  const at = (i: number): string => {
    const byte = bytes[i]
    if (byte === undefined) return ' '
    return byte < 0x80 ? String.fromCharCode(byte) : table[byte - 0x80]!
  }
  let score = 0
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i]! < 0x80) continue
    const char = at(i)
    if (!POLISH.has(char)) {
      score -= isLetter(char) ? 1 : 2
      continue
    }
    score += 1
    const previous = at(i - 1)
    const next = at(i + 1)
    if (isLetter(next) && isUpper(next) !== isUpper(char)) score -= isUpper(char) ? 0.1 : 0.5
    if (isLetter(previous) && isUpper(char) && !isUpper(previous)) score -= 0.5
  }
  return score
}

/**
 * Decodes a bank file of unknown encoding: byte order mark, then strict UTF-8,
 * then the Polish single-byte code page that yields the most Polish letters.
 */
export function decodeBankFile(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes)
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes)
  try {
    // Removes the UTF-8 byte order mark as well.
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    // Not UTF-8: every byte sequence is valid in the code pages below.
  }
  let best: SingleByteEncoding = 'cp852'
  let bestScore = -Infinity
  for (const encoding of ['cp852', 'windows-1250', 'iso-8859-2'] as const) {
    const score = polishScore(bytes, encoding)
    if (score > bestScore) {
      best = encoding
      bestScore = score
    }
  }
  return decodeSingleByte(bytes, best)
}

/** Encodes text to a single-byte code page. Throws on a character it does not contain. */
export function encodeSingleByte(text: string, encoding: SingleByteEncoding): Uint8Array {
  const table = highTable(encoding)
  const bytes = new Uint8Array(text.length)
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code < 0x80) {
      bytes[i] = code
      continue
    }
    const index = table.indexOf(text[i]!)
    if (index < 0) throw new RangeError(`Character "${text[i]}" does not exist in ${encoding}`)
    bytes[i] = index + 0x80
  }
  return bytes
}
