---
title: Rozpoznawanie numerów i rodzaju operacji
description: Jak z tytułu przelewu odczytywane są numery KSeF, NIP, podzielona płatność i rodzaj operacji.
sidebar:
  order: 2
---

## Numer KSeF i identyfikator zbiorczy

| Rodzaj | Budowa (35 znaków) | Przykład |
| --- | --- | --- |
| Numer KSeF | NIP sprzedawcy, data, 12 znaków, suma kontrolna | `1234563218-20261210-0100A0B1C2D3-CE` |
| Identyfikator zbiorczy | NIP sprzedawcy, `IZ` z rokiem i miesiącem, 12 znaków, suma kontrolna | `1234563218-IZ202701-0100A0B1C2D3-AD` |

Numer jest uznawany tylko wtedy, gdy zgadza się suma kontrolna NIP-u i całego numeru. Program składa numer, który bank złamał spacją, końcem linii albo znakiem `//`, i przyjmuje małe litery. Łączniki są obowiązkowe: numer wpisany bez nich nie zostanie rozpoznany.

Identyfikator zbiorczy nie mówi, których faktur dotyczy. Program szuka jedynego zestawu otwartych faktur tego sprzedawcy, którego suma jest równa kwocie przelewu.

## NIP kontrahenta

Liczy się pierwsze źródło, które coś da:

| Kolejność | Źródło | Uwagi |
| --- | --- | --- |
| 1 | Osobne pole z NIP-em w pliku banku | PKO BP CSV, CAMT |
| 2 | NIP przy nazwie kontrahenta | Musi być oznaczony słowem NIP |
| 3 | Pole `/IDC/` podzielonej płatności | Tylko wydatki |
| 4 | NIP z numeru KSeF w tytule | Tylko wydatki i tylko jeden sprzedawca w tytule |
| 5 | NIP w tytule | Musi być oznaczony słowem NIP. Pomijany w przelewach podatkowych (`/TI/`) |

Sam ciąg 10 cyfr w tytule nie jest zapisywany jako NIP kontrahenta, bo co jedenasta losowa liczba ma poprawną sumę kontrolną. Uzgadnianie użyje go tylko jako podpowiedzi, gdy zgadza się z NIP-em z faktury.

## Podzielona płatność

Tytuł `/VAT/23,00/IDC/1234563218/INV/FV/12/2026/TXT/opis` trafia do pola `splitPayment`: kwota VAT, NIP, numer faktury i tekst.

## Rodzaj operacji

Rodzaj wynika najpierw z numerów rachunków, a potem z nazwy i tytułu.

| Rodzaj | Po czym poznajemy | Może opłacić fakturę |
| --- | --- | --- |
| `transfer` | Jest rachunek albo nazwa kontrahenta i nic poniżej nie pasuje | Tak |
| `card` | Zamaskowany numer karty albo słowa o karcie bez rachunku kontrahenta | Tak |
| `other` | Brak rachunku i nazwy kontrahenta | Tak |
| `fee` | Opłata, prowizja lub abonament pobrane przez bank | Tylko z dowodem: numerem, NIP-em, rachunkiem albo nazwą |
| `interest` | Odsetki naliczone przez bank | Jak wyżej |
| `cash` | Bankomat, wpłatomat, wpłata lub wypłata gotówki | Jak wyżej |
| `own-transfer` | Rachunek należy do tej samej firmy albo tytuł mówi o przelewie własnym | Nie |
| `tax` | Mikrorachunek podatkowy, tytuł `/TI/`, urząd skarbowy, symbol deklaracji | Nie |
| `social-insurance` | Rachunek składkowy ZUS albo nazwa ZUS | Nie |
| `salary` | Wydatek z wynagrodzeniem lub listą płac w tytule | Nie |

Rachunki własne to te, z których wczytano wyciągi, a przy uzgadnianiu także rachunek podany na Twoich fakturach sprzedaży. Wczytaj wyciągi wszystkich rachunków, a przelewy między nimi zostaną rozpoznane.

## W kodzie

```ts
import {
  classifyTransaction,
  extractKsefNumbers,
  extractNIPs,
  parseBankStatements,
  parseSplitPayment,
} from '@ksefnik/core'
import { readFileSync } from 'node:fs'

extractKsefNumbers('zaplata 1234563218-20261210- 0100A0B1C2D3-CE')
// ['1234563218-20261210-0100A0B1C2D3-CE']

extractNIPs('FV/12/2026 NIP: 123-456-32-18')
// ['1234563218']

parseSplitPayment('/VAT/23,00/IDC/1234563218/INV/FV/12/2026')?.vatAmount
// 2300

for (const statement of parseBankStatements(readFileSync('wyciag.sta'))) {
  const ownAccounts = statement.account ? [statement.account] : []
  for (const tx of statement.transactions) {
    console.log(tx.date, tx.amount, classifyTransaction(tx, { ownAccounts }))
  }
}
```
