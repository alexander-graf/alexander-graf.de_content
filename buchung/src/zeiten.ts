// Welche Beginnzeiten frei sind (nach Anjas buchung/lib/zeiten.php).
//
// Frei ist ein Beginn, wenn
//   - der ganze Termin in einem Zeitfenster aus buchung.json liegt,
//   - er frühestens <frueheste_stunden> ab jetzt und höchstens <max_wochen> voraus liegt,
//   - der Tag kein Feiertag, kein zusätzlich gesperrter und kein Urlaubstag ist,
//   - mit <puffer_minuten> davor und danach nichts im Kalender und keine Buchung liegt,
//   - an dem Tag noch nicht <max_pro_tag> Buchungen sind.
// Beginnzeiten liegen im Raster von <raster_minuten> ab Fensterbeginn.

import { daten, type Termintyp } from "./konfig.ts";
import { kalender, type Zeitraum } from "./kalender.ts";
import { db, GEBUCHT } from "./db.ts";
import { gesperrteTage, tagSchluessel } from "./feiertage.ts";

let zwischen: { zeit: number; wert: Awaited<ReturnType<typeof kalender.belegt>> } | null = null;

/** Kalender höchstens alle 30 s fragen; beim Buchen immer frisch (frisch = true). */
async function belegtImKalender(von: number, bis: number, frisch: boolean) {
  if (frisch || !zwischen || Date.now() - zwischen.zeit > 30_000) {
    zwischen = { zeit: Date.now(), wert: await kalender.belegt(von, bis) };
  }
  return zwischen.wert;
}

export function vergessen(): void {
  zwischen = null;
}

function uhr(tag: Date, hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return Math.floor(new Date(tag.getFullYear(), tag.getMonth(), tag.getDate(), h, m).getTime() / 1000);
}

/** freie Beginnzeiten (Unix-Sekunden), aufsteigend */
export async function freieZeiten(typ: Termintyp, frisch = false): Promise<number[]> {
  const d = daten();
  const r = d.regeln;
  const jetzt = Math.floor(Date.now() / 1000);
  const frueheste = jetzt + r.frueheste_stunden * 3600;
  const heute = new Date();
  const letzterTag = new Date(heute.getFullYear(), heute.getMonth(), heute.getDate() + r.max_wochen * 7 + 1);
  const bis = Math.floor(letzterTag.getTime() / 1000);
  const dauer = typ.dauer * 60;
  const puffer = r.puffer_minuten * 60;
  const raster = Math.max(5, r.raster_minuten) * 60;

  const imKalender = await belegtImKalender(jetzt - 86400, bis + 86400, frisch);
  const belegt: Zeitraum[] = [...imKalender.zeiten];

  // Eigene Buchungen sperren auch dann, wenn der Kalendereintrag fehlt.
  const proTag = new Map<string, number>();
  const zeilen = db.prepare("SELECT beginn, ende FROM buchungen WHERE status = ? AND ende > ?").all(GEBUCHT, jetzt) as {
    beginn: number;
    ende: number;
  }[];
  for (const z of zeilen) {
    belegt.push([z.beginn, z.ende]);
    const tag = tagSchluessel(new Date(z.beginn * 1000));
    proTag.set(tag, (proTag.get(tag) ?? 0) + 1);
  }

  const gesperrt = gesperrteTage(heute.getFullYear(), letzterTag.getFullYear(), d.feiertage.ohne, d.feiertage.zusaetzlich_gesperrt);

  const frei: number[] = [];
  for (let tag = new Date(heute.getFullYear(), heute.getMonth(), heute.getDate()); tag < letzterTag; tag = new Date(tag.getFullYear(), tag.getMonth(), tag.getDate() + 1)) {
    const schluessel = tagSchluessel(tag);
    if (gesperrt.has(schluessel) || imKalender.tage.has(schluessel)) continue;
    if ((proTag.get(schluessel) ?? 0) >= r.max_pro_tag) continue;
    const wochentag = tag.getDay() === 0 ? 7 : tag.getDay(); // 1 = Montag … 7 = Sonntag

    for (const f of d.zeiten) {
      if (f.tag !== wochentag) continue;
      const fensterEnde = uhr(tag, f.bis);
      for (let t = uhr(tag, f.von); t + dauer <= fensterEnde; t += raster) {
        if (t < frueheste || t >= bis) continue;
        if (belegt.some(([v, b]) => t - puffer < b && t + dauer + puffer > v)) continue;
        frei.push(t);
      }
    }
  }
  return [...new Set(frei)].sort((a, b) => a - b);
}
