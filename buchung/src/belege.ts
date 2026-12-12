// Abrechnen im Portal: Quittung (bar) oder Rechnung (Überweisung, mit GiroCode), Storno.
//
// Regeln (Vorbild: Anjas Portal, Kleinunternehmer nach § 19 UStG):
// - Eine Nummernreihe für alles, über die Jahre durchlaufend (wie im Desktop-CRM):
//   <Art>-<Initialen des Kunden>-<jj><lfd, 6 Stellen>, z. B. RE-EM-26000042.
//   Art: RE Rechnung, QU Quittung, ST Storno. Vergeben wird sie in derselben
//   Transaktion, in der das PDF gespeichert wird: die Reihe bleibt lückenlos.
//   Erste laufende Nummer über BELEG_START (siehe README).
// - Quittungen bekommen die Nummer nur intern (Liste, Suche); auf PDF, Mail und Dateiname
//   steht stattdessen das Datum. Rechnung und Storno zeigen ihre Nummer.
// - Bankverbindung je Beleg abwählbar (Spalte bank): dann ohne Konto im Fuß und ohne GiroCode,
//   Zahlungshinweis „auf das Ihnen bekannte Konto“.
// - Ein Beleg ist danach unveränderlich (PDF liegt in der Datenbank). Fehler werden
//   storniert: eigener Beleg mit negativem Betrag, eigener Nummer und Verweis.
// - Belege werden nie automatisch gelöscht (Aufbewahrungspflicht). Sie hängen nicht
//   an der Buchung (die wird nach 30 Tagen gelöscht), sondern tragen alle Angaben selbst.
// - Absender, Bank und Stundensatz kommen aus der Umgebung (konfig.beleg), nie aus dem Repo.
// Geld immer in Cent.

import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import QRCode from "qrcode";
import { konfig, termintyp } from "./konfig.ts";
import { db, token, GEBUCHT, type Buchung } from "./db.ts";
import { sende, gruss } from "./mail.ts";
import { Fehler, jetzt, text } from "./werkzeug.ts";

export const nummerText = (kuerzel: string, ini: string, jahr: number, lfd: number) =>
  `${kuerzel}-${ini}-${String(jahr).slice(2)}${String(lfd).padStart(6, "0")}`;

export const ARTEN: Record<string, string> = { quittung: "Quittung", rechnung: "Rechnung", storno: "Storno" };
const KUERZEL: Record<string, string> = { quittung: "QU", rechnung: "RE", storno: "ST" };

/** Initialen wie im CRM: erster Buchstabe von Vor- und Nachname, sonst „KD“. */
export function initialen(vorname: string, nachname: string): string {
  const v = vorname.trim().match(/\p{L}/u)?.[0];
  const n = nachname.trim().match(/\p{L}/u)?.[0];
  return v && n ? (v + n).toUpperCase() : "KD";
}

// Anschrift in einzelnen Feldern, wie die Standardfelder in Mautic (Schritt 3: Mautic als Adressbuch).
export const KUNDENFELDER = ["anrede", "vorname", "nachname", "firma", "strasse", "plz", "ort", "land", "email", "telefon"] as const;
export type Kunde = Record<(typeof KUNDENFELDER)[number], string>;

/** „Max Mustermann“ aus einer Buchung → Vorname „Max“, Nachname „Mustermann“ (nur Vorschlag). */
export function nameTeilen(name: string): { vorname: string; nachname: string } {
  const w = name.trim().split(/\s+/).filter(Boolean);
  return { vorname: w.slice(0, -1).join(" "), nachname: w.at(-1) ?? "" };
}

/** Anzeigename: „Max Mustermann“, sonst die Firma. */
export const anzeigename = (k: Pick<Kunde, "vorname" | "nachname" | "firma">) =>
  [k.vorname, k.nachname].map((s) => s.trim()).filter(Boolean).join(" ") || k.firma.trim();

export const istDeutschland = (land: string) => /^(|de|deu|deutschland|germany)$/i.test(land.trim());

