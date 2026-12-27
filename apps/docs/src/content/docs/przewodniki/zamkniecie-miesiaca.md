---
title: Zamknięcie miesiąca
description: Pobranie faktur, import wyciągów, raport miesiąca i decyzje krok po kroku.
sidebar:
  order: 1
---

Na końcu tego przewodnika wiesz, za co nie ma faktury, co nie jest zapłacone i czy masz komplet wyciągów. Przykład dotyczy stycznia 2027.

Ustaw `KSEFNIK_DB`. Bez pliku bazy decyzje i pobrane faktury znikną po zamknięciu programu.

## 1. Pobierz faktury

Potrzebujesz sprzedaży i kosztów z trzech miesięcy: poprzedniego, zamykanego i następnego. Raport szuka płatności w całym tym okresie.

| Gdzie | Jak |
| --- | --- |
| Agent AI | Dwa wywołania `sync-invoices` z `dateFrom` `2026-12-01` i `dateTo` `2027-02-28`: raz `subject` `sales`, raz `cost` |
| CLI | Nic nie robisz, `ksefnik month` pobiera faktury sam |

Zakres dat dotyczy domyślnie dnia przyjęcia faktury przez KSeF. Faktura z datą 31 stycznia może zostać przyjęta w lutym, więc nie zawężaj zakresu do jednego miesiąca.

## 2. Wczytaj wyciągi

Wczytaj wyciągi wszystkich rachunków firmy, także rachunku VAT i walutowych. Dzięki temu przelewy między własnymi rachunkami nie wyglądają jak płatności bez faktury.

| Gdzie | Jak |
| --- | --- |
| Agent AI | `import-bank` ze ścieżkami plików. Agent nie powinien przepisywać treści wyciągu |
| CLI | `--bank` z listą plików |

Ponowny import tego samego pliku niczego nie dubluje. Dla jednego rachunku trzymaj się jednego formatu: ta sama operacja z MT940 i z CSV może zostać wczytana dwa razy.

## 3. Zrób raport

```bash
ksefnik month 2027-01 --bank wyciagi/*.sta
```

Z agentem AI służy do tego `month-report` z parametrem `month` równym `2027-01`.

| Część raportu | Co zawiera | Co z tym zrobić |
| --- | --- | --- |
| `accounts` | Rachunki, liczba operacji, dni bez wyciągu i ostrzeżenia | Doimportuj brakujące wyciągi |
| `paymentsWithoutInvoice` | Wydatki bez faktury | Poproś o fakturę albo dołącz dokument spoza KSeF |
| `receiptsWithoutInvoice` | Wpływy bez faktury sprzedaży | Sprawdź, czy faktura została wystawiona |
| `unpaidCosts`, `unpaidSales` | Faktury z tego miesiąca bez płatności | Zapłać albo upomnij się o zapłatę |
| `transfersWithoutKsefNumber` | Przelewy od 1 stycznia 2027 bez numeru KSeF, dopasowane do faktury kosztowej | Zobacz [numer KSeF w przelewach](/przewodniki/platnosci-2027/) |
| `matchesToReview` | Dopasowania z pewnością poniżej 90 | Potwierdź albo odrzuć |
| `possibleMatches` | Płatności i wolne faktury o tej samej kwocie, do 45 dni od wystawienia | Potwierdź albo odrzuć |
| `otherMovements` | Opłaty bankowe, odsetki, podatki, ZUS, wynagrodzenia, gotówka, przelewy własne i pełne zwroty | Zwykle nic. Tych pozycji CLI nie drukuje w tabeli, są w `--format json` |

Faktura oznaczona przez sprzedawcę jako zapłacona nie trafia na listę nieopłaconych. Faktur zagranicznych nie ma w KSeF, więc płatności kartą za usługi spoza Polski zostaną na liście wydatków bez faktury.

## 4. Zapisz decyzje

Program zgaduje tylko tam, gdzie ma do tego podstawy. Resztę rozstrzyga człowiek, a decyzja obowiązuje w każdym następnym uzgadnianiu.

Z agentem AI wystarczy napisać, które pary są dobre. Agent zapisze je przez `confirm-match`. Para odrzucona (`confirmed` równe `false`) nie wróci. CLI pokazuje raport, ale nie zapisuje decyzji.

W kodzie:

```ts
import { createKsefnik, SqliteStorage } from '@ksefnik/core'

const storage = new SqliteStorage('firma.sqlite')
const ksef = createKsefnik({
  config: { nip: '5213456784', environment: 'production' },
  storage,
})

const report = await ksef.reconciliation.month('2027-01')
for (const { transaction, invoices } of report.possibleMatches) {
  console.log(transaction.date, transaction.description)
  for (const invoice of invoices) console.log('  ', invoice.invoiceNumber, invoice.sellerName)
}

const first = report.possibleMatches[0]
if (first?.invoices[0]) {
  // true = należą do siebie, false = nigdy ich nie łącz
  await ksef.reconciliation.decide(first.invoices[0].id, first.transaction.id, true)
}
storage.close()
```

Potem zrób raport jeszcze raz. Aby nie pobierać faktur ponownie, użyj `ksefnik month 2027-01 --offline`. Opcja `--offline` nie łączy się z KSeF i nie wymaga tokenu, wystarczą NIP i baza.

## 5. Zachowaj dokumenty

```bash
ksefnik fetch --from 2027-01-01 --to 2027-02-10 --save-dir faktury/01.2027 --pdf
```

Szczegóły: [pobieranie faktur z XML i PDF](/przewodniki/pobieranie-faktur/).
