---
title: Typy i kwoty
description: Kwoty w groszach oraz pola faktury, operacji bankowej, dopasowania i raportu.
sidebar:
  order: 2
---

## Kwoty

W bibliotece i w wynikach `--format json` kwota to liczba całkowita w setnych częściach waluty: `123000` to 1 230,00 zł. Nie ma ułamków, więc nie ma błędów zaokrągleń.

| Gdzie | Zapis |
| --- | --- |
| Biblioteka, SQLite, `--format json` | `123000` |
| Narzędzia MCP | `"1230.00"` |
| Tabele CLI, strona zgody | `1 230,00 PLN` |

W operacjach bankowych kwota ujemna to wydatek. Kwota faktury jest ujemna tylko dla korekt zmniejszających.

```ts
import { formatMinorUnits } from '@ksefnik/core'

formatMinorUnits(123000) // '1 230,00'
```

## Daty

Daty dni to tekst `YYYY-MM-DD`. Chwile (`createdAt`, `ksefAcceptedAt`) to ISO 8601.

## Faktura (`Invoice`)

Zawsze są: `id`, `invoiceNumber`, `sellerNIP`, `grossAmount`, `currency`, `issueDate` i `createdAt`.

| Pole | Skąd | Znaczenie |
| --- | --- | --- |
| `id` | | UUID wyliczony z numeru KSeF, zawsze taki sam dla tej samej faktury |
| `ksefReference` | KSeF | Numer KSeF |
| `issueDate` | KSeF | Data wystawienia z faktury |
| `ksefAcceptedAt` | KSeF | Chwila przyjęcia przez KSeF |
| `invoiceType` | KSeF | Rodzaj, na przykład `Vat`, `Kor`, `Zal`, `Roz` |
| `sellerNIP`, `sellerName`, `buyerNIP`, `buyerName` | KSeF | Strony. `buyerNIP` tylko dla nabywcy z polskim NIP-em |
| `grossAmount`, `netAmount` | KSeF | Kwoty w walucie faktury |
| `vatAmount` | KSeF lub XML | W walucie faktury. Dla walut obcych dopiero po pobraniu XML |
| `dueDate`, `salesDate` | XML | Termin płatności i data sprzedaży |
| `paymentAccount` | XML | Pierwszy rachunek z faktury |
| `splitPayment`, `paid` | XML | Adnotacja o podzielonej płatności, oznaczenie zapłaty |
| `lineItems` | XML | Pozycje |
| `rawXml` | XML | Dokument co do bajta |

Pola z XML są puste, dopóki nie pobierzesz faktury z `includeXml: true` albo przez `getDocument`. Pozostają puste także dla dokumentów, których treści program nie umie odczytać, na przykład PEF i FA_RR. Mają one `rawXml`, ale nie mają `lineItems`.

## Operacja bankowa (`BankTransaction`)

| Pole | Znaczenie |
| --- | --- |
| `id` | UUID wyliczony z treści operacji |
| `date`, `valueDate` | Data księgowania i data waluty |
| `amount`, `currency` | Kwota ze znakiem. Brak waluty oznacza PLN |
| `description` | Tytuł złożony z linii banku |
| `account`, `counterpartyAccount` | Rachunek własny i kontrahenta, 26 cyfr |
| `senderName`, `senderNIP` | Kontrahent przy wpływie |
| `recipientName`, `recipientNIP` | Kontrahent przy wydatku |
| `ksefReferences`, `collectiveIdentifiers`, `splitPayment` | Dane [odczytane z tytułu](/bank/rozpoznawanie/) |
| `bankReference` | Numer nadany przez bank |
| `bank` | Format: `mt940`, `camt`, `mbank`, `ing`, `pko`, `santander`, `other` |
| `raw` | Oryginalny wpis z pliku |

## Dopasowanie (`Match`) i raport uzgadniania

| Pole `Match` | Znaczenie |
| --- | --- |
| `invoiceId`, `transactionId` | Para |
| `transactionIds` | Wszystkie przelewy, gdy fakturę opłacono w ratach |
| `confidence`, `passName`, `reasons` | Pewność od 0 do 100, nazwa przebiegu, powody |
| `confirmed` | `true`, gdy parę potwierdził człowiek |

`ReconciliationReport` zawiera `matched`, `unmatchedInvoices`, `unmatchedTransactions` i `summary` z liczbą dopasowań w każdym przebiegu.

## Sprawdzanie danych

`@ksefnik/shared` eksportuje schematy zod: `InvoiceSchema`, `LineItemSchema`, `BankTransactionSchema`, `SplitPaymentSchema`, `MatchSchema`, `ReconciliationReportSchema` i `nipSchema`.

```ts
import {
  InvoiceSchema,
  isValidKsefNumber,
  isValidNIP,
  isValidNrb,
  normalizeNrb,
} from '@ksefnik/shared'

isValidNIP('5213456784') // true
isValidNrb('61 1090 1014 0000 0712 1981 2874') // true
normalizeNrb('PL61 1090 1014 0000 0712 1981 2874') // '61109010140000071219812874'
isValidKsefNumber('1234563218-20261210-0100A0B1C2D3-CE') // true

const parsed = InvoiceSchema.safeParse({ invoiceNumber: 'FV/12/2026' })
if (!parsed.success) console.log(parsed.error.issues.map((issue) => issue.path.join('.')))
```
