# @ksefnik/mcp

Serwer MCP [Ksefnika](https://ksefnik.pl/). Dzięki niemu Claude, Cursor i inni agenci AI pobierają
faktury z KSeF, czytają wyciągi bankowe i mówią, czego brakuje do zamknięcia miesiąca. Fakturę do
KSeF agent wyśle tylko za zgodą właściciela.

Dokumentacja: [docs.ksefnik.pl](https://docs.ksefnik.pl/)

## Konfiguracja

Wymagany Node.js 22.12 lub nowszy. Zapisz token KSeF w pliku, który możesz odczytać tylko Ty:

```bash
mkdir -p ~/.ksefnik && chmod 700 ~/.ksefnik
(umask 077 && cat > ~/.ksefnik/token)   # wklej token, Enter, Ctrl+D
```

Dodaj serwer do konfiguracji klienta (Claude Code: `.mcp.json`, Claude Desktop:
`claude_desktop_config.json`, Cursor: `.cursor/mcp.json`):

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

Jeden serwer obsługuje jedną firmę. Dla kolejnej dodaj drugi wpis z osobnym NIP-em, tokenem i bazą.
Na Windows podaj `"command": "cmd"` i `"args": ["/c", "npx", "-y", "@ksefnik/mcp"]`.

Potem napisz na przykład: „Pobierz faktury z grudnia, wczytaj wyciągi z katalogu 12.2026 i pokaż,
czego brakuje do zamknięcia miesiąca”.

## Narzędzia

| Narzędzie | Co robi |
| --- | --- |
| `sync-invoices` | Pobiera faktury sprzedaży lub kosztów, z `saveDir` zapisuje XML, z `pdf` także PDF |
| `query-invoices` | Szuka w pobranych fakturach, bez łączenia z KSeF |
| `get-invoice` | Pokazuje pozycje, termin i rachunek jednej faktury |
| `validate-invoice` | Sprawdza lokalny plik FA(2) lub FA(3) 20 regułami |
| `import-bank` | Wczytuje pliki MT940, CAMT.052, CAMT.053 i CSV |
| `list-transactions` | Szuka operacji po dacie, kwocie, rachunku lub tekście |
| `month-report` | Raport do zamknięcia miesiąca |
| `reconcile`, `get-unmatched` | Dopasowują faktury do operacji i pokazują, co zostało |
| `confirm-match` | Zapamiętuje Twoją decyzję o fakturze i operacji |
| `prepare-payments` | Tworzy plik przelewów `.pli` lub `.txt` do podpisania w banku |
| `get-upo` | Pobiera UPO wysłanej faktury |
| `send-invoice`, `send-status` | Proszą o zgodę na wysyłkę i sprawdzają decyzję. Tylko z `KSEFNIK_SEND=approve` |

Narzędzia dostają ścieżki plików, a nie ich treść. Istniejących plików nie nadpisują. Nie ruszają też
ukrytych plików i katalogów (z kropką na początku nazwy), bazy danych ani plików z tokenem i kluczem.

`prepare-payments` sprawdza rachunki na białej liście podatników VAT. Odmawia, gdy rachunku na niej
nie ma, faktura wygląda na opłaconą, została skorygowana albo jest już we wcześniejszym pliku. Agent
nie może tego pominąć. Wyjątek robi człowiek w terminalu poleceniem `ksefnik pay`
z pakietu [`@ksefnik/cli`](../cli).

## Ustawienia

| Zmienna | Znaczenie |
| --- | --- |
| `KSEF_NIP` | NIP firmy, wymagany |
| `KSEF_ENV` | `production`, `demo` albo `test` (domyślnie `test`) |
| `KSEF_TOKEN_FILE` | Plik z tokenem o uprawnieniach `600`. Token wprost: `KSEF_TOKEN` |
| `KSEF_CERT_FILE`, `KSEF_CERT_KEY_FILE` | Certyfikat KSeF i jego klucz (PEM) zamiast tokena |
| `KSEF_CERT_KEY_PASSWORD_FILE` | Plik z hasłem do klucza |
| `KSEFNIK_DB` | Plik SQLite. Bez niego dane znikają po zamknięciu serwera |
| `KSEFNIK_DIRS` | Dozwolone katalogi rozdzielone `:` (na Windows `;`). Domyślnie katalog startowy, o ile nie jest to katalog domowy ani `/` |
| `KSEFNIK_SEND` | `off` (domyślnie) albo `approve` |
| `KSEFNIK_APPROVAL_PORT` | Port strony zgody pod adresem `127.0.0.1`, domyślnie dowolny wolny |
| `KSEFNIK_APPROVAL_URL` | Adres HTTPS serwera proxy przed tą stroną, żeby decydować na telefonie |
| `KSEFNIK_NOTIFY_URL` | Temat ntfy na powiadomienia, bez danych z faktury |
| `KSEFNIK_HOME` | Katalog na PIN, blokadę i dziennik, domyślnie `~/.ksefnik` |
| `KSEF_SIMULATOR` | `1` zastępuje KSeF pustą atrapą |

Plik klucza i plik z hasłem też muszą mieć uprawnienia `600`.

## Zgoda właściciela

1. Ustaw PIN we własnym terminalu: `npx @ksefnik/cli approval set-pin`.
2. Dodaj do konfiguracji `"KSEFNIK_SEND": "approve"` i uruchom serwer ponownie.
3. Gdy agent wywoła `send-invoice`, dostanie link do strony na Twoim komputerze. Nic jeszcze nie
   zostało wysłane.
4. Na stronie widzisz opis faktury, ostrzeżenia i link do całego XML. Wpisujesz PIN i wysyłasz albo
   odrzucasz.
5. Wysłany zostaje dokładnie ten dokument, który widzisz. Agent pozna wynik przez `send-status`.

Status `uncertain` oznacza, że połączenie zerwało się w chwili, gdy KSeF mógł już przyjąć fakturę.
Ponowna prośba o ten sam plik jest bezpieczna, bo KSeF odrzuci duplikat i poda numer oryginału.

Brak odpowiedzi w ciągu 15 minut i ponowne uruchomienie serwera oznaczają odmowę. Pięć błędnych
PIN-ów blokuje go na 15 minut, a każda następna blokada trwa dwa razy dłużej. `npx @ksefnik/cli stop` lub przycisk STOP na stronie zatrzymuje całą
wysyłkę. Decyzje zapisuje `~/.ksefnik/audit.jsonl`.

Zgoda chroni przed pomyłką agenta, który używa tych narzędzi. Agent z dostępem do terminala może
sam odczytać token, dlatego do pobierania faktur użyj tokena tylko z prawem odczytu. Więcej w
[SECURITY.md](https://github.com/CodeFormers-it/ksefnik/blob/main/SECURITY.md).

## Użycie w kodzie

```ts
import { createKsefnik } from '@ksefnik/core'
import { createMcpServer, FileAccess } from '@ksefnik/mcp'
import { createKsefSimulator } from '@ksefnik/simulator'

const { adapter } = createKsefSimulator({ scenario: 'happy-path' })
const ksef = createKsefnik({ config: { nip: '5213456784', environment: 'test' }, adapter })
const server = createMcpServer({ ksef, files: new FileAccess([process.cwd()]) })
// server.connect(transport) z @modelcontextprotocol/sdk
```

Bez pola `approval` serwer nie ma narzędzi do wysyłki. Gotowy serwer z ustawieniami ze zmiennych
uruchamia `runStdioServer(process.env)`.

## Licencja

MIT. Część projektu [Ksefnik](https://github.com/CodeFormers-it/ksefnik), który prowadzi
[CodeFormers.it](https://codeformers.it/).
