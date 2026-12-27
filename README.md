<p align="center">
  <a href="https://ksefnik.pl/">
    <img src="assets/ksefnik.webp" alt="ksefnik" width="220" />
  </a>
  &nbsp;&nbsp;&nbsp;
  <a href="https://codeformers.it/">
    <img src="assets/codeformers-github.png" alt="CodeFormers.it" width="280" />
  </a>
</p>

<h1 align="center">Ksefnik: faktury z KSeF i wyciągi bankowe w jednym miejscu</h1>

<p align="center">
  Otwarte narzędzia do Krajowego Systemu e-Faktur (KSeF 2.0) dla TypeScript i Node.js.<br />
  Pobierają faktury, dopasowują je do przelewów i mówią, czego brakuje do zamknięcia miesiąca.<br />
  Działają jako biblioteka, program w terminalu i serwer MCP dla Claude, Cursora i innych agentów AI.
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@ksefnik/mcp"><img src="https://img.shields.io/npm/v/@ksefnik/mcp?label=%40ksefnik%2Fmcp&color=cb3837" alt="npm @ksefnik/mcp" /></a>
  <a href="https://www.npmjs.com/package/@ksefnik/core"><img src="https://img.shields.io/npm/v/@ksefnik/core?label=%40ksefnik%2Fcore&color=cb3837" alt="npm @ksefnik/core" /></a>
  <a href="https://docs.ksefnik.pl/"><img src="https://img.shields.io/badge/dokumentacja-docs.ksefnik.pl-2563eb" alt="Dokumentacja" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/licencja-MIT-yellow.svg" alt="Licencja MIT" /></a>
</p>

---

## Do czego to służy

Co miesiąc trzeba odpowiedzieć na te same pytania: czy mamy wszystkie faktury, za co nie ma dokumentu,
co jeszcze nie jest zapłacone. Ksefnik odpowiada na nie z dwóch źródeł: z KSeF i z wyciągów bankowych.

- **KSeF.** Pobiera faktury sprzedaży i kosztów razem z oryginalnym XML. Jeśli brakuje choć jednego
  dokumentu, zgłasza błąd, a nie niepełną listę.
- **Bank.** Czyta MT940 z ING i Santander/Erste, CAMT.052 i CAMT.053 oraz CSV z mBanku, ING, PKO BP
  i Santandera. Rozpoznaje numer KSeF także wtedy, gdy bank złamał go na kilka linii.
