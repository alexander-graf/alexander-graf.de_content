---
title: "Handy-Fotos per Kabel auf den Windows-PC sichern: So geht es mit iPhone und Android"
description: "Fotos vom iPhone oder Android-Handy ohne Cloud-Abo auf den eigenen Rechner holen: Schritt für Schritt mit Kabel und Windows, mit den typischen Stolperfallen wie HEIC-Bildern, fehlenden Originalen in iCloud und Ladekabeln, die keine Daten übertragen."
date: 2026-12-18
tags:
  - Datensicherung
  - Smartphone
  - Ratgeber
draft: false
---

Auf vielen Handys liegen Tausende Fotos: die Enkel, der Urlaub, die Hochzeit, das letzte Bild der Mutter. Und bei vielen liegen sie nur dort. Geht das Handy verloren, wird es gestohlen oder fällt ins Wasser, sind sie weg.

Die Hersteller bieten dafür ihre Cloud an, also iCloud bei Apple und Google Fotos bei Android. Das funktioniert, kostet aber ab einer gewissen Menge jeden Monat Geld, und nicht jeder möchte seine privaten Bilder auf fremden Servern haben. Es geht auch anders: mit einem Kabel und dem eigenen Windows-Rechner. Wie, das beschreibe ich hier für beide Welten, denn die Kombination aus iPhone und Windows-PC ist häufiger, als man denkt.

## Vorher: das richtige Kabel

Klingt banal, kostet aber regelmäßig eine halbe Stunde: Viele billige Kabel, besonders die aus Kiosk und Tankstelle, können nur laden und übertragen keine Daten. Das Handy lädt dann am Rechner, aber Windows sieht es nicht. Nehmen Sie das Kabel, das beim Handy dabei war, oder ein Datenkabel aus dem Fachhandel. Und stecken Sie es direkt in den Rechner, nicht in einen USB-Verteiler oder die Tastatur.

## iPhone und Windows-PC

### Einmalig: die App „Apple Geräte“

Damit Windows das iPhone richtig erkennt, braucht es die passenden Treiber. Apple liefert sie mit der kostenlosen App **„Apple Geräte“** (englisch „Apple Devices“) aus dem Microsoft Store. Installieren Sie sie einmal, bevor Sie das iPhone anschließen. Wer noch iTunes installiert hat, hat die Treiber bereits.

### Anschließen und vertrauen

1. iPhone per Kabel anschließen und **entsperren**. Ein gesperrtes iPhone gibt keine Fotos heraus.
2. Auf dem iPhone erscheint die Frage „Diesem Computer vertrauen?“. Tippen Sie auf „Vertrauen“ und geben Sie den Code des iPhones ein.

### Importieren mit der Fotos-App von Windows

Öffnen Sie die App **„Fotos“** von Windows, klicken Sie oben auf **„Importieren“** und wählen Sie das iPhone. Windows zeigt dann alle Bilder an, Sie können alle oder nur neue auswählen und einen Zielordner bestimmen. Der Import dauert bei einigen tausend Fotos durchaus eine Stunde oder länger. Lassen Sie das iPhone dabei entsperrt und am Kabel.

Alternativ taucht das iPhone im Explorer unter „Dieser PC“ auf, und die Fotos liegen dort im Ordner `DCIM`, aufgeteilt auf viele Unterordner. Das funktioniert auch, bricht bei großen Mengen aber gern ab und ist unübersichtlich. Die Fotos-App ist der zuverlässigere Weg.

### Stolperfalle 1: Die Fotos sind gar nicht auf dem iPhone

Wenn iCloud-Fotos eingeschaltet ist und die Einstellung „iPhone-Speicher optimieren“ aktiv ist, liegen auf dem iPhone oft nur verkleinerte Vorschaubilder. Die Originale sind in iCloud. Beim Import fehlen dann viele Bilder, oder es kommen Fehlermeldungen.

Abhilfe: Auf dem iPhone unter „Einstellungen“, Ihr Name, „iCloud“, „Fotos“ die Option **„Originale laden und behalten“** wählen und warten, bis alles heruntergeladen ist. Das braucht genug freien Platz auf dem iPhone und eine Weile im WLAN. Ist der Platz zu knapp, geht es nur über die App iCloud für Windows, die die Fotos direkt aus iCloud auf den Rechner holt.

### Stolperfalle 2: Windows kann die Bilder nicht öffnen

