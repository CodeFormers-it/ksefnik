import type { KsefRawInvoice } from '@ksefnik/core'
import { unzipSync } from 'fflate'
import { describeStatus } from './api-error.js'
import { aesDecrypt, createSymmetricKey, sha256Base64, type SymmetricKey } from './crypto.js'
import { PATHS } from './endpoints.js'
import { KsefApiError } from './errors.js'
import type {
  KsefExportInvoicesResponse,
  KsefInvoiceExportRequest,
  KsefInvoiceExportStatusResponse,
  KsefInvoiceMetadata,
  KsefInvoicePackage,
  KsefInvoicePackagePart,
  KsefInvoiceQueryFilters,
} from './generated/index.js'
import { decodeXml } from './http.js'
import { toRawInvoice, type FetchBatch } from './invoices.js'
import { encryptionInfo, type PublicKeys } from './public-keys.js'
import { poll } from './retry.js'
import type { ApiSession } from './session.js'

const METADATA_FILE = '_metadata.json'
const INVOICE_FILE = /^[0-9A-Z-]{35,36}\.xml$/

/** KSeF puts at most 10 000 invoices in a package. */
const MAX_ENTRIES = 10_001
/** The package is unpacked in memory. */
const MAX_UNPACKED_BYTES = 1024 ** 3
const MAX_PACKAGE_BYTES = 1024 ** 3

function integrityError(message: string, context?: Record<string, unknown>): KsefApiError {
  return new KsefApiError(`KSeF export package: ${message}`, { detailCode: 'INTEGRITY', context })
}

function tooLarge(what: string): KsefApiError {
  return new KsefApiError(`KSeF export package is too large (${what}). Narrow the date range.`, {
    detailCode: 'EXPORT_TOO_LARGE',
  })
}

/** Fetches invoices with their XML through an asynchronous, encrypted KSeF export. */
export function exportBatches(
  session: ApiSession,
  keys: PublicKeys,
  timeoutMs: number,
): FetchBatch {
  return async (filters) => {
    const symmetric = createSymmetricKey()
    const { referenceNumber } = await keys.use('SymmetricKeyEncryption', (publicKey) => {
      const body: KsefInvoiceExportRequest = {
        encryption: encryptionInfo(symmetric, publicKey),
        filters,
        compressionType: 'Zip',
        onlyMetadata: false,
      }
      return session.json<KsefExportInvoicesResponse>({
        method: 'POST',
        path: PATHS.invoiceExports,
        limit: 'invoiceExport',
        body,
      })
    })

    const result = await waitForPackage(session, referenceNumber, timeoutMs)
    const archive = await downloadArchive(session, result, symmetric)
    return {
      invoices: archive ? readArchive(archive, result.invoiceCount) : [],
      truncatedAt: truncationDate(result, filters),
    }
  }
}

async function waitForPackage(
  session: ApiSession,
  referenceNumber: string,
  timeoutMs: number,
): Promise<KsefInvoicePackage> {
  const result = await poll(async () => {
    const { status, package: ready } = await session.json<KsefInvoiceExportStatusResponse>({
      method: 'GET',
      path: PATHS.invoiceExport(referenceNumber),
      limit: 'invoiceExportStatus',
    })
    if (status.code === 200 && ready) return ready
    if (status.code < 200) return undefined
    throw new KsefApiError(`KSeF export failed (${status.code}): ${describeStatus(status)}`, {
      detailCode: String(status.code),
      context: { referenceNumber, status },
    })
  }, timeoutMs)
  if (!result) {
    throw new KsefApiError(`KSeF did not finish the export within ${timeoutMs / 1000} s`, {
      detailCode: 'EXPORT_TIMEOUT',
      context: { referenceNumber },
    })
  }
  return result
}

/** Undefined for an empty result, which comes without parts. */
async function downloadArchive(
  session: ApiSession,
  { parts, size, invoiceCount }: KsefInvoicePackage,
  symmetric: SymmetricKey,
): Promise<Buffer | undefined> {
  if (parts.length === 0) {
    if (invoiceCount > 0) throw integrityError(`no parts for ${invoiceCount} invoices`)
    return undefined
  }
  if (size > MAX_PACKAGE_BYTES) throw tooLarge(`${size} bytes`)
  const ordered = [...parts].sort((a, b) => a.ordinalNumber - b.ordinalNumber)
  const chunks: Buffer[] = []
  let total = 0
  for (const [index, part] of ordered.entries()) {
    if (part.ordinalNumber !== index + 1) throw integrityError(`part ${index + 1} is missing`)
    total += part.partSize
    if (total > MAX_PACKAGE_BYTES) throw tooLarge(`${total} bytes`)
    chunks.push(await downloadPart(session, part, symmetric))
  }
  return Buffer.concat(chunks)
}

