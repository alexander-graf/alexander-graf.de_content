# Terminbuchung (/termin/)

Kleiner Node-Dienst hinter `/buchung-api/` (Traefik schneidet das Präfix ab).
Node 24 führt die `.ts`-Dateien direkt aus, SQLite ist eingebaut (`node:sqlite`);
Abhängigkeiten: SES-SDK und `qrcode`; für die Belege-PDFs `typst` (im Image per apk).

| Datei | Was |
|---|---|
| `src/server.ts` | HTTP: `/zeiten`, `/buchen`, `/details`, `/absagen`, `/absagen-alex`, `/gesund`, `/portal/*` |
| `src/portal.ts` | Portal für Alex: Sitzung (Cookie), Termine, Absage, Geräte, Routen fürs Abrechnen |
| `src/mautic.ts` | Mautic als Adressbuch: Kontakte fürs Abrechnen lesen, Kunden anlegen/ergänzen |
| `src/belege.ts` | Quittung/Rechnung/Storno: Nummern, PDF (typst), GiroCode, Mails |
| `src/crm.ts` | `/crm/*`: Rechnungsnummern fürs Desktop-CRM aus derselben Reihe |
| `vorlage/beleg.typ` | Satz des Belegs, liest `daten.json` (Texte fertig formatiert); Aussehen wie die Rechnungsvorlage des Desktop-CRM |
| `vorlage/logo.png`, `vorlage/schriften/` | Logo und Schrift Ubuntu (Ubuntu Font Licence, `UFL.txt`) für den Beleg |
| `src/passkey.ts` | WebAuthn-Prüfung ohne Bibliothek (ES256/RS256 mit `node:crypto`) |
| `src/werkzeug.ts` | Fehler, Bremse, Reihenfolge – gemeinsam für Buchung und Portal |
| `src/zeiten.ts` | welche Beginnzeiten frei sind |
| `src/kalender.ts` | Google Kalender per Dienstkonto (JWT ohne Bibliothek), Testkalender |
| `src/feiertage.ts` | bayerische Feiertage |
| `src/mail.ts` | Mails (SES, Rohformat mit .ics), Telegram, Texte |
| `src/db.ts` | SQLite, Löschen nach Frist |
| `../src/content/buchung.json` | Zeitfenster, Regeln, Termintypen (auch im CMS unter „Einstellungen“) |
| `../src/pages/termin/` | die Seiten `/termin/` und `/termin/absagen/` |
| `../src/pages/portal/` | `/portal/` (eigenständige Seite ohne Website-Rahmen), Manifest/Icons in `public/portal/` |
| `test/portal.test.ts` | `npm test`: startet den Dienst im Testmodus, simuliert ein Passkey-Gerät |

Ablauf: Termin ist **sofort verbindlich**. Beim Buchen wird der Kalender frisch
abgefragt, der Eintrag im Buchungskalender angelegt, der Kunde bekommt eine Mail
mit .ics und Absage-Link (`/termin/absagen/?t=…`, bis 2 h vorher), Alex Mail +
Telegram. Je E-Mail-Adresse bzw. Telefonnummer nur ein offener Termin.

Alex' Mail und Telegram enthalten einen eigenen Link `/termin/absagen/?a=…`
(Spalte `token_alex`): zeigt alle Angaben des Kunden, fragt nach einem Grund und
sagt **ohne Frist** ab. Der Kunde bekommt „Termin muss leider ausfallen“ mit dem
Grund. Abgesagt wird nur per POST nach Klick, nie beim Aufruf des Links
(Telegram und Mailprogramme rufen Links vorab auf). Buchungen von vor diesem
Ausbau haben keinen Alex-Link.

## Portal (/portal/)

Anmeldung nur per Passkey, Sitzung als Cookie (`HttpOnly`, `SameSite=Strict`, Pfad
`/buchung-api/portal/`, in der DB nur als SHA-256), abgemeldet nach 7 Tagen ohne Aufruf,
spätestens nach 30 Tagen. POSTs brauchen den Kopf `X-Portal: 1`.

- **Erster Passkey:** `PORTAL_EINRICHTEN` in `.env` setzen (mind. 20 Zeichen, z. B.
  `openssl rand -hex 24`), Container neu starten, am Handy `/portal/?einrichten=<Wert>` öffnen.
  Der Link wirkt nur, solange es noch keinen Passkey gibt; danach kann die Variable leer bleiben.
- **Weitere Geräte:** im Portal unter „Geräte“ (nur angemeldet). Am PC geht Anmelden auch per
  QR-Code mit dem Handy, ohne eigenen Passkey.
