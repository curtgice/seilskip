# Slik gjør du Seilkart tilgjengelig for andre

Appen trenger en server som kjører hele tiden, fordi den holder en åpen AIS-strøm mot BarentsWatch og passer på hemmeligheten. Derfor passer ikke rene «statiske» tjenester som GitHub Pages eller Netlify alene.

**Anbefalt:** [Render](https://render.com) med koden i et GitHub-repo. Render leser `render.yaml` i repoet, bygger appen, gir deg en https-adresse og publiserer på nytt hver gang koden endres. Serveren står i Frankfurt.

Totalt tar det rundt 30 minutter første gang.

## 1. Skaff BarentsWatch-nøkler (gratis)

1. Opprett bruker og logg inn på [BarentsWatch Min side](https://www.barentswatch.no/minside/).
2. Registrer en ny klient av typen **AIS-klient** (ikke «API-klient»).
3. Noter **klient-ID** (ofte `din@epost.no:klientnavn`) og **klienthemmelighet**.
   Hemmeligheten skal bare inn i Render i steg 3. Ikke send den på e-post eller i chat, og ikke legg den i koden.

## 2. Legg koden på GitHub

1. Opprett et nytt, gjerne privat, repo på [github.com/new](https://github.com/new), for eksempel `seilkart`.
2. Last opp innholdet i denne mappen (ikke en `.env`-fil). Med terminal:
   ```bash
   cd seilskip-app
   git init && git add . && git commit -m "Første versjon av Seilkart"
   git branch -M main
   git remote add origin https://github.com/<brukernavn>/seilkart.git
   git push -u origin main
   ```

## 3. Publiser på Render

1. Logg inn på [dashboard.render.com](https://dashboard.render.com) med GitHub-kontoen.
2. Velg **New → Blueprint** og pek på repoet. Render finner `render.yaml`.
3. Render spør etter `BW_CLIENT_ID` og `BW_CLIENT_SECRET`. Lim inn verdiene fra steg 1.
4. Velg plan:
   * **Starter** (rimeligste betalte, rundt 7 USD i måneden, sjekk gjeldende pris): appen er alltid våken og strømmen går hele tiden. Anbefalt når andre skal bruke den.
   * **Free**: gratis, men tjenesten sover etter 15 minutter uten besøk. Neste besøk tar da opptil et minutt, og kartet er tomt for andre fartøy til strømmen har fylt det. Bytt `plan: starter` til `plan: free` i `render.yaml` før du velger den.
5. Trykk **Apply**. Etter et par minutter får du en adresse som `https://seilkart.onrender.com`.

## 4. Sjekk at alt virker

1. Åpne adressen. Statuslinjen nederst skal si **Direkte data** med grønn prikk, og det gule «Demodata»-banneret skal være borte.
2. Åpne `https://<din-adresse>/api/status`. `"mode": "live"` og `"connected": true` betyr at nøklene virker. Står det `"demo"`, mangler en av miljøvariablene.
3. Sjekk at bakgrunnskartet vises. Hvis ikke, se «Bakgrunnskart» under.
4. Klikk på et seilskip og velg 7 døgn spor. Feiler sporet, se loggen i Render (antakelse 3 i README).
5. På mobil: åpne adressen i Safari eller Chrome og velg «Legg til på Hjem-skjerm».

## 5. Eget domene (valgfritt)

I Render: **Settings → Custom Domains**, legg til for eksempel `seilkart.no`, og legg inn DNS-posten Render viser hos domeneleverandøren. Https ordnes automatisk.

## 6. Før du deler bredt

* **BarentsWatch-vilkårene** ber om kontakt før bruk med mye trafikk. Appen bruker bare én strøm uansett antall brukere, men send gjerne en kort e-post til post@barentswatch.no før en større lansering.
* **Kildeangivelse** står alltid nederst til høyre og i «Om dataene». Ikke fjern den.
* **Navnet** kan ikke inneholde «BarentsWatch».
* Det åpne datasettet har bare seil- og fritidsfartøy **over 45 m**. Kjør appen et døgn og se hvor mange seilskip som dukker opp (antall står i `/api/status`).

## Oppdateringer

Hver gang du dytter en endring til `main` på GitHub, publiserer Render den nye versjonen automatisk.

## Bakgrunnskart

Standard er Kartverkets åpne cache i gråtone. Vil du bruke en annen kilde, legg inn miljøvariablene i Render:

* `TILE_URL`: mal med `{z}`, `{x}` og `{y}`
* `TILE_ATTRIBUTION`: kildeangivelsen kilden krever

Merk at OpenStreetMap sine egne fliser ikke er ment for apper med mye trafikk.

## Alternativ uten Render

Mappen har en `Dockerfile`, så appen kan kjøres hos alle som tar Docker-containere (for eksempel Fly.io, Google Cloud Run med minst én instans alltid på, eller en egen server):

```bash
docker build -t seilkart .
docker run -p 8080:8080 -e BW_CLIENT_ID=… -e BW_CLIENT_SECRET=… seilkart
```

Cloud Run og andre tjenester som skalerer til null passer dårlig, fordi strømmen stopper når ingen bruker appen.