async function downloadPart(
  session: ApiSession,
  part: KsefInvoicePackagePart,
  symmetric: SymmetricKey,
): Promise<Buffer> {
  if (part.method !== 'GET') throw integrityError(`unsupported download method ${part.method}`)
  const encrypted = await session.download(part.url, part.encryptedPartSize)
  verify(encrypted, part.encryptedPartSize, part.encryptedPartHash, `encrypted ${part.partName}`)
  const decrypted = decrypt(encrypted, symmetric, part.partName)
  verify(decrypted, part.partSize, part.partHash, part.partName)
  return decrypted
}

function decrypt(data: Buffer, symmetric: SymmetricKey, name: string): Buffer {
  try {
    return aesDecrypt(data, symmetric)
  } catch {
    throw integrityError(`cannot decrypt ${name}`)
  }
}

function verify(data: Buffer, size: number, hash: string, name: string): void {
  if (data.length !== size) {
    throw integrityError(`${name} has ${data.length} bytes instead of ${size}`)
  }
  if (sha256Base64(data) !== hash) throw integrityError(`${name} does not match its SHA-256`)
}

function unpack(archive: Buffer): Record<string, Uint8Array> {
  const names = new Set<string>()
  let unpackedBytes = 0
  try {
    return unzipSync(archive, {
      filter({ name, originalSize }) {
        if (name !== METADATA_FILE && !INVOICE_FILE.test(name)) {
          throw integrityError(`unexpected file ${JSON.stringify(name.slice(0, 100))}`)
        }
        if (names.has(name)) throw integrityError(`file ${name} appears twice`)
        names.add(name)
        unpackedBytes += originalSize
        if (names.size > MAX_ENTRIES) throw tooLarge(`more than ${MAX_ENTRIES} files`)
        if (unpackedBytes > MAX_UNPACKED_BYTES) throw tooLarge('over 1 GB unpacked')
        return true
      },
    })
  } catch (error) {
    if (error instanceof KsefApiError) throw error
    throw integrityError(`not a readable ZIP archive (${(error as Error).message})`)
  }
}

function readMetadata(file: Uint8Array | undefined): KsefInvoiceMetadata[] {
  if (!file) throw integrityError(`${METADATA_FILE} is missing`)
  let parsed: { invoices?: KsefInvoiceMetadata[] }
  try {
    parsed = JSON.parse(Buffer.from(file).toString('utf8')) as typeof parsed
  } catch {
    throw integrityError(`${METADATA_FILE} is not valid JSON`)
  }
  if (!Array.isArray(parsed.invoices)) throw integrityError(`${METADATA_FILE} lists no invoices`)
  return parsed.invoices
}

/** Pairs every invoice with its document. Anything missing, extra or altered is an error. */
function readArchive(archive: Buffer, invoiceCount: number): KsefRawInvoice[] {
  const files = unpack(archive)
  const metadata = readMetadata(files[METADATA_FILE])
  const documents = Object.keys(files).length - 1
  if (metadata.length !== invoiceCount || documents !== invoiceCount) {
    throw integrityError(
      `expected ${invoiceCount} invoices, got ${documents} documents and ${metadata.length} records`,
    )
  }
  return metadata.map((record) => {
    const invoice = toRawInvoice(record)
    const file = files[`${record.ksefNumber}.xml`]
    if (!file) throw integrityError(`document ${record.ksefNumber} is missing`)
    if (sha256Base64(file) !== record.invoiceHash) {
      throw integrityError(`document ${record.ksefNumber} does not match its SHA-256`)
    }
    return { ...invoice, xml: decodeXml(file) }
  })
}

function truncationDate(
  result: KsefInvoicePackage,
  { dateRange }: KsefInvoiceQueryFilters,
): string | undefined {
  if (!result.isTruncated) return undefined
  const date = {
    Issue: result.lastIssueDate,
    Invoicing: result.lastInvoicingDate,
    PermanentStorage: result.lastPermanentStorageDate,
  }[dateRange.dateType]
  if (!date) throw integrityError('truncated without the date to continue from')
  return date
}
