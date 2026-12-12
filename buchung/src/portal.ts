// Portal für Alex (/portal/): Anmeldung per Passkey, Termine ansehen und absagen.
// Alle Adressen liegen unter /buchung-api/portal/…, das Cookie gilt nur dort.
//
//   GET  /portal/status                angemeldet? eingerichtet?
//   POST /portal/einrichten-start      { schluessel? }   Challenge für einen neuen Passkey
//   POST /portal/einrichten            { schluessel?, name, id, clientDataJSON, authenticatorData, publicKey, algorithm }
//   POST /portal/anmelden-start        Challenge
//   POST /portal/anmelden              { id, clientDataJSON, authenticatorData, signature }
//   POST /portal/abmelden
//   GET  /portal/termine               kommende und vergangene (so weit noch gespeichert)
//   POST /portal/absagen               { id, grund }
//   POST /portal/loeschen              { id }   abgesagten Termin aus der Liste löschen
//   GET  /portal/geraete               eingerichtete Passkeys
//   POST /portal/geraet-loeschen       { id }
//   Abrechnen (belege.ts):
//   GET  /portal/abrechnen             Termine ohne Beleg, frühere Kunden, Stundensatz
//   POST /portal/beleg                 { zahlart, bank?, anrede, vorname, nachname, firma, strasse, plz, ort, land, email, telefon, leistungsdatum, positionen, termin?, mautic? }
//   POST /portal/beleg-vorschau        wie /portal/beleg, liefert { seiten: [PNG als data-URL], nummer }, speichert nichts
//   POST /portal/ohne-beleg            { id }   Termin ohne Beleg aus der Liste nehmen
//   GET  /portal/belege?suche=…        offene Rechnungen + letzte bzw. gefundene Belege
//   GET  /portal/beleg-qr?id=…         QR-Codes (Kundenlink, GiroCode) als SVG
//   GET  /portal/beleg-pdf?id=…        das PDF
//   POST /portal/storno                { id }
//   POST /portal/bezahlt               { id, bezahlt }
//
// Den ersten Passkey legt der Einrichtungslink an (PORTAL_EINRICHTEN), weitere Geräte
// nur aus einer angemeldeten Sitzung. POST nur mit Kopf „X-Portal: 1“: den setzt nur
// fetch() aus der Portalseite, ein fremdes Formular kann es nicht (CORS).

import type { IncomingMessage } from "node:http";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { konfig, daten } from "./konfig.ts";
import { db, GEBUCHT, ABGESAGT, type Buchung } from "./db.ts";
import { kalender } from "./kalender.ts";
import { vergessen } from "./zeiten.ts";
import { mailAusfallKunde, meldeAlex, datumLang, uhrzeit } from "./mail.ts";
import { Fehler, jetzt, nacheinander, bremse, text } from "./werkzeug.ts";
import { kundenMitMautic, mauticAbgleich } from "./mautic.ts";
import { termineOffen, kunden, belegAnlegen, belegVorschau, ohneBeleg, belegeListe, belegQr, belegNach, belegStornieren, belegBezahlt,
  belegeZuBuchungen, absenderFehlt, dateiname, euro } from "./belege.ts";
import { PasskeyFehler, neueChallenge, herkunftAus, pruefeRegistrierung, pruefeAnmeldung, b64u } from "./passkey.ts";

const LEERLAUF = 7 * 86400; // nach 7 Tagen ohne Aufruf abgemeldet
const HOECHSTENS = 30 * 86400; // spätestens nach 30 Tagen neu anmelden
const COOKIE = "portal";
const COOKIE_PFAD = "/buchung-api/portal/";

const herkunft = () => herkunftAus(konfig.basisUrl);
const sicher = () => konfig.basisUrl.startsWith("https://");
const hash = (s: string) => createHash("sha256").update(s).digest("hex");

export type PortalAntwort = {
  ergebnis: Record<string, unknown>;
  cookie?: string;
  datei?: { typ: string; name: string; inhalt: Uint8Array };
};

// --- Absage durch Alex (auch vom Link aus Telegram/Mail benutzt) ------------------

