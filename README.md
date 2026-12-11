# Mündliche Noten – Anleitung

Web-App (PWA) zum Erfassen von Unterrichtsbeiträgen und zum Erstellen transparenter Feedbackbögen.
Läuft auf Android (Chrome) und Windows (Edge/Chrome), auch offline.

## Datenschutz auf einen Blick

- **Alle Daten bleiben auf dem Gerät** (im Browser-Speicher). Es gibt keinen Server und keine Cloud.
- Auf GitHub liegt **nur der Programmcode**, keine Schülerdaten.
- In Beiträgen, Noten und Exportdateien stehen **nur Kürzel** (z. B. `12b-07`).
- **Klarnamen** werden getrennt gespeichert und nur auf dem Gerät gehalten, auf dem du sie eingibst (gedacht: dein Windows-PC). Sie werden beim Datenexport nie mitgenommen.
- Exportdateien sind mit deinem Passwort verschlüsselt (AES-256).
- Diktieren läuft über die Tastatur des Geräts. Auf Android in Gboard die **Offline-Spracherkennung** aktivieren, damit keine Audiodaten an Google gehen.
- Bitte kläre mit der Schulleitung bzw. der bzw. dem Datenschutzbeauftragten, ob die Verarbeitung auf deinen (privaten) Geräten genehmigt werden muss.

## 1. Lokal testen (Windows)

Im Ordner `Claude` in PowerShell ausführen:

```powershell
powershell -ExecutionPolicy Bypass -File testserver.ps1
```

Dann im Browser `http://localhost:8765/` öffnen. Beenden mit Strg+C.

## 2. Veröffentlichen auf GitHub Pages (einmalig)

1. Auf https://github.com ein kostenloses Konto anlegen.
2. Rechts oben **+ → New repository**. Name z. B. `muendliche-noten`, Sichtbarkeit **Public** (GitHub Pages ist im kostenlosen Konto nur für öffentliche Repositories verfügbar; es liegt ja nur Code darin). → **Create repository**.
3. Auf der neuen Seite **uploading an existing file** anklicken und **den Inhalt** des Ordners `muendliche-noten` hineinziehen (also `index.html`, `sw.js`, `manifest.webmanifest`, `README.md` und die Ordner `css`, `js`, `icons`). → **Commit changes**.
4. **Settings → Pages**: Bei *Source* „Deploy from a branch“, Branch `main`, Ordner `/ (root)` → **Save**.
5. Nach 1–2 Minuten ist die App erreichbar unter `https://DEIN-NAME.github.io/muendliche-noten/`.

## 3. Installieren

- **Android (Chrome):** Adresse öffnen → Menü ⋮ → **Zum Startbildschirm hinzufügen / App installieren**.
- **Windows (Edge oder Chrome):** Adresse öffnen → in der Adressleiste das Symbol **App installieren** anklicken.

Danach startet die App wie eine normale App und funktioniert auch ohne Internet.

## 4. Arbeitsablauf

1. **Am PC:** Einstellungen ausfüllen (Schule, Lehrkraft, Halbjahresgrenzen prüfen). Kurs anlegen und Namensliste einfügen; die App vergibt Kürzel. Sitzplan anordnen.
2. **Am PC:** *Einstellungen → Daten exportieren* (Passwort vergeben). Die Datei z. B. per USB-Kabel oder über einen dienstlich zugelassenen Weg aufs Handy bringen.
3. **Am Handy:** *Einstellungen → Daten importieren* → Datei wählen → Passwort → „Zusammenführen“. Auf dem Handy erscheinen nur Kürzel im Sitzplan.
4. **Im Unterricht (Handy):** *Erfassen* → auf Plätze tippen (mehrere möglich) → Stufe → Art → Beobachtung tippen oder diktieren → Speichern. Nur Stufe ohne Text geht auch; den Text kannst du später ergänzen (*Beiträge → nur ohne Text*).
5. **Regelmäßig (z. B. wöchentlich):** Auf dem Handy exportieren und am PC importieren („Zusammenführen“). Pro Beitrag gewinnt die jeweils neuere Änderung, Löschungen werden mit übertragen. Das geht in beide Richtungen.
6. **Halbjahresende (PC):** *Noten & Bögen* → Note je Person festlegen, auf der Personenseite den Gesamtkommentar schreiben → **Alle Feedbackbögen** → Drucken bzw. *Als PDF speichern*.

**Wichtig:** Die Daten liegen nur im Browser. Wenn du die Browserdaten löschst oder das Gerät verlierst, sind sie weg. Exportiere deshalb regelmäßig. Die App erinnert dich nach 14 Tagen. Sichere auch die **Namensliste** (*Einstellungen → Namensliste sichern*), und zwar getrennt von den Daten.

## 5. Hinweise in der App

- **Rot:** noch kein Unterrichtsbeitrag im Halbjahr.
- **Orange:** weniger als die Mindestzahl, oder seit X Wochen nicht beobachtet (einstellbar).
- **★:** Vorschlag, wen du in der nächsten Stunde beobachten solltest (die wenigsten bzw. am längsten zurückliegenden Beiträge).

## 6. Updates einspielen