- **Handy weg, kein Zugang mehr:** alle Passkeys löschen, dann wieder der Einrichtungslink:
  `docker exec alexander-graf-buchung node -e "new (require('node:sqlite').DatabaseSync)('/daten/buchung.sqlite').exec('DELETE FROM passkeys')"`
- **Am Handy in Chrome einrichten, nicht in Firefox.** Firefox (Android) legt den Passkey nur
  auf dem Gerät ab, nicht im Google-Passwortmanager. Dann findet der QR-Weg vom PC nichts
  („keine Passkeys verfügbar“), und das Handy kann keinen zweiten Passkey anlegen. Abhilfe:
  Passkeys löschen (Befehl oben), in Chrome neu einrichten.
- Am PC: Chrome → „Mit Passkey anmelden“ → „Anderes Gerät“ → QR-Code mit der Kamera-App
  (keine Scanner-App, die zeigt nur den „FIDO:/…“-Text) scannen, Bluetooth an beiden Geräten.
  Firefox unter Linux kann den QR-Weg nicht.
- **PC anmelden aus dem Portal:** „Zugang“ → „QR-Code scannen“ liest den QR-Code des PCs mit der
  Kamera im Browser (BarcodeDetector, nur Chrome) und bietet ihn als Link an (`intent:…;scheme=FIDO`,
  zweiter Versuch mit dem rohen `FIDO:/…`). Android übernimmt dann wie bei der Kamera-App.
  **Ungeprüft am echten Handy** – klappt es nicht, bleibt die Kamera-App.
- Termine sind nach Terminbeginn sortiert. „neu“ = gebucht seit dem letzten Verlassen der Terminliste
  (merkt sich das Gerät in `localStorage`, beim ersten Mal: letzte 24 h).
- Abgesagte Termine lassen sich in der Karte „Aus der Liste löschen“; sonst verschwinden sie
  mit dem 30-Tage-Aufräumen.
- Passkeys und Sitzungen bleiben beim 30-Tage-Aufräumen stehen; Termine nicht.

## Abrechnen (Portal: „Abrechnen“, „Belege“)

- **Abrechnen** listet Termine von heute und den letzten 30 Tagen ohne Beleg. Termintypen mit
  `"kostenlos": true` in `buchung.json` (CMS: Häkchen „Kostenlos“) stehen dort nie, z. B. das Erstgespräch.
  „Ohne Beleg“ nimmt einen Termin heraus (Tabelle `ohne_beleg`), „Ohne Termin abrechnen“ für alles andere.
- Formular: Anschrift in Einzelfeldern wie in Mautic (Anrede, Vorname, Nachname, Firma, Straße, PLZ, Ort,
  Land, E-Mail, Telefon; Pflicht: Nachname oder Firma). Aus einem Termin wird der Name in Vor-/Nachname
  geteilt (letztes Wort = Nachname, bitte prüfen); gab es schon einen Beleg an dieselbe E-Mail, kommen dessen
  Angaben. „Kunden übernehmen“ füllt alle Felder aus Mautic oder dem letzten Beleg (siehe Mautic). Land leer = Deutschland
  (steht dann nicht im Anschriftfeld). Leistungsdatum,
  Positionen mit **Zeit** (`1:30`, `1,5`, `45m` → minutengenau × `BELEG_STUNDENSATZ`) **oder Betrag**.
  **Bar** = Quittung (bezahlt), **Überweisung** = Rechnung mit GiroCode.
- Danach: Mail mit PDF (wenn E-Mail eingetragen), auf dem Display der GiroCode (Kunde überweist mit der
  Banking-App) und ein QR-Code mit dem Link aufs PDF (`/buchung-api/beleg/?t=…`, `BELEG_LINK_TAGE`, Vorgabe 30).
- **Nummern:** eine Reihe für Quittung, Rechnung, Storno, über die Jahre durchlaufend:
  `<Art>-<Initialen Kunde>-<jj><lfd, 6 Stellen>`, Art `RE`/`QU`/`ST`, z. B. `RE-EM-26000042`
  (Initialen = erster Buchstabe von Vor- und Nachname, sonst `KD`; das Storno übernimmt die des Originals). Vergeben in derselben Transaktion wie das PDF (typst läuft
  synchron) → lückenlos. Erste laufende Nummer: `BELEG_START=42`.
  **Quittungen** zeigen ihre Nummer nur im Portal; PDF, Mail und Dateiname nennen das Datum.
- **Leistungsarten:** Klappbox je Position aus `BELEG_LEISTUNGEN` (z. B. `Anfahrt=20;Fernwartung=/Std;Entwicklung=75/Std`):
  Pauschale trägt den Betrag ein, `/Std` erwartet Zeit (ohne Zahl = `BELEG_STUNDENSATZ`). Preise nur in der `.env`.