/** Zeilen fürs Anschriftfeld (DIN 5008): Firma, Anrede + Name, Straße, PLZ Ort, Land (nur Ausland). */
export function anschriftZeilen(k: Kunde): string[] {
  const person = [k.anrede, k.vorname, k.nachname].map((s) => s.trim()).filter(Boolean).join(" ");
  return [
    k.firma,
    k.vorname || k.nachname ? person : "",
    k.strasse,
    [k.plz, k.ort].map((s) => s.trim()).filter(Boolean).join(" "),
    istDeutschland(k.land) ? "" : k.land.toUpperCase(),
  ]
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Briefanrede wie im CRM. */
export function briefanrede(k: Kunde): string {
  if (k.nachname && k.anrede === "Herr") return `Sehr geehrter Herr ${k.nachname},`;
  if (k.nachname && k.anrede === "Frau") return `Sehr geehrte Frau ${k.nachname},`;
  const n = [k.vorname, k.nachname].filter(Boolean).join(" ");
  return n ? `Guten Tag ${n},` : "Guten Tag,";
}

function kundeAus(e: Record<string, unknown>): Kunde {
  const anrede = String(e.anrede ?? "");
  const k: Kunde = {
    anrede: anrede === "Herr" || anrede === "Frau" ? anrede : "",
    vorname: text(e.vorname, 80),
    nachname: text(e.nachname, 80),
    firma: text(e.firma, 120),
    strasse: text(e.strasse, 120),
    plz: text(e.plz, 10),
    ort: text(e.ort, 80),
    land: text(e.land, 60),
    email: text(e.email, 200),
    telefon: text(e.telefon, 40),
  };
  if (!k.nachname && !k.firma) throw new Fehler("Bitte den Nachnamen oder die Firma eintragen.");
  if (k.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(k.email)) throw new Fehler("Die E-Mail-Adresse sieht nicht richtig aus.");
  if (k.plz && !/^[0-9A-Za-z -]{3,10}$/.test(k.plz)) throw new Fehler("Die PLZ sieht nicht richtig aus.");
  return k;
}

db.exec(`
  CREATE TABLE IF NOT EXISTS belege (
    id INTEGER PRIMARY KEY,
    nummer TEXT NOT NULL UNIQUE,     -- RE-EM-26000042
    jahr INTEGER NOT NULL,
    lfd INTEGER NOT NULL,            -- durchlaufend, nicht je Jahr
    art TEXT NOT NULL,               -- quittung | rechnung | storno
    zahlart TEXT NOT NULL,           -- bar | ueberweisung
    datum INTEGER NOT NULL,          -- ausgestellt
    leistungsdatum INTEGER NOT NULL,
    name TEXT NOT NULL,              -- Anzeige: „Vorname Nachname“, sonst Firma
    anrede TEXT NOT NULL DEFAULT '', -- Herr | Frau | leer
    vorname TEXT NOT NULL DEFAULT '',
    nachname TEXT NOT NULL DEFAULT '',
    firma TEXT NOT NULL DEFAULT '',
    strasse TEXT NOT NULL DEFAULT '',
    plz TEXT NOT NULL DEFAULT '',
    ort TEXT NOT NULL DEFAULT '',
    land TEXT NOT NULL DEFAULT '',   -- leer = Deutschland
    email TEXT NOT NULL DEFAULT '',
    telefon TEXT NOT NULL DEFAULT '',
    positionen TEXT NOT NULL,        -- JSON [{text, minuten, satz, betrag}]
    betrag INTEGER NOT NULL,         -- Summe in Cent, beim Storno negativ
    bezahlt INTEGER,                 -- Quittung sofort, Rechnung wenn Alex „Bezahlt“ tippt
    storno_zu INTEGER,               -- beim Storno: id des Originals
    storniert INTEGER,               -- beim Original: id des Stornos
    buchung TEXT,                    -- buchungen.token, falls aus einem Termin
    token TEXT NOT NULL UNIQUE,      -- Link für den Kunden (PDF), befristet
    mail INTEGER,                    -- per Mail verschickt am
    steuerhinweis TEXT NOT NULL,     -- Stand bei Ausstellung
    pdf BLOB NOT NULL,
    UNIQUE (jahr, lfd)
  );
  CREATE INDEX IF NOT EXISTS belege_buchung ON belege (buchung);
  CREATE UNIQUE INDEX IF NOT EXISTS belege_lfd ON belege (lfd);
  -- Termine, die Alex ohne Beleg aus der Liste „Abrechnen“ nimmt
  CREATE TABLE IF NOT EXISTS ohne_beleg (buchung TEXT PRIMARY KEY, wann INTEGER NOT NULL);
  -- Nummern, die das Desktop-CRM für seine Rechnungen holt (crm.ts): dieselbe Reihe wie belege.lfd
  CREATE TABLE IF NOT EXISTS crm_nummern (
    lfd INTEGER PRIMARY KEY,
    nummer TEXT NOT NULL UNIQUE,     -- RE-AG-26000043
    name TEXT NOT NULL DEFAULT '',   -- Kunde, nur zur Übersicht
    reserviert INTEGER NOT NULL,
    versendet INTEGER,               -- Rechnung ging raus
    verworfen INTEGER                -- nicht versendet und nicht mehr die letzte Nummer: Lücke, hier belegt
  );
`);
// Bis 12.12.2026 war die Anschrift ein Textfeld (Spalte anschrift, bleibt in alten Dateien stehen).
{
  const da = new Set((db.prepare("PRAGMA table_info(belege)").all() as { name: string }[]).map((s) => s.name));
  for (const f of KUNDENFELDER) if (!da.has(f)) db.exec(`ALTER TABLE belege ADD COLUMN ${f} TEXT NOT NULL DEFAULT ''`);
  // Seit 12.12.2026: Bankverbindung je Beleg abwählbar (wie im Desktop-CRM „auf bekanntes Konto“)
  if (!da.has("bank")) db.exec("ALTER TABLE belege ADD COLUMN bank INTEGER NOT NULL DEFAULT 1");
}

// anz/einzel nur bei Rechnungen aus dem CRM (/crm/archiv): Menge mit Einheit als Text, Einzelpreis in Cent.
export type Position = { text: string; minuten: number | null; satz: number | null; betrag: number; anz?: string; einzel?: number };

type Beleg = Kunde & {
  id: number;
  nummer: string;
  jahr: number;
  lfd: number;
  art: string;
  zahlart: string;
  datum: number;
  leistungsdatum: number;
  name: string;
  positionen: string;
  betrag: number;
  bezahlt: number | null;
  storno_zu: number | null;
  storniert: number | null;
  buchung: string | null;
  token: string;
  mail: number | null;
  steuerhinweis: string;
  bank: number;                      // 1 = Bankverbindung (und GiroCode) auf dem Beleg
  pdf: Uint8Array;
};

// --- Formate ----------------------------------------------------------------------

export function euro(cent: number): string {
  const s = (Math.abs(cent) / 100).toFixed(2).replace(".", ",").replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return (cent < 0 ? "−" : "") + s + " €";
}

const tag = (t: number) => new Date(t * 1000).toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric" });

/** „130“, „130,00“, „1.234,50 €“, „12.5“ → Cent; null = kein Betrag. */
export function centAus(roh: unknown): number | null {
  if (typeof roh === "number") return Number.isFinite(roh) ? Math.round(roh * 100) : null;
  let t = String(roh ?? "").replace(/[\s€ ]/g, "");
  if (!/^-?(\d{1,3}(\.\d{3})+(,\d{1,2})?|\d+([.,]\d{1,2})?)$/.test(t)) return null;
  if (t.includes(",")) t = t.replace(/\./g, "").replace(",", ".");
  else if (/\.\d{3}$/.test(t)) t = t.replace(/\./g, "");
  return Math.round(Number(t) * 100);
}

/** „1:30“, „1,5“, „90 min“, „45m“ → Minuten; null = leer/unlesbar. */
export function minutenAus(roh: unknown): number | null {
  const t = String(roh ?? "").trim().toLowerCase().replace(/\s+/g, "");
  if (!t) return null;
  let m: RegExpMatchArray | null;
  if ((m = t.match(/^(\d{1,3}):([0-5]\d)$/))) return Number(m[1]) * 60 + Number(m[2]);
  if ((m = t.match(/^(\d{1,4})(m|min)$/))) return Number(m[1]);
  if ((m = t.match(/^(\d{1,3})([.,]\d{1,2})?(h|std)?$/))) return Math.round(Number(m[1] + (m[2] ?? "").replace(",", ".")) * 60);
  return null;
}

export const zeitText = (min: number) => `${Math.floor(min / 60)}:${String(min % 60).padStart(2, "0")} Std.`;

// --- Absender ---------------------------------------------------------------------

export function absenderFehlt(): string | null {
  const a = konfig.beleg;
  if (!a.strasse || !a.ort) return "Absender fehlt: BELEG_STRASSE und BELEG_ORT in der .env setzen.";
  return null;
}

const bankDa = () => konfig.beleg.iban !== "";
/** Bankverbindung auf diesem Beleg: gewünscht und in der .env vorhanden. */
const mitBank = (b: Pick<Beleg, "bank">) => b.bank !== 0 && bankDa();
/** Quittungen tragen ihre Nummer nur intern; auf dem Kundenbeleg steht das Datum. */
const fuerKunde = (b: Pick<Beleg, "art" | "nummer" | "datum">) =>
  b.art === "quittung" ? `vom ${tag(b.datum)}` : b.nummer;

// --- Termine zum Abrechnen ----------------------------------------------------------

/** Termine von heute und den letzten 30 Tagen ohne gültigen Beleg, nicht kostenlos. Neueste zuerst. */
export function termineOffen() {
  const morgen = new Date();
  morgen.setHours(24, 0, 0, 0);
  const zeilen = db
    .prepare(
      `SELECT * FROM buchungen b WHERE status = ? AND beginn >= ? AND beginn < ?
         AND NOT EXISTS (SELECT 1 FROM belege WHERE buchung = b.token AND art != 'storno' AND storniert IS NULL)
         AND NOT EXISTS (SELECT 1 FROM ohne_beleg WHERE buchung = b.token)
       ORDER BY beginn DESC`,
    )
    .all(GEBUCHT, jetzt() - 30 * 86400, Math.floor(morgen.getTime() / 1000)) as Buchung[];
  return zeilen
    .filter((b) => !termintyp(b.typ)?.kostenlos)
    .map((b) => ({ ...kundeZurBuchung(b), id: b.id, termin: b.typ_name, beginn: b.beginn, dauer: b.dauer, anliegen: b.anliegen }));
}

const KUNDE_SPALTEN = KUNDENFELDER.join(", ");

function kundeZurBuchung(b: Buchung): Kunde & { name: string } {
  // Gab es schon einen Beleg an dieselbe E-Mail-Adresse, dessen Angaben vorschlagen –
  // aber nur, wenn es derselbe Mensch ist (Nachname steht im Buchungsnamen). Teilen sich
  // zwei eine Adresse (Familie, Büro), gilt der Name aus der Buchung.
  const vorher = b.email
    ? (db.prepare(`SELECT ${KUNDE_SPALTEN} FROM belege WHERE lower(email) = lower(?) AND art != 'storno' ORDER BY id DESC LIMIT 1`).get(b.email) as
        | Kunde
        | undefined)
    : undefined;
  const frueher = vorher && vorher.nachname && ` ${normal(b.name)} `.includes(` ${normal(vorher.nachname)} `) ? vorher : undefined;
  const k: Kunde = frueher
    ? { ...frueher, telefon: frueher.telefon || b.telefon }
    : { anrede: "", ...nameTeilen(b.name), firma: b.firma, strasse: "", plz: "", ort: "", land: "", email: b.email, telefon: b.telefon };
  return { ...k, name: b.name };
}

/** Frühere Kunden aus den Belegen (jüngster Stand je Person/Firma), für die Vorschlagsliste. */
export function kunden(): Kunde[] {
  return db
    .prepare(
      `SELECT ${KUNDE_SPALTEN} FROM belege WHERE id IN (
         SELECT max(id) FROM belege WHERE art != 'storno' GROUP BY lower(vorname), lower(nachname), lower(firma)
       ) ORDER BY lower(nachname), lower(vorname), lower(firma)`,
    )
    .all() as Kunde[];
}

export function ohneBeleg(id: number) {
  const b = db.prepare("SELECT token FROM buchungen WHERE id = ?").get(id) as { token: string } | undefined;
  if (!b) throw new Fehler("Diesen Termin gibt es nicht (mehr).");
  db.prepare("INSERT OR IGNORE INTO ohne_beleg (buchung, wann) VALUES (?, ?)").run(b.token, jetzt());
}

/** Beleg-Nummer je Buchungs-Token, für die Terminliste. */
export function belegeZuBuchungen(): Map<string, string> {
  const z = db
    .prepare("SELECT buchung, nummer FROM belege WHERE buchung IS NOT NULL AND art != 'storno' AND storniert IS NULL")
    .all() as { buchung: string; nummer: string }[];
  return new Map(z.map((x) => [x.buchung, x.nummer]));
}

// --- Beleg anlegen ------------------------------------------------------------------

function positionenAus(roh: unknown): Position[] {
  if (!Array.isArray(roh) || roh.length === 0) throw new Fehler("Bitte mindestens eine Leistung eintragen.");
  if (roh.length > 20) throw new Fehler("Höchstens 20 Positionen.");
  return roh.map((p: any, i) => {
    const t = text(p?.text, 300, true);
    if (!t) throw new Fehler(`Position ${i + 1}: Was wurde gemacht?`);
    const minuten = minutenAus(p?.zeit);
    if (String(p?.zeit ?? "").trim() && minuten === null) throw new Fehler(`Position ${i + 1}: Zeit bitte als 1:30 oder 1,5 eintragen.`);
    if (minuten === null && !String(p?.betrag ?? "").trim()) throw new Fehler(`Position ${i + 1}: Bitte Zeit oder Betrag eintragen.`);
    let betrag: number | null;
    let satz: number | null = null;
    if (minuten !== null && !String(p?.betrag ?? "").trim()) {
      // Leistungsart aus der Klappbox mit eigenem Satz (BELEG_LEISTUNGEN), sonst der allgemeine
      const art = konfig.beleg.leistungen.find((l) => l.name === p?.art && l.zeit);
      satz = art?.satz ?? konfig.beleg.stundensatz;
      if (!satz) throw new Fehler("Kein Stundensatz eingestellt (BELEG_STUNDENSATZ). Bitte den Betrag eintragen.");
      betrag = Math.round((minuten * satz) / 60);
    } else {
      betrag = centAus(p?.betrag);
      if (betrag === null) throw new Fehler(`Position ${i + 1}: Der Betrag ist nicht lesbar.`);
    }
    if (betrag <= 0 || betrag > 10_000_000) throw new Fehler(`Position ${i + 1}: Der Betrag stimmt nicht.`);
    return { text: t, minuten, satz, betrag };
  });
}

function datumAus(roh: unknown): number {
  const s = String(roh ?? "");
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) throw new Fehler("Das Leistungsdatum fehlt.");
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12);
  if (d.getDate() !== Number(m[3]) || d.getTime() > Date.now() + 86400_000 || d.getFullYear() < 2020) {
    throw new Fehler("Das Leistungsdatum stimmt nicht.");
  }
  return Math.floor(d.getTime() / 1000);
}

