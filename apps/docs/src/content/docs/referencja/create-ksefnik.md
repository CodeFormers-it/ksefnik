---
title: createKsefnik i magazyn danych
description: Metody biblioteki, zapis w pamięci i SQLite oraz funkcje używane osobno.
sidebar:
  order: 1
---

```ts
import { createKsefnik, SqliteStorage } from '@ksefnik/core'
import { createHttpAdapter } from '@ksefnik/http'

const nip = '5213456784'
const environment = 'test'

const ksef = createKsefnik({
  config: { nip, environment },
  adapter: createHttpAdapter({ nip, environment, token: process.env.KSEF_TOKEN! }),
  storage: new SqliteStorage('firma.sqlite', { nip }),
})
```

| Pole | Wymagane | Znaczenie |
| --- | --- | --- |
| `config.nip` | Tak | NIP firmy. Rozstrzyga, co jest sprzedażą, a co kosztem |
| `config.environment` | Tak | `production`, `demo` albo `test` |
| `config.reconciliation` | Nie | `minConfidence` i `enabledPasses`, zobacz [uzgadnianie](/uzgadnianie/jak-dziala/) |
| `adapter` | Nie | Połączenie z KSeF. Bez niego działają wyciągi, uzgadnianie i walidacja, a metody KSeF zgłaszają `NO_ADAPTER` |
| `storage` | Nie | Magazyn danych. Domyślnie pamięć |

## Metody

| Metoda | Co robi |
| --- | --- |
| `invoices.fetch(opts)` | Pobiera faktury z KSeF i zapisuje je w magazynie. [Opis zakresu dat](/przewodniki/pobieranie-faktur/) |
| `invoices.getDocument(numerKSeF)` | Zwraca fakturę z XML. Pobiera dokument, jeśli go brakuje |
| `invoices.send({ xml, nip, beforeUpload })` | Wysyła fakturę FA(3), bez pytania. Opcjonalne `beforeUpload` jest wywoływane tuż przed wysłaniem, a jego błąd je wstrzymuje. [Opis wysyłki](/ksef/wysylka-i-upo/) |
| `invoices.getUpo(numerKSeF, sesja)` | Pobiera UPO |
| `invoices.list()` | Wszystkie zapisane faktury |
| `bank.import(bajty, { parsers })` | Czyta wyciąg i zapisuje operacje. Zwraca `added`, `updated`, `statements`, `transactions` |
| `bank.list()` | Wszystkie zapisane operacje |
| `reconciliation.run(faktury, operacje)` | Uzgadnia podane rekordy i zapisuje raport |
| `reconciliation.month('2027-01')` | [Raport miesiąca](/przewodniki/zamkniecie-miesiaca/) z zapisanych danych |
| `reconciliation.decide(idFaktury, idOperacji, czyPara)` | Zapisuje decyzję człowieka |
| `validation.validate(faktury)` | Sprawdza faktury [regułami](/referencja/walidacja/) |
| `plugins.register(plugin)`, `plugins.load(nazwa)`, `plugins.list()` | [Pluginy](/przewodniki/rozszerzenia/) |
| `storage`, `config` | Magazyn i ustawienia, do odczytu |

## Magazyn

| Klasa | Gdzie są dane |
| --- | --- |
| `InMemoryStorage` | W pamięci procesu. Domyślna |
| `SqliteStorage(ścieżka, { nip })` | W pliku. Z podanym NIP-em plik należy do jednej firmy i nie otworzy się dla innej (`STORAGE_OWNER`). Na końcu pracy wywołaj `close()` |

Plik SQLite ma uprawnienia `600`, ale nie jest szyfrowany. Zawiera pełne faktury i wyciągi. Podczas pracy obok niego powstają pliki `-wal` i `-shm`, więc kopię rób po zamknięciu programu.

Baza utworzona przez ksefnika 0.5 lub starszego nie zostanie otwarta (`STORAGE_VERSION`), bo miała błędne daty i waluty. Podaj nowy plik i pobierz faktury ponownie.

Zapis tego samego rekordu drugi raz uzupełnia go, a nie dubluje. Pobranie samych metadanych nie skasuje XML zapisanego wcześniej.

### Wyszukiwanie

```ts
import { SqliteStorage } from '@ksefnik/core'

const storage = new SqliteStorage('firma.sqlite')

const invoices = await storage.getInvoices({
  nip: '1234563218', // sprzedawca albo nabywca
  from: '2026-12-01', // data wystawienia
  to: '2026-12-31',
})
const payments = await storage.getTransactions({
  from: '2026-12-01',
  maxAmount: -100000, // wydatki od 1 000,00 zł wzwyż
})
console.log(invoices.length, payments.length)
storage.close()
```

`getInvoices` przyjmuje też `invoiceNumber` i `ksefReference`, a `getTransactions` pola `to`, `bank`, `account` i `minAmount`.

### Własny magazyn

Zaimplementuj interfejs `Storage` z `@ksefnik/shared`:

| Metody | Wymagania |
| --- | --- |
| `saveInvoices`, `saveTransactions` | To samo `id` oznacza ten sam rekord. Pola nieobecne w nowym zapisie muszą zostać. Zwraca `{ added, updated }` |
| `getInvoices`, `getTransactions` | Filtry jak wyżej, granice dat należą do zakresu |
| `saveStatements`, `getStatements` | Nagłówki wyciągów, potrzebne do wykrywania brakujących dni |
| `saveReport`, `getReport`, `getLatestReport` | Raporty uzgadniania, `null` gdy raportu nie ma |
| `saveMatchDecision`, `getMatchDecisions` | Nowa decyzja o parze zastępuje poprzednią |
| `savePreparedPayments`, `getPreparedPayments` | Faktury umieszczone w plikach przelewów, jeden wpis na fakturę |

## Funkcje używane osobno

Wszystkie są eksportowane z `@ksefnik/core` i nie wymagają `createKsefnik`.

| Funkcja | Do czego |
| --- | --- |
| `parseBankStatements`, `readBankStatements` | Odczyt wyciągu z bajtów albo z pliku |
| `detectBankFormat`, `decodeBankFile` | Rozpoznanie formatu i kodowania |
| `classifyTransaction` | Rodzaj operacji |
| `extractKsefNumbers`, `extractCollectiveIdentifiers`, `extractNIPs`, `parseSplitPayment` | Dane z tytułu przelewu |
| `parseFaXml`, `invoiceFromFaXml` | Odczyt XML FA(2) i FA(3) |
| `describeInvoice` | Opis faktury zwykłym językiem i ostrzeżenia |
| `checkWhitelist`, `buildElixirPackage` | Biała lista i [plik przelewów](/przewodniki/platnosci-2027/) |
| `validateInvoice`, `validateInvoices`, `allRules` | [Walidacja](/referencja/walidacja/) |
| `runPipeline`, `defaultPasses` | Samo uzgadnianie, bez magazynu |
| `buildMonthReport`, `monthWindow` | Raport miesiąca z podanych danych |
| `findPossibleMatches` | Pary o tej samej kwocie do decyzji człowieka |
| `formatMinorUnits`, `printableText` | Kwota jako tekst, tekst bez znaków sterujących |
