import {
  buildElixirPackage,
  checkWhitelist,
  findPossibleMatches,
  formatMinorUnits,
  parseFaXml,
} from '@ksefnik/core'
import type { Ksefnik, PaymentOrder } from '@ksefnik/core'
import { isValidNrb, KsefnikError, normalizeNrb } from '@ksefnik/shared'
import type { Invoice } from '@ksefnik/shared'
import type { FileAccess } from './files.js'

export interface PaymentRequest {
  ksefReferences: string[]
  fromAccount: string
  senderName: string
  /** Execution date, `YYYY-MM-DD`. */
  date: string
  filePath: string
  encoding?: 'cp852' | 'windows-1250'
}

/** What only a person may decide; both lists hold KSeF numbers. */
export interface PaymentExceptions {
  /** Pay although the account is not on the white list. */
  acceptUnlisted?: readonly string[]
  /** Pay although the invoice is already in an earlier file. */
  again?: readonly string[]
}

export interface PreparedFile {
  filePath: string
  /** Minor units of PLN. */
  total: number
  payments: Array<{
    invoice: Invoice
    account: string
    onWhitelist: boolean
    /** Proof of the white list query for the tax office. */
    whitelistRequestId: string
  }>
  warnings: string[]
}

/** Reasons why a person has to pay the invoice by hand in the bank. */
function documentProblem(
  invoice: Invoice & { rawXml: string },
  others: Invoice[],
): string | undefined {
  const { paymentAccounts, factorAccounts } = parseFaXml(invoice.rawXml)
  if (factorAccounts.length > 0) return 'a factor has to be paid, not the seller'
  if (paymentAccounts.length > 1) return `the invoice gives ${paymentAccounts.length} accounts`
  for (const other of others) {
    if (other.sellerNIP !== invoice.sellerNIP || !/kor/i.test(other.invoiceType ?? '')) continue
    // Set only for documents that could be read.
    if (!other.rawXml || !other.lineItems) continue
    const corrects = parseFaXml(other.rawXml).correctedInvoices.some((corrected) =>
      corrected.ksefReference
        ? corrected.ksefReference === invoice.ksefReference
        : corrected.invoiceNumber === invoice.invoiceNumber,
    )
    if (corrects) return `it was corrected by ${other.invoiceNumber}`
  }
  return undefined
}

/**
 * Writes a file with transfers for cost invoices. The bank executes it only
 * after a person imports and signs it. Any doubt about any invoice stops the
 * whole file, because a wrong transfer is harder to undo than a missing one.
 */
