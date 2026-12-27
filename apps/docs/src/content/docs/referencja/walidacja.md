---
title: Reguły walidacji
description: Wszystkie reguły sprawdzania faktury w jednej tabeli i ich ograniczenia.
sidebar:
  order: 3
---

Walidacja wyłapuje typowe pomyłki przed wysyłką. Nie zastępuje kontroli schematu, którą robi KSeF. Faktura bez błędów może zostać odrzucona, a zgłoszenie nie zawsze oznacza, że KSeF ją odrzuci.

```bash
ksefnik validate faktura.xml
```

Polecenie kończy się kodem 1, gdy któraś faktura ma błąd. W MCP służy do tego `validate-invoice`.

## Reguły

| Reguła | Co sprawdza |
| --- | --- |
| `required-fields` | Są numer, NIP sprzedawcy, kwota brutto i data wystawienia |
| `nip-format` | Suma kontrolna NIP-u sprzedawcy |
| `buyer-nip-format` | Suma kontrolna NIP-u nabywcy, jeśli jest |
| `nip-not-zeros` | NIP sprzedawcy to nie same zera |
| `seller-buyer-different` | Sprzedawca i nabywca mają różny NIP |
| `invoice-number-format` | Numer ma od 1 do 256 znaków |
| `duplicate-check` | Nie ma drugiej faktury o tym samym numerze i sprzedawcy wśród faktur podanych w tym samym wywołaniu |
| `ksef-reference-format` | Numer KSeF, jeśli jest, ma dobry format i sumę kontrolną |
| `amount-positive` | Kwota brutto jest dodatnia. Nie dotyczy korekt |
| `amount-max` | Kwota brutto nie przekracza 99 999 999,99 |
| `currency-valid` | Waluta to trzy wielkie litery. Kod nie jest porównywany z listą walut |
| `vat-calculation` | Netto i VAT dają brutto, z tolerancją 1 grosza |
| `line-items-sum` | Suma netto pozycji jest równa kwocie netto. Pomijana, gdy pozycje nie mają kwot netto |
| `vat-rate-valid` | Stawka liczbowa to 0, 3, 4, 5, 7, 8, 22 albo 23. Stawki słowne, na przykład `zw`, są pomijane |
| `quantity-positive` | Ilość w pozycji jest dodatnia. Korekt nie dotyczy |
| `description-length` | Nazwa pozycji ma do 256 znaków |
| `date-valid` | Data wystawienia istnieje i ma format `YYYY-MM-DD` |
| `date-not-future` | Data wystawienia nie jest późniejsza niż jutro |
| `date-order` | Termin płatności nie jest wcześniejszy niż data wystawienia |
| `date-range` | Faktura nie jest starsza niż 10 lat |

## Znane ograniczenia

- `duplicate-check` nie zagląda do bazy. `ksefnik validate` i `validate-invoice` sprawdzają każdy plik osobno, więc duplikatów nie wykryją. Duplikat przy wysyłce wykryje KSeF.
- Plik, który nie jest fakturą FA(2) lub FA(3), kończy się błędem odczytu, a nie listą naruszonych reguł.

## W kodzie

```ts
import { readFileSync } from 'node:fs'
import { allRules, invoiceFromFaXml, validateInvoice } from '@ksefnik/core'
import type { ValidationRule } from '@ksefnik/core'

const needsDueDate: ValidationRule = {
  name: 'needs-due-date',
  validate: (invoice) => [
    {
      rule: 'needs-due-date',
      field: 'dueDate',
      valid: invoice.paid === true || invoice.dueDate !== undefined,
      message: 'Brak terminu płatności',
    },
  ],
}

const invoice = invoiceFromFaXml(readFileSync('faktura.xml', 'utf8'))
const { valid, results } = validateInvoice(invoice, [...allRules, needsDueDate])
for (const result of results.filter((r) => !r.valid)) {
  console.log(result.rule, result.field, result.message)
}
console.log(valid)
```

`ksef.validation.validate()` używa zawsze `allRules`. Własne reguły podaj w `validateInvoice` lub `validateInvoices`, jak wyżej.
