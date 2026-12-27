# @ksefnik/simulator

Atrapa KSeF do testów, część [Ksefnika](https://ksefnik.pl/). Działa w pamięci, bez sieci, tokena
i konta. Podajesz faktury, a atrapa zwraca je tak, jak zrobiłby to prawdziwy adapter.

Dokumentacja: [docs.ksefnik.pl](https://docs.ksefnik.pl/)

## Instalacja

```bash
npm install --save-dev @ksefnik/simulator @ksefnik/core
```

Wymagany Node.js 22.12 lub nowszy. Pakiet działa tylko jako moduł ESM.

## Przykład

```ts
import { createKsefnik } from '@ksefnik/core'
import { createKsefSimulator } from '@ksefnik/simulator'

const { adapter, store } = createKsefSimulator({
  scenario: 'happy-path',
  invoices: [
    {
      id: crypto.randomUUID(),
      ksefReference: '1234563218-20270105-0A1B2C3D4E5F-50',
      invoiceNumber: 'ZD/1/01/2027',
      sellerNIP: '1234563218',
      buyerNIP: '5213456784',
      grossAmount: 123000, // 1230,00 PLN
      currency: 'PLN',
      issueDate: '2027-01-05',
      createdAt: new Date().toISOString(),
    },
  ],
})

const ksef = createKsefnik({ config: { nip: '5213456784', environment: 'test' }, adapter })
const invoices = await ksef.invoices.fetch({ from: '2027-01-01', to: '2027-01-31' })
console.log(invoices.length) // 1

store.clear() // atrapa jest znowu pusta
```

Większy przykład z wyciągiem i raportem miesiąca jest w
[examples/demo](https://github.com/CodeFormers-it/ksefnik/tree/main/examples/demo).

## Scenariusze

| `scenario` | Zachowanie |
| --- | --- |
| `happy-path` | Wszystko się udaje |
| `timeout` | Pobieranie i wysyłka kończą się po 100 ms błędem `KsefTimeoutError` |
| `invalid-nip` | Wysyłka kończy się błędem `KsefApiError` ze statusem 400 |
| `session-expired` | Pierwsze pobranie lub wysyłka się udaje, następne zgłaszają `KsefSessionError` |
| `upo-delay` | Pierwsze pytanie o UPO faktury zwraca `pending`, kolejne `confirmed` |

## Własne zachowanie

```ts
import { InvoiceStore, MockKsefAdapter } from '@ksefnik/simulator'

const adapter = new MockKsefAdapter(new InvoiceStore(), {
  async beforeSend({ nip }) {
    if (nip !== '5213456784') throw new Error('Nieznana firma')
  },
})
```

## Eksporty

| Eksport | Zawartość |
| --- | --- |
| `createKsefSimulator({ scenario, invoices })` | Zwraca `adapter` i `store` |
| `InvoiceStore` | Faktury atrapy: `seed`, `add`, `getAll`, `getByDateRange`, `clear` |
| `MockKsefAdapter` | Adapter z własnymi funkcjami `beforeFetch`, `beforeSend` i `beforeGetUpo` |

## Czego atrapa nie robi

- Filtruje tylko po dacie wystawienia. Pomija `subjectType`, `nip` i `dateType`.
- Nie sprawdza XML przy wysyłce i nie dodaje wysłanej faktury do `store`.
- Numery wysłanych faktur zaczynają się od `KSEF-SIM-` i nie mają formatu numeru KSeF.
- Nie odtwarza logowania, szyfrowania ani limitów. Do tego służy środowisko `test` w KSeF.

W programie `ksefnik` i w serwerze MCP pustą atrapę włącza zmienna `KSEF_SIMULATOR=1`.

## Licencja

MIT. Część projektu [Ksefnik](https://github.com/CodeFormers-it/ksefnik), który prowadzi
[CodeFormers.it](https://codeformers.it/).
