---
title: Instalacja
description: Instalacja serwera MCP, programu w terminalu i biblioteki oraz przygotowanie tokenu KSeF.
sidebar:
  order: 2
---

Potrzebny jest Node.js 22.12 lub nowszy. Sprawdzisz to poleceniem `node --version`.

## Token KSeF

Token generujesz w aplikacji KSeF. Do pobierania faktur wystarczy uprawnienie do odczytu i taki token jest najbezpieczniejszy. Osobny token z prawem wystawiania faktur utwórz dopiero wtedy, gdy chcesz [wysyłać faktury](/przewodniki/wysylka-faktury/).

Zapisz token w pliku, który możesz odczytać tylko Ty:

```bash
mkdir -p ~/.ksefnik && chmod 700 ~/.ksefnik
(umask 077 && cat > ~/.ksefnik/token)   # wklej token, Enter, Ctrl+D
```

Na macOS i Linuksie program odmówi pracy, gdy plik mogą czytać inni użytkownicy. Zamiast tokenu można użyć [certyfikatu KSeF](/ksef/logowanie/).

## Serwer MCP

Niczego nie instalujesz osobno. Klient MCP uruchamia `npx -y @ksefnik/mcp` z podanymi ustawieniami. Gotowe wpisy dla poszczególnych programów są na stronie [Konfiguracja klientów](/mcp/konfiguracja/).

## Program w terminalu

```bash
npm install -g @ksefnik/cli
ksefnik --help
```

Bez instalacji: `npx -y @ksefnik/cli --help`. Wszystkie polecenia opisuje [strona CLI](/cli/polecenia/).

## Biblioteka

```bash
npm install @ksefnik/core @ksefnik/http
```

| Dodatkowy pakiet | Kiedy jest potrzebny |
| --- | --- |
| `@ksefnik/shared` | Gdy używasz typów, schematów zod albo klas błędów |
| `@ksefnik/simulator` | W testach, bez połączenia z KSeF |

Pakiety są modułami ES. W projekcie użyj `"type": "module"` albo rozszerzenia `.mts`. `@ksefnik/core` zależy od `better-sqlite3`, czyli modułu natywnego.

## Środowiska KSeF

| `KSEF_ENV` | Do czego |
| --- | --- |
| `test` | Domyślne. Środowisko testowe, faktury nie mają mocy prawnej |
| `demo` | Środowisko przedprodukcyjne |
| `production` | Prawdziwe faktury |

Token działa tylko w środowisku, w którym powstał. Pozostałe zmienne zebrano na stronie [Ustawienia](/wprowadzenie/ustawienia/).

## Bez KSeF

`KSEF_SIMULATOR=1` zastępuje KSeF pustą atrapą. Token nie jest wtedy potrzebny, a program nie łączy się z KSeF. Lista faktur jest pusta, więc ten tryb służy do sprawdzenia konfiguracji i pracy z samymi wyciągami.
