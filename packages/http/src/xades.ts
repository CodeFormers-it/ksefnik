import { X509Certificate, createPrivateKey, sign, verify, type KeyObject } from 'node:crypto'
import type { KsefCertificateCredentials } from '@ksefnik/core'
import { SignedXml, type SignatureAlgorithm } from 'xml-crypto'
import { sha256Base64 } from './crypto.js'
import { KsefAuthError } from './errors.js'

const SHA256 = 'http://www.w3.org/2001/04/xmlenc#sha256'
const RSA_SHA256 = 'http://www.w3.org/2001/04/xmldsig-more#rsa-sha256'
const ECDSA_SHA256 = 'http://www.w3.org/2001/04/xmldsig-more#ecdsa-sha256'
const ENVELOPED = 'http://www.w3.org/2000/09/xmldsig#enveloped-signature'
const EXCLUSIVE_C14N = 'http://www.w3.org/2001/10/xml-exc-c14n#'
const XADES = 'http://uri.etsi.org/01903/v1.3.2#'
const SIGNED_PROPERTIES = 'http://uri.etsi.org/01903#SignedProperties'
const AUTH_TOKEN_REQUEST = 'http://ksef.mf.gov.pl/auth/token/2.0'

export interface SigningCredentials {
  certificate: X509Certificate
  privateKey: KeyObject
  algorithm: typeof RSA_SHA256 | typeof ECDSA_SHA256
}

/** XML signatures carry ECDSA as `R || S`, while OpenSSL defaults to DER. */
export class EcdsaSha256 implements SignatureAlgorithm {
  getAlgorithmName(): string {
    return ECDSA_SHA256
  }

  getSignature(signedInfo: string, privateKey: KeyObject): string {
    return sign('sha256', Buffer.from(signedInfo), {
      key: privateKey,
      dsaEncoding: 'ieee-p1363',
    }).toString('base64')
  }

  verifySignature(material: string, key: KeyObject, signatureValue: string): boolean {
    return verify(
      'sha256',
      Buffer.from(material),
      { key, dsaEncoding: 'ieee-p1363' },
      Buffer.from(signatureValue, 'base64'),
    )
  }
}

function invalid(message: string, cause?: unknown): KsefAuthError {
  return new KsefAuthError(message, { detailCode: 'INVALID_CERTIFICATE', cause })
}

function signatureAlgorithm(key: KeyObject): SigningCredentials['algorithm'] {
  const { modulusLength = 0, namedCurve } = key.asymmetricKeyDetails ?? {}
  if (key.asymmetricKeyType === 'rsa' && modulusLength >= 2048) return RSA_SHA256
  if (key.asymmetricKeyType === 'ec' && namedCurve === 'prime256v1') return ECDSA_SHA256
  throw invalid('KSeF login needs an RSA key of at least 2048 bits or an EC key on P-256')
}

/** Reads the PEM pair. Mistakes in it are reported here, not as a refused login. */
export function readCredentials(credentials: KsefCertificateCredentials): SigningCredentials {
  let certificate: X509Certificate
  let privateKey: KeyObject
  try {
    certificate = new X509Certificate(credentials.certificatePem)
  } catch (cause) {
    throw invalid('Cannot read the KSeF certificate: expected PEM', cause)
  }
  try {
    privateKey = createPrivateKey({
      key: credentials.privateKeyPem,
      passphrase: credentials.passphrase,
    })
  } catch (cause) {
    throw invalid('Cannot read the private key: expected PEM and the right passphrase', cause)
  }
  if (!certificate.checkPrivateKey(privateKey)) {
    throw invalid('The private key does not belong to the KSeF certificate')
  }
  return { certificate, privateKey, algorithm: signatureAlgorithm(privateKey) }
}

function escapeXml(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}

/** RFC 4514 form of the issuer. Node lists its parts from the root, one per line. */
function issuerName(certificate: X509Certificate): string {
  return certificate.issuer
    .split('\n')
    .map((part) => part.replaceAll(' + ', '+'))
    .reverse()
    .join(',')
}

function qualifyingProperties(certificate: X509Certificate, signingTime: string): string {
  return (
    `<xades:QualifyingProperties xmlns:xades="${XADES}" Target="#Signature">` +
    '<xades:SignedProperties Id="SignedProperties"><xades:SignedSignatureProperties>' +
    `<xades:SigningTime>${escapeXml(signingTime)}</xades:SigningTime>` +
    '<xades:SigningCertificate><xades:Cert><xades:CertDigest>' +
    `<ds:DigestMethod Algorithm="${SHA256}"/>` +
    `<ds:DigestValue>${sha256Base64(certificate.raw)}</ds:DigestValue>` +
    '</xades:CertDigest><xades:IssuerSerial>' +
    `<ds:X509IssuerName>${escapeXml(issuerName(certificate))}</ds:X509IssuerName>` +
    `<ds:X509SerialNumber>${BigInt(`0x${certificate.serialNumber}`)}</ds:X509SerialNumber>` +
    '</xades:IssuerSerial></xades:Cert></xades:SigningCertificate>' +
    '</xades:SignedSignatureProperties></xades:SignedProperties></xades:QualifyingProperties>'
  )
}

/** Login request for the NIP context, signed with an enveloped XAdES-BES signature. */
export function signAuthTokenRequest(
  request: { challenge: string; nip: string; signingTime: string },
  { certificate, privateKey, algorithm }: SigningCredentials,
): string {
  const xml =
    `<AuthTokenRequest xmlns="${AUTH_TOKEN_REQUEST}">` +
    `<Challenge>${escapeXml(request.challenge)}</Challenge>` +
    `<ContextIdentifier><Nip>${escapeXml(request.nip)}</Nip></ContextIdentifier>` +
    '<SubjectIdentifierType>certificateSubject</SubjectIdentifierType>' +
    '</AuthTokenRequest>'

  const signature = new SignedXml({
    privateKey,
    publicCert: certificate.toString(),
    signatureAlgorithm: algorithm,
    canonicalizationAlgorithm: EXCLUSIVE_C14N,
    objects: [{ content: qualifyingProperties(certificate, request.signingTime) }],
  })
  signature.SignatureAlgorithms[ECDSA_SHA256] = EcdsaSha256
  signature.addReference({
    xpath: '/*',
    isEmptyUri: true,
    transforms: [ENVELOPED, EXCLUSIVE_C14N],
    digestAlgorithm: SHA256,
  })
  signature.addReference({
    xpath: `//*[local-name(.)='SignedProperties' and namespace-uri(.)='${XADES}']`,
    type: SIGNED_PROPERTIES,
    transforms: [EXCLUSIVE_C14N],
    digestAlgorithm: SHA256,
  })
  signature.computeSignature(xml, { prefix: 'ds', attrs: { Id: 'Signature' } })
  return signature.getSignedXml()
}