- **Vorschau:** „Rechnung als Vorschau ansehen“ setzt die Rechnung als PNG-Seiten (`/portal/beleg-vorschau`),
  speichert nichts und verbraucht keine Nummer; aus dem Dialog heraus ausstellen.
- **Bankverbindung** je Beleg abwählbar (Haken im Formular, Spalte `bank`): dann kein Konto im Fuß,
  kein GiroCode, „auf das Ihnen bekannte Konto“ (wie im Desktop-CRM). Ein Storno übernimmt die Wahl.
- **Unveränderlich:** PDF liegt in der Tabelle `belege`; Korrektur nur per „Stornieren“ (eigene Nummer,
  negativer Betrag, Mail an den Kunden, wenn das Original per Mail ging). Belege hängen nicht an der
  Buchung (nur deren Token) und werden **nie** automatisch gelöscht.
- **Belege:** offene Rechnungen mit „Bezahlt“, Suche (Nummer, Name, Firma, E-Mail, Leistung), PDF, QR, Storno.
- Ohne `BELEG_STRASSE`/`BELEG_ORT` stellt das Portal keine Belege aus, ohne `BELEG_IBAN` nur Rechnungen ohne Bankverbindung.

## Mautic als Adressbuch (`src/mautic.ts`)

Das Portal nimmt dieselben Kontakte wie das Desktop-CRM. Zugang per Basic Auth (`MAUTIC_URL`,
`MAUTIC_BENUTZER`, `MAUTIC_PASSWORT`); in Mautic ist dafür der Benutzer `portal` mit der Rolle
„Portal (nur Kontakte)“ angelegt (sehen, anlegen, bearbeiten, nicht löschen). Ohne `MAUTIC_URL` ist alles aus.

- **Liste** „Kunden übernehmen“: Mautic-Kontakte mit `!is:anonymous` und Nachname oder Firma (die
  Newsletter- und Besucher-Kontakte bleiben draußen), dazu Kunden aus Belegen, die in Mautic fehlen
  (gleiche E-Mail oder gleicher Vor-/Nachname/Firma). 5 Minuten zwischengespeichert.
- **Nach dem Beleg** wird der Kunde abgeglichen: gefunden über die Mautic-ID (aus der Liste übernommen und
  Name nicht von Hand geändert), sonst E-Mail (auch anonyme Kontakte, damit nichts doppelt entsteht), sonst
  Vor-/Nachname/Firma. Nicht gefunden → angelegt; gefunden → geänderte Felder nachgetragen. Leere Felder
  löschen nie etwas. Land: nur „Deutschland“ wird als `Germany` geschrieben (Mautic kennt nur seine Liste).
  Telefon geht nach `phone`, gelesen wird `phone`, sonst `mobile`. Die Seite meldet, was passiert ist.
- **Mautic aus/kaputt:** Abrechnen geht trotzdem, Liste nur aus Belegen, Hinweis auf der Seite.

## Rechnungsnummern fürs Desktop-CRM (/crm/)

Das CRM (`~/Projekte/Mautic_CRM`) schreibt weiter Rechnungen, holt die Nummer aber hier: Portal und CRM
teilen eine Reihe (`max(lfd)` über `belege` und `crm_nummern`). Zugang per `Authorization: Bearer
<CRM_SCHLUESSEL>` (mind. 32 Zeichen, `openssl rand -hex 24`); ohne Schlüssel antwortet `/crm/` mit 404.

- `GET /crm/nummer` → `{ naechste }`: nur ansehen (Anzeige und Vorschau im CRM).
- `POST /crm/nummer { initialen, name }` → `{ lfd, nummer }`: reserviert `RE-<ini>-<jj><lfd>`; das CRM
  ruft das erst beim Versand auf.
- `POST /crm/versendet { nummer }`: Rechnung ist raus.
- `POST /crm/freigeben { nummer }`: Versand abgebrochen. Ist die Nummer noch die letzte, wird sie gelöscht
  (keine Lücke); sonst bleibt sie mit `verworfen` stehen, damit die Lücke erklärt ist.

- `POST /crm/archiv { nummer, pdf, anrede, vorname, nachname, firma, strasse, plz, ort, land, email, telefon,
  datum, leistungsdatum, betrag, positionen: [{ text, anz, einzel, betrag }] }` → `{ id, neu }`: legt die
  versendete Rechnung als Beleg ab (`pdf` Base64, Beträge in Cent, Daten `JJJJ-MM-TT`, bis 8 MB). Danach steht
  sie unter „Belege“ wie eine Portal-Rechnung: offen, Bezahlt, Storno (das Storno-PDF macht das Portal, der
  Kunde bekommt es per Mail). Dieselbe Nummer zweimal legt nichts doppelt an.

