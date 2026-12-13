---
title: "Der genialste Passwort-Manager für Linux: pass"
description: "Ein detaillierter Einsteiger-Guide für den Standard Unix Password Manager 'pass'. Warum er so genial ist und wie Sie ihn auf Ubuntu, Arch und Fedora installieren und einrichten."
date: 2026-06-09
tags:
  - Linux
  - Sicherheit
  - Passwort-Manager
  - Open-Source
  - Tutorial
draft: false
---

Wer unter Linux nach einem sicheren, flexiblen und minimalistischen Passwort-Manager sucht, kommt an **pass** (dem *Standard Unix Password Manager*) kaum vorbei. Im Gegensatz zu kommerziellen Cloud-Diensten oder monolithischen Desktop-Anwendungen folgt `pass` der klassischen Unix-Philosophie: **Schreibe Programme, die eine Aufgabe gut erledigen.**

In diesem Beitrag zeige ich Ihnen, warum `pass` so genial ist, und führe Sie Schritt für Schritt durch die Installation und Einrichtung auf **Ubuntu**, **Arch Linux** und **Fedora** – komplett anfängertauglich erklärt.

---

## Warum ist `pass` so genial?

Das Prinzip hinter `pass` ist extrem simpel und gerade deshalb so sicher und mächtig:

1. **Keine proprietäre Datenbank:** Jedes Passwort wird als einzelne, mit GnuPG (GPG) verschlüsselte Textdatei abgespeichert. Diese Dateien liegen in einer ganz normalen Ordnerstruktur auf Ihrer Festplatte (standardmäßig in `~/.password-store`).
2. **Git-Integration eingebaut:** Sie können Ihren Passwort-Speicher mit einem einzigen Befehl als Git-Repository initialisieren. Jede Änderung (Passwort hinzugefügt, geändert, gelöscht) wird automatisch versioniert. Sie können es auf Ihr privates GitHub/GitLab-Repository pushen, um es zwischen Ihren Geräten zu synchronisieren.
3. **Volle Kontrolle:** Ihre Passwörter gehören Ihnen. Es gibt keine Cloud-Firma, die gehackt werden kann, und kein proprietäres Format, aus dem Sie Ihre Daten nicht mehr exportieren können.
4. **Erweiterbarkeit:** Es gibt geniale Browser-Erweiterungen (wie *PassFF* für Firefox und Chrome), dmenu/rofi-Skripte für Linux-Window-Manager und hervorragende Smartphone-Apps (wie *Password Store* für Android und iOS).

---

## Schritt 1: Die Installation

Die Installation von `pass` ist auf allen großen Linux-Distributionen extrem einfach, da es in den offiziellen Paketquellen enthalten ist. Öffnen Sie Ihr Terminal und führen Sie den passenden Befehl für Ihre Distribution aus:

### Für Ubuntu / Debian / Pop!_OS
Aktualisieren Sie zuerst Ihre Paketquellen und installieren Sie dann das Paket `pass`:
```bash
sudo apt update
sudo apt install pass
```

### Für Arch Linux / Manjaro / EndeavourOS
Unter Arch können Sie `pass` direkt über `pacman` installieren:
```bash
sudo pacman -S pass
```

### Für Fedora / Nobara
Unter Fedora nutzen Sie den Paketmanager `dnf`:
```bash
sudo dnf install pass
```

---

## Schritt 2: Einen GPG-Schlüssel erstellen (Voraussetzung)

Da `pass` Ihre Passwörter mit **GnuPG (GPG)** verschlüsselt, benötigen Sie einen GPG-Schlüssel auf Ihrem System. Wenn Sie noch keinen haben, ist das gar kein Problem. Wir erstellen jetzt ganz einfach einen.

Geben Sie folgenden Befehl in Ihr Terminal ein:
```bash
gpg --full-generate-key
```

Das Programm stellt Ihnen nun ein paar Fragen. Für Anfänger empfehlen wir folgende Auswahl:
1. **Art des Schlüssels:** `1` (RSA und RSA) wählen oder einfach Enter drücken für die Standardeinstellung.
2. **Schlüssellänge:** `4096` eingeben (das bietet maximale Sicherheit).
3. **Gültigkeit:** Enter drücken (der Schlüssel läuft nie ab) und mit `y` bestätigen.
4. **Name & E-Mail:** Ihren echten Namen und Ihre E-Mail-Adresse eingeben. Diese Daten werden lokal auf Ihrem PC mit dem Schlüssel verknüpft.
5. **Passphrase:** Sie werden nun aufgefordert, eine *Passphrase* (ein sicheres Passwort) für Ihren GPG-Schlüssel einzugeben. **Wichtig:** Dieses Passwort müssen Sie sich gut merken. Es ist Ihr neues "Master-Passwort". Jedes Mal, wenn Sie ein Passwort abrufen wollen, entschlüsselt Ihr GPG-Schlüssel die Datei mithilfe dieser Passphrase.

