# Marivect 0.22.1

Marivect prikuplja i prikazuje mjerenja udaljenih uređaja. Svaka organizacija ima svoje korisnike, lokacije, uređaje i mjerne kanale.

## Teme sučelja · 0.22.1

Za nadogradnju s 0.22.0 pokreni `git pull --ff-only origin master` i `sudo docker compose up -d --build`. Ažuriraj API i frontend zajedno. Nema nove migracije baze.

- **Račun → Tema na ovom uređaju** odmah mijenja izgled. Preglednik pamti odabir po organizaciji, uključujući druge korisnike istog profila preglednika. Odabirom **Organizacijska** ponovno se koristi zajednička tema.
- **Račun → Prilagodba prikaza → Tema organizacije** omogućuje administratoru pregled i spremanje zadane teme. Odaberi **Spremi prikaz** ili **Odustani**. Ostali uređaji preuzimaju promjenu pri osvježavanju postavki.
- **Marivect** zadržava dosadašnji izgled. **Laguna** koristi tirkizne naglaske i zaobljene kartice. **Terminal** ima kompaktnije tablice i brojke jednake širine. **Terra** ima tople tonove i veće naslove.

Sunce i mjesec prebacuju svijetli i tamni način neovisno o temi. Boja navigacije, logotip i boje stanja na SCADA elementima ostaju zasebne postavke.

## GPS i nadzor sidrišta · 0.22.0

Za nadogradnju s 0.21.0 napravi sigurnosnu kopiju baze i pokreni

```bash
git pull --ff-only origin master
sudo docker compose up -d --build
```

Migracija 0025 dodaje GPS nadzor po uređaju. Postojeće lokacije ostaju nepromijenjene.

1. Na Campbell uređaju poveži dva analogna kanala za širinu i dužinu. Vrijednosti moraju biti decimalni stupnjevi s istim vremenom mjerenja. Sirovi NMEA format stupnjeva i minuta nije podržan.
2. Kao administrator otvori **Objekti → odaberi objekt → GPS**. Odaberi kanale Latitude i Longitude. Provjeri sidrište, koje se početno popunjava iz lokacije, i upiši radijus od 1 do 100 000 m. Predloženih 30 m prilagodi stvarnom sidrištu.
3. Klikni **Uključi GPS nadzor**. Sustav provjerava i postojeći zadnji par mjerenja. Na karti su vidljivi krug, sidrište i spoj do bove. Klik na marker prikazuje udaljenost i vrijeme zadnje valjane pozicije.
4. Izlazak iz kruga pokreće kritični alarm. Povratak na granicu ili unutar kruga zatvara događaj. Promjena zone zatvara prethodni alarm i ponovno procjenjuje poziciju. Isključivanje vraća fiksnu lokaciju.

Izračun koristi haversine formulu. Odbacuju se par (0, 0), koordinate izvan raspona i mjerenja više od minute u budućnosti. Bez novog valjanog para ostaje zadnji položaj. Nakon tri očekivana intervala (30 minuta bez postavljenog intervala) dobiva oznaku zastarjele pozicije. Gubitak GPS podataka sam po sebi ne zatvara postojeći alarm i ne otvara zaseban alarm. Nema filtriranja GPS odstupanja ni odgode aktivacije.

## TV prikaz i rotacija shema · 0.21.0

Za nadogradnju s 0.20.0 pokreni `git pull --ff-only origin master` i `sudo docker compose up -d --build frontend`. Promjena je samo u frontendu.

1. Otvori **SCADA → TV prikaz**. Odaberi objekte koji imaju spremljene sheme. Jedan objekt ostaje stalno prikazan.
2. Za više objekata odaberi interval od 5 sekundi do 5 minuta i klikni **Pokreni**. Preglednik pamti odabir i interval zasebno za organizaciju.
3. Koristi strelice za promjenu objekta i razmaknicu za pauzu ili nastavak. **Izlaz** zatvara prikaz. Esc može prvo izaći iz punog zaslona.
4. Traka alarma prikazuje broj aktivnih i eskaliranih alarma cijele organizacije i broj aktivnih alarma prikazanog objekta. Za potvrdu izađi iz TV prikaza i otvori **Alarmi**.

Ako preglednik ne dopusti puni zaslon, prikaz zauzima prozor. Za nadzorni ekran koristi račun s ulogom pregledavatelja. TV prikaz skriva navigaciju, ali ne zaključava korisničku sesiju i ne produljuje njezino trajanje.

## Dinamička SCADA oprema · 0.20.0

Za nadogradnju s 0.19.0 pokreni `git pull --ff-only origin master` i `sudo docker compose up -d --build`. Ažuriraj API i frontend zajedno. Nema nove migracije. Postojeće sheme zadržavaju prikaz dok ne odabereš kanal animacije.

Otvori objekt, odaberi **SCADA → Uredi shemu** i odaberi simbol opreme. U **Animacija opreme** odaberi upravljački kanal. On je neovisan o tri prikazana mjerenja i ne šalje naredbe uređaju.

| Element | Primjer postavki |
|---|---|
| Pomorsko svjetlo | Digitalni status rada ili struja svjetla iznad praga. Snop bljeska u zadanom periodu. |
| Svjetiljka | Aktivno stanje pokreće pulsiranje. |
| Baterija | Struja šanta, prag 0,05 A za mirovanje između −0,05 i +0,05 A. Uključi obrnuti predznak ako punjenje daje negativnu struju. |
| Pumpa i agregat | Vrtnja po statusu rada ili mjerenju iznad praga. |
| Solarni panel | Odaberi struju ili snagu proizvodnje za prikaz aktivnosti. |

Digitalna vrijednost iznad 0,5 uključuje animaciju. Odabrani period je vizualni prikaz, ne mjerenje karakteristike svjetla. Animacija baterije prikazuje smjer struje, ne postotak napunjenosti. Za napon i struju možeš dodati zasebne instrumente.

Ako prijam kasni, podatak nedostaje ili je stariji od tri zadana intervala, animacija staje. Bez zadanog intervala nema provjere starosti po kanalu. Tekst stanja ostaje vidljiv i uz smanjeno kretanje u postavkama sustava.

## Obavijesti i eskalacija alarma · 0.19.0

Za nadogradnju s 0.18.3 napravi sigurnosnu kopiju baze i pokreni

```bash
git pull --ff-only origin master
sudo docker compose up -d --build
```

Migracija 0024 uvodi rokove po organizaciji. U **Alarmi → Obavijesti i eskalacija** administrator zadaje minute do eskalacije za upozorenje (30), alarm (10) i kritični alarm (5). Vrijednost 0 isključuje eskalaciju tog prioriteta. Novi rokovi primjenjuju se i na postojeće događaje.

