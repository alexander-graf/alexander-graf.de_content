// Passkey-Anmeldung (WebAuthn) ohne Bibliothek, nur node:crypto.
//
// Registrieren: Der Browser liefert den öffentlichen Schlüssel schon als SPKI
// (response.getPublicKey()), deshalb ist kein CBOR-Parser nötig. Eine Bescheinigung
// des Herstellers („attestation“) wird nicht verlangt: wer registrieren darf,
// entscheidet der Einrichtungsschlüssel bzw. eine bestehende Sitzung.
// Anmelden: Signatur über authenticatorData + SHA-256(clientDataJSON) prüfen
// (ES256 und RS256, beide mit SHA-256).

import { createHash, createPublicKey, randomBytes, timingSafeEqual, verify } from "node:crypto";

export class PasskeyFehler extends Error {}

export const b64u = (b: Buffer) => b.toString("base64url");

export function unb64u(s: unknown): Buffer {
  if (typeof s !== "string" || !/^[A-Za-z0-9_-]*$/.test(s)) throw new PasskeyFehler("Ungültige Kodierung.");
  return Buffer.from(s, "base64url");
}

const gleich = (a: Buffer, b: Buffer) => a.length === b.length && timingSafeEqual(a, b);

// Challenges leben nur im Speicher: ein Prozess, fünf Minuten, einmal gültig.
const offen = new Map<string, { zweck: string; zeit: number }>();

export function neueChallenge(zweck: "registrieren" | "anmelden"): string {
  const t = Date.now();
  for (const [k, v] of offen) if (t - v.zeit > 300_000) offen.delete(k);
  if (offen.size > 1000) offen.clear(); // niemand soll den Speicher füllen
  const c = b64u(randomBytes(32));
  offen.set(c, { zweck, zeit: t });
  return c;
}

export type Herkunft = { rpId: string; origin: string };

export function herkunftAus(basisUrl: string): Herkunft {
  const u = new URL(basisUrl);
  return { rpId: u.hostname, origin: u.origin };
}

function pruefeClientDaten(json: Buffer, typ: string, zweck: string, h: Herkunft): void {
  let d: any;
  try {
    d = JSON.parse(json.toString("utf8"));
  } catch {
    throw new PasskeyFehler("Die Anmeldung kam unvollständig an.");
  }
  const c = typeof d?.challenge === "string" ? offen.get(d.challenge) : undefined;
  if (c) offen.delete(d.challenge);
  if (!c || c.zweck !== zweck || Date.now() - c.zeit > 300_000) {
    throw new PasskeyFehler("Das hat zu lange gedauert. Bitte noch einmal versuchen.");
  }
  if (d.type !== typ) throw new PasskeyFehler("Die Anmeldung passt nicht zu diesem Schritt.");
  if (d.origin !== h.origin) throw new PasskeyFehler(`Falsche Adresse: ${String(d.origin)}`);
}

function pruefeAuthDaten(ad: Buffer, h: Herkunft): { zaehler: number; rest: Buffer } {
  const rpHash = createHash("sha256").update(h.rpId).digest();
  if (ad.length < 37 || !gleich(ad.subarray(0, 32), rpHash)) {
    throw new PasskeyFehler("Der Passkey gehört nicht zu dieser Website.");
  }
  const flags = ad[32];
  // UP (Benutzer anwesend) und UV (Fingerabdruck, Gesicht oder Gerätesperre)
  if (!(flags & 0x01) || !(flags & 0x04)) {
    throw new PasskeyFehler("Bitte mit Fingerabdruck, Gesicht oder Gerätesperre bestätigen.");
  }
  return { zaehler: ad.readUInt32BE(33), rest: ad.subarray(37) };
}

export type NeuerPasskey = { credential: string; schluessel: string; zaehler: number };

/** e: id, clientDataJSON, authenticatorData, publicKey (SPKI), algorithm – alles base64url bzw. Zahl. */
export function pruefeRegistrierung(e: Record<string, unknown>, h: Herkunft): NeuerPasskey {
  pruefeClientDaten(unb64u(e.clientDataJSON), "webauthn.create", "registrieren", h);
  const ad = pruefeAuthDaten(unb64u(e.authenticatorData), h);
  if (![-7, -257].includes(Number(e.algorithm))) {
    throw new PasskeyFehler("Dieses Gerät benutzt ein Schlüsselverfahren, das die Website nicht kennt.");
  }
  // attested credential data: AAGUID (16), Länge (2), Credential-ID, Schlüssel (CBOR)
  const laenge = ad.rest.length >= 18 ? ad.rest.readUInt16BE(16) : 0;
  const id = unb64u(e.id);
  if (laenge === 0 || !gleich(ad.rest.subarray(18, 18 + laenge), id)) {
    throw new PasskeyFehler("Der Passkey ist unvollständig angekommen.");
  }
  let pem: string;
  try {
    pem = createPublicKey({ key: unb64u(e.publicKey), format: "der", type: "spki" }).export({ format: "pem", type: "spki" }).toString();
  } catch {
    throw new PasskeyFehler("Der Schlüssel des Passkeys ist ungültig.");
  }
  return { credential: b64u(id), schluessel: pem, zaehler: ad.zaehler };
}

/** Prüft die Signatur einer Anmeldung gegen den gespeicherten Schlüssel; gibt den neuen Zählerstand zurück. */
export function pruefeAnmeldung(
  e: Record<string, unknown>,
  gespeichert: { schluessel: string; zaehler: number },
  h: Herkunft,
): number {
  const cd = unb64u(e.clientDataJSON);
  pruefeClientDaten(cd, "webauthn.get", "anmelden", h);
  const adRoh = unb64u(e.authenticatorData);
  const ad = pruefeAuthDaten(adRoh, h);
  const daten = Buffer.concat([adRoh, createHash("sha256").update(cd).digest()]);
  let ok = false;
  try {
    ok = verify("sha256", daten, gespeichert.schluessel, unb64u(e.signature));
  } catch {
    ok = false;
  }
  if (!ok) throw new PasskeyFehler("Die Anmeldung ließ sich nicht bestätigen.");
  // Synchronisierte Passkeys zählen nicht und schicken immer 0.
  if (ad.zaehler !== 0 && ad.zaehler <= gespeichert.zaehler) {
    throw new PasskeyFehler("Dieser Passkey wurde möglicherweise kopiert. Anmeldung abgelehnt.");
  }
  return ad.zaehler;
}
