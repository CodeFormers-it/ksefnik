import { createCipheriv } from 'node:crypto'
import { zipSync } from 'fflate'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  KsefInvoiceExportRequest,
  KsefInvoiceExportStatusResponse,
  KsefInvoicePackage,
  KsefInvoicePackagePart,
} from '../generated/index.js'
import {
  FakeKsef,
  json,
  ksefKey,
  ksefNumber,
  metadata,
  problem,
  publishedKey,
  rejection,
  rsaDecrypt,
  settle,
  sha256,
  useFakeClock,
} from './helpers/fake-ksef.js'

const xmlOf = (index: number): string => `<Faktura>${index} zażółć</Faktura>`
const record = (index: number) => metadata(index, { invoiceHash: sha256(xmlOf(index)) })
const march = { dateFrom: '2026-03-01', dateTo: '2026-03-31', includeXml: true }

type ReadyExport = KsefInvoiceExportStatusResponse & { package: KsefInvoicePackage }

interface Package {
  /** Files of the archive; by default the documents and metadata of `indexes`. */
  files?: Record<string, string>
  invoiceCount?: number
  /** Replaces the archive before it is encrypted. */
  archive?: Buffer
  /** Changes the answer of the export status. */
  status?: (body: ReadyExport) => KsefInvoiceExportStatusResponse
  /** Changes an encrypted part on its way to the client. */
  tamper?: (part: Buffer) => Buffer
  partCount?: number
}

let ksef: FakeKsef

beforeEach(() => {
  useFakeClock()
  ksef = new FakeKsef()
})
afterEach(() => vi.useRealTimers())

function zip(files: Record<string, string>): Buffer {
  const entries = Object.entries(files).map(([name, text]) => [name, Buffer.from(text)])
  return Buffer.from(zipSync(Object.fromEntries(entries), { level: 0 }))
}

/** Exports in turn: every export request gets the next package. */
function serve(...packages: Array<[indexes: number[], options?: Package]>): void {
  let count = -1
  const symmetric: Array<{ key: Buffer; iv: Buffer }> = []
  ksef.on('POST', '/invoices/exports', (request) => {
    const { encryption } = request.json<KsefInvoiceExportRequest>()
    symmetric[++count] = {
      key: rsaDecrypt(encryption.encryptedSymmetricKey),
      iv: Buffer.from(encryption.initializationVector, 'base64'),
    }
    return json({ referenceNumber: `EXPORT-${count}` }, 201)
  })
  const build = (index: number) => {
    const [indexes, options = {}] = packages[index]!
    const { key, iv } = symmetric[index]!
    const files = options.files ?? {
      ...Object.fromEntries(indexes.map((i) => [`${ksefNumber(i)}.xml`, xmlOf(i)])),
      '_metadata.json': JSON.stringify({ invoices: indexes.map(record) }),
    }
    const archive = options.archive ?? zip(files)
    const size = Math.ceil(archive.length / (options.partCount ?? 1))
    const parts = Array.from({ length: options.partCount ?? 1 }, (_, i) => {
      const plain = archive.subarray(i * size, (i + 1) * size)
      const cipher = createCipheriv('aes-256-cbc', key, iv)
      return { plain, encrypted: Buffer.concat([cipher.update(plain), cipher.final()]) }
    })
    return { archive, parts, options, indexes }
  }
  ksef.on('GET', /^\/invoices\/exports\/EXPORT-\d+$/, ({ path }) => {
    const index = Number(path.split('-').at(-1))
    const { archive, parts, options, indexes } = build(index)
    const body: ReadyExport = {
      status: { code: 200, description: 'Eksport zakończony' },
      package: {
        invoiceCount: options.invoiceCount ?? indexes.length,
        size: archive.length,
        isTruncated: false,
        compressionType: 'Zip',
        // Out of order on purpose.
        parts: parts
          .map(({ plain, encrypted }, i) => ({
            ordinalNumber: i + 1,
            partName: `part-${i + 1}.zip.aes`,
            method: 'GET',
            url: `https://ksef.example.test/storage/${index}/${i}?sig=secret-signature`,
            partSize: plain.length,
            partHash: sha256(plain),
            encryptedPartSize: encrypted.length,
            encryptedPartHash: sha256(encrypted),
            expirationDate: '2026-12-27T11:00:00Z',
          }))
          .reverse(),
      },
    }
    return json(options.status?.(body) ?? body)
  })
  ksef.on('GET', /^\/storage\//, ({ path }) => {
    const [index, part] = path.split('/').slice(2).map(Number)
    const { parts, options } = build(index!)
    const { encrypted } = parts[part!]!
    return new Response(new Uint8Array(options.tamper?.(encrypted) ?? encrypted))
  })
}