- Vrijeme se računa na poslužitelju od upisa alarma, a za stare alarme od migracije. Naknadni PULL povijesnog uzorka tako ne pokreće trenutačnu eskalaciju.
- Aktivni nepotvrđeni alarm nakon isteka roka dobiva oznaku **Eskalirano** i prikazuje se na vrhu popisa te u filtru **Eskalirani**. Izvorni prioritet ostaje isti. Potvrda prekida eskalaciju, a stanje alarma i dalje ovisi o mjerenju.
- Obavijest u aplikaciji radi i preko HTTP-a. **Sakrij** ne potvrđuje alarm. Uključen zvuk ponavlja se svakih 15 sekundi, a kod eskalacije svakih 5 sekundi. Utišavanje objekta zaustavlja zvuk i skočne obavijesti, ali rok i dalje teče.
- Obavijesti preglednika uključi zasebno za sesiju na HTTPS-u ili localhostu. Prikazuju se i već aktivni nepotvrđeni alarmi pri uključivanju. Za nove obavijesti aplikacija mora biti otvorena i spojena. Preglednik može usporiti osvježavanje u pozadini. Nema slanja e-pošte ni SMS-a.

## Usklađivanje Campbell tablice · 0.18.3

Nadogradnja s 0.18.2 ide preko `git pull --ff-only origin master` i `sudo docker compose up -d --build`. Nema nove migracije.

Prvo odaberi **Dohvati sada**. PULL prepoznaje već spremljeni zapis istog uređaja, tablice, broja i vremena te nastavlja s novim zapisima. Kod nepoznatog nižeg broja provjeri sat i brojilo dataloggera. Ako je brojilo krenulo ispočetka, u komunikacijskom profilu najprije prilagodi broj početnih zapisa tako da obuhvati prekid (najviše 1000). Nakon toga administrator može odabrati **Uskladi tablicu** uz neuspjelu ili praznu tablicu. Time se poništava samo pozicija čitanja te tablice i zakazuje dohvat najnovijih zapisa. Stariji nepreuzeti podaci izvan tog raspona neće biti dohvaćeni tim postupkom. Postojeća povijest i mapiranja ostaju sačuvani.

## Dijagnostika Campbell PULL · 0.18.2

Nadogradnja s 0.18.1 uključuje migraciju 0023. Pokreni `git pull --ff-only origin master` i `sudo docker compose up -d --build`.

U **Uređaji → Komunikacija → Campbell Scientific** odaberi **Dohvati sada**. Administrator tako zakazuje aktivne tablice s povezanim kanalima bez promjene kursora. Prikaz se osvježava svakih 15 sekundi. Za ranije pogreške razlog se vidi tek nakon novog pokušaja. Uspješan HTTP dohvat može vratiti i praznu tablicu. Vrijeme zadnjeg mjerenja provjeri na objektu.

Ako pokušaj kasni dulje od minute ili nema promjene na više objekata, provjeri zajedničke servise.

```bash
sudo docker compose ps worker campbell-discovery
sudo docker compose logs --since=15m --tail=60 worker campbell-discovery
```

Kod nebrojčane vrijednosti ostaju spremljeni izvorni zapis i valjana mjerenja, a kursor napreduje. Ako nijedan povezani podatak u retku nije valjan, događaj dobiva status failed. Neslaganje polja ili jedinice i pogreške baze zaustavljaju obradu bez pomicanja kursora. Nemoj brisati profil radi ponovnog pokušaja.

## Brisanje mjernog kanala · 0.18.1

Administrator organizacije otvara **Uređaji → odabrani uređaj → Mjerni kanali → Obriši kanal** i potvrđuje naziv kanala i uređaja. Moguće je obrisati i virtualni kanal bez povijesti. Baza štiti mjerenja, alarme, pravila, mapiranja i rasporede. API dodatno provjerava ovisne formule. Nakon brisanja provjeri elemente SCADA sheme koji su koristili taj kanal.

Za nadogradnju s 0.18.0 pokreni `git pull --ff-only origin master` i `sudo docker compose up -d --build`. Migracija 0022 dodaje pravo brisanja kanala uz postojeću izolaciju organizacija.

## Zajednički SCADA pregled · 0.18.0

Za nadogradnju s 0.17.0 napravi sigurnosnu kopiju baze i pokreni

```bash
git pull --ff-only origin master
sudo docker compose up -d --build
```

Servis migrate primjenjuje migraciju 0021_fleet.sql. Postavke su odvojene po organizaciji.

U kartici **SCADA** svaki red predstavlja jedan uređaj. Klikom na red otvaraš njegovu shemu. Povratkom u tablicu zadržavaš pretragu i filtar. Objekti s aktivnim alarmima prikazuju se prvi.

1. Administrator organizacije otvara **SCADA → Uredi stupce**. Do prvog spremanja prikazuje se do pet najčešćih ključeva kanala.
2. Dodaj do 12 stupaca, primjerice Napon baterije, Struja, Panel i Svjetlo. Zajednički kanal povezuje uređaje koji imaju isti ključ kanala.
3. Za uređaje s različitim ključevima izaberi objekt u **Iznimke za objekt** i odaberi njegov kanal za svaki stupac. Opcija **Prazno** isključuje vezu za taj objekt. Ponovi za ostale objekte pa klikni **Spremi za organizaciju**.

Mjerenja se osvježavaju svakih 15 sekundi, a komunikacija svakih 30 sekundi. Crtica označava nepovezan kanal. Oznaka **Staro mjerenje** pojavljuje se nakon tri očekivana intervala uređaja ako je interval postavljen. Digitalna vrijednost iznad 0,5 prikazuje se kao 1. Crvena jedinica označava digitalni kanal s uključenim alarmiranjem. Stupac **Alarmi** zasebno broji aktivne događaje svih kanala uređaja.

## Napredni SCADA editor · 0.17.0

Za nadogradnju s 0.16.0 napravi sigurnosnu kopiju i pokreni

```bash
git pull --ff-only origin master
sudo docker compose up -d --build
```

Migracija 0020 dodaje biblioteku predložaka organizacije. Ažuriraj i frontend i backend te osvježi preglednik s Ctrl+F5. Nema novih varijabli u `.env`.

Otvori **Objekti → objekt → SCADA → Uredi shemu**.

- Slobodno povuci element ili uključi **Poravnaj na mrežu**. Za male pomake koristi strelice tipkovnice, a za veće Shift i strelice. Preklopljene elemente možeš dohvatiti preko **Odaberi element**.
- U **Položaj i dimenzije** postavi širinu, visinu i rotaciju. Za zajedničko pomicanje upiši isti naziv grupe na više elemenata. Obriši naziv za izdvajanje. Dimenzije i rotacija uređuju se pojedinačno.
- **+ Simbol** i **+ Pozadina** prihvaćaju PNG, SVG, WebP i JPEG do 6 MB po datoteci. Preglednik rasterizira sliku prije spremanja. Simbol može prikazati očitanje kanala. Slike su dio sheme, a cijela shema smije imati do 2 MB i 40 elemenata uključujući pozadinu.
- Za instrument, temperaturu i razinu koristi **+ Prag boje**. Unesi do šest rastućih vrijednosti. Vrijedi boja najvećeg dosegnutog praga. Ispod prvog praga vrijedi osnovna boja. Ovo ne mijenja pravila alarma.
- Na odredišnom elementu s ulaznim vodom odaberi **Smjer toka prema kanalu**. Pozitivna vrijednost animira vod od izvora prema odredištu, negativna obrnuto. Nula, nedostupna vrijednost ili kašnjenje prijama uređaja zaustavljaju tok. Koristi kanal s odgovarajućim predznakom. Prikaz je ilustrativan.
- Spremi shemu, ponovno otvori editor i klikni **Spremi kao predložak**. Na drugom uređaju izaberi predložak iz biblioteke, klikni **Učitaj kopiju**, provjeri mjerne kanale i spremi. Brisanje predloška ne briše sheme uređaja.

