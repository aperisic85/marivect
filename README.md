# Marivect — razvojna verzija 0.4.6

Multitenant nadzor udaljene opreme: Rust/Axum/Tokio + SQLx/PostgreSQL 17 + React/TypeScript/Vite. Docker i Docker Compose dio su osnovnog načina rada.

**Postojeća instalacija 0.1:** prati [docs/UPGRADE_0.2.md](docs/UPGRADE_0.2.md). Nadogradnja čuva `.env`, prvu primijenjenu migraciju i postojeće podatke. Ne briši bazu.

## Nadogradnja postojeće instalacije (0.2–0.4)

Sačuvaj postojeću .env datoteku i sigurnosnu kopiju baze. Ne prepisuj već primijenjene migracije. Nakon git pull:

```sh
docker compose build api frontend
docker compose up -d db
docker compose run --rm migrate
docker compose up -d --force-recreate api worker frontend
```

Ako koristiš sudo za Docker, dodaj ga naredbama. Migracije 0003–0008 dodaju lokacije, katalog, mapiranje, interval prijama scheduler i Campbell profile bez brisanja postojećih mjerenja. Ne pokreći seed na postojećoj produkcijskoj bazi.

## Pristup preko lokalne mreže

U postojeću .env dodaj ili prilagodi:

```ini
HTTP_PORT=8097
APP_ORIGIN=http://192.168.50.19:8097
```

IP je primjer: upiši stvarnu adresu servera. APP_ORIGIN mora biti identičan adresi preglednika, bez završne kose crte. Za pristup s istog računala zadani origin je http://localhost:8097. Nginx sluša na svim IPv4 sučeljima servera; ograniči pristup vatrozidom na pouzdanu LAN mrežu. Za produkciju koristi TLS i sigurne kolačiće. Baza i API nisu izloženi na host portovima.

## Nova instalacija

Preduvjeti: Docker Engine/Desktop s Compose v2 i Python 3. Lokalni Rust i Node nisu potrebni.

```sh
python3 scripts/init-env.py
docker compose build api frontend
docker compose up -d --pull never
docker compose --profile tools run --rm --pull never seed
python3 scripts/create-user.py --email tvoj@email.hr
```

