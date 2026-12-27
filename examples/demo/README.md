# Ksefnik demo

Closing report of one month from invented invoices and an invented bank statement. It needs no
token and makes no network calls: the KSeF simulator serves the invoices.

## Run

From the root of the repository:

```bash
pnpm install
pnpm build
pnpm --filter @ksefnik/demo start
```

## What it does

1. Puts four invoices into the KSeF simulator: three costs and one sale.
2. Fetches them and imports [wyciag.sta](wyciag.sta), an MT940 statement with five transactions.
3. Prints the report for January 2027: days without a statement, a card payment without an invoice,
   an unpaid invoice and a transfer without the KSeF number that is required since 2027-01-01.
4. Lists the matches with their confidence and the reason for each of them.

Change the statement or the invoices in [index.ts](index.ts) and run it again to see how the report
changes.
