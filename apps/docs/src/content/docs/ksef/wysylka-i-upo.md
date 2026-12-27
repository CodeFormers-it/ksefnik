---
title: Wysyłka i UPO
description: Przebieg wysyłki faktury, odrzucenie, niepewny wynik i pobranie UPO.
sidebar:
  order: 3
---

Ta strona opisuje wysyłkę od strony KSeF. Zgodę właściciela w MCP opisuje [osobny przewodnik](/przewodniki/wysylka-faktury/). Biblioteka i `ksefnik send` wysyłają bez tej zgody.

## Co można wysłać

| Schemat | `production` i `demo` | `test` |
| --- | --- | --- |
| FA (3) 1-0E | Tak | Tak |
| FA (2) 1-0E | Nie | Tak |
| Inne | Nie | Nie |

Każda faktura idzie w osobnej sesji interaktywnej: otwarcie, wysłanie zaszyfrowanego dokumentu, zamknięcie, oczekiwanie na numer KSeF. Wysyłki wsadowej i trybów offline nie ma.

## W kodzie

```ts
import { readFileSync } from 'node:fs'
import { createKsefnik } from '@ksefnik/core'
import {
  createHttpAdapter,
  KsefInvoiceRejectedError,
  KsefSendUncertainError,
} from '@ksefnik/http'

const nip = '5213456784'
const environment = 'test'
const adapter = createHttpAdapter({ nip, environment, token: process.env.KSEF_TOKEN! })
const ksef = createKsefnik({ config: { nip, environment }, adapter })

const xml = readFileSync('faktura.xml', 'utf8')
try {
  const sent = await ksef.invoices.send({ xml, nip })
  console.log(sent.ksefReference, sent.sessionReference)
} catch (error) {
  if (error instanceof KsefInvoiceRejectedError) {
    console.error(error.detailCode, error.message, error.originalKsefNumber)
  } else if (error instanceof KsefSendUncertainError) {
    console.error('Sprawdź sesję', error.sessionReference)
  } else {
    throw error
  }
}
```

| Pole wyniku | Znaczenie |
| --- | --- |
| `ksefReference` | Numer KSeF faktury |
| `timestamp` | Czas podany przez KSeF |
| `sessionReference` | Sesja wysyłki. Zapisz ją, bez niej nie pobierzesz UPO |
| `invoiceReference` | Numer dokumentu w sesji |

`invoices.send()` nie dodaje faktury do bazy. Pojawi się w niej po następnym pobraniu. MCP i CLI zapisują ją od razu.

## Odrzucenie

`KsefInvoiceRejectedError` oznacza, że KSeF przetworzył dokument i go nie przyjął. Powód jest w `message`, kod w `detailCode`. Popraw plik i wyślij nowy.

Kod `440` to duplikat: KSeF ma już tę fakturę. W `originalKsefNumber` jest jej numer, a w `originalSessionReference` sesja, z której pobierzesz UPO, o ile KSeF je podał.

## Niepewny wynik

Połączenie może się zerwać po wysłaniu dokumentu, a przed odpowiedzią. Klient nie wysyła wtedy faktury drugi raz. Przez 20 sekund szuka jej w sesji po skrócie. Jeśli to nie rozstrzygnie sprawy, zgłasza `KsefSendUncertainError`. Ten sam błąd pojawia się, gdy KSeF przyjął dokument, ale nie podał wyniku w ciągu 10 minut.

Co zrobić:

1. Nie zmieniaj pliku ani numeru faktury.
2. Sprawdź w KSeF, czy faktura jest na liście wystawionych, na przykład pobierając sprzedaż z dzisiaj.
3. Jeśli jej nie ma, wyślij ten sam plik jeszcze raz. Jest to bezpieczne: jeśli KSeF jednak go miał, odpowie kodem `440`.

## UPO

UPO, czyli urzędowe poświadczenie odbioru, pobiera się z sesji, w której wysłano fakturę.

```bash
ksefnik upo 5213456784-20261215-0100A0B1C2D5-9E --session NUMER-SESJI --out upo.xml
```

| `status` | Znaczenie |
| --- | --- |
| `confirmed` | UPO jest w polu `upoXml` |
| `pending` | KSeF jeszcze go nie przygotował. Spróbuj za chwilę |

W MCP służy do tego `get-upo`, a w kodzie `ksef.invoices.getUpo(ksefReference, sessionReference)`. UPO faktur wysłanych innym programem nie pobierzesz bez numeru ich sesji.
