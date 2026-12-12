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
  kostenlos?: boolean; // erscheint nicht unter „Abrechnen“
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

export type Leistung = { name: string; betrag: number | null; satz: number | null; zeit: boolean };

/** „Anfahrt=20;Fernwartung=/Std;Entwicklung=75/Std“ → Liste. Beträge in Cent; satz null = BELEG_STUNDENSATZ. */
export function leistungenAus(roh: string): Leistung[] {
  const cent = (t: string) => (t.trim() ? Math.round(Number(t.trim().replace(",", ".")) * 100) || null : null);
  return roh
    .split(";")
    .map((t) => t.trim())
    .filter(Boolean)
    .map((t) => {
      const [name, wert = ""] = t.split("=").map((x) => x.trim());
      const zeit = /\/\s*std\.?$/i.test(wert);
      const zahl = cent(wert.replace(/\/\s*std\.?$/i, ""));
      return { name, zeit, satz: zeit ? zahl : null, betrag: zeit ? null : zahl };
    });
}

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

  // Desktop-CRM holt Rechnungsnummern über /crm/ (crm.ts); mind. 32 Zeichen, leer = aus.
  crmSchluessel: env.CRM_SCHLUESSEL ?? "",

  // Mautic als Adressbuch fürs Abrechnen (mautic.ts), Basic Auth; leere URL = aus.
  mautic: {
    url: env.MAUTIC_URL ?? "",
    benutzer: env.MAUTIC_BENUTZER ?? "",
    passwort: env.MAUTIC_PASSWORT ?? "",
  },

  telegramToken: env.TELEGRAM_TOKEN ?? "",
  telegramChat: env.TELEGRAM_CHAT_ID ?? "",

  // Belege (Quittung/Rechnung): Absender, Bank, Satz. Nur aus .env, nie im Repo.
  beleg: {
    name: env.BELEG_NAME ?? "Alexander Graf",
    zusatz: env.BELEG_ZUSATZ ?? "IT-Service",
    strasse: env.BELEG_STRASSE ?? "",
    ort: env.BELEG_ORT ?? "",
    telefon: env.BELEG_TELEFON ?? "0179 1577763",
    email: env.BELEG_EMAIL ?? env.MAIL_AN_ALEX ?? "info@alexander-graf.de",
    web: env.BELEG_WEB ?? "alexandergraf.de",
    steuernummer: env.BELEG_STEUERNUMMER ?? "",
    hinweis: env.BELEG_HINWEIS ?? "Gemäß § 19 UStG wird keine Umsatzsteuer berechnet.",
    inhaber: env.BELEG_INHABER ?? env.BELEG_NAME ?? "Alexander Graf",
    bank: env.BELEG_BANK ?? "",
    iban: (env.BELEG_IBAN ?? "").replace(/\s+/g, "").toUpperCase(),
    bic: (env.BELEG_BIC ?? "").replace(/\s+/g, "").toUpperCase(),
    // Euro je Stunde, z. B. „85“ oder „85,50“; leer = nur Pauschalbeträge
    stundensatz: Math.round(Number((env.BELEG_STUNDENSATZ ?? "").replace(",", ".")) * 100) || 0,
    // Leistungsarten für die Klappbox im Abrechnen, „;“-getrennt: Name, „Name=20“ (Pauschale in €),
    // „Name=/Std“ (Zeit × BELEG_STUNDENSATZ) oder „Name=75/Std“ (eigener Satz). Preise nur in der .env.
    leistungen: leistungenAus(env.BELEG_LEISTUNGEN || "Anfahrt;Fernwartung=/Std;Vor-Ort-Service=/Std;Entwicklung=/Std"),
    // Erste laufende Nummer (durchlaufend über die Jahre), z. B. „42“ → RE-XX-26000042
    start: Math.max(1, Math.floor(Number(env.BELEG_START ?? "")) || 1),
    linkTage: Number(env.BELEG_LINK_TAGE ?? 30),
    typst: env.TYPST ?? "typst",
    schriften: env.BELEG_SCHRIFTEN ?? "",
  },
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
