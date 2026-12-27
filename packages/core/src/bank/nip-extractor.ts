import { isValidNIP } from '@ksefnik/shared'

// `NIP: 521-345-67-84`, `NIP PL5213456784`, `/NIP/5213456784/`
const PREFIXED = /NIP[\s:./]*(?:PL)?[\s:]*(\d(?:[\s-]?\d){9})(?!\d)/gi
const TAX_ID_FIELD = /\/IDC\/\s*(?:PL)?(\d(?:\s?\d){9})(?!\d)/gi
const BARE = /(?<!\d)([1-9]\d{9})(?!\d)/g

function collect(text: string, pattern: RegExp, found: Set<string>): void {
  for (const match of text.matchAll(pattern)) {
    const nip = match[1]!.replace(/\D/g, '')
    if (isValidNIP(nip)) found.add(nip)
  }
}

/** NIPs the text itself labels as such, checksum verified. */
export function extractLabelledNIPs(text: string): string[] {
  const found = new Set<string>()
  collect(text, PREFIXED, found)
  return [...found]
}

/**
 * All NIPs in the text, labelled ones first. Every 11th random 10-digit number
 * passes the checksum, so an unlabelled hit is a hint, not proof.
 */
export function extractNIPs(text: string): string[] {
  const found = new Set<string>()
  collect(text, TAX_ID_FIELD, found)
  collect(text, PREFIXED, found)
  collect(text, BARE, found)
  return [...found]
}

export function extractFirstNIP(text: string): string | undefined {
  return extractNIPs(text)[0]
}
