---
title: Konfiguracja klientów MCP
description: Wpisy dla Claude Code, Claude Desktop, Cursora i Windows oraz rozwiązywanie problemów.
sidebar:
  order: 1
---

Serwer `@ksefnik/mcp` uruchamia klient MCP na Twoim komputerze i rozmawia z nim przez standardowe wejście i wyjście. Nie otwiera portu sieciowego, dopóki nie włączysz [wysyłki faktur](/przewodniki/wysylka-faktury/).

Zanim zaczniesz: Node.js 22.12 lub nowszy i [token KSeF zapisany w pliku](/wprowadzenie/instalacja/).

## Wpis

Ten sam wpis działa w każdym kliencie. Podaj pełne ścieżki, skrót `~` nie zadziała.

```json
{
  "mcpServers": {
    "ksefnik": {
      "command": "npx",
      "args": ["-y", "@ksefnik/mcp"],
      "env": {
        "KSEF_NIP": "5213456784",
        "KSEF_ENV": "production",
        "KSEF_TOKEN_FILE": "/Users/ty/.ksefnik/token",
        "KSEFNIK_DB": "/Users/ty/ksiegowosc/firma.sqlite",
        "KSEFNIK_DIRS": "/Users/ty/ksiegowosc"
      }
    }
  }
}
```

| Klient | Plik |
| --- | --- |
| Claude Code | `.mcp.json` w katalogu projektu |
| Claude Desktop, macOS | `~/Library/Application Support/Claude/claude_desktop_config.json` |
| Claude Desktop, Windows | `%APPDATA%\Claude\claude_desktop_config.json` |
| Cursor | `.cursor/mcp.json` w projekcie albo `~/.cursor/mcp.json` |

Katalog dla `KSEFNIK_DB` i katalogi z `KSEFNIK_DIRS` muszą istnieć. Po zmianie uruchom klienta ponownie. Plik z tą konfiguracją nie zawiera tokenu, tylko ścieżkę do niego. Jeśli wpiszesz token wprost jako `KSEF_TOKEN`, nie dodawaj pliku do repozytorium.

## Windows

`npx` jest tam skryptem, więc uruchom go przez `cmd`. W ścieżkach JSON podwój ukośniki, a kilka katalogów rozdziel średnikiem.

```json
{
  "mcpServers": {
    "ksefnik": {
      "command": "cmd",
      "args": ["/c", "npx", "-y", "@ksefnik/mcp"],
      "env": {
        "KSEF_NIP": "5213456784",
        "KSEF_ENV": "production",
        "KSEF_TOKEN_FILE": "C:\\Users\\ty\\.ksefnik\\token",
        "KSEFNIK_DB": "C:\\ksiegowosc\\firma.sqlite",
        "KSEFNIK_DIRS": "C:\\ksiegowosc;D:\\wyciagi"
      }
    }
  }
}
```

Na Windows program nie sprawdza, kto może czytać plik z tokenem. Zadbaj o to w uprawnieniach pliku.

## Sprawdzenie

Napisz do agenta: „Pobierz faktury kosztowe z ostatniego tygodnia i podaj ich liczbę”. Jeśli serwer się nie uruchamia, włącz go ręcznie z tymi samymi zmiennymi:

```bash
KSEF_NIP=5213456784 KSEF_TOKEN_FILE=~/.ksefnik/token npx -y @ksefnik/mcp
```

Poprawnie skonfigurowany serwer czeka bez komunikatu, przerwiesz go przez Ctrl+C. Błąd zostanie wypisany i program się zakończy.

| Objaw | Przyczyna |
| --- | --- |
| Komunikat o `KSEF_NIP`, `KSEF_ENV` lub danych logowania | Zobacz [ustawienia](/wprowadzenie/ustawienia/) |
| `Path is outside the allowed directories` | Dodaj katalog do `KSEFNIK_DIRS` |
| `Hidden and private files are never read or written` | Ścieżka prowadzi przez katalog lub plik zaczynający się od kropki, do bazy albo do pliku z tokenem. Przenieś dokument w inne miejsce |
| Agent nie widzi `send-invoice` | Wysyłka jest wyłączona, brakuje `KSEFNIK_SEND` równego `approve` |
| Dane zniknęły po ponownym uruchomieniu | Brakuje `KSEFNIK_DB` |
| Lista faktur jest pusta | Sprawdź `KSEF_ENV`: bez niego używane jest środowisko testowe |

Obsługę kilku firm opisuje [osobny przewodnik](/przewodniki/kilka-firm/). Zamiast `@ksefnik/mcp` można uruchomić `ksefnik mcp`, to ten sam serwer.
