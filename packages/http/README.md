# @ksefnik/http

Klient API KSeF 2.0 dla Node.js, część [Ksefnika](https://ksefnik.pl/). Loguje się tokenem lub
certyfikatem, pobiera faktury z oryginalnym XML, wysyła faktury i pobiera UPO.

Dokumentacja: [docs.ksefnik.pl](https://docs.ksefnik.pl/). Szczegóły rozmowy z KSeF opisuje
[NOTES.md](https://github.com/CodeFormers-it/ksefnik/blob/main/packages/http/NOTES.md).

## Instalacja

```bash
npm install @ksefnik/http
```

Wymagany Node.js 22.12 lub nowszy. Pakiet działa tylko jako moduł ESM.

## Logowanie tokenem i pobieranie

```ts
import { createHttpAdapter } from '@ksefnik/http'

const ksef = createHttpAdapter({
  nip: '5213456784',
  environment: 'test', // 'test', 'demo' albo 'production'
  token: process.env.KSEF_TOKEN!,
})

const costs = await ksef.fetchInvoices({
  from: '2027-01-01',
  to: '2027-01-31',
  subjectType: 'Subject2', // koszty; 'Subject1' to sprzedaż
  includeXml: true,
})
console.log(costs.map((invoice) => invoice.invoiceNumber))

await ksef.closeSession?.()
```

Klient loguje się przy pierwszym wywołaniu i sam odświeża sesję. Klucz publiczny Ministerstwa
Finansów pobiera z KSeF. Same daty oznaczają całe dni w Polsce, a zakres może być dowolnie długi.
Gdy brakuje choć jednego dokumentu albo jego skrót się nie zgadza, wywołanie kończy się błędem.

`dateType` wybiera datę, której dotyczy zakres: `Invoicing` (przyjęcie przez KSeF, domyślnie),
`Issue` (data na fakturze) lub `PermanentStorage` (trwały zapis w KSeF).

## Logowanie certyfikatem

```ts
import { readFileSync } from 'node:fs'
import { createHttpAdapter } from '@ksefnik/http'

const ksef = createHttpAdapter({
  nip: '5213456784',
  environment: 'test',
  certificate: {
    certificatePem: readFileSync('ksef.crt', 'utf8'),
    privateKeyPem: readFileSync('ksef.key', 'utf8'),
    passphrase: process.env.KEY_PASSWORD, // gdy klucz jest zaszyfrowany
  },
})
await ksef.initSession?.()
```

Potrzebny jest certyfikat KSeF typu 1 (do uwierzytelniania) w formacie PEM z kluczem RSA od 2048
bitów albo EC P-256. Podaj token albo certyfikat, nigdy oba.

## Wysyłka i UPO

```ts
import { readFileSync } from 'node:fs'
import {
  createHttpAdapter,
  KsefInvoiceRejectedError,
  KsefSendUncertainError,
} from '@ksefnik/http'

const nip = '5213456784'
const ksef = createHttpAdapter({ nip, environment: 'test', token: process.env.KSEF_TOKEN! })

try {
  const sent = await ksef.sendInvoice({ xml: readFileSync('faktura.xml', 'utf8'), nip })
  console.log(sent.ksefReference)

  // Zapisz sessionReference: bez niego nie pobierzesz UPO.
  const upo = await ksef.getUpo(sent.ksefReference, sent.sessionReference)
  if (upo.status === 'confirmed') console.log(upo.upoXml)
} catch (error) {
  if (error instanceof KsefInvoiceRejectedError) {
    console.error(error.message, error.originalKsefNumber) // numer oryginału przy duplikacie
  } else if (error instanceof KsefSendUncertainError) {
    console.error('Nie wiadomo, czy KSeF ma fakturę. Sesja:', error.sessionReference)
  } else throw error
}
```

`sendInvoice` wysyła od razu i czeka na numer KSeF. Faktury w KSeF nie da się usunąć, można ją tylko
skorygować. Przyjmowany jest gotowy XML FA(3), a na środowisku testowym także FA(2). Status UPO
`pending` oznacza, że trzeba zapytać ponownie za chwilę. Po `KsefSendUncertainError` możesz wysłać
ten sam plik jeszcze raz: jeśli KSeF już go ma, odpowie błędem duplikatu z numerem oryginału.

## Jeden klient to jedna firma

KSeF liczy żądania dla pary firma i adres IP. Klient liczy je tak samo, ale tylko w swojej
instancji. Utwórz więc jeden klient dla każdej firmy i używaj go wielokrotnie.

| Operacja | na sekundę | na minutę | na godzinę |
| --- | --- | --- | --- |
| Lista faktur, bez XML | 8 | 16 | 20 |
| Eksport, z `includeXml` | 8 | 16 | 20 |
| Pobranie jednego XML | 8 | 16 | 64 |
| Wysłanie faktury | 10 | 30 | 180 |

Na wolne miejsce klient czeka do 60 sekund. Gdy trzeba czekać dłużej, zgłasza `KsefRateLimitError`.
Pełną listę zawiera `RATE_LIMITS`. Wyższe limity firmy podasz w `client.rateLimits`.

## Błędy

Każdy dziedziczy po `KsefApiError` z polami `statusCode`, `detailCode` i `requestId`.

| Klasa | Kiedy |
| --- | --- |
| `KsefAuthError` | Nieudane logowanie, brak sesji lub uprawnienia |
| `KsefRateLimitError` | Wyczerpany limit, w `retryAfter` liczba sekund |
| `KsefInvoiceRejectedError` | KSeF odrzucił fakturę, powód w `message` |
| `KsefSendUncertainError` | Połączenie zerwane, wynik wysyłki nieznany |

## Opcje `client`

| Opcja | Domyślnie | Znaczenie |
| --- | --- | --- |
| `timeoutMs` | 30 s | Limit czasu jednego żądania |
| `operationTimeoutMs` | 10 min | Czekanie na logowanie, eksport lub wynik wysyłki |
| `retry` | 3 próby | Powtarzanie po błędach sieci i serwera, `maxRetryAfterMs` to czekanie na limit |
| `fetchImpl`, `baseUrl` | - | Własne połączenie, np. przez proxy lub w testach |

## Licencja

MIT. Część projektu [Ksefnik](https://github.com/CodeFormers-it/ksefnik), który prowadzi
[CodeFormers.it](https://codeformers.it/).
