# Seilkart – seilskip langs norskekysten

Webapp som viser seilskip (AIS-type 36) langs norskekysten i sanntid, med spor for de siste 14 døgnene. Data kommer fra BarentsWatch sitt åpne AIS-API (Kystverket). Første versjon dekker Må-funksjonene i den funksjonelle spesifikasjonen.

«Seilkart» er et arbeidsnavn (**antakelse**). Navnet kan ikke inneholde «BarentsWatch».

## Slik henger det sammen

```
Nettleser  ──>  Vår server (Node.js)  ──>  BarentsWatch
 kart, søk,      eier token og hemmelighet,     id.barentswatch.no   (token)
 filtre, spor    én AIS-strøm for alle brukere  live.ais.barentswatch.no
                 /api/vessels, /api/track …     historic.ais.barentswatch.no
```

* `client_secret` ligger bare som miljøvariabel på serveren. Nettleseren snakker aldri med BarentsWatch.
* Serveren holder én strøm mot BarentsWatch uansett hvor mange som bruker appen, slik vilkårene ber om.
* Uten nøkler starter serveren i **demomodus** med simulerte, tydelig merkede fartøy.
* Ingen avhengigheter utover Node.js 20+ (Leaflet ligger ferdig i `public/vendor/`).

## Funksjoner i første versjon

| ID | Funksjon | Hvor |
|---|---|---|
| F-1 | Live-kart, seilskip i sterk farge, klynger på lav zoom, fartsvektor fra zoom 10 | `public/js/app.js` (render) |
| F-3 | Alder på posisjon, bleking etter 30 min og 2 t, skjult etter 24 t | `format.js` ageStage |
| F-4 | Søk på navn, MMSI, IMO, kallesignal, seilskip først, forklaring ved null treff | `/api/search` |
| F-5 | Skipskort ved hover og detaljpanel | `fillPanel` |
| F-6 | Spor farget i fem fartstrinn, stiplede hull, timemerker, 6 t til 14 døgn | `/api/track`, `drawTrack` |
| F-9 | Filtre: type, status, alder, lengde, med teller og nullstill | `#filters` |
| F-13 | Statuslinje med antall seilskip i utsnittet og tilkoblingsstatus | `.statusbar` |
| F-14 | «Om dataene» ved første besøk og 45 m-grensen | `#about` |
| F-16 | Mobil: fullskjermkart, bunnark med tre høyder, installerbar PWA | `styles.css`, `sw.js` |

Med på kjøpet: liste over seilskip i utsnittet (for skjermleser), tegnforklaring, mørk modus, sjøkart som lag, og lenker som husker fartøy, utsnitt og tidsrom.

## Kjøre lokalt

```bash
node --version          # må være 20 eller nyere
npm run demo            # demodata, åpne http://localhost:8080
```

Med ekte data:

```bash
export BW_CLIENT_ID='din@epost.no:klientnavn'
export BW_CLIENT_SECRET='…'        # lim aldri inn hemmeligheten i chat eller kode
npm start
```

Tester: `npm test` (15 tester, ingen nettverk).

## Miljøvariabler

| Navn | Påkrevd | Forklaring |
|---|---|---|
| `BW_CLIENT_ID` | for ekte data | Klient-ID fra BarentsWatch Min side (AIS-klient) |
| `BW_CLIENT_SECRET` | for ekte data | Klienthemmeligheten. Bare på serveren. |
| `PORT` | nei | Settes automatisk av de fleste hostingtjenester |
| `DEMO` | nei | `1` tvinger demomodus |
| `RATE_LIMIT_PER_MIN` | nei | Maks API-kall per IP per minutt (standard 240) |
| `TILE_URL`, `TILE_ATTRIBUTION`, `SEA_TILE_URL` | nei | Bytt bakgrunnskart uten kodeendring |

## Distribusjon

Se [DISTRIBUSJON.md](DISTRIBUSJON.md) for steg-for-steg på norsk.

## Antakelser som bør sjekkes mot ekte API

Koden er skrevet etter dokumentasjonen, ikke testet mot BarentsWatch, fordi utviklingsmiljøet ikke når `*.barentswatch.no`.

1. **Antakelse:** `GET /v1/latest/combined?modelType=Full` og strømmen `POST /v1/combined` gir objekter med feltene i kartleggingen (`mmsi`, `latitude`, `msgtime` …). Koden godtar også GeoJSON.
2. **Antakelse:** `msgtime` er UTC, `eta` har formatet MMddHHmm, lengder er i meter.
3. **Antakelse:** `tracks/{mmsi}/{fra}/{til}` tar ISO 8601-datoer i UTC (`2026-11-21T19:00:00.000Z`). Sjekk i OpenAPI på `historic.ais.barentswatch.no/index.html`.
4. **Antakelse:** Andre fartøy (grå bakgrunn) holdes oppdatert med et nytt øyeblikksbilde hvert 5. minutt, mens strømmen bare tar type 36 og 37. Det holder trafikken mot BarentsWatch lav.
5. **Antakelse:** Bakgrunnskartet er Kartverkets åpne cache i gråtone (`cache.kartverket.no/v1/wmts/1.0.0/topograatone/…`) og sjøkartet `sjokartraster`. Vises ikke kartet etter publisering, sett `TILE_URL`.
6. **Ikke med ennå:** søk etter fartøy som ikke er aktive nå (`/v2/historic/search`), fordi parametrene ikke er dokumentert.

## Kildeangivelse og lisens

AIS-data: Kystverket, levert av BarentsWatch, under NLOD 2.0. Bakgrunnskart © Kartverket. Leaflet (BSD-2) ligger i `public/vendor/leaflet/`. Ikonene er tegnet for prosjektet.
