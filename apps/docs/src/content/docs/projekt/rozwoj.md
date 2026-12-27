---
title: Rozwój projektu i wydania
description: Budowa repozytorium, uruchomienie testów, zgłoszenia i przebieg wydania.
sidebar:
  order: 2
---

Kod jest na [GitHubie](https://github.com/CodeFormers-it/ksefnik), na licencji MIT. Projekt prowadzi [CodeFormers.it](https://codeformers.it/).

## Uruchomienie

```bash
git clone https://github.com/CodeFormers-it/ksefnik.git
cd ksefnik
pnpm install
pnpm build
pnpm typecheck
pnpm test
```

Potrzebne są Node.js 22.12 lub nowszy i pnpm w wersji z pola `packageManager` w `package.json`. `pnpm test` pracuje w trybie obserwowania zmian, jednorazowo uruchomi testy `pnpm test --run`. Testy nie łączą się z KSeF.

## Repozytorium

| Katalog | Zawartość |
| --- | --- |
| `packages/shared` | Typy, schematy, błędy |
| `packages/core` | Cała logika poza komunikacją z KSeF |
| `packages/http` | Klient KSeF 2.0. Zachowania API opisuje `NOTES.md` |
| `packages/simulator` | Sztuczny KSeF |
| `packages/mcp` | Serwer MCP, ustawienia, strona zgody |
| `packages/cli` | Program `ksefnik`, używa ustawień z `packages/mcp` |
| `apps/docs` | Ta strona |
| `tests` | Test całej ścieżki i przykładowe pliki |

Zależności idą w jedną stronę: `shared`, `core`, potem `http` i `simulator`, potem `mcp`, na końcu `cli`.

## Zgłoszenia i poprawki

- Błędy i pomysły: [Issues](https://github.com/CodeFormers-it/ksefnik/issues). Nie dołączaj prawdziwych faktur, wyciągów ani tokenów.
- Podatności: tylko [prywatny formularz](https://github.com/CodeFormers-it/ksefnik/security/advisories/new).
- Zmiany w kodzie: pull request do gałęzi `main`. CI buduje pakiety, sprawdza typy i uruchamia testy. Pull requesty do `prod` od osób spoza organizacji są zamykane automatycznie.

## Wydania

Wszystkie pakiety mają ten sam numer wersji. Wydanie zaczyna się od scalenia zmian do gałęzi `prod`. Dalej działa GitHub Actions:

1. budowa, sprawdzenie typów i testy,
2. podniesienie środkowej części numeru wersji,
3. publikacja w npm z potwierdzeniem pochodzenia (provenance),
4. znacznik `vX.Y.Z` i wydanie na GitHubie,
5. zbudowanie i wdrożenie tej dokumentacji ze znacznika wydania,
6. pull request z numerami wersji z powrotem do `main`.

Do wersji 1.0 zmiany niezgodne wstecz mogą pojawić się w każdym wydaniu. Opisuje je [CHANGELOG](https://github.com/CodeFormers-it/ksefnik/blob/main/CHANGELOG.md).

## Program w jednym pliku

`pnpm build:binary` kompiluje CLI do jednego pliku w katalogu `dist-bin`. Wymaga [Bun](https://bun.sh/). To skrypt pomocniczy: CI go nie uruchamia, a wydania nie zawierają gotowego pliku.
