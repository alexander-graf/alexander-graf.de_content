# Terminbuchung (/termin/)

Kleiner Node-Dienst hinter `/buchung-api/` (Traefik schneidet das Präfix ab).
Node 24 führt die `.ts`-Dateien direkt aus, SQLite ist eingebaut (`node:sqlite`);
einzige Abhängigkeit ist das SES-SDK.

| Datei | Was |
|---|---|
| `src/server.ts` | HTTP: `/zeiten`, `/buchen`, `/details`, `/absagen`, `/absagen-alex`, `/gesund`, `/portal/*` |
| `src/portal.ts` | Portal für Alex: Sitzung (Cookie), Termine, Absage, Geräte |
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
- Passkeys und Sitzungen bleiben beim 30-Tage-Aufräumen stehen; Termine nicht.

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
# optional: BUCHUNG_MAIL_ABSENDER, BUCHUNG_MAIL_AN, BUCHUNG_KALENDER=test
```

Ohne `TURNSTILE_SECRET` lehnt der Dienst jede Buchung ab (außer im Testmodus).

## Lokal

```
cd buchung && npm install
KALENDER=test DATENBANK=/tmp/b.sqlite MAIL_ORDNER=/tmp/mails BASIS_URL=http://localhost:4321 \
  PORTAL_EINRICHTEN=lokal-einrichten-0123456789 npm start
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
