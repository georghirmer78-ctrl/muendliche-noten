/* Konfiguration der App.
 *
 * OneDrive-Abgleich: vorbereitet, aber AUSGESCHALTET.
 * In der aktuellen Version werden Daten per Export/Import abgeglichen.
 *
 * Zum Einschalten (spätere Version, siehe README.md → „OneDrive-Abgleich aktivieren“):
 *   1. Die IT registriert die App im Microsoft-365-Mandanten der Schule und nennt die Client-ID.
 *   2. Hier enabled: true und clientId eintragen.
 *   3. In sw.js die VERSION hochzählen und alles neu hochladen.
 */
window.MN_CONFIG = {
  onedrive: {
    enabled: false,
    clientId: '',                 // „Anwendungs-ID (Client)“ aus der App-Registrierung
    tenant: 'organizations',      // besser: Mandanten-ID (Verzeichnis-ID) der Schule
    useAppFolder: false,          // true = Berechtigung Files.ReadWrite.AppFolder (eigener App-Ordner)
    folder: 'Apps/Muendliche Noten',
    fileName: 'muendliche-noten-abgleich.json',
    intervalSeconds: 30,          // wie oft die App bei geöffnetem Fenster nach Änderungen schaut
  },
};
