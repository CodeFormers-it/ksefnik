# Changelog

## [0.6.0] - 2026-12-27

### Breaking changes

- **Node.js 22.12 or newer is required**, and schemas exported by `@ksefnik/shared` are Zod 4 schemas.
- **Databases created by earlier versions are refused**, because they contain wrong issue dates and currencies. Use a new file and synchronise again.

MCP server:

- **It no longer falls back to the simulator when the token is missing.** It stops with an error instead. Set `KSEF_SIMULATOR=1` if you want the simulator.
- **Tools take file paths instead of file contents**: `import-bank` takes `filePaths`, `send-invoice` and `validate-invoice` take `filePath` (an FA XML file, not JSON). Files outside `KSEFNIK_DIRS` are refused; without this setting only the directory the server was started in is allowed. Existing files are never overwritten.
- **`send-invoice` is off by default.** With `KSEFNIK_SEND=approve` it only asks the owner, who confirms with a PIN.
- **Hidden files are out of reach** of the tools: anything whose name starts with a dot, the database, and the files with the token, certificate and key.
- **Renamed parameters**: `nip` is `counterpartyNip` in `sync-invoices`, `from` and `to` are `dateFrom` and `dateTo` in `query-invoices`. `confirm-match` takes `ksefReference` and `transactionId` instead of `matchId`. `get-upo` takes `ksefReference` and `sessionReference`. Unknown parameters are an error.
- **Results have a new shape**: amounts are decimal strings in the invoice currency, and lists are cut at 200 rows with the full count given.

Command line:

- **`--token` is gone**, because arguments end up in the shell history. Use `--token-file`, `KSEF_TOKEN_FILE` or `KSEF_TOKEN`.
- **`--adapter simulator` and `KSEFNIK_ADAPTER` are replaced by `--simulator` and `KSEF_SIMULATOR=1`.** `--public-key`, `--debug` and the `KSEFNIK_PUBLIC_KEY_*` variables are gone.
- `ksefnik bank import <file>` is now `ksefnik bank <files...>`.
- `ksefnik validate` reads FA XML files instead of JSON.
- `ksefnik reconcile` fetches the invoices itself and needs `--from` and `--to`.
- Output is a table by default. Add `--format json` in scripts. `send` always prints JSON, `validate` always prints text.

Library:

- `bank.importFromString()` is replaced by `bank.import()`, which takes the bytes of the file and returns `transactions`, `statements`, `added` and `updated`. `importBankStatement` and `importBankStatementFromString` are replaced by `readBankStatements` and `parseBankStatements`.
- `Invoice.currency` can be any currency and `grossAmount` can be negative for corrections. Check the currency before you add amounts up.
- `getUpo` needs the `sessionReference` returned by `send`.
- `pageSize` and `pageOffset` are gone from the fetch options: a fetch always returns the whole range.
- `token`, `storage`, `sqlitePath` and `plugins` are gone from the `createKsefnik` configuration. Pass credentials to `createHttpAdapter` and a storage object as `storage`.
- Own implementations of `KsefAdapter`, `KsefClient`, `Storage` and `BankStatementParser` need changes: the interfaces have new methods and return types.
- `createMcpServer` takes `{ ksef, files, approval }`. The functions of single tools are no longer exported.
- `@ksefnik/http` no longer exports `parseInvoiceXml` (use `parseFaXml` from `@ksefnik/core`), `fetchUpoXml`, `fetchInvoiceStatus` and `upoStatusFromCode`. Its error classes take their details as one object.

### Added

