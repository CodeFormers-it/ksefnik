import { ratio, token_set_ratio } from 'fuzzball'

const LEGAL_WORDS = new Set(
  (
    'SP SPOLKA Z O OO OGRANICZONA ODPOWIEDZIALNOSCIA SA S A AKCYJNA K SK SPK KOMANDYTOWA J SPJ ' +
    'JAWNA CYWILNA FIRMA PHU FHU PPHU LTD GMBH INC LLC'
  ).split(' '),
)

const NAME_THRESHOLD = 80
const TOKEN_SET_THRESHOLD = 90

/** First words shared by many companies; they identify none of them. */
const COMMON_FIRST_WORDS = new Set(
  (
    'POLSKA POLSKI POLSKIE BANK SKLEP USLUGI BIURO KANCELARIA CENTRUM GRUPA STUDIO AUTO HOTEL ' +
    'PRZEDSIEBIORSTWO FUNDACJA STOWARZYSZENIE ZAKLAD THE'
  ).split(' '),
)

function plainUpperCase(text: string): string {
  return text.toUpperCase().replace(/Ł/g, 'L').normalize('NFD').replace(/\p{M}/gu, '')
}

/** Upper case without diacritics, punctuation and legal forms. */
export function normalizeName(name: string): string[] {
  return plainUpperCase(name)
    .replace(/\./g, '')
    .split(/[^\p{L}\d]+/u)
    .filter((word) => word !== '' && !LEGAL_WORDS.has(word))
}

/** Common words such as a city or `POLSKA` alone do not identify a company. */
function isDistinctive(words: readonly string[]): boolean {
  return words.length >= 2 || (words[0]?.length ?? 0) >= 5
}

/** Similarity 0-100 of two normalized names; `undefined` when they are different parties. */
export function sameParty(left: readonly string[], right: readonly string[]): number | undefined {
  if (left.length === 0 || right.length === 0) return undefined
  const score = ratio(left.join(' '), right.join(' '))
  if (score >= NAME_THRESHOLD) return score
  // One name may carry an address or a branch the other one lacks.
  if (!isDistinctive(left.length < right.length ? left : right)) return undefined
  const tokens = token_set_ratio(left.join(' '), right.join(' '))
  return tokens >= TOKEN_SET_THRESHOLD ? tokens : undefined
}

/** Card payments carry the merchant only in the title. */
export function titleMentions(title: readonly string[], name: readonly string[]): boolean {
  if (!isDistinctive(name)) return false
  return title.some((_, start) => name.every((word, i) => title[start + i] === word))
}

/**
 * The first word of a company name when a word of the text starts with it: `OVH`
 * in `OVHcloud`, `DHL` in `www.dhl24.pl`. Too little to identify the company,
 * but it supports an equal amount.
 */
export function brandIn(text: string, name: readonly string[]): string | undefined {
  const brand = name[0]
  if (!brand || brand.length < 2 || !/\p{L}/u.test(brand) || COMMON_FIRST_WORDS.has(brand)) {
    return undefined
  }
  const words = plainUpperCase(text).split(/[^\p{L}\d]+/u)
  const found = words.some((word) => (brand.length === 2 ? word === brand : word.startsWith(brand)))
  return found ? brand : undefined
}
