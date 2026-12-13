---
title: "Windows-PC startet nicht mehr oder hängt in einer Schleife: Was Sie jetzt tun und was Sie lassen sollten"
description: "Schwarzer Bildschirm, endlose automatische Reparatur, blaue Seite mit BitLocker-Schlüssel: Wenn Windows nicht mehr startet, ist meistens nichts verloren. Der Reihe nach, was Sie selbst prüfen können und welche Fehler die Daten kosten."
date: 2026-12-16
tags:
  - Windows
  - PC-Hilfe
  - Ratgeber
draft: false
---

Der Rechner geht an, aber Windows kommt nicht. Oder er startet, zeigt „Automatische Reparatur wird vorbereitet“, startet neu und zeigt es wieder. Oder er bleibt einfach schwarz. In diesem Moment denken die meisten an eines: die Fotos, die Briefe, die Buchhaltung. Viele Anrufe, die ich in solchen Fällen bekomme, beginnen mit „Ist jetzt alles weg?“

Fast immer lautet die Antwort: Nein. Dass Windows nicht startet, heißt in den meisten Fällen nicht, dass die Daten verloren sind. Verloren gehen sie eher durch das, was man in der Aufregung danach tut. Deshalb zuerst die wichtigste Regel:

**Nichts zurücksetzen, nichts neu installieren und nichts formatieren, solange Ihre Daten nicht gesichert sind.** Auch dann nicht, wenn Windows es Ihnen anbietet.

## Zuerst: Was genau passiert?

Die Ursache hängt stark davon ab, an welcher Stelle der Start stehen bleibt. Schauen Sie genau hin, bevor Sie etwas unternehmen.

### Es passiert gar nichts

Keine Lampe, kein Lüfter, kein Ton. Dann fehlt Strom, und das ist meist die harmloseste Variante.

- Steckdose, Steckerleiste und Netzkabel prüfen, gegebenenfalls eine andere Steckdose nehmen.
- Bei einem Tower-PC hinten am Netzteil nachsehen, ob dort ein Schalter auf „0“ steht.
- **Bei einem Laptop:** Netzteil abziehen, den Einschaltknopf 30 Sekunden gedrückt halten, dann das Netzteil wieder anschließen, eine halbe Stunde laden lassen und erneut versuchen. Das löst erstaunlich oft einen Zustand, in dem sich das Gerät „verschluckt“ hat.

### Die Lüfter laufen, aber der Bildschirm bleibt schwarz

Dann läuft der Rechner, aber das Bild kommt nicht an. Bei einem PC: Ist der Bildschirm eingeschaltet, steckt das Kabel fest, und steht der Bildschirm auf dem richtigen Eingang? Bei einem Laptop: Ist der Bildschirm vielleicht nur ganz dunkel gestellt? Ein externer Bildschirm am Laptop zeigt, ob der eingebaute Bildschirm oder der Rechner das Problem ist.

### Das Herstellerlogo kommt, danach eine Fehlermeldung

Meldungen wie „No bootable device“ oder „Kein Startgerät gefunden“ bedeuten, dass der Rechner nichts findet, wovon er starten kann. Die harmlose Ursache: ein USB-Stick, eine Speicherkarte oder eine externe Festplatte, die noch steckt und von der er zu starten versucht. Ziehen Sie alles ab, was nicht Tastatur oder Maus ist, und starten Sie neu.

Hilft das nicht, kann die eingebaute Festplatte selbst nicht mehr erkannt werden. Dann bitte nicht weiter probieren, sondern ausschalten und weiter unten bei „Wenn die Festplatte aufgibt“ lesen.

### „Automatische Reparatur“ oder ein Kreislauf aus Neustarts

Der Rechner kommt bis zum Windows-Logo, dann startet er neu, und wieder, und wieder. Oder er zeigt „Automatische Reparatur wird vorbereitet“ und danach „Ihr PC wurde nicht ordnungsgemäß gestartet“. Häufige Ursachen sind ein Windows-Update, das nicht sauber durchgelaufen ist, ein Treiber, der nach einem Update nicht mehr passt, ein Stromausfall mitten im Update oder Fehler im Dateisystem.

Das ist der häufigste Fall, und er lässt sich oft selbst beheben. Dazu gleich mehr.

### Ein blauer Bildschirm, der nach einem Schlüssel fragt

„BitLocker-Wiederherstellung: Geben Sie den Wiederherstellungsschlüssel für dieses Laufwerk ein.“ Das löst bei vielen echte Panik aus, weil sie nie etwas von BitLocker gehört haben.

Viele neuere Laptops mit Windows 11 verschlüsseln die Festplatte von selbst, sobald man sich mit einem Microsoft-Konto anmeldet. Das ist eigentlich gut: Wird der Laptop gestohlen, kommt niemand an die Daten. Nach einem BIOS-Update, einer Reparatur oder manchmal einfach nach einem Windows-Update will der Rechner dann aber diesen Schlüssel sehen.

