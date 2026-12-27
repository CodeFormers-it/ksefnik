import { KsefAdapterImpl, type KsefCertificateCredentials } from '@ksefnik/core'
import type { KsefAdapter } from '@ksefnik/shared'
import { KsefHttpClient, type KsefHttpClientOptions } from './client.js'
import type { KsefEnvironment } from './endpoints.js'

export interface CreateHttpAdapterOpts {
  nip: string
  environment: KsefEnvironment
  /** KSeF token. Give either this or `certificate`. */
  token?: string
  /** KSeF certificate of type 1 (authentication) with its private key. */
  certificate?: KsefCertificateCredentials
  /** See `KsefHttpClientOptions.publicKeyPem`. */
  publicKeyPem?: string
  client?: Partial<Omit<KsefHttpClientOptions, 'environment' | 'publicKeyPem'>>
}

export function createHttpAdapter(opts: CreateHttpAdapterOpts): KsefAdapter {
  const { nip, environment, token, certificate, publicKeyPem } = opts
  if (!nip) throw new Error('createHttpAdapter: nip is required')
  if (Boolean(token) === Boolean(certificate)) {
    throw new Error('createHttpAdapter: exactly one of token and certificate is required')
  }
  return new KsefAdapterImpl(new KsefHttpClient({ ...opts.client, environment, publicKeyPem }), {
    nip,
    environment,
    token,
    certificate,
  })
}
