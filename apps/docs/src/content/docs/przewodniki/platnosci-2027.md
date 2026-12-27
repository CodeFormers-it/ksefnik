---
title: Numer KSeF w przelewach od 2027
description: Jak ksefnik kontroluje numery KSeF w przelewach i jak przygotowuje plik przelewów do banku.
sidebar:
  order: 2
---

Od 1 stycznia 2027 r. w płatnościach między podatnikami VAT za faktury z KSeF trzeba podawać numer KSeF faktury albo identyfikator zbiorczy. Podstawę opisuje [Ministerstwo Finansów](https://www.gov.pl/web/finanse/ostatni-etap-wdrozenia-ksef-zmiany-od-1-stycznia-2027-r).

Ksefnik pomaga w dwóch miejscach: wskazuje przelewy bez numeru i tworzy plik przelewów, w którym numer już jest.

## Kontrola wykonanych przelewów

[Raport miesiąca](/przewodniki/zamkniecie-miesiaca/) ma część `transfersWithoutKsefNumber`. Trafia tam operacja, która spełnia wszystkie warunki:

- ma datę 2027-01-01 lub późniejszą i jest przelewem wychodzącym (nie płatnością kartą),
- została dopasowana do faktury kosztowej z numerem KSeF,
- w tytule nie ma poprawnego numeru KSeF ani identyfikatora zbiorczego.

Przelew, którego program nie dopasował do żadnej faktury, nie pojawi się na tej liście. Zobaczysz go wśród płatności bez faktury. Program nie ocenia, czy dana płatność podlega obowiązkowi.

## Plik przelewów z agentem AI

Narzędzie `prepare-payments` zapisuje plik w formacie MultiCash PLI (Elixir-0). Żadne pieniądze się nie ruszają: plik importujesz i podpisujesz w bankowości internetowej.

Przykładowe polecenie: „Przygotuj przelewy za nieopłacone faktury kosztowe ze stycznia, z datą 10 lutego, do pliku przelewy-2027-02-10.pli”.

Przed zapisaniem program sprawdza każdą fakturę. Jeden problem wystarczy, żeby plik nie powstał:

| Powód odmowy | Co zrobić |
| --- | --- |
| To faktura sprzedaży, kwota nie jest dodatnia albo faktura jest oznaczona jako zapłacona | Usuń ją z listy |
| Pasuje do niej operacja z wyciągu | Usuń ją z listy. Jeśli dopasowanie jest błędne, odrzuć je przez `confirm-match` |
| Jest wolny przelew o tej samej kwocie, do 45 dni od wystawienia | Zdecyduj przez `confirm-match`, czy to ta płatność |
| Faktura jest już we wcześniejszym pliku | Sprawdź, czy tamten plik poszedł do banku. Jeśli nie, użyj `--again` w terminalu |
| Fakturę skorygowano | Ustal kwotę po korekcie i zapłać ręcznie |
| Faktura podaje kilka rachunków albo rachunek faktora | Wybierz właściwy i zapłać ręcznie |
| Brak rachunku, błędny NRB albo waluta inna niż PLN | Zapłać ręcznie |
| Rachunku nie ma na białej liście | Wyjaśnij ze sprzedawcą. Jeśli mimo to płacisz, użyj `--accept-unlisted` w terminalu |
| Nie da się odczytać dokumentu | Zapłać ręcznie |

Program odmawia też, gdy rachunek nadawcy nie należy do żadnego z wczytanych wyciągów, a plik ma inne rozszerzenie niż `.pli` lub `.txt` albo już istnieje.

Korektę program zna tylko wtedy, gdy jest w bazie. Dlatego przed płatnością pobierz faktury kosztowe do dnia dzisiejszego i wczytaj wyciągi. Bez wyciągów program nie wie, co już zapłacono, i tylko ostrzeże o tym w wyniku.

Biała lista jest sprawdzana na dzień tworzenia pliku. Gdy data wykonania jest inna, wynik zawiera ostrzeżenie. `whitelistRequestId` to identyfikator zapytania. Zachowaj go razem z potwierdzeniem przelewu.

## Plik przelewów w terminalu

`ksefnik pay` działa według tych samych zasad i korzysta z tej samej bazy. Tylko człowiek w terminalu może zrobić wyjątek dla rachunku spoza białej listy lub dla faktury z wcześniejszego pliku:

```bash
ksefnik --db firma.sqlite pay 1234563218-20261210-0100A0B1C2D3-CE \
  --from-account 19105000000000000000000001 \
  --sender "Alfa Sp. z o.o." \
  --date 2027-02-10 \
  --out przelewy-2027-02-10.pli \
  --accept-unlisted 1234563218-20261210-0100A0B1C2D3-CE
```

## Tytuły w pliku przelewów

| Rodzaj | Tytuł |
| --- | --- |
| Zwykły przelew | Pierwsza linia to numer KSeF (dokładnie 35 znaków), dalej numer faktury |
| Podzielona płatność | `/VAT/…/IDC/…/INV/{numer KSeF}/TXT/{numer faktury}` |

Podzielona płatność jest stosowana, gdy faktura ma adnotację o tym mechanizmie i kwotę VAT. Każda faktura to osobny przelew.

Domyślne kodowanie to CP852. Jeśli bank źle pokazuje polskie znaki, wybierz `windows-1250` (`encoding` w MCP, `--encoding` w terminalu). Format sprawdź najpierw na jednym przelewie: import zależy od ustawień w banku.

## Plik przelewów w kodzie

`buildElixirPackage` tylko buduje plik. Białej listy, korekt ani wcześniejszych płatności nie sprawdza, trzeba to zrobić osobno:

```ts
import { writeFileSync } from 'node:fs'
import { buildElixirPackage, checkWhitelist, PaymentPackageError } from '@ksefnik/core'

const nip = '1234563218'
const toAccount = '61109010140000071219812874'

const check = await checkWhitelist({ nip, account: toAccount, date: '2027-02-10' })
if (!check.assigned) throw new Error('Rachunku nie ma na białej liście')

try {
  const file = buildElixirPackage([
    {
      date: '2027-02-10',
      amount: 123000, // 1 230,00 zł
      fromAccount: '19105000000000000000000001',
      toAccount,
      senderName: 'Alfa Sp. z o.o.',
      recipientName: 'Beta Sp. z o.o.',
      title: 'FV/12/2026',
      ksefReferences: ['1234563218-20261210-0100A0B1C2D3-CE'],
    },
  ])
  writeFileSync('przelewy.pli', file, { flag: 'wx', mode: 0o600 })
} catch (error) {
  if (!(error instanceof PaymentPackageError)) throw error
  for (const { order, field, message } of error.problems) {
    console.error(`Przelew ${order + 1}, ${field}: ${message}`)
  }
}
```

Ograniczenia formatu:

- tylko przelewy krajowe w PLN,
- tytuł do 4 linii po 35 znaków, więc zmieszczą się w nim najwyżej 4 numery KSeF bez dodatkowego tekstu,
- podzielona płatność mieści jeden numer. Dla kilku faktur potrzebny jest identyfikator zbiorczy, który tworzysz w KSeF, a tu podajesz w `ksefReferences`,
- nazwa i adres po 2 linie, tylko znaki przyjmowane przez bank.