export function absageDurchAlex(b: Buchung, grundRoh: unknown) {
  return nacheinander(async () => {
    // frisch lesen: zwischen Anzeige und Klick kann sich etwas geändert haben
    const aktuell = db.prepare("SELECT * FROM buchungen WHERE id = ?").get(b.id) as Buchung | undefined;
    if (!aktuell) throw new Fehler("Diesen Termin gibt es nicht mehr.");
    if (aktuell.status === ABGESAGT) return { status: ABGESAGT, schon: true };
    if (aktuell.beginn <= jetzt()) throw new Fehler("Der Termin hat schon angefangen oder ist vorbei.");
    const grund = text(grundRoh, 1000, true);
    if (aktuell.kalender_id) await kalender.loeschen(aktuell.kalender_id);
    db.prepare("UPDATE buchungen SET status = ?, abgesagt = ?, grund = ? WHERE id = ?").run(ABGESAGT, jetzt(), grund, aktuell.id);
    vergessen();
    const mail = await mailAusfallKunde(aktuell, grund);
    await meldeAlex({ ...aktuell, grund }, "abgesagt_alex");
    return { status: ABGESAGT, mail };
  });
}

// --- Sitzung -----------------------------------------------------------------------

function cookieWert(req: IncomingMessage): string {
  for (const teil of String(req.headers.cookie ?? "").split(";")) {
    const [k, ...v] = teil.trim().split("=");
    if (k === COOKIE) return v.join("=");
  }
  return "";
}

function setzeCookie(wert: string, sekunden: number): string {
  return `${COOKIE}=${wert}; Path=${COOKIE_PFAD}; Max-Age=${sekunden}; HttpOnly; SameSite=Strict${sicher() ? "; Secure" : ""}`;
}

function angemeldet(req: IncomingMessage): number | null {
  const c = cookieWert(req);
  if (!/^[A-Za-z0-9_-]{43}$/.test(c)) return null;
  const s = db.prepare("SELECT * FROM portal_sitzungen WHERE hash = ?").get(hash(c)) as
    | { hash: string; passkey: number; seit: number; aktiv: number }
    | undefined;
  if (!s) return null;
  const t = jetzt();
  if (t - s.aktiv > LEERLAUF || t - s.seit > HOECHSTENS) {
    db.prepare("DELETE FROM portal_sitzungen WHERE hash = ?").run(s.hash);
    return null;
  }
  if (t - s.aktiv > 60) db.prepare("UPDATE portal_sitzungen SET aktiv = ? WHERE hash = ?").run(t, s.hash);
  return s.passkey;
}

function neueSitzung(passkey: number): string {
  const c = b64u(randomBytes(32));
  db.prepare("INSERT INTO portal_sitzungen (hash, passkey, seit, aktiv) VALUES (?, ?, ?, ?)").run(hash(c), passkey, jetzt(), jetzt());
  return setzeCookie(c, HOECHSTENS);
}

function nurAngemeldet(req: IncomingMessage): number {
  const p = angemeldet(req);
  if (p === null) throw new Fehler("Bitte melde dich an.", { abgemeldet: true }, 401);
  return p;
}

const anzahlPasskeys = () => (db.prepare("SELECT COUNT(*) AS n FROM passkeys").get() as { n: number }).n;

function schluesselStimmt(s: unknown): boolean {
  const soll = konfig.portalEinrichten;
  const ist = typeof s === "string" ? s : "";
  if (soll.length < 20 || ist.length !== soll.length) return false;
  return timingSafeEqual(Buffer.from(ist), Buffer.from(soll));
}

// Neuer Passkey: angemeldet (weiteres Gerät) oder per Einrichtungslink, solange es keinen gibt.
function einrichtenErlaubt(req: IncomingMessage, e: Record<string, unknown>, ip: string): void {
  if (angemeldet(req) !== null) return;
  bremse(ip, "einrichten", 10, "Zu viele Versuche. Bitte in einer Stunde noch einmal.");
  if (!schluesselStimmt(e.schluessel)) throw new Fehler("Dieser Einrichtungslink stimmt nicht.", {}, 403);
  if (anzahlPasskeys() > 0) {
    throw new Fehler("Das Portal ist schon eingerichtet. Ein weiteres Gerät fügst du im Portal unter „Geräte“ hinzu.", {}, 403);
  }
}

// --- Termine -------------------------------------------------------------------

function termine() {
  const zeilen = db.prepare("SELECT * FROM buchungen ORDER BY beginn").all() as Buchung[];
  const t = jetzt();
  const belege = belegeZuBuchungen();
  return {
    jetzt: t,
    loeschen_nach_tagen: daten().regeln.loeschen_nach_tagen,
    termine: zeilen.map((b) => ({
      id: b.id,
      status: b.status,
      termin: b.typ_name,
      beginn: b.beginn,
      ende: b.ende,
      datum: datumLang(b.beginn),
      uhrzeit: uhrzeit(b.beginn),
      name: b.name,
      firma: b.firma,
      telefon: b.telefon,
      email: b.email,
      anliegen: b.anliegen,
      grund: b.grund ?? "",
      erstellt: b.erstellt,
      abgesagt: b.abgesagt,
      absagbar: b.status === GEBUCHT && b.beginn > t,
      loeschbar: b.status === ABGESAGT,
      beleg: belege.get(b.token) ?? null,
    })),
  };
}

