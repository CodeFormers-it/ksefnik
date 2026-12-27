---
title: Wysyłka faktury ze zgodą właściciela
description: PIN, strona zgody, powiadomienie na telefon, przycisk STOP i dziennik decyzji.
sidebar:
  order: 4
---

Faktury wysłanej do KSeF nie da się usunąć, można ją tylko skorygować. Dlatego agent AI nie wysyła niczego sam. Tworzy prośbę, a decyduje właściciel, kodem PIN.

Wysyłany jest gotowy plik XML w wersji FA(3). Ksefnik go nie tworzy.

## Włączenie

1. Ustaw PIN we własnym terminalu, nie przez agenta. PIN ma od 6 do 12 cyfr. Kody w rodzaju `111111` i `123456` są odrzucane.

   ```bash
   ksefnik approval set-pin
   ```

2. Dodaj do ustawień serwera MCP `"KSEFNIK_SEND": "approve"`. Bez tego agent nie widzi narzędzi `send-invoice` i `send-status`.
3. Token KSeF musi mieć uprawnienie do wystawiania faktur.
4. Uruchom klienta MCP ponownie.

## Przebieg

1. Agent wywołuje `send-invoice` ze ścieżką pliku i dostaje link do strony zgody.
2. Otwierasz link. Strona pokazuje sprzedawcę, nabywcę, kwotę, termin, rachunki, do 30 pozycji i ostrzeżenia, na przykład o błędnym rachunku, o rachunku lub linku ukrytym w treści albo o dacie innej niż dzisiejsza. Pod spodem jest odnośnik do całego XML.
3. Wpisujesz PIN i klikasz „Wyślij do KSeF” albo „Odrzuć”.
4. Agent sprawdza wynik przez `send-status`. Po wysłaniu dostaje numer KSeF i `sessionReference`, potrzebny do pobrania UPO.

Masz 15 minut. Brak odpowiedzi oznacza, że faktura nie wychodzi. Wysłany zostaje dokładnie ten dokument, który opisano na stronie, nawet gdy ktoś w międzyczasie zmieni plik.

| Status | Znaczenie |
| --- | --- |
| `waiting` | Czeka na decyzję |
| `sending` | Zgoda jest, trwa wysyłka |
| `sent` | KSeF nadał numer |
| `rejected` | Odrzucona przez właściciela albo przez STOP |
| `expired` | Minęło 15 minut |
| `failed` | Nie wysłano albo KSeF odrzucił dokument. Powód jest w polu `error` |
| `uncertain` | Połączenie zerwało się, gdy KSeF mógł już mieć fakturę. Zobacz [niepewny wynik](/ksef/wysylka-i-upo/), zanim wyślesz ją ponownie |

Strona działa tylko wtedy, gdy działa klient MCP. Prośby są w pamięci: po zamknięciu klienta przepadają i nic nie zostaje wysłane.

Prośba zostanie odrzucona od razu, gdy sprzedawcą na fakturze jest inna firma niż `KSEF_NIP`, gdy ta faktura ma już czekającą lub zakończoną prośbę albo gdy czeka 20 innych.

## Telefon

Strona działa tylko pod adresem `127.0.0.1`, czyli na tym samym komputerze. Aby otworzyć ją na telefonie, potrzebny jest na tym komputerze pośrednik HTTPS dostępny w Twojej prywatnej sieci, na przykład `tailscale serve`.

```json
{
  "KSEFNIK_SEND": "approve",
  "KSEFNIK_APPROVAL_PORT": "8765",
  "KSEFNIK_APPROVAL_URL": "https://komputer.example.ts.net",
  "KSEFNIK_NOTIFY_URL": "https://ntfy.example.com/losowa-nazwa-tematu"
}
```

- Pośrednik przekazuje ruch z `https://komputer.example.ts.net` na `http://127.0.0.1:8765`.
- Port ustaw na stałe. Każda firma potrzebuje innego portu i innego adresu.
- Adres podaj bez ścieżki. `https://komputer.example.ts.net/ksefnik` nie zadziała, bo formularze strony używają adresów od katalogu głównego.
- Pośrednik ma zachować nagłówek `Host` albo ustawić `127.0.0.1:8765`. Przy innej wartości strona odpowiada kodem 421.
- Nie wystawiaj strony do publicznego internetu. PIN chroni wysyłkę, ale samą fakturę zobaczy każdy, kto zna link i ma dostęp do strony.

## Powiadomienie

`KSEFNIK_NOTIFY_URL` to temat w [ntfy](https://ntfy.sh/) lub zgodnej usłudze. Powiadomienie mówi, że faktura czeka, i prowadzi do strony zgody. Nie zawiera danych z faktury, ale zawiera link. Kto zna nazwę tematu i ma dostęp do strony, ten zobaczy całą fakturę. Dlatego wybierz nazwę trudną do odgadnięcia i trzymaj stronę w sieci prywatnej.

Bez `KSEFNIK_APPROVAL_URL` link z powiadomienia prowadzi do `127.0.0.1` i na telefonie się nie otworzy. Nieudane powiadomienie nie przerywa prośby, agent zobaczy `ownerNotified` równe `false`.

## STOP

```bash
ksefnik stop      # blokuje wysyłkę we wszystkich procesach tego użytkownika
ksefnik resume    # odblokowuje, wymaga PIN-u
```

Czerwony przycisk STOP jest też na stronie zgody. Blokada działa na serwer MCP i na `ksefnik send`. Zatrzyma też fakturę, na którą jest już zgoda, o ile dokument nie zdążył wyjść do KSeF.

Po 5 błędnych próbach PIN jest zablokowany na 15 minut, także po ponownym uruchomieniu programu. Każda następna blokada trwa dwa razy dłużej: 30 minut, godzinę i tak dalej, najwyżej 24 godziny. Poprawny PIN zeruje licznik. Zmiana PIN-u wymaga podania starego. Gdy go nie pamiętasz, usuń plik `~/.ksefnik/pin.json` i ustaw nowy.

## Dziennik

Każda prośba, decyzja i błędny PIN trafia do `~/.ksefnik/audit.jsonl`. Wpis o fakturze ma czas, NIP, numer faktury, skrót SHA-256 dokumentu i wynik. Gdy zgody nie da się zapisać w dzienniku, faktura nie zostanie wysłana. Wysyłki z terminala przez `ksefnik send` też są tam zapisywane.

## Wysyłka z terminala

```bash
ksefnik validate faktura.xml
ksefnik send faktura.xml
```

`send` pokazuje opis faktury i pyta o zgodę, bez PIN-u. Opcja `--yes` pomija pytanie i służy do skryptów. Polecenie nie sprawdza, czy sprzedawcą jest firma z `KSEF_NIP`, więc przeczytaj opis przed potwierdzeniem.

:::caution
Zgoda chroni przed pomyłką agenta, który używa narzędzi MCP. Agent z pełnym dostępem do terminala może uruchomić `ksefnik send --yes` albo odczytać token. Jeśli tylko pobierasz faktury, używaj tokenu z samym odczytem.
:::
