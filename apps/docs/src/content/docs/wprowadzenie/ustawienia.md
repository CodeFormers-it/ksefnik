---
title: Ustawienia
description: Zmienne środowiskowe serwera MCP i programu ksefnik.
sidebar:
  order: 4
---

Te same zmienne czytają serwer MCP i program `ksefnik`. W terminalu część z nich można zastąpić opcją, która ma pierwszeństwo. Biblioteka nie czyta żadnych zmiennych, wszystko podajesz w kodzie.

## Firma i logowanie

| Zmienna | Znaczenie | Opcja CLI |
| --- | --- | --- |
| `KSEF_NIP` | NIP firmy, 10 cyfr. Wymagany | `--nip` |
| `KSEF_ENV` | `production`, `demo` albo `test`. Domyślnie `test` | `--env` |
| `KSEF_TOKEN_FILE` | Plik z tokenem KSeF, uprawnienia `600` | `--token-file` |
| `KSEF_TOKEN` | Token wprost. Używany, gdy nie ma `KSEF_TOKEN_FILE` | brak |
| `KSEF_CERT_FILE` | Certyfikat KSeF w formacie PEM | brak |
| `KSEF_CERT_KEY_FILE` | Klucz prywatny certyfikatu, uprawnienia `600` | brak |
| `KSEF_CERT_KEY_PASSWORD_FILE` | Plik z hasłem do klucza, uprawnienia `600` | brak |
| `KSEF_SIMULATOR` | `1` zastępuje KSeF pustą atrapą, bez logowania | `--simulator` |

Podaj token albo certyfikat, nigdy oba naraz. Zmienne z tej tabeli mają też nazwy z przedrostkiem `KSEFNIK_`, na przykład `KSEFNIK_NIP`. Gdy ustawisz obie, wygrywa `KSEF_`.

Tokenu nie można podać w opcji programu, bo wiersz poleceń widzą inni użytkownicy systemu i zostaje on w historii powłoki.

## Dane i pliki

| Zmienna | Znaczenie |
| --- | --- |
| `KSEFNIK_DB` | Plik SQLite z fakturami, wyciągami i decyzjami (w CLI także `--db`). Bez niego dane znikają po zamknięciu programu |
| `KSEFNIK_DIRS` | Katalogi, w których narzędzia MCP mogą czytać i zapisywać pliki. Kilka rozdziel znakiem `:`, na Windows `;`. Bez tej zmiennej dozwolony jest katalog, w którym uruchomiono serwer, chyba że to katalog główny dysku albo katalog domowy |
| `KSEFNIK_HOME` | Katalog na PIN, blokadę STOP i dziennik. Domyślnie `~/.ksefnik` |

Nawet w dozwolonych katalogach narzędzia MCP nie ruszają plików i katalogów, których nazwa zaczyna się od kropki, bazy, plików z tokenem i certyfikatem ani katalogu `KSEFNIK_HOME`.

`KSEFNIK_DIRS` nie dotyczy poleceń CLI. Program w terminalu ma takie same prawa jak Ty.

## Zgoda na wysyłkę

Działa tylko w serwerze MCP. Opis: [wysyłka faktury ze zgodą właściciela](/przewodniki/wysylka-faktury/).

| Zmienna | Znaczenie |
| --- | --- |
| `KSEFNIK_SEND` | `approve` włącza prośby o wysłanie. Domyślnie `off` |
| `KSEFNIK_APPROVAL_PORT` | Port strony zgody na `127.0.0.1`. Domyślnie dowolny wolny |
| `KSEFNIK_APPROVAL_URL` | Adres pośrednika HTTPS przed stroną zgody, potrzebny na telefonie. Wymaga `https`, z wyjątkiem `localhost` i `127.0.0.1`. Bez ścieżki |
| `KSEFNIK_NOTIFY_URL` | Temat ntfy, na który trafi powiadomienie. Wymaga `https`, z wyjątkami jak wyżej |

## Gdy ustawienia są błędne

Program kończy pracę z komunikatem i kodem 1. Nigdy nie przełącza się sam na dane testowe.

| Komunikat zaczyna się od | Przyczyna |
| --- | --- |
| `Set KSEF_NIP` | Brak NIP-u |
| `KSEF_NIP is not a valid NIP` | Zła liczba cyfr albo suma kontrolna |
| `No KSeF credentials` | Brak tokenu i certyfikatu |
| `Secret file ... is readable by other users` | Uruchom `chmod 600` na wskazanym pliku |
| `Directory from KSEFNIK_DIRS does not exist` | Literówka w ścieżce. Skrót `~` nie działa w pliku JSON, podaj pełną ścieżkę |
