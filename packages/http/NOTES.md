# @ksefnik/http - jak klient rozmawia z KSeF 2.0

Źródła: kontrakt produkcyjny [openapi.json](https://api.ksef.mf.gov.pl/docs/v2/openapi.json)
(2.11.1) i dokumentacja [CIRFMF/ksef-api](https://github.com/CIRFMF/ksef-api). Zachowania
oznaczone **(TEST)** nie wynikają wprost z dokumentacji - sprawdzono je na `api-test.ksef.mf.gov.pl`.

## Środowiska

| Środowisko   | Adres                                | Uwagi                                      |
| ------------ | ------------------------------------ | ------------------------------------------ |
| `production` | `https://api.ksef.mf.gov.pl/v2`      | FA (3)                                     |
| `demo`       | `https://api-demo.ksef.mf.gov.pl/v2` | FA (3)                                     |
| `test`       | `https://api-test.ksef.mf.gov.pl/v2` | FA (3) i FA (2), certyfikaty samopodpisane |

## Logowanie

1. `POST /auth/challenge`
2. Token KSeF: `POST /auth/ksef-token` z `RSA-OAEP(SHA-256, "{token}|{timestampMs}")` i `publicKeyId`.
   Certyfikat KSeF typu 1: `POST /auth/xades-signature` z podpisanym `AuthTokenRequest`.
3. `GET /auth/rev2/{referenceNumber}` aż do kodu 200. Kody 4xx i 5xx (np. 450 "Token poza okresem
   ważności", 460 "Certyfikat odwołany") kończą się błędem `KsefAuthError` z opisem z KSeF.
4. `POST /auth/token/redeem` - działa raz na logowanie, więc zerwane logowanie zaczyna się od nowa.
5. `POST /auth/token/refresh` - minutę przed końcem access tokena albo po odpowiedzi 401. Jedno
   odświeżenie obsługuje wszystkie równoległe wywołania.

`KsefSessionState.token` to uchwyt sesji w pamięci klienta. Nie zawiera sekretów i nie działa
w innej instancji. `expiresAt` to ważność refresh tokena.

Podpis: XAdES-BES otaczany (enveloped), exclusive C14N, SHA-256, RSA >= 2048 bitów (PKCS#1 v1.5)
albo EC P-256 (`R || S`). `SigningTime` pochodzi z challenge, nie z lokalnego zegara.

## Klucze publiczne

`GET /security/public-key-certificates`: z ważnych kluczy wybierany jest ten o najpóźniejszym
`validFrom`, osobno dla tokenów i kluczy symetrycznych. Po błędzie `21470` klient raz pobiera klucze
ponownie i powtarza żądanie. `publicKeyPem` przypina klucz tylko dla tokenów i wyłącza dla nich
obsługę rotacji.

## Limity

KSeF liczy żądania w oknach przesuwnych dla pary kontekst + adres IP. Klient pilnuje tych samych
okien dla swojej instancji, dlatego na jedną firmę powinna przypadać jedna instancja.

| Żądanie                                    | Grupa                 | /s  | /min | /h   |
| ------------------------------------------ | --------------------- | --- | ---- | ---- |
| `POST /invoices/query/metadata`            | `invoiceMetadata`     | 8   | 16   | 20   |
| `POST /invoices/exports`                   | `invoiceExport`       | 8   | 16   | 20   |
| `GET /invoices/exports/{ref}`              | `invoiceExportStatus` | 10  | 60   | 600  |
| `GET /invoices/ksef/{numer}`               | `invoiceDownload`     | 8   | 16   | 64   |
| `POST /sessions/online`                    | `onlineSession`       | 10  | 30   | 120  |
| `POST /sessions/online/{ref}/invoices`     | `invoiceSend`         | 10  | 30   | 180  |
| `POST /sessions/online/{ref}/close`        | `onlineSessionClose`  | 20  | 60   | 240  |
| `GET /sessions/{ref}/invoices/{ref}`       | `invoiceStatus`       | 30  | 120  | 1200 |
| `GET /sessions/{ref}/invoices`             | `sessionInvoiceList`  | 10  | 20   | 200  |
| `GET /sessions/{ref}/invoices/ksef/../upo` | `sessionMisc`         | 10  | 120  | 1200 |
| `/auth/*`, klucze publiczne                | `anonymous`           | 60  | -    | -    |
| pozostałe                                  | `other`               | 10  | 30   | 120  |

- Na wolne miejsce klient czeka najwyżej `retry.maxRetryAfterMs` (domyślnie 60 s, czyli dość na
  każdy limit minutowy). Dłuższe czekanie kończy się od razu błędem `KsefRateLimitError`
  z `retryAfter` w sekundach. Tak samo traktowany jest nagłówek `Retry-After`.
- Powtarzane są pojedyncze żądania, nigdy cała paginacja.
- Kontekst z podniesionymi limitami: opcja `rateLimits`, wartości z `GET /rate-limits`.

## Pobieranie faktur

- Same daty oznaczają całe dni w Polsce, także w dniach zmiany czasu. Wartości z godziną
  i offsetem przechodzą bez zmian, godzina bez offsetu jest błędem.
- Oba końce zakresu są domknięte, a dla `dateType: 'Issue'` KSeF porównuje same daty **(TEST)**.
- KSeF przyjmuje dokładnie 100 dni i odrzuca milisekundę więcej **(TEST)**. Dłuższy zakres jest
  dzielony na okna ze wspólną granicą, a powtórzenia usuwa numer KSeF.
- Ucięty wynik (`isTruncated`, 10 000 rekordów) jest kontynuowany od daty ostatniego rekordu,
  zaokrąglonej w dół do milisekund: KSeF podaje ten sam czas raz z dokładnością do 1 µs, raz do
  100 ns **(TEST)**. Gdy jedna data ma więcej faktur, niż KSeF zwraca, wynikiem jest błąd
  `QUERY_TRUNCATED`, a nie niepełna lista.
- `vatAmount` w metadanych jest zawsze w PLN, `netAmount` i `grossAmount` w walucie faktury.
- Metadane mają po 250 rekordów na stronę, więc limit 20 żądań na godzinę wystarcza na 5000 faktur.
  Eksport mieści 10 000 faktur w jednym żądaniu.

### Eksport (`includeXml: true`)

`POST /invoices/exports` z nowym kluczem AES-256 na każdy eksport, odpytywanie o status, pobranie
części, AES-256-CBC, ZIP z `{numer KSeF}.xml` i `_metadata.json`. Sprawdzane są:

- adres części: HTTPS i host środowiska. Dokumentacja to gwarantuje (`srodowiska.md`), a TEST tak
  odpowiada. Żądanie idzie bez nagłówka `Authorization`;
- rozmiar i SHA-256 każdej części przed odszyfrowaniem i po nim;
- nazwy plików, ich liczba i rozmiar po rozpakowaniu (do 1 GB);
- liczba faktur oraz SHA-256 każdego dokumentu z `invoiceHash`.

Każda niezgodność to błąd (`INTEGRITY`, `UNTRUSTED_URL`, `EXPORT_TOO_LARGE`). Pusty wynik nie ma
części ani archiwum **(TEST)**.

XML jest zwracany co do bajta: skrót liczony jest z bajtów, dekodowanie to ścisłe UTF-8, a BOM
zostaje w tekście. `Buffer.from(xml, 'utf8')` daje więc oryginał.

## Wysyłka

Jedna faktura to jedna sesja interaktywna: otwarcie, wysłanie, zamknięcie, odpytywanie o status.

- Schemat jest odczytywany z dokumentu: FA (3) 1-0E, a na środowisku testowym także FA (2) 1-0E.
- Wysłanie dokumentu jest powtarzane tylko po 429 i 401, bo wtedy KSeF go nie przetworzył. Po
  zerwanym połączeniu, przekroczeniu czasu lub 5xx klient szuka dokumentu w sesji po `invoiceHash`.
- `KsefInvoiceRejectedError`: KSeF odrzucił dokument. Dla duplikatu (440) podaje numer KSeF oryginału
  i jego sesję.
- `KsefSendUncertainError` (`SEND_UNCERTAIN`): nie wiadomo, czy KSeF ma dokument. Podaje sesję
  i skrót. Ponowna wysyłka tego samego dokumentu jest bezpieczna, bo duplikat dostanie 440.
- UPO pobiera się z sesji, w której wysłano fakturę. `21178` oznacza, że jeszcze go nie ma.

## Błędy

Klient prosi o Problem Details (`X-Error-Format: problem-details`), rozumie też starszy format
`exception` i `status`. `message` zawiera opis i szczegóły z KSeF, `detailCode` to zawsze tekst
(kod KSeF albo kod klienta), a `requestId` to identyfikator do zgłoszenia.

Kody klienta: `NETWORK`, `TIMEOUT`, `RATE_LIMIT`, `UNEXPECTED_REDIRECT`, `INVALID_RESPONSE`,
`INTEGRITY`, `UNTRUSTED_URL`, `NO_PUBLIC_KEY`, `INVALID_CREDENTIALS`, `INVALID_CERTIFICATE`,
`LOGIN_TIMEOUT`, `UNKNOWN_SESSION`, `INVALID_DATE_RANGE`, `INVALID_METADATA`, `QUERY_TRUNCATED`,
`EXPORT_TIMEOUT`, `EXPORT_TOO_LARGE`, `UNSUPPORTED_INVOICE`, `SEND_UNCERTAIN`.

## Sprawdzenie na żywym środowisku

```bash
pnpm --filter @ksefnik/http build
node packages/http/scripts/e2e-test-env.mjs
```

Skrypt działa wyłącznie na środowisku TEST i nie potrzebuje danych logowania. Wymyśla firmę,
tworzy dla niej certyfikat samopodpisany (wymaga `openssl`) i przechodzi całą ścieżkę: logowanie
certyfikatem i tokenem, wysyłkę, UPO, wyszukanie, eksport, pobranie XML i odświeżenie sesji.

## Aktualizacja kontraktu

`pnpm --filter @ksefnik/http generate` pobiera kontrakt produkcyjny do `src/generated/ksef-api.ts`.
Zmiany niezgodne z klientem pokaże kompilacja, a zmiany zachowania skrypt powyżej.
