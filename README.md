# Marivect — 0.5.4

Platforma za nadzor udaljene opreme. Rust/Axum, PostgreSQL, React/TypeScript, Docker Compose. Sučelje na hrvatskom.

## Čista instalacija (bez demo podataka i Python skripti)

Na Linux serveru s Docker Compose v2 i OpenSSL:

```sh
umask 077
# Samo ako .env još ne postoji:
test ! -e .env && (
  printf 'POSTGRES_PASSWORD=%s\n' "$(openssl rand -hex 32)"
  printf 'APP_DB_PASSWORD=%s\n' "$(openssl rand -hex 32)"
  printf 'HTTP_PORT=8097\n'
  printf 'APP_ORIGIN=http://localhost:8097\n'
) > .env
```

U .env postavi APP_ORIGIN na stvarnu adresu servera, npr. http://192.168.50.19:8097, ; adrese dataloggera unose se u GUI bez allowliste u .env. Ne mijenjaj postojeće DB lozinke. Primjer IP adrese je ilustrativan.

```sh
docker compose up -d --build
```

Kreiraj stvarnu organizaciju i administratora (bez seeda):

```sh
read -r -s -p 'Lozinka administratora (min 12 znakova): ' ADMIN_PASSWORD
echo
printf '%s\n' "$ADMIN_PASSWORD" | docker compose --profile tools run --rm -T \
  -e BOOTSTRAP_ORGANIZATION='Moja organizacija' \
  -e BOOTSTRAP_EMAIL='admin@example.com' bootstrap
unset ADMIN_PASSWORD
```

Zamijeni naziv organizacije i e-mail. Naredba je za Bash; ako treba, dodaj sudo ispred docker. Za dodatnog korisnika postojeće organizacije koristi BOOTSTRAP_TENANT_ID (UUID iz ispisa bootstrap alata) umjesto BOOTSTRAP_ORGANIZATION. Nema javne registracije ni početne zadane lozinke.

Otvori adresu APP_ORIGIN u pregledniku. U izborniku Lokacije kreiraj lokaciju, u Uređaji dodaj datalogger, zatim u detaljima uredi proizvođača/model i lokaciju. Mjerni kanali mogu se dodati naknadno. U kartici Komunikacija postavi Campbell profil i tablice. PUSH token je potreban samo za PUSH.

## Stanje Campbell PULL

Profil se sprema u PostgreSQL (do 32 tablice, interval, početni broj zapisa, UTC pomak). **Automatski PULL još nije implementiran.** Stvarni read-only dohvat i otkrivanje tablica mogu se provjeriti bez simulatora:

```sh
docker compose --profile tools run --rm campbell-probe 192.168.10.20:80 --browse
docker compose --profile tools run --rm campbell-probe 192.168.10.20:80 Measurements_10min
```

Upiši stvarni endpoint i naziv tablice. Opcionalni CAMPBELL_USERNAME i CAMPBELL_PASSWORD u .env služe samo dijagnostici. Basic HTTP nije šifriran; koristi izoliranu mrežu/VPN i read-only račun. Probe ne sprema mjerenja. API prosljeđuje GUI dijagnostiku izoliranom Campbell servisu; ne kontaktira uređaje izravno. Credential_ref u profilu je zasad rezervirana referenca, ne lozinka.

## Nadogradnja postojeće instalacije

```sh
git pull origin master
docker compose up -d --build
```

Sačuvaj postojeću .env i backup baze. Migracija 0009 proširuje polje endpoint do 259 znakova. Postojeće demo organizacije i mjerenja se **ne brišu automatski**. Kreiraj novu stvarnu organizaciju bootstrap naredbom i koristi njezin račun. Za potpuno zasebnu praznu bazu koristi novi Compose project i slobodan port, ne briši postojeći volume. Ne pokreći down -v na bazi koju želiš sačuvati.

## Funkcionalnosti

- Prijava, organizacije, uloge administrator/operater/pregled, izolacija tenanta.
- Pregled, lokacije, registar uređaja, detalji s karticama mjerenja, podaci, kanali i komunikacija.
- Katalog parametara, konfigurabilni brojčani kanali, PUSH i mapped PUSH, deduplikacija i zadnje vrijednosti.
- Campbell konfiguracija i stvarna read-only CLI dijagnostika; automatski PULL, povijesni grafovi, alarmi i ChirpStack slijede.
- Legacy scheduler simulator više nije dostupan kroz GUI/API i worker ga ne izvršava. Njegova migracija/tablica ostaje radi kompatibilnosti. Demo seed i Python testovi ostaju isključivo za izolirani razvoj/CI, nisu dio instalacije ni korištenja.