Der Schlüssel liegt in aller Regel im Microsoft-Konto. Nehmen Sie ein Handy oder einen anderen Rechner, öffnen Sie die Adresse **aka.ms/myrecoverykey** und melden Sie sich mit dem Microsoft-Konto an, das auf dem gesperrten Rechner benutzt wird. Dort steht der 48-stellige Schlüssel. Die Schlüssel-ID auf dem blauen Bildschirm hilft, den richtigen Eintrag zu finden, wenn dort mehrere stehen. Hat jemand anderes den Rechner eingerichtet, etwa ein Händler oder ein Familienmitglied, liegt der Schlüssel womöglich in dessen Konto.

Ohne diesen Schlüssel kommt niemand mehr an die Daten, auch kein Fachmann und auch nicht Microsoft. Deshalb unten ein Abschnitt zur Vorbeugung.

## Die Reparaturoptionen von Windows

Wenn Windows zweimal hintereinander nicht richtig startet, öffnet es beim dritten Versuch von selbst die Wiederherstellungsumgebung, ein blaues Menü mit „Option auswählen“. Kommt es nicht von selbst, können Sie nachhelfen: Rechner einschalten, sobald das Windows-Logo erscheint, den Einschaltknopf gedrückt halten, bis er aus ist, und das zwei- bis dreimal wiederholen.

Unter „Problembehandlung“ und „Erweiterte Optionen“ finden Sie dann der Reihe nach:

1. **Starthilfe.** Windows sucht selbst nach dem Fehler und repariert ihn. Das ist harmlos und der erste Versuch wert.
2. **Updates deinstallieren.** Hat das Problem nach einem Update angefangen, entfernen Sie hier das letzte Qualitätsupdate, also das kleine monatliche. Erst wenn das nichts bringt, das letzte Funktionsupdate. Ihre Dateien bleiben dabei erhalten.
3. **Systemwiederherstellung.** Setzt Windows auf einen früheren Stand zurück, sofern Wiederherstellungspunkte angelegt wurden. Eigene Dateien wie Fotos und Briefe bleiben unberührt, nur Programme und Einstellungen gehen zurück.
4. **Starteinstellungen**, darin der abgesicherte Modus. Windows startet mit dem Nötigsten. Klappt das, liegt es meist an einem Treiber oder Programm, und Sie haben jetzt die Gelegenheit, Ihre Daten auf eine externe Festplatte zu kopieren.

Was Sie in diesem Menü **nicht** anklicken sollten, solange die Daten nicht gesichert sind: „Diesen PC zurücksetzen“. Es gibt dort zwar eine Variante „Eigene Dateien beibehalten“, aber Programme und vieles andere sind danach weg, und wenn dabei etwas schiefgeht, ist es zu spät.

## Wenn die Festplatte aufgibt

Klackert oder schleift es im Gerät, startet der Rechner extrem langsam und bricht dann ab, oder taucht die Festplatte gar nicht mehr auf, dann bitte: **ausschalten und nicht weiter probieren.** Jeder weitere Startversuch kann einer beschädigten Festplatte den Rest geben. Genauso wenig hilft es, Prüfprogramme laufen zu lassen, die „Fehler beheben“, denn auch die schreiben auf die Platte.

Die Daten lassen sich in vielen Fällen noch retten, indem man die Festplatte ausbaut und an einem anderen Rechner ausliest. Das geht aber nur in Ruhe und mit dem richtigen Werkzeug, und es geht bei einer BitLocker-verschlüsselten Platte nur mit dem Schlüssel.

## Was Sie jetzt tun sollten, solange Ihr Rechner noch läuft

Wenn Sie diesen Artikel lesen, während Ihr Rechner gerade problemlos funktioniert: gut. Drei Dinge, die eine Viertelstunde dauern und im Ernstfall alles entscheiden:

- **BitLocker-Schlüssel sichern.** Rufen Sie aka.ms/myrecoverykey auf und prüfen Sie, ob Ihr Gerät dort steht. Drucken Sie den Schlüssel aus und legen Sie ihn zu Ihren wichtigen Unterlagen. Steht dort nichts, wissen Sie jetzt wenigstens, dass Ihr Rechner nicht verschlüsselt ist oder der Schlüssel woanders liegt.
- **Eine Datensicherung auf eine externe Festplatte**, die nicht ständig angeschlossen ist. Warum ein USB-Stick oder eine einzelne Kopie nicht reicht, steht in den [sieben Irrtümern über die Datensicherung](/blog/backup-irrtuemer-datensicherung/). Ob Ihre Sicherung im Ernstfall trägt, prüft der [Backup-Selbsttest](/backup-test/) in wenigen Minuten.
- **Wiederherstellungspunkte einschalten.** In der Windows-Suche „Wiederherstellungspunkt erstellen“ eingeben, beim Laufwerk C: den Schutz einschalten. Bei vielen Rechnern ist er ab Werk aus.

## Wenn Sie nicht weiterkommen

Wenn Ihr Rechner nicht mehr startet und Sie nicht sicher sind, was Sie als Nächstes tun sollen, rufen Sie mich an, bevor Sie etwas zurücksetzen: [0179 1577763](tel:+491791577763). Oft lässt sich am Telefon schon sagen, ob es ein Updateproblem oder die Festplatte ist. Startet der Rechner gar nicht mehr, hilft keine Fernwartung, dann komme ich vorbei, im Nürnberger Land und in Nürnberg. Mehr dazu auf der Seite [PC- und Laptop-Hilfe](/pc-hilfe/).
