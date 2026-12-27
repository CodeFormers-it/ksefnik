import { normalizeNrb } from '@ksefnik/shared'
import type { BankTransaction } from '@ksefnik/shared'

export type TransactionKind =
  | 'transfer'
  | 'card'
  | 'fee'
  | 'interest'
  | 'own-transfer'
  | 'tax'
  | 'social-insurance'
  | 'salary'
  | 'cash'
  | 'other'

// NRB: 2 check digits, 8-digit bank id, 16-digit account. The tax micro-account
// sits in the National Bank of Poland (1010 0071 222…), individual ZUS accounts
// have their own bank id (6000 0002 026…).
const TAX_ACCOUNT = /^\d{2}10100071222/
const SOCIAL_INSURANCE_ACCOUNT = /^\d{2}60000002026/

/** `\b` knows ASCII letters only, so word edges are spelled out. */
function words(...alternatives: string[]): RegExp {
  return new RegExp(`(?<![\\p{L}\\d])(?:${alternatives.join('|')})(?![\\p{L}\\d])`, 'iu')
}

const CODED_TAX_TITLE = /\/\s*TI\s*\/|\/\s*OKR\s*\//i
const TAX_TITLE = words('VAT-?7K?', 'V7[MK]', 'PIT(?:-?\\d{1,2}[A-Z]{0,2})?', 'CIT(?:-?\\d{1,2})?')
const TAX_OFFICE = words(
  'urz[ąa]d\\s+skarbowy',
  'izba\\s+administracji\\s+skarbowej',
  'krajowa\\s+administracja\\s+skarbowa',
)
const SOCIAL_INSURANCE = words('ZUS', 'zak[łl]ad\\s+ubezpiecze[ńn]\\s+spo[łl]ecznych')
const INVOICE = words('fv', 'fvs', 'fa', 'faktur\\p{L}*', 'invoice', 'rachunek\\s+nr')
const OWN_TRANSFER = words(
  'przelew\\s+(?:[śs]rodk[óo]w\\s+)?w[łl]asn(?:y|ych)',
  'przelew\\s+wewn[ęe]trzny',
  '(?:zasilenie|zasil\\.?)\\s+(?:konta|rachunku)',
  'przeksi[ęe]gowanie\\s+(?:VAT|[śs]rodk[óo]w)',
)
const CASH = words(
  'bankomat\\p{L}*',
  'wp[łl]atomat\\p{L}*',
  '(?:wp[łl]ata|wyp[łl]ata)\\s+(?:got[óo]wk\\p{L}*|BLIK|w\\s+kasie)',
)
const CARD = words('kart[ąa]', 'transakcj[ae]\\s+kart\\p{L}*', 'card\\s+payment')
const MASKED_CARD = /(?<!\d)\d{4} ?\d{0,2}[*xX]{4,}[ *xX]*\d{4}(?!\d)/
const INTEREST = words('odset\\p{L}*', 'ods', 'kapitalizacja')
const SALARY = words('wynagrodzeni\\p{L}*', 'pensj[aęei]', 'lista\\s+p[łl]ac')
const FEE = words('(?:mini\\s+)?op[łl]at[ayęe]', 'op[łl]', 'prowizj[aeięi]', 'abonament')

/**
 * Tells what kind of movement this is from the account numbers, then from the
 * title. `ownAccounts` lists the accounts of the same company.
 */
export function classifyTransaction(
  tx: BankTransaction,
  opts?: { ownAccounts?: readonly string[] },
): TransactionKind {
  const account =
    tx.counterpartyAccount && (normalizeNrb(tx.counterpartyAccount) ?? tx.counterpartyAccount)
  const title = tx.description
  const name = (tx.amount < 0 ? tx.recipientName : tx.senderName) ?? ''
  // Banks book their own charges either without an account or with the account charged.
  const byBank = !account || account === tx.account

  if (byBank) {
    // Before the card test: `prowizja za przewalutowanie dot. karty` is a fee.
    if (FEE.test(title)) return 'fee'
    if (INTEREST.test(title)) return 'interest'
  }
  if (account) {
    if (
      account === tx.account ||
      opts?.ownAccounts?.some((own) => (normalizeNrb(own) ?? own) === account)
    ) {
      return 'own-transfer'
    }
    if (TAX_ACCOUNT.test(account)) return 'tax'
    if (SOCIAL_INSURANCE_ACCOUNT.test(account)) return 'social-insurance'
  }
  if (tx.splitPayment || (tx.ksefReferences?.length ?? 0) > 0) return 'transfer'
  if (CODED_TAX_TITLE.test(title) || TAX_OFFICE.test(name)) return 'tax'
  // An accountant may be paid for `faktura 5/2027, PIT-11`.
  if (!INVOICE.test(title)) {
    if (SOCIAL_INSURANCE.test(name) || SOCIAL_INSURANCE.test(title)) return 'social-insurance'
    if (TAX_TITLE.test(title)) return 'tax'
    if (tx.amount < 0 && SALARY.test(title)) return 'salary'
  }
  if (OWN_TRANSFER.test(title)) return 'own-transfer'
  if (CASH.test(title)) return 'cash'
  if (MASKED_CARD.test(title) || (!account && CARD.test(title))) return 'card'
  return account || name ? 'transfer' : 'other'
}