## Operacije i sigurnost

Port 8097, pristup preko LAN-a; samo frontend ima host port. APP_ORIGIN mora točno odgovarati adresi preglednika. HTTP je za pouzdanu mrežu; produkcija zahtijeva TLS, sigurne cookies i kontrolu izlazne mreže. Tenant RLS, Argon2id, server-side sesije i CSRF. Backup/restore prije produkcije. Ne commitati .env.

```sh
docker compose ps
docker compose logs -f api worker
docker compose --profile tools run --build --rm checks
```

CI koristi odvojene testne podatke, ne stvarne uređaje. Dovršeni build i integracijske provjere za 0.5.4 još nisu potvrđeni. Detalji starijih implementacija: docs/REGISTRY_0.3.md, docs/COMMUNICATION_0.4.md, docs/STATUS.md i docs/openapi.yaml.

## 0.5.1 — prijava

Frontend nakon login zahtjeva izravno provjerava /api/v1/auth/me i učitava potvrđenu sesiju. Neispravan e-mail, prazna lozinka, greška zahtjeva ili nedostupna sesija prikazuju poruku na obrascu. Nema promjena baze, autentikacijskih pravila ili portova. Ako se prijava ne izvrši, provjeri APP_ORIGIN, dopuštenje kolačića i logove api/frontend.

## 0.5.2 — DNS/DDNS odredišta

U Campbell profilu unesi npr. `sample.ddns.net:8010` ili `192.168.10.20:80`. Nema CAMPBELL_ALLOWED_ENDPOINTS niti restarta nakon izmjene profila. Samo tenant administrator može spremati profil; API ne izvodi mrežne zahtjeve. CLI dijagnostika prihvaća DNS i IP, razrješava IPv4 pri svakom zahtjevu, blokira loopback/link-local i pinna razriješeni IP; koristi se samo iz operatorskog kontejnera bez DB mreže. Za budući automatski multitenant worker potrebna je dodatna izolacija izlazne mreže po tenantu; ne izlaži ovaj probe kao proizvoljni mrežni API. Lozinke u GUI i automatski PULL nisu implementirani. HTTP Basic koristi samo na pouzdanoj mreži/VPN-u.

## 0.5.3 — otkrivanje tablica u GUI

U Uređaji → Komunikacija → Uredi profil unesi DNS/IP i port, opcionalno korisničko ime i lozinku za zahtjev, klikni Testiraj vezu i učitaj tablice, označi tablice i klikni Učitaj parametre za pojedinu tablicu. Spremi profil. Podaci za autentikaciju nisu spremljeni niti se vraćaju u odgovoru. U 0.5.4 odabrani parametri mogu se uvesti u mjerne kanale. Automatski PULL nije aktivan. Nova usluga campbell-discovery nema DB mrežu ni host port. GUI dohvat zasad dopušta samo javne IPv4 adrese (uključujući DDNS), blokira privatne i posebne adrese, pinna DNS i nema preusmjeravanja. Privatne dataloggere provjerava lokalni operatorski probe; za GUI privatni pristup potrebna je dodatna mrežna izolacija. Nema nove migracije. HTTP Basic je nešifriran; ne koristiti preko nepouzdane mreže. Za nadogradnju docker compose up -d --build.

## 0.5.4 — Campbell kanali

Migracija 0010 dodaje mapiranje tablica i polja na mjerne kanale (tenant RLS). Najprije učitaj i spremi tablice; ponovno otvori profil, učitaj parametre, označi brojčane parametre te klikni Dodaj odabrane mjerne kanale. Naziv polja je labela, jedinica se čuva bez pretvorbe, ključ je deterministički po tablici i polju. Ponovni uvoz ne duplicira kanale; promjena jedinice se odbija. Maksimalno 128 kanala po uređaju. Spremanje postojećih tablica čuva mapiranja; uklanjanje tablice briše mapiranje, ne povijest mjerenja ili kanal. Uvoz je admin/CSRF i transakcijski; metadata se potvrđuje pri budućem stvarnom dohvatu. Automatski PULL i trajna pohrana vjerodajnica nisu još implementirani. Nadogradnja: docker compose up -d --build.
