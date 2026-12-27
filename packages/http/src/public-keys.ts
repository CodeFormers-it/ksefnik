import { X509Certificate, createPublicKey, type KeyObject } from 'node:crypto'
import { rsaOaepEncrypt, sha256Base64, type SymmetricKey } from './crypto.js'
import { PATHS } from './endpoints.js'
import { KsefApiError } from './errors.js'
import type {
  KsefEncryptionInfo,
  KsefPublicKeyCertificate,
  KsefPublicKeyCertificateUsage,
} from './generated/index.js'
import type { HttpClient } from './http.js'

/** KSeF does not know the key used for encryption, or has withdrawn it. */
const UNKNOWN_PUBLIC_KEY = '21470'

export interface EncryptionKey {
  /** `publicKeyId`: SHA-256 of the public key (SPKI, DER) in Base64. */
  id: string
  key: KeyObject
}

/** Ministry of Finance keys that data sent to KSeF is encrypted with. */
export class PublicKeys {
  private certificates?: Promise<KsefPublicKeyCertificate[]>
  private readonly pinned?: EncryptionKey

  constructor(
    private readonly http: HttpClient,
    /** Key or certificate to use for KSeF tokens instead of the published one. */
    pinnedTokenKeyPem?: string,
  ) {
    if (pinnedTokenKeyPem) {
      const key = createPublicKey(pinnedTokenKeyPem)
      this.pinned = { id: sha256Base64(key.export({ type: 'spki', format: 'der' })), key }
    }
  }

  /**
   * Runs a request that encrypts data for KSeF. Keys may be rotated at any time,
   * so when KSeF refuses the cached one, the request runs again with a new one.
   */
  async use<T>(
    usage: KsefPublicKeyCertificateUsage,
    request: (key: EncryptionKey) => Promise<T>,
  ): Promise<T> {
    if (usage === 'KsefTokenEncryption' && this.pinned) return request(this.pinned)
    try {
      return await request(await this.select(usage))
    } catch (error) {
      if (!(error instanceof KsefApiError) || error.detailCode !== UNKNOWN_PUBLIC_KEY) throw error
      this.certificates = undefined
      return request(await this.select(usage))
    }
  }

  private async select(usage: KsefPublicKeyCertificateUsage): Promise<EncryptionKey> {
    const cached = this.certificates !== undefined
    const certificate = newestValid(await this.load(), usage)
    if (certificate) {
      return {
        id: certificate.publicKeyId,
        key: new X509Certificate(Buffer.from(certificate.certificate, 'base64')).publicKey,
      }
    }
    if (cached) {
      this.certificates = undefined
      return this.select(usage)
    }
    throw new KsefApiError(
      `KSeF publishes no currently valid ${usage} certificate. Check the system clock.`,
      { detailCode: 'NO_PUBLIC_KEY' },
    )
  }

  private load(): Promise<KsefPublicKeyCertificate[]> {
    this.certificates ??= this.http
      .json<KsefPublicKeyCertificate[]>({
        method: 'GET',
        path: PATHS.publicKeyCertificates,
        limit: 'anonymous',
      })
      .catch((error: unknown) => {
        this.certificates = undefined
        throw error
      })
    return this.certificates
  }
}

/** During a rotation several certificates are valid; KSeF asks to prefer the latest one. */
function newestValid(
  certificates: KsefPublicKeyCertificate[],
  usage: KsefPublicKeyCertificateUsage,
): KsefPublicKeyCertificate | undefined {
  const now = Date.now()
  return certificates
    .filter(
      (certificate) =>
        certificate.usage.includes(usage) &&
        Date.parse(certificate.validFrom) <= now &&
        Date.parse(certificate.validTo) >= now,
    )
    .sort((a, b) => Date.parse(b.validFrom) - Date.parse(a.validFrom))[0]
}

/** Hands a symmetric key over to KSeF. */
export function encryptionInfo(
  symmetric: SymmetricKey,
  publicKey: EncryptionKey,
): KsefEncryptionInfo {
  return {
    encryptedSymmetricKey: rsaOaepEncrypt(symmetric.key, publicKey.key),
    initializationVector: symmetric.iv.toString('base64'),
    publicKeyId: publicKey.id,
  }
}