- **Month closing report**: payments without an invoice, unpaid invoices, days without a statement and transfers without the KSeF number required since 1 January 2027. Available as `ksefnik month`, `month-report` and `reconciliation.month()`.
- **Sending invoices and downloading the UPO.** Rejected invoices, duplicates and sendings with an unknown result are reported as separate errors.
- **Approval by the owner** for invoices sent by an AI agent: a local page describes the invoice in plain Polish and asks for a PIN. No answer within 15 minutes means no. `ksefnik stop` blocks all sending, and every decision is logged.
- **`beforeUpload`** in `invoices.send()`: called right before the document leaves, and an error thrown there cancels the sending.
- **Login with a KSeF certificate** as an alternative to a token.
- **CAMT.052 and CAMT.053 statements.**
- **Transfer files for the bank** (MultiCash PLI, Elixir-0) with KSeF numbers in the titles, also for split payment. Accounts are checked against the white list of VAT payers, and invoices that look paid, were corrected or are already in an earlier file are refused. Agents use `prepare-payments`; only a person can override a refusal, with `ksefnik pay` and its options `--accept-unlisted` and `--again`.
- **Saving invoices as PDF**, with `--save-dir` and `--pdf` or in `sync-invoices`.
- **Better matching**: collective KSeF identifiers, one transfer for several invoices, and sales told apart from costs. Decisions made with `confirm-match` are remembered.
- **Long date ranges**: a range can be longer than the 100 days KSeF allows in one query, and more than 10,000 invoices are fetched in parts.
- New MCP tools `get-invoice`, `list-transactions`, `month-report`, `prepare-payments` and `send-status`, and new commands `month`, `pay`, `upo`, `stop`, `resume` and `approval set-pin`.
- `KSEFNIK_DB` and `--db` keep the data in a SQLite file between runs.

### Fixed

- **Wrong invoice dates.** The issue date was the day KSeF accepted the invoice. It is now the date on the invoice.
- **Wrong currencies.** Every invoice was reported in PLN, whatever its currency.
- **Silently missing XML.** When the download of a document failed, the invoice was returned without it. Now the whole call fails.
- **Only the first page of results was returned** when a query matched more than 100 invoices.
- **Days were counted in UTC**, so invoices accepted around midnight in Poland could fall on the wrong day.
- **The NIP filter was ignored** when fetching invoices.
- **Sessions that stayed expired.** A long-running program could not log in again after its session ended.
- **Unreadable MT940 descriptions from ING and Santander.** Titles, names and accounts are now separate fields, and KSeF numbers broken across lines are put back together.
- **Broken Polish letters** in files encoded in CP852, Windows-1250 and ISO 8859-2.
- **Duplicates after a second import** of the same statement or a second fetch of the same invoices.
- **Unreadable amounts and dates in CSV files** stop the import instead of producing wrong transactions.
- `ksefnik send` and `ksefnik reconcile` never connected to KSeF, so they could not work.
- `minConfidence` and `enabledPasses` in the configuration had no effect.

## [0.1.0] - 2026-04-12

### Added

- **`@ksefnik/http` uses generated types from the live KSeF 2.0 OpenAPI contract.** `openapi-typescript` pulls `https://api.ksef.mf.gov.pl/docs/v2/openapi.json` into `src/generated/ksef-api.ts` (253 schemas, 59 paths). `session.ts`, `invoices.ts`, and `public-key.ts` now reference the generated types via `src/generated/index.ts` as single source of truth - breaking contract changes will be caught at compile time instead of silently in production. Regenerate with `pnpm --filter @ksefnik/http generate`. Runtime stays hand-written (HTTP layer, auth flow, retry, error mapping).
- **`isTruncated` handling in `fetchInvoices`** - when the metadata query hits the 10000-record technical limit, a typed `KsefApiError` with `detailCode: 'QUERY_TRUNCATED'` is thrown instead of silently returning a partial result. Callers must narrow the `dateRange` and retry.
- **`withHttpRetry`** - rate-limit aware retry wrapper replacing `withRetry` from core for HTTP calls. Honours `Retry-After` header on 429 (clamped to `maxRetryAfterMs: 30s`), exponential backoff for 5xx, no retry for other 4xx. Prevents retry storms on the `/invoices/query/metadata` limit of 8 req/s + 16 req/min.

### Fixed

- **Data loss in `fetchInvoices` pagination.** Previous termination condition `items.length < pageSize` broke the loop when a page was exactly `pageSize` with `hasMore: true`, silently dropping the remainder. Now only `hasMore === false` (or `isTruncated === true`) terminates.
- **Contract alignment discrepancies** found by comparing against live production OpenAPI:
  - `contextIdentifier.type: "nip"` → `"Nip"` (PascalCase, enum strict)
  - Challenge response: parse `timestampMs: integer` directly instead of converting from ISO `timestamp` string (cleaner, eliminates timezone parsing)
  - `RedeemedTokens` / `TokenInfo`: parse `validUntil: string` (ISO date-time) for real token expiry instead of falling back to 15-min default (`exp` field never existed in the spec)

