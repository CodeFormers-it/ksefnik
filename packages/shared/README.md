# @ksefnik/shared

Wspólne typy, schematy Zod i błędy pakietów [Ksefnika](https://ksefnik.pl/). Nie ma tu logiki
uzgadniania ani połączeń z siecią. Przyda się, gdy piszesz własny parser wyciągu, własny zapis
danych albo własne połączenie z KSeF. W zwykłym użyciu wystarczy [`@ksefnik/core`](../core).

Dokumentacja: [docs.ksefnik.pl](https://docs.ksefnik.pl/)

## Instalacja

```bash
npm install @ksefnik/shared
```

Wymagany Node.js 22.12 lub nowszy. Pakiet działa tylko jako moduł ESM.

## Przykład: sprawdzenie numerów

```ts
import { isValidKsefNumber, isValidNIP, isValidNrb } from '@ksefnik/shared'

isValidNIP('5213456784') // true
isValidNrb('61 1090 1014 0000 0712 1981 2874') // true
isValidKsefNumber('1234563218-20270105-0A1B2C3D4E5F-50') // true, razem z sumą kontrolną
```

## Przykład: sprawdzenie faktury

```ts
import { InvoiceSchema, invoiceIdFromKsefNumber } from '@ksefnik/shared'
import type { Invoice } from '@ksefnik/shared'

const ksefReference = '1234563218-20270105-0A1B2C3D4E5F-50'

const invoice: Invoice = InvoiceSchema.parse({
  id: invoiceIdFromKsefNumber(ksefReference),
  ksefReference,
  invoiceNumber: 'ZD/1/01/2027',
  sellerNIP: '1234563218',
  buyerNIP: '5213456784',
  grossAmount: 123000, // 1230,00 PLN
  currency: 'PLN',
  issueDate: '2027-01-05',
  createdAt: new Date().toISOString(),
})
```

Kwoty są liczbami całkowitymi w najmniejszej jednostce waluty: 1,00 PLN to `100`. Faktura
korygująca może mieć kwotę ujemną. W operacji bankowej kwota ujemna oznacza wypływ.

## Schematy i typy danych

| Eksport | Zawartość |
| --- | --- |
| `InvoiceSchema`, `Invoice` | Faktura: strony, kwoty, waluta, daty, rachunek, pozycje, XML |
| `LineItemSchema`, `LineItem` | Pozycja faktury |
| `BankTransactionSchema`, `BankTransaction` | Operacja bankowa z odczytanymi numerami KSeF |
| `SplitPaymentSchema`, `SplitPayment` | Dane podzielonej płatności z tytułu przelewu |
| `BankStatement` | Wyciąg: rachunek, okres, salda, operacje, ostrzeżenia |
| `MatchSchema`, `Match` | Dopasowanie faktury do operacji, pewność od 0 do 100 i powody |
| `ReconciliationReportSchema`, `ReconciliationReport` | Wynik uzgadniania |

## Numery

| Eksport | Co robi |
| --- | --- |
| `isValidNIP`, `nipSchema` | Sprawdza NIP z sumą kontrolną |
| `isValidNrb`, `normalizeNrb` | Sprawdza i ujednolica numer polskiego rachunku |
| `isValidKsefNumber` | Sprawdza numer KSeF z sumą kontrolną |
| `isValidCollectiveIdentifier` | Sprawdza identyfikator zbiorczy KSeF |
| `invoiceIdFromKsefNumber`, `stableUuid` | Tworzą stały identyfikator, zawsze ten sam dla tych samych danych |

## Interfejsy do własnych rozszerzeń

| Interfejs | Do czego służy |
| --- | --- |
| `KsefAdapter` | Połączenie z KSeF. Gotowe: [`@ksefnik/http`](../http) i [`@ksefnik/simulator`](../simulator) |
| `BankStatementParser` | Odczyt wyciągu: `canParse(content)` i `parse(content)` |
| `Storage` | Zapis faktur, operacji, decyzji i przygotowanych płatności. Gotowe w core: `InMemoryStorage` i `SqliteStorage` |
| `ReconciliationPass` | Jeden krok uzgadniania. Własne kroki powinny mieć `order` od 600 |
| `KsefPlugin` | Wtyczka. Core korzysta dziś tylko z `reconciliationPasses()` |

## Błędy

Wszystkie dziedziczą po `KsefnikError`, który ma pola `code` i `context`.

| Klasa | Kiedy |
| --- | --- |
| `KsefApiError` | Błąd odpowiedzi KSeF, w `statusCode` kod HTTP |
| `KsefSessionError`, `KsefTimeoutError` | Sesja i przekroczony czas, zgłasza je symulator |
| `BankParseError` | Nieczytelna data lub kwota w wyciągu |
| `UnsupportedBankFormatError` | Nierozpoznany format pliku |
| `ReconciliationError` | Krok uzgadniania zwrócił nieznaną fakturę lub operację |
| `InvoiceValidationError` | Klasa dla własnych reguł sprawdzania faktur |

Przed wersją 1.0 typy mogą się zmieniać między wydaniami. Zmiany opisuje
[CHANGELOG](https://github.com/CodeFormers-it/ksefnik/blob/main/CHANGELOG.md).

## Licencja

MIT. Część projektu [Ksefnik](https://github.com/CodeFormers-it/ksefnik), który prowadzi
[CodeFormers.it](https://codeformers.it/).