## Napredni alarmi · 0.16.0

Za nadogradnju s 0.15.4 napravi sigurnosnu kopiju i u direktoriju projekta pokreni

```bash
git pull --ff-only origin master
sudo docker compose up -d --build
sudo docker compose ps -a
```

Compose primjenjuje migraciju 0019. Provjeri da je migrate završio s kodom 0 i da je worker pokrenut. Nema novih varijabli u .env. Osvježi preglednik s Ctrl+F5.

### Pragovi i komunikacija

Administrator otvara **Uređaji → Detalji → Alarmi**. Novi pragovi i praćenje prekida komunikacije početno su isključeni.

1. Odaberi analogni ili virtualni analogni kanal. Postavi samo potrebne granice. LO-LO i HI-HI otvaraju kritičan alarm, LO i HI običan alarm. Donja granica uključuje vrijednosti manje ili jednake pragu, a gornja veće ili jednake pragu. Za jedan kanal aktivna je samo jedna razina.
2. Histereza se izražava u jedinici kanala. Za LO 12 V i histerezu 0,2 V povratak je na 12,2 V. Razmak između postavljenih pragova mora biti veći od histereze.
3. Odgoda od 0 s aktivira alarm na prvom uzorku. Pozitivna odgoda traži još jedan uzorak u istom području nakon isteka zadanog vremena prema satovima mjerenja. Prelazak na višu razinu također može imati odgodu. Povratak u normalu ili spuštanje razine bilježi se na prvom odgovarajućem uzorku. Promjena razine zatvara prethodni događaj i otvara novi.
4. Spremanje ili isključivanje pravila zatvara eventualni aktivni alarm kanala. Pravilo se primjenjuje od sljedećeg novijeg mjerenja. Pretvaranje kanala u digitalni uklanja njegovo analogno pravilo.
5. U **Prekid komunikacije** postavi vrijeme od 10 do 604800 sekundi ili 0 za isključivanje. Worker provjerava prijam približno svakih 10 sekundi. Računa se zadnji uspješno obrađen zapis bilo koje tablice uređaja. Ako još nema zapisa, računa se vrijeme uključivanja. Sljedeći primljeni zapis zatvara alarm. Ovo pravilo ne nadzire pojedinačne tablice.

### Zvuk i potvrde

U glavnom izborniku **Alarmi → Uključi zvuk** pokreće kratki probni ton. Dok je aplikacija otvorena, zvuk se ponavlja svakih 15 sekundi za aktivne nepotvrđene alarme. Preglednik može ograničiti zvuk i osvježavanje u pozadini. Nakon ponovnog učitavanja stranice ili promjene organizacije zvuk treba ponovno uključiti.

U **Uređaji → Detalji → Alarmi → Održavanje** administrator može utišati zvuk uređaja za cijelu organizaciju na 30, 60 ili 240 minuta. Utišavanje ne potvrđuje i ne skriva događaje. Operater ili administrator može dodati komentar do 500 znakova pri potvrdi. Potvrda ne mijenja stanje alarma.

## SCADA shema · 0.15.4

Otvaranje objekta odmah prikazuje **SCADA** shemu. Slijede **Pregled**, **Grafovi** (ako postoje analogni kanali) i **Tablica**. Ako shema još nije izrađena, administrator može odabrati **Uredi shemu**.

### Oprema, prikazi i crtanje

- **Oprema** uključuje i regulator punjenja, inverter, agregat, antenu, datalogger, pumpu i osigurač. Svaki simbol može imati do tri kanala.
- **Prikazi** uključuju temperaturu, razinu i instrument s podesivim granicama skale. Za bateriju odaberi napon i struju pa za svaki klikni **+ Instrument**. Novi instrument automatski dobiva kanal i vod do baterije. Početne skale za V i A su 0 do 16 i −10 do 10. Prilagodi ih uređaju. Za prikaz samo simbola i instrumenata naknadno ukloni mjerenja sa simbola. Veze instrumenata ostaju zasebne.
- U svojstvima **Indikatora** postavi boje za **Stanje 0** i **Stanje 1**. Zadano je 0 zeleno, 1 crveno. Vrijednost iznad 0,5 znači 1. Kad nema očitanja, indikator prikazuje upitnik. Boje se spremaju po elementu i ne mijenjaju alarme. Na simbolima opreme s digitalnim kanalima isti par boja vrijedi za sve njihove digitalne točke.
- **Crtanje** sadrži tekst, spoj te vodoravni i okomiti vod. To su grafički elementi bez mjernih kanala.

### Brže uređivanje sheme

- Odaberi element pa **Dupliciraj**. Kopija zadržava kanale, natpis, širinu i raspon. Postavlja se na prvo slobodno mjesto bez ulaznog voda.
- Za povezivanje odaberi odredišni element, klikni **Spoji vod** pa odaberi izvor na shemi. Time se zamjenjuje postojeći ulazni vod. Tipka Esc prekida povezivanje.
- U svojstvima elementa filtriraj kanale po nazivu, jedinici ili ključu pa odaberi mjerenje. Strelicama precizno pomiči element.
- **Poništi** i **Ponovi** čuvaju do 50 poteza tijekom uređivanja. Prečaci Ctrl+Z i Ctrl+Y rade kad je fokus u editoru izvan polja za unos. Jedno povlačenje računa se kao jedan potez.
- Odaberi **Spremi shemu** prije promjene objekta ili kartice. Povijest poteza završava spremanjem ili odbacivanjem nacrta.

Za prijelaz na 0.15.4 ažuriraj API i frontend. U direktoriju projekta pokreni

```bash
git pull --ff-only origin master
sudo docker compose up -d --build
```

Compose primjenjuje migracije 0017 i 0018 koje još nisu izvršene. Nema novih varijabli u `.env`. Nakon nadogradnje osvježi preglednik s Ctrl+F5.

