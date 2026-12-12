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
import { createServer } from "node:http";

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

// Nachgebautes Mautic (nur was mautic.ts braucht): Basic Auth, Kontakte lesen/suchen/anlegen/ändern.
const MAUTIC_PORT = PORT + 1000;
const mauticKontakte = new Map<number, Record<string, string>>([
  [1, { email: "" }], // anonymer Besucher
  [2, { anrede: "Herr", firstname: "Hans", lastname: "Huber", address1: "Altweg 1", zipcode: "90402", city: "Nürnberg", country: "Germany", email: "hans@example.org", phone: "", mobile: "0170 1" }],
  [3, { email: "nur-newsletter@example.org" }],
]);
let mauticKaputt = false;
const mauticServer = createServer(async (req, res) => {
  const u = new URL(req.url!, "http://x");
  const antwort = (status: number, j: unknown) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(j)); };
  if (mauticKaputt) return antwort(500, { errors: [{ message: "kaputt" }] });
  if (req.headers.authorization !== "Basic " + Buffer.from("portal:geheim").toString("base64")) return antwort(401, { errors: [{ code: 401 }] });
  let roh = "";
  for await (const c of req) roh += c;
  const kontakt = (id: number) => ({ id, fields: { all: { id, ...mauticKontakte.get(id) } } });
  const anonym = (f: Record<string, string>) => !f.firstname && !f.lastname && !f.company && !f.email;
  let m;
  if (req.method === "GET" && u.pathname === "/api/contacts") {
    const such = u.searchParams.get("search") ?? "";
    const treffer = [...mauticKontakte.entries()].filter(([, f]) =>
      such === "!is:anonymous" ? !anonym(f) : such.startsWith("email:") ? f.email === such.slice(6) : true);
    return antwort(200, { total: treffer.length, contacts: Object.fromEntries(treffer.map(([id]) => [id, kontakt(id)])) });
  }
  if (req.method === "GET" && (m = u.pathname.match(/^\/api\/contacts\/(\d+)$/)))
    return mauticKontakte.has(+m[1]) ? antwort(200, { contact: kontakt(+m[1]) }) : antwort(404, { errors: [{ code: 404 }] });
  if (req.method === "POST" && u.pathname === "/api/contacts/new") {
    const id = Math.max(...mauticKontakte.keys()) + 1;
    mauticKontakte.set(id, JSON.parse(roh));
    return antwort(201, { contact: kontakt(id) });
  }
  if (req.method === "PATCH" && (m = u.pathname.match(/^\/api\/contacts\/(\d+)\/edit$/))) {
    mauticKontakte.set(+m[1], { ...mauticKontakte.get(+m[1]), ...JSON.parse(roh) });
    return antwort(200, { contact: kontakt(+m[1]) });
  }
  antwort(404, { errors: [{ code: 404 }] });
});

