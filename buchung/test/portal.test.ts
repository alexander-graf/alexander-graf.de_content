// Portal: Passkey-Prüfung und Abläufe gegen den echten Server (KALENDER=test).
// Ein simuliertes Gerät erzeugt Schlüssel und Signaturen so, wie es ein Browser täte.
//   npm test

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync, readdirSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from "node:crypto";
import { DatabaseSync } from "node:sqlite";

const PORT = 18000 + Math.floor(Math.random() * 1000);
const BASIS = `http://localhost:${PORT}`;
const SCHLUESSEL = "einrichten-test-0123456789abcdef";
const ordner = mkdtempSync(join(tmpdir(), "portal-test-"));
let server: ChildProcess;

const sha = (b: Buffer | string) => createHash("sha256").update(b).digest();
const b64u = (b: Buffer) => b.toString("base64url");

class Geraet {
  schluessel: { privateKey: KeyObject; publicKey: KeyObject };
  id = randomBytes(16);
  zaehler = 0;
  origin: string;
  rpId: string;
  flags: number;
  constructor(origin = BASIS, rpId = "localhost", flags = 0x05) {
    this.origin = origin;
    this.rpId = rpId;
    this.flags = flags;
    this.schluessel = generateKeyPairSync("ec", { namedCurve: "P-256" });
  }
  private kopf(extra: number) {
    const z = Buffer.alloc(4);
    z.writeUInt32BE(this.zaehler);
    return Buffer.concat([sha(this.rpId), Buffer.from([this.flags | extra]), z]);
  }
  registriere(challenge: string) {
    const laenge = Buffer.alloc(2);
    laenge.writeUInt16BE(this.id.length);
    const ad = Buffer.concat([this.kopf(0x40), Buffer.alloc(16), laenge, this.id, Buffer.from([0xa0])]);
    const cd = Buffer.from(JSON.stringify({ type: "webauthn.create", challenge, origin: this.origin }));
    return {
      id: b64u(this.id),
      clientDataJSON: b64u(cd),
      authenticatorData: b64u(ad),
      publicKey: b64u(this.schluessel.publicKey.export({ format: "der", type: "spki" })),
      algorithm: -7,
    };
  }
  melde(challenge: string) {
    const ad = this.kopf(0);
    const cd = Buffer.from(JSON.stringify({ type: "webauthn.get", challenge, origin: this.origin }));
    const sig = sign("sha256", Buffer.concat([ad, sha(cd)]), this.schluessel.privateKey);
    return { id: b64u(this.id), clientDataJSON: b64u(cd), authenticatorData: b64u(ad), signature: b64u(sig) };
  }
}