function geraete(eigener: number) {
  const z = db.prepare("SELECT id, name, erstellt, zuletzt FROM passkeys ORDER BY id").all() as Record<string, unknown>[];
  return { geraete: z.map((g) => ({ ...g, dieses: g.id === eigener })) };
}

// --- Verteiler -------------------------------------------------------------------

export async function portal(
  pfad: string,
  post: boolean,
  req: IncomingMessage,
  lies: () => Promise<Record<string, unknown>>,
  ip: string,
): Promise<PortalAntwort | null> {
  if (post && req.headers["x-portal"] !== "1") throw new Fehler("Falsche Anfrage.", {}, 403);
  try {
    return await verteile(pfad, post, req, lies, ip);
  } catch (e) {
    if (e instanceof PasskeyFehler) throw new Fehler(e.message, {}, 403);
    throw e;
  }
}

async function verteile(
  pfad: string,
  post: boolean,
  req: IncomingMessage,
  lies: () => Promise<Record<string, unknown>>,
  ip: string,
): Promise<PortalAntwort | null> {
  const ich = () => nurAngemeldet(req);
  const frage = new URL(req.url ?? "/", "http://x").searchParams;

  if (pfad === "/portal/status" && !post) {
    return { ergebnis: { angemeldet: angemeldet(req) !== null, eingerichtet: anzahlPasskeys() > 0 } };
  }

  if (pfad === "/portal/einrichten-start" && post) {
    einrichtenErlaubt(req, await lies(), ip);
    const h = herkunft();
    return {
      ergebnis: {
        challenge: neueChallenge("registrieren"),
        rpId: h.rpId,
        rpName: "Portal alexandergraf.de",
        // Es gibt nur einen Benutzer; feste ID, damit ein neuer Passkey auf demselben
        // Gerät (bzw. im selben Passwortmanager) den alten ersetzt statt danebenzuliegen.
        userId: b64u(createHash("sha256").update(`alex@${h.rpId}`).digest()),
        vorhanden: (db.prepare("SELECT credential FROM passkeys").all() as { credential: string }[]).map((p) => p.credential),
      },
    };
  }

  if (pfad === "/portal/einrichten" && post) {
    const e = await lies();
    einrichtenErlaubt(req, e, ip);
    const p = pruefeRegistrierung(e, herkunft());
    const name = text(e.name, 60) || "Gerät";
    const { id } = db
      .prepare(
        `INSERT INTO passkeys (credential, schluessel, zaehler, name, erstellt) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (credential) DO UPDATE SET schluessel = excluded.schluessel, zaehler = excluded.zaehler, name = excluded.name
         RETURNING id`,
      )
      .get(p.credential, p.schluessel, p.zaehler, name, jetzt()) as { id: number };
    // Erstes Gerät: gleich angemeldet. Weiteres Gerät: die bestehende Sitzung bleibt.
    return angemeldet(req) !== null ? { ergebnis: {} } : { ergebnis: {}, cookie: neueSitzung(id) };
  }

  if (pfad === "/portal/anmelden-start" && post) {
    bremse(ip, "anmelden", 60, "Zu viele Versuche. Bitte in einer Stunde noch einmal.");
    return { ergebnis: { challenge: neueChallenge("anmelden"), rpId: herkunft().rpId } };
  }

  if (pfad === "/portal/anmelden" && post) {
    const e = await lies();
    const p = db.prepare("SELECT * FROM passkeys WHERE credential = ?").get(text(e.id, 2000)) as
      | { id: number; schluessel: string; zaehler: number }
      | undefined;
    if (!p) throw new Fehler("Diesen Passkey kennt das Portal nicht (mehr).", {}, 403);
    const zaehler = pruefeAnmeldung(e, p, herkunft());
    db.prepare("UPDATE passkeys SET zaehler = ?, zuletzt = ? WHERE id = ?").run(zaehler, jetzt(), p.id);
    return { ergebnis: {}, cookie: neueSitzung(p.id) };
  }

  if (pfad === "/portal/abmelden" && post) {
    const c = cookieWert(req);
    if (c) db.prepare("DELETE FROM portal_sitzungen WHERE hash = ?").run(hash(c));
    return { ergebnis: {}, cookie: setzeCookie("", 0) };
  }

  if (pfad === "/portal/termine" && !post) {
    ich();
    return { ergebnis: termine() };
  }

  if (pfad === "/portal/absagen" && post) {
    ich();
    const e = await lies();
    const b = db.prepare("SELECT * FROM buchungen WHERE id = ?").get(Number(e.id)) as Buchung | undefined;
    if (!b) throw new Fehler("Diesen Termin gibt es nicht (mehr).");
    return { ergebnis: await absageDurchAlex(b, e.grund) };
  }

  if (pfad === "/portal/loeschen" && post) {
    ich();
    const id = Number((await lies()).id);
    const r = db.prepare("DELETE FROM buchungen WHERE id = ? AND status = ?").run(id, ABGESAGT);
    if (!r.changes) throw new Fehler("Nur abgesagte Termine lassen sich löschen.");
    return { ergebnis: termine() };
  }

  // --- Abrechnen ---
  if (pfad === "/portal/abrechnen" && !post) {
    ich();
    return {
      ergebnis: {
        termine: termineOffen(),
        ...(await kundenMitMautic(kunden())),
        stundensatz: konfig.beleg.stundensatz,
        stundensatz_text: konfig.beleg.stundensatz ? euro(konfig.beleg.stundensatz) : "",
        // Klappbox: satz null = allgemeiner Stundensatz
        leistungen: konfig.beleg.leistungen.map((l) => ({ ...l, satz: l.zeit ? (l.satz ?? konfig.beleg.stundensatz) : null })),
        bank: konfig.beleg.iban !== "",
        absender_fehlt: absenderFehlt(),
      },
    };
  }

  if (pfad === "/portal/beleg" && post) {
    ich();
    const e = await lies();
    const r = await belegAnlegen(e);
    const m = await mauticAbgleich(r.beleg, e.mautic);
    return { ergebnis: { mail: r.mail, ...m, ...(await belegQr(r.beleg.id)) } };
  }

  if (pfad === "/portal/beleg-vorschau" && post) {
    ich();
    return { ergebnis: belegVorschau(await lies()) };
  }

  if (pfad === "/portal/ohne-beleg" && post) {
    ich();
    ohneBeleg(Number((await lies()).id));
    return { ergebnis: {} };
  }

  if (pfad === "/portal/belege" && !post) {
    ich();
    return { ergebnis: belegeListe(frage.get("suche") ?? "") };
  }

  if (pfad === "/portal/beleg-qr" && !post) {
    ich();
    return { ergebnis: await belegQr(Number(frage.get("id"))) };
  }

  if (pfad === "/portal/beleg-pdf" && !post) {
    ich();
    const b = belegNach(Number(frage.get("id")));
    if (!b) throw new Fehler("Diesen Beleg gibt es nicht.", {}, 404);
    return { ergebnis: {}, datei: { typ: "application/pdf", name: dateiname(b), inhalt: b.pdf } };
  }

  if (pfad === "/portal/storno" && post) {
    ich();
    const r = await belegStornieren(Number((await lies()).id));
    return { ergebnis: { mail: r.mail, nummer: r.beleg.nummer } };
  }

  if (pfad === "/portal/bezahlt" && post) {
    ich();
    const e = await lies();
    belegBezahlt(Number(e.id), e.bezahlt !== false);
    return { ergebnis: {} };
  }

  if (pfad === "/portal/geraete" && !post) {
    return { ergebnis: geraete(ich()) };
  }

  if (pfad === "/portal/geraet-loeschen" && post) {
    const eigener = ich();
    const id = Number((await lies()).id);
    if (id === eigener) throw new Fehler("Das Gerät, mit dem du gerade angemeldet bist, kannst du hier nicht entfernen.");
    const r = db.prepare("DELETE FROM passkeys WHERE id = ?").run(id); // Sitzungen fallen mit weg (CASCADE)
    if (!r.changes) throw new Fehler("Dieses Gerät gibt es nicht (mehr).");
    return { ergebnis: geraete(eigener) };
  }

  return null;
}

export function portalAufraeumen(): void {
  const t = jetzt();
  db.prepare("DELETE FROM portal_sitzungen WHERE aktiv < ? OR seit < ?").run(t - LEERLAUF, t - HOECHSTENS);
}