### Changed

- **`@ksefnik/http`** - production HTTP client for KSeF 2.0 (`api.ksef.mf.gov.pl`). Implements the `KsefClient` interface from `@ksefnik/core` against the real MF endpoints. **Verified end-to-end against real `api.ksef.mf.gov.pl/v2`** (CodeFormers NIP, 10 real cost invoices retrieved 2026-04-11).
  - Full auth flow: `POST /auth/challenge` → RSA-OAEP-SHA256 encrypted `{token}|{timestampMs}` (ISO→ms conversion) → `POST /auth/ksef-token` → polling `GET /auth/{referenceNumber}` until `status.code === 200` (OCSP verification) → `POST /auth/token/redeem` → `Authorization: Bearer <accessToken>` + transparent `POST /auth/token/refresh`.
  - **Auto-fetch** of the MF RSA public key from `GET /security/public-key-certificates` (X.509 certificate wrapped as `-----BEGIN CERTIFICATE-----`); cached per client instance. `publicKeyPem` is now optional in both `KsefHttpClient` and `createHttpAdapter`.
  - Invoice retrieval: `POST /invoices/query/metadata` with the **flat** KSeF 2.0 body (`subjectType: "Subject2"`, `dateRange.dateType`, `from`, `to`). Paginated via `hasMore` / `pageOffset`. The response already includes `seller`, `buyer`, `grossAmount`, `currency`, so per-invoice XML fetch is **skipped by default** - opt-in via `params.includeXml`.
  - FA(2)/FA(3) XML parser extracts `invoiceNumber`, `sellerNip`, `buyerNip`, `grossAmountGrosze` (integer, in grosze), and `currency` (used only when `includeXml` is enabled).
  - `createHttpAdapter({ nip, token, environment })` helper that wraps `KsefAdapterImpl` from core. `publicKeyPem` optional.
  - Domain error classes: `KsefApiError`, `KsefAuthError`, `KsefRateLimitError` (with `retryAfter` from `Retry-After` header).
  - Crypto uses `node:crypto.createPublicKey` + `publicEncrypt` (accepts both SPKI PEM and full X.509 CERTIFICATE PEM).
  - Path traversal guard for all URL-interpolated references (`/auth/{ref}`, `/invoices/ksef/{ksefNumber}`, `/auth/sessions/{ref}`).
  - Smoke test scripts (`packages/http/scripts/smoke-test.mjs`, `env-probe.mjs`) for manual verification against `api-test` / `api-demo` / `api.ksef.mf.gov.pl`.
- **CLI flag `--adapter http|simulator`** (default `http`) plus `--public-key <pathOrPem>` for wiring the HTTP client from the command line. Env vars: `KSEFNIK_ADAPTER`, `KSEFNIK_PUBLIC_KEY_PEM`, `KSEFNIK_PUBLIC_KEY_PATH`.
- **`KsefAdapter.initSession?() / closeSession?()`** optional hooks in `@ksefnik/shared` so the facade and CLI can prime and tear down sessions for stateful adapters without breaking existing (simulator) consumers.

### Changed

- `ksefnik fetch` now uses the HTTP adapter by default. Pass `--adapter simulator` for the offline mock.
- `ksefnik mcp` initializes the HTTP adapter from env vars (`KSEFNIK_NIP`, `KSEFNIK_TOKEN`, `KSEFNIK_ENV`, `KSEFNIK_PUBLIC_KEY_PATH`) and calls `initSession()` before accepting MCP tool invocations.

### Not in this release

- `sendInvoice` and `getUpo` in `@ksefnik/http` throw `Error('not implemented in HTTP client MVP')` - planned for v0.2.
- Async export flow (`/invoices/exports`) - planned for v0.2.
- Multi-tenant MCP server (one instance handling multiple NIPs) - v0.2 (current release uses one MCP server per NIP via separate `.mcp.json` entries).