/** e: { zahlart, bank (false = ohne Bankverbindung), anrede, vorname, nachname, firma, strasse, plz, ort, land, email, telefon, leistungsdatum (YYYY-MM-DD), positionen, termin? } */
export async function belegAnlegen(e: Record<string, unknown>) {
  const { buchung, ...entwurf } = belegEntwurf(e);
  const b = transaktion(() => {
    if (buchung) {
      const schon = db
        .prepare("SELECT nummer FROM belege WHERE buchung = ? AND art != 'storno' AND storniert IS NULL")
        .get(buchung) as { nummer: string } | undefined;
      if (schon) throw new Fehler(`Für diesen Termin gibt es schon Beleg ${schon.nummer}.`);
    }
    return speichern({ ...entwurf, buchung, token: token() });
  });
  return { beleg: b, mail: await belegMailen(b) };
}

/**
 * Vorschau: derselbe Beleg als PNG-Seiten (data-URLs), nichts gespeichert, keine Nummer verbraucht.
 * Die Nummer ist die, die er jetzt bekäme.
 */
export function belegVorschau(e: Record<string, unknown>): { seiten: string[]; nummer: string } {
  const { buchung, ...entwurf } = belegEntwurf(e);
  const lfd = naechsteLfd();
  const jahr = new Date(entwurf.datum * 1000).getFullYear();
  const nummer = nummerText(KUERZEL[entwurf.art], initialen(entwurf.vorname, entwurf.nachname), jahr, lfd);
  const voll = { ...entwurf, buchung, token: "", jahr, lfd, nummer, id: 0, storniert: null, mail: null, pdf: new Uint8Array() } as Beleg;
  const seiten = setzen(voll, undefined, "png").map((b) => "data:image/png;base64," + Buffer.from(b).toString("base64"));
  return { seiten, nummer };
}

