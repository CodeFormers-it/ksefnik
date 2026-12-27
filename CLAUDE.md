# Ksefnik - TypeScript SDK

## Project Overview

Open-source TypeScript SDK for KSeF (Polish National e-Invoice System) reconciliation.
Core value: matching KSeF invoices with bank statement transactions and reporting what is missing to close a month.

**Organization**: CodeFormers-it
**Repo**: CodeFormers-it/ksefnik (public)
**Sister repo**: CodeFormers-it/ksefnik-pro (always private)
**Domain**: ksefnik.pl

## Tech Stack

| Component | Choice |
|-----------|--------|
| Language | TypeScript (strict), ESM only |
| Runtime | Node.js 22.12+ |
| Package Manager | pnpm 9 (workspace monorepo) |
| Validation | Zod 4 |
| Testing | Vitest, msw for the HTTP client |
| KSeF API client | own client in `@ksefnik/http`, types generated from the KSeF OpenAPI contract |
| Certificate login | xml-crypto (XAdES) |
| Invoice XML (FA) | fast-xml-parser |
| MCP SDK | @modelcontextprotocol/sdk |
| CLI | Commander.js, @clack/prompts for the PIN and confirmations |
| Fuzzy matching | fuzzball |
| Bank statements | own parsers: MT940, CAMT.052/053, CSV |
| Invoice PDF | ksef-pdf-generator |
| DB (local) | better-sqlite3 |
| Binary | bun build --compile (`apps/build`) |

## Monorepo Structure

```
packages/
  shared/        @ksefnik/shared    - Zod schemas, types, identifiers, plugin interface
  core/          @ksefnik/core      - facade, FA parser, bank parsers, matching, month report,
                                      storage, white list, Elixir payment file
  http/          @ksefnik/http      - KSeF 2.0 client: login, fetch, export, send, UPO, limits
  simulator/     @ksefnik/simulator - offline KSeF stand-in for tests
  mcp/           @ksefnik/mcp       - MCP server, owner's approval page, settings from env
  cli/           @ksefnik/cli       - `ksefnik` command

apps/
  build/         standalone binary
  docs/          docs.ksefnik.pl (Astro)

examples/demo/   month report on invented data, no network
tests/           integration tests and shared fixtures
```

## Key Conventions

- **pnpm workspace** with `packages/*`, `apps/*` and `examples/*`
- **SDK-first**: matching, parsing and reports live in `@ksefnik/core`. CLI and MCP are thin wrappers.
- **One place for settings**: environment variables are parsed in `packages/mcp/src/runtime/config.ts`; the CLI maps its options onto them.
- **Plugin system**: plugins are loaded with a dynamic `import(name)`; a missing one returns `null`. Core uses only `reconciliationPasses()` of a plugin.
- **No DRM**: zero license validation in runtime, zero phone-home.
- **Zod everywhere**: all domain models (Invoice, BankTransaction, Match) are Zod schemas.
- **Money as integers**: amounts in the minor unit of the currency (1 PLN = 100), never floats. Negative = money out or a correction. MCP tools show decimal strings.
- **Complete or error**: a fetch or an import never returns a silently incomplete result.
- **Stable ids**: ids of invoices and transactions are derived from their content, so repeating a fetch or an import adds nothing.
- **Bank files as bytes**: pass `Uint8Array` to the importer, so that CP852 and Windows-1250 are detected.
- **Adapter pattern**: `KsefAdapter` in `shared` is implemented by `http` (through `KsefAdapterImpl` in `core`) and by `simulator`.
- **Sending needs a person**: over MCP an invoice is sent only after the owner confirms it with a PIN. Never add a tool that skips it.
- **Overrides need a person**: MCP tools refuse a doubtful payment; only `ksefnik pay` in a terminal can override it.
- **One KSeF client per company**: request limits are counted per client instance.
- **No real data**: invented NIPs, names and accounts in tests, docs and examples. Tests never call KSeF.
- **Punctuation**: plain hyphens only, no em or en dashes.
- **.nvmrc**: 22
- **Formatting**: Prettier (no ESLint in root)

## Architecture Principles

- `Ksefnik` facade with namespaces: `invoices`, `bank`, `reconciliation`, `validation`, `plugins`, and direct access to `storage`
- Factory: `createKsefnik()`
- Reconciliation engine: 7 passes (ksef-ref 100, exact 200, invoice-ref 300, fuzzy 400, collective 425, partial 450, proximity 500). Decisions of a person come before all of them.
- Each pass implements `ReconciliationPass` with an `order` number (core: 100-500, plugins: 600+)
- Bank parsers implement `BankStatementParser` (`canParse`, `parse`); the first one that recognises the content is used

## Development Commands

| Command | Description |
|---------|-------------|
| `pnpm build` | Build all packages (needed before `typecheck` and before running the CLI or the demo) |
| `pnpm test` | Run Vitest in watch mode; `pnpm test -- --run` runs once |
| `pnpm typecheck` | Type-check all packages |
| `pnpm format` | Format with Prettier |
| `pnpm --filter @ksefnik/demo start` | Run the demo |
| `pnpm --filter @ksefnik/http generate` | Regenerate the types from the KSeF OpenAPI contract |

## What NOT to do

- Don't add fetch/send KSeF as standalone value - it's commodity
- Don't build a web dashboard - buyer is a developer, not a bookkeeper
- Don't add Google Drive / storage integrations - not our problem
- Don't implement all 87 validation rules - do top 20 max
- Don't use Turborepo yet - overkill for 6 packages
