// Google Kalender über ein Dienstkonto, ohne Google-Bibliothek: JWT selbst signieren,
// gegen ein Zugangs-Token tauschen, REST aufrufen (nach Anjas buchung/lib/kalender.php).
//
//  - KALENDER_BELEGT: Kalender, deren belegte Zeiten sperren („nur Verfügbarkeit“ reicht).
//    Einträge auf „Verfügbar“ (Geburtstage, Google-Reservierungsseiten) sperren nicht.
//  - KALENDER_BUCHUNGEN: hier trägt das Dienstkonto die Termine ein („Änderungen vornehmen“).
//    Jeder Eintrag dort sperrt, ganztägige Einträge sperren den ganzen Tag, auch wenn sie
//    in Google auf „Verfügbar“ stehen (Standard bei ganztägigen Terminen) – so trägt Alex
//    Urlaub ein, ohne an die Einstellung denken zu müssen.
//
// KALENDER=test: alles in der Tabelle test_kalender der SQLite-Datei.

import { createSign } from "node:crypto";
import { konfig } from "./konfig.ts";
import { db } from "./db.ts";
import { tagSchluessel } from "./feiertage.ts";

export type Zeitraum = [number, number]; // Unix-Sekunden

export interface Kalender {
  /** belegte Zeiträume und ganz gesperrte Tage ("JJJJ-MM-TT") */
  belegt(von: number, bis: number): Promise<{ zeiten: Zeitraum[]; tage: Set<string> }>;
  eintragen(titel: string, beschreibung: string, beginn: number, ende: number): Promise<string>;
  loeschen(id: string): Promise<void>;
}

const API = "https://www.googleapis.com/calendar/v3";
const iso = (t: number) => new Date(t * 1000).toISOString();
const sek = (s: string) => Math.floor(new Date(s).getTime() / 1000);

/** Tage, die ein ganztägiger Eintrag abdeckt (end.date ist exklusiv) */
function ganzeTage(start: string, ende: string): string[] {
  const tage: string[] = [];
  const [j, m, t] = start.split("-").map(Number);
  for (let d = new Date(j, m - 1, t); tagSchluessel(d) < ende; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)) {
    tage.push(tagSchluessel(d));
  }
  return tage;
}

class GoogleKalender implements Kalender {
  private zugang: { token: string; bis: number } | null = null;

  async belegt(von: number, bis: number) {
    const ids = [...new Set([...konfig.kalenderBelegt, konfig.kalenderBuchungen])];
    const fb = await this.rufe("POST", "/freeBusy", {
      timeMin: iso(von),
      timeMax: iso(bis),
      timeZone: "Europe/Berlin",
      items: ids.map((id) => ({ id })),
    });
    const zeiten: Zeitraum[] = [];
    for (const id of ids) {
      const k = fb.calendars?.[id] ?? {};
      // Lieber nichts anbieten als doppelt buchen.
      if (k.errors?.length) throw new Error(`freeBusy ${id}: ${JSON.stringify(k.errors)}`);
      for (const b of k.busy ?? []) zeiten.push([sek(b.start), sek(b.end)]);
    }

    const tage = new Set<string>();
    let seite: string | undefined;
    do {
      const q = new URLSearchParams({
        timeMin: iso(von),
        timeMax: iso(bis),
        singleEvents: "true",
        maxResults: "2500",
        ...(seite ? { pageToken: seite } : {}),
      });
      const r = await this.rufe("GET", `/calendars/${encodeURIComponent(konfig.kalenderBuchungen)}/events?${q}`);
      for (const e of r.items ?? []) {
        if (e.status === "cancelled" || !e.start?.date) continue;
        for (const t of ganzeTage(e.start.date, e.end.date)) tage.add(t);
      }
      seite = r.nextPageToken;
    } while (seite);
    return { zeiten, tage };
  }

