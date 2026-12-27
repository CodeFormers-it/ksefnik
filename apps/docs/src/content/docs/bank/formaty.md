---
title: Obsługiwane formaty wyciągów
description: MT940, CAMT.052, CAMT.053 i CSV - co jest czytane, z jakich banków i z jakimi ograniczeniami.
sidebar:
  order: 1
---

Format jest rozpoznawany po treści pliku, a nie po rozszerzeniu. Co jest w wyciągu, sprawdzisz bez połączenia z KSeF i bez ustawień:

```bash
ksefnik bank wyciag.sta
```

| Format | Skąd | Okres i salda | Własny rachunek |
| --- | --- | --- | --- |
| MT940 | Układ ING i Santander/Erste, inne banki o typowym układzie pola `:86:` | Tak | Tak |
| CAMT.053 i CAMT.052 | Dowolny bank, wersje ISO 20022 z elementami `BkToCstmrStmt` i `BkToCstmrAcctRpt` | Salda tak, okres z pola `FrToDt` albo z dat sald i operacji | Tak |
| CSV | mBank, ING, PKO BP, Santander | Nie | Nie |

Jeśli bank daje wybór, pobieraj MT940 albo CAMT. CSV nie mówi, jakiego rachunku i okresu dotyczy, więc przy samych plikach CSV raport miesiąca:

- nie pokaże rachunków i dni bez wyciągu,
- nie sprawdzi sald,
- nie rozpozna przelewów między własnymi rachunkami po numerze rachunku.

## Kolumny CSV

Kolumny są szukane po nazwach w nagłówku. Eksport z innymi nazwami nie zostanie rozpoznany i skończy się błędem `BANK_FORMAT_UNSUPPORTED`.

| Bank | Rozdzielnik | Wymagane | Czytane, gdy są |
| --- | --- | --- | --- |
| mBank | `;` | `#Data operacji`, `#Kwota`, `#Tytuł`, `#Nadawca/Odbiorca` | `#Data księgowania`, `#Numer konta` |
| ING | `;` | `Data transakcji`, `Kwota transakcji (waluta rachunku)`, `Tytuł`, `Dane kontrahenta` | `Waluta`, `Szczegóły`, `Nr rachunku` |
| PKO BP | `,` | `Data operacji`, `Kwota`, `Tytuł`, `Opis nadawcy` | `Data waluty`, `Waluta`, `NIP` |
| Santander | `;` | `Data operacji`, `Kwota operacji`, `Tytuł`, `Nadawca/Odbiorca` | `Data waluty`, `Numer rachunku` |

Bez kolumny z walutą przyjmowany jest PLN. Numer rachunku z CSV jest traktowany jako rachunek kontrahenta.

## Kodowanie

Podawaj plik w bajtach, a nie jako tekst. Program sprawdza kolejno znacznik BOM, UTF-8, a potem wybiera spośród CP852, Windows-1250 i ISO-8859-2 to kodowanie, które daje najwięcej polskich liter.

## Kontrola danych

| Sytuacja | Skutek |
| --- | --- |
| Nieczytelna data, kwota albo linia `:61:` | Błąd `BANK_PARSE_ERROR` z numerem linii, nic nie jest importowane z tego pliku |
| Saldo początkowe i operacje nie dają salda końcowego | Ostrzeżenie |
| Operacja CSV bez kwoty, na przykład blokada karty | Pominięta, ostrzeżenie |
| Operacja CAMT jeszcze niezaksięgowana | Pominięta, ostrzeżenie |
| Ten sam wyciąg dwa razy w jednym pliku | Kopia pominięta, ostrzeżenie |
| Paczka przelewów w CAMT | Rozbita na pojedyncze operacje, jeśli ich suma się zgadza. Inaczej jedna operacja i ostrzeżenie |

Ostrzeżenia są w wyniku `import-bank`, w raporcie miesiąca w formacie JSON i na wyjściu błędów poleceń CLI. Polecenie `ksefnik bank` drukuje je przy wyciągu ze znakiem `!`.

## Ponowny import

Każda operacja dostaje identyfikator wyliczony z jej treści. Ten sam plik albo pliki o nachodzących okresach nie tworzą duplikatów, a dwie prawdziwe identyczne opłaty pozostają dwiema. Dotyczy to jednego formatu. Nie wczytuj tego samego okresu raz z MT940, a raz z CSV.

## Czego nie obsługujemy

- PDF, XLS i XLSX,
- CSV z innych banków i ze zmienionymi nagłówkami,
- połączenia z bankiem przez API.

Możesz dopisać [własny parser](/przewodniki/rozszerzenia/). Możesz też [zgłosić format](https://github.com/CodeFormers-it/ksefnik/issues): opisz układ pliku, ale zamień nazwy, kwoty i rachunki na zmyślone.
