---
title: "Die kleinen Nervereien: Übersetzungsfrage, Fehlermeldungen beim Start, Werbung in Windows und wie Sie sie dauerhaft loswerden"
description: "Firefox fragt bei jeder Seite nach einer Übersetzung, beim Start meldet sich ein längst gelöschtes Programm, Windows will ständig die Einrichtung abschließen: Was ich bei fast jedem Kunden abstelle und wie Sie es selbst machen."
date: 2026-12-21
tags:
  - Windows
  - PC-Hilfe
  - Ratgeber
draft: false
---

Es sind selten die großen Probleme, über die Kunden klagen, wenn ich bei ihnen am Rechner sitze. Es sind die kleinen Dinge, die jeden Tag stören. Eine Meldung, die bei jedem Start kommt und die man wegklickt. Eine Frage, die man nie dauerhaft beantworten kann. Ein Fenster, das immer wieder auftaucht. Einzeln ist das harmlos, zusammen macht es den Rechner zu etwas, das man ungern benutzt.

Ich finde solche Dinge bei fast jedem Kunden, und fast alle lassen sich in ein paar Minuten abstellen. Hier die häufigsten.

## „Diese Seite übersetzen?“ im Browser

Sobald eine Seite in einer anderen Sprache ist, fragt der Browser, ob er sie übersetzen soll. Klickt man auf „Nein“ oder das Kreuz, kommt die Frage bei der nächsten Seite wieder. Kaum ein Laie findet den Weg, sie dauerhaft abzustellen.

**Firefox:** Wenn das Übersetzungsfenster wieder erscheint, klicken Sie darin auf das Zahnrad oben rechts. Dort können Sie wählen, dass eine bestimmte Sprache nie übersetzt werden soll, oder den Haken bei der Option entfernen, die Übersetzung immer anzubieten. Die Beschriftung hat sich zwischen den Firefox-Versionen etwas geändert, sinngemäß steht es dort aber immer. Wer es gründlicher möchte: In die Adresszeile `about:config` eingeben, die Warnung bestätigen, nach `browser.translations.automaticallyPopup` suchen und den Wert per Doppelklick auf `false` setzen. Das Fenster kommt dann nicht mehr von selbst, das Übersetzungssymbol in der Adresszeile bleibt aber, falls Sie es doch einmal brauchen.

**Chrome und Edge:** In den Einstellungen unter „Sprachen“ lässt sich das Angebot zur Übersetzung abschalten oder für einzelne Sprachen festlegen.

## Benachrichtigungen von Webseiten

Unten rechts erscheinen Meldungen wie „Ihr Computer ist infiziert“, „Sie haben gewonnen“ oder Werbung, obwohl gar kein Browser offen ist. Das ist meistens kein Virus, sondern eine Webseite, der man irgendwann auf die Frage „Benachrichtigungen anzeigen?“ mit „Zulassen“ geantwortet hat, oft aus Versehen, weil die Seite das als Bedingung zum Weiterlesen hingestellt hat.

Abstellen lässt sich das im Browser: In Firefox unter „Einstellungen“, „Datenschutz & Sicherheit“, „Berechtigungen“, „Benachrichtigungen“. In Chrome und Edge unter „Datenschutz und Sicherheit“ bzw. „Cookies und Websiteberechtigungen“, dort „Benachrichtigungen“. Entfernen Sie alles, was Sie nicht kennen. Bei der Gelegenheit kann man auch einstellen, dass Seiten gar nicht mehr fragen dürfen.

Gerade bei älteren Menschen sind diese Meldungen gefährlich, weil manche täuschend echt nach Virenwarnung aussehen und eine Telefonnummer nennen. Mehr dazu steht im Artikel über [Telefonbetrug](/blog/eltern-vor-telefonbetrug-schuetzen/).

## Fehlermeldungen beim Start von Programmen, die es nicht mehr gibt

„Die Datei … wurde nicht gefunden.“ „Fehler beim Starten von …“ Bei jedem Hochfahren kommt eine Meldung, man klickt sie weg, und alles läuft. Meistens ist das ein Rest von einem Programm, das deinstalliert wurde, sich aber vorher in den Autostart eingetragen hat, etwa eine alte Druckersoftware, ein Update-Helfer oder die Software zu einem Handy, das man längst nicht mehr hat.

