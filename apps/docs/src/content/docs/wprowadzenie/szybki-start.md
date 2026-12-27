---
title: Szybki start
description: Pierwszy raport miesiąca w terminalu, z agentem AI i w kodzie.
sidebar:
  order: 3
---

Zakładamy, że masz Node.js 22.12 lub nowszy i [token KSeF w pliku](/wprowadzenie/instalacja/).

## W terminalu

```bash
npm install -g @ksefnik/cli

export KSEF_NIP=5213456784
export KSEF_ENV=production
export KSEF_TOKEN_FILE=~/.ksefnik/token
export KSEFNIK_DB=~/ksiegowosc/firma.sqlite

ksefnik month 2027-01 --bank wyciagi/*.sta
```

Polecenie wczytuje wyciągi, pobiera z KSeF faktury sprzedaży i kosztów z grudnia, stycznia i lutego, a potem drukuje raport za styczeń. Sąsiednie miesiące są potrzebne, bo faktury często opłaca się miesiąc później. Katalog dla pliku z `KSEFNIK_DB` musi już istnieć.

Fragment wyniku dla zmyślonych danych:

```text
2027-01: 2 cost and 0 sales invoices

Accounts: 1
account                     transactions  missing days
--------------------------  ------------  ------------
61109010140000071219812874  2             none

Payments without an invoice: 1
date        amount      counterparty  title
----------  ----------  ------------  --------------------
2027-01-20  -99,00 PLN  GAMMA SA      abonament za program

Unpaid cost invoices: 1
issued      number     seller           gross       ksef
----------  ---------  ---------------  ----------  -----------------------------------
2027-01-08  FV/3/2027  Beta Sp. z o.o.  492,00 PLN  1234563218-20270108-0100A0B1C2D4-71
```

Komunikaty programu są po angielsku.

## Z agentem AI

1. Dodaj serwer do [konfiguracji klienta MCP](/mcp/konfiguracja/). W `KSEFNIK_DIRS` podaj katalog z wyciągami.
2. Uruchom klienta ponownie.
3. Napisz: „Pobierz faktury sprzedaży i kosztów od grudnia do lutego, wczytaj wyciągi z katalogu 01.2027 i pokaż raport za styczeń”.

Agent użyje narzędzi `sync-invoices`, `import-bank` i `month-report`.

## W kodzie

```bash
npm install @ksefnik/core @ksefnik/http
```

```ts
import { readFileSync } from 'node:fs'
import { createKsefnik, SqliteStorage } from '@ksefnik/core'
import { createHttpAdapter } from '@ksefnik/http'

const nip = '5213456784'
const environment = 'test'

const adapter = createHttpAdapter({ nip, environment, token: process.env.KSEF_TOKEN! })
const storage = new SqliteStorage('firma.sqlite')
const ksef = createKsefnik({ config: { nip, environment }, adapter, storage })

for (const subjectType of ['Subject1', 'Subject2'] as const) {
  await ksef.invoices.fetch({
    from: '2026-12-01',
    to: '2027-02-28',
    subjectType,
    includeXml: true,
  })
}
await ksef.bank.import(readFileSync('wyciag.sta'))

const report = await ksef.reconciliation.month('2027-01')
console.log(`Płatności bez faktury: ${report.paymentsWithoutInvoice.length}`)
console.log(`Nieopłacone faktury kosztowe: ${report.unpaidCosts.length}`)

await adapter.closeSession?.()
storage.close()
```

`Subject1` to faktury wystawione przez firmę, `Subject2` to faktury otrzymane. Kwoty w obiektach są w groszach.

## Co dalej

- [Zamknięcie miesiąca krok po kroku](/przewodniki/zamkniecie-miesiaca/)
- [Numer KSeF w przelewach od 2027 roku](/przewodniki/platnosci-2027/)
- [Jak działa uzgadnianie](/uzgadnianie/jak-dziala/)
