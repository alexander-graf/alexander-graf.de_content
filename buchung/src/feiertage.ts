// Gesetzliche Feiertage in Bayern. Mariä Himmelfahrt gilt nur in Gemeinden mit
// überwiegend katholischer Bevölkerung; abschalten über "feiertage.ohne" in buchung.json.
// Das Augsburger Friedensfest (nur Stadt Augsburg) fehlt bewusst.

function ostersonntag(jahr: number): Date {
  // Gaußsche Osterformel in der Form von Meeus/Jones/Butcher (gregorianisch)
  const a = jahr % 19;
  const b = Math.floor(jahr / 100);
  const c = jahr % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const monat = Math.floor((h + l - 7 * m + 114) / 31);
  const tag = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(jahr, monat - 1, tag);
}

function plusTage(d: Date, n: number): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
}

export function tagSchluessel(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Name → Datum für ein Jahr */
export function feiertageBayern(jahr: number): Record<string, Date> {
  const ostern = ostersonntag(jahr);
  return {
    neujahr: new Date(jahr, 0, 1),
    heilige_drei_koenige: new Date(jahr, 0, 6),
    karfreitag: plusTage(ostern, -2),
    ostermontag: plusTage(ostern, 1),
    tag_der_arbeit: new Date(jahr, 4, 1),
    christi_himmelfahrt: plusTage(ostern, 39),
    pfingstmontag: plusTage(ostern, 50),
    fronleichnam: plusTage(ostern, 60),
    mariae_himmelfahrt: new Date(jahr, 7, 15),
    tag_der_deutschen_einheit: new Date(jahr, 9, 3),
    allerheiligen: new Date(jahr, 10, 1),
    erster_weihnachtstag: new Date(jahr, 11, 25),
    zweiter_weihnachtstag: new Date(jahr, 11, 26),
  };
}

/** Gesperrte Tage als "JJJJ-MM-TT" für die Jahre von..bis */
export function gesperrteTage(
  vonJahr: number,
  bisJahr: number,
  ohne: string[],
  zusaetzlich: string[],
): Set<string> {
  const tage = new Set<string>();
  for (let j = vonJahr; j <= bisJahr; j++) {
    for (const [name, d] of Object.entries(feiertageBayern(j))) {
      if (!ohne.includes(name)) tage.add(tagSchluessel(d));
    }
    // "12-24" = jedes Jahr am 24.12.
    for (const mmtt of zusaetzlich) tage.add(`${j}-${mmtt}`);
  }
  return tage;
}