Ältere CRM-Rechnungen (vor dem Archiv) liegen nur im CRM-Archiv `Gesendet/`.

## Kalender

- **Belegt** zählt alles, was in den Kalendern aus `KALENDER_BELEGT` auf „Beschäftigt“
  steht (Freigabe „Nur Verfügbarkeit“ reicht), plus alles im Buchungskalender.
- **Urlaub**: ganztägigen Eintrag im Buchungskalender anlegen – sperrt den Tag, auch
  wenn er auf „Verfügbar“ steht. Im Hauptkalender sperrt ein ganztägiger Eintrag nur,
  wenn er auf „Beschäftigt“ steht (Google stellt ganztägige standardmäßig auf „Verfügbar“).
- Was Alex in Google an einer Buchung ändert, erfährt der Kunde nicht.
  Löscht Alex einen Eintrag, bleibt die Zeit trotzdem gesperrt (die Buchung steht in SQLite).

## Umgebung (.env auf graf, nie ins Repo)

```
BUCHUNG_GOOGLE_DIENSTKONTO_B64=   # base64 -w0 < dienstkonto.json
BUCHUNG_KALENDER_BUCHUNGEN=       # ID des Kalenders „Buchungen alexandergraf.de“
BUCHUNG_KALENDER_BELEGT=          # kommagetrennt, z. B. die Gmail-Adresse = Hauptkalender
BUCHUNG_TURNSTILE_SITEKEY=
BUCHUNG_TURNSTILE_SECRET=
BUCHUNG_AWS_REGION=eu-central-1
BUCHUNG_AWS_ACCESS_KEY_ID=
BUCHUNG_AWS_SECRET_ACCESS_KEY=
BUCHUNG_TELEGRAM_TOKEN=
BUCHUNG_TELEGRAM_CHAT_ID=
PORTAL_EINRICHTEN=                # Einmal-Schlüssel für den ersten Passkey (siehe Portal)
BELEG_STRASSE=                    # Absender auf Belegen (Pflicht fürs Abrechnen)
BELEG_ORT=                        # „PLZ Ort“
BELEG_IBAN=                       # ohne: Rechnungen nur ohne Bankverbindung
BELEG_LEISTUNGEN=                 # Klappbox, z. B. Anfahrt=20;Fernwartung=/Std;Vor-Ort-Service=/Std
BELEG_BIC=
BELEG_BANK=
BELEG_STUNDENSATZ=                # Euro je Stunde, z. B. 75 oder 72,50
# optional: BELEG_STEUERNUMMER, BELEG_INHABER (Vorgabe Alexander Graf), BELEG_START=42
CRM_SCHLUESSEL=                   # für /crm/ (Desktop-CRM holt Rechnungsnummern), leer = aus
MAUTIC_URL=                       # https://mautic.alexandergraf.de, leer = ohne Mautic
MAUTIC_BENUTZER=                  # portal
MAUTIC_PASSWORT=                  # pass graf/mautic-portal
# optional: BUCHUNG_MAIL_ABSENDER, BUCHUNG_MAIL_AN, BUCHUNG_KALENDER=test
```

Ohne `TURNSTILE_SECRET` lehnt der Dienst jede Buchung ab (außer im Testmodus).

## Lokal

```
cd buchung && npm install
KALENDER=test DATENBANK=/tmp/b.sqlite MAIL_ORDNER=/tmp/mails BASIS_URL=http://localhost:4321 \
  PORTAL_EINRICHTEN=lokal-einrichten-0123456789 \
  BELEG_STRASSE="Musterweg 1" BELEG_ORT="91000 Musterstadt" BELEG_IBAN=DE02120300000000202051 \
  BELEG_BIC=BYLADEM1001 BELEG_STUNDENSATZ=60 npm start
# zweites Terminal, im Repo:
npm run dev        # Vite leitet /buchung-api/ auf Port 8788
```

Portal lokal: `http://localhost:4321/portal/?einrichten=lokal-einrichten-0123456789`
(Passkeys gehen auf `localhost` auch ohne HTTPS). Tests: `npm test`.

`KALENDER=test`: Kalender in der SQLite-Datei, Seite und Mails sagen „Vorschau“.
Mit echtem Google: `KALENDER=google GOOGLE_DIENSTKONTO_DATEI=… KALENDER_BUCHUNGEN=… KALENDER_BELEGT=…`;
Turnstile dann mit Cloudflares Testschlüssel `TURNSTILE_SECRET=1x0000000000000000000000000000000AA`
(Sitekey `1x00000000000000000000AA`).

Lokales `docker compose build buchung` braucht das buildx-Plugin (`additional_contexts`).
