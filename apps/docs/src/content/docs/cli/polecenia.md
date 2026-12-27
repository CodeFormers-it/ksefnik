---
title: Polecenia ksefnik
description: Wszystkie polecenia i opcje programu ksefnik w terminalu.
sidebar:
  order: 1
---

```bash
npm install -g @ksefnik/cli
ksefnik --help
ksefnik month --help
```

Program nie ma trybu interaktywnego. Pyta tylko o potwierdzenie wysyłki i o PIN.

## Opcje wspólne

Podaje się je przed nazwą polecenia. Mają pierwszeństwo przed [zmiennymi środowiskowymi](/wprowadzenie/ustawienia/).

| Opcja | Znaczenie |
| --- | --- |
| `--nip <nip>` | NIP firmy |
| `--env <environment>` | `production`, `demo` albo `test` (domyślnie) |
| `--token-file <path>` | Plik z tokenem KSeF |
| `--db <path>` | Plik SQLite. Bez niego dane żyją tylko do końca polecenia |
| `--simulator` | Pusta atrapa zamiast KSeF |
| `-V`, `--version` | Wersja programu |
| `-h`, `--help` | Pomoc, także dla każdego polecenia |

NIP-u i danych logowania nie wymagają `bank`, `validate`, `stop`, `resume` i `approval set-pin`. `month --offline` potrzebuje tylko NIP-u. Pozostałe polecenia wymagają też tokenu lub certyfikatu, także `pay`.

## Polecenia

### month

Raport miesiąca. Najpierw wczytuje wyciągi i pobiera faktury z trzech miesięcy. [Opis raportu](/przewodniki/zamkniecie-miesiaca/).

```bash
ksefnik month 2027-01 --bank wyciagi/*.sta
```

| Opcja | Znaczenie |
| --- | --- |
| `<month>` | Wymagany, `YYYY-MM` |
| `--bank <files...>` | Wyciągi do wczytania |
| `--offline` | Nie łączy się z KSeF i nie wymaga logowania, korzysta z `--db` |
| `--format <format>` | `table` (domyślnie) albo `json` |

### fetch

Pobiera faktury z KSeF. [Szczegóły](/przewodniki/pobieranie-faktur/).

```bash
ksefnik fetch --from 2026-12-01 --to 2026-12-31 --save-dir faktury/12.2026 --pdf
```

| Opcja | Znaczenie |
| --- | --- |
| `--from <date>`, `--to <date>` | Wymagane. Pierwszy i ostatni dzień |
| `--subject <side>` | `cost` (domyślnie) albo `sales` |
| `--save-dir <dir>` | Zapisuje pliki XML |
| `--pdf` | Zapisuje też PDF, wymaga `--save-dir` |
| `--format <format>` | `table` albo `json` (bez XML w wyniku) |

### bank

Pokazuje zawartość wyciągów. Niczego nie zapisuje i nie łączy się z KSeF.

```bash
ksefnik bank wyciag.sta
```

| Opcja | Znaczenie |
| --- | --- |
| `<files...>` | Wymagane. [Pliki wyciągów](/bank/formaty/) |
| `--format <format>` | `table` albo `json` |

### reconcile

Pobiera faktury z podanego okresu i dopasowuje je do operacji. Do zamknięcia miesiąca lepsze jest `month`.

```bash
ksefnik reconcile --from 2027-01-01 --to 2027-01-31 --bank wyciag.sta
```

| Opcja | Znaczenie |
| --- | --- |
| `--from <date>`, `--to <date>` | Wymagane |
| `--bank <files...>` | Wymagane |
| `--format <format>` | `table` albo `json` |

Z opcją `--db` w dopasowaniu biorą udział wszystkie operacje z bazy, nie tylko z podanych plików.

### pay

Tworzy plik przelewów za faktury zapisane w bazie. Zasady są te same co w narzędziu MCP, ale tylko tutaj można zrobić wyjątek. [Opis](/przewodniki/platnosci-2027/).

```bash
ksefnik --db firma.sqlite pay 1234563218-20261210-0100A0B1C2D3-CE \
  --from-account 19105000000000000000000001 --sender "Alfa Sp. z o.o." \
  --date 2027-02-10 --out przelewy-2027-02-10.pli
```

| Opcja | Znaczenie |
| --- | --- |
| `<ksefNumbers...>` | Wymagane. Numery KSeF faktur |
| `--from-account <nrb>` | Wymagany. Własny rachunek |
| `--sender <name>` | Wymagana. Nazwa firmy |
| `--date <date>` | Wymagana. Data wykonania |
| `--out <file>` | Wymagany. Nowy plik `.pli` albo `.txt` |
| `--encoding <name>` | `cp852` (domyślnie) albo `windows-1250` |
| `--accept-unlisted <ksefNumbers...>` | Zapłać mimo rachunku spoza białej listy |
| `--again <ksefNumbers...>` | Zapłać mimo że faktura jest już we wcześniejszym pliku |

Obie ostatnie opcje przyjmują listę numerów KSeF i dotyczą tylko tych faktur. Numery te podaj także jako faktury do zapłaty.

### validate

Sprawdza pliki FA(2) i FA(3) [regułami](/referencja/walidacja/). Kod wyjścia 1 oznacza błędy.

```bash
ksefnik validate faktura.xml korekta.xml
```

### send

Pokazuje fakturę, pyta o zgodę i wysyła ją do KSeF. Wynik to JSON z `ksefReference` i `sessionReference`. Zachowaj oba, są potrzebne do UPO.

```bash
ksefnik send faktura.xml
```

| Opcja | Znaczenie |
| --- | --- |
| `<file>` | Wymagany. [Dozwolone schematy](/ksef/wysylka-i-upo/) |
| `--yes` | Wysyła bez pytania. Potrzebne w skryptach |

### upo

Pobiera urzędowe poświadczenie odbioru. Kod wyjścia 1 oznacza, że UPO nie jest jeszcze gotowe.

```bash
ksefnik upo 5213456784-20261215-0100A0B1C2D5-9E --session NUMER-SESJI --out upo.xml
```

| Opcja | Znaczenie |
| --- | --- |
| `<ksefNumber>` | Wymagany |
| `--session <reference>` | Wymagana. `sessionReference` z wyniku `send` |
| `--out <file>` | Wymagany. Nowy plik |

### stop, resume, approval set-pin

| Polecenie | Co robi |
| --- | --- |
| `ksefnik stop` | Blokuje wysyłkę we wszystkich procesach użytkownika |
| `ksefnik resume` | Odblokowuje. Pyta o PIN, jeśli jest ustawiony |
| `ksefnik approval set-pin` | Ustawia PIN do [zgody na wysyłkę](/przewodniki/wysylka-faktury/). Zmiana wymaga starego PIN-u |

PIN można wpisać tylko w terminalu. Nie przyjmujemy go z potoku ani ze zmiennej.

### mcp

`ksefnik mcp` uruchamia ten sam [serwer MCP](/mcp/konfiguracja/) co pakiet `@ksefnik/mcp`.

## W skryptach

- Dane idą na standardowe wyjście, ostrzeżenia i błędy na wyjście błędów.
- Błąd kończy program kodem 1.
- `--format json` podaje kwoty w groszach.
- Program nie czyta pliku `.env`.
