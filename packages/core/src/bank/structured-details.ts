import { normalizeNrb } from '@ksefnik/shared'
import { normalizeAccount } from './transaction.js'

/** Contents of an MT940 `:86:` field, also found in some CAMT files. */
export interface EntryDetails {
  title: string
  party?: string
  counterpartyAccount?: string
}

export type Subfields = Map<string, string>

const SUBFIELD_START = /^(?:\d{3})?([~>?<^|])(?=\d\d)/
const SUBFIELD_TAGS = new Set(
  '00 10 20 21 22 23 24 25 26 27 28 29 30 31 32 33 34 38 60 61 62 63'.split(' '),
)
const TITLE_TAGS = ['20', '21', '22', '23', '24', '25']
const TITLE_CONTINUATION_TAGS = ['26', '27', '28']

/** Width of one line of a transfer title in the Elixir format. */
const TRANSFER_LINE = 35
/** Width of a title or name subfield at ING. */
export const NARROW_SUBFIELD = 27

export function isStructured(text: string): boolean {
  return SUBFIELD_START.test(text)
}

/**
 * Splits `094~00PRZELEW~20TITLE~32NAME` into subfields. Tags only ever ascend,
 * so `>20` inside a title such as `delivery >20 kg` is not taken for a tag.
 */
export function splitSubfields(text: string): Subfields {
  const separator = SUBFIELD_START.exec(text)?.[1]
  const subfields: Subfields = new Map()
  if (!separator) return subfields
  let tag: string | undefined
  let start = 0
  for (let at = text.indexOf(separator); at >= 0; at = text.indexOf(separator, at + 1)) {
    const next = text.slice(at + 1, at + 3)
    if (!SUBFIELD_TAGS.has(next) || (tag !== undefined && next <= tag)) continue
    if (tag !== undefined) subfields.set(tag, text.slice(start, at))
    tag = next
    start = at + 3
  }
  if (tag !== undefined) subfields.set(tag, text.slice(start))
  return subfields
}

/** Longest title subfield, from which the subfield width of the bank follows. */
export function longestTitlePart(subfields: Subfields): number {
  return Math.max(0, ...TITLE_TAGS.map((tag) => subfields.get(tag)?.trim().length ?? 0))
}

/** End of a KSeF number, which fills a line of 35 characters exactly. */
const COMPLETE_IDENTIFIER = /-[0-9A-F]{12}-[0-9A-F]{2}$/i

function startsNewWord(left: string, right: string): boolean {
  return (
    (COMPLETE_IDENTIFIER.test(left) && /^[\p{L}\d]/u.test(right)) ||
    (/\p{Ll}$/u.test(left) && /^\p{Lu}/u.test(right)) ||
    (/[\p{L}\d]$/u.test(left) && /^\p{Lu}\p{Ll}/u.test(right)) ||
    (/[,;]$/.test(left) && /^\p{L}/u.test(right))
  )
}

/**
 * Joins title subfields without gluing or splitting words.
 *
 * Wide subfields hold the lines of the original title: a line filled to its
 * full width continues without a break. ING wraps every such 35-character line
 * once more, into subfields of 27, so there the title continues without a break
 * where the parts of a line add up to 35, or where a long word was cut.
 */
function joinTitle(parts: readonly string[], width: number): string {
  let text = ''
  let lineLength = 0
  let previous = ''
  for (const raw of parts) {
    const part = raw.trim()
    if (part === '') continue
    if (text === '') {
      text = part
      lineLength = part.length
      previous = raw.trimStart()
      continue
    }
    const full = previous.trimEnd().length >= width && !/^\s/.test(raw)
    let separator = ' '
    if (width > NARROW_SUBFIELD) {
      if (full && !startsNewWord(text, part)) separator = ''
    } else if (lineLength === TRANSFER_LINE) {
      if (!startsNewWord(text, part)) separator = ''
      lineLength = part.length
    } else if (full) {
      // Subfields end at a space when there is one, and that space is lost. Only
      // a word longer than the subfield is cut inside.
      const cutInsideWord = !/\s/.test(previous.trimEnd())
      if (cutInsideWord && !startsNewWord(text, part)) separator = ''
      lineLength += separator.length + part.length
    } else {
      const firstWord = /^\S+/.exec(part)![0]
      const wrapped = previous.trimEnd().length + 1 + firstWord.length > width
      const sameLine = wrapped && lineLength + 1 + part.length <= TRANSFER_LINE
      lineLength = sameLine ? lineLength + 1 + part.length : part.length
    }
    text += separator + part
    previous = raw.trimStart()
  }
  return text
}

/** Names are cut every `width` characters with their spaces preserved. */
function joinParty(parts: readonly string[]): string {
  let text = ''
  parts.forEach((part, i) => {
    const previous = parts[i - 1]
    const full =
      previous !== undefined &&
      (previous.length === NARROW_SUBFIELD || previous.length === TRANSFER_LINE)
    text += (i === 0 || full ? '' : ' ') + part
  })
  return text.trim()
}

/** `titleWidth` is the width of a title subfield in this statement. */
export function readSubfields(subfields: Subfields, titleWidth: number): EntryDetails {
  const pick = (tags: readonly string[]): string[] => tags.map((tag) => subfields.get(tag) ?? '')
  const filled = (tag: string): boolean => (subfields.get(tag) ?? '').trim() !== ''

  // Tags 26-28 continue a title that filled 20-25. Banks that use 27 and 28 for
  // the name instead leave 32 empty.
  const titleContinues = filled('25') && (filled('32') || !filled('27'))
  const titleTags = titleContinues ? [...TITLE_TAGS, ...TITLE_CONTINUATION_TAGS] : TITLE_TAGS
  const title = joinTitle(pick(titleTags), titleWidth)
  const party = filled('32')
    ? joinParty(pick(['32', '33', '62', '63']))
    : titleContinues
      ? ''
      : joinParty(pick(['27', '28', '29']))

  const candidates = pick(['38', '29', '31'])
  const account =
    candidates.map((value) => normalizeNrb(value.trim())).find((nrb) => nrb !== undefined) ??
    normalizeAccount(candidates[0]) ??
    normalizeAccount(candidates[2])

  return {
    title: title || (subfields.get('00') ?? '').trim(),
    ...(party && { party }),
    ...(account && { counterpartyAccount: account }),
  }
}