/** Prüft die Eingaben und baut den Beleg ohne Nummer, Token und PDF. */
function belegEntwurf(e: Record<string, unknown>) {
  const fehlt = absenderFehlt();
  if (fehlt) throw new Fehler(fehlt);
  const zahlart = e.zahlart === "bar" ? "bar" : e.zahlart === "ueberweisung" ? "ueberweisung" : "";
  if (!zahlart) throw new Fehler("Bar oder Überweisung?");
  const bank = e.bank === false || e.bank === 0 ? 0 : 1;
  if (zahlart === "ueberweisung" && bank && !bankDa())
    throw new Fehler("Für Rechnungen fehlt die Bankverbindung (BELEG_IBAN in der .env). Ohne Bankverbindung ausstellen geht.");
  const kunde = kundeAus(e);
  const positionen = positionenAus(e.positionen);

  let buchung: string | null = null;
  if (e.termin !== undefined && e.termin !== null && e.termin !== "") {
    const b = db.prepare("SELECT token FROM buchungen WHERE id = ?").get(Number(e.termin)) as { token: string } | undefined;
    if (!b) throw new Fehler("Diesen Termin gibt es nicht (mehr).");
    buchung = b.token;
  }

  const t = jetzt();
  return {
    art: zahlart === "bar" ? "quittung" : "rechnung",
    zahlart,
    datum: t,
    leistungsdatum: datumAus(e.leistungsdatum),
    ...kunde,
    name: anzeigename(kunde),
    positionen: JSON.stringify(positionen),
    betrag: positionen.reduce((s, p) => s + p.betrag, 0),
    bezahlt: zahlart === "bar" ? t : null,
    storno_zu: null,
    buchung,
    steuerhinweis: konfig.beleg.hinweis,
    bank,
  };
}

