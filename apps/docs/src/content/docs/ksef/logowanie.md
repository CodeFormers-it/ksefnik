---
title: Logowanie do KSeF
description: Token i certyfikat KSeF, odświeżanie sesji i opcje klienta HTTP.
sidebar:
  order: 1
---

`@ksefnik/http` loguje się w kontekście NIP firmy, tokenem albo certyfikatem. W obu przypadkach logowanie dzieje się samo przy pierwszym zapytaniu.

## Token

```ts
import { createHttpAdapter } from '@ksefnik/http'

const adapter = createHttpAdapter({
  nip: '5213456784',
  environment: 'test',
  token: process.env.KSEF_TOKEN!,
})
```

Token jest szyfrowany kluczem publicznym, który publikuje KSeF. Klient pobiera ten klucz sam i pobiera nowy, gdy KSeF go zmieni.

## Certyfikat

Potrzebny jest certyfikat KSeF typu 1 (uwierzytelnianie) i jego klucz prywatny, oba w formacie PEM. Klucz: RSA co najmniej 2048 bitów albo EC P-256.

```ts
import { readFileSync } from 'node:fs'
import { createHttpAdapter } from '@ksefnik/http'

const adapter = createHttpAdapter({
  nip: '5213456784',
  environment: 'test',
  certificate: {
    certificatePem: readFileSync('certyfikat.pem', 'utf8'),
    privateKeyPem: readFileSync('klucz.pem', 'utf8'),
    passphrase: process.env.KEY_PASSWORD, // tylko dla zaszyfrowanego klucza
  },
})
```

W MCP i CLI służą do tego zmienne `KSEF_CERT_FILE`, `KSEF_CERT_KEY_FILE` i `KSEF_CERT_KEY_PASSWORD_FILE`. Plik klucza i plik z hasłem muszą mieć uprawnienia `600`.

Podanie tokenu i certyfikatu naraz jest błędem. Podpisu kwalifikowanego ani Profilu Zaufanego klient nie obsługuje.

## Sesja

- Token dostępu jest odnawiany minutę przed końcem ważności albo po odpowiedzi 401. Równoległe zapytania korzystają z jednego odnowienia.
- Gdy KSeF zakończy sesję, klient loguje się ponownie i powtarza odczyt jeden raz.
- `adapter.closeSession?.()` kończy sesję w KSeF. Wywołaj je na końcu pracy. MCP i CLI robią to same.

## Opcje klienta

Przekazujesz je w polu `client`:

```ts
import { createHttpAdapter } from '@ksefnik/http'

const adapter = createHttpAdapter({
  nip: '5213456784',
  environment: 'test',
  token: process.env.KSEF_TOKEN!,
  client: {
    timeoutMs: 60_000,
    retry: { maxAttempts: 5, maxRetryAfterMs: 5 * 60_000 },
  },
})
```

| Opcja | Domyślnie | Znaczenie |
| --- | --- | --- |
| `timeoutMs` | 30 s | Limit jednego zapytania razem z odpowiedzią |
| `operationTimeoutMs` | 10 min | Oczekiwanie na zakończenie logowania, eksportu lub przetwarzania faktury |
| `retry` | 3 próby | Zobacz [limity i błędy](/ksef/limity-i-bledy/) |
| `rateLimits` | limity opublikowane przez KSeF | Dla firmy z podniesionymi limitami |
| `baseUrl` | adres środowiska | Własny serwer pośredniczący |
| `fetchImpl` | `fetch` z Node.js | Testy, proxy |
| `userAgent` | `ksefnik-http/{wersja}` | Nagłówek `User-Agent` |

`publicKeyPem` podaje się obok `token`, a nie w `client`. Przypina klucz do szyfrowania tokenu i wyłącza dla niego automatyczną zmianę. Zwykle nie jest potrzebny.

## Adresy

| Środowisko | Adres |
| --- | --- |
| `production` | `https://api.ksef.mf.gov.pl/v2` |
| `demo` | `https://api-demo.ksef.mf.gov.pl/v2` |
| `test` | `https://api-test.ksef.mf.gov.pl/v2` |

Klient nie podąża za przekierowaniami, żeby token nie trafił na inny serwer.