  async eintragen(titel: string, beschreibung: string, beginn: number, ende: number) {
    const e = await this.rufe("POST", `/calendars/${encodeURIComponent(konfig.kalenderBuchungen)}/events`, {
      summary: titel,
      description: beschreibung,
      start: { dateTime: iso(beginn), timeZone: "Europe/Berlin" },
      end: { dateTime: iso(ende), timeZone: "Europe/Berlin" },
      transparency: "opaque",
      reminders: { useDefault: false, overrides: [{ method: "popup", minutes: 10 }] },
    });
    return String(e.id);
  }

  async loeschen(id: string) {
    try {
      await this.rufe("DELETE", `/calendars/${encodeURIComponent(konfig.kalenderBuchungen)}/events/${encodeURIComponent(id)}`);
    } catch (e) {
      // Hat Alex den Eintrag schon selbst gelöscht, ist das Ziel erreicht.
      if (!/HTTP (404|410)/.test(String(e))) throw e;
    }
  }

  private async rufe(methode: string, pfad: string, json?: unknown): Promise<any> {
    const r = await fetch(API + pfad, {
      method: methode,
      headers: {
        Authorization: `Bearer ${await this.token()}`,
        ...(json ? { "Content-Type": "application/json" } : {}),
      },
      body: json ? JSON.stringify(json) : undefined,
      signal: AbortSignal.timeout(15_000),
    });
    const text = await r.text();
    if (!r.ok) throw new Error(`Google ${methode} ${pfad.split("?")[0]}: HTTP ${r.status} ${text.slice(0, 300)}`);
    return text ? JSON.parse(text) : {};
  }

  private async token(): Promise<string> {
    const jetzt = Math.floor(Date.now() / 1000);
    if (this.zugang && this.zugang.bis > jetzt + 60) return this.zugang.token;

    if (!konfig.googleSchluessel) throw new Error("Google-Dienstkonto fehlt (GOOGLE_DIENSTKONTO_B64)");
    const s = JSON.parse(konfig.googleSchluessel);
    const b64 = (x: string | Buffer) => Buffer.from(x).toString("base64url");
    const kopf = b64(JSON.stringify({ alg: "RS256", typ: "JWT" }));
    const inhalt = b64(
      JSON.stringify({
        iss: s.client_email,
        scope: "https://www.googleapis.com/auth/calendar",
        aud: "https://oauth2.googleapis.com/token",
        iat: jetzt,
        exp: jetzt + 3600,
      }),
    );
    const signatur = createSign("RSA-SHA256").update(`${kopf}.${inhalt}`).sign(s.private_key);
    const r = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion: `${kopf}.${inhalt}.${b64(signatur)}`,
      }),
      signal: AbortSignal.timeout(15_000),
    });
    const a: any = await r.json();
    if (!a.access_token) throw new Error("Google-Anmeldung fehlgeschlagen: " + JSON.stringify(a));
    this.zugang = { token: a.access_token, bis: jetzt + Number(a.expires_in) };
    return a.access_token;
  }
}

class TestKalender implements Kalender {
  async belegt(von: number, bis: number) {
    const zeilen = db
      .prepare("SELECT beginn, ende, ganztags FROM test_kalender WHERE ende > ? AND beginn < ?")
      .all(von, bis) as { beginn: number; ende: number; ganztags: number }[];
    const tage = new Set<string>();
    const zeiten: Zeitraum[] = [];
    for (const z of zeilen) {
      if (z.ganztags) tage.add(tagSchluessel(new Date(z.beginn * 1000)));
      else zeiten.push([z.beginn, z.ende]);
    }
    return { zeiten, tage };
  }

  async eintragen(titel: string, beschreibung: string, beginn: number, ende: number) {
    const r = db
      .prepare("INSERT INTO test_kalender (titel, beschreibung, beginn, ende) VALUES (?, ?, ?, ?)")
      .run(titel, beschreibung, beginn, ende);
    return String(r.lastInsertRowid);
  }

  async loeschen(id: string) {
    db.prepare("DELETE FROM test_kalender WHERE id = ?").run(Number(id));
  }
}

export const kalender: Kalender = konfig.kalender === "test" ? new TestKalender() : new GoogleKalender();