1. Prijavi se kao administrator organizacije i otvori **Objekti → odaberi objekt → SCADA → Uredi shemu**. Shemu možeš spremiti i prije dodavanja mjernih kanala.
2. Dodaj solarni panel, bateriju, svjetiljku, prekidač, instrument, indikator ili brojčano mjerenje. Ostavi **Bez kanala** za statični simbol ili odaberi fizički ili virtualni kanal.
   - **Baterija, solarni panel, svjetiljka i prekidač** predstavljaju opremu. Na jedan simbol možeš vezati do tri različita kanala. Za bateriju u polju **Mjerenje 1** odaberi napon, zatim u **Mjerenje 2** struju, a po želji u **Mjerenje 3** temperaturu. Ako se vremena razlikuju, prikazano je najstarije očitanje. Crtica označava nedostupnu vrijednost. Alarm je označen tekstom i bojom.
   - **Instrument** prikazuje jednu vrijednost na skali s podesivim minimumom i maksimumom. Za broj bez skale odaberi **Mjerenje**. Napon baterije ne preračunava se u postotak napunjenosti.
   - Postojeće sheme zadržavaju prvi kanal. Za uklanjanje pojedinačnog kanala odaberi **Ukloni mjerenje**. Kad ostane jedan, odaberi **Bez kanala**.
3. Povuci element na željeno mjesto ili ga pomakni strelicama tipkovnice. Na uskom ekranu pomiči shemu unutar okvira.
4. Odaberi **Vod od elementa** za crtanje veze. Veze su grafičke. Prekidači prikazuju očitanje i ne šalju naredbe uređaju.
5. Klikni **Spremi shemu** prije odlaska s kartice. Promjene vidi cijela organizacija. Operater i korisnik s pravom pregleda mogu otvoriti i proširiti prikaz. Vrijednosti se osvježavaju svakih 15 sekundi. Provjeri vrijeme očitanja, posebno kod prekida komunikacije.
6. Za kopiranje na drugi uređaj otvori njegov editor i odaberi spremljenu shemu iz iste organizacije. **Učitaj kopiju** zamjenjuje nespremljeni nacrt. Kanali se pridružuju po ključu. Provjeri jedinice, raspone i poveži ili ukloni sve nedostajuće kanale prije spremanja. Naknadne promjene izvornika ne utječu na kopiju.

## Virtualni kanali · 0.14.0

Administrator otvara **Uređaji → Detalji → Mjerni kanali → + Virtualni kanal**. Odaberi kanal, operaciju i drugi kanal ili konstantu. Unesi jedinstveni ključ, naziv te jedinicu ili prioritet alarma. Primjeri su napon × struja u W, napon panela < 2 za noć i noć I nizak napon za kombinirani alarm. Za složene uvjete najprije spremi pojedinačne usporedbe. Logička istina je vrijednost veća od 0,5.

Ulazi moraju dolaziti u istom PUSH ili Campbell PULL zapisu. Na početku se provjerava posljednji zapis prvog ulaza. Nema retroaktivnog preračunavanja cijele povijesti. Nedostajući ulaz, dijeljenje nulom i prekoračenje raspona preskaču rezultat. Tada ostaje prethodna vrijednost sa svojim vremenom i aktivan alarm se ne poništava. Rezultati se spremaju u povijest. Formula i tip su fiksni, naziv i prioritet mogu se promijeniti. Limit od 128 kanala po uređaju uključuje i virtualne kanale.

Za nadogradnju pokreni `git pull --ff-only origin master` i `sudo docker compose up -d --build`. Migracija 0017 pokreće se automatski.

## Sučelje 0.12.4

Navigacija, mobilni izbornik i pregled boje koriste odabranu boju bez zatamnjenja. Tekst i ikone automatski se prilagođavaju svjetlini pozadine. Kad mijenjaš samo boju, API sprema samo tu vrijednost bez ponovne provjere ostalih postavki. Za prijelaz na 0.12.4 ažuriraj i API i frontend. Pokreni `git pull --ff-only origin master` i `sudo docker compose up -d --build` pa osvježi preglednik s Ctrl+F5.

U **Prilagodba prikaza → Mjerni kanali i tablica** odaberi karticu uređaja prema nazivu, lokaciji i broju kanala. Prikazuju se samo kanali odabranog uređaja. Možeš prebacivati uređaje i na kraju kliknuti **Spremi prikaz**. Popis kanala prikazuje naziv, izvornu Campbell tablicu i polje te jedinicu ili digitalni tip. Za vlastiti naziv otvori **Uređaji → Detalji → Mjerni kanali → Uredi kanal**. Interni ključ ostaje isti, pa nije potrebno ponovno otkrivanje tablica. Za nadogradnju s 0.12.1 pokreni `git pull --ff-only origin master` i `sudo docker compose up -d --build`.
Navigacija je na vrhu. Na širinama do 1200 px otvori je gumbom ☰ desno. Klikom na ikonu korisnika pristupaš odabiru organizacije i odjavi.

Traka ispod navigacije otvara alarme. Operativni pregled prikazuje prioritetne alarme i probleme s prijamom jedan uz drugi na širokom zaslonu. Na mobitelu se alarmi prikazuju kao kartice s gumbom za potvrdu. Široke tablice pomiči vodoravno unutar tablice.

### Prilagodba prikaza po organizaciji

Prijavi se kao administrator organizacije. Provjeri aktivnu organizaciju i odaberi **Pregled → Uredi prikaz** ili **Račun → Prilagodba prikaza**.

Za nadogradnju s 0.11.0 pokreni `git pull --ff-only origin master` i `sudo docker compose up -d --build`. Postojeći odabir vidljivosti ostaje sačuvan. Nema nove migracije ni izmjena u `.env`.

1. Unesi naziv za navigaciju, odaberi boju i po želji učitaj logotip (PNG, JPEG ili WebP do 3 MB). Preglednik smanjuje sliku na najviše 64 × 64 px. Službeni naziv organizacije ostaje isti.
2. Uključi barem jedan dio operativnog pregleda. Možeš birati sažetak objekata, prioritetne alarme, probleme s prijamom, lokacije i kartu objekata. Traka alarma ostaje dostupna.
   - Povuci redak na željeno mjesto ili upotrijebi strelice. Pregled rasporeda odmah pokazuje rezultat.
   - Na širokom zaslonu odaberi trećinu, dvije trećine ili cijeli red. Alarmima i sažetku trebaju najmanje dvije trećine. Blokovi koji stanu u isti red dijele prostor u odabranom omjeru. Samostalni blok zauzima cijeli red.
   - Do 1200 px blokovi se slažu jedan ispod drugog. **Vrati zadani raspored** vraća samo raspored i vidljivost blokova. Karta je početno isključena.
3. Za svaki ključ kanala odaberi prikaz kartice i stupca u tablici uređaja. Strelicama mijenjaš redoslijed stupaca i kartica unutar grupe. Analogni kanali podržavaju automatski prikaz ili 0–6 decimala. Digitalni zadržavaju 0/1.
4. Odaberi **Spremi prikaz**. Za poništavanje prilagodbi odaberi **Vrati zadano**, a zatim spremi.

Uređaji nasljeđuju stare zajedničke postavke dok ih pojedinačno ne prilagodiš. Vidljivost, redoslijed i decimale spremaju se zasebno po uređaju, čak i za kanale istog ključa. Gumb **Vrati naslijeđene postavke uređaja** uklanja samo prilagodbe odabranog uređaja. Novi ključevi vidljivi su prema zadanim postavkama. Skrivanje je vizualno i ne ograničava pristup podacima. Prikupljanje, alarmi i izvorna preciznost ostaju nepromijenjeni. CSV iz tablice prati odabrane stupce i zadržava izvornu preciznost.

