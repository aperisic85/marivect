# Marivect — 0.6.0

Platforma za nadzor udaljene opreme. Rust/Axum, PostgreSQL, React/TypeScript, Docker Compose. Sučelje na hrvatskom.

## 0.6.0 — Nadzor uređaja

Nakon prijave otvara se Nadzor. Uloga viewer ima samo pregled mjerenja u sučelju. Administrator i operater zadržavaju navigaciju. Odaberi uređaj po nazivu ili lokaciji, zatim mjerni kanal i razdoblje od 1 h do 30 dana. Graf, tablica i statistika koriste do 5.000 najnovijih zapisa u odabranom razdoblju po vremenu mjerenja. Vremena su lokalna za preglednik. Zadnje vrijednosti osvježavaju se svakih 15 s, povijest i statusi svakih 30 s.

Status prijama koristi vrijeme primitka i očekivani interval iz Komunikacije. Kašnjenje počinje nakon jednog intervala, zastoj nakon tri. Ako interval nije zadan, prikazuje se zasebna oznaka. Nadogradnja s 0.5.5 ne zahtijeva promjene baze ni .env.

## Čista instalacija (bez demo podataka i Python skripti)

Na Linux serveru s Docker Compose v2 i OpenSSL:

```sh
umask 077
# Samo ako .env još ne postoji:
test ! -e .env && (
  printf 'POSTGRES_PASSWORD=%s\n' "$(openssl rand -hex 32)"
  printf 'APP_DB_PASSWORD=%s\n' "$(openssl rand -hex 32)"
  printf 'MARIVECT_KEY=%s\n' "$(openssl rand -hex 32)"
  printf 'HTTP_PORT=8097\n'
  printf 'APP_ORIGIN=http://localhost:8097\n'
) > .env
```

U .env postavi APP_ORIGIN na stvarnu adresu servera, npr. http://192.168.50.19:8097. adrese dataloggera unose se u GUI bez allowliste u .env. Ne mijenjaj postojeće DB lozinke. Primjer IP adrese je ilustrativan.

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

## 0.5.5 — Campbell PULL

1. U odjeljku Uređaji → Detalji → Komunikacija odaberi Postavi vezu ili Uredi profil. Unesi IP ili DNS s portom, npr. sample.ddns.net:8010. Pomak je lokalno vrijeme dataloggera minus UTC u minutama. Timeout je 1–30 s.
2. Ako uređaj traži HTTP Basic, uključi autentikaciju, unesi korisničko ime i po potrebi lozinku. Testiraj vezu provjerava BrowseSymbols bez spremanja. Otkrij tablice prikazuje popis.
3. Označi tablice, postavi interval i početni broj zapisa, pa odaberi Spremi i nastavi s kanalima. Klikni Učitaj parametre. Dodaj brojčane kanale i uključi Automatski PULL. Spremi promjene.
4. Uz svaku tablicu provjeri broj povezanih kanala i vrijeme posljednjeg uspješnog dohvata. Profil se osvježava svakih 15 sekundi. U slučaju greške provjeri vezu, mapirana imena, jedinice i brojčane vrijednosti.

Migracija 0011 uklanja staru referencu i ostavlja PULL isključen za postojeće profile. Podatke za test iz 0.5.4 treba jednom ponovno unijeti. API i worker koriste isti MARIVECT_KEY (64 heksadecimalna znaka). Obavezno sačuvaj ključ odvojeno od baze i ne generiraj novi pri nadogradnjama. Ako je varijabla u .env prazna, popuni je rezultatom naredbe openssl rand -hex 32. Korisničko ime i lozinka šifrirani su AES-256-GCM uz vezivanje za organizaciju, uređaj i adresu. Pri promjeni adrese ponovno unesi podatke. Isključivanje autentikacije i spremanje briše ih. Za web sučelje koristi HTTPS na reverse proxyju i odgovarajući APP_ORIGIN.

GUI i worker koriste izolirani campbell-discovery i samo javne IPv4 adrese (uključujući DNS/DDNS). HTTP prema uređaju nije šifriran. Ne šalji vjerodajnice preko nepouzdane mreže. Za privatne adrese ostaje lokalni CLI.

