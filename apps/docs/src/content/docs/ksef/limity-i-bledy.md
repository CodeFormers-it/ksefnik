---
title: Limity, ponawianie i błędy
description: Limity zapytań KSeF, zasady czekania oraz klasy i kody błędów.
sidebar:
  order: 2
---

## Limity KSeF

KSeF liczy zapytania dla pary firma i adres IP. Klient pilnuje tych samych limitów i czeka, zanim je przekroczy.

| Co | Na sekundę | Na minutę | Na godzinę |
| --- | --- | --- | --- |
| Lista faktur bez XML (strona do 250 pozycji) | 8 | 16 | 20 |
| Eksport z XML (paczka do 10 000 faktur) | 8 | 16 | 20 |
| Status eksportu | 10 | 60 | 600 |
| XML jednej faktury | 8 | 16 | 64 |
| Otwarcie sesji wysyłki | 10 | 30 | 120 |
| Wysłanie faktury | 10 | 30 | 180 |
| Zamknięcie sesji wysyłki | 20 | 60 | 240 |
| Status wysłanej faktury | 30 | 120 | 1200 |
| UPO | 10 | 120 | 1200 |

Wartości są w stałej `RATE_LIMITS` z `@ksefnik/http`. Wnioski na co dzień:

- XML wielu faktur pobieraj eksportem (`includeXml: true`), a nie po jednej.
- Każde `ksefnik month` bez `--offline` i każde `ksefnik reconcile` to co najmniej dwa eksporty: sprzedaż i koszty.
- Licznik żyje w jednym procesie. Kilka uruchomień CLI lub kilka procesów dla tej samej firmy nie wie o sobie nawzajem.

## Czekanie i ponawianie

| Sytuacja | Co robi klient |
| --- | --- |
| Limit zwolni się w ciągu 60 s | Czeka i wysyła |
| Limit zwolni się później | Od razu `KsefRateLimitError` z polem `retryAfter` w sekundach |
| Odpowiedź 429 | Czeka tyle, ile każe KSeF, według tych samych zasad |
| Błąd sieci, przekroczony czas, odpowiedź 5xx | Ponawia, razem 3 próby, przerwa 1 s, potem 2 s |
| Wysłanie dokumentu faktury | Nie ponawia po błędzie sieci. Zobacz [niepewny wynik](/ksef/wysylka-i-upo/) |
| Inne odpowiedzi 4xx | Błąd bez ponawiania |

Granice zmienisz opcją `retry` [klienta](/ksef/logowanie/): `maxAttempts`, `baseDelayMs`, `maxDelayMs`, `maxRetryAfterMs`.

## Klasy błędów KSeF

Eksportuje je `@ksefnik/http`. Wszystkie dziedziczą po `KsefApiError`, a ta po `KsefnikError` z `@ksefnik/shared`.

| Klasa | Kiedy | Dodatkowe pola |
| --- | --- | --- |
| `KsefApiError` | Każdy inny błąd KSeF lub połączenia | `statusCode`, `requestId`, `detailCode`, `context` |
| `KsefAuthError` | Nieudane logowanie, koniec sesji, brak uprawnienia | jak wyżej |
| `KsefRateLimitError` | Wyczerpany limit | `retryAfter` |
| `KsefInvoiceRejectedError` | KSeF odrzucił fakturę | `sessionReference`, `invoiceReference`, `originalKsefNumber`, `originalSessionReference` |
| `KsefSendUncertainError` | Nie wiadomo, czy KSeF ma fakturę | `sessionReference`, `invoiceHash`, `invoiceReference` |

`requestId` podaj w zgłoszeniu do pomocy KSeF.

```ts
import { createKsefnik } from '@ksefnik/core'
import { createHttpAdapter, KsefApiError, KsefAuthError, KsefRateLimitError } from '@ksefnik/http'

const nip = '5213456784'
const environment = 'test'
const adapter = createHttpAdapter({ nip, environment, token: process.env.KSEF_TOKEN! })
const ksef = createKsefnik({ config: { nip, environment }, adapter })

try {
  await ksef.invoices.fetch({ from: '2026-12-01', to: '2026-12-31', includeXml: true })
} catch (error) {
  if (error instanceof KsefRateLimitError) console.error(`Spróbuj za ${error.retryAfter} s`)
  else if (error instanceof KsefAuthError) console.error(`Logowanie: ${error.message}`)
  else if (error instanceof KsefApiError) console.error(error.detailCode, error.requestId)
  else throw error
}
```

## Kody w `detailCode`

Cyfry to kod z KSeF, na przykład `440` (duplikat faktury). Wielkie litery to kod klienta:

| Kod | Znaczenie |
| --- | --- |
| `NETWORK`, `TIMEOUT` | Brak połączenia, przekroczony czas |
| `RATE_LIMIT` | Wyczerpany limit |
| `INVALID_CREDENTIALS`, `INVALID_CERTIFICATE` | Brak lub nadmiar danych logowania, zły certyfikat, klucz albo hasło |
| `LOGIN_TIMEOUT`, `UNKNOWN_SESSION` | Logowanie trwało za długo, sesja nie istnieje |
| `NO_PUBLIC_KEY` | KSeF nie publikuje ważnego klucza. Sprawdź zegar systemowy |
| `INVALID_DATE_RANGE` | Błędna data, godzina bez strefy albo koniec przed początkiem |
| `QUERY_TRUNCATED` | Jedna data ma więcej faktur, niż KSeF zwraca. Użyj `Invoicing` albo zawęź zakres |
| `EXPORT_TIMEOUT`, `EXPORT_TOO_LARGE` | Eksport trwał za długo albo przekracza 1 GB. Zawęź zakres |
| `INTEGRITY` | Dokument lub paczka nie zgadza się ze skrótem, rozmiarem albo liczbą faktur |
| `INVALID_METADATA`, `INVALID_RESPONSE` | Niepełna lub nieczytelna odpowiedź KSeF |
| `UNEXPECTED_REDIRECT`, `UNTRUSTED_URL` | Odpowiedź kieruje na inny serwer |
| `UNSUPPORTED_INVOICE` | Tego dokumentu nie można wysłać |
| `SEND_UNCERTAIN` | Niepewny wynik wysyłki |

## Pozostałe błędy

Błędy spoza klienta KSeF to `KsefnikError` z polem `code`. Szczegóły są w `context`.

| `code` | Klasa lub źródło |
| --- | --- |
| `KSEF_API_ERROR` | `KsefApiError` i klasy z tabeli wyżej |
| `BANK_FORMAT_UNSUPPORTED` | `UnsupportedBankFormatError`, nierozpoznany plik wyciągu |
| `BANK_PARSE_ERROR` | `BankParseError`, błąd w treści wyciągu |
| `RECONCILIATION_ERROR` | `ReconciliationError`, błąd we własnym przebiegu |
| `PAYMENT_PACKAGE_INVALID` | `PaymentPackageError`, lista w polu `problems` |
| `WHITELIST_INPUT`, `WHITELIST_UNAVAILABLE`, `WHITELIST_ERROR` | `checkWhitelist` |
| `STORAGE_VERSION` | Baza z ksefnika 0.5 lub starszego albo z nowszej wersji |
| `STORAGE_OWNER` | Baza należy do firmy o innym NIP-ie |
| `NO_ADAPTER`, `INVOICE_UNKNOWN`, `INVALID_MONTH` | `createKsefnik` |

Czytanie XML faktury (`parseFaXml`, `invoiceFromFaXml`) zgłasza zwykły `Error`.
