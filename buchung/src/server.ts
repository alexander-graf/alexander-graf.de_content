// HTTP-Schnittstelle für /termin/ und /termin/absagen/. Traefik leitet
// /buchung-api/* hierher und schneidet das Präfix ab. Antwort immer JSON:
// { ok: boolean, meldung?: string, ... }
//
//   GET  /zeiten?typ=erstgespraech   freie Zeiten (Unix-Sekunden)
//   POST /buchen                     { typ, beginn, name, firma, telefon, email, anliegen,
//                                      datenschutz, webseite (Honigtopf), turnstile }
//   GET  /details?t=…                Termin zum Absage-Link
//   POST /absagen                    { t }
//   GET  /details?a=…                Termin zum Absage-Link für Alex (mit Kundendaten)
//   POST /absagen-alex               { a, grund }   ohne Frist, Grund geht an den Kunden
//   GET  /beleg?t=…                  PDF eines Belegs für den Kunden (QR im Portal, befristet)
//   …/portal/*                       Portal für Alex, siehe portal.ts
//   GET  /gesund

import "./zeitzone.ts";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { konfig, daten, termintyp, vorschau } from "./konfig.ts";
import { db, token, telefonNorm, buchungNach, buchungNachAlex, aufraeumen, GEBUCHT, ABGESAGT, type Buchung } from "./db.ts";
import { kalender } from "./kalender.ts";
import { freieZeiten, vergessen } from "./zeiten.ts";
import { mailBestaetigung, mailAbsageKunde, meldeAlex, datumLang, uhrzeit } from "./mail.ts";
import { Fehler, jetzt, nacheinander, bremse, text } from "./werkzeug.ts";
import { portal, absageDurchAlex, portalAufraeumen } from "./portal.ts";
import { belegNachToken, dateiname } from "./belege.ts";
import { crm, crmErlaubt } from "./crm.ts";

async function turnstileGueltig(antwort: string, ip: string): Promise<boolean> {
  if (!konfig.turnstileSecret) return vorschau(); // lokal ohne Schlüssel erlaubt
  try {
    const r = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      body: new URLSearchParams({ secret: konfig.turnstileSecret, response: antwort, remoteip: ip }),
      signal: AbortSignal.timeout(10_000),
    });
    return ((await r.json()) as any).success === true;
  } catch (e) {
    console.error("Turnstile nicht erreichbar:", e);
    return false;
  }
}

// --- Aktionen ----------------------------------------------------------------

async function zeiten(url: URL) {
  const typ = termintyp(url.searchParams.get("typ") ?? "");
  if (!typ) throw new Fehler("Diesen Termin gibt es nicht.");
  return {
    typ: { id: typ.id, name: typ.name, dauer: typ.dauer, beschreibung: typ.beschreibung },
    zeiten: await freieZeiten(typ),
    vorschau: vorschau(),
    turnstile: process.env.TURNSTILE_SITEKEY ?? "",
  };
}

