# Bezpieczeństwo

## Zgłaszanie podatności

Nie opisuj podatności w publicznym zgłoszeniu. Użyj prywatnego formularza GitHuba:
[Report a vulnerability](https://github.com/CodeFormers-it/ksefnik/security/advisories/new).

Podaj wersję, sposób odtworzenia i skutek. Nie dołączaj prawdziwych tokenów, faktur ani wyciągów.
Poprawki dostaje najnowsza wydana wersja.

## Przed czym Ksefnik chroni

| Zagrożenie | Zabezpieczenie |
| --- | --- |
| Agent AI wysyła fakturę bez zgody | Wysyłka jest domyślnie wyłączona. Po włączeniu wymaga PIN-u właściciela, a brak odpowiedzi oznacza odmowę |
| Dane do płatności ukryte w fakturze | Strona zgody pokazuje wszystkie rachunki, faktora, link do płatności i pozycje. Ostrzega o rachunkach i linkach w treści, a cały XML jest dostępny pod linkiem |
| Podmiana dokumentu po zgodzie | Wysyłane są bajty, które opisano właścicielowi. Skrót SHA-256 trafia do dziennika |
| Zgadywanie PIN-u | Pięć błędnych prób blokuje PIN na 15 minut, a każda następna blokada trwa dwa razy dłużej, także po ponownym uruchomieniu. Próby trafiają do dziennika |
| Obca strona w przeglądarce klika za właściciela | Sprawdzane są nagłówki Host i Origin, strona nie używa JavaScriptu i nie daje się osadzić. Słucha tylko na `127.0.0.1` |
| Agent czyta lub nadpisuje pliki poza księgowością | Dostęp tylko do `KSEFNIK_DIRS`, po rozwiązaniu dowiązań. Pliki ukryte, tokeny i baza są zamknięte zawsze. Istniejące pliki nie są nadpisywane |
| Podmieniony rachunek na fakturze | Przed utworzeniem pliku przelewów rachunek jest sprawdzany na białej liście podatników VAT. Agent nie może tego pominąć |
| Podwójna zapłata | Odmowa dla faktur dopasowanych do przelewu, skorygowanych, już wpisanych do pliku i takich, których kwota zgadza się z nieopisanym przelewem |
| Wyciek tokena | Token z pliku o uprawnieniach `600`, nigdy z argumentu programu. Nie pojawia się w błędach ani dziennikach |
| Zmieniony lub niepełny dokument z KSeF | Skrót i liczba dokumentów są porównywane z danymi z KSeF |
| Złośliwy XML lub archiwum | Zakaz DOCTYPE, limity rozmiaru, kontrola nazw plików w paczce |
| Polecenia ukryte w treści faktury | Serwer mówi klientowi, że treść faktur i tytułów to dane. To wskazówka dla modelu, a nie twarda blokada |

## Przed czym nie chroni

Program z pełnym dostępem do Twojego konta w systemie może odczytać token, usunąć blokadę STOP
i połączyć się z KSeF samodzielnie. Ogranicz szkody po stronie KSeF: do pobierania faktur używaj
tokena tylko z uprawnieniem do odczytu.

Strona zgody pokazuje treść faktury każdemu, kto zna jej losowy adres i może się z nią połączyć.
Jeśli wystawiasz ją na telefon, zrób to w sieci prywatnej (na przykład Tailscale), a temat ntfy
wybierz taki, którego nikt nie zgadnie.

`confirm-match` zapisuje decyzję, którą agent podaje jako Twoją. Przed podpisaniem przelewów
w banku porównaj ich listę z fakturami.
