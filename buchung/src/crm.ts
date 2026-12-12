// Nummern für das Desktop-CRM (~/Projekte/Mautic_CRM): Rechnungen dort laufen in derselben
// Reihe wie die Belege im Portal. Das CRM holt sich die Nummer hier, statt selbst zu zählen.
//
//   GET  /crm/nummer                       → { naechste }        nur ansehen (Vorschau im CRM)
//   POST /crm/nummer    { initialen, name } → { lfd, nummer }     reservieren, kurz vor dem Versand
//   POST /crm/versendet { nummer }                                Rechnung ist raus
//   POST /crm/freigeben { nummer }          → { freigegeben }     Versand abgebrochen
//   POST /crm/archiv    { nummer, pdf, … }  → { id, neu }         versendete Rechnung ins Belegarchiv
//
// Freigeben löscht die Nummer, wenn danach noch nichts vergeben wurde (keine Lücke). Sonst bleibt
// sie als „verworfen“ stehen, damit die Lücke erklärt ist.
// Zugang: Kopf „Authorization: Bearer <CRM_SCHLUESSEL>“. Ohne Schlüssel in .env gibt es /crm/ nicht.

import { timingSafeEqual, createHash } from "node:crypto";
import type { IncomingMessage } from "node:http";
import { db } from "./db.ts";
import { konfig } from "./konfig.ts";
import { crmBelegUebernehmen, naechsteLfd, nummerText, transaktion } from "./belege.ts";
import { Fehler, jetzt, text } from "./werkzeug.ts";

const h = (s: string) => createHash("sha256").update(s).digest();

export function crmErlaubt(req: IncomingMessage): boolean {
  const schluessel = konfig.crmSchluessel;
  if (schluessel.length < 32) return false;
  const kopf = String(req.headers.authorization ?? "").replace(/^Bearer\s+/i, "");
  return timingSafeEqual(h(kopf), h(schluessel));
}

type CrmNummer = { lfd: number; nummer: string; versendet: number | null; verworfen: number | null };

function nach(nummer: unknown): CrmNummer {
  const n = db.prepare("SELECT lfd, nummer, versendet, verworfen FROM crm_nummern WHERE nummer = ?").get(String(nummer ?? "")) as
    | CrmNummer
    | undefined;
  if (!n) throw new Fehler("Diese Nummer hat das CRM hier nicht geholt.", {}, 404);
  return n;
}

export async function crm(pfad: string, post: boolean, lies: () => Promise<Record<string, unknown>>) {
  if (pfad === "/crm/nummer" && !post) {
    return { naechste: naechsteLfd() };
  }
  if (pfad === "/crm/nummer" && post) {
    const e = await lies();
    const ini = String(e.initialen ?? "").toUpperCase();
    if (!/^\p{Lu}{2}$/u.test(ini)) throw new Fehler("Initialen bitte als zwei Buchstaben, z. B. AG oder KD.");
    const name = text(e.name, 120);
    return transaktion(() => {
      const lfd = naechsteLfd();
      const nummer = nummerText("RE", ini, new Date().getFullYear(), lfd);
      db.prepare("INSERT INTO crm_nummern (lfd, nummer, name, reserviert) VALUES (?, ?, ?, ?)").run(lfd, nummer, name, jetzt());
      return { lfd, nummer };
    });
  }
  if (pfad === "/crm/versendet" && post) {
    const n = nach((await lies()).nummer);
    if (n.verworfen) throw new Fehler(`${n.nummer} wurde schon freigegeben.`, {}, 409);
    db.prepare("UPDATE crm_nummern SET versendet = coalesce(versendet, ?) WHERE lfd = ?").run(jetzt(), n.lfd);
    return {};
  }
  if (pfad === "/crm/freigeben" && post) {
    const nummer = (await lies()).nummer;
    return transaktion(() => {
      const n = nach(nummer);
      if (n.versendet) throw new Fehler(`${n.nummer} ist schon versendet und bleibt.`, {}, 409);
      if (n.lfd === naechsteLfd() - 1) {
        db.prepare("DELETE FROM crm_nummern WHERE lfd = ?").run(n.lfd);
        return { freigegeben: true };
      }
      db.prepare("UPDATE crm_nummern SET verworfen = coalesce(verworfen, ?) WHERE lfd = ?").run(jetzt(), n.lfd);
      return { freigegeben: false };
    });
  }
  if (pfad === "/crm/archiv" && post) {
    const r = crmBelegUebernehmen(await lies());
    return { id: r.id, neu: r.neu };
  }
  return null;
}
