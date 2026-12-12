// Mails über Amazon SES (Rohformat, damit die .ics als Anhang mitgeht) und Telegram.
// MAIL_ORDNER gesetzt: jede Mail landet als .eml-Datei dort, statt verschickt zu werden.

import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { SESv2Client, SendEmailCommand } from "@aws-sdk/client-sesv2";
import { konfig, vorschau } from "./konfig.ts";
import type { Buchung } from "./db.ts";

const TAGE = ["Sonntag", "Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag"];
const MONATE = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];

/** „Dienstag, 15. Dezember 2026“ */
export function datumLang(t: number): string {
  const d = new Date(t * 1000);
  return `${TAGE[d.getDay()]}, ${d.getDate()}. ${MONATE[d.getMonth()]} ${d.getFullYear()}`;
}

/** „10:30 Uhr“ */
export function uhrzeit(t: number): string {
  const d = new Date(t * 1000);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")} Uhr`;
}

export function kurz(t: number): string {
  const d = new Date(t * 1000);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getDate())}.${p(d.getMonth() + 1)}. ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function absageLink(b: Buchung): string {
  return `${konfig.basisUrl}/termin/absagen/?t=${b.token}`;
}

export function absageLinkAlex(b: Buchung): string {
  return `${konfig.basisUrl}/termin/absagen/?a=${b.token_alex}`;
}

export type Anhang = { name: string; typ: string; inhalt: string | Uint8Array };

const kopfWort = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s).toString("base64")}?=`);
const b64Zeilen = (s: string | Uint8Array) => Buffer.from(s).toString("base64").replace(/(.{76})/g, "$1\r\n");

let ses: SESv2Client | null = null;

export async function sende(an: string, betreff: string, text: string, antwortAn?: string, anhang?: Anhang): Promise<boolean> {
  if (vorschau()) betreff = "[Vorschau] " + betreff;
  const kopf = [
    `From: ${kopfWort(konfig.absenderName)} <${konfig.absender}>`,
    `To: ${an}`,
    `Subject: ${kopfWort(betreff)}`,
    `Date: ${new Date().toUTCString().replace("GMT", "+0000")}`,
    `Message-ID: <${randomBytes(12).toString("hex")}@alexandergraf.de>`,
    ...(antwortAn ? [`Reply-To: ${antwortAn}`] : []),
    "MIME-Version: 1.0",
    "Auto-Submitted: auto-generated",
  ];
  let rumpf: string;
  if (!anhang) {
    kopf.push("Content-Type: text/plain; charset=UTF-8", "Content-Transfer-Encoding: base64");
    rumpf = b64Zeilen(text);
  } else {
    const grenze = "grenze-" + randomBytes(8).toString("hex");
    kopf.push(`Content-Type: multipart/mixed; boundary="${grenze}"`);
    rumpf = [
      `--${grenze}`,
      "Content-Type: text/plain; charset=UTF-8",
      "Content-Transfer-Encoding: base64",
      "",
      b64Zeilen(text),
      `--${grenze}`,
      `Content-Type: ${anhang.typ}; name="${anhang.name}"`,
      `Content-Disposition: attachment; filename="${anhang.name}"`,
      "Content-Transfer-Encoding: base64",
      "",
      b64Zeilen(anhang.inhalt),
      `--${grenze}--`,
      "",
    ].join("\r\n");
  }
  const roh = kopf.join("\r\n") + "\r\n\r\n" + rumpf;

  try {
    if (konfig.mailOrdner) {
      mkdirSync(konfig.mailOrdner, { recursive: true });
      const datei = join(konfig.mailOrdner, `${new Date().toISOString().replace(/[:.]/g, "-")}-${randomBytes(3).toString("hex")}.eml`);
      writeFileSync(datei, roh);
      return true;
    }
    ses ??= new SESv2Client({ region: process.env.AWS_REGION });
    await ses.send(new SendEmailCommand({ Content: { Raw: { Data: Buffer.from(roh) } } }));
    return true;
  } catch (e) {
    console.error(`Mail an ${an} fehlgeschlagen (${betreff}):`, e);
    return false;
  }
}

export async function telegram(text: string): Promise<void> {
  if (vorschau()) text = "[Vorschau] " + text;
  if (!konfig.telegramToken || !konfig.telegramChat) {
    console.log("Telegram (nicht eingerichtet):", text);
    return;
  }
  try {
    const r = await fetch(`https://api.telegram.org/bot${konfig.telegramToken}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: konfig.telegramChat, text, disable_web_page_preview: true }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!r.ok) console.error("Telegram:", r.status, await r.text());
  } catch (e) {
    console.error("Telegram:", e);
  }
}

// --- Texte -------------------------------------------------------------------

export const gruss = "Viele Grüße\nAlexander Graf\nIT-Service\n0179 1577763\nhttps://alexandergraf.de";

function eckdaten(b: Buchung): string {
  return `${b.typ_name} (${b.dauer} Minuten)\n${datumLang(b.beginn)}, ${uhrzeit(b.beginn)}\nIch rufe Sie an unter: ${b.telefon}`;
}

export function mailBestaetigung(b: Buchung, absageBisStunden: number) {
  return sende(
    b.email,
    `Ihr Termin am ${kurz(b.beginn).replace(" ", " um ")} Uhr`,
    `Guten Tag ${b.name},\n\n` +
      `vielen Dank, Ihr Termin steht:\n\n${eckdaten(b)}\n\n` +
      `Den Termin für Ihren Kalender finden Sie im Anhang.\n\n` +
      `Falls Ihnen etwas dazwischenkommt, sagen Sie bitte bis ${absageBisStunden} Stunden vorher hier ab:\n${absageLink(b)}\n` +
      `Danach rufen Sie mich bitte kurz an.\n\n` +
      `Wenn Sie vorab noch etwas mitteilen möchten, antworten Sie einfach auf diese Mail.\n\n${gruss}\n`,
    konfig.alex,
    ics(b),
  );
}