async function api(pfad: string, koerper?: unknown, cookie = "", portalKopf = true) {
  const r = await fetch(`${BASIS}/buchung-api${pfad}`, {
    method: koerper === undefined ? "GET" : "POST",
    headers: {
      "Content-Type": "application/json",
      ...(portalKopf ? { "X-Portal": "1" } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: koerper === undefined ? undefined : JSON.stringify(koerper),
  });
  const setCookie = r.headers.get("set-cookie") ?? "";
  return { status: r.status, j: (await r.json()) as any, cookie: setCookie.split(";")[0], setCookie };
}

async function einrichten(g: Geraet, cookie = "", schluessel: string | undefined = SCHLUESSEL) {
  const s = await api("/portal/einrichten-start", { schluessel }, cookie);
  if (!s.j.ok) return s;
  return api("/portal/einrichten", { schluessel, name: "Test", ...g.registriere(s.j.challenge) }, cookie);
}

async function anmelden(g: Geraet) {
  const s = await api("/portal/anmelden-start", {});
  return api("/portal/anmelden", g.melde(s.j.challenge));
}

const CRM = "crm-testschluessel-0123456789abcdef";

before(async () => {
  server = spawn(process.execPath, ["src/server.ts"], {
    cwd: new URL("..", import.meta.url).pathname,
    env: {
      ...process.env,
      PORT: String(PORT),
      KALENDER: "test",
      DATENBANK: join(ordner, "b.sqlite"),
      MAIL_ORDNER: join(ordner, "mails"),
      BASIS_URL: BASIS,
      PORTAL_EINRICHTEN: SCHLUESSEL,
      TELEGRAM_TOKEN: "",
      BELEG_STRASSE: "Teststraße 1",
      BELEG_ORT: "12345 Testort",
      BELEG_IBAN: "DE02 1203 0000 0000 2020 51",
      BELEG_BIC: "BYLADEM1001",
      BELEG_BANK: "Testbank",
      BELEG_STUNDENSATZ: "60",
      BELEG_START: "42",
      CRM_SCHLUESSEL: CRM,
    },
    stdio: ["ignore", "pipe", "inherit"],
  });
  for (let i = 0; i < 50; i++) {
    try {
      if ((await fetch(`${BASIS}/buchung-api/gesund`)).ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("Server startet nicht");
});

after(() => {
  server.kill();
  rmSync(ordner, { recursive: true, force: true });
});

const handy = new Geraet();
let sitzung = "";

test("ohne Passkey: nicht eingerichtet, Termine gesperrt", async () => {
  const s = await api("/portal/status");
  assert.equal(s.j.eingerichtet, false);
  assert.equal(s.j.angemeldet, false);
  assert.equal((await api("/portal/termine")).status, 401);
});

test("falscher Einrichtungsschlüssel wird abgelehnt", async () => {
  const r = await einrichten(new Geraet(), "", "falsch-falsch-falsch-falsch-falsch!");
  assert.equal(r.status, 403);
});

test("POST ohne X-Portal-Kopf wird abgelehnt", async () => {
  const r = await api("/portal/anmelden-start", {}, "", false);
  assert.equal(r.status, 403);
});

test("Gerät aus fremder Herkunft wird abgelehnt", async () => {
  const r = await einrichten(new Geraet("https://boese.example"));
  assert.equal(r.status, 403);
  assert.match(r.j.meldung, /Falsche Adresse/);
});

test("ohne Benutzerprüfung (UV) wird abgelehnt", async () => {
  const r = await einrichten(new Geraet(BASIS, "localhost", 0x01));
  assert.equal(r.status, 403);
});

test("erster Passkey per Einrichtungslink, danach angemeldet", async () => {
  const r = await einrichten(handy);
  assert.equal(r.j.ok, true, r.j.meldung);
  assert.match(r.setCookie, /HttpOnly/);
  assert.match(r.setCookie, /SameSite=Strict/);
  assert.match(r.setCookie, /Path=\/buchung-api\/portal\//);
  sitzung = r.cookie;
  const s = await api("/portal/status", undefined, sitzung);
  assert.equal(s.j.angemeldet, true);
  assert.equal(s.j.eingerichtet, true);
});

test("Einrichtungslink legt keinen zweiten Passkey an", async () => {
  const r = await einrichten(new Geraet());
  assert.equal(r.status, 403);
  assert.match(r.j.meldung, /schon eingerichtet/);
});

test("Anmelden mit Passkey, Challenge nur einmal gültig", async () => {
  const s = await api("/portal/anmelden-start", {});
  const daten = handy.melde(s.j.challenge);
  const r = await api("/portal/anmelden", daten);
  assert.equal(r.j.ok, true, r.j.meldung);
  assert.ok(r.cookie.startsWith("portal="));
  const nochmal = await api("/portal/anmelden", daten);
  assert.equal(nochmal.status, 403);
});

test("fremder Schlüssel mit bekannter ID wird abgelehnt", async () => {
  const falsch = new Geraet();
  falsch.id = handy.id;
  const r = await anmelden(falsch);
  assert.equal(r.status, 403);
});

test("Zähler darf nicht zurückgehen", async () => {
  const g = new Geraet();
  g.zaehler = 5;
  assert.equal((await einrichten(g, sitzung)).j.ok, true);
  g.zaehler = 6;
  assert.equal((await anmelden(g)).j.ok, true);
  g.zaehler = 6;
  assert.equal((await anmelden(g)).status, 403);
});

test("Termine: Buchung erscheint mit allen Angaben, Absage aus dem Portal", async () => {
  const z = await api("/zeiten?typ=erstgespraech");
  assert.ok(z.j.zeiten.length > 0, "keine freien Zeiten");
  const b = await api("/buchen", {
    typ: "erstgespraech", beginn: z.j.zeiten[0], name: "Erika Muster", firma: "Muster GmbH",
    telefon: "0911 123456", email: "erika@example.org", anliegen: "Backup prüfen\nzweite Zeile", datenschutz: true,
  });
  assert.equal(b.j.ok, true, b.j.meldung);

  const t = await api("/portal/termine", undefined, sitzung);
  assert.equal(t.j.ok, true);
  const termin = t.j.termine.find((x: any) => x.name === "Erika Muster");
  assert.equal(termin.firma, "Muster GmbH");
  assert.equal(termin.anliegen, "Backup prüfen\nzweite Zeile");
  assert.equal(termin.absagbar, true);

  assert.equal((await api("/portal/absagen", { id: termin.id, grund: "krank" })).status, 401);
  const a = await api("/portal/absagen", { id: termin.id, grund: "krank" }, sitzung);
  assert.equal(a.j.ok, true, a.j.meldung);
  const t2 = await api("/portal/termine", undefined, sitzung);
  const nachher = t2.j.termine.find((x: any) => x.id === termin.id);
  assert.equal(nachher.status, "abgesagt");
  assert.equal(nachher.grund, "krank");
});

test("Geräte: Liste, eigenes nicht löschbar, anderes löschen beendet dessen Sitzung", async () => {
  const g = await api("/portal/geraete", undefined, sitzung);
  assert.equal(g.j.geraete.length, 2);
  const eigenes = g.j.geraete.find((x: any) => x.dieses);
  assert.equal((await api("/portal/geraet-loeschen", { id: eigenes.id }, sitzung)).status, 400);

  const zweites = new Geraet();
  assert.equal((await einrichten(zweites, sitzung)).j.ok, true);
  const zweiteSitzung = (await anmelden(zweites)).cookie;
  const liste = (await api("/portal/geraete", undefined, sitzung)).j.geraete;
  const id = liste[liste.length - 1].id;
  assert.equal((await api("/portal/geraet-loeschen", { id }, sitzung)).j.ok, true);
  assert.equal((await api("/portal/termine", undefined, zweiteSitzung)).status, 401);
});

const JAHR = new Date().getFullYear();
const JJ = String(JAHR).slice(2);
const mails = () => (existsSync(join(ordner, "mails")) ? readdirSync(join(ordner, "mails")).map((f) => readFileSync(join(ordner, "mails", f), "utf8")) : []);

test("Abgesagten Termin löschen, danach ist er weg", async () => {
  const t = (await api("/portal/termine", undefined, sitzung)).j.termine;
  const abgesagt = t.find((x: any) => x.status === "abgesagt");
  assert.equal(abgesagt.loeschbar, true);
  const r = await api("/portal/loeschen", { id: abgesagt.id }, sitzung);
  assert.equal(r.j.ok, true, r.j.meldung);
  assert.equal(r.j.termine.some((x: any) => x.id === abgesagt.id), false);
  assert.equal((await api("/portal/loeschen", { id: abgesagt.id }, sitzung)).status, 400);
});

let rechnungId = 0;
test("Rechnung ohne Termin: Stunden × Satz, Nummer, PDF, Mail mit Anhang, GiroCode", async () => {
  const a = await api("/portal/abrechnen", undefined, sitzung);
  assert.equal(a.j.absender_fehlt, null);
  assert.equal(a.j.stundensatz, 6000);
  assert.equal((await api("/portal/beleg", { zahlart: "bar" })).status, 401);
  const vorher = mails().length;
  const r = await api("/portal/beleg", {
    zahlart: "ueberweisung", anrede: "Frau", vorname: "Erika", nachname: "Muster", firma: "Muster GmbH",
    strasse: "Weg 2", plz: "90000", ort: "Nürnberg", land: "Deutschland", telefon: "0911 2",
    email: "erika@example.org", leistungsdatum: `${JAHR}-01-02`,
    positionen: [{ text: "Backup eingerichtet", zeit: "1:30" }, { text: "SSD 1 TB", betrag: "89,90" }],
  }, sitzung);
  assert.equal(r.j.ok, true, r.j.meldung);
  assert.equal(r.j.beleg.nummer, `RE-EM-${JJ}000042`);
  assert.equal(r.j.beleg.betrag, "179,90 €");
  assert.equal(r.j.beleg.offen, true);
  assert.equal(r.j.mail, true);
  assert.match(r.j.giro_svg, /<svg/);
  assert.match(r.j.link, /\/buchung-api\/beleg\/\?t=[0-9a-f]{32}$/);
  rechnungId = r.j.beleg.id;
  const m = mails();
  assert.equal(m.length, vorher + 1);
  const mail = m.find((x) => x.includes(`Rechnung-RE-EM-${JJ}000042.pdf`));
  assert.ok(mail, "Mail mit PDF-Anhang fehlt");
  // Text ist base64; die ersten 24 Zeichen (durch 3 teilbar) stehen kodiert vorn im Teil
  assert.ok(mail.includes(Buffer.from("Sehr geehrte Frau Muster,\n\nvie").toString("base64").slice(0, 32)), "Briefanrede fehlt");

  const pdf = await fetch(`${BASIS}/buchung-api/portal/beleg-pdf/?id=${rechnungId}`, { headers: { Cookie: sitzung } });
  assert.equal(pdf.headers.get("content-type"), "application/pdf");
  assert.equal(Buffer.from(await pdf.arrayBuffer()).subarray(0, 4).toString(), "%PDF");
  assert.equal((await fetch(`${BASIS}/buchung-api/portal/beleg-pdf/?id=${rechnungId}`)).status, 401);

  const kunde = await fetch(r.j.link.replace("http://localhost:" + PORT, BASIS));
  assert.equal(kunde.headers.get("content-type"), "application/pdf");
  assert.equal((await fetch(`${BASIS}/buchung-api/beleg/?t=${"0".repeat(32)}`)).status, 404);
});

test("Rechnung bezahlt, Quittung bar, Storno mit eigener Nummer und Mail", async () => {
  assert.equal((await api("/portal/belege", undefined, sitzung)).j.offen.length, 1);
  assert.equal((await api("/portal/bezahlt", { id: rechnungId }, sitzung)).j.ok, true);
  assert.equal((await api("/portal/belege", undefined, sitzung)).j.offen.length, 0);

  const q = await api("/portal/beleg", {
    zahlart: "bar", vorname: "Max", nachname: "Bar", leistungsdatum: `${JAHR}-01-03`, positionen: [{ text: "Drucker", betrag: "45" }],
  }, sitzung);
  assert.equal(q.j.beleg.nummer, `QU-MB-${JJ}000043`);
  assert.equal(q.j.mail, null);
  assert.equal(q.j.giro_svg, "");

  const vorher = mails().length;
  const s = await api("/portal/storno", { id: rechnungId }, sitzung);
  assert.equal(s.j.ok, true, s.j.meldung);
  assert.equal(s.j.nummer, `ST-EM-${JJ}000044`);
  assert.equal(mails().length, vorher + 1, "Storno-Mail fehlt");
  assert.equal((await api("/portal/storno", { id: rechnungId }, sitzung)).status, 400);

  const l = (await api("/portal/belege?suche=muster%20gmbh", undefined, sitzung)).j.belege;
  assert.equal(l.length, 2);
  assert.equal(l.find((b: any) => b.id === rechnungId).storniert, true);
  assert.equal((await api("/portal/belege?suche=nurnberg", undefined, sitzung)).j.belege.length, 2); // Ort wird durchsucht

  const k = (await api("/portal/abrechnen", undefined, sitzung)).j.kunden;
  const erika = k.find((x: any) => x.nachname === "Muster");
  assert.deepEqual(
    [erika.anrede, erika.vorname, erika.firma, erika.strasse, erika.plz, erika.ort, erika.telefon],
    ["Frau", "Erika", "Muster GmbH", "Weg 2", "90000", "Nürnberg", "0911 2"],
  );
});

test("Fehleingaben werden abgelehnt", async () => {
  const f = (e: any) => api("/portal/beleg", { zahlart: "bar", nachname: "X", leistungsdatum: `${JAHR}-01-03`, ...e }, sitzung);
  assert.equal((await f({ positionen: [] })).status, 400);
  assert.equal((await f({ positionen: [{ text: "a", betrag: "abc" }] })).status, 400);
  assert.equal((await f({ positionen: [{ text: "a", zeit: "x7" }] })).status, 400);
  assert.equal((await f({ positionen: [{ text: "a", betrag: "5" }], leistungsdatum: "2099-01-01" })).status, 400);
  assert.equal((await f({ zahlart: "karte", positionen: [{ text: "a", betrag: "5" }] })).status, 400);
  assert.equal((await f({ nachname: "", positionen: [{ text: "a", betrag: "5" }] })).status, 400); // weder Name noch Firma
  assert.equal((await f({ plz: "9<0>", positionen: [{ text: "a", betrag: "5" }] })).status, 400);
});

test("Termin abrechnen: erscheint unter Abrechnen, danach nicht mehr; kostenlose nie", async () => {
  const db = new DatabaseSync(join(ordner, "b.sqlite"));
  const t = Math.floor(Date.now() / 1000) - 3 * 86400;
  const neu = (typ: string, tok: string) =>
    db.prepare(`INSERT INTO buchungen (token, typ, typ_name, dauer, beginn, ende, name, telefon, telefon_norm, email, anliegen, status, erstellt)
      VALUES (?, ?, 'Vor Ort', 60, ?, ?, 'Paul Vorort', '0911 1', '09111', 'paul@example.org', 'Server', 'gebucht', ?)`).run(tok, typ, t, t + 3600, t);
  neu("vorort", "a".repeat(32));
  neu("erstgespraech", "b".repeat(32));
  db.close();
  const a = (await api("/portal/abrechnen", undefined, sitzung)).j.termine;
  assert.equal(a.length, 1);
  assert.equal(a[0].name, "Paul Vorort");
  assert.deepEqual([a[0].vorname, a[0].nachname, a[0].telefon, a[0].email], ["Paul", "Vorort", "0911 1", "paul@example.org"]);
  const r = await api("/portal/beleg", {
    termin: a[0].id, zahlart: "bar", firma: "Vorort KG", leistungsdatum: `${JAHR}-01-04`, positionen: [{ text: "Server", zeit: "45m" }],
  }, sitzung);
  assert.equal(r.j.beleg.betrag, "45,00 €");
  assert.match(r.j.beleg.nummer, /^QU-KD-/); // nur Firma: Initialen KD wie im CRM
  assert.equal((await api("/portal/abrechnen", undefined, sitzung)).j.termine.length, 0);
  assert.equal((await api("/portal/beleg", { termin: a[0].id, zahlart: "bar", nachname: "P", leistungsdatum: `${JAHR}-01-04`, positionen: [{ text: "x", betrag: "1" }] }, sitzung)).status, 400);
  const termine = (await api("/portal/termine", undefined, sitzung)).j.termine;
  assert.equal(termine.find((x: any) => x.id === a[0].id).beleg, r.j.beleg.nummer);
});

test("CRM-Nummern: dieselbe Reihe wie die Belege, Freigeben ohne Lücke", async () => {
  const crm = async (pfad: string, koerper?: unknown, schluessel = CRM) => {
    const r = await fetch(`${BASIS}/buchung-api/crm/${pfad}`, {
      method: koerper === undefined ? "GET" : "POST",
      headers: { "Content-Type": "application/json", ...(schluessel ? { Authorization: `Bearer ${schluessel}` } : {}) },
      body: koerper === undefined ? undefined : JSON.stringify(koerper),
    });
    return { status: r.status, j: (await r.json()) as any };
  };
  assert.equal((await crm("nummer", undefined, "")).status, 404);
  assert.equal((await crm("nummer", undefined, CRM + "x")).status, 404);
  const n = (await crm("nummer")).j.naechste;
  assert.equal(n, 46); // 42–45 aus dem Portal
  assert.equal((await crm("nummer", { initialen: "A" })).status, 400);

  const a = (await crm("nummer", { initialen: "ag", name: "Anton Gans" })).j;
  assert.deepEqual([a.lfd, a.nummer], [46, `RE-AG-${JJ}000046`]);
  // das Portal zählt danach weiter
  const p = await api("/portal/beleg", { zahlart: "bar", vorname: "Max", nachname: "Bar", leistungsdatum: `${JAHR}-01-05`, positionen: [{ text: "x", betrag: "1" }] }, sitzung);
  assert.equal(p.j.beleg.nummer, `QU-MB-${JJ}000047`);

  // abgebrochen und noch die letzte: Nummer wird wieder frei
  const b = (await crm("nummer", { initialen: "KD" })).j;
  assert.equal(b.lfd, 48);
  assert.equal((await crm("freigeben", { nummer: b.nummer })).j.freigegeben, true);
  assert.equal((await crm("nummer")).j.naechste, 48);

  // abgebrochen, aber inzwischen weitergezählt: bleibt als verworfen stehen
  const c = (await crm("nummer", { initialen: "KD" })).j;
  await crm("nummer", { initialen: "KD" });
  assert.equal((await crm("freigeben", { nummer: c.nummer })).j.freigegeben, false);
  assert.equal((await crm("versendet", { nummer: c.nummer })).status, 409);

  assert.equal((await crm("versendet", { nummer: a.nummer })).j.ok, true);
  assert.equal((await crm("freigeben", { nummer: a.nummer })).status, 409);
  assert.equal((await crm("versendet", { nummer: "RE-XX-99000001" })).status, 404);
});

test("Abmelden beendet die Sitzung", async () => {
  const r = await api("/portal/abmelden", {}, sitzung);
  assert.match(r.setCookie, /Max-Age=0/);
  assert.equal((await api("/portal/termine", undefined, sitzung)).status, 401);
});

test("Cookie steht nicht im Klartext in der Datenbank", () => {
  const db = new DatabaseSync(join(ordner, "b.sqlite"), { readOnly: true });
  const zeilen = db.prepare("SELECT hash FROM portal_sitzungen").all() as { hash: string }[];
  db.close();
  for (const z of zeilen) assert.match(z.hash, /^[0-9a-f]{64}$/);
});
