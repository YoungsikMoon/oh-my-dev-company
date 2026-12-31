# Erste Schritte mit Oh My Dev Company

[Alle Sprachen](../README.md) · [English](../../../README.md) · [한국어](../../../README.ko.md)

Mit Oh My Dev Company (OMDC) steuerst du unter Windows x64 ein Entwicklungsteam aus KI-Agenten. Besprich dein Ziel mit der technischen KI-Leitung, prüfe den Vorschlag und entscheide, wann die Arbeit beginnt. Du kannst die Übergaben im Team verfolgen und die Ergebnisse einer unabhängigen Prüfung einsehen.

**Die Benutzeroberfläche ist nur auf Englisch und Koreanisch verfügbar.** Diese Anleitung verwendet die englischen Schaltflächenbezeichnungen.

[![Aufgabenliste und Unterhaltung im englischsprachigen Beispielprojekt zur Bestellverwaltung](../../images/office-en-130.jpg)](../../tour-en.md#workspace)

[Weitere Screenshots der englischen Oberfläche (v1.3.0)](../../tour-en.md)

**Vorschau auf v1.4.0 (noch nicht veröffentlicht)**

Mehrere KI-Mitarbeiter mit derselben Rolle können parallel arbeiten. Du kannst die Nutzung je Teammitglied einsehen. Bei interaktiven Browserprüfungen vergleicht OMDC den Zustand vor und nach der Aktion. Ein unbekanntes CI-Ergebnis bleibt zur Prüfung offen.

Unter **Check test environment** siehst du die lokalen Voraussetzungen. Für den vollständigen Vitest-Lauf kannst du pro Basis-Commit ein vertrauenswürdiges Paket mit dem Testskript `vitest run` freigeben. Beliebige Shell-Befehle sind ausgeschlossen.

## Installation und Updates unter Windows

**Vor einem Update** schließt du OMDC. Sichere aus `%LOCALAPPDATA%\Oh My Dev Company\ai-office-os-data` die Datenbank samt zugehörigen Dateien und alle Arbeitskopien, die du behalten möchtest. Lass den Ordner `codex-home` aus, da er Zugangsdaten enthält.

1. Lade die ZIP-Datei für Windows x64 und die Datei `.sha256` von der [neuesten stabilen Version](https://github.com/YoungsikMoon/oh-my-dev-company/releases/latest) herunter. Vergleiche die SHA-256-Prüfsumme der ZIP-Datei mit dem veröffentlichten Wert.
2. Entpacke das gesamte Archiv in einen neuen Ordner auf deinem PC. OMDC benötigt Microsoft Edge WebView2. Windows kann eine Warnung anzeigen, da die ausführbare Datei nicht digital signiert ist.
3. Öffne `omdc.exe` und wähle beim ersten Start **English**. Unter **Settings → Language · 한국어** kannst du die Sprache der Oberfläche und die der KI-Antworten getrennt einstellen.

## Das Beispielprojekt ausprobieren

Wähle **Open sample project**, um ohne Anmeldung eine simulierte Aufgabe in einem eigenen Fenster zu öffnen. Wenn du bereits Projekte hast, führe im entpackten Ordner `.\omdc.exe --demo` aus.

- Öffne eine Aufgabe. Unter **Workflow** siehst du, wer die Arbeit übernimmt und welche Änderungen bei der Prüfung angefordert wurden.
- Unter **Final report** siehst du zuerst die Änderungen, die Prüfergebnisse und die offenen Risiken. Nach der Prüfung kannst du die Aufgabe mit **Mark complete** abschließen.

Die Namen im Organigramm sind Pseudonyme der KI-Agenten. Unter **Team & roles** kannst du Namen und Aufgaben ändern. Die Namenswahl bedeutet weder, dass die genannten Personen am Projekt beteiligt sind, noch dass sie es empfehlen.

## Am eigenen Projekt arbeiten

1. Wechsle zum Hauptfenster. Installiere eine unterstützte Version von Codex aus dem Microsoft Store. Wähle **Sign in with ChatGPT** und schließe die Anmeldung im Browser ab. Für Codeänderungen brauchst du außerdem Git.
2. Wähle mit **Add project** einen lokalen Ordner aus. Über **Enable director chat** aktivierst du den Chat mit der technischen KI-Leitung.
3. Beschreibe dein Ziel unter **New task → Discuss**. Prüfe den Plan und die freizugebenden Inhalte, bevor du auf **Start task** klickst.

Anweisungen und freigegebene Inhalte werden an OpenAI gesendet. Dabei kann ein Teil deines Nutzungskontingents verbraucht werden. Entferne vor dem Senden vertrauliche Daten. Das Team entwickelt in einer isolierten Git-Arbeitskopie. Sowohl die Übernahme der Änderungen ins ursprüngliche Repository als auch der Push zu GitHub erfordern deine Zustimmung.

Über [**New task → Record external work**](../../tour-en.md#external) kannst du Arbeiten aus anderen Tools zur Prüfung erfassen. OMDC zeigt die eingereichten Ergebnisse getrennt von den eigenen Prüfergebnissen an, ohne dabei die KI aufzurufen oder den ursprünglichen Code zu ändern.