async function buchen(e: Record<string, unknown>, ip: string) {
  // Honigtopf: Bots bekommen ein freundliches „ok“ und sonst nichts.
  if (text(e.webseite, 200) !== "") return {};

  const typ = termintyp(text(e.typ, 50));
  const beginn = Number(e.beginn);
  const name = text(e.name, 100);
  const firma = text(e.firma, 120);
  const telefon = text(e.telefon, 40);
  const email = text(e.email, 200);
  const anliegen = text(e.anliegen, 2000, true);

  if (!typ) throw new Fehler("Bitte wählen Sie einen Termin aus.");
  if (!Number.isInteger(beginn)) throw new Fehler("Bitte wählen Sie eine Uhrzeit aus.");
  if (!name) throw new Fehler("Bitte tragen Sie Ihren Namen ein.");
  if (telefonNorm(telefon).length < 6) throw new Fehler("Bitte tragen Sie eine Telefonnummer ein, unter der ich Sie anrufen kann.");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Fehler("Die E-Mail-Adresse sieht nicht richtig aus. Bitte prüfen Sie sie noch einmal.");
  if (!anliegen) throw new Fehler("Bitte schreiben Sie kurz, worum es geht.");
  if (e.datenschutz !== true) throw new Fehler("Bitte bestätigen Sie, dass Sie die Datenschutzerklärung gelesen haben.");
  bremse(ip, "buchen", 10, "Zu viele Versuche. Bitte rufen Sie mich einfach an: 0179 1577763.");
  if (!(await turnstileGueltig(text(e.turnstile, 4000), ip))) {
    throw new Fehler("Die Sicherheitsprüfung hat nicht geklappt. Bitte laden Sie die Seite neu und versuchen Sie es noch einmal.");
  }

  return nacheinander(async () => {
    const offen = db
      .prepare("SELECT COUNT(*) AS n FROM buchungen WHERE status = ? AND ende > ? AND (lower(email) = lower(?) OR telefon_norm = ?)")
      .get(GEBUCHT, jetzt(), email, telefonNorm(telefon)) as { n: number };
    if (offen.n > 0) {
      throw new Fehler("Sie haben schon einen Termin bei mir. Die Bestätigung mit dem Link zum Absagen ist per Mail gekommen. Für einen weiteren Termin rufen Sie mich bitte an: 0179 1577763.");
    }
    if (!(await freieZeiten(typ, true)).includes(beginn)) {
      throw new Fehler("Diese Zeit ist leider gerade vergeben worden. Bitte suchen Sie sich eine andere aus.", { neu_laden: true });
    }

    const b = {
      token: token(),
      token_alex: token(),
      typ: typ.id,
      typ_name: typ.name,
      dauer: typ.dauer,
      beginn,
      ende: beginn + typ.dauer * 60,
      name,
      firma,
      telefon,
      telefon_norm: telefonNorm(telefon),
      email,
      anliegen,
      status: GEBUCHT,
      erstellt: jetzt(),
    };
    const titel = `${typ.titel_kalender}: ${name}${firma ? ` (${firma})` : ""}`;
    const beschreibung = `Telefon: ${telefon}\nE-Mail: ${email}\n\nWorum geht's:\n${anliegen}\n\nGebucht über alexandergraf.de/termin/`;
    const kalenderId = await kalender.eintragen(titel, beschreibung, b.beginn, b.ende);
    const r = db
      .prepare(
        `INSERT INTO buchungen (token, token_alex, typ, typ_name, dauer, beginn, ende, name, firma, telefon, telefon_norm, email, anliegen, status, erstellt, kalender_id)
         VALUES (:token, :token_alex, :typ, :typ_name, :dauer, :beginn, :ende, :name, :firma, :telefon, :telefon_norm, :email, :anliegen, :status, :erstellt, :kalender_id)`,
      )
      .run({ ...b, kalender_id: kalenderId });
    vergessen();
    const buchung = { ...b, id: Number(r.lastInsertRowid), abgesagt: null, kalender_id: kalenderId, grund: null } as Buchung;

    const mailOk = await mailBestaetigung(buchung, daten().regeln.absage_bis_stunden);
    await meldeAlex(buchung, "gebucht");
    return { datum: datumLang(beginn), uhrzeit: uhrzeit(beginn), mail: mailOk };
  });
}

function absagbar(b: Buchung): boolean {
  return b.status === GEBUCHT && b.beginn - jetzt() >= daten().regeln.absage_bis_stunden * 3600;
}

function details(url: URL) {
  const a = url.searchParams.get("a");
  if (a !== null) return detailsAlex(a);
  const b = buchungNach(url.searchParams.get("t") ?? "");
  if (!b) throw new Fehler("Diesen Link kenne ich nicht (mehr). Vielleicht liegt der Termin schon länger zurück.");
  return {
    status: b.status,
    termin: b.typ_name,
    datum: datumLang(b.beginn),
    uhrzeit: uhrzeit(b.beginn),
    vorbei: b.beginn < jetzt(),
    absagbar: absagbar(b),
    absage_bis_stunden: daten().regeln.absage_bis_stunden,
  };
}

function absagen(e: Record<string, unknown>) {
  return nacheinander(async () => {
    const b = buchungNach(text(e.t, 40));
    if (!b) throw new Fehler("Diesen Link kenne ich nicht (mehr).");
    if (b.status === ABGESAGT) return { status: ABGESAGT, schon: true };
    if (!absagbar(b)) {
      throw new Fehler(`Online absagen geht nur bis ${daten().regeln.absage_bis_stunden} Stunden vor dem Termin. Bitte rufen Sie mich kurz an: 0179 1577763.`);
    }
    if (b.kalender_id) await kalender.loeschen(b.kalender_id);
    db.prepare("UPDATE buchungen SET status = ?, abgesagt = ? WHERE id = ?").run(ABGESAGT, jetzt(), b.id);
    vergessen();
    await mailAbsageKunde(b);
    await meldeAlex(b, "abgesagt");
    return { status: ABGESAGT };
  });
}

// Alex' Link: zeigt alles, was der Kunde eingetragen hat. Absagen ohne Frist.
function detailsAlex(a: string) {
  const b = buchungNachAlex(a);
  if (!b) throw new Fehler("Diesen Link kenne ich nicht (mehr). Vielleicht liegt der Termin schon länger zurück.");
  return {
    alex: true,
    status: b.status,
    termin: b.typ_name,
    datum: datumLang(b.beginn),
    uhrzeit: uhrzeit(b.beginn),
    vorbei: b.beginn < jetzt(),
    absagbar: b.status === GEBUCHT && b.beginn > jetzt(),
    name: b.name,
    firma: b.firma,
    telefon: b.telefon,
    email: b.email,
    anliegen: b.anliegen,
    grund: b.grund ?? "",
  };
}