export async function belegStornieren(id: number) {
  let original!: Beleg;
  const s = transaktion(() => {
    const o = belegNach(id);
    if (!o) throw new Fehler("Diesen Beleg gibt es nicht.");
    if (o.art === "storno") throw new Fehler("Ein Storno lässt sich nicht stornieren.");
    if (o.storniert !== null) throw new Fehler(`Beleg ${o.nummer} ist schon storniert.`);
    original = o;
    const pos = (JSON.parse(o.positionen) as Position[]).map((p) => ({ ...p, betrag: -p.betrag }));
    const neu = speichern(
      {
        art: "storno",
        zahlart: o.zahlart,
        datum: jetzt(),
        leistungsdatum: o.leistungsdatum,
        ...Object.fromEntries(KUNDENFELDER.map((f) => [f, o[f]])) as Kunde,
        name: o.name,
        positionen: JSON.stringify(pos),
        betrag: -o.betrag,
        bezahlt: o.bezahlt,
        storno_zu: o.id,
        buchung: o.buchung,
        token: token(),
        steuerhinweis: o.steuerhinweis,
        bank: o.bank,
      },
      o,
    );
    db.prepare("UPDATE belege SET storniert = ? WHERE id = ?").run(neu.id, o.id);
    return neu;
  });
  // Hatte der Kunde das Original per Mail, bekommt er auch das Storno.
  const mail = original.mail !== null ? await belegMailen(s, original) : null;
  return { beleg: s, mail };
}

export function belegBezahlt(id: number, bezahlt: boolean) {
  const b = belegNach(id);
  if (!b) throw new Fehler("Diesen Beleg gibt es nicht.");
  if (b.art !== "rechnung") throw new Fehler("Nur Rechnungen werden als bezahlt markiert.");
  db.prepare("UPDATE belege SET bezahlt = ? WHERE id = ?").run(bezahlt ? jetzt() : null, id);
}

export function transaktion<T>(f: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const r = f();
    db.exec("COMMIT");
    return r;
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}

// Nächste Nummer, PDF, speichern. Läuft in der Transaktion (typst synchron, damit
// kein anderer Aufruf dazwischen auf dieselbe Verbindung schreibt).
function speichern(b: Omit<Beleg, "id" | "nummer" | "jahr" | "lfd" | "pdf" | "storniert" | "mail">, original?: Beleg): Beleg {
  const jahr = new Date(b.datum * 1000).getFullYear();
  const lfd = naechsteLfd();
  // Storno trägt die Initialen des Originals, auch wenn sich der Name nie ändert
  const ini = original?.nummer.match(/^[A-Z]{2}-(\p{Lu}{2})-/u)?.[1] ?? initialen(b.vorname, b.nachname);
  const nummer = nummerText(KUERZEL[b.art], ini, jahr, lfd);
  const voll = { ...b, jahr, lfd, nummer } as Beleg;
  voll.pdf = pdf(voll, original);
  const r = db
    .prepare(
      `INSERT INTO belege (nummer, jahr, lfd, art, zahlart, datum, leistungsdatum, name, ${KUNDE_SPALTEN}, positionen, betrag,
         bezahlt, storno_zu, buchung, token, steuerhinweis, bank, pdf)
       VALUES (:nummer, :jahr, :lfd, :art, :zahlart, :datum, :leistungsdatum, :name, ${KUNDENFELDER.map((f) => ":" + f).join(", ")}, :positionen, :betrag,
         :bezahlt, :storno_zu, :buchung, :token, :steuerhinweis, :bank, :pdf)`,
    )
    .run(voll as any);
  return { ...voll, id: Number(r.lastInsertRowid), storniert: null, mail: null };
}

/**
 * Rechnung aus dem Desktop-CRM ins Archiv (POST /crm/archiv): PDF kommt fertig mit, die Nummer hat das
 * CRM vorher hier geholt (crm_nummern). Danach ist sie ein Beleg wie jeder andere: Liste, Bezahlt, Storno.
 * Zweimal dieselbe Nummer schickt das vorhandene zurück (das CRM darf wiederholen).
 */