Postavke se spremaju u PostgreSQL (migracija 0015). Drugi korisnici preuzimaju promjene pri osvježavanju stranice ili tijekom sljedeće minute u aktivnom prozoru. Svijetla i tamna tema ostaju izbor na pojedinom pregledniku.

### Prvi superadmin bez postojećeg administratorskog računa

Ako superadmin još nije postavljen, možeš otvoriti zaseban račun i u bazi koja već sadrži korisnike. U direktoriju projekta pokreni `git pull --ff-only origin master`. U `.env` upiši slobodnu adresu u `SUPERADMIN_EMAIL` i novu jedinstvenu lozinku od najmanje 12 znakova u `SUPERADMIN_PASSWORD`. Pokreni `sudo docker compose up -d --build` i prijavi se tim podacima. Postojeći računi se ne mijenjaju. Zauzeta adresa prekida inicijalizaciju.

Na ekranu **Organizacije** odaberi **Nova organizacija** ili **+ Administrator** uz postojeću organizaciju. Za pristup uređajima vlastitim računom odaberi **Postojeći administrator ili superadmin** i upiši svoj e-mail. Nakon prijave ukloni početnu lozinku iz konfiguracije prema koraku 5.

### Dodjela ovlasti postojećem administratoru

Nakon `git pull --ff-only origin master` u postojećem `.env` postavi `SUPERADMIN_EMAIL` na e-mail **aktivnog administratora organizacije** kojem želiš dati globalne ovlasti. Primjer zamijeni stvarnim e-mailom.

```dotenv
SUPERADMIN_EMAIL=admin@example.com
```

Ostavi `SUPERADMIN_PASSWORD` prazno ili ga izostavi. Pokreni `sudo docker compose up -d --build`. Migracija 0016 dodaje administraciju. Odabrani račun se odjavljuje i prijavljuje postojećom lozinkom. Ako e-mail nije pronađen među administratorima, ispravi ga i ponovno pokreni Compose. Bez postavljenog e-maila postojeći računi nastavljaju raditi bez globalnih ovlasti.

Nakon prve dodjele ovlasti ostaju vezane za ID računa. Naknadna izmjena ili uklanjanje varijabli ne mijenja superadmina ni lozinku.

## Instalacija i ažuriranje

**Prva instalacija na novom računalu** — slijedi korake 1–7 redom. Primjer koristi Ubuntu Server 24.04 LTS, Bash i pristup s drugog računala u lokalnoj mreži. Instalacija kreira praznu bazu bez demo uređaja i korisnika.

