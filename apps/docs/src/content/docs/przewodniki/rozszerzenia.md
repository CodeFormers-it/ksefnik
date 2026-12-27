---
title: Własny parser, przebieg i plugin
description: Jak dodać format wyciągu i regułę dopasowania we własnej aplikacji.
sidebar:
  order: 6
---

Rozszerzenia działają w bibliotece. Serwer MCP i program `ksefnik` nie mają ustawienia, które je wczytuje.

## Parser wyciągu

Parser rozpoznaje treść (`canParse`) i zamienia ją na wyciągi (`parse`). Dostaje tekst już po rozpoznaniu kodowania.

```ts
import { readFileSync } from 'node:fs'
import {
  createKsefnik,
  extractCollectiveIdentifiers,
  extractKsefNumbers,
  getDefaultParsers,
} from '@ksefnik/core'
import { BankParseError, stableUuid } from '@ksefnik/shared'
import type { BankStatement, BankStatementParser, BankTransaction } from '@ksefnik/shared'

const HEADER = 'data|grosze|kontrahent|tytul|id'

class MyBankParser implements BankStatementParser {
  bank = 'moj-bank'

  canParse(content: string): boolean {
    return content.startsWith(HEADER)
  }

  parse(content: string): BankStatement[] {
    const createdAt = new Date().toISOString()
    const transactions = content
      .trim()
      .split(/\r?\n/)
      .slice(1)
      .map((raw, index): BankTransaction => {
        const [date, amountText, party, title, bankReference] = raw.split('|')
        const amount = Number(amountText)
        if (!date || !title || !bankReference || !Number.isSafeInteger(amount)) {
          throw new BankParseError(`Wiersz ${index + 2}: brak danych`)
        }
        return {
          id: stableUuid(`moj-bank:${bankReference}`),
          date,
          amount, // ujemna = wydatek
          currency: 'PLN',
          description: title,
          ...(amount < 0 ? { recipientName: party } : { senderName: party }),
          bankReference,
          ksefReferences: extractKsefNumbers(title),
          collectiveIdentifiers: extractCollectiveIdentifiers(title),
          bank: 'other',
          raw,
          createdAt,
        }
      })
    return [{ format: 'other', currency: 'PLN', transactions, warnings: [] }]
  }
}

const ksef = createKsefnik({ config: { nip: '5213456784', environment: 'test' } })
await ksef.bank.import(readFileSync('wyciag.txt'), {
  parsers: [new MyBankParser(), ...getDefaultParsers()],
})
```

Zasady, których trzeba dopilnować:

- `id` musi zależeć tylko od treści operacji. Losowe `id` zdublują operacje przy ponownym imporcie.
- Nieczytelny wiersz ma dać błąd, a nie zniknąć. Mniejsze wątpliwości wpisz do `warnings`.
- Podaj `account`, `from`, `to` i salda, jeśli plik je zawiera. Bez nich raport nie wykryje brakujących dni.

## Przebieg uzgadniania

Przebieg dostaje faktury i operacje, których nic wcześniej nie dopasowało. Kolejność wyznacza `order`, wbudowane mają od 100 do 500 ([lista](/uzgadnianie/jak-dziala/)).

Ten przykład łączy fakturę z wpływem po numerze zamówienia, który jest w obu opisach:

```ts
import { createKsefnik } from '@ksefnik/core'
import type { KsefPlugin, MatchResult, ReconciliationPass } from '@ksefnik/shared'

const ORDER_NUMBER = /\bZAM-\d{6}\b/

const orderNumberPass: ReconciliationPass = {
  name: 'order-number',
  order: 350,
  async run({ invoices, transactions, ownNip }) {
    const results: MatchResult[] = []
    for (const invoice of invoices) {
      const text = invoice.lineItems?.map((item) => item.description).join(' ') ?? ''
      const number = ORDER_NUMBER.exec(text)?.[0]
      if (!number || invoice.sellerNIP !== ownNip) continue
      const payments = transactions.filter(
        (tx) =>
          tx.amount === invoice.grossAmount &&
          (tx.currency ?? 'PLN') === invoice.currency &&
          tx.description.includes(number),
      )
      const [payment] = payments
      if (!payment || payments.length > 1) continue
      results.push({
        invoiceId: invoice.id,
        transactionId: payment.id,
        confidence: 92,
        reasons: [`Numer zamówienia ${number} w tytule`, 'Zgodna kwota'],
      })
    }
    return results
  },
}

const plugin: KsefPlugin = {
  name: 'numery-zamowien',
  version: '1.0.0',
  reconciliationPasses: () => [orderNumberPass],
}

const ksef = createKsefnik({ config: { nip: '5213456784', environment: 'test' } })
ksef.plugins.register(plugin)
```

Silnik pilnuje reszty: decyzje człowieka mają pierwszeństwo, a dwie propozycje z równą pewnością dla jednej faktury zostawiają ją otwartą. Przebieg, który zwróci nieznany identyfikator, przerywa uzgadnianie błędem `ReconciliationError`.

## Plugin

| Pole `KsefPlugin` | Czy działa |
| --- | --- |
| `name`, `version` | Wymagane |
| `reconciliationPasses()` | Tak |
| `onReconciliationComplete`, `onInvoicesSynced`, `mcpTools`, `cliCommands` | Nie. Są w typie, ale nic ich nie wywołuje |

`ksef.plugins.load('nazwa-pakietu')` importuje plugin z zainstalowanego pakietu. Gdy pakietu nie ma albo jego import się nie udał, zwraca `null` bez komunikatu.
