---
title: Czym jest ksefnik
description: Co robi ksefnik, czego nie robi i z jakich pakietów się składa.
sidebar:
  order: 1
---

Ksefnik to otwarte narzędzia (licencja MIT) do Krajowego Systemu e-Faktur dla TypeScript i Node.js. Pobierają faktury z KSeF 2.0, czytają wyciągi bankowe, dopasowują jedno do drugiego i pokazują, czego brakuje do zamknięcia miesiąca.

Z tych samych funkcji można korzystać na trzy sposoby:

| Sposób | Pakiet | Dla kogo |
| --- | --- | --- |
| Serwer MCP | `@ksefnik/mcp` | Praca z agentem AI: Claude Code, Claude Desktop, Cursor |
| Program w terminalu | `@ksefnik/cli` | Skrypty i praca ręczna |
| Biblioteka | `@ksefnik/core` i `@ksefnik/http` | Własna aplikacja |

## Co robi

- Pobiera faktury sprzedaży i kosztów, na życzenie z oryginalnym XML i plikiem PDF. Gdy brakuje choć jednego dokumentu, zgłasza błąd zamiast niepełnej listy.
- Czyta wyciągi MT940, CAMT.052 i CAMT.053 oraz CSV z czterech banków. Szczegóły: [obsługiwane formaty](/bank/formaty/).
- Dopasowuje faktury do operacji bankowych i podaje powód oraz pewność każdego dopasowania. Zobacz [jak działa uzgadnianie](/uzgadnianie/jak-dziala/).
- Składa [raport miesiąca](/przewodniki/zamkniecie-miesiaca/): płatności bez faktury, faktury bez płatności, dni bez wyciągu i przelewy bez numeru KSeF.
- Tworzy [plik przelewów](/przewodniki/platnosci-2027/) z numerami KSeF w tytułach. Plik importuje i podpisuje człowiek w banku.
- Wysyła gotowy plik FA(3) do KSeF. Agent AI może tylko poprosić, a [decyduje właściciel](/przewodniki/wysylka-faktury/).
- Sprawdza plik FA(2) lub FA(3) [prostymi regułami](/referencja/walidacja/).

## Czego nie robi

- Nie tworzy XML faktury z danych. Do wysłania potrzebny jest gotowy plik FA(3).
- Nie obsługuje wysyłki wsadowej ani trybów offline.
- Nie zarządza uprawnieniami, tokenami i certyfikatami KSeF. Nie generuje identyfikatorów zbiorczych.
- Nie sprawdza faktury ze schematem XSD. Robi to KSeF po wysłaniu.
- Nie łączy się z bankiem. Wyciągi pobierasz sam, a przelewy podpisujesz w banku.
- Nie księguje i nie wylicza podatków. Nie zastępuje programu księgowego.
- Nie znajdzie w KSeF faktur, których tam nie ma, na przykład od zagranicznych dostawców. Takie płatności trafiają na listę płatności bez faktury.

## Z czym się łączy

| Adres | Kiedy |
| --- | --- |
| `api.ksef.mf.gov.pl`, `api-demo.ksef.mf.gov.pl`, `api-test.ksef.mf.gov.pl` | Pobieranie i wysyłka faktur, zależnie od środowiska |
| `wykazpodatnikowvat.mf.gov.pl` | Sprawdzenie rachunku na białej liście przed utworzeniem pliku przelewów |
| Adres z `KSEFNIK_NOTIFY_URL` | Powiadomienie o fakturze czekającej na zgodę, tylko gdy go ustawisz |

Program nie zbiera statystyk. Dane trzyma w pamięci albo we wskazanym pliku SQLite.

:::note
Agent AI widzi to, co zwracają narzędzia MCP, czyli treść faktur i wyciągów. Trafia to do dostawcy modelu, z którego korzysta Twój klient. Ksefnik tego nie zmienia.
:::

## Pakiety

| Pakiet | Zawartość |
| --- | --- |
| `@ksefnik/shared` | Typy, schematy zod, sprawdzanie NIP, NRB i numerów KSeF, klasy błędów |
| `@ksefnik/core` | Wyciągi, uzgadnianie, raport miesiąca, zapis danych, biała lista, plik przelewów |
| `@ksefnik/http` | Klient API KSeF 2.0 |
| `@ksefnik/simulator` | Sztuczny KSeF do testów |
| `@ksefnik/mcp` | Serwer MCP i strona zgody właściciela |
| `@ksefnik/cli` | Program `ksefnik` |

Przed wersją 1.0 interfejs może się zmieniać między wydaniami. Zmiany względem wersji 0.5 opisuje [strona o migracji](/projekt/migracja-z-0-5/).