**Postojeća instalacija** — za ažuriranje prijeđi na [Nadogradnju](#nadogradnja). Ako seliš postojeće podatke na drugi server, sačuvaj bazu i izvorni `.env`. Nova instalacija sama ne prenosi podatke.

## 1. Pripremi Ubuntu

Potreban je korisnik sa sudo ovlastima, pristup repozitoriju i internet za preuzimanje paketa, Docker slika i ovisnosti. Rust, Node.js, Nginx i PostgreSQL pokreću se kroz Docker. Za instalaciju i rad nisu potrebne Python skripte.

Na čistom sustavu instaliraj pakete iz Ubuntu repozitorija.

```bash
sudo apt update
sudo apt install -y git curl openssl ca-certificates docker.io docker-compose-v2
sudo systemctl enable --now docker
sudo docker version
sudo docker compose version
```

Ako Docker s Compose v2 već radi, preskoči instalaciju paketa za Docker. Sve naredbe u nastavku koriste `sudo docker compose`.

Provjeri IP adresu servera i je li port 8097 slobodan.

```bash
ip -br -4 addr
sudo ss -ltn 'sport = :8097'
```

Odaberi adresu mrežnog sučelja preko kojeg pristupaš serveru, primjerice `192.168.50.19`. Ako je port zauzet, u koraku 3 odaberi drugi, npr. 8098.

## 2. Preuzmi projekt

```bash
mkdir -p ~/development
cd ~/development
git clone --branch master https://github.com/aperisic85/marivect.git
cd marivect
ls compose.yaml
```

Za privatni repozitorij koristi GitHub račun s pristupom i token za HTTPS ili kloniraj preko već postavljenog SSH ključa. Sve daljnje naredbe izvršavaj iz direktorija `~/development/marivect`.

## 3. Kreiraj .env

Prije kopiranja naredbi zamijeni adresu u `HOST` stvarnim IP-om ili DNS nazivom servera. Unesi samo naziv ili IP. Za preglednik na samom serveru možeš koristiti `localhost`.

```bash
HOST=192.168.50.19
PORT=8097

(
  set -eu
  umask 077
  if [ -e .env ]; then
    echo 'Datoteka .env već postoji. Ostaje nepromijenjena.'
    exit 1
  fi
  read -r -p 'E-mail superadmina: ' ADMIN_EMAIL
  DB_SECRET=$(openssl rand -hex 32)
  APP_SECRET=$(openssl rand -hex 32)
  KEY=$(openssl rand -hex 32)
  set -C
  printf '%s\n' \
    "SUPERADMIN_EMAIL=$ADMIN_EMAIL" \
    "SUPERADMIN_PASSWORD=$(openssl rand -hex 18)" \
    "POSTGRES_PASSWORD=$DB_SECRET" \
    "APP_DB_PASSWORD=$APP_SECRET" \
    "MARIVECT_KEY=$KEY" \
    "HTTP_PORT=$PORT" \
    "APP_ORIGIN=http://$HOST:$PORT" > .env
)
grep -E '^(HTTP_PORT|APP_ORIGIN)=' .env
sudo docker compose config --quiet
```

Ako provjera prijavi grešku, ispravi je prije pokretanja. Za ručnu izmjenu koristi `nano .env`.

| Varijabla | Svrha |
| --- | --- |
| `POSTGRES_PASSWORD` | Lozinka korisnika baze koji izvršava migracije |
| `APP_DB_PASSWORD` | Lozinka kojom se API i worker spajaju na PostgreSQL |
| `MARIVECT_KEY` | Ključ za šifriranje Campbell vjerodajnica, 64 heksadecimalna znaka |
| `SUPERADMIN_EMAIL` | E-mail prvog superadmina |
| `SUPERADMIN_PASSWORD` | Za novi račun najmanje 12 znakova. Ostavi prazno za dodjelu ovlasti postojećem administratoru |
| `HTTP_PORT` | Port web sučelja na serveru |
| `APP_ORIGIN` | Točna adresa iz preglednika, s protokolom i portom, bez završne kose crte i putanje |

**Sačuvaj .env u sigurnosnoj kopiji.** Ne šalji ga u Git. Nakon inicijalizacije baze nemoj ponovno generirati lozinke. Promjena datoteke sama ne mijenja lozinke u PostgreSQL-u. Bez izvornog ključa spremljene Campbell vjerodajnice neće se moći dešifrirati.

Adresa dataloggera, primjerice `sample.ddns.net:8010`, unosi se kasnije kroz web sučelje. U `APP_ORIGIN` ide adresa Marivecta.

## 4. Izgradi i pokreni aplikaciju

```bash
sudo docker compose up -d --build
sudo docker compose ps -a
```

Prva izgradnja može potrajati zbog preuzimanja ovisnosti i kompilacije Rusta. Migracije se izvršavaju automatski.

| Servis | Očekivano stanje |
| --- | --- |
| db | Running, healthy |
| migrate | Exited (0) nakon uspješne migracije |
| api | Running, healthy |
| worker | Running |
| campbell-discovery | Running |
| frontend | Running |

Provjeri dostupnost API-ja kroz frontend. Ako koristiš drugi port, naredba ga čita iz datoteke.

```bash
PORT=$(sed -n 's/^HTTP_PORT=//p' .env)
curl -fsS "http://127.0.0.1:$PORT/health/ready" && echo
```

Ako provjera ne prođe, pogledaj [Rješavanje problema](#rješavanje-problema). Nastavi kad su baza i API spremni.

## 5. Kreiraj organizaciju i prvog administratora u pregledniku

Na novoj instalaciji u privatnom terminalu pročitaj početne podatke, spremi ih u upravitelj lozinki i otvori adresu iz `APP_ORIGIN`.

```bash
grep -E '^(APP_ORIGIN|SUPERADMIN_EMAIL|SUPERADMIN_PASSWORD)=' .env
```

1. Prijavi se kao superadmin. Ako još nemaš članstva, otvara se popis organizacija.
2. Klikni **Nova organizacija** i unesi naziv.
3. Odaberi **Novi račun** za zasebnog administratora. Ako želiš sam upravljati i uređajima, odaberi **Postojeći administrator ili superadmin** i upiši svoj e-mail.
4. Klikni **Kreiraj organizaciju**. Za dodatne administratore odaberi **+ Administrator** uz organizaciju.
5. Nakon uspješne prijave ukloni `SUPERADMIN_PASSWORD` iz `.env` i izvrši `sudo docker compose rm -f migrate` kako bi uklonio zaustavljeni kontejner s početnom lozinkom. Pri sljedećem pokretanju Compose će ga ponovno kreirati.

Superadmin bez članstva vidi organizacije i njihove administratore. Za pregled podataka uređaja mora imati članstvo u odgovarajućoj organizaciji.

## 6. Prijavi se i dodaj prvi uređaj

Otvori adresu koju ispisuje sljedeća naredba.

```bash
sed -n 's/^APP_ORIGIN=//p' .env
```

Za primjer iz koraka 3 otvori `http://192.168.50.19:8097`. Prijavi se kao administrator organizacije iz koraka 5 ili klikni **Natrag** ako si dodao svoj račun. Prazan popis uređaja nakon prve prijave je očekivan.

1. U **Lokacije** dodaj lokaciju, primjerice Split.
2. U **Uređaji → Dodaj uređaj** upiši naziv, primjerice Bova 01. Za Campbell PULL možeš ostaviti popis senzora prazan.
3. Spremi uređaj. Ako koristiš PUSH, odmah sačuvaj prikazani servisni token. Za PULL ga možeš zatvoriti.
4. Otvori **Uređaji → Detalji → Podaci uređaja**, dodijeli lokaciju, upiši proizvođača i model te spremi.

## 7. Poveži Campbell CR300 ili CR310

U detaljima uređaja otvori **Komunikacija → Postavi vezu**. Za već spremljeni profil odaberi **Uredi profil**.

| Polje | Primjer ili uputa |
| --- | --- |
| IP / DNS naziv i port | `sample.ddns.net:8010`, bez http:// i putanje |
| HTTP autentikacija | Uključi samo ako je uređaj zahtijeva |
| Korisničko ime | `anonymous` ako je tako postavljeno na uređaju |
| Lozinka | Može ostati prazna ako to dopušta uređaj |
| UTC pomak | 0 za UTC, 60 za UTC+1, 120 za UTC+2 |
| Timeout | 30 s, dopušteno 1–30 s |

Pomak se primjenjuje na zapise bez oznake vremenske zone. Nema automatskog prebacivanja ljetnog i zimskog vremena.

1. Klikni **Testiraj vezu**, zatim **Otkrij tablice**.
2. Označi željene tablice. Za tablicu s desetominutnim zapisima postavi interval 600 s. Početni broj zapisa određuje koliko će posljednjih redaka prvi dohvat zatražiti.
3. Označi **Uključi tablicu u PULL** i klikni **Učitaj parametre**. Profil možeš spremiti zajedno s kanalima.
4. Uz svako polje odaberi postojeći kanal iste jedinice, **+ Novi kanal** ili **Preskoči**. Ako postoji jedan slobodan kanal istog naziva ili ključa i jedinice, aplikacija ga predlaže. **Dodaj sve brojčane kao nove** popunjava preostala neodabrana brojčana polja prema zadnjem uzorku. Ako nema uzorka, ručno provjeri tip. Naziv novog kanala možeš promijeniti prije spremanja.
5. Uključi **Automatski PULL**. Ako ćeš koristiti isti tip uređaja više puta, upiši naziv predloška, npr. CR310 Bova. Klikni **Spremi profil**. Kanal se može povezati samo s jednim Campbell poljem na uređaju. Pri konfliktu se poništava cijelo spremanje.
6. U odjeljku **Komunikacija** zasebno postavi očekivani interval prijama. On određuje status uređaja na pregledu. Interval tablice određuje raspored dohvata.
7. Provjeri stanje tablice i zadnji uspješan dohvat. Zatim otvori **Objekti**, odaberi uređaj i klikni mjerni kanal za graf ili tablicu.

Worker dohvaća samo odabrane tablice s povezanim kanalima. Prvi dohvat koristi `most-recent`, a sljedeći `since-record`. Potrebno je polje `no` s brojem zapisa. Promjena jedinice ili nenumerička vrijednost prekida spremanje paketa. Reset brojača dataloggera ne detektira se automatski. Uklanjanje tablice briše mapiranja i poziciju dohvata, a postojeća mjerenja ostaju.

**Mrežna ograničenja** — web test i automatski PULL dopuštaju samo javne IPv4 adrese ili DNS nazive koji na njih upućuju. Za adresu unutar LAN-a dostupna je lokalna dijagnostika iz naredbenog retka. Ona ne sprema mjerenja i ne omogućuje automatski PULL za privatnu adresu.

```bash
sudo docker compose --profile tools run --rm campbell-probe 192.168.10.20:80 --browse
sudo docker compose --profile tools run --rm campbell-probe 192.168.10.20:80 Measurements_10min
```

Zamijeni adresu i naziv tablice stvarnim vrijednostima. Opcionalne varijable `CAMPBELL_USERNAME` i `CAMPBELL_PASSWORD` u .env koristi samo CLI dijagnostika.

Web profil sprema korisničko ime i lozinku šifrirano u PostgreSQL-u pomoću AES-256-GCM. Promjena odredišta zahtijeva ponovni unos. Isključivanje autentikacije i spremanje briše podatke. HTTP Basic ne šifrira promet do uređaja. Koristi pouzdanu mrežu ili zaštićeni tunel i račun s pravima samo za čitanje.

## Predlošci za više Campbell uređaja

1. Na već konfiguriranom uređaju otvori **Komunikacija → Uredi profil**, upiši naziv u **Spremi i kao predložak organizacije** i spremi profil. Isti naziv uz potvrdu zamjenjuje predložak. Prethodno podešeni uređaji ostaju nepromijenjeni.
2. Dodaj sljedeći uređaj. U **Komunikacija → Postavi vezu** upiši njegovu adresu i vjerodajnice, odaberi predložak i klikni **Primijeni predložak**.
3. Pregledaj tablice i kanale. Ponovnim učitavanjem parametara možeš provjeriti polja na konkretnom uređaju. Uključi automatski PULL i spremi profil.

Predlošci su dostupni administratorima iste organizacije. Prenose timeout, UTC pomak, tablice, intervale, početni broj zapisa, odabir tablica i povezana polja s ključevima, nazivima i jedinicama kanala. Kanal istog ključa i jedinice ponovno se koristi, a nedostajući se kreira pri spremanju. Predložak ne prenosi IP, korisničke podatke, lokaciju, povijest, poziciju dohvata ni očekivani interval prijama. Na postojećem uređaju zadržavaju se dodatne tablice i veze koje predložak ne mijenja.

## Dodavanje korisnika

- **Superadmin** otvara **Račun → Organizacije** za kreiranje organizacija i njihovih administratora. Novi administrator i organizacija spremaju se zajedno. Postojećem administratoru druge organizacije može se dodati članstvo bez promjene lozinke.
- **Administrator organizacije** provjerava odabranu organizaciju u izborniku računa i otvara **Korisnici → Novi korisnik**. Unosi slobodnu e-mail adresu, lozinku od najmanje 12 znakova i odabire **Pregled** ili **Operater**.
- **Operater** može potvrđivati alarme. **Pregled** omogućuje čitanje podataka. Nijedna od tih uloga ne može dodavati korisnike.

Račun je aktivan odmah. Aplikacija ne šalje e-mail. Lozinku predaj sigurnim putem. Za pristup iz mreže koristi HTTPS, osobito pri unosu lozinki.

## Operativni nadzor i alarmi

Verzija 0.8.0 dodaje migraciju 0014 i zaseban pregled **Alarmi**. Prije nadogradnje napravi sigurnosnu kopiju. Nema novih postavki u .env.

**Važno za postojeće instalacije** — digitalni kanali prema zadanim postavkama imaju prioritet Alarm. Migracija otvara događaj za svaki takav kanal čija je zadnja vrijednost veća od 0,5. Početno vrijeme tih događaja odgovara zadnjem dostupnom mjerenju. Starija povijest alarma ne rekonstruira se.

1. U **Uređaji → Detalji → Mjerni kanali → Uredi kanal** odaberi Digitalni i postavi prikaz. Za signale poput uključenog napajanja odaberi **Samo stanje**. Ostali prioriteti su **Upozorenje**, **Alarm** i **Kritično**. Isto je dostupno pri dodavanju kanala i Campbell uvozu. Novi predlošci pamte prioritet.
2. Traka na vrhu prikazuje broj aktivnih, kritičnih i nepotvrđenih alarma odabrane organizacije. Provjera se ponavlja svakih 10 sekundi dok je aplikacija u prvom planu. To je provjera baze. Stvarno kašnjenje ovisi i o učestalosti mjerenja i dohvata s uređaja.
3. **Alarmi → Za praćenje** obuhvaća sve aktivne događaje te završene koji čekaju potvrdu. Pretraži naziv uređaja, kanal, lokaciju ili operatera i filtriraj po prioritetu. Klikom na uređaj otvori njegova mjerenja.
4. Administrator i operater mogu potvrditi događaj. Bilježe se račun i vrijeme potvrde. Korisnik viewer ima samo pregled. Potvrda ne mijenja vrijednost na uređaju.
5. Na digitalnom kanalu signal veći od 0,5 otvara događaj. Ponovljena aktivna mjerenja ne stvaraju duplikate. Prvi noviji uzorak do uključivo 0,5 zatvara ga. Prekid komunikacije ne poništava alarm. Kod postavljenog intervala kanal se označava kao zastario nakon tri intervala bez prijama. Isključenje alarma u postavkama bilježi se odvojeno od normalizacije.
6. Povijest prikazuje sve završene nepotvrđene događaje i posljednjih 200 završenih potvrđenih. Baza zadržava starije događaje. Događaji prate promjene posljednje vrijednosti za PUSH i PULL. Naknadno pristigli stariji zapisi ne mijenjaju trenutačno stanje.

Nadzor je namijenjen pregledavanju i potvrđivanju događaja. U ovoj verziji nema upravljanja opremom ni vanjskih obavijesti.

## Analogni i digitalni kanali

Verzija 0.7.1 dodaje automatsku migraciju 0013. Postojeći kanali ostaju analogni dok im administrator ne promijeni vrstu u **Uređaji → Detalji → Mjerni kanali → Uredi kanal**. Nema izmjena u .env.

- Kod ručnog dodavanja odaberi vrstu kanala. Za brzi unos pri registraciji uređaja koristi npr. `napon,V` i `alarm,digital`, svaki u posebnom retku.
- Kod Campbell uvoza klikni **Učitaj parametre** i odaberi **Digitalni (0/1)** za alarmna polja. Provjeri ciljni kanal i spremi profil. Vrsta se prenosi novim predlošcima. Za ažuriranje starog predloška spremi ga ponovno pod istim nazivom.
- Analogni kanali zadržavaju vrijednost i pripadajuću jedinicu. Digitalni prikazuju 1 za vrijednost strogo veću od 0,5 i 0 za vrijednost manju ili jednaku 0,5. Nedostajući podatak ostaje prazan. Vrsta se ne određuje automatski prema rasponu 0–1.
- Digitalna stanja prikazuju se bez jedinice, grafova i usporedbi. U zbirnoj tablici i CSV-u digitalni kanal ima vrijednost 1 ako je barem jedan uzorak u intervalu bio aktivan. Analogni kanali koriste prosjek. Baza zadržava izvorna mjerenja pa promjena vrste utječe i na prikaz povijesti. Za PUSH zadrži izvornu jedinicu protokola, odnosno prazan niz za novi digitalni kanal bez jedinice.

## Pregled mjerenja

Od verzije 0.7.0 sučelje za prikaz mjerenja prati raspored aplikacije datalog-all. Podaci se dohvaćaju iz odabrane organizacije. Za prelazak s 0.6.1 pokreni nadogradnju oba dijela aplikacije prema uputama ispod. Nema novih migracija ni promjena u .env.

- **Pregled** prikazuje prijam, objekte koji zahtijevaju pažnju i kartice lokacija. Klik na broj ili lokaciju otvara filtrirani popis.
- **Objekti** nudi popis ili kartice, pretraživanje i filtre. Otvori objekt za zadnja mjerenja. Klik na karticu kanala vodi na graf. **Uređaji** i dalje služe za administraciju.
- **Grafovi** omogućuju odabir više kanala. Kanali iste jedinice dijele graf. Donjim klizačem suzi prikaz. Statistika i CSV obuhvaćaju dohvaćeno razdoblje, ne samo uvećani dio.
- **Tablica** prikazuje sve kanale po vremenu mjerenja, najnovije prvo. Crtica označava da kanal u tom trenutku nema zapis. CSV sadrži do 5.000 zadnjih vremenskih redaka po uređaju, vrijeme u UTC-u, separator točku sa zarezom i decimalni zarez.
- **Usporedi** prikazuje dva do četiri objekta. Za svaki odaberi usporediv kanal iste jedinice. Provjeri fizičku veličinu i naziv kanala.
- **Karta** koristi koordinate lokacija. Klikni oznaku pa naziv uređaja. Podloga se dohvaća s OpenStreetMapa pa preglednik treba pristup internetu. Vanjski servis pri otvaranju karte prima zahtjeve za pločice prikazanog područja.

Zadnje vrijednosti osvježavaju se svakih 15 s, statusi i pomična povijest svakih 30 s. Razdoblja su 6 h, 24 h, 7 ili 30 dana i ručni odabir do 31 dan. Zadano se prikazuju izvorne vrijednosti. Prosjeci od 10 minuta, jednog sata i 24 sata računaju se iz dostupnih zapisa unutar odabranog raspona u UTC intervalima. To nisu zasebne Campbell tablice. Graf i tablica prikazuju lokalno vrijeme preglednika. Graf spaja dostupne točke, a prazna mjesta provjeri u tablici.

Status koristi vrijeme prijama na serveru. Nakon jednog očekivanog intervala prikazuje se kašnjenje, a nakon tri zastoj. Uređaji bez zapisa i uređaji kojima nije zadan interval imaju zasebne oznake.

## Sigurnosna kopija

Prije nadogradnje spremi kopiju baze i .env izvan direktorija projekta. Sljedeći blok zapisuje obje datoteke u novi direktorij u korisničkoj mapi.

```bash
(
  set -eu
  umask 077
  DEST="$HOME/marivect-backups/$(date +%Y%m%d-%H%M%S)"
  mkdir -p "$DEST"
  cp .env "$DEST/.env"
  sudo docker compose exec -T db pg_dump -U marivect_migrator -d marivect -Fc > "$DEST/marivect.dump"
  sudo docker compose exec -T db pg_restore --list < "$DEST/marivect.dump" > /dev/null
  echo "Kopija spremljena u $DEST"
)
```

Prenesi kopiju na zaštićeno mjesto izvan servera. Popis sadržaja arhive provjerava čitljivost zaglavlja. Potpunu obnovu provjeri na odvojenoj testnoj bazi.

## Nadogradnja

```bash
cd ~/development/marivect
git pull --ff-only origin master
```

Samo za instalacije prije 0.5.5 kojima nedostaje `MARIVECT_KEY` dodaj ključ jednom. Ako ključ već postoji, zadrži ga.

```bash
grep -q '^MARIVECT_KEY=' .env || printf '\nMARIVECT_KEY=%s\n' "$(openssl rand -hex 32)" >> .env
chmod 600 .env
sudo docker compose config --quiet
sudo docker compose up -d --build
sudo docker compose ps -a
```

Verzija 0.6.1 automatski primjenjuje migraciju 0012 za predloške. Nema novih varijabli u .env. Pri prijelazu s 0.5.4 ponovno unesi Campbell vjerodajnice i uključi PULL. Prijelaz s 0.5.5 na 0.6.0 ne zahtijeva novu migraciju ni izmjene .env.

## Karta i OpenStreetMap

Od 0.8.1 Nginx i Leaflet koriste `strict-origin-when-cross-origin`. Za podlogu karte preglednik šalje izvorište aplikacije (protokol, naziv ili IP i port) bez putanje i parametara. Ako se pojavi poruka „Tile Usage Policy”, provjeri da vanjski reverse proxy ili preglednik ne uklanjaju zaglavlje Referer za tile.openstreetmap.org. Nakon nadogradnje s 0.8.0 dovoljno je pokrenuti `sudo docker compose up -d --build --no-deps frontend` i ponovno učitati stranicu.

## Rješavanje problema

| Simptom | Što provjeriti |
| --- | --- |
| Frontend se stalno pokreće uz `default.conf failed (13: Permission denied)` | Preuzmi zadnji Dockerfile i pokreni `sudo docker compose up -d --build --no-deps frontend`. Pri izgradnji se automatski postavlja dozvola 0644 za Nginx konfiguraciju. |
| Preglednik ne otvara aplikaciju | IP, port, dostupnost s klijenta, pravila mreže i stanje frontenda |
| Prijava vraća 403 ili grešku adrese | Usporedi APP_ORIGIN i adresu preglednika. Nakon izmjene pokreni `sudo docker compose up -d` |
| Prijava ne prolazi | Provjeri zapis servisa migrate i e-mail administratora |
| `organization already exists` | Za postojeću organizaciju koristi UUID umjesto naziva |
| `password authentication failed` | Provjeri odgovaraju li lozinke u .env postojećoj bazi. Vrati izvornu datoteku ako je zamijenjena |
| `migrate` ima izlazni kod različit od 0 | Pregledaj logove migracije i baze |
| Test veze ne prolazi | Provjeri DNS, javnu IPv4 adresu, port, HTTP pristup i vjerodajnice |
| Test uspijeva, ali nema mjerenja | Provjeri PULL, odabir tablice, broj povezanih kanala, jedinice, brojeve zapisa i log workera |
| Vrijednost postoji, graf je prazan | Provjeri sat uređaja, UTC pomak i odabrano razdoblje |

```bash
sudo docker compose ps -a
sudo docker compose logs --tail=100 db migrate
sudo docker compose logs --tail=100 api frontend
sudo docker compose logs -f --tail=100 worker campbell-discovery
```

Praćenje logova prekida se s Ctrl+C. Za privremeno zaustavljanje koristi `sudo docker compose stop`, a za ponovno pokretanje `sudo docker compose up -d`. **Naredba `docker compose down -v` uklanja i volumen baze s podacima.**

## Mreža i produkcija

Compose objavljuje frontend na svim mrežnim sučeljima servera. Baza i API nemaju zasebne objavljene portove. Primjer instalacije koristi HTTP u pouzdanoj lokalnoj mreži. Ograniči pristup portu na ovlaštene klijente. Za produkciju postavi HTTPS preko reverse proxyja, prilagodi APP_ORIGIN vanjskoj adresi i u compose.yaml promijeni COOKIE_SECURE na `"true"`. Ograniči izravni pristup HTTP portu i provjeri pravila izlaznog prometa.

Backend koristi Rust i Axum, baza je PostgreSQL 17, a frontend React i TypeScript. Razvojne i CI provjere odvojene su od instalacije. Za stvarne uređaje ne pokreći demo seed.