iPhones speichern Fotos meist im Format HEIC. Es spart Platz, aber manche Windows-Rechner zeigen die Dateien nicht an. Zwei Lösungen:

- Für die vorhandenen Fotos: Im Microsoft Store die **„HEIF-Bilderweiterungen“** installieren, dann kann Windows sie anzeigen.
- Für künftige Fotos: Auf dem iPhone unter „Einstellungen“, „Kamera“, „Formate“ auf **„Maximale Kompatibilität“** umstellen. Das iPhone speichert dann JPEG, das jedes Gerät öffnen kann. Die Dateien werden etwas größer.

## Android-Handy und Windows-PC

Bei Android ist es meist einfacher, weil Windows das Handy ohne zusätzliche Software erkennt.

1. Handy per Kabel anschließen und entsperren.
2. Auf dem Handy erscheint eine Meldung zur USB-Verbindung, manchmal nur als kleine Benachrichtigung oben, die Sie herunterziehen müssen. Wählen Sie dort **„Dateiübertragung“** oder „Dateien übertragen“. Steht es auf „Nur laden“, sieht Windows nichts.
3. Im Explorer erscheint das Handy unter „Dieser PC“. Öffnen Sie es, dann „Interner Speicher“ und den Ordner **`DCIM`**, darin `Camera`. Dort liegen die Fotos und Videos der Kamera.
4. Kopieren Sie den Ordner in einen Ordner auf dem Rechner, zum Beispiel `Bilder\Handy 2026`.

Auch hier geht der Import über die Fotos-App von Windows, wenn Ihnen das lieber ist.

### Wo sonst noch Bilder liegen

Nicht alle Bilder liegen in `DCIM`. Bilder, die Sie per WhatsApp bekommen haben, liegen bei aktuellen Android-Versionen unter `Android\media\com.whatsapp\WhatsApp\Media`. Bildschirmfotos liegen oft in `Pictures\Screenshots`, Downloads im Ordner `Download`. Wer auf Nummer sicher gehen will, kopiert zusätzlich den Ordner `Pictures`.

### Vorsicht mit Google Fotos

Wenn Google Fotos auf dem Handy die Funktion „Speicherplatz freigeben“ angeboten oder schon benutzt hat, liegen manche Originale nur noch in der Google-Cloud und nicht mehr auf dem Handy. Die bekommen Sie dann über das Kabel nicht. In diesem Fall die Fotos über photos.google.com oder Google Takeout herunterladen.

## Die Fotos auf dem Rechner sind noch keine Sicherung

Jetzt liegen die Bilder an zwei Orten, auf dem Handy und auf dem Rechner. Das ist schon viel besser als vorher. Aber: Sobald Sie auf dem Handy Platz schaffen und die Fotos dort löschen, gibt es sie wieder nur einmal, nämlich auf der Festplatte des Rechners. Und Festplatten gehen kaputt.

Deshalb gehören die Fotos zusätzlich auf eine externe Festplatte, die nicht dauerhaft am Rechner hängt. Warum ein USB-Stick nicht reicht und warum eine einzelne Kopie keine Sicherung ist, steht in den [sieben Irrtümern über die Datensicherung](/blog/backup-irrtuemer-datensicherung/). Ob Ihre Sicherung im Ernstfall trägt, zeigt der [Backup-Selbsttest](/backup-test/).

**Löschen Sie Fotos vom Handy erst, wenn Sie sie auf dem Rechner geöffnet und durchgesehen haben**, stichprobenartig auch die Videos. Ein abgebrochener Import fällt sonst erst auf, wenn es zu spät ist.

## Ein fester Termin hilft

Am besten wird das zur Gewohnheit, etwa einmal im Monat oder immer nach einem Urlaub. Wer es sich in den Kalender schreibt, hat nie mehr als ein paar Wochen Fotos zu verlieren.

## Wenn es nicht klappt

Erkennt Windows das Handy nicht, bricht der Import ständig ab oder wissen Sie nicht, wo die Fotos aus der Cloud geblieben sind: Rufen Sie mich an, [0179 1577763](tel:+491791577763). Ich richte das mit Ihnen einmal ein, auf Wunsch mit einer externen Festplatte für die Sicherung, sodass Sie es danach selbst können. Mehr auf der Seite [PC- und Laptop-Hilfe](/pc-hilfe/).
