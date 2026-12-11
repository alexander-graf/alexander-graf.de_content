// SQLite (node:sqlite, ohne Zusatzpaket). Die Buchungen, dazu Passkeys und Sitzungen
// fürs Portal. Buchungen werden <loeschen_nach_tagen> nach dem Termin gelöscht (aufraeumen()).

import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { randomBytes } from "node:crypto";
import { konfig } from "./konfig.ts";

export const GEBUCHT = "gebucht";
export const ABGESAGT = "abgesagt";

export type Buchung = {
  id: number;
  token: string;
  typ: string;
  typ_name: string;
  dauer: number;
  beginn: number; // Unix-Sekunden
  ende: number;
  name: string;
  firma: string;
  telefon: string;
  telefon_norm: string;
  email: string;
  anliegen: string;
  status: string;
  erstellt: number;
  abgesagt: number | null;
  kalender_id: string | null;
  token_alex: string | null;
  grund: string | null;
};

mkdirSync(dirname(konfig.datenbank), { recursive: true });
export const db = new DatabaseSync(konfig.datenbank);
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA busy_timeout = 5000;
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS buchungen (
    id INTEGER PRIMARY KEY,
    token TEXT NOT NULL UNIQUE,      -- steht im Absage-Link des Kunden
    typ TEXT NOT NULL,
    typ_name TEXT NOT NULL,
    dauer INTEGER NOT NULL,
    beginn INTEGER NOT NULL,
    ende INTEGER NOT NULL,
    name TEXT NOT NULL,
    firma TEXT NOT NULL DEFAULT '',
    telefon TEXT NOT NULL,
    telefon_norm TEXT NOT NULL,      -- nur Ziffern, 0049/+49 → 0; für „ein offener Termin“
    email TEXT NOT NULL,
    anliegen TEXT NOT NULL,
    status TEXT NOT NULL,
    erstellt INTEGER NOT NULL,
    abgesagt INTEGER,
    kalender_id TEXT,
    token_alex TEXT UNIQUE,          -- steht im Absage-Link für Alex (Telegram, Mail)
    grund TEXT                       -- warum Alex abgesagt hat (ging an den Kunden)
  );
  CREATE INDEX IF NOT EXISTS buchungen_zeit ON buchungen (status, beginn);
  -- Portal (/portal/): Passkeys und angemeldete Geräte. Bleiben beim Aufräumen stehen.
  CREATE TABLE IF NOT EXISTS passkeys (
    id INTEGER PRIMARY KEY,
    credential TEXT NOT NULL UNIQUE, -- Credential-ID, base64url
    schluessel TEXT NOT NULL,        -- öffentlicher Schlüssel, PEM
    zaehler INTEGER NOT NULL DEFAULT 0,
    name TEXT NOT NULL DEFAULT '',   -- z. B. „Handy“, beim Einrichten vergeben
    erstellt INTEGER NOT NULL,
    zuletzt INTEGER
  );
  CREATE TABLE IF NOT EXISTS portal_sitzungen (
    hash TEXT PRIMARY KEY,           -- SHA-256 des Cookies, das Cookie selbst steht nirgends
    passkey INTEGER NOT NULL REFERENCES passkeys (id) ON DELETE CASCADE,
    seit INTEGER NOT NULL,
    aktiv INTEGER NOT NULL
  );
  -- Nur für KALENDER=test: ersetzt den Google Kalender
  CREATE TABLE IF NOT EXISTS test_kalender (
    id INTEGER PRIMARY KEY, titel TEXT, beschreibung TEXT, beginn INTEGER, ende INTEGER, ganztags INTEGER DEFAULT 0
  );
`);

// Ältere Datenbanken bekommen die Spalten nachgezogen.
const spalten = new Set((db.prepare("PRAGMA table_info(buchungen)").all() as { name: string }[]).map((s) => s.name));
if (!spalten.has("token_alex")) {
  db.exec("ALTER TABLE buchungen ADD COLUMN token_alex TEXT");
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS buchungen_token_alex ON buchungen (token_alex)");
}
if (!spalten.has("grund")) db.exec("ALTER TABLE buchungen ADD COLUMN grund TEXT");

export function token(): string {
  return randomBytes(16).toString("hex");
}

export function telefonNorm(t: string): string {
  let z = t.replace(/[^\d+]/g, "");
  if (z.startsWith("+")) z = "00" + z.slice(1);
  if (z.startsWith("0049")) z = "0" + z.slice(4);
  return z.replace(/\D/g, "");
}

export function buchungNach(t: string): Buchung | undefined {
  if (!/^[0-9a-f]{32}$/.test(t)) return undefined;
  return db.prepare("SELECT * FROM buchungen WHERE token = ?").get(t) as Buchung | undefined;
}

export function buchungNachAlex(t: string): Buchung | undefined {
  if (!/^[0-9a-f]{32}$/.test(t)) return undefined;
  return db.prepare("SELECT * FROM buchungen WHERE token_alex = ?").get(t) as Buchung | undefined;
}

export function aufraeumen(tage: number): number {
  const grenze = Math.floor(Date.now() / 1000) - tage * 86400;
  const r = db.prepare("DELETE FROM buchungen WHERE ende < ?").run(grenze);
  db.prepare("DELETE FROM test_kalender WHERE ende < ?").run(grenze);
  return Number(r.changes);
}
