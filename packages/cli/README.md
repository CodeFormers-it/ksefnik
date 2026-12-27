# @ksefnik/cli

Program `ksefnik`, część [Ksefnika](https://ksefnik.pl/). Pobiera faktury z KSeF, czyta wyciągi
bankowe i pokazuje w terminalu, czego brakuje do zamknięcia miesiąca.

Dokumentacja: [docs.ksefnik.pl](https://docs.ksefnik.pl/)

## Instalacja

```bash
npm install -g @ksefnik/cli
ksefnik --help
```

Wymagany Node.js 22.12 lub nowszy. Bez instalacji: `npx @ksefnik/cli --help`.

## Pierwsze użycie

```bash
mkdir -p ~/.ksefnik && chmod 700 ~/.ksefnik
(umask 077 && cat > ~/.ksefnik/token)   # wklej token, Enter, Ctrl+D

export KSEF_NIP=5213456784 KSEF_ENV=production KSEF_TOKEN_FILE=~/.ksefnik/token
export KSEFNIK_DB=~/ksiegowosc/firma.sqlite   # katalog musi istnieć

ksefnik month 2027-01 --bank wyciagi/*.sta
```

`month` pobiera sprzedaż i koszty z danego miesiąca oraz z miesięcy sąsiednich, bo faktury często
opłaca się później. Potem pokazuje płatności bez faktury, nieopłacone faktury, dni bez wyciągu
i przelewy bez numeru KSeF.

## Polecenia

| Polecenie | Co robi |
| --- | --- |
| `month <RRRR-MM>` | Raport miesiąca. `--bank <pliki...>` wczytuje wyciągi, `--offline` korzysta tylko z bazy |
| `fetch --from <data> --to <data>` | Pobiera faktury kosztowe, z `--subject sales` sprzedażowe |
| `bank <pliki...>` | Pokazuje zawartość wyciągów MT940, CAMT.052, CAMT.053 i CSV |
| `reconcile --from <data> --to <data> --bank <pliki...>` | Dopasowuje faktury z okresu do operacji |
| `pay <numery KSeF...>` | Tworzy plik przelewów za faktury kosztowe, do podpisania w banku |
| `validate <pliki...>` | Sprawdza pliki XML FA(2) i FA(3) 20 regułami |
| `send <plik>` | Pokazuje fakturę FA(3), pyta o zgodę i wysyła. `--yes` pomija pytanie |
| `upo <numer KSeF> --session <sesja> --out <plik>` | Zapisuje UPO wysłanej faktury |
| `approval set-pin` | Ustawia PIN do zgody na wysyłkę, o którą prosi agent AI |
| `stop` | Blokuje wysyłkę we wszystkich procesach Ksefnika na tym koncie |
| `resume` | Odblokowuje wysyłkę. Pyta o PIN, jeśli jest ustawiony |
| `mcp` | Uruchamia serwer MCP, tak samo jak pakiet [`@ksefnik/mcp`](../mcp) |

`fetch` z opcją `--save-dir <katalog>` zapisuje XML, a z dodatkowym `--pdf` także PDF.
`month`, `fetch`, `bank` i `reconcile` mają opcję `--format table` (domyślnie) lub `--format json`.

`bank`, `validate`, `stop`, `resume` i `approval` działają bez NIP-u i logowania. Pozostałe
polecenia potrzebują NIP-u i tokena lub certyfikatu, także `month --offline`.

## Opcje ogólne

Podaje się je przed poleceniem. Mają pierwszeństwo przed zmiennymi środowiskowymi.

| Opcja | Zmienna | Znaczenie |
| --- | --- | --- |
| `--nip <nip>` | `KSEF_NIP` | NIP firmy |
| `--env <środowisko>` | `KSEF_ENV` | `production`, `demo` albo `test` (domyślnie `test`) |
| `--token-file <plik>` | `KSEF_TOKEN_FILE` | Plik z tokenem o uprawnieniach `600` |
| `--db <plik>` | `KSEFNIK_DB` | Baza SQLite. Bez niej dane znikają po zakończeniu polecenia |
| `--simulator` | `KSEF_SIMULATOR=1` | Pusta atrapa zamiast KSeF |

Tokena nie da się podać jako opcji, bo zostałby w historii terminala. Można go podać w zmiennej
`KSEF_TOKEN`. Logowanie certyfikatem włączają `KSEF_CERT_FILE` i `KSEF_CERT_KEY_FILE`, a hasło do
klucza podaje plik z `KSEF_CERT_KEY_PASSWORD_FILE`.

## Plik przelewów

```bash
ksefnik pay 1234563218-20270105-0A1B2C3D4E5F-50 \
  --from-account 61109010140000071219812874 --sender "Moja Firma Sp. z o.o." \
  --date 2027-01-15 --out przelewy.pli
```

Faktury muszą być w bazie `--db`, więc najpierw użyj `month` lub `fetch`. Plik w formacie MultiCash
PLI (Elixir-0) musi mieć końcówkę `.pli` lub `.txt`. Kodowanie zmienia
`--encoding windows-1250` (domyślnie `cp852`).

Polecenie sprawdza rachunki na białej liście podatników VAT. Plik nie powstanie, gdy choć jedna
faktura budzi wątpliwości, na przykład wygląda na opłaconą albo została skorygowana. Dwie odmowy
możesz świadomie pominąć, podając numery KSeF:

- `--accept-unlisted <numery...>`: rachunku nie ma na białej liście,
- `--again <numery...>`: faktura jest już we wcześniejszym pliku.

Numery faktur do zapłaty podaj przed tymi opcjami.

## Przykłady

```bash
# Faktury kosztowe z grudnia jako XML i PDF
ksefnik fetch --from 2026-12-01 --to 2026-12-31 --save-dir faktury/12.2026 --pdf

# Sam wyciąg, bez KSeF
ksefnik bank wyciag.sta

# Raport do dalszego przetwarzania
ksefnik month 2026-12 --bank wyciag.sta --format json > raport.json

# Sprawdzenie i wysłanie faktury na środowisko testowe
ksefnik validate faktura.xml
ksefnik --env test send faktura.xml
```

`send` wypisuje `ksefReference` i `sessionReference`. Zachowaj oba, bo są potrzebne do `upo`.
Faktury wysłanej do KSeF nie da się usunąć, można ją tylko skorygować.

Błąd kończy program kodem 1. Tak samo `validate`, gdy faktura ma błędy, i `upo`, gdy
poświadczenia jeszcze nie ma.

## Licencja

MIT. Część projektu [Ksefnik](https://github.com/CodeFormers-it/ksefnik), który prowadzi
[CodeFormers.it](https://codeformers.it/).
