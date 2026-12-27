---
title: Narzędzia MCP
description: Wszystkie narzędzia serwera MCP, ich parametry i wyniki.
sidebar:
  order: 2
---

Zasady wspólne:

- Nieznany lub błędnie nazwany parametr jest błędem, a nie pominiętym filtrem.
- Kwoty to tekst dziesiętny z kropką, na przykład `"1230.00"`. Daty to `YYYY-MM-DD`.
- Listy mają pola `count`, `items` i `truncated`. Zwracanych jest najwyżej 200 pozycji, `count` podaje pełną liczbę.
- Parametr bez dopisku „wymagany” jest opcjonalny.

## Faktury

### sync-invoices

Pobiera z KSeF faktury razem z XML i zapisuje je w bazie. Brak któregokolwiek dokumentu jest błędem.

| Parametr | Znaczenie |
| --- | --- |
| `dateFrom`, `dateTo` | Wymagane. Pierwszy i ostatni dzień |
| `subject` | `cost` (domyślnie, otrzymane) albo `sales` (wystawione) |
| `dateType` | `Invoicing` (domyślnie), `Issue` albo `PermanentStorage`. [Różnice](/przewodniki/pobieranie-faktur/) |
| `counterpartyNip` | NIP drugiej strony |
| `saveDir` | Katalog, do którego zapisać pliki XML |
| `pdf` | `true` zapisuje też PDF. Wymaga `saveDir` |

Wynik: `subject`, `totals` (sumy brutto w każdej walucie), lista faktur i `saved` z liczbą zapisanych plików. `onlyMetadataRead` wymienia dokumenty, których treści nie udało się odczytać. Mają numer, strony i kwoty, ale nie mają terminu, rachunku ani pozycji.

### query-invoices

Szuka w fakturach pobranych wcześniej. Nie łączy się z KSeF.

| Parametr | Znaczenie |
| --- | --- |
| `dateFrom`, `dateTo` | Data wystawienia |
| `nip` | Sprzedawca lub nabywca |
| `invoiceNumber`, `ksefReference` | Dokładny numer |

Wynik: `totals` i lista faktur.

### get-invoice

Pełna treść jednej faktury: pozycje, VAT, termin, rachunek, podzielona płatność.

| Parametr | Znaczenie |
| --- | --- |
| `ksefReference` | Wymagany. Faktura musi być w bazie. Brakujący XML zostanie pobrany z KSeF |

### validate-invoice

Sprawdza lokalny plik FA(2) lub FA(3) [regułami](/referencja/walidacja/).

| Parametr | Znaczenie |
| --- | --- |
| `filePath` | Wymagany. Plik XML |

Wynik: `valid`, `errors` i opis faktury.

## Wyciągi

### import-bank

| Parametr | Znaczenie |
| --- | --- |
| `filePaths` | Wymagany. Od 1 do 50 [plików wyciągów](/bank/formaty/), każdy do 20 MB |

Wynik dla każdego pliku: `newTransactions`, `alreadyImported` i `statements` z rachunkiem, okresem, saldami i ostrzeżeniami.

### list-transactions

| Parametr | Znaczenie |
| --- | --- |
| `dateFrom`, `dateTo` | Data księgowania |
| `account` | Własny rachunek, 26 cyfr |
| `minAmount`, `maxAmount` | Tekst dziesiętny, na przykład `"-500.00"`. Wydatki są ujemne |
| `text` | Fragment tytułu lub nazwy kontrahenta |

Wynik: lista operacji z identyfikatorem potrzebnym w `confirm-match`.

## Uzgadnianie

### month-report

| Parametr | Znaczenie |
| --- | --- |
| `month` | Wymagany, `YYYY-MM` |

Wynik to raport opisany w [zamknięciu miesiąca](/przewodniki/zamkniecie-miesiaca/). Narzędzie nie pobiera faktur ani wyciągów, najpierw użyj `sync-invoices` i `import-bank`.

### reconcile

Dopasowuje zapisane faktury do operacji. Do zamknięcia miesiąca lepszy jest `month-report`.

| Parametr | Znaczenie |
| --- | --- |
| `dateFrom`, `dateTo` | Zakres dat wystawienia i księgowania |

Wynik: `reportId`, lista `matched` z pewnością i powodami oraz liczba faktur i operacji bez pary.

### get-unmatched

| Parametr | Znaczenie |
| --- | --- |
| `reportId` | Raport z `reconcile`. Domyślnie ostatni |

Wynik: listy `invoices` i `transactions` bez pary.

### confirm-match

Zapisuje decyzję człowieka. Agent ma o nią zapytać, a nie zgadywać.

| Parametr | Znaczenie |
| --- | --- |
| `ksefReference` | Wymagany |
| `transactionId` | Wymagany |
| `confirmed` | Wymagany. `true` łączy parę, `false` wyklucza ją na stałe |

## Płatności

### prepare-payments

Zapisuje plik przelewów do podpisania w banku. Zasady i powody odmowy: [numer KSeF w przelewach](/przewodniki/platnosci-2027/).

| Parametr | Znaczenie |
| --- | --- |
| `ksefReferences` | Wymagany. Od 1 do 100 faktur kosztowych |
| `fromAccount` | Wymagany. Własny rachunek, 26 cyfr |
| `senderName` | Wymagany. Nazwa firmy w przelewie |
| `date` | Wymagany. Data wykonania |
| `filePath` | Wymagany. Nowy plik `.pli` albo `.txt` |
| `encoding` | `cp852` (domyślnie) albo `windows-1250` |

Wynik: `filePath`, `total`, `payments` z rachunkiem i identyfikatorem zapytania do białej listy oraz `warnings`.

## Wysyłka

`send-invoice` i `send-status` istnieją tylko wtedy, gdy `KSEFNIK_SEND` ma wartość `approve`. Przebieg opisuje [przewodnik](/przewodniki/wysylka-faktury/).

### send-invoice

Tworzy prośbę do właściciela. Niczego nie wysyła.

| Parametr | Znaczenie |
| --- | --- |
| `filePath` | Wymagany. Plik FA(3) |

Wynik: `approvalId`, `status`, `expiresAt`, opis faktury, ostrzeżenia, `approvalUrl` i `ownerNotified`.

### send-status

| Parametr | Znaczenie |
| --- | --- |
| `approvalId` | Wymagany |
| `waitSeconds` | Ile sekund czekać na decyzję, od 0 do 50. Domyślnie 0 |

Wynik: jak wyżej, a po wysłaniu `result` z numerem KSeF i `sessionReference`.

### get-upo

| Parametr | Znaczenie |
| --- | --- |
| `ksefReference`, `sessionReference` | Wymagane. Oba pochodzą z wyniku `send-status` |
| `filePath` | Nowy plik `.xml`, do którego zapisać UPO |

Wynik: `status`. Przy `confirmed` także `filePath` albo treść w `upoXml`.