Otvori adresu iz APP_ORIGIN (zadano **http://localhost:8097**) i prijavi se lozinkom koju si postavio. Seed stvara dvije demo organizacije i uređaje, bez lažnih mjerenja. `create-user.py` stvara korisnika/admina organizacije A, a može dodati članstvo i u drugoj organizaciji. Detalji su u uputama za nadogradnju.

```sh
python3 scripts/simulate-push.py --source A
python3 scripts/simulate-push.py --source B --value 13.1
```

Za ove naredbe ne trebaju `sudo`, `source .env` ni korisnički login. Servisni token je zaseban identitet uređaja. Simulator s `--source` čita demo token iz lokalne `.env`; za ručno dodan uređaj koristi `SOURCE_TOKEN` varijablu.

## Implementirano

- Compose servisi: PostgreSQL, jednokratni migrator, API, worker, Nginx/frontend; tools profili za seed, korisnički bootstrap i Rust provjere.
- Servisni image gradi se lokalno. `pull_policy: never` uklanja pokušaj njegova preuzimanja s Docker Huba. Vanjske bazne slike i dalje se preuzimaju tijekom builda.
- Runtime DB uloga nije superuser, vlasnik tablica ni BYPASSRLS. Tenant podaci imaju FORCE RLS i kompozitne strane ključeve; tenant kontekst je transakcijski.
- Argon2id lozinke, server-side sesije od 12 sati, hashirani session tokeni, HttpOnly/SameSite=Strict cookie i CSRF/Origin provjera mutacija. Tokeni se ne spremaju u localStorage.
- Login limit na Nginxu (5/min uz burst 10 po IP-u) i najviše 4 istodobne provjere lozinki u API-ju.
- Lokalni provisioning korisnika i članstava s ulogama `tenant_admin`, `operator`, `viewer`. Nema javne registracije niti hardkodirane administratorske lozinke.
- Web login/logout, odabir organizacije, popis uređaja i latest mjerenja. Promjena tenanta uklanja prethodne tenant queryje i resetira detalj/obrazac.
- Administrator može dodati uređaj, do 128 brojčanih senzora i servisni token prikazan jednom. Viewer i operator imaju samo pregled u ovoj fazi. API provjerava prava neovisno o UI-ju.
- Normalizirani push, validacija ključeva i jedinica, trajni događaji/mjerenja, deduplikacija po tenant/uređaj/message_id i konflikt 409 za drugačiji payload istog ID-a.
- Stariji ili jednako star zapis ne mijenja noviji latest. Povijesni zapisi ostaju u bazi, ali history API i grafovi još nisu dodani.
- Latest osvježavanje svakih 15 s; nepostojeće mjerenje je null, ne nula. Razvojni prag zastarjelosti 5 min nije komunikacijski online/offline status.
- Registar lokacija s koordinatama, metapodaci uređaja, katalog standardnih i tenant parametara te dodavanje i preimenovanje brojčanih kanala.
- Mapirani JSON PUSH na /api/v1/ingest/mapped; mapiranje vanjskih polja na interne kanale, provjera jedinica, pohrana izvornog događaja i deduplikacija.
- Očekivani interval prijama po uređaju (10–604800 s ili isključeno); status redovit, kasni, zastarjelo, nema podataka ili nije konfigurirano. Kašnjenje >1 interval, zastarjelo >3 intervala. Status nije mrežni ping; ponovljeni isti događaj ne osvježava vrijeme.
- Trajni razvojni scheduler simulator: interval, uključenje, sljedeći ciklus, posljednji ciklus i brojač izvršenja; worker provjerava dospjele rasporede svakih 5 s. Ne kontaktira uređaj niti generira mjerenja. Campbell PULL još nije implementiran.
- Campbell CSIJSON DataQuery parser, provjera sheme, brojčanih vrijednosti i jedinica, eksplicitna vremenska zona uređaja i izrada most-recent/since-record upita. HTTP transport za ručni read-only probe je dodan; automatski dohvat i trajni cursor još nisu implementirani.
- Detalji: [registar 0.3](docs/REGISTRY_0.3.md), [komunikacija 0.4](docs/COMMUNICATION_0.4.md).

## Struktura

- `backend/src/auth.rs`: sesije, lozinke, CSRF i članstva.
- `backend/src/console.rs`: autorizirani pregled i kreiranje uređaja.
- `backend/src/bin/`: API, worker, migrator, demo seed i lokalni bootstrap.
- `backend/migrations/`: nepromjenjivi SQL koraci; nova funkcionalnost ide u nove migracije.
- `frontend/src/`: React konzola na hrvatskom.
- `scripts/`: priprema okruženja, nadogradnja, korisnici i simulator.
- `tests/`: unit testovi u Rustu, SQL izolacijski scenariji i HTTP testovi.
- `docs/`: puna specifikacija, OpenAPI, upgrade i status provjera.

## Provjere

Uz pokrenut i seedan stack:

```sh
docker compose config --quiet
docker compose --profile tools run --build --rm checks
python3 tests/smoke.py
docker compose exec -T db psql -U marivect_migrator -d marivect -v ON_ERROR_STOP=1 < tests/identity.sql
python3 tests/auth_smoke.py
```

`auth_smoke.py` kreira zasebne nasumične testne korisnike i testni uređaj, provjerava login, cookie, CSRF, RBAC, tenant izolaciju, push i logout. Koristi isključivo razvojnu/testnu bazu. SQL test rollbacka fixtureove. GitHub CI uključuje oba skupa testova.

Frontend provjera: `docker compose build frontend` radi `npm ci`, TypeScript i Vite build. Rust checks rade fmt, Clippy i unit testove. Frontend lint i pravi browser E2E nisu dio osnovnog CI-ja. Izvršene provjere i ograničenja su u `docs/STATUS.md`.

## Sigurnost i operacije

Sustav je još razvojna verzija. Compose izlaže samo Nginx na `0.0.0.0:<HTTP_PORT>` (zadano 8097); baza i API nemaju host port. Lokalni HTTP cookie ima `COOKIE_SECURE=false` u Composeu. Kod API-ja zadana vrijednost je Secure=true ako varijabla nije eksplicitno false. Produkcija zahtijeva TLS i točan `APP_ORIGIN`. Iza drugog reverse proxyja pravilno definirati login rate limiting; ne vjerovati proizvoljnom klijentskom IP headeru.

Globalne identity tablice nemaju runtime table grant. Uske SECURITY DEFINER funkcije omogućuju samo potrebne operacije. Memberships imaju posebnu auth RLS SELECT politiku radi razrješavanja članstava prije odabira tenanta. Credentials imaju auth SELECT lookup i INSERT politiku koja zahtijeva odgovarajući tenant kontekst. Runtime ne čita hashove servisnih tokena izravno.

Lokalni migrator/bootstrap koristi privilegiranu inicijalnu DB ulogu; produkcija treba odvojeni provisioning i kontrolirano izvođenje migracija. `bootstrap` prima lozinku na stdin. `.env` se ne commita. Generirane lozinke za bazu vrijede pri inicijalizaciji volumea; promjena `.env` ne rotira postojeće DB lozinke. `seed` namjerno rotira demo tokene prema `.env` i ostaje development-only.

Sesije se mogu opozvati logoutom; deaktivacija korisnika ili promjena članstva djeluje pri sljedećem API zahtjevu. Sesije nemaju sliding expiry. Reset lozinke, web upravljanje članstvima, cleanup isteklih sesija, audit, retencija i lifecycle servisnih tokena još nisu implementirani. Ako se odgovor za kreiranje uređaja izgubi nakon commita ili se izgubi prikazani token, UI ga ne može ponovno prikazati; samostalni siguran tok rotacije slijedi u idućoj fazi.

Ingest je sinkron i vraća 200 tek nakon uspješne transakcije, a ne asinkroni 202. Payload je ograničen na 64 KiB / 128 mjerenja. Nije implementiran puni ingest rate limiting. Neispravan JSON koristi standardni Axum rejection; vlastite greške imaju code i request_id. Postojeći source/latest endpoint ostaje radi razvojne kompatibilnosti i dopušta pristup samo uređaju vezanom uz servisni token.

```sh
docker compose logs -f api worker
docker compose down
```

Named volume `pgdata` ostaje nakon `down`. **`down -v` briše bazu.** Backup/restore i test oporavka treba dodati prije produkcije.

## Nastavak

1. Sigurna rotacija i opoziv servisnih tokena, audit, prošireni lifecycle uređaja i senzora.
2. History API i grafovi; tekst/logičke vrijednosti, retencija i asinkroni ingest sa statusima.
3. Stvarni transport, lease/retry i cursor za dohvat; potvrđeni Campbell HTTP adapter tek nakon poznatog modela/firmwarea, formata i sigurnih mrežnih profila.
4. Potvrđena ChirpStack verzija, webhook fixture, decoder/mapping i DevEUI/application allowlist.
5. Alarmi, karta s atribucijom, obavijesti i provjerene capability naredbe.

Campbell decoder je implementiran prema dokumentaciji, ali fizički uređaj nije verificiran. Automatski HTTP PULL, PakBus, ChirpStack webhook i downlink nisu implementirani. Simulator koristi vlastiti JSON ugovor.

## Ovisnosti

Axum 0.8, Tokio 1, SQLx 0.8, Argon2 0.5.3, React 19, Vite 7 i TypeScript 5.9. Docker frontend koristi Node 22. Cargo/npm lock datoteke su uključene; Rust build koristi `--locked`. Docker slike još nisu digest-pinane.

Službene reference: https://docs.rs/argon2/0.5.3/argon2/ , https://docs.rs/axum/latest/ , https://www.postgresql.org/docs/17/ddl-rowsecurity.html , https://vite.dev/guide/ .

## Campbell HTTP dijagnostika (0.4.5)

U .env dodaj točne dopuštene privatne IPv4 adrese i portove, npr. `CAMPBELL_ALLOWED_ENDPOINTS=192.168.10.20:80`. Primjer je ilustrativan. Pokreni:

```sh
docker compose build api
docker compose --profile tools run --rm campbell-probe 192.168.10.20:80 Table1
```

Probe izvršava stvarni read-only DataQuery i prikazuje polja, jedinice, broj zapisa i vremena (najviše pet). Ne pohranjuje mjerenja. Možeš dodati treći argument, broj sljedećeg zapisa. Podržana je opcionalna Basic autentikacija. HTTP ne šifrira vjerodajnice; koristi samo izoliranu pouzdanu mrežu ili VPN. Poseban probe kontejner nema pristup internoj DB mreži. Ograniči izlaznu mrežu i vatrozidom; aplikacijska allowlista nije zamjena za firewall. Timeout 12 s, limit odgovora 2 MiB, bez DNS-a, proxyja i preusmjeravanja. Worker ostaje na internoj mreži dok se ne potvrdi stvarni odgovor uređaja. Za ovu dijagnostiku nije potrebna posebna migracija.

### Otkrivanje tablica i autentikacija

Na temelju iskustva iz datalog-all, decoder prihvaća opcionalni 64-bitni broj zapisa, null/prazne podatke, opcionalne jedinice i konačne numeričke stringove. Jedinice se ne pretpostavljaju niti automatski pretvaraju.

U .env po potrebi postavi CAMPBELL_USERNAME i CAMPBELL_PASSWORD (ne commitati). Lozinka se curl procesu predaje kroz stdin, ne kroz argumente. Koristi read-only račun. Otkrivanje tablica (BrowseSymbols):

```sh
docker compose --profile tools run --rm campbell-probe 192.168.10.20:80 --browse
```

Za odabranu tablicu ponovi DataQuery probe iz prethodnog primjera. GUI konfiguracija po uređaju i više tablica dodani su u 0.4.6; automatski worker, trajni cursor i DDNS još nisu implementirani. Transport zasad ostaje curl kako bi Cargo.lock ostao nepromijenjen. Nema nove migracije.

## Campbell komunikacijski profili (0.4.6)

Migracija 0008 dodaje tenant-scoped profile i tablice. U detaljima uređaja odaberi Campbell PULL, postavi privatni IPv4:port (mora biti u CAMPBELL_ALLOWED_ENDPOINTS na serveru), UTC pomak sata u minutama, opcionalnu referencu vjerodajnice te do 32 tablice s intervalom 10–604800 s, početnim brojem zapisa 1–1000 i odabirom. Referenca je rezervirana za buduće povezivanje sa server-side tajnama; lozinke se ne spremaju u bazu. Tablice se zasad unose ručno, probe --browse ostaje za otkrivanje. Spremanje ne pokreće mrežni dohvat. GET/PUT/DELETE /api/v1/tenants/{tenant}/devices/{device}/campbell; mutacije zahtijevaju admin, Origin i CSRF. Brisanje konfiguracije ne briše mjerenja. Nakon promjene allowliste ponovno kreiraj API kontejner. CI nije još potvrđen.