Den Eintrag finden Sie im Task-Manager (Strg, Umschalt und Esc), im Bereich „Autostart“ beziehungsweise „Autostart-Apps“. Was zur Meldung passt, per Rechtsklick deaktivieren. Steht es dort nicht, lohnt ein Blick in die Aufgabenplanung von Windows, denn manche Programme tragen sich auch dort ein. Wie der Autostart den ganzen Rechner bremsen kann, steht im Artikel [Laptop langsam geworden](/blog/laptop-langsam-was-tun/).

## „Lassen Sie uns die Einrichtung Ihres Geräts abschließen“

Nach größeren Updates erscheint bei Windows ein bildschirmfüllender Dialog, der Ihnen ein Microsoft-Konto, OneDrive, Microsoft 365 oder den Edge-Browser nahelegen möchte. Man kann ihn überspringen, er kommt aber wieder.

Abstellen: „Einstellungen“, „System“, „Benachrichtigungen“, ganz unten „Zusätzliche Einstellungen“. Dort die Haken bei den Vorschlägen zur Einrichtung des Geräts und bei Tipps und Vorschlägen entfernen.

## Werbung und Tipps im Startmenü und auf dem Sperrbildschirm

Windows zeigt im Startmenü „Empfehlungen“ für Apps, die Sie nie installiert haben, und auf dem Sperrbildschirm „Wissenswertes, Tipps und Tricks“. Beides lässt sich abschalten:

- „Einstellungen“, „Personalisierung“, „Start“: die Schalter für Empfehlungen, Tipps und Werbung ausschalten.
- „Einstellungen“, „Personalisierung“, „Sperrbildschirm“: als Hintergrund ein eigenes Bild wählen und den Haken bei Wissenswertem, Tipps und Tricks entfernen.

## OneDrive will Ihre Ordner sichern

OneDrive fragt immer wieder, ob es Desktop, Dokumente und Bilder in die Cloud übernehmen soll. Wer das einmal bestätigt, wundert sich später, dass Dateien „verschwinden“ oder der kostenlose Speicher voll ist und Microsoft ein Abo anbietet. Wenn Sie OneDrive nicht bewusst benutzen möchten, sagen Sie hier konsequent Nein. Wer es schon eingeschaltet hat und es rückgängig machen möchte, sollte vorsichtig vorgehen, denn dabei kann es passieren, dass Dateien nur noch in der Cloud liegen. Das mache ich lieber mit Ihnen gemeinsam.

## Wie ich das bei Kunden mache

Bei den meisten Rechnern gehe ich über die einzelnen Einstellungen hinaus. Für Windows gibt es ein bekanntes, quelloffenes Werkzeug des Entwicklers Chris Titus, das „Windows Utility“. Damit lassen sich viele dieser Einstellungen in einem Rutsch setzen: Werbung, Telemetrie, vorinstallierte Apps, die niemand braucht, und eine Reihe kleiner Verbesserungen. Wo es passt, räume ich danach von Hand weiter auf und entferne, was der Hersteller an Zusatzprogrammen mitgeliefert hat. Bei manchen Geräten wirkt das Wunder: Der Rechner startet schneller, ist ruhiger, und es kommen keine Fragen mehr, die niemand gestellt hat.

Für Fortgeschrittene: Das Werkzeug wird über die PowerShell mit Administratorrechten gestartet. Es verändert tief liegende Einstellungen von Windows, darunter auf Wunsch auch das Verhalten von Windows Update. Wer es benutzt, sollte vorher einen Wiederherstellungspunkt anlegen und genau lesen, was er anhakt. Ich empfehle es Laien ausdrücklich nicht zum Ausprobieren, denn ein falscher Haken kann mehr kaputt machen, als er nützt.

## Wenn Sie das erledigt haben möchten

Eine Stunde Aufräumen macht aus einem nervigen Rechner oft wieder einen, den man gern benutzt. Ich mache das bei Ihnen vor Ort oder per Fernwartung, mit Sicherung vorher und einer kurzen Erklärung, was sich geändert hat. Wenn der Lüfter dabei auch noch dauernd läuft, steht im Artikel [Der Lüfter wird nie leise](/blog/pc-luefter-zu-laut/), woran das liegen kann.

Rufen Sie an: [0179 1577763](tel:+491791577763), oder buchen Sie ein [kostenloses Erstgespräch](/termin/). Mehr auf der Seite [PC- und Laptop-Hilfe](/pc-hilfe/).
