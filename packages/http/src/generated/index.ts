/**
 * Named aliases of the schemas used by this package. Regenerate `ksef-api.ts`
 * from the live contract with `pnpm --filter @ksefnik/http generate`.
 */
import type { components } from './ksef-api.js'

type Schemas = components['schemas']

export type KsefAuthenticationChallengeResponse = Schemas['AuthenticationChallengeResponse']
export type KsefInitTokenAuthenticationRequest = Schemas['InitTokenAuthenticationRequest']
export type KsefAuthenticationInitResponse = Schemas['AuthenticationInitResponse']
export type KsefAuthenticationStatusResponse = Schemas['AuthenticationOperationStatusResponseRev2']
export type KsefAuthenticationTokensResponse = Schemas['AuthenticationTokensResponse']
export type KsefAuthenticationTokenRefreshResponse = Schemas['AuthenticationTokenRefreshResponse']
export type KsefTokenInfo = Schemas['TokenInfo']

export type KsefPublicKeyCertificate = Schemas['PublicKeyCertificate']
export type KsefPublicKeyCertificateUsage = Schemas['PublicKeyCertificateUsage']
export type KsefEncryptionInfo = Schemas['EncryptionInfo']

export type KsefInvoiceQueryFilters = Schemas['InvoiceQueryFilters']
export type KsefInvoiceMetadata = Schemas['InvoiceMetadata']
export type KsefQueryInvoicesMetadataResponse = Schemas['QueryInvoicesMetadataResponse']
export type KsefInvoiceExportRequest = Schemas['InvoiceExportRequest']
export type KsefExportInvoicesResponse = Schemas['ExportInvoicesResponse']
export type KsefInvoiceExportStatusResponse = Schemas['InvoiceExportStatusResponse']
export type KsefInvoicePackage = Schemas['InvoicePackage']
export type KsefInvoicePackagePart = Schemas['InvoicePackagePart']

export type KsefFormCode = Schemas['FormCode']
export type KsefOpenOnlineSessionRequest = Schemas['OpenOnlineSessionRequest']
export type KsefOpenOnlineSessionResponse = Schemas['OpenOnlineSessionResponse']
export type KsefSendInvoiceRequest = Schemas['SendInvoiceRequest']
export type KsefSendInvoiceResponse = Schemas['SendInvoiceResponse']
export type KsefSessionInvoicesResponse = Schemas['SessionInvoicesResponse']
export type KsefSessionInvoiceStatusResponse = Schemas['SessionInvoiceStatusResponse']

export type KsefExceptionResponse = Schemas['ExceptionResponse']
export type KsefBadRequestProblem = Schemas['BadRequestProblemDetails']
export type KsefForbiddenProblem = Schemas['ForbiddenProblemDetails']