export function crmBelegUebernehmen(e: Record<string, unknown>): { id: number; nummer: string; neu: boolean } {
  const nummer = String(e.nummer ?? "");
  const pdf = Buffer.from(String(e.pdf ?? ""), "base64");
  if (pdf.length < 100 || pdf.subarray(0, 5).toString("latin1") !== "%PDF-") throw new Fehler("Das PDF fehlt oder ist keins.");
  const anrede = String(e.anrede ?? "").trim();
  const kunde = {
    ...(Object.fromEntries(KUNDENFELDER.map((f) => [f, text(e[f], f === "email" ? 200 : 120)])) as Kunde),
    anrede: anrede === "Herr" || anrede === "Frau" ? anrede : "",
  };
  if (!kunde.nachname && !kunde.firma) throw new Fehler("Nachname oder Firma fehlt.");
  if (!Array.isArray(e.positionen) || e.positionen.length === 0 || e.positionen.length > 50) throw new Fehler("Die Positionen fehlen.");
  const positionen: Position[] = e.positionen.map((r: any) => {
    const betrag = Number(r?.betrag);
    const einzel = Number(r?.einzel);
    if (!Number.isInteger(betrag) || !Number.isInteger(einzel)) throw new Fehler("Beträge bitte in ganzen Cent.");
    return { text: text(r?.text, 1000) || "Leistung", minuten: null, satz: null, betrag, anz: text(r?.anz, 30) || "1", einzel };
  });
  const betrag = positionen.reduce((s, p) => s + p.betrag, 0);
  if (e.betrag !== undefined && Number(e.betrag) !== betrag) throw new Fehler("Die Summe passt nicht zu den Positionen.");
  const tagAus = (roh: unknown, was: string) => {
    const m = String(roh ?? "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
    const d = m && new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12);
    if (!d || d.getDate() !== Number(m![3]) || d.getFullYear() < 2020) throw new Fehler(`${was} fehlt oder stimmt nicht.`);
    return Math.floor(d.getTime() / 1000);
  };
  const datum = tagAus(e.datum, "Das Rechnungsdatum");
  const leistungsdatum = tagAus(e.leistungsdatum, "Das Leistungsdatum");

  return transaktion(() => {
    const schon = db.prepare("SELECT id FROM belege WHERE nummer = ?").get(nummer) as { id: number } | undefined;
    if (schon) return { id: schon.id, nummer, neu: false };
    const n = db.prepare("SELECT lfd, versendet, verworfen FROM crm_nummern WHERE nummer = ?").get(nummer) as
      | { lfd: number; versendet: number | null; verworfen: number | null }
      | undefined;
    if (!n) throw new Fehler("Diese Nummer hat das CRM hier nicht geholt.", {}, 404);
    if (n.verworfen) throw new Fehler(`${nummer} wurde freigegeben, nicht versendet.`, {}, 409);
    const t = jetzt();
    db.prepare("UPDATE crm_nummern SET versendet = coalesce(versendet, ?) WHERE lfd = ?").run(t, n.lfd);
    const b = {
      nummer,
      jahr: Number("20" + nummer.slice(6, 8)),
      lfd: n.lfd,
      art: "rechnung",
      zahlart: "ueberweisung",
      datum,
      leistungsdatum,
      name: anzeigename(kunde),
      ...kunde,
      positionen: JSON.stringify(positionen),
      betrag,
      bezahlt: null,
      storno_zu: null,
      buchung: null,
      token: token(),
      steuerhinweis: konfig.beleg.hinweis,
      pdf: new Uint8Array(pdf),
      mail: n.versendet ?? t, // das CRM hat sie per Mail verschickt; ein Storno geht dann auch per Mail
    };
    const r = db
      .prepare(
        `INSERT INTO belege (nummer, jahr, lfd, art, zahlart, datum, leistungsdatum, name, ${KUNDE_SPALTEN}, positionen, betrag,
           bezahlt, storno_zu, buchung, token, steuerhinweis, pdf, mail)
         VALUES (:nummer, :jahr, :lfd, :art, :zahlart, :datum, :leistungsdatum, :name, ${KUNDENFELDER.map((f) => ":" + f).join(", ")}, :positionen, :betrag,
           :bezahlt, :storno_zu, :buchung, :token, :steuerhinweis, :pdf, :mail)`,
      )
      .run(b as any);
    return { id: Number(r.lastInsertRowid), nummer, neu: true };
  });
}

/** Nächste laufende Nummer über Portal-Belege und CRM-Nummern. Nur in einer Transaktion aufrufen. */
export function naechsteLfd(): number {
  const max = (
    db.prepare("SELECT max(coalesce((SELECT max(lfd) FROM belege), 0), coalesce((SELECT max(lfd) FROM crm_nummern), 0)) AS n").get() as {
      n: number;
    }
  ).n;
  return Math.max(max, konfig.beleg.start - 1) + 1;
}

export function belegNach(id: number): Beleg | undefined {
  return db.prepare("SELECT * FROM belege WHERE id = ?").get(id) as Beleg | undefined;
}

export function belegNachToken(t: string): Beleg | undefined {
  if (!/^[0-9a-f]{32}$/.test(t)) return undefined;
  const b = db.prepare("SELECT * FROM belege WHERE token = ?").get(t) as Beleg | undefined;
  if (!b || b.datum < jetzt() - konfig.beleg.linkTage * 86400) return undefined;
  return b;
}

export const dateiname = (b: Pick<Beleg, "art" | "nummer" | "datum">) =>
  b.art === "quittung" ? `Quittung-${new Date(b.datum * 1000).toISOString().slice(0, 10)}.pdf` : `${ARTEN[b.art]}-${b.nummer}.pdf`;
export const kundenLink = (b: Pick<Beleg, "token">) => `${konfig.basisUrl}/buchung-api/beleg/?t=${b.token}`;

// --- Listen -------------------------------------------------------------------------

function kurz(b: Beleg) {
  const pos = JSON.parse(b.positionen) as Position[];
  return {
    id: b.id,
    nummer: b.nummer,
    art: ARTEN[b.art],
    zahlart: b.zahlart,
    name: b.name,
    firma: b.firma,
    email: b.email,
    leistung: pos.map((p) => p.text.split("\n")[0]).join(", "),
    betrag: euro(b.betrag),
    datum: tag(b.datum),
    leistungsdatum: tag(b.leistungsdatum),
    offen: b.art === "rechnung" && b.bezahlt === null && b.storniert === null,
    bezahlt: b.bezahlt ? tag(b.bezahlt) : null,
    storniert: b.storniert !== null,
    stornierbar: b.art !== "storno" && b.storniert === null,
    mail: b.mail !== null,
    link_gueltig: b.datum > jetzt() - konfig.beleg.linkTage * 86400,
  };
}

const SPALTEN = "id, nummer, art, zahlart, datum, leistungsdatum, name, firma, email, ort, positionen, betrag, bezahlt, storniert, mail";

const normal = (s: string) =>
  s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/ß/g, "ss").replace(/\s+/g, " ").trim();

