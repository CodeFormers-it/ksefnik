---
title: Kilka firm
description: Osobny wpis MCP, token i baza dla każdej firmy.
sidebar:
  order: 5
---

Jeden proces ksefnika obsługuje jedną firmę. Dla każdej kolejnej potrzebne są osobne ustawienia:

| Co | Dlaczego osobno |
| --- | --- |
| `KSEF_NIP` i token | Token jest wydany dla konkretnej firmy |
| `KSEFNIK_DB` | NIP rozstrzyga, co jest sprzedażą, a co kosztem. Wspólna baza pomieszałaby faktury i wyciągi. Przy pierwszym użyciu baza zostaje przypisana do NIP-u i nie otworzy się z innym |
| `KSEFNIK_DIRS` | Agent pracujący dla jednej firmy nie zobaczy plików drugiej |
| `KSEFNIK_APPROVAL_PORT`, `KSEFNIK_APPROVAL_URL` | Tylko gdy decydujesz na telefonie. Dwa serwery nie mogą użyć tego samego portu |

## MCP

```json
{
  "mcpServers": {
    "ksefnik-alfa": {
      "command": "npx",
      "args": ["-y", "@ksefnik/mcp"],
      "env": {
        "KSEF_NIP": "5213456784",
        "KSEF_ENV": "production",
        "KSEF_TOKEN_FILE": "/Users/ty/.ksefnik/token-alfa",
        "KSEFNIK_DB": "/Users/ty/ksiegowosc/alfa/firma.sqlite",
        "KSEFNIK_DIRS": "/Users/ty/ksiegowosc/alfa"
      }
    },
    "ksefnik-beta": {
      "command": "npx",
      "args": ["-y", "@ksefnik/mcp"],
      "env": {
        "KSEF_NIP": "1234563218",
        "KSEF_ENV": "production",
        "KSEF_TOKEN_FILE": "/Users/ty/.ksefnik/token-beta",
        "KSEFNIK_DB": "/Users/ty/ksiegowosc/beta/firma.sqlite",
        "KSEFNIK_DIRS": "/Users/ty/ksiegowosc/beta"
      }
    }
  }
}
```

Serwer podaje klientowi NIP i środowisko, więc agent może odróżnić firmy. W poleceniu i tak wymień firmę po nazwie.

PIN, blokada STOP i dziennik są wspólne, bo leżą w `~/.ksefnik`. Jeśli firmy mają różnych właścicieli, ustaw każdej inny `KSEFNIK_HOME` i nadaj PIN z tą samą zmienną:

```bash
KSEFNIK_HOME=~/.ksefnik-beta ksefnik approval set-pin
```

## Terminal

```bash
ksefnik --nip 5213456784 --env production --token-file ~/.ksefnik/token-alfa \
  --db ~/ksiegowosc/alfa/firma.sqlite month 2027-01 --bank alfa/*.sta
```

Opcje wspólne podaje się przed nazwą polecenia.

## Biblioteka

Utwórz osobny adapter, magazyn i obiekt `createKsefnik` dla każdej firmy. Klient HTTP liczy limity zapytań dla siebie, więc na jedną firmę powinna przypadać jedna instancja.

```ts
import { createKsefnik, SqliteStorage } from '@ksefnik/core'
import { createHttpAdapter } from '@ksefnik/http'

function forCompany(nip: string, token: string, database: string) {
  const environment = 'production'
  return createKsefnik({
    config: { nip, environment },
    adapter: createHttpAdapter({ nip, environment, token }),
    storage: new SqliteStorage(database, { nip }),
  })
}

const alfa = forCompany('5213456784', process.env.TOKEN_ALFA!, 'alfa.sqlite')
const beta = forCompany('1234563218', process.env.TOKEN_BETA!, 'beta.sqlite')
```