Geänderte Dateien bei GitHub hochladen und in `sw.js` die Zeile `const VERSION = 'mn-v2';` hochzählen (`mn-v3` …). Die installierten Apps laden die neue Version beim nächsten Start mit Internet. Deine Daten bleiben dabei erhalten.

## 7. OneDrive-Abgleich aktivieren (spätere Version)

Die App enthält bereits einen **automatischen Abgleich über OneDrive** (Schulkonto, Microsoft 365). In der aktuellen Version ist er **ausgeschaltet**. Solange `enabled: false` in `js/config.js` steht, ist davon in der App nichts zu sehen, und der Abgleich läuft wie oben beschrieben per Export und Import.

### Wie der Abgleich funktioniert
- Anmeldung mit dem Schulkonto. Die App speichert dann **eine** Datei in deinem OneDrive (Standard: `Apps/Muendliche Noten/muendliche-noten-abgleich.json`).
- Die Datei wird **auf dem Gerät** mit einem eigenen *Abgleich-Passwort* verschlüsselt (AES-256). Sie enthält nur Kürzel, Beiträge, Noten und Einstellungen, **keine Namen**. Microsoft speichert nur verschlüsselte Daten.
- Nach jeder Änderung (ca. 2,5 s Verzögerung), beim Öffnen der App und alle 30 s bei geöffneter App wird abgeglichen. Pro Datensatz gewinnt die neuere Änderung, Löschungen werden übertragen. Speichern zwei Geräte gleichzeitig, erkennt die App das und führt die Daten neu zusammen.
- Ohne Internet arbeitet die App normal weiter und gleicht ab, sobald wieder eine Verbindung besteht.
- Das Abgleich-Passwort gibst du pro Gerät **einmal** ein. Die Anmeldung muss gelegentlich erneuert werden (Vorgabe von Microsoft, typischerweise spätestens nach 24 Stunden Inaktivität bzw. nach den Richtlinien der Schule). Das Passwort bleibt dabei gespeichert.

### Vorher klären
- Schulleitung bzw. Datenschutzbeauftragte: Ist das Speichern einer verschlüsselten, pseudonymisierten Datei im dienstlichen OneDrive zulässig?
- Alle Geräte, auf denen dienstlich personenbezogene Daten verarbeitet werden, der Schule anzeigen (Erklärung zur Nutzung privater Endgeräte).

### Aufgabe der IT (Microsoft-365-Administration der Schule)
1. Im **Microsoft Entra Admin Center** → *Anwendungen → App-Registrierungen → Neue Registrierung*:
   - Name: `Mündliche Noten`
   - Unterstützte Kontotypen: *Nur Konten in diesem Organisationsverzeichnis*
   - Umleitungs-URI: Plattform **Single-Page-Webanwendung (SPA)**, Adresse = genaue Adresse der App, z. B. `https://DEIN-NAME.github.io/muendliche-noten/` (mit Schrägstrich am Ende)
2. *API-Berechtigungen* → Microsoft Graph → **Delegiert**: `Files.ReadWrite`, `offline_access`, `openid`, `profile`.
   Alternativ `Files.ReadWrite.AppFolder` statt `Files.ReadWrite`. Dann erhält die App nur Zugriff auf einen eigenen App-Ordner. Ob das mit Schulkonten funktioniert, vorher testen.
3. Falls Benutzer in der Schule Apps nicht selbst zustimmen dürfen: **Administratorzustimmung erteilen**.
4. Der Lehrkraft mitteilen: **Anwendungs-ID (Client)** und **Verzeichnis-ID (Mandant)**.

### In der App eintragen
In `js/config.js`:
```js
enabled: true,
clientId: 'Anwendungs-ID aus Schritt 4',
tenant: 'Verzeichnis-ID aus Schritt 4',
useAppFolder: false,   // true, wenn die IT Files.ReadWrite.AppFolder vergeben hat
```
Dann in `sw.js` die VERSION hochzählen und die Dateien neu bei GitHub hochladen.

### Einrichten auf den Geräten
1. **Erstes Gerät** (das mit den aktuellsten Daten, z. B. der PC): *Einstellungen → Automatischer Abgleich über OneDrive → Mit Schulkonto anmelden*. Danach ein **Abgleich-Passwort festlegen**. Die Daten werden hochgeladen.
2. **Jedes weitere Gerät:** anmelden und dasselbe Abgleich-Passwort eingeben. Vorhandene Daten auf dem Gerät werden zusammengeführt.
3. Oben in der Kopfzeile zeigt **☁ ✓**, dass der Abgleich funktioniert. **☁ !** bedeutet ein Problem; ein Klick darauf öffnet die Einstellungen mit der Fehlermeldung.

**Weiterhin gilt:** Die Namensliste wird **nie** abgeglichen, sie bleibt auf dem PC. Gelegentlich trotzdem exportieren, als zusätzliche Sicherung.

### Hinweis zum Test
Die Abgleich-Logik ist mit einem simulierten OneDrive getestet: Hochladen, Übernehmen fremder Änderungen, gleichzeitige Änderungen, Löschungen, falsches Passwort, keine Namen in der Datei. **Die Anmeldung bei Microsoft konnte noch nicht getestet werden**, weil dafür die App-Registrierung der Schule nötig ist. Beim ersten echten Einsatz deshalb zunächst mit Testdaten ausprobieren.
