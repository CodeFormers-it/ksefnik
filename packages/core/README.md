# @ksefnik/core

Główna biblioteka [Ksefnika](https://ksefnik.pl/). Czyta wyciągi bankowe i faktury FA, dopasowuje
faktury do przelewów, tworzy raport miesiąca i plik przelewów do banku. Sama nie łączy się z KSeF:
robi to [`@ksefnik/http`](../http), a w testach [`@ksefnik/simulator`](../simulator).

Dokumentacja: [docs.ksefnik.pl](https://docs.ksefnik.pl/)

## Instalacja

```bash
npm install @ksefnik/core @ksefnik/http
```

Wymagany Node.js 22.12 lub nowszy. Pakiet działa tylko jako moduł ESM.

## Przykład: raport miesiąca

```ts
import { readFileSync } from 'node:fs'
import { createKsefnik, SqliteStorage } from '@ksefnik/core'
import { createHttpAdapter } from '@ksefnik/http'

const nip = '5213456784'
const environment = 'production'
const adapter = createHttpAdapter({ nip, environment, token: process.env.KSEF_TOKEN! })
const ksef = createKsefnik({
  config: { nip, environment },
  adapter,
  storage: new SqliteStorage('firma.sqlite'), // bez tego dane żyją w pamięci
})

// Sąsiednie miesiące też są potrzebne: faktury często opłaca się później.
const range = { from: '2026-12-01', to: '2027-02-28', includeXml: true }
await ksef.invoices.fetch({ ...range, subjectType: 'Subject1' }) // sprzedaż
await ksef.invoices.fetch({ ...range, subjectType: 'Subject2' }) // koszty
await ksef.bank.import(readFileSync('wyciag.sta'))

const report = await ksef.reconciliation.month('2027-01')
console.log(`Płatności bez faktury: ${report.paymentsWithoutInvoice.length}`)
console.log(`Nieopłacone koszty: ${report.unpaidCosts.length}`)
console.log(`Przelewy bez numeru KSeF: ${report.transfersWithoutKsefNumber.length}`)

await adapter.closeSession?.()
```

Do `bank.import` przekazuj bajty pliku, a nie tekst. Tylko wtedy da się rozpoznać kodowanie CP852
i Windows-1250. Ponowny import tego samego pliku niczego nie dubluje.

## Przykład: plik przelewów

```ts
import { writeFileSync } from 'node:fs'
import { buildElixirPackage } from '@ksefnik/core'

const file = buildElixirPackage([
  {
    date: '2027-01-15',
    amount: 123000, // 1230,00 PLN
    fromAccount: '61109010140000071219812874',
    toAccount: '72333300000000000000000101',
    senderName: 'Moja Firma Sp. z o.o.',
    recipientName: 'Zielony Dąb Sp. z o.o.',
    title: 'ZD/1/01/2027',
    ksefReferences: ['1234563218-20270105-0A1B2C3D4E5F-50'],
  },
])
writeFileSync('przelewy.pli', file)
```

Powstaje plik MultiCash PLI (Elixir-0) w kodowaniu CP852, tylko dla przelewów krajowych w PLN.
Importujesz go i podpisujesz w banku. Przy błędnych danych plik nie powstaje, a wyjątek
`PaymentPackageError` wymienia wszystkie problemy.

## Obiekt `createKsefnik()`

| Metoda | Co robi |
| --- | --- |
| `invoices.fetch(opts)` | Pobiera faktury z KSeF i zapisuje je. Bez `subjectType` pobiera koszty |
| `invoices.getDocument(numerKsef)` | Zwraca zapisaną fakturę z XML, w razie potrzeby pobiera dokument |
| `invoices.send({ xml, nip, beforeUpload })` | Wysyła fakturę bez pytania o zgodę. Wyjątek w opcjonalnym `beforeUpload` anuluje wysyłkę |
| `invoices.getUpo(numerKsef, sesja)` | Pobiera UPO z sesji, w której wysłano fakturę |
| `bank.import(bajty)` | Wczytuje wyciąg, zwraca operacje i liczbę nowych wpisów |
| `invoices.list()`, `bank.list()` | Zwracają zapisane dane |
| `reconciliation.month('RRRR-MM')` | Raport miesiąca |
| `reconciliation.run(faktury, operacje)` | Samo dopasowanie |
| `reconciliation.decide(faktura, operacja, tak)` | Zapamiętuje decyzję człowieka o parze |
| `validation.validate(faktury)` | Sprawdza faktury 20 regułami |
| `plugins.register(plugin)`, `plugins.load(nazwa)` | Dodają własne kroki dopasowania |

## Formaty wyciągów

MT940 (sprawdzony układ ING i Santander/Erste), CAMT.052 i CAMT.053 oraz CSV z mBanku, ING, PKO BP
i Santandera. Format jest rozpoznawany po treści. Gdy saldo się nie zgadza, wyciąg ma wpis
w `warnings`. Z plików CSV rachunek i saldo nie są odczytywane, więc raport miesiąca nie wskaże dla
nich brakujących dni.

## Jak działa dopasowanie

Kroki idą po kolei, a każdy dostaje tylko to, czego nie dopasował poprzedni. Decyzje człowieka mają
pierwszeństwo. Niejednoznaczne pary zostają bez dopasowania.

| Krok | `order` | Podstawa |
| --- | --- | --- |
| `ksef-ref` | 100 | Numer KSeF lub identyfikator zbiorczy w tytule |
| `exact` | 200 | Kwota oraz NIP lub rachunek kontrahenta |
| `invoice-ref` | 300 | Numer faktury w tytule |
| `fuzzy` | 400 | Kwota i podobna nazwa |
| `collective` | 425 | Jeden przelew za kilka faktur |
| `partial` | 450 | Kilka przelewów za jedną fakturę |
| `proximity` | 500 | Kwota i bliska data |

## Pozostałe eksporty

| Eksport | Co robi |
| --- | --- |
| `parseBankStatements`, `readBankStatements` | Czytają wyciąg bez zapisywania |
| `parseFaXml`, `invoiceFromFaXml`, `describeInvoice` | Czytają XML FA(2) i FA(3), opisują fakturę po polsku |
| `validateInvoice`, `allRules` | Reguły sprawdzania. Nie zastępują kontroli schematu w KSeF |
| `checkWhitelist` | Pyta białą listę podatników VAT, czy rachunek należy do firmy |
| `classifyTransaction` | Rozpoznaje opłaty, podatki, ZUS, pensje i przelewy własne |
| `runPipeline`, `defaultPasses`, `buildMonthReport` | Części, z których składa się uzgadnianie |
| `KsefAdapterImpl` | Podstawa dla własnego klienta KSeF |

## Licencja

MIT. Część projektu [Ksefnik](https://github.com/CodeFormers-it/ksefnik), który prowadzi
[CodeFormers.it](https://codeformers.it/).
