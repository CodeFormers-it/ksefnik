---
title: Pobieranie faktur z XML i PDF
description: Zakres dat, sprzedaż i koszty, zapis XML i PDF oraz limity KSeF.
sidebar:
  order: 3
---

```bash
# koszty z grudnia, sama lista
ksefnik fetch --from 2026-12-01 --to 2026-12-31

# sprzedaż z oryginalnym XML i PDF
ksefnik fetch --from 2026-12-01 --to 2026-12-31 --subject sales --save-dir faktury/12.2026 --pdf
```

Z agentem AI robi to `sync-invoices`. Zawsze pobiera XML i zapisuje faktury w bazie, a z parametrem `saveDir` także w katalogu.

## Zakres dat

Oba dni należą do zakresu i liczą się w czasie polskim. Zakres może być dłuższy niż 100 dni, czyli limit jednego zapytania KSeF. Program podzieli go sam.

| `dateType` | Co oznacza data |
| --- | --- |
| `Invoicing` | Przyjęcie faktury przez KSeF. Wartość domyślna |
| `Issue` | Data wystawienia na fakturze |
| `PermanentStorage` | Trwały zapis w KSeF. Jedyna data, która nadaje się do pobierania przyrostowego „od ostatniego razu” |

CLI zawsze używa `Invoicing`. Pozostałe wartości są dostępne w MCP i w bibliotece.

## Pliki

| Plik | Zawartość |
| --- | --- |
| `{numer KSeF}.xml` | Dokument z KSeF co do bajta. To jest faktura |
| `{numer KSeF}.pdf` | Wizualizacja z kodem QR do sprawdzenia faktury w KSeF, tworzona na Twoim komputerze |

- Pliki powstają z uprawnieniami `600`.
- Plik, który już istnieje z tą samą treścią, jest pomijany. Plik z inną treścią zatrzymuje zapis i nie jest nadpisywany.
- Nieudany PDF nie zatrzymuje reszty. Lista błędów jest na końcu.
- `--pdf` wymaga `--save-dir`.

## Komplet albo błąd

Z XML faktury przychodzą jako zaszyfrowana paczka. Program porównuje liczbę dokumentów i skrót SHA-256 każdego z nich z danymi z KSeF. Każda niezgodność to błąd, a nie krótsza lista.

Bez `--save-dir` polecenie `fetch` pobiera same metadane: numery, strony, kwoty i datę wystawienia. Nie ma w nich terminu płatności, rachunku ani pozycji.

## Limity

KSeF przyjmuje 20 zleceń eksportu na godzinę dla firmy i adresu IP. Jedno pobranie z XML zakresu do 100 dni to jedno zlecenie, chyba że wynik nie mieści się w jednej paczce. Lepiej więc raz pobrać kwartał niż trzynaście razy tydzień. Resztę opisuje strona o [limitach i błędach](/ksef/limity-i-bledy/).

## W kodzie

```ts
import { createKsefnik } from '@ksefnik/core'
import { createHttpAdapter } from '@ksefnik/http'

const nip = '5213456784'
const environment = 'test'
const adapter = createHttpAdapter({ nip, environment, token: process.env.KSEF_TOKEN! })
const ksef = createKsefnik({ config: { nip, environment }, adapter })

const invoices = await ksef.invoices.fetch({
  from: '2026-12-01',
  to: '2026-12-31',
  subjectType: 'Subject2', // Subject1 = sprzedaż, Subject2 = koszty (domyślnie)
  dateType: 'Invoicing',
  nip: '1234563218', // opcjonalnie: druga strona, nie własna firma
  includeXml: true,
})

for (const invoice of invoices) {
  console.log(invoice.ksefReference, invoice.grossAmount, invoice.dueDate, invoice.rawXml?.length)
}
await adapter.closeSession?.()
```

Aby doczytać XML jednej faktury pobranej wcześniej bez niego, użyj `ksef.invoices.getDocument(numerKSeF)`. Faktura musi już być w bazie, inaczej dostaniesz błąd `INVOICE_UNKNOWN`.