/** Ohne Suchtext die letzten 40; sonst alle Wörter müssen in Nummer, Name, Firma, Leistung oder E-Mail stehen. */
export function belegeListe(suche = "") {
  const offene = (db.prepare(`SELECT ${SPALTEN} FROM belege WHERE art = 'rechnung' AND bezahlt IS NULL AND storniert IS NULL ORDER BY id`).all() as Beleg[]).map(kurz);
  const s = normal(suche);
  let liste: Beleg[];
  if (!s) liste = db.prepare(`SELECT ${SPALTEN} FROM belege ORDER BY id DESC LIMIT 40`).all() as Beleg[];
  else {
    const woerter = s.split(" ");
    liste = (db.prepare(`SELECT ${SPALTEN} FROM belege ORDER BY id DESC`).all() as Beleg[])
      .filter((b) => {
        const heu = normal(`${b.nummer} ${b.name} ${b.firma} ${b.email} ${b.ort} ${b.positionen}`);
        return woerter.every((w) => heu.includes(w));
      })
      .slice(0, 100);
  }
  return { offen: offene, belege: liste.map(kurz) };
}

// --- QR-Codes -------------------------------------------------------------------------

/** EPC-QR (GiroCode) Version 002; Verwendungszweck = Rechnungsnummer. */
export function girocodeText(b: Pick<Beleg, "nummer" | "betrag">): string {
  const a = konfig.beleg;
  return ["BCD", "002", "1", "SCT", a.bic, a.inhaber.slice(0, 70), a.iban, `EUR${(b.betrag / 100).toFixed(2)}`, "", "", `Rechnung ${b.nummer}`].join("\n");
}

export const qrSvg = (inhalt: string) => QRCode.toString(inhalt, { type: "svg", errorCorrectionLevel: "M", margin: 2 });

/** Für den Bildschirm: Link aufs Kundenhandy, bei offener Rechnung auch der GiroCode. */
export async function belegQr(id: number) {
  const b = belegNach(id);
  if (!b) throw new Fehler("Diesen Beleg gibt es nicht.");
  const k = kurz(b);
  return {
    beleg: k,
    link: k.link_gueltig ? kundenLink(b) : "",
    link_svg: k.link_gueltig ? await qrSvg(kundenLink(b)) : "",
    giro_svg: k.offen && mitBank(b) ? await qrSvg(girocodeText(b)) : "",
  };
}

// --- PDF ------------------------------------------------------------------------------

const VORLAGE = new URL("../vorlage/beleg.typ", import.meta.url).pathname;
const LOGO = new URL("../vorlage/logo.png", import.meta.url).pathname;
const SCHRIFTEN = new URL("../vorlage/schriften", import.meta.url).pathname;

const pdf = (b: Beleg, original?: Beleg): Uint8Array => setzen(b, original, "pdf")[0];

/** typst: ein PDF oder eine PNG je Seite. */
function setzen(b: Beleg, original: Beleg | undefined, format: "pdf" | "png"): Uint8Array[] {
  const a = konfig.beleg;
  const titel = ARTEN[b.art];
  const pos = JSON.parse(b.positionen) as Position[];
  const bank = mitBank(b);
  const giro = b.art === "rechnung" && bank;
  const satz =
    b.art === "quittung"
      ? `Den Betrag habe ich am ${tag(b.datum)} in bar erhalten.`
      : b.art === "rechnung"
        ? `Bitte überweisen Sie den Betrag ohne Abzug auf ${bank ? "das unten genannte" : "das Ihnen bekannte"} Konto, Verwendungszweck: Rechnung ${b.nummer}.`
        : original!.bezahlt !== null
          ? "Den bereits gezahlten Betrag erstatte ich Ihnen."
          : "";
  const einleitung =
    b.art === "storno"
      ? original!.art === "quittung"
        ? `hiermit storniere ich meine Quittung vom ${tag(original!.datum)}:`
        : `hiermit storniere ich meine ${ARTEN[original!.art]} ${original!.nummer} vom ${tag(original!.datum)}:`
      : b.art === "rechnung"
        ? `für meine Leistungen vom ${tag(b.leistungsdatum)} stelle ich Ihnen in Rechnung:`
        : `für meine Leistungen vom ${tag(b.leistungsdatum)} berechne ich Ihnen:`;
  const fuge = b.art === "storno" ? "" : "s"; // Stornonr., aber Rechnungsnr.
  const angaben: [string, string][] = [
    ...(b.art === "quittung" ? [] : ([[`${titel}${fuge}nr.`, b.nummer]] as [string, string][])),
    [`${titel}${fuge}datum`, tag(b.datum)],
    ["Leistungsdatum", tag(b.leistungsdatum)],
  ];
  const daten_ = {
    titel,
    nummer: b.art === "quittung" ? "" : b.nummer,
    ueberschrift: original ? `Storno zu ${ARTEN[original.art]} ${fuerKunde(original)}` : titel,
    angaben,
    empfaenger: anschriftZeilen(b),
    anrede: briefanrede(b),
    einleitung,
    positionen: pos.map((p, i) => {
      // Zeit mit Stundensatz, Zeit mit Pauschalbetrag oder nur ein Betrag
      return {
        pos: String(i + 1),
        bez: p.text,
        anz: p.anz ?? (p.minuten !== null ? zeitText(p.minuten) : "1"),
        einzel: p.einzel !== undefined ? euro(p.einzel) : p.satz ? euro(p.satz) : p.minuten !== null ? "pauschal" : euro(p.betrag),
        sum: euro(p.betrag),
      };
    }),
    summe_titel: { quittung: "Gesamtbetrag", rechnung: "Rechnungsbetrag", storno: "Stornobetrag" }[b.art] ?? "Gesamtbetrag",
    gesamt: euro(b.betrag),
    satz,
    hinweis: b.steuerhinweis,
    dank: b.art === "storno" ? "" : "Vielen Dank für Ihren Auftrag und die angenehme Zusammenarbeit.",
    giro,
    absender: { name: a.name, zeile: [[a.name, a.zusatz].filter(Boolean).join(" · "), a.strasse, a.ort].join(" · ") },
    fuss: [
      [a.name, a.zusatz, a.strasse, a.ort].filter(Boolean),
      [`Telefon ${a.telefon}`, a.email, a.web, ...(a.steuernummer ? [`Steuernummer ${a.steuernummer}`] : [])],
      bank ? [a.bank, `IBAN ${a.iban.replace(/(.{4})/g, "$1 ").trim()}`, a.bic ? `BIC ${a.bic}` : "", `Kontoinhaber ${a.inhaber}`].filter(Boolean) : [],
    ],
  };
  const ordner = mkdtempSync(join(tmpdir(), "beleg-"));
  try {
    writeFileSync(join(ordner, "beleg.typ"), readFileSync(VORLAGE));
    writeFileSync(join(ordner, "daten.json"), JSON.stringify(daten_));
    writeFileSync(join(ordner, "logo.png"), readFileSync(LOGO));
    if (giro) writeFileSync(join(ordner, "giro.svg"), qrSvgSync(girocodeText(b)));
    const ziel = format === "pdf" ? "beleg.pdf" : "seite-{0p}.png";
    const args = ["compile", "--root", ordner, "--font-path", SCHRIFTEN, join(ordner, "beleg.typ"), join(ordner, ziel)];
    if (format === "png") args.splice(1, 0, "--ppi", "110");
    if (a.schriften) args.splice(1, 0, "--font-path", a.schriften);
    execFileSync(a.typst, args, { timeout: 30_000, stdio: ["ignore", "ignore", "pipe"] });
    if (format === "pdf") return [new Uint8Array(readFileSync(join(ordner, "beleg.pdf")))];
    return readdirSync(ordner).filter((f) => /^seite-\d+\.png$/.test(f)).sort().map((f) => new Uint8Array(readFileSync(join(ordner, f))));
  } catch (e: any) {
    console.error("typst:", e?.stderr?.toString() || e);
    throw new Fehler("Das PDF ließ sich nicht erzeugen.", {}, 500);
  } finally {
    rmSync(ordner, { recursive: true, force: true });
  }
}