Nachdem der Schlüssel generiert wurde, zeigt Ihnen das Terminal die Details an. Wir benötigen nun die **GPG-Key-ID**. Sie finden sie in der Ausgabe, sie sieht aus wie eine lange Kette aus Zahlen und Buchstaben. Alternativ können Sie sie jederzeit mit folgendem Befehl anzeigen lassen:
```bash
gpg --list-secret-keys --keyid-format LONG
```

Suchen Sie nach der Zeile, die mit `sec` beginnt. Dort steht etwas wie:
```text
sec   rsa4096/ABC123XYZ789 2026-06-09 [SC]
```
In diesem Fall ist **`ABC123XYZ789`** Ihre GPG-Key-ID. Kopieren Sie sich diesen Wert.

---

## Schritt 3: Den Passwort-Store initialisieren

Jetzt verknüpfen wir Ihren neuen GPG-Schlüssel mit `pass`. Ersetzen Sie `IHRE_KEY_ID` im folgenden Befehl durch die ID, die Sie im vorherigen Schritt kopiert haben:

```bash
pass init IHRE_KEY_ID
```

*Ergebnis:* `pass` hat nun einen versteckten Ordner unter `~/.password-store` angelegt. Ab jetzt ist Ihr Passwort-Manager einsatzbereit.

---

## Schritt 4: Optionale Git-Versionierung aktivieren (sehr empfohlen)

Eines der coolsten Features von `pass` ist die Git-Anbindung. Damit können Sie jede Änderung protokollieren und Ihren Passwort-Store sichern.

Git initialisieren Sie mit:
```bash
pass git init
```

Ab jetzt wird jedes Mal, wenn Sie ein Passwort hinzufügen oder ändern, automatisch ein Git-Commit im Hintergrund erstellt. Sie können später ein Remote-Repository hinzufügen (z. B. auf einem eigenen Server oder einem privaten GitLab/GitHub-Repo):
```bash
pass git remote add origin git@github.com:ihrname/ihr-passwort-repo.git
```
Und Ihre Passwörter verschlüsselt dorthin pushen:
```bash
pass git push -u origin master
```
*(Da alle Dateien mit Ihrem privaten GPG-Schlüssel auf Ihrem PC verschlüsselt werden, bevor sie hochgeladen werden, kann niemand auf GitHub Ihre Passwörter lesen, selbst wenn er das Repository sehen könnte.)*

---

## Schritt 5: Passwörter verwalten (Spickzettel für den Alltag)

Hier sind die wichtigsten Befehle, die Sie im Alltag brauchen:

### 1. Ein neues Passwort hinzufügen
Nehmen wir an, Sie möchten Ihr Passwort für Ihren Gmail-Account speichern. Wir können Ordnerstrukturen nutzen, um Ordnung zu halten:
```bash
pass insert email/gmail
```
Sie werden nun aufgefordert, das Passwort einzugeben (und zur Bestätigung noch einmal). Das war's.

### 2. Ein sicheres Passwort generieren lassen
Sie registrieren sich auf einer neuen Website und brauchen ein starkes Passwort mit z. B. 20 Zeichen? `pass` erledigt das für Sie:
```bash
pass generate social/github 20
```
Das Passwort wird generiert, verschlüsselt abgespeichert und Ihnen im Terminal angezeigt.

### 3. Alle gespeicherten Passwörter anzeigen (Struktur)
Geben Sie einfach `pass` ein:
```bash
pass
```
*Ausgabe:*
```text
Password Store
├── email
│   └── gmail
└── social
    └── github
```

### 4. Ein Passwort abrufen
Um das Passwort im Terminal anzuzeigen:
```bash
pass email/gmail
```
*(Hier werden Sie nach der Passphrase Ihres GPG-Schlüssels gefragt, um die Datei zu entschlüsseln).*

**Tipp für den Alltag:** Wenn Sie das Passwort nicht im Klartext auf dem Bildschirm anzeigen, sondern direkt in Ihre Zwischenablage kopieren möchten (wo es nach 45 Sekunden automatisch wieder gelöscht wird), nutzen Sie die Option `-c`:
```bash
pass -c email/gmail
```

### 5. Ein Passwort löschen
```bash
pass rm email/gmail
```

---

## Fazit

Damit haben Sie einen der sichersten, flexibelsten und ressourcenschonendsten Passwort-Manager eingerichtet, den es gibt. Durch die Verwendung von GPG-Verschlüsselung und einfachen Dateien haben Sie die volle Kontrolle über Ihre sensiblen Daten zurückgewonnen. 

Probieren Sie als nächsten Schritt am besten die Browser-Erweiterung **PassFF** aus – damit lassen sich die Logins im Browser genauso komfortabel ausfüllen wie bei Bitwarden oder 1Password, nur eben komplett unter Ihrer eigenen Flagge.

Viel Spaß beim Ausprobieren. Wenn Sie Fragen zur Einrichtung haben, schreiben Sie mir gerne über das [Kontaktformular](/kontakt/).
