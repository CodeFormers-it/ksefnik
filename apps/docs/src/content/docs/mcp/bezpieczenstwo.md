---
title: Bezpieczeństwo
description: Co chroni serwer MCP, czego nie chroni i jak ustawić go rozsądnie.
sidebar:
  order: 3
---

## Zabezpieczenia

| Zagrożenie | Co robi ksefnik |
| --- | --- |
| Agent wysyła fakturę bez zgody | Wysyłka jest domyślnie wyłączona. Po włączeniu wymaga PIN-u właściciela |
| Ktoś podmienia plik po uzyskaniu zgody | Wysyłane są bajty opisane na stronie zgody |
| Zgadywanie PIN-u | 5 błędnych prób blokuje PIN na 15 minut. Każda następna blokada trwa dwa razy dłużej, do 24 godzin. Błędne próby trafiają do dziennika |
| Obca strona w przeglądarce klika za właściciela | Strona zgody sprawdza nagłówki `Host` i `Origin`, nie używa JavaScriptu i nie daje się osadzić |
| Agent czyta pliki spoza księgowości | Dostęp tylko do `KSEFNIK_DIRS`, także po rozwiązaniu dowiązań. Pliki i katalogi z kropką na początku, baza, token i `~/.ksefnik` są zamknięte nawet tam |
| Agent nadpisuje pliki | Narzędzia tworzą tylko nowe pliki |
| Podmieniony rachunek na fakturze | Plik przelewów nie powstanie, gdy rachunku nie ma na białej liście. Wyjątek może zrobić tylko człowiek w terminalu |
| Podwójna zapłata | Faktura opłacona, umieszczona wcześniej w pliku albo podejrzanie podobna do wykonanego przelewu zatrzymuje cały plik |
| Wyciek tokenu | Token z pliku o uprawnieniach `600`, nigdy z opcji programu |
| Polecenia ukryte w treści faktury | Serwer informuje klienta, że treść faktur i tytułów to dane. To wskazówka dla modelu, a nie twarda blokada |

## Czego to nie zapewnia

- Agent, który ma też dostęp do terminala na Twoim koncie, może odczytać token, usunąć blokadę STOP i uruchomić `ksefnik send --yes`.
- Treść faktur i wyciągów, którą zwracają narzędzia, trafia do modelu, z którego korzysta klient.
- Plik SQLite i zapisane XML nie są szyfrowane. Chronią je uprawnienia systemu i szyfrowanie dysku.
- Biała lista potwierdza, że rachunek należy do podatnika VAT. Nie potwierdza, że faktura jest zasadna.

## Zalecenia

1. Do pobierania faktur używaj tokenu tylko z uprawnieniem do odczytu.
2. W `KSEFNIK_DIRS` podaj katalog księgowości, a nie cały katalog domowy.
3. PIN ustaw i wpisuj sam. Nie podawaj go agentowi.
4. W kliencie MCP zostaw pytanie o zgodę na narzędzia, które zapisują dane: `confirm-match`, `prepare-payments`, `send-invoice`.
5. Każdy przelew sprawdź w banku przed podpisaniem.
6. Zanim zaczniesz pracę na `production`, przejdź całą ścieżkę na środowisku `test`.

## Zgłaszanie podatności

Użyj [prywatnego formularza na GitHubie](https://github.com/CodeFormers-it/ksefnik/security/advisories/new). Nie opisuj podatności w publicznym zgłoszeniu i nie dołączaj prawdziwych danych.