// qrcode kann SVG nur asynchron liefern; die Matrix gibt es synchron.
function qrSvgSync(inhalt: string): string {
  const q = QRCode.create(inhalt, { errorCorrectionLevel: "M" });
  const n = q.modules.size;
  const rand = 2;
  let pfad = "";
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.modules.get(y, x)) pfad += `M${x + rand} ${y + rand}h1v1h-1z`;
  const g = n + 2 * rand;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${g} ${g}" shape-rendering="crispEdges"><rect width="${g}" height="${g}" fill="#fff"/><path d="${pfad}" fill="#000"/></svg>`;
}

// --- Mail -----------------------------------------------------------------------------

async function belegMailen(b: Beleg, original?: Beleg): Promise<boolean | null> {
  if (!b.email) return null;
  const a = konfig.beleg;
  const pos = JSON.parse(b.positionen) as Position[];
  const leistung = pos.length === 1 ? pos[0].text.split("\n")[0] : "meine Leistungen";
  const konto = `Kontoinhaber: ${a.inhaber}\nIBAN: ${a.iban.replace(/(.{4})/g, "$1 ").trim()}${a.bic ? `\nBIC: ${a.bic}` : ""}${a.bank ? `\nBank: ${a.bank}` : ""}`;
  const anrede = `${briefanrede(b)}\n\n`;
  const [betreff, inhalt] =
    b.art === "quittung"
      ? [`Ihre Quittung vom ${tag(b.datum)}`, `${anrede}vielen Dank für Ihren Auftrag. Im Anhang finden Sie die Quittung über ${euro(b.betrag)} für ${leistung} am ${tag(b.leistungsdatum)}.\n\n${gruss}\n`]
      : b.art === "rechnung"
        ? [
            `Ihre Rechnung ${b.nummer}`,
            `${anrede}vielen Dank für Ihren Auftrag. Im Anhang finden Sie meine Rechnung über ${euro(b.betrag)} für ${leistung} am ${tag(b.leistungsdatum)}.\n\n` +
              (mitBank(b)
                ? `Bitte überweisen Sie den Betrag an:\n\n${konto}\nVerwendungszweck: Rechnung ${b.nummer}\n\n` +
                  `Am einfachsten geht es mit dem QR-Code auf der Rechnung: in der Banking-App „Foto-Überweisung“ oder „GiroCode“ wählen und scannen.\n\n`
                : `Bitte überweisen Sie den Betrag auf das Ihnen bekannte Konto, Verwendungszweck: Rechnung ${b.nummer}.\n\n`) +
              `${gruss}\n`,
          ]
        : [
            `Korrektur: ${ARTEN[original!.art]} ${fuerKunde(original!)} storniert`,
            `${anrede}in meiner ${ARTEN[original!.art]} ${fuerKunde(original!)} war leider etwas nicht richtig. Ich habe sie storniert, den Storno-Beleg ${b.nummer} finden Sie im Anhang. Falls nötig, bekommen Sie gleich eine neue.\n\n${gruss}\n`,
          ];
  const ok = await sende(b.email, betreff, inhalt, konfig.alex, { name: dateiname(b), typ: "application/pdf", inhalt: b.pdf });
  if (ok) db.prepare("UPDATE belege SET mail = ? WHERE id = ?").run(jetzt(), b.id);
  return ok;
}
