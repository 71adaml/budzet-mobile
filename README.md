# Budżet domowy – wersja na telefon (iPhone i Android)

Aplikacja webowa do programu **Budżet domowy** (wersja na Windows). Instalujesz ją z Safari (iPhone)
albo z Chrome (Android) na ekranie głównym i działa jak zwykła aplikacja, także bez internetu.

**Twoje dane zostają w telefonie.** Ta strona zawiera tylko kod aplikacji – transakcje,
kategorie i budżety są zapisane w pamięci iPhone'a i nigdzie nie są wysyłane.

## Instalacja na iPhonie

1. Otwórz w **Safari**: https://71adaml.github.io/budzet-mobile/
2. Stuknij **Udostępnij** (kwadrat ze strzałką) → **Dodaj do ekranu początkowego**.
3. Uruchamiaj aplikację z ikony „Budżet” (nie z Safari – tylko wtedy dane są trwale zapisane).

## Instalacja na Androidzie

1. Otwórz w **Chrome**: https://71adaml.github.io/budzet-mobile/
2. Stuknij **Zainstaluj** na pasku u dołu albo menu **⋮ → Zainstaluj aplikację**
   (w aplikacji jest też przycisk w zakładce *Więcej*).
3. Uruchamiaj aplikację z ikony „Budżet”.

## Co potrafi

- Import wyciągu CSV z Credit Agricole (CA24) i PKO BP; inne banki (np. mBank, ING) rozpoznawane automatycznie po nazwach kolumn.
- Automatyczne kategorie (te same reguły co na komputerze).
- **Pulpit**: saldo miesiąca z linią salda narastająco, przychody, wydatki, stopa oszczędności, prognoza na koniec miesiąca, wydatki wg kategorii, przychody i wydatki z 6 miesięcy, przychody wg źródeł i podsumowanie miesięcy.
- **Konta i kredyty** (Więcej → Moduły albo kafelki na Pulpicie): konta i majątek, kredyty, wartość netto, plan spłaty długów (lawina / kula śnieżna z nadpłatą), cele oszczędnościowe. Te same dane co w programie na komputerze.
- **Oszczędności** (1.12.0): kafelek „Odłożone na oszczędności” na Pulpicie (zaokrąglenia, CashSaver i przelewy własne netto). W Kontach konto może „doliczać przelewy własne z wyciągu”: stan wpisujesz raz, a późniejsze przelewy z konta głównego dodają się same (wypłaty odejmują). Słowa, np. „zaokrąglenie”, przypisują przelewy do jednego konta (CashSaver); konto bez słów dostaje pozostałe. Tak samo jak program 1.14.0 na komputerze.
- **Kalendarz płatności** (Więcej → Moduły albo karta „Do zapłaty w 7 dni” na Pulpicie): raty i rachunki w kalendarzu miesiąca, przypomnienie N dni przed terminem (baner i liczba na ikonie aplikacji), odhaczanie ręcznie albo samo po imporcie, gdy opis przelewu zawiera „opis w banku”. Tabele `planned_payments` i `planned_paid` wspólne z programem 1.8.0 na komputerze.
- **Cashflow** (Więcej → Moduły): prognoza salda kont dzień po dniu na 3, 6 lub 12 miesięcy (saldo kont bieżących, średnie wpływy w typowym dniu wypłaty, terminy z kalendarza płatności, wydatki zmienne), wykres z progiem ostrzeżenia i tabela miesięcy. Próg i horyzont zapamiętuje telefon.
- **Wspólne wydatki** (Więcej → Moduły): wydatki dzielone z drugą osobą (domyślnie 50/50, imiona i podział do ustawienia), saldo „kto komu ile oddaje” od początku, „Rozlicz teraz” i ręczne wyrównania. Swój wydatek z banku oznaczysz w Transakcjach (arkusz transakcji → „Wspólny wydatek”). Te same tabele co w programie 1.10.0 na komputerze.
- **Media** (Więcej → Dom): liczniki prądu, gazu, wody i ciepła; szybkie wpisywanie odczytu, zużycie w miesiącach (liniowo między odczytami), średnio dziennie, szacowany koszt (cena za jednostkę + opłaty stałe) i ostrzeżenie, gdy ostatni okres jest o 20% powyżej średniej. Te same tabele co w programie 1.11.0 na komputerze.
- **Pojazdy** (Więcej → Dom): tankowania (kwota, przebieg, litry), serwis, ubezpieczenie; tankowania z banku (Orlen, BP, Shell…); koszt w 12 miesiącach, koszt na km, średnie spalanie; terminy OC, przeglądu, oleju po dacie lub przebiegu z alertem 30 dni / 1000 km, „Zrobione” ustawia następny termin, „Do kalendarza płatności”. Te same tabele co w programie 1.12.0 na komputerze.
- **Umowy i dokumenty** (Więcej → Dom): umowy, abonamenty, ubezpieczenia i gwarancje; koniec umowy, „wypowiedzenie do” (koniec minus okres wypowiedzenia), automatyczne przedłużanie, alert 30 dni wcześniej, koszt miesięczny, „Do kalendarza płatności”. Te same tabele co w programie 1.13.0 na komputerze (plik umowy otwiera się na komputerze).
- Lista transakcji z wyszukiwaniem, zmiana kategorii, notatki, nowe reguły.
- Budżety (limity na kategorie) z kopiowaniem z poprzedniego miesiąca; stuknięcie kategorii pokazuje jej wydatki w danym miesiącu.
- Ten sam plik bazy `budget.db` co program na Windows – można przenosić dane w obie strony.

## Dla innej osoby

Wystarczy wysłać link. Każdy telefon ma własną, osobną bazę – nikt nie widzi cudzych transakcji.

## Synchronizacja z komputerem

Plik bazy na komputerze: `C:\Users\<nazwa>\.budzet_domowy\budget.db`.

- **Komputer → telefon:** skopiuj `budget.db` do iCloud Drive / OneDrive, w aplikacji: Więcej → *Wczytaj bazę z pliku*.
- **Telefon → komputer:** Więcej → *Zapisz kopię bazy* → *Zachowaj w Plikach*; na komputerze zamknij program i podmień `budget.db`.

Pracuj w jednym miejscu naraz: wczytanie pliku zastępuje dane. Pomarańczowa kropka w nagłówku
oznacza zmiany w telefonie, których jeszcze nie zapisano do pliku.

## Dla programisty

Czysty HTML/CSS/JS bez kompilacji, baza SQLite przez [sql.js](https://github.com/sql-js/sql.js) (MIT, w `vendor/`).
Logika w `js/` odpowiada modułom `logic/` programu na Windows (schemat bazy w wersji 4).
Przy każdej zmianie plików podbij `VERSION` w `sw.js` i `APP_VERSION` w `js/app.js`.

Testy: `node tests/banks.test.mjs`, `node tests/dashboard.test.mjs`, `node tests/wealth.test.mjs`, `node tests/planner.test.mjs`, `node tests/cashflow.test.mjs`, `node tests/shared.test.mjs` (i pozostałe pliki `tests/*.test.mjs`).

Test zgodności z programem na Windows (wymaga Node i kodu programu):

```
python3 tests/compat_check.py ścieżka/do/budget_app
```
