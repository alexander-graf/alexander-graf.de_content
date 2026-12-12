// Mautic als Adressbuch fürs Abrechnen: Kontakte für „Kunden übernehmen“ lesen, nach dem Beleg
// neue Kunden anlegen oder fehlende/geänderte Angaben nachtragen. Dieselben Felder wie das Desktop-CRM.
//
// Zugang per Basic Auth (in Mautic: API an, Basic Auth an), am besten ein eigener Benutzer, dessen
// Rolle nur Kontakte sehen, anlegen und bearbeiten darf. Ohne MAUTIC_URL ist das alles aus.
// Fällt Mautic aus, geht Abrechnen trotzdem: dann nur die Kunden aus früheren Belegen.

import { konfig } from "./konfig.ts";
import { KUNDENFELDER, istDeutschland, type Kunde } from "./belege.ts";

export type MauticKunde = Kunde & { mautic: number };
export type Abgleich = {
  mautic: "aus" | "angelegt" | "ergaenzt" | "gleich" | "fehler";
  felder?: string[];
  abweichend?: string[]; // nur über E-Mail/Name gefunden: diese Angaben stehen in Mautic anders und bleiben so
};

// Portal-Feld → Mautic-Feld (wie mauticconstants.h im CRM)
const FELD: Record<keyof Kunde, string> = {
  anrede: "anrede", vorname: "firstname", nachname: "lastname", firma: "company", strasse: "address1",
  plz: "zipcode", ort: "city", land: "country", email: "email", telefon: "phone",
};
const NAME: Record<keyof Kunde, string> = {
  anrede: "Anrede", vorname: "Vorname", nachname: "Nachname", firma: "Firma", strasse: "Straße",
  plz: "PLZ", ort: "Ort", land: "Land", email: "E-Mail", telefon: "Telefon",
};

const an = () => konfig.mautic.url !== "";
const ZWISCHENSPEICHER_MS = 5 * 60_000;
let speicher: { zeit: number; liste: MauticKunde[] } | null = null;

async function rufe(pfad: string, methode = "GET", koerper?: unknown): Promise<any> {
  const r = await fetch(konfig.mautic.url.replace(/\/+$/, "") + "/api" + pfad, {
    method: methode,
    headers: {
      Authorization: "Basic " + Buffer.from(`${konfig.mautic.benutzer}:${konfig.mautic.passwort}`).toString("base64"),
      ...(koerper ? { "Content-Type": "application/json" } : {}),
    },
    body: koerper ? JSON.stringify(koerper) : undefined,
    signal: AbortSignal.timeout(8000),
  });
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok || j.errors) throw new Error(`Mautic ${methode} ${pfad}: ${r.status} ${JSON.stringify(j.errors ?? "").slice(0, 200)}`);
  return j;
}

const s = (v: unknown) => (v === null || v === undefined ? "" : String(v).trim());

function ausMautic(k: any): MauticKunde {
  const f = k?.fields?.all ?? {};
  const anrede = s(f.anrede);
  return {
    mautic: Number(k.id),
    anrede: anrede === "Herr" || anrede === "Frau" ? anrede : "",
    vorname: s(f.firstname),
    nachname: s(f.lastname),
    firma: s(f.company),
    strasse: s(f.address1),
    plz: s(f.zipcode),
    ort: s(f.city),
    land: istDeutschland(s(f.country)) ? "" : s(f.country),
    email: s(f.email),
    telefon: s(f.phone) || s(f.mobile),
  };
}

/** Echte Kontakte (nicht anonym, mit Nachname oder Firma). Wirft, wenn Mautic nicht antwortet. */
export async function mauticKunden(): Promise<MauticKunde[]> {
  if (!an()) return [];
  if (speicher && Date.now() - speicher.zeit < ZWISCHENSPEICHER_MS) return speicher.liste;
  const liste: MauticKunde[] = [];
  for (let start = 0; start < 5000; start += 200) {
    const q = new URLSearchParams({ search: "!is:anonymous", limit: "200", start: String(start), minimal: "1", orderBy: "id" });
    const j = await rufe(`/contacts?${q}`);
    const seite = Object.values(j.contacts ?? {});
    for (const k of seite) {
      const m = ausMautic(k);
      if (m.nachname || m.firma) liste.push(m);
    }
    if (seite.length < 200) break;
  }
  speicher = { zeit: Date.now(), liste };
  return liste;
}