async function absagenAlex(e: Record<string, unknown>) {
  const b = buchungNachAlex(text(e.a, 40));
  if (!b) throw new Fehler("Diesen Link kenne ich nicht (mehr).");
  return absageDurchAlex(b, e.grund);
}

// --- HTTP --------------------------------------------------------------------

async function lies(req: IncomingMessage, max = 20_000): Promise<Record<string, unknown>> {
  let roh = "";
  for await (const teil of req) {
    roh += teil;
    if (roh.length > max) throw new Fehler("Anfrage zu groß.");
  }
  try {
    const j = JSON.parse(roh || "{}");
    return j && typeof j === "object" ? j : {};
  } catch {
    throw new Fehler("Falsche Anfrage.");
  }
}

function sendeDatei(res: ServerResponse, d: { typ: string; name: string; inhalt: Uint8Array }) {
  res.writeHead(200, {
    "Content-Type": d.typ,
    "Content-Disposition": `inline; filename="${d.name}"`,
    "Cache-Control": "private, no-store",
    "X-Robots-Tag": "noindex",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(d.inhalt);
}

function antworte(res: ServerResponse, status: number, inhalt: Record<string, unknown>, cookie?: string) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Robots-Tag": "noindex",
    ...(cookie ? { "Set-Cookie": cookie } : {}),
  });
  res.end(JSON.stringify(inhalt));
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://x");
  const pfad = url.pathname.replace(/^\/buchung-api/, "").replace(/\/$/, "") || "/";
  const ip = String(req.headers["x-forwarded-for"] ?? req.socket.remoteAddress ?? "").split(",")[0].trim();
  const post = req.method === "POST";
  try {
    if (pfad.startsWith("/portal/")) {
      const p = await portal(pfad, post, req, () => lies(req), ip);
      if (!p) return antworte(res, 404, { ok: false, meldung: "Unbekannte Adresse." });
      if (p.datei) return sendeDatei(res, p.datei);
      return antworte(res, 200, { ok: true, ...p.ergebnis }, p.cookie);
    }
    if (pfad.startsWith("/crm/")) {
      const c = crmErlaubt(req) ? await crm(pfad, post, () => lies(req, pfad === "/crm/archiv" ? 8_000_000 : 20_000)) : null;
      if (!c) return antworte(res, 404, { ok: false, meldung: "Unbekannte Adresse." });
      return antworte(res, 200, { ok: true, ...c });
    }
    if (pfad === "/beleg" && !post) {
      const b = belegNachToken(url.searchParams.get("t") ?? "");
      if (!b) {
        res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8", "X-Robots-Tag": "noindex" });
        return res.end("Diesen Beleg gibt es unter diesem Link nicht (mehr). Bitte fragen Sie bei Alexander Graf nach: 0179 1577763.");
      }
      return sendeDatei(res, { typ: "application/pdf", name: dateiname(b), inhalt: b.pdf });
    }
    let ergebnis: Record<string, unknown>;
    if (pfad === "/gesund") ergebnis = {};
    else if (pfad === "/zeiten" && !post) ergebnis = await zeiten(url);
    else if (pfad === "/details" && !post) ergebnis = details(url);
    else if (pfad === "/buchen" && post) ergebnis = await buchen(await lies(req), ip);
    else if (pfad === "/absagen" && post) ergebnis = await absagen(await lies(req));
    else if (pfad === "/absagen-alex" && post) ergebnis = await absagenAlex(await lies(req));
    else return antworte(res, 404, { ok: false, meldung: "Unbekannte Adresse." });
    antworte(res, 200, { ok: true, ...ergebnis });
  } catch (e) {
    if (e instanceof Fehler) return antworte(res, e.status, { ok: false, meldung: e.message, ...e.mehr });
    console.error(`${req.method} ${pfad}:`, e);
    antworte(res, 500, {
      ok: false,
      meldung: "Da ist gerade etwas schiefgegangen. Bitte versuchen Sie es später noch einmal oder rufen Sie mich an: 0179 1577763.",
    });
  }
});

server.listen(konfig.port, () => {
  console.log(`Buchung läuft auf Port ${konfig.port}, Kalender: ${konfig.kalender}${konfig.mailOrdner ? `, Mails nach ${konfig.mailOrdner}` : ""}`);
});

function putzen() {
  const n = aufraeumen(daten().regeln.loeschen_nach_tagen);
  if (n) console.log(`${n} alte Buchung(en) gelöscht`);
  portalAufraeumen();
}
putzen();
setInterval(putzen, 3600_000).unref();

for (const s of ["SIGTERM", "SIGINT"] as const) process.on(s, () => server.close(() => process.exit(0)));
