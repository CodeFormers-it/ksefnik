---
title: Symulator i własny adapter
description: Testy bez połączenia z KSeF i podłączenie własnego źródła faktur.
sidebar:
  order: 4
---

`createKsefnik` nie wie, skąd są faktury. Rozmawia z obiektem `KsefAdapter`. W pracy jest nim klient HTTP, w testach symulator, a gdy trzeba, Twój własny adapter.

## Symulator

```bash
npm install --save-dev @ksefnik/simulator
```

```ts
import { createKsefnik } from '@ksefnik/core'
import { invoiceIdFromKsefNumber } from '@ksefnik/shared'
import type { Invoice } from '@ksefnik/shared'
import { createKsefSimulator } from '@ksefnik/simulator'

const ksefReference = '1234563218-20261210-0100A0B1C2D3-CE'
const invoice: Invoice = {
  id: invoiceIdFromKsefNumber(ksefReference),
  ksefReference,
  invoiceNumber: 'FV/12/2026',
  sellerNIP: '1234563218',
  sellerName: 'Beta Sp. z o.o.',
  buyerNIP: '5213456784',
  grossAmount: 123000,
  currency: 'PLN',
  issueDate: '2026-12-10',
  createdAt: new Date().toISOString(),
}

const { adapter, store } = createKsefSimulator({ scenario: 'happy-path', invoices: [invoice] })
const ksef = createKsefnik({ config: { nip: '5213456784', environment: 'test' }, adapter })

const fetched = await ksef.invoices.fetch({ from: '2026-12-01', to: '2026-12-31' })
console.log(fetched.length) // 1
store.clear()
```

| Scenariusz | Zachowanie |
| --- | --- |
| `happy-path` | Wszystko się udaje |
| `timeout` | Pobieranie i wysyłka po 0,1 s zgłaszają `KsefTimeoutError` |
| `invalid-nip` | Wysyłka zgłasza `KsefApiError` z kodem 400 |
| `session-expired` | Pierwsze pobranie lub wysyłka się udaje, następne zgłaszają `KsefSessionError` |
| `upo-delay` | Pierwsze pytanie o UPO faktury zwraca `pending`, następne `confirmed` |

Symulator jest prosty:

- filtruje tylko po dacie wystawienia. Pomija `subjectType`, `nip`, `dateType` i `includeXml`,
- wysłanej faktury nie sprawdza i nie dodaje do listy,
- numery nadane przy wysyłce zaczynają się od `KSEF-SIM-` i nie mają poprawnego formatu numeru KSeF,
- prawdziwy klient HTTP nie zgłasza `KsefTimeoutError` ani `KsefSessionError`. Obsługę błędów sprawdzaj według [listy błędów klienta](/ksef/limity-i-bledy/).

Inne zachowanie podasz w `MockKsefAdapter`:

```ts
import { KsefRateLimitError } from '@ksefnik/http'
import { InvoiceStore, MockKsefAdapter } from '@ksefnik/simulator'

const adapter = new MockKsefAdapter(new InvoiceStore(), {
  beforeFetch: async () => {
    throw new KsefRateLimitError('Limit', 1800)
  },
})
```

Dostępne są też `beforeSend` i `beforeGetUpo`.

## Własny adapter

Zaimplementuj `KsefAdapter` z `@ksefnik/shared`:

| Metoda | Wymagana | Co zwraca |
| --- | --- | --- |
| `fetchInvoices(opts)` | Tak | Faktury z zakresu. Niepełny wynik ma być błędem |
| `fetchInvoiceXml(numerKSeF)` | Tak | XML co do bajta |
| `sendInvoice({ xml, nip, beforeUpload })` | Tak | Numer KSeF, czas, sesję i numer dokumentu. Wywołaj `beforeUpload`, jeśli jest, tuż przed wysłaniem. Bez tego STOP nie zatrzyma zatwierdzonej faktury |
| `getUpo(numerKSeF, sesja)` | Tak | `{ ksefReference, upoXml, status }` |
| `initSession()`, `closeSession()` | Nie | Nic |

Przykład czyta faktury z katalogu zapisanego przez `ksefnik fetch --save-dir`, bez łączenia się z KSeF:

```ts
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createKsefnik, invoiceFromFaXml } from '@ksefnik/core'
import { invoiceIdFromKsefNumber, KsefnikError } from '@ksefnik/shared'
import type { FetchInvoicesOpts, Invoice, KsefAdapter } from '@ksefnik/shared'

class DirectoryAdapter implements KsefAdapter {
  constructor(
    private readonly dir: string,
    private readonly nip: string,
  ) {}

  async fetchInvoices(opts: FetchInvoicesOpts): Promise<Invoice[]> {
    const sales = opts.subjectType === 'Subject1'
    return readdirSync(this.dir)
      .filter((name) => name.endsWith('.xml'))
      .map((name): Invoice => {
        const ksefReference = name.slice(0, -'.xml'.length)
        const invoice = invoiceFromFaXml(readFileSync(join(this.dir, name), 'utf8'))
        // To samo id, które nada klient KSeF, więc nie powstaną duplikaty.
        return { ...invoice, id: invoiceIdFromKsefNumber(ksefReference), ksefReference }
      })
      .filter((i) => i.issueDate >= opts.from && i.issueDate <= opts.to)
      .filter((i) => (sales ? i.sellerNIP : i.buyerNIP) === this.nip)
  }

  async fetchInvoiceXml(ksefReference: string): Promise<string> {
    return readFileSync(join(this.dir, `${ksefReference}.xml`), 'utf8')
  }

  async sendInvoice(): Promise<never> {
    throw new KsefnikError('READ_ONLY', 'Ten adapter tylko czyta')
  }

  async getUpo(): Promise<never> {
    throw new KsefnikError('READ_ONLY', 'Ten adapter tylko czyta')
  }
}

const nip = '5213456784'
const ksef = createKsefnik({
  config: { nip, environment: 'production' },
  adapter: new DirectoryAdapter('faktury/12.2026', nip),
})
```

Jeśli chcesz podmienić tylko transport HTTP, a zachować logikę klienta, użyj opcji `baseUrl` albo `fetchImpl` z [klienta HTTP](/ksef/logowanie/).
