// ING may glue the label to the name, so no word boundary in front of it.
const PERSONAL_ID =
  /[\s,;(]*(?:NIP[\s:./]*(?:PL)?[\s:]*\d(?:[\s-]?\d){9}|PESEL[\s:]*\d{11})(?!\d)\)?/gi
/** ING appends authorisation data to the merchant of a card payment. */
const CARD_DATA = /\s\d{10}(?:\s\d{4,11})+$/

const LEGAL_FORM = new RegExp(
  '[\\s,]' +
    '(?:' +
    '(?:sp(?:\\.|ó[łl]ka|olka)?|s\\.?)\\s*z\\s*(?:o\\.?\\s*o\\.?|ograniczon[ąa]\\s+odpowiedzialno[śs]ci[ąa])' +
    '(?:\\s*(?:sp(?:\\.|ó[łl]ka|olka)?\\s*k(?:\\.|omandytowa)?(?![\\p{L}])))?' +
    '|s\\.\\s?a\\.|sp[óo][łl]ka\\s+(?:akcyjna|jawna|komandytowa|partnerska)|sp\\.\\s?[jkp]\\.' +
    ')',
  'iu',
)

const ADDRESS = new RegExp(
  '[\\s,;]+(?:' +
    '(?:ul|al|os|pl)\\.\\s?[\\p{L}\\d].*' +
    '|(?:ulica|aleja|aleje|osiedle|ul|al)\\s+[\\p{L}\\d].*' +
    '|\\d{2}-\\d{3}\\s.*' +
    ')$',
  'isu',
)

/**
 * Banks deliver the name and the address of a party as one text. Keeps what
 * precedes the address. A street without `ul.` cannot be told from a name and stays.
 */
export function partyName(text: string): string | undefined {
  let name = text.replace(PERSONAL_ID, ' ').replace(/\s+/g, ' ').trim().replace(CARD_DATA, '')
  const form = LEGAL_FORM.exec(name)
  if (form) name = name.slice(0, form.index + form[0].length)
  name = name
    .replace(ADDRESS, '')
    .replace(/[\s,;]+$/, '')
    .trim()
  return name === '' ? undefined : name
}
