// Einstellungen aus zwei Quellen:
//  - buchung.json (im Repo unter src/content/, über das CMS pflegbar): Zeiten, Regeln, Termintypen
//  - Umgebung (.env auf dem Server, nie im Repo): Kalender-IDs, Schlüssel, Absender
// Welche Variablen es gibt, steht in buchung/README.md.

import { readFileSync } from "node:fs";

export type Termintyp = {
  id: string;
  name: string;
  titel_kalender: string;
  dauer: number;
  beschreibung: string;
};

export type Buchungsdaten = {
  termintypen: Termintyp[];
  zeiten: { tag: number; von: string; bis: string }[];
  regeln: {
    raster_minuten: number;
    puffer_minuten: number;
    frueheste_stunden: number;
    max_wochen: number;
    max_pro_tag: number;
    absage_bis_stunden: number;
    loeschen_nach_tagen: number;
  };
  feiertage: { ohne: string[]; zusaetzlich_gesperrt: string[] };
};

const env = process.env;

export const konfig = {
  port: Number(env.PORT ?? 8788),
  datenbank: env.DATENBANK ?? "/daten/buchung.sqlite",
  daten: env.BUCHUNG_JSON ?? new URL("../../src/content/buchung.json", import.meta.url).pathname,
  basisUrl: (env.BASIS_URL ?? "https://alexandergraf.de").replace(/\/$/, ""),

  // "test": Kalender in der SQLite-Datei statt Google, für lokale Versuche.
  kalender: env.KALENDER ?? "google",
  googleSchluessel: env.GOOGLE_DIENSTKONTO_B64
    ? Buffer.from(env.GOOGLE_DIENSTKONTO_B64, "base64").toString("utf8")
    : env.GOOGLE_DIENSTKONTO_DATEI
      ? readFileSync(env.GOOGLE_DIENSTKONTO_DATEI, "utf8")
      : "",
  // Hier landen die Buchungen; ganztägige Einträge hier sperren den Tag (Urlaub).
  kalenderBuchungen: env.KALENDER_BUCHUNGEN ?? "",
  // Nur „frei/belegt“: jeder belegte Eintrag dort sperrt die Zeit. Kommagetrennt.
  kalenderBelegt: (env.KALENDER_BELEGT ?? "").split(",").map((s) => s.trim()).filter(Boolean),

  turnstileSecret: env.TURNSTILE_SECRET ?? "",

  // Mail: MAIL_ORDNER gesetzt = .eml-Dateien statt Versand (lokal).
  mailOrdner: env.MAIL_ORDNER ?? "",
  absender: env.MAIL_ABSENDER ?? "info@alexander-graf.de",
  absenderName: env.MAIL_ABSENDER_NAME ?? "Alexander Graf",
  alex: env.MAIL_AN_ALEX ?? "info@alexander-graf.de",

  // Einmal-Schlüssel für den ersten Passkey: /portal/?einrichten=<Schlüssel>.
  // Wirkt nur, solange noch kein Passkey eingerichtet ist; leer oder kürzer als 20 Zeichen = aus.
  portalEinrichten: env.PORTAL_EINRICHTEN ?? "",

  telegramToken: env.TELEGRAM_TOKEN ?? "",
  telegramChat: env.TELEGRAM_CHAT_ID ?? "",
};

export function vorschau(): boolean {
  return konfig.kalender === "test";
}

let cache: { daten: Buchungsdaten; zeit: number } | null = null;

export function daten(): Buchungsdaten {
  // Im Container ändert sich die Datei nur mit einem Deploy; lokal hilft das Neuladen.
  if (!cache || Date.now() - cache.zeit > 60_000) {
    cache = { daten: JSON.parse(readFileSync(konfig.daten, "utf8")), zeit: Date.now() };
  }
  return cache.daten;
}

export function termintyp(id: string): Termintyp | undefined {
  return daten().termintypen.find((t) => t.id === id);
}