before(async () => {
  await new Promise<void>((ok) => mauticServer.listen(MAUTIC_PORT, ok));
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
      MAUTIC_URL: `http://localhost:${MAUTIC_PORT}/`,
      MAUTIC_BENUTZER: "portal",
      MAUTIC_PASSWORT: "geheim",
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
  mauticServer.close();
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

// Mailteile sind base64: alle base64-Blöcke dekodieren und mit dem Rohtext zusammen durchsuchen
const klartext = (ms: string[]) =>
  ms.map((m) => m + "\n" + (m.match(/(?:^[A-Za-z0-9+\/=]{20,}\r?\n)+/gm) ?? []).map((b) => Buffer.from(b.replace(/\s/g, ""), "base64").toString("utf8")).join("\n")).join("\n");

test("Rechnung ohne Bankverbindung, Quittung ohne Nummer beim Kunden", async () => {
  const vorher = mails().length;
  const r = await api("/portal/beleg", {
    zahlart: "ueberweisung", bank: false, vorname: "Olga", nachname: "Ohnebank", email: "olga@example.org",
    leistungsdatum: `${JAHR}-01-04`, positionen: [{ text: "Router", betrag: "30" }],
  }, sitzung);
  assert.equal(r.j.ok, true, r.j.meldung);
  assert.equal(r.j.giro_svg, "");
  const m = klartext(mails().slice(vorher));
  assert.ok(!m.includes("IBAN"), "Mail nennt trotzdem ein Konto");

  const v2 = mails().length;
  const q = await api("/portal/beleg", {
    zahlart: "bar", vorname: "Quentin", nachname: "Quitt", email: "q@example.org",
    leistungsdatum: `${JAHR}-01-04`, positionen: [{ text: "Maus", betrag: "12" }],
  }, sitzung);
  assert.match(q.j.beleg.nummer, /^QU-QQ-/); // intern weiter mit Nummer
  const qm = klartext(mails().slice(v2));
  assert.match(qm, /Quittung-\d{4}-\d{2}-\d{2}\.pdf/);
  assert.ok(!qm.includes(q.j.beleg.nummer), "Quittungsnummer steht in der Kundenmail");
});

test("Leistungsarten und Vorschau ohne Nummernverbrauch", async () => {
  const a = (await api("/portal/abrechnen", undefined, sitzung)).j;
  const fw = a.leistungen.find((l: any) => l.name === "Fernwartung");
  assert.deepEqual([fw.zeit, fw.satz], [true, 6000]);
  assert.equal(a.leistungen.find((l: any) => l.name === "Anfahrt").zeit, false);

  const eingabe = {
    zahlart: "ueberweisung", vorname: "Vera", nachname: "Vorschau", leistungsdatum: `${JAHR}-01-04`,
    positionen: Array.from({ length: 12 }, (_, i) => ({ art: "Fernwartung", text: `Fernwartung Teil ${i + 1}`, zeit: "0:30" })),
  };
  const v = await api("/portal/beleg-vorschau", eingabe, sitzung);
  assert.equal(v.j.ok, true, v.j.meldung);
  assert.match(v.j.nummer, /^RE-VV-/);
  assert.ok(v.j.seiten.length >= 1);
  for (const s of v.j.seiten) assert.match(s, /^data:image\/png;base64,iVBOR/);
  const v2 = await api("/portal/beleg-vorschau", eingabe, sitzung);
  assert.equal(v2.j.nummer, v.j.nummer, "Vorschau hat eine Nummer verbraucht");
  assert.equal((await api("/portal/beleg-vorschau", eingabe)).status, 401);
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

test("Termin abrechnen: frühere Angaben nur bei gleichem Nachnamen, nicht bei geteilter E-Mail", async () => {
  const db = new DatabaseSync(join(ordner, "b.sqlite"));
  const t = Math.floor(Date.now() / 1000) - 2 * 86400;
  const neu = (name: string, tok: string) =>
    db.prepare(`INSERT INTO buchungen (token, typ, typ_name, dauer, beginn, ende, name, telefon, telefon_norm, email, anliegen, status, erstellt)
      VALUES (?, 'vorort', 'Vor Ort', 60, ?, ?, ?, '0911 3', '09113', 'ERIKA@example.org', 'x', 'gebucht', ?)`).run(tok, t, t + 3600, name, t);
  neu("Erika Muster", "c".repeat(32));
  neu("Hans Nachbar", "d".repeat(32));
  db.close();
  const a = (await api("/portal/abrechnen", undefined, sitzung)).j.termine;
  const erika = a.find((x: any) => x.name === "Erika Muster");
  const hans = a.find((x: any) => x.name === "Hans Nachbar");
  assert.deepEqual([erika.nachname, erika.firma, erika.strasse], ["Muster", "Muster GmbH", "Weg 2"]);
  assert.deepEqual([hans.vorname, hans.nachname, hans.firma, hans.strasse], ["Hans", "Nachbar", "", ""]);
  for (const x of [erika, hans]) assert.equal((await api("/portal/ohne-beleg", { id: x.id }, sitzung)).j.ok, true);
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
  assert.equal(n, 48); // 42–47 aus dem Portal
  assert.equal((await crm("nummer", { initialen: "A" })).status, 400);

  const a = (await crm("nummer", { initialen: "ag", name: "Anton Gans" })).j;
  assert.deepEqual([a.lfd, a.nummer], [48, `RE-AG-${JJ}000048`]);
  // das Portal zählt danach weiter
  const p = await api("/portal/beleg", { zahlart: "bar", vorname: "Max", nachname: "Bar", leistungsdatum: `${JAHR}-01-05`, positionen: [{ text: "x", betrag: "1" }] }, sitzung);
  assert.equal(p.j.beleg.nummer, `QU-MB-${JJ}000049`);

  // abgebrochen und noch die letzte: Nummer wird wieder frei
  const b = (await crm("nummer", { initialen: "KD" })).j;
  assert.equal(b.lfd, 50);
  assert.equal((await crm("freigeben", { nummer: b.nummer })).j.freigegeben, true);
  assert.equal((await crm("nummer")).j.naechste, 50);

  // abgebrochen, aber inzwischen weitergezählt: bleibt als verworfen stehen
  const c = (await crm("nummer", { initialen: "KD" })).j;
  await crm("nummer", { initialen: "KD" });
  assert.equal((await crm("freigeben", { nummer: c.nummer })).j.freigegeben, false);
  assert.equal((await crm("versendet", { nummer: c.nummer })).status, 409);

  assert.equal((await crm("versendet", { nummer: a.nummer })).j.ok, true);
  assert.equal((await crm("freigeben", { nummer: a.nummer })).status, 409);
  assert.equal((await crm("versendet", { nummer: "RE-XX-99000001" })).status, 404);

  // versendete CRM-Rechnung ins Belegarchiv: danach ein Beleg wie jeder andere
  const pdf = Buffer.from("%PDF-1.7\n" + "x".repeat(200)).toString("base64");
  const archiv = {
    nummer: a.nummer, pdf, anrede: "Herr", vorname: "Anton", nachname: "Gans", firma: "", strasse: "Weg 1", plz: "90402", ort: "Nürnberg",
    email: "anton@example.org", datum: `${JAHR}-01-05`, leistungsdatum: `${JAHR}-01-02`, betrag: 13500,
    positionen: [{ text: "Fernwartung", anz: "1,50 Std.", einzel: 9000, betrag: 13500 }],
  };
  assert.equal((await crm("archiv", { ...archiv, pdf: "" })).status, 400);
  assert.equal((await crm("archiv", { ...archiv, betrag: 1 })).status, 400);
  assert.equal((await crm("archiv", { ...archiv, nummer: c.nummer })).status, 409); // freigegeben
  assert.equal((await crm("archiv", archiv, "")).status, 404);
  const ar = (await crm("archiv", archiv)).j;
  assert.equal(ar.neu, true, ar.meldung);
  assert.equal((await crm("archiv", archiv)).j.id, ar.id); // Wiederholung legt nichts doppelt an
  const liste = (await api("/portal/belege", undefined, sitzung)).j;
  const eintrag = liste.offen.find((x: any) => x.nummer === a.nummer);
  assert.equal(eintrag?.betrag, "135,00 €");
  assert.equal(eintrag.name, "Anton Gans");
  assert.equal(eintrag.mail, true);
  const pdfAntwort = await fetch(`${BASIS}/buchung-api/portal/beleg-pdf?id=${ar.id}`, { headers: { Cookie: sitzung, "X-Portal": "1" } });
  assert.equal(pdfAntwort.status, 200);
  assert.match(Buffer.from(await pdfAntwort.arrayBuffer()).subarray(0, 5).toString(), /%PDF-/);
  // Storno einer CRM-Rechnung: Portal erzeugt das Storno-PDF, Kunde bekommt es per Mail
  const vorherMails = mails().length;
  const st = await api("/portal/storno", { id: ar.id }, sitzung);
  assert.equal(st.j.ok, true, st.j.meldung);
  assert.match(st.j.nummer, /^ST-AG-/);
  assert.equal(mails().length, vorherMails + 1, "Storno-Mail zur CRM-Rechnung fehlt");
});

test("Mautic als Adressbuch: nur echte Kontakte, Anlegen, Nachtragen, Ausfall", async () => {
  const bar = (k: Record<string, unknown>) =>
    api("/portal/beleg", { zahlart: "bar", leistungsdatum: `${JAHR}-01-06`, positionen: [{ text: "Hilfe am Telefon", betrag: "30" }], ...k }, sitzung);

  // Erika kam aus dem ersten Beleg-Test und steht deshalb schon in Mautic
  const erika = [...mauticKontakte.values()].find((f) => f.email === "erika@example.org");
  assert.equal(erika?.lastname, "Muster");
  assert.equal(erika?.country, "Germany");

  const a = (await api("/portal/abrechnen", undefined, sitzung)).j;
  assert.equal(a.mautic_fehler, false);
  const huber = a.kunden.find((k: any) => k.nachname === "Huber");
  assert.equal(huber.mautic, 2);
  assert.equal(huber.land, ""); // Germany = Deutschland = leer
  assert.equal(huber.telefon, "0170 1"); // Mobil, wenn kein Festnetz
  assert.equal(a.kunden.filter((k: any) => k.email === "erika@example.org").length, 1, "Erika doppelt");
  assert.ok(!a.kunden.some((k: any) => k.mautic === 1 || k.mautic === 3), "anonyme Kontakte in der Liste");
  assert.ok(a.kunden.find((k: any) => k.nachname === "Bar")?.mautic, "Max Bar (CRM-Test) fehlt in Mautic");

  // aus Mautic übernommen, Straße und Telefon geändert, Land leer lassen
  const r1 = await bar({ ...huber, strasse: "Neuweg 5", telefon: "0911 9", land: "" });
  assert.equal(r1.j.ok, true, r1.j.meldung);
  assert.equal(r1.j.mautic, "ergaenzt");
  assert.deepEqual(r1.j.felder, ["Straße", "Telefon"]);
  assert.equal(mauticKontakte.get(2)!.address1, "Neuweg 5");
  assert.equal(mauticKontakte.get(2)!.country, "Germany");

  // Telefonauftrag, neuer Kunde ohne E-Mail: wird angelegt, beim zweiten Mal wiedererkannt
  const vorher = mauticKontakte.size;
  assert.equal((await bar({ vorname: "Rita", nachname: "Ruf", ort: "Fürth" })).j.mautic, "angelegt");
  assert.equal(mauticKontakte.size, vorher + 1);
  assert.equal((await bar({ vorname: "Rita", nachname: "Ruf", ort: "Fürth" })).j.mautic, "gleich");

  // Newsletter-Adresse wird nicht doppelt angelegt, sondern ergänzt
  const r2 = await bar({ nachname: "Leser", email: "nur-newsletter@example.org" });
  assert.equal(r2.j.mautic, "ergaenzt");
  assert.equal(mauticKontakte.get(3)!.lastname, "Leser");


  // Mautic fällt aus: Liste aus Belegen, Beleg geht trotzdem
  mauticKaputt = true;
  try {
    await new Promise((ok) => setTimeout(ok, 10));
    const b = await bar({ nachname: "Ohne", email: "ohne@example.org" });
    assert.equal(b.j.ok, true);
    assert.equal(b.j.mautic, "fehler");
    const a2 = (await api("/portal/abrechnen", undefined, sitzung)).j;
    assert.equal(a2.mautic_fehler, true);
    assert.ok(a2.kunden.some((k: any) => k.nachname === "Ohne"));
  } finally {
    mauticKaputt = false;
  }

  // gleiche E-Mail, andere Person (Familie/Büro), nicht ausgewählt: Name bleibt, nur Leeres wird gefüllt
  const r3 = await bar({ vorname: "Fritz", nachname: "Fremd", ort: "Lauf", email: "erika@example.org" });
  assert.equal(r3.j.ok, true, r3.j.meldung);
  assert.deepEqual(r3.j.abweichend, ["Vorname", "Nachname", "Ort"]);
  const erika2 = [...mauticKontakte.values()].find((f) => f.email === "erika@example.org")!;
  assert.equal(erika2.lastname, "Muster");
  assert.equal(erika2.firstname, erika.firstname);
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