Worker obrađuje samo odabrane tablice s mapiranim kanalima. Prvi dohvat koristi most-recent, a zatim since-record od sljedećeg broja zapisa. Potreban je zapis s poljem no. Broj zapisa i mjerenja spremaju se u istoj transakciji. Neispravna jedinica ili nenumerički podatak prekida cijeli paket. Reset brojača dataloggera ne detektira se automatski. Prije promjene fizičkog uređaja provjeri mapiranja. Uklanjanje tablice briše veze s kanalima i poziciju dohvata, a povijesna mjerenja ostaju.

### CLI dijagnostika

Profil se sprema u PostgreSQL (do 32 tablice, interval, početni broj zapisa, UTC pomak). Automatski PULL se uključuje za svaki uređaj zasebno. Stvarni read-only dohvat i otkrivanje tablica mogu se provjeriti bez simulatora:

```sh
docker compose --profile tools run --rm campbell-probe 192.168.10.20:80 --browse
docker compose --profile tools run --rm campbell-probe 192.168.10.20:80 Measurements_10min
```

Upiši stvarni endpoint i naziv tablice. Opcionalni CAMPBELL_USERNAME i CAMPBELL_PASSWORD u .env služe samo dijagnostici. Basic HTTP nije šifriran; koristi izoliranu mrežu/VPN i read-only račun. Probe ne sprema mjerenja. API prosljeđuje GUI dijagnostiku izoliranom Campbell servisu; ne kontaktira uređaje izravno.

## Nadogradnja postojeće instalacije

```sh
git pull --ff-only origin master
# Postojeća instalacija s popunjenim .env
grep -q '^MARIVECT_KEY=' .env || printf '\nMARIVECT_KEY=%s\n' "$(openssl rand -hex 32)" >> .env
chmod 600 .env
docker compose up -d --build
```

Sačuvaj postojeću .env i backup baze. Migracija 0009 proširuje polje endpoint do 259 znakova. Postojeće demo organizacije i mjerenja se **ne brišu automatski**. Kreiraj novu stvarnu organizaciju bootstrap naredbom i koristi njezin račun. Za potpuno zasebnu praznu bazu koristi novi Compose project i slobodan port, ne briši postojeći volume. Ne pokreći down -v na bazi koju želiš sačuvati.

## Funkcionalnosti

- Prijava, organizacije, uloge administrator/operater/pregled, izolacija tenanta.
- Pregled, lokacije, registar uređaja, detalji s karticama mjerenja, podaci, kanali i komunikacija.
- Katalog parametara, konfigurabilni brojčani kanali, PUSH i mapped PUSH, deduplikacija i zadnje vrijednosti.
- Campbell konfiguracija, automatski PULL i CLI dijagnostika. Povijesni grafovi, alarmi i ChirpStack slijede.
- Legacy scheduler simulator više nije dostupan kroz GUI/API i worker ga ne izvršava. Njegova migracija/tablica ostaje radi kompatibilnosti. Demo seed i Python testovi ostaju isključivo za izolirani razvoj/CI, nisu dio instalacije ni korištenja.

## Operacije i sigurnost

Port 8097, pristup preko LAN-a; samo frontend ima host port. APP_ORIGIN mora točno odgovarati adresi preglednika. HTTP je za pouzdanu mrežu; produkcija zahtijeva TLS, sigurne cookies i kontrolu izlazne mreže. Tenant RLS, Argon2id, server-side sesije i CSRF. Backup/restore prije produkcije. Ne commitati .env.

```sh
docker compose ps
docker compose logs -f api worker
docker compose --profile tools run --build --rm checks
```

CI koristi odvojene testne podatke, ne stvarne uređaje. Detalji starijih implementacija: docs/REGISTRY_0.3.md, docs/COMMUNICATION_0.4.md, docs/STATUS.md i docs/openapi.yaml.

## 0.5.1 — prijava

Frontend nakon login zahtjeva izravno provjerava /api/v1/auth/me i učitava potvrđenu sesiju. Neispravan e-mail, prazna lozinka, greška zahtjeva ili nedostupna sesija prikazuju poruku na obrascu. Nema promjena baze, autentikacijskih pravila ili portova. Ako se prijava ne izvrši, provjeri APP_ORIGIN, dopuštenje kolačića i logove api/frontend.
