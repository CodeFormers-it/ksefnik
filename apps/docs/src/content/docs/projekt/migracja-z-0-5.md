---
title: Migracja z wersji 0.5
description: Zmiany niezgodne wstecz w danych, MCP, CLI i bibliotece.
sidebar:
  order: 1
---

Zacznij od bazy danych, potem popraw konfigurację MCP lub skrypty. Lista dotyczy zmian, które psują działające wcześniej użycie.

## Dane

| Było | Jest | Co zrobić |
| --- | --- | --- |
| Baza SQLite z 0.5 | Nie otwiera się, błąd `STORAGE_VERSION` | Podaj nowy plik, pobierz faktury i wczytaj wyciągi ponownie |
| `issueDate` zawierało datę przyjęcia przez KSeF | Data wystawienia z faktury. Przyjęcie jest w `ksefAcceptedAt` | Popraw raporty, które używały tej daty |
| Waluta zawsze `PLN` | Waluta z faktury | Nie sumuj kwot w różnych walutach |
| Losowe `id` faktury i operacji | `id` wyliczone z treści | Usuń własne obejścia duplikatów |

## Wymagania i ustawienia

| Było | Jest |
| --- | --- |
| Node.js 22 | Node.js 22.12 lub nowszy |
| Serwer MCP bez tokenu działał na symulatorze | Kończy pracę z błędem. Symulator włącza tylko `KSEF_SIMULATOR=1` |
| `KSEFNIK_ADAPTER` | Usunięte. Zamiast wartości `simulator` użyj `KSEF_SIMULATOR=1` |
| `KSEFNIK_PUBLIC_KEY_PEM`, `KSEFNIK_PUBLIC_KEY_PATH` | Usunięte. Klucz jest pobierany z KSeF |
| Token tylko w zmiennej | Zalecany plik i `KSEF_TOKEN_FILE`. `KSEF_TOKEN` i `KSEFNIK_TOKEN` nadal działają |

## Narzędzia MCP

Nieznany parametr jest teraz błędem. Kwoty w wynikach to tekst dziesiętny, na przykład `"1230.00"`, a nie grosze.

| Narzędzie | Było | Jest |
| --- | --- | --- |
| `sync-invoices` | `nip` | `counterpartyNip`: NIP drugiej strony. Nie podawaj tu własnego NIP-u, bo nic nie znajdziesz |
| `sync-invoices` | `saveDir` dowolny | Tylko w katalogach z `KSEFNIK_DIRS` |
| `import-bank` | `content` z treścią pliku | `filePaths` ze ścieżkami |
| `query-invoices` | `from`, `to` | `dateFrom`, `dateTo` |
| `get-unmatched` | `reportId` wymagane | Opcjonalne, domyślnie ostatni raport |
| `confirm-match` | `matchId`, bez skutku | `ksefReference` i `transactionId`, decyzja jest zapisywana |
| `validate-invoice` | `invoice` jako obiekt | `filePath` do pliku XML |
| `send-invoice` | `xml` i `nip`, zawsze widoczne | `filePath`, domyślnie wyłączone, wymaga [zgody właściciela](/przewodniki/wysylka-faktury/) |
| `get-upo` | `ksefReferenceNumber` | `ksefReference` i `sessionReference` |

## Program w terminalu

| Było | Jest |
| --- | --- |
| Opcja `--token` | Usunięta. `--token-file` albo `KSEF_TOKEN_FILE` |
| Opcje `--adapter`, `--public-key`, `--debug` | Usunięte. `--simulator` zastępuje `--adapter simulator` |
| `ksefnik bank import plik` | `ksefnik bank pliki...` |
| `reconcile --bank plik` | Wymaga też `--from` i `--to`, pobiera faktury z KSeF |
| `validate plik.json` | `validate pliki.xml...` |
| `mcp --stdio` | `mcp` |
| Domyślny format `json` | Domyślnie `table`. W skryptach dodaj `--format json` |
| `send --format` | Wynik zawsze w JSON, przed wysłaniem pytanie. W skryptach `--yes` |

## Biblioteka

| Było | Jest |
| --- | --- |
| `bank.importFromString(tekst)` zwracało listę operacji | `bank.import(bajty)` zwraca `{ added, updated, statements, transactions }` |
| `importBankStatement`, `importBankStatementFromString` | `readBankStatements`, `parseBankStatements`. Zwracają wyciągi z operacjami w środku |
| `invoices.getUpo(numer)` | `invoices.getUpo(numer, sesja)` |
| `config.token`, `config.storage`, `config.sqlitePath`, `config.plugins` | Usunięte. Token podaj w `createHttpAdapter`, bazę w polu `storage` |
| `fetch({ nip })` było pomijane | Filtruje po drugiej stronie faktury |
| `fetch({ pageSize, pageOffset })` | Usunięte. Pobierany jest zawsze cały zakres |
| `reconciliation.run` nie zapisywało raportu | Zapisuje raport i stosuje decyzje |
| `parseInvoiceXml` z `@ksefnik/http` | `parseFaXml` z `@ksefnik/core` |
| `fetchUpoXml`, `fetchInvoiceStatus`, `upoStatusFromCode` z `@ksefnik/http` | Usunięte. Użyj `invoices.getUpo` |
| `withRetry`, `TtlCache`, `cacheKey` z `@ksefnik/core` | Usunięte. Ponawianie jest w kliencie, dla własnych zapytań służy `withHttpRetry` z `@ksefnik/http` |
| Konstruktory błędów z osobnymi argumentami | Drugi argument to obiekt `KsefErrorInfo` |

Doszedł siódmy przebieg uzgadniania, `collective`, a pewność i warunki pozostałych się zmieniły. Nie porównuj wyników z raportami z 0.5. Pola `reconciliation.minConfidence` i `enabledPasses` były wcześniej pomijane, teraz działają.

### Własne implementacje

| Interfejs | Zmiana |
| --- | --- |
| `KsefAdapter` | Nowa wymagana metoda `fetchInvoiceXml`. `sendInvoice` zwraca też `sessionReference` i `invoiceReference`, `getUpo` przyjmuje sesję |
| `Storage` | Nowe metody `saveStatements`, `getStatements`, `getLatestReport`, `saveMatchDecision`, `getMatchDecisions`, `savePreparedPayments`, `getPreparedPayments`. Zapis zwraca `SaveResult` |
| `BankStatementParser` | `canParse` i `parse` są synchroniczne i dostają tekst. `parse` zwraca `BankStatement[]` |
| `KsefClient` | Nowe `fetchInvoiceXml`, inne pola `KsefRawInvoice` |

Pakiety używają zod 4. Jeśli łączysz schematy z `@ksefnik/shared` z własnymi, zaktualizuj zod także u siebie.