export function mailAbsageKunde(b: Buchung) {
  return sende(
    b.email,
    `Abgesagt: Ihr Termin am ${kurz(b.beginn).replace(" ", " um ")} Uhr`,
    `Guten Tag ${b.name},\n\nIhr Termin am ${datumLang(b.beginn)} um ${uhrzeit(b.beginn)} ist abgesagt.\n\n` +
      `Einen neuen Termin können Sie jederzeit hier buchen:\n${konfig.basisUrl}/termin/\n\n${gruss}\n`,
    konfig.alex,
  );
}

export function mailAusfallKunde(b: Buchung, grund: string) {
  return sende(
    b.email,
    `Termin am ${kurz(b.beginn).replace(" ", " um ")} Uhr muss leider ausfallen`,
    `Guten Tag ${b.name},\n\nleider muss ich Ihren Termin am ${datumLang(b.beginn)} um ${uhrzeit(b.beginn)} absagen.\n\n` +
      (grund ? `${grund}\n\n` : "") +
      `Bitte entschuldigen Sie. Einen neuen Termin können Sie hier buchen:\n${konfig.basisUrl}/termin/\n\n` +
      `Sie können auch einfach auf diese Mail antworten oder mich anrufen.\n\n${gruss}\n`,
    konfig.alex,
  );
}

type ArtMeldung = "gebucht" | "abgesagt" | "abgesagt_alex";

export async function meldeAlex(b: Buchung, art: ArtMeldung) {
  const wer = b.firma ? `${b.name} (${b.firma})` : b.name;
  const betreff = `${art === "gebucht" ? "Neuer Termin" : "Abgesagt"}: ${wer}, ${kurz(b.beginn)}`;
  const einleitung = {
    gebucht: "Über die Website wurde ein Termin gebucht",
    abgesagt: "Dieser Termin wurde über den Link in der Bestätigung abgesagt",
    abgesagt_alex: "Du hast diesen Termin abgesagt, der Kunde hat eine Mail bekommen",
  }[art];
  const linkAlex = art === "gebucht" && b.token_alex ? absageLinkAlex(b) : "";
  const text =
    `${einleitung}:\n\n` +
    `${b.typ_name}, ${datumLang(b.beginn)}, ${uhrzeit(b.beginn)}\n\n` +
    `Name:     ${b.name}\n` +
    (b.firma ? `Firma:    ${b.firma}\n` : "") +
    `Telefon:  ${b.telefon}\n` +
    `E-Mail:   ${b.email}\n` +
    (art === "gebucht" ? `\nWorum geht's:\n${b.anliegen}\n` : "\nDer Eintrag im Kalender ist gelöscht, die Zeit wieder frei.\n") +
    (art === "abgesagt_alex" && b.grund ? `\nGrund (ging an den Kunden):\n${b.grund}\n` : "") +
    (linkAlex ? `\nAbsagen (ohne Frist, Kunde bekommt eine Mail):\n${linkAlex}\n` : "") +
    `\nAntworten geht direkt an ${b.name}.\n`;
  const kopfTelegram = { gebucht: "📞 Neuer Termin", abgesagt: "❌ Termin abgesagt", abgesagt_alex: "❌ Termin abgesagt (von dir)" }[art];
  await Promise.all([
    sende(konfig.alex, betreff, text, b.email),
    telegram(
      `${kopfTelegram}: ${wer}\n${kurz(b.beginn)} Uhr, Tel. ${b.telefon}` +
        (art === "gebucht" ? `\n${b.anliegen.slice(0, 300)}` : "") +
        (linkAlex ? `\n\nAbsagen: ${linkAlex}` : ""),
    ),
  ]);
}

// --- .ics --------------------------------------------------------------------

export function ics(b: Buchung): Anhang {
  const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
  const utc = (t: number) => new Date(t * 1000).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const zeilen = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//alexandergraf.de//Buchung//DE",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:${b.token}@alexandergraf.de`,
    `DTSTAMP:${utc(Math.floor(Date.now() / 1000))}`,
    `DTSTART:${utc(b.beginn)}`,
    `DTEND:${utc(b.ende)}`,
    `SUMMARY:${esc(`${b.typ_name} mit Alexander Graf (Telefon)`)}`,
    `DESCRIPTION:${esc(`Alexander Graf ruft Sie an unter ${b.telefon}.\n\nAbsagen: ${absageLink(b)}`)}`,
    "END:VEVENT",
    "END:VCALENDAR",
  ];
  // Zeilen über 75 Byte falten, ohne UTF-8-Zeichen zu zerschneiden.
  const gefaltet = zeilen.map((z) => {
    const teile: string[] = [];
    let buf = Buffer.from(z);
    while (buf.length > 75) {
      let n = 75;
      while (n > 0 && (buf[n] & 0xc0) === 0x80) n--;
      teile.push(buf.subarray(0, n).toString());
      buf = Buffer.concat([Buffer.from(" "), buf.subarray(n)]);
    }
    teile.push(buf.toString());
    return teile.join("\r\n");
  });
  return { name: "termin.ics", typ: "text/calendar; charset=UTF-8; method=PUBLISH", inhalt: gefaltet.join("\r\n") + "\r\n" };
}