export async function preparePayments(
  ksef: Ksefnik,
  files: FileAccess,
  request: PaymentRequest,
  { acceptUnlisted = [], again = [] }: PaymentExceptions = {},
): Promise<PreparedFile> {
  const { filePath, date, senderName } = request
  if (!/\.(?:pli|txt)$/i.test(filePath)) {
    throw new KsefnikError('PAYMENTS', 'The file with transfers must end with .pli or .txt')
  }
  if (files.exists(filePath))
    throw new KsefnikError('FILE_EXISTS', `File already exists: ${filePath}`)

  const [invoices, transactions, statements, decisions, earlier] = await Promise.all([
    ksef.storage.getInvoices(),
    ksef.storage.getTransactions(),
    ksef.storage.getStatements(),
    ksef.storage.getMatchDecisions(),
    ksef.storage.getPreparedPayments(),
  ])
  // CSV exports do not name their account.
  const ownAccounts = statements.flatMap(({ account }) => account ?? [])
  const fromAccount = normalizeNrb(request.fromAccount) ?? request.fromAccount
  if (ownAccounts.length > 0 && !ownAccounts.includes(fromAccount)) {
    throw new KsefnikError(
      'PAYMENTS',
      `No imported statement belongs to the account ${fromAccount}`,
    )
  }

  const { matched, unmatchedTransactions } = await ksef.reconciliation.run(invoices, transactions)
  const settled = new Map(matched.map((match) => [match.invoiceId, match]))
  const inFile = new Map(earlier.map((payment) => [payment.invoiceId, payment]))
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Warsaw' }).format(new Date())

  const problems: string[] = []
  const orders: PaymentOrder[] = []
  const payments: PreparedFile['payments'] = []
  for (const reference of new Set(request.ksefReferences)) {
    const invoice = await ksef.invoices.getDocument(reference)
    const refuse = (reason: string): void => {
      problems.push(`${invoice.invoiceNumber} (${reference}): ${reason}`)
    }
    const account = invoice.paymentAccount
    const match = settled.get(invoice.id)
    const previous = inFile.get(invoice.id)
    const [possible] = findPossibleMatches(unmatchedTransactions, [invoice], {
      ownNip: ksef.config.nip,
      decisions,
    })

    if (invoice.sellerNIP === ksef.config.nip) refuse('this is a sales invoice')
    else if (!invoice.lineItems) refuse('the document could not be read')
    else if (invoice.paid) refuse('marked as already paid')
    else if (match) refuse(`already paid by transaction ${match.transactionId}`)
    else if (possible) {
      const { id, date: paidOn } = possible.transaction
      refuse(
        `a transfer of the same amount on ${paidOn} may have paid it; decide about ${id} first`,
      )
    } else if (previous && !again.includes(reference)) {
      refuse(`already in the file ${previous.filePath} from ${previous.preparedAt.slice(0, 10)}`)
    } else if (invoice.currency !== 'PLN') refuse(`currency ${invoice.currency}`)
    else if (invoice.grossAmount <= 0) refuse('nothing to pay')
    else {
      const problem = documentProblem(invoice, invoices)
      if (problem) refuse(problem)
      else if (!account) refuse('no bank account on the invoice')
      else if (!isValidNrb(account)) refuse(`${account} is not a Polish account number`)
      else {
        const check = await checkWhitelist({ nip: invoice.sellerNIP, account, date: today })
        if (!check.assigned && !acceptUnlisted.includes(reference)) {
          refuse(`account ${account} is not on the white list of NIP ${invoice.sellerNIP}`)
          continue
        }
        orders.push({
          date,
          amount: invoice.grossAmount,
          fromAccount,
          toAccount: account,
          senderName,
          recipientName: invoice.sellerName ?? invoice.sellerNIP,
          title: invoice.invoiceNumber,
          ksefReferences: [reference],
          splitPayment:
            invoice.splitPayment && invoice.vatAmount
              ? { vatAmount: invoice.vatAmount, nip: invoice.sellerNIP }
              : undefined,
        })
        payments.push({
          invoice,
          account,
          onWhitelist: check.assigned,
          whitelistRequestId: check.requestId,
        })
      }
    }
  }
  if (problems.length > 0) {
    throw new KsefnikError('PAYMENTS', `No file written. ${problems.join('; ')}`)
  }

  files.writeNew(filePath, buildElixirPackage(orders, { encoding: request.encoding }))
  const preparedAt = new Date().toISOString()
  await ksef.storage.savePreparedPayments(
    payments.map(({ invoice }) => ({
      invoiceId: invoice.id,
      amount: invoice.grossAmount,
      filePath,
      preparedAt,
    })),
  )

  const warnings: string[] = []
  if (transactions.length === 0) {
    warnings.push(
      'No bank statements imported, so it was not checked whether the invoices are paid',
    )
  }
  if (date !== today) {
    warnings.push(`The white list was checked today (${today}), the transfers are dated ${date}`)
  }
  for (const { invoice, account, onWhitelist } of payments) {
    if (!onWhitelist) {
      warnings.push(
        `${invoice.invoiceNumber}: ${formatMinorUnits(invoice.grossAmount)} PLN to ${account}, which is not on the white list`,
      )
    }
  }
  return {
    filePath,
    total: orders.reduce((sum, order) => sum + order.amount, 0),
    payments,
    warnings,
  }
}