- **Raport miesiąca.** Pokazuje płatności bez faktury, faktury bez płatności, dni bez wyciągu
  i przelewy bez numeru KSeF, który jest [obowiązkowy od 1 stycznia 2027 r.](https://www.gov.pl/web/finanse/ostatni-etap-wdrozenia-ksef-zmiany-od-1-stycznia-2027-r)
- **Przelewy.** Przygotowuje plik MultiCash PLI (Elixir-0) z numerami KSeF w tytułach. Najpierw
  sprawdza rachunki na białej liście. Plik importujesz i podpisujesz w banku.
- **Wysyłka faktur.** Agent AI może tylko poprosić o wysłanie. Decyduje właściciel, kodem PIN.

## Start z agentem AI

Zapisz token KSeF w pliku, który możesz odczytać tylko Ty:

```bash
mkdir -p ~/.ksefnik && chmod 700 ~/.ksefnik
(umask 077 && cat > ~/.ksefnik/token)   # wklej token, Enter, Ctrl+D
```

Dodaj serwer do konfiguracji klienta MCP (Claude Code: `.mcp.json`, Claude Desktop:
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

Potem wystarczy napisać: „Pobierz faktury z grudnia, wczytaj wyciągi z katalogu 12.2026 i pokaż,
czego brakuje do zamknięcia miesiąca”.

Dla kilku firm dodaj kilka wpisów, każdy z własnym NIP-em, tokenem i bazą. Na Windows zamiast
`npx` podaj `"command": "cmd"` i `"args": ["/c", "npx", "-y", "@ksefnik/mcp"]`.

### Narzędzia MCP

| Narzędzie | Co robi |
| --- | --- |
| `sync-invoices` | Pobiera faktury z KSeF, na życzenie zapisuje XML i PDF do katalogu |
| `query-invoices`, `get-invoice` | Szukają w pobranych fakturach, pokazują pozycje, termin i rachunek |
| `import-bank`, `list-transactions` | Wczytują pliki wyciągów i przeszukują operacje |
| `month-report` | Raport do zamknięcia miesiąca |
| `reconcile`, `get-unmatched`, `confirm-match` | Dopasowują faktury do przelewów i zapamiętują Twoje decyzje |
| `prepare-payments` | Tworzy plik przelewów do podpisania w banku |
| `validate-invoice` | Sprawdza lokalny plik FA(2) lub FA(3) |
| `send-invoice`, `send-status` | Proszą właściciela o zgodę na wysłanie faktury (domyślnie wyłączone) |
| `get-upo` | Pobiera urzędowe poświadczenie odbioru wysłanej faktury |

## Start w terminalu

```bash
npm install -g @ksefnik/cli
export KSEF_NIP=5213456784 KSEF_ENV=production KSEF_TOKEN_FILE=~/.ksefnik/token

ksefnik month 2026-12 --bank wyciagi/*.sta        # raport miesiąca
ksefnik fetch --from 2026-12-01 --to 2026-12-31 --save-dir faktury/12.2026
ksefnik bank wyciag.sta                           # co jest w wyciągu, bez łączenia z KSeF
ksefnik pay <numer KSeF> --from-account 61109010140000071219812874 \
  --sender "Moja firma" --date 2027-01-10 --out przelewy.pli
ksefnik send faktura.xml                          # pokazuje fakturę i pyta o zgodę
```

## Start w kodzie

```bash
npm install @ksefnik/core @ksefnik/http
```

```ts
import { readFileSync } from 'node:fs'
import { createKsefnik } from '@ksefnik/core'
import { createHttpAdapter } from '@ksefnik/http'

const nip = '5213456784'
const environment = 'production'

const adapter = createHttpAdapter({ nip, environment, token: process.env.KSEF_TOKEN! })
const ksef = createKsefnik({ config: { nip, environment }, adapter })

await ksef.invoices.fetch({ from: '2026-12-01', to: '2026-12-31', includeXml: true })
await ksef.bank.import(readFileSync('wyciag.sta'))

const report = await ksef.reconciliation.month('2026-12')
console.log(`Płatności bez faktury: ${report.paymentsWithoutInvoice.length}`)
console.log(`Nieopłacone faktury: ${report.unpaidCosts.length}`)
```

Kwoty są liczbami całkowitymi w groszach (lub innej najmniejszej jednostce waluty). Dane domyślnie
żyją w pamięci; trwały zapis daje `storage: new SqliteStorage('firma.sqlite')`.

## Ustawienia

| Zmienna | Znaczenie |
| --- | --- |
| `KSEF_NIP` | NIP firmy |
| `KSEF_ENV` | `production`, `demo` albo `test` (domyślnie `test`) |
| `KSEF_TOKEN_FILE` | Plik z tokenem KSeF o uprawnieniach `600`. Token wprost: `KSEF_TOKEN` |
| `KSEF_CERT_FILE`, `KSEF_CERT_KEY_FILE`, `KSEF_CERT_KEY_PASSWORD_FILE` | Logowanie certyfikatem KSeF zamiast tokenem |
| `KSEFNIK_DB` | Plik SQLite. Bez niego dane znikają po zamknięciu programu |
| `KSEFNIK_DIRS` | Katalogi, w których serwer MCP może czytać i zapisywać pliki |
| `KSEFNIK_SEND` | `approve` włącza prośby o wysłanie faktury (domyślnie `off`) |
| `KSEFNIK_APPROVAL_PORT` | Stały port strony zgody na `127.0.0.1` (domyślnie losowy) |
| `KSEFNIK_APPROVAL_URL` | Adres https tej strony, jeśli chcesz decydować z telefonu |
| `KSEFNIK_NOTIFY_URL` | Temat ntfy, który dostanie powiadomienie bez danych z faktury |
| `KSEF_SIMULATOR` | `1` zastępuje KSeF pustą atrapą bez sieci, do testów integracji |

## Bezpieczeństwo

**Zgoda właściciela.** Faktury wysłanej do KSeF nie da się usunąć, można ją tylko skorygować.
Dlatego `send-invoice` niczego nie wysyła. Tworzy prośbę i podaje link do lokalnej strony z opisem
faktury zwykłym językiem. Bez PIN-u i bez odpowiedzi w ciągu 15 minut faktura nie wychodzi. Wysłany
zostaje dokładnie ten dokument, który widział właściciel.

```bash
ksefnik approval set-pin   # raz, we własnym terminalu
ksefnik stop               # natychmiast blokuje wysyłkę we wszystkich procesach
ksefnik resume             # odblokowuje, wymaga PIN-u
```

Każda prośba, decyzja i błędny PIN trafia do `~/.ksefnik/audit.jsonl`.

**Przelewy.** Agent nie doda do pliku faktury, która wygląda na zapłaconą, była już w poprzednim
pliku, została skorygowana albo ma rachunek spoza białej listy. Wyjątek może zrobić tylko człowiek,
poleceniem `ksefnik pay`. Pieniądze ruszają dopiero po podpisie w banku.

**Czego to nie zapewnia.** Zgoda chroni przed pomyłką agenta, który korzysta z narzędzi MCP. Agent
z pełnym dostępem do terminala na Twoim koncie może odczytać ten sam token co Ty. Do pobierania
faktur wygeneruj więc w KSeF token tylko z uprawnieniem do odczytu.

**Dane.** Program łączy się z serwerami Ministerstwa Finansów, a z adresem powiadomień tylko wtedy,
gdy go podasz. Nie zbiera statystyk. Zgłaszanie podatności opisuje [SECURITY.md](SECURITY.md).

## Czego jeszcze nie ma

- tworzenia XML faktury z danych (wysyłany jest gotowy plik FA(3)),
- wysyłki wsadowej i trybów offline z kodami QR,
- zarządzania uprawnieniami, tokenami i certyfikatami KSeF.

Jeśli potrzebujesz pełnego klienta API, zobacz
[ksef-client-ts](https://github.com/Flopsstuff/ksef-client-ts).

## Pakiety

| Pakiet | Zawartość |
| --- | --- |
| [`@ksefnik/mcp`](packages/mcp) | Serwer MCP i zgoda właściciela |
| [`@ksefnik/cli`](packages/cli) | Program `ksefnik` |
| [`@ksefnik/core`](packages/core) | Wyciągi, dopasowanie, raport miesiąca, zapis danych |
| [`@ksefnik/http`](packages/http) | Klient API KSeF 2.0 |
| [`@ksefnik/simulator`](packages/simulator) | Sztuczny KSeF do testów |
| [`@ksefnik/shared`](packages/shared) | Wspólne typy |

Wymagany Node.js 22.12 lub nowszy. Przed wersją 1.0 interfejs może się zmieniać między wydaniami,
zmiany opisuje [CHANGELOG.md](CHANGELOG.md).

## Rozwój

```bash
git clone https://github.com/CodeFormers-it/ksefnik.git
cd ksefnik
pnpm install
pnpm test
pnpm build && pnpm typecheck
```

Zgłoszenia i poprawki są mile widziane. Wyciąg, którego Ksefnik nie czyta, to najcenniejsze
zgłoszenie: opisz jego układ, ale zamień nazwy, kwoty i numery rachunków na zmyślone.

## Licencja

MIT. Projekt prowadzi [CodeFormers.it](https://codeformers.it/).
