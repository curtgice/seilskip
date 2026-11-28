// Norsk og nautisk formatering (designmanualen: «Format for tall og enheter»).

const TZ = 'Europe/Oslo';
const nf1 = new Intl.NumberFormat('nb-NO', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const nf0 = new Intl.NumberFormat('nb-NO', { maximumFractionDigits: 0 });
const timeFmt = new Intl.DateTimeFormat('nb-NO', { hour: '2-digit', minute: '2-digit', timeZone: TZ, hourCycle: 'h23' });
const dateFmt = new Intl.DateTimeFormat('nb-NO', { day: 'numeric', month: 'short', year: 'numeric', timeZone: TZ });

export const knots = (v) => (v === null || v === undefined ? null : `${nf1.format(v)} kn`);
export const degrees = (v) => (v === null || v === undefined ? null : `${String(Math.round(v) % 360).padStart(3, '0')}°`);
export const nm = (v) => (v === null || v === undefined ? null : `${nf1.format(v)} nm`);
export const meters = (v) => (v === null || v === undefined ? null : `${nf0.format(Math.round(v))} m`);
export const meters1 = (v) => (v === null || v === undefined ? null : `${nf1.format(v)} m`);
export const clock = (ms) => (ms ? timeFmt.format(new Date(ms)) : null);
export const date = (ms) => (ms ? dateFmt.format(new Date(ms)) : null);

function dm(value, pos, neg) {
  const hemi = value >= 0 ? pos : neg;
  const a = Math.abs(value);
  let d = Math.floor(a);
  let m = Math.round((a - d) * 600) / 10;
  if (m >= 60) { d += 1; m = 0; }
  return `${d}° ${nf1.format(m)}′ ${hemi}`;
}

/** 59° 54,6′ N 10° 44,2′ Ø */
export const position = (lat, lon) => (lat === null || lon === null ? null : `${dm(lat, 'N', 'S')} ${dm(lon, 'Ø', 'V')}`);

/** «for 4 min siden» */
export function age(ms, now = Date.now()) {
  if (!ms) return null;
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 60) return 'nå nettopp';
  const m = Math.round(s / 60);
  if (m < 60) return `for ${m} min siden`;
  const h = Math.floor(m / 60);
  if (h < 24) {
    const rest = m % 60;
    return rest && h < 6 ? `for ${h} t ${rest} min siden` : `for ${h} t siden`;
  }
  const d = Math.floor(h / 24);
  return `for ${d} ${d === 1 ? 'døgn' : 'døgn'} siden`;
}

/** Alderstrinn brukt til bleking av ikoner (designmanualen: «Gammel posisjon»). */
export function ageStage(ms, now = Date.now()) {
  if (!ms) return 'gammel';
  const min = (now - ms) / 60000;
  if (min < 30) return 'fersk';
  if (min < 120) return 'halv';
  if (min < 24 * 60) return 'omriss';
  return 'skjult';
}

/** Fartstrinn 1–5 for spor (designmanualen: «Fart langs sporet»). */
export function speedStep(sog) {
  if (sog === null || sog === undefined) return 1;
  if (sog < 2) return 1;
  if (sog < 4) return 2;
  if (sog < 7) return 3;
  if (sog < 10) return 4;
  return 5;
}

export const NAV_STATUS = {
  0: 'Underveis med motor',
  1: 'For anker',
  2: 'Ikke under kommando',
  3: 'Begrenset manøvreringsevne',
  4: 'Hindret av dypgang',
  5: 'Fortøyd',
  6: 'På grunn',
  7: 'Driver fiske',
  8: 'Underveis for seil',
  14: 'AIS-SART aktiv',
};

export function shipTypeLabel(t) {
  if (t === 36) return 'Seilfartøy';
  if (t === 37) return 'Fritidsfartøy';
  if (t >= 60 && t <= 69) return 'Passasjerskip';
  if (t >= 70 && t <= 79) return 'Lasteskip';
  if (t >= 80 && t <= 89) return 'Tankskip';
  if (t === 30) return 'Fiskefartøy';
  if (t === 31 || t === 32 || t === 52) return 'Slepebåt';
  if (t === 50) return 'Losbåt';
  if (t === 35) return 'Militært fartøy';
  return 'Annet fartøy';
}

// MID (første tre sifre i MMSI) -> land. Et lite utvalg nære naboland.
const MID = {
  257: ['NO', 'Norge'], 258: ['NO', 'Norge'], 259: ['NO', 'Norge'],
  265: ['SE', 'Sverige'], 266: ['SE', 'Sverige'], 219: ['DK', 'Danmark'], 220: ['DK', 'Danmark'],
  230: ['FI', 'Finland'], 211: ['DE', 'Tyskland'], 218: ['DE', 'Tyskland'], 244: ['NL', 'Nederland'],
  245: ['NL', 'Nederland'], 246: ['NL', 'Nederland'], 232: ['GB', 'Storbritannia'], 233: ['GB', 'Storbritannia'],
  234: ['GB', 'Storbritannia'], 235: ['GB', 'Storbritannia'], 227: ['FR', 'Frankrike'], 228: ['FR', 'Frankrike'],
  224: ['ES', 'Spania'], 225: ['ES', 'Spania'], 263: ['PT', 'Portugal'], 261: ['PL', 'Polen'],
  273: ['RU', 'Russland'], 251: ['IS', 'Island'], 231: ['FO', 'Færøyene'], 276: ['EE', 'Estland'],
  275: ['LV', 'Latvia'], 277: ['LT', 'Litauen'], 205: ['BE', 'Belgia'], 255: ['PT', 'Portugal (Madeira)'],
  247: ['IT', 'Italia'], 236: ['GI', 'Gibraltar'], 215: ['MT', 'Malta'], 248: ['MT', 'Malta'], 249: ['MT', 'Malta'],
  256: ['MT', 'Malta'], 209: ['CY', 'Kypros'], 210: ['CY', 'Kypros'], 212: ['CY', 'Kypros'],
  338: ['US', 'USA'], 366: ['US', 'USA'], 367: ['US', 'USA'], 368: ['US', 'USA'], 369: ['US', 'USA'],
  316: ['CA', 'Canada'], 636: ['LR', 'Liberia'], 538: ['MH', 'Marshalløyene'], 351: ['PA', 'Panama'],
  352: ['PA', 'Panama'], 353: ['PA', 'Panama'], 354: ['PA', 'Panama'], 355: ['PA', 'Panama'],
  356: ['PA', 'Panama'], 357: ['PA', 'Panama'], 370: ['PA', 'Panama'], 371: ['PA', 'Panama'],
  372: ['PA', 'Panama'], 373: ['PA', 'Panama'],
};

export function flag(mmsi, countryCode) {
  const code = countryCode && /^[A-Z]{2}$/.test(countryCode) ? countryCode : MID[Math.floor(Number(mmsi) / 1e6)]?.[0];
  if (!code) return null;
  const name = Object.values(MID).find((v) => v[0] === code)?.[1] || code;
  const emoji = String.fromCodePoint(...[...code].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65));
  return { code, name, emoji };
}

/** Punkt `distNm` nautiske mil fra (lat, lon) i retning `brg` grader. */
export function project(lat, lon, brg, distNm) {
  const r = (brg * Math.PI) / 180;
  const dLat = (distNm / 60) * Math.cos(r);
  const dLon = (distNm / 60) * Math.sin(r) / Math.cos((lat * Math.PI) / 180);
  return [lat + dLat, lon + dLon];
}
