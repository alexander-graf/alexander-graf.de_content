// Portal: Passkey-Prüfung und Abläufe gegen den echten Server (KALENDER=test).
// Ein simuliertes Gerät erzeugt Schlüssel und Signaturen so, wie es ein Browser täte.
//   npm test

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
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
