import {
  constants,
  createCipheriv,
  createDecipheriv,
  createHash,
  publicEncrypt,
  randomBytes,
  type KeyObject,
} from 'node:crypto'

const CIPHER = 'aes-256-cbc'

export interface SymmetricKey {
  key: Buffer
  iv: Buffer
}

export function sha256Base64(data: Uint8Array): string {
  return createHash('sha256').update(data).digest('base64')
}

/** RSA-OAEP with SHA-256 and MGF1, the only scheme KSeF accepts. Returns Base64. */
export function rsaOaepEncrypt(data: Uint8Array, publicKey: KeyObject): string {
  return publicEncrypt(
    { key: publicKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' },
    data,
  ).toString('base64')
}

export function createSymmetricKey(): SymmetricKey {
  return { key: randomBytes(32), iv: randomBytes(16) }
}

export function aesEncrypt(data: Uint8Array, { key, iv }: SymmetricKey): Buffer {
  const cipher = createCipheriv(CIPHER, key, iv)
  return Buffer.concat([cipher.update(data), cipher.final()])
}

/** Throws when the padding is wrong. */
export function aesDecrypt(data: Uint8Array, { key, iv }: SymmetricKey): Buffer {
  const decipher = createDecipheriv(CIPHER, key, iv)
  return Buffer.concat([decipher.update(data), decipher.final()])
}