const klein = (x: string) => x.trim().toLowerCase();
const gleicheEmail = (a: Kunde, b: Kunde) => a.email !== "" && klein(a.email) === klein(b.email);
const gleicherName = (a: Kunde, b: Kunde) =>
  klein(a.vorname) === klein(b.vorname) && klein(a.nachname) === klein(b.nachname) && klein(a.firma) === klein(b.firma);

/** Liste für „Kunden übernehmen“: Mautic-Kontakte, dazu Kunden aus Belegen, die dort fehlen. */
export async function kundenMitMautic(ausBelegen: Kunde[]): Promise<{ kunden: (Kunde & { mautic?: number })[]; mautic_fehler: boolean }> {
  let m: MauticKunde[] = [];
  let fehler = false;
  try {
    m = await mauticKunden();
  } catch (e) {
    console.error(e);
    fehler = true;
  }
  const rest = ausBelegen.filter((b) => !m.some((x) => gleicheEmail(x, b) || gleicherName(x, b)));
  const kunden = [...m, ...rest].sort((a, b) =>
    (klein(a.nachname) || klein(a.firma)).localeCompare(klein(b.nachname) || klein(b.firma), "de"),
  );
  return { kunden, mautic_fehler: fehler };
}

/** Wert, wie er in Mautic stehen soll; null = nicht schreiben. */
function wertFuerMautic(f: keyof Kunde, v: string): string | null {
  if (!v) return null; // leere Felder überschreiben nie etwas
  if (f === "land") return istDeutschland(v) ? "Germany" : null; // Mautic kennt nur seine Länderliste
  return v;
}

/**
 * Nach dem Beleg: Kunde in Mautic anlegen oder fehlende/geänderte Angaben nachtragen.
 * Gefunden wird er über die mitgeschickte Mautic-ID, sonst E-Mail, sonst Vorname+Nachname+Firma.
 * Mit Mautic-ID (Alex hat den Kontakt ausgewählt) werden geänderte Angaben übernommen. Nur über
 * E-Mail/Name gefunden werden bloß leere Felder gefüllt: eine geteilte Adresse (Familie, Büro)
 * darf den Kontakt nicht umbenennen. Abweichungen kommen als `abweichend` zurück.
 * Leere Felder im Portal löschen in Mautic nichts. Fehler stoppen nie den Beleg.
 */
export async function mauticAbgleich(k: Kunde, mauticId?: unknown): Promise<Abgleich> {
  if (!an()) return { mautic: "aus" };
  try {
    let vorhanden: MauticKunde | undefined;
    const id = Number(mauticId);
    if (Number.isInteger(id) && id > 0) {
      const j = await rufe(`/contacts/${id}`).catch(() => null);
      if (j?.contact) vorhanden = ausMautic(j.contact);
    }
    const ausgewaehlt = vorhanden !== undefined;
    if (!vorhanden) vorhanden = (await mauticKunden()).find((x) => gleicheEmail(x, k) || (!k.email && gleicherName(x, k)));
    if (!vorhanden && k.email) {
      // auch anonyme/Newsletter-Kontakte mit derselben Adresse nicht doppelt anlegen
      const j = await rufe(`/contacts?${new URLSearchParams({ search: `email:${k.email}`, limit: "1", minimal: "1" })}`);
      const erster = Object.values(j.contacts ?? {})[0];
      if (erster) vorhanden = ausMautic(erster);
    }

    const neu: Record<string, string> = {};
    const felder: string[] = [];
    const abweichend: string[] = [];
    for (const f of KUNDENFELDER) {
      const w = wertFuerMautic(f, k[f]);
      if (w === null) continue;
      // Land: ausMautic macht aus „Germany“ ein leeres Feld (Portal: leer = Deutschland)
      if (vorhanden && klein(f === "land" ? vorhanden.land || "Germany" : vorhanden[f]) === klein(w)) continue;
      if (vorhanden && !ausgewaehlt && vorhanden[f]) {
        abweichend.push(NAME[f]);
        continue;
      }
      neu[FELD[f]] = w;
      felder.push(NAME[f]);
    }

    if (!vorhanden) {
      await rufe("/contacts/new", "POST", neu);
      speicher = null;
      return { mautic: "angelegt" };
    }
    const weg = abweichend.length ? { abweichend } : {};
    if (felder.length === 0) return { mautic: "gleich", ...weg };
    await rufe(`/contacts/${vorhanden.mautic}/edit`, "PATCH", neu);
    speicher = null;
    return { mautic: "ergaenzt", felder, ...weg };
  } catch (e) {
    console.error(e);
    return { mautic: "fehler" };
  }
}
