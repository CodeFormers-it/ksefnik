import { X509Certificate, createHash } from 'node:crypto'
import { SignedXml } from 'xml-crypto'
import { describe, expect, it } from 'vitest'
import { EcdsaSha256, readCredentials, signAuthTokenRequest } from '../xades.js'
import { createCertificate, type CertificateOptions } from './helpers/certificate.js'

const PASSPHRASE = 'correct horse'
const request = {
  challenge: '20260301-CR-461EA5B000-537A6BA15D-D7',
  nip: '5252344078',
  signingTime: '2026-03-01T10:00:00.1234567+00:00',
}

function credentials(options: CertificateOptions) {
  const certificate = createCertificate(options)
  const privateKeyPem = certificate.privateKey.export({
    type: 'pkcs8',
    format: 'pem',
    cipher: 'aes-256-cbc',
    passphrase: PASSPHRASE,
  }) as string
  const { certificatePem } = certificate
  return { certificate, pem: { certificatePem, privateKeyPem, passphrase: PASSPHRASE } }
}

/** Verifies with nothing but the document and the public key, as KSeF does. */
function verifySignature(xml: string, certificatePem: string): string[] {
  const [signature] = /<ds:Signature .*<\/ds:Signature>/s.exec(xml)!
  const verifier = new SignedXml({
    publicCert: new X509Certificate(certificatePem).publicKey,
    getCertFromKeyInfo: () => null,
  })
  verifier.SignatureAlgorithms['http://www.w3.org/2001/04/xmldsig-more#ecdsa-sha256'] = EcdsaSha256
  verifier.loadSignature(signature)
  if (!verifier.checkSignature(xml)) throw new Error('invalid signature')
  return verifier.getSignedReferences()
}

describe.each([
  ['RSA 2048', 'rsa', 'rsa-sha256', 256],
  ['EC P-256', 'ec', 'ecdsa-sha256', 64],
] as const)('signAuthTokenRequest with %s', (_, key, algorithm, signatureBytes) => {
  const { certificate, pem } = credentials({
    key,
    subject: [
      ['2.5.4.6', 'PL'],
      ['2.5.4.10', 'Żółć, Synowie & Co'],
      ['2.5.4.3', 'Test'],
    ],
  })
  const xml = signAuthTokenRequest(request, readCredentials(pem))

  it('produces a signature that verifies over the request and the signed properties', () => {
    const signed = verifySignature(xml, pem.certificatePem)
    expect(signed).toHaveLength(2)
    expect(signed[0]).toBe(
      '<AuthTokenRequest xmlns="http://ksef.mf.gov.pl/auth/token/2.0">' +
        `<Challenge>${request.challenge}</Challenge>` +
        `<ContextIdentifier><Nip>${request.nip}</Nip></ContextIdentifier>` +
        '<SubjectIdentifierType>certificateSubject</SubjectIdentifierType></AuthTokenRequest>',
    )
    expect(signed[1]).toContain(`<xades:SigningTime>${request.signingTime}</xades:SigningTime>`)
    expect(signed[1]).toContain(createHash('sha256').update(certificate.der).digest('base64'))
  })

  it('names the algorithm and uses its XML signature encoding', () => {
    expect(xml).toContain(`Algorithm="http://www.w3.org/2001/04/xmldsig-more#${algorithm}"`)
    expect(xml).toContain('Type="http://uri.etsi.org/01903#SignedProperties"')
    const value = /<ds:SignatureValue>([^<]+)</.exec(xml)![1]!
    expect(Buffer.from(value, 'base64')).toHaveLength(signatureBytes)
  })

  it('identifies the certificate by issuer and decimal serial number', () => {
    expect(xml).toContain(
      '<ds:X509IssuerName>CN=Test,O=Żółć\\, Synowie &amp; Co,C=PL</ds:X509IssuerName>',
    )
    expect(xml).toContain(`<ds:X509SerialNumber>${0x0123456789abcdefn}</ds:X509SerialNumber>`)
  })

  it('does not verify after a change to the request or the signed properties', () => {
    for (const forged of [
      xml.replace(request.nip, '7010002137'),
      xml.replace(request.signingTime, '2027-03-01T10:00:00Z'),
    ]) {
      expect(forged).not.toBe(xml)
      expect(() => verifySignature(forged, pem.certificatePem)).toThrow()
    }
  })
})

describe('readCredentials', () => {
  const { pem } = credentials({ key: 'ec' })

  it.each([
    ['a wrong passphrase', { ...pem, passphrase: 'wrong' }, /passphrase/],
    ['a missing passphrase', { ...pem, passphrase: undefined }, /passphrase/],
    ['something that is not a certificate', { ...pem, certificatePem: 'x' }, /certificate/],
    [
      'a key of another certificate',
      { ...pem, certificatePem: createCertificate({ key: 'ec' }).certificatePem },
      /does not belong/,
    ],
    ['a short RSA key', credentials({ key: 'rsa-1024' }).pem, /2048 bits/],
    ['another curve', credentials({ key: 'ec-p384' }).pem, /P-256/],
  ])('rejects %s without revealing secrets', (_, input, message) => {
    try {
      readCredentials(input)
      expect.unreachable()
    } catch (error) {
      expect(error).toMatchObject({ name: 'KsefAuthError', detailCode: 'INVALID_CERTIFICATE' })
      expect((error as Error).message).toMatch(message)
      expect(String((error as Error).stack)).not.toContain(PASSPHRASE)
    }
  })
})