const exportRequests = () =>
  ksef.to('POST', '/invoices/exports').map((request) => request.json<KsefInvoiceExportRequest>())

async function fetchAll(options: Parameters<FakeKsef['loggedIn']>[0] = {}) {
  const { client, token } = await ksef.loggedIn(options)
  return client.fetchInvoices({ token, ...march })
}

describe('fetchInvoices with includeXml', () => {
  it('returns every invoice with its document from a multi-part package', async () => {
    serve([[1, 2, 3], { partCount: 3 }])
    const { invoices } = await settle(fetchAll())
    expect(invoices.map(({ ksefReferenceNumber, xml }) => [ksefReferenceNumber, xml])).toEqual(
      [1, 2, 3].map((i) => [ksefNumber(i), xmlOf(i)]),
    )
    expect(ksef.to('GET', /^\/invoices\/ksef\//)).toHaveLength(0)
  })

  it('names the encryption key and sends no token to the download URL', async () => {
    serve([[1]])
    await settle(fetchAll())
    const body = exportRequests()[0]!
    expect(body.encryption.publicKeyId).toBe(publishedKey(ksefKey).publicKeyId)
    expect(body.filters.dateRange.from).toBe('2026-03-01T00:00:00+01:00')
    const download = ksef.to('GET', /^\/storage\//)[0]!
    expect(download.headers).not.toHaveProperty('authorization')
    expect(download.init.redirect).toBe('manual')
  })

  it('uses a fresh key for every export', async () => {
    const truncated = (body: ReadyExport) => ({
      ...body,
      package: {
        ...body.package,
        isTruncated: true,
        lastInvoicingDate: '2026-03-01T10:00:02.1239999+00:00',
      },
    })
    serve([[1, 2], { status: truncated }], [[2, 3]])
    const { invoices } = await settle(fetchAll())
    expect(invoices.map((invoice) => invoice.invoiceNumber)).toEqual(['FV/1', 'FV/2', 'FV/3'])
    const [first, second] = exportRequests() as [KsefInvoiceExportRequest, KsefInvoiceExportRequest]
    expect(second.filters.dateRange.from).toBe('2026-03-01T10:00:02.123Z')
    expect(second.encryption.initializationVector).not.toBe(first.encryption.initializationVector)
    expect(rsaDecrypt(second.encryption.encryptedSymmetricKey)).not.toEqual(
      rsaDecrypt(first.encryption.encryptedSymmetricKey),
    )
  })

  it('accepts an empty result', async () => {
    serve([
      [],
      { status: (body) => ({ ...body, package: { ...body.package, size: 0, parts: [] } }) },
    ])
    await expect(settle(fetchAll())).resolves.toEqual({ invoices: [], total: 0 })
  })

  it('waits for the export and survives a request limit while waiting', async () => {
    serve([[1]])
    const ready = ksef.fetch
    let calls = 0
    const fetchImpl: typeof fetch = async (url, init) => {
      const answer = await ready(url, init)
      if (!/exports\/EXPORT/.test(String(url))) return answer
      calls++
      if (calls === 1) return json({ status: { code: 100, description: 'W toku' } })
      return calls === 2 ? json({}, 429, { 'retry-after': '5' }) : answer
    }
    const { total } = await settle(fetchAll({ fetchImpl }))
    expect(total).toBe(1)
    expect(calls).toBe(3)
  })

  it('reports a failed export', async () => {
    serve([
      [1],
      { status: () => ({ status: { code: 550, description: 'Anulowana', details: ['Ponów'] } }) },
    ])
    const error = await rejection(fetchAll())
    expect(error.detailCode).toBe('550')
    expect(error.message).toContain('Anulowana - Ponów')
  })

  it('gives up on an export that does not finish', async () => {
    serve([[1], { status: () => ({ status: { code: 100, description: 'W toku' } }) }])
    const error = await rejection(fetchAll({ operationTimeoutMs: 30_000 }))
    expect(error.detailCode).toBe('EXPORT_TIMEOUT')
  })

  it('fails when the download fails, without showing the signed URL', async () => {
    serve([[1]])
    ksef.on('GET', /^\/storage\//, () => problem(403, 1, 'denied'))
    const error = await rejection(fetchAll())
    expect(error.statusCode).toBe(403)
    expect(`${error.message} ${JSON.stringify(error)}`).not.toContain('secret-signature')
  })
})

describe('damaged or hostile packages', () => {
  const name = `${ksefNumber(1)}.xml`
  const meta = JSON.stringify({ invoices: [record(1)] })
  const part = (change: Partial<KsefInvoicePackagePart>): Package => ({
    status(body) {
      Object.assign(body.package.parts[0]!, change)
      return body
    },
  })
  const flipped = (data: Buffer): Buffer => {
    const copy = Buffer.from(data)
    copy[0]! ^= 1
    return copy
  }

  it.each<[string, Package, string]>([
    ['a changed encrypted part', { tamper: flipped }, 'INTEGRITY'],
    ['a longer encrypted part', { tamper: (d) => Buffer.concat([d, d]) }, 'INTEGRITY'],
    ['a shorter encrypted part', { tamper: (d) => d.subarray(16) }, 'INTEGRITY'],
    ['a wrong size after decryption', part({ partSize: 1 }), 'INTEGRITY'],
    ['a wrong hash after decryption', part({ partHash: sha256('x') }), 'INTEGRITY'],
    ['a missing part', part({ ordinalNumber: 2 }), 'INTEGRITY'],
    [
      'a document that is not the original',
      { files: { [name]: 'x', '_metadata.json': meta } },
      'INTEGRITY',
    ],
    ['a missing document', { files: { '_metadata.json': meta } }, 'INTEGRITY'],
    ['missing metadata', { files: { [name]: xmlOf(1) } }, 'INTEGRITY'],
    ['unreadable metadata', { files: { [name]: xmlOf(1), '_metadata.json': '{' } }, 'INTEGRITY'],
    ['fewer invoices than announced', { invoiceCount: 2 }, 'INTEGRITY'],
    [
      'an extra document',
      { files: { [name]: xmlOf(1), [`${ksefNumber(2)}.xml`]: xmlOf(2), '_metadata.json': meta } },
      'INTEGRITY',
    ],
    [
      'a path outside the archive',
      { files: { [`../${name}`]: xmlOf(1), '_metadata.json': meta } },
      'INTEGRITY',
    ],
    ['a foreign host', part({ url: 'https://evil.example/x' }), 'UNTRUSTED_URL'],
    ['a similar host', part({ url: 'https://ksef.example.test.evil.example/x' }), 'UNTRUSTED_URL'],
    ['plain HTTP', part({ url: 'http://ksef.example.test/storage/0/0' }), 'UNTRUSTED_URL'],
    [
      'a package over the size limit',
      { status: (body) => ({ ...body, package: { ...body.package, size: 2 ** 31 } }) },
      'EXPORT_TOO_LARGE',
    ],
    [
      'a truncated package without a date',
      { status: (body) => ({ ...body, package: { ...body.package, isTruncated: true } }) },
      'INTEGRITY',
    ],
  ])('rejects %s', async (_, options, detailCode) => {
    serve([[1], options])
    const error = await rejection(fetchAll())
    expect(error).toMatchObject({ name: 'KsefApiError', detailCode })
  })

  it('refuses an archive that declares a huge file, before unpacking it', async () => {
    const archive = zip({ [name]: xmlOf(1), '_metadata.json': meta })
    const directoryEntry = archive.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]))
    const uncompressedSize = 24
    archive.writeUInt32LE(2 ** 31, directoryEntry + uncompressedSize)
    serve([[1], { archive }])
    expect((await rejection(fetchAll())).detailCode).toBe('EXPORT_TOO_LARGE')
  })

  it('refuses something that is not a ZIP archive', async () => {
    serve([[1], { archive: Buffer.from('not a zip archive, but long enough to look for one') }])
    expect((await rejection(fetchAll())).detailCode).toBe('INTEGRITY')
  })
})
