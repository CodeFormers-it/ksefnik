---
title: Jak działa uzgadnianie
description: Siedem przebiegów, dowody, pewność dopasowania, decyzje człowieka i to, co zostaje do sprawdzenia.
sidebar:
  order: 1
---

Uzgadnianie łączy faktury z operacjami bankowymi w kolejnych przebiegach, od najmocniejszych dowodów do najsłabszych. Każdy przebieg widzi tylko to, czego nie dopasowały poprzednie. Gdy dwie możliwości są równie dobre, program nie wybiera żadnej.

## Co musi się zgadzać zawsze

- waluta,
- kierunek: faktura kosztowa to wydatek, sprzedaż to wpływ, korekta zmniejszająca odwrotnie,
- rodzaj operacji: podatki, ZUS, wynagrodzenia i przelewy własne nie opłacają faktur,
- NIP, jeśli jest znany po obu stronach. Różne NIP-y wykluczają parę. Wyjątki: numer KSeF w tytule i rachunek z faktury są ważniejsze,
- brak wcześniejszej decyzji człowieka „to nie jest para”.

Faktura jest sprzedażą, gdy NIP sprzedawcy to NIP Twojej firmy. Każda inna jest kosztem.

## Przebiegi

Najpierw stosowane są pary potwierdzone przez człowieka (`decision`, pewność 100). Potem działają przebiegi:

| Kolejność | Nazwa | Dowód | Okno dat | Pewność |
| --- | --- | --- | --- | --- |
| 100 | `ksef-ref` | Numer KSeF w tytule | bez ograniczeń | 99 przy zgodnej kwocie, także jednego przelewu za kilka wymienionych faktur. 97 przy ratach dających pełną kwotę. 75 lub 70, gdy kwota jest inna |
| 100 | `ksef-ref` | Identyfikator zbiorczy i jedyny zestaw faktur o tej sumie | bez ograniczeń | 88 |
| 200 | `exact` | Zgodna kwota oraz NIP albo rachunek z faktury | 60 dni przed, 180 po | 95 |
| 300 | `invoice-ref` | Numer faktury w tytule | bez ograniczeń | 90 przy zgodnej kwocie, 85 przy ratach, 75 lub 70 przy innej kwocie. O 8 mniej, gdy numer zapisano inaczej niż na fakturze |
| 400 | `fuzzy` | Zgodna kwota i podobna nazwa | 45 dni przed, 90 po | 80, a gdy nazwa jest tylko w tytule 70 |
| 425 | `collective` | Jeden przelew równy sumie kilku otwartych faktur kontrahenta | 3 dni przed, 180 po | 80 z NIP-em lub rachunkiem, 70 z nazwą |
| 450 | `partial` | Kilka przelewów kontrahenta daje kwotę jednej faktury, NIP albo rachunek zgodny | 60 dni przed, 180 po | 70 |
| 500 | `proximity` | Zgodna kwota i pierwsze słowo nazwy, na przykład `OVH` w `OVHcloud` | 14 dni przed, 30 po | 60 do 75 |
| 500 | `proximity` | Zgodna kwota, kontrahent nieznany | 3 dni przed, 30 po | 50 do 65 |

Okno liczy się od daty wystawienia wstecz i od terminu płatności w przód. Gdy terminu nie ma, także od daty wystawienia.

W `exact` i `fuzzy` pewność spada, gdy płatność odbiega od terminu: o 5 przy ponad 14 dniach po terminie, o 10 przy ponad 45 i o 25, gdy zapłacono ponad 14 dni przed wystawieniem faktury.

Kwoty są porównywane co do grosza. Nie ma tolerancji.

## Gdy jest kilku kandydatów

Program wybiera jednego tylko wtedy, gdy jest wyraźnie lepszy: tytuł wymienia tę fakturę, druga jest oznaczona jako zapłacona albo termin płatności jest bliższy o co najmniej 3 dni. W pozostałych przypadkach faktura i operacja zostają bez pary.

Jeśli tytuł wskazuje inną fakturę, zgodna kwota nie wystarczy do połączenia.

## Wynik

Każde dopasowanie ma `passName`, `confidence`, listę powodów `reasons` (po angielsku) i `transactionIds`, gdy fakturę opłaca kilka przelewów.

| Pewność | Jak traktować |
| --- | --- |
| 90 i więcej | Raport miesiąca nie prosi o sprawdzenie |
| poniżej 90 | Trafia do `matchesToReview` |

Pewność to stała liczba przypisana do rodzaju dowodu, a nie zmierzone prawdopodobieństwo.

## Decyzje

Decyzja dotyczy pary: jedna faktura i jedna operacja.

| Decyzja | Skutek |
| --- | --- |
| Potwierdzenie | Para ma pewność 100 w każdym następnym uzgadnianiu. Kilka potwierdzonych operacji dla jednej faktury to raty |
| Odrzucenie | Para nigdy więcej nie powstanie i nie będzie podpowiadana |

Nowa decyzja o tej samej parze zastępuje poprzednią. Zapisuje je `confirm-match` w MCP i `ksef.reconciliation.decide()` w kodzie. Są w bazie, więc bez `KSEFNIK_DB` znikną.

## Co zostaje dla człowieka

- płatności w innej walucie niż faktura,
- przelewy pomniejszone o prowizję lub potrącenie, jeśli tytuł nie wymienia faktury,
- kompensaty, płatności gotówkowe i płatności z rachunków, których wyciągów nie wczytano,
- kilka faktur o tej samej kwocie od jednego kontrahenta, opłaconych bez numeru w tytule,
- korekty rozliczone przez potrącenie z następnego przelewu, gdy tytuł nie wymienia obu dokumentów.

## Ustawienia w kodzie

```ts
import { createKsefnik } from '@ksefnik/core'

const ksef = createKsefnik({
  config: {
    nip: '5213456784',
    environment: 'test',
    reconciliation: {
      minConfidence: 80, // słabsze dopasowania zostają bez pary
      enabledPasses: ['ksef-ref', 'exact', 'invoice-ref'], // domyślnie wszystkie
    },
  },
})

const report = await ksef.reconciliation.run(await ksef.invoices.list(), await ksef.bank.list())
for (const match of report.matched) {
  console.log(match.passName, match.confidence, match.reasons.join('; '))
}
```

MCP i CLI używają wszystkich przebiegów bez progu. Własny przebieg dodasz [pluginem](/przewodniki/rozszerzenia/).
