/* Automatischer Abgleich über OneDrive (Microsoft 365 Schulkonto).
 *
 * Standardmäßig AUS – wird nur aktiv, wenn in js/config.js enabled: true und eine clientId stehen.
 *
 * Funktionsweise:
 *  - Anmeldung mit dem Schulkonto (OAuth 2.0 Authorization Code + PKCE, ohne Fremdbibliothek).
 *  - Die Daten (ohne Namen!) werden auf dem Gerät mit dem Abgleich-Passwort verschlüsselt (AES-256-GCM)
 *    und als eine Datei in OneDrive gespeichert. Microsoft sieht nur verschlüsselte Daten.
 *  - Nach jeder Änderung, beim Öffnen und regelmäßig wird die Datei geladen, mit den lokalen Daten
 *    zusammengeführt (pro Datensatz gewinnt die neuere Änderung) und bei Bedarf wieder hochgeladen.
 *  - Gleichzeitige Schreibzugriffe werden über das eTag erkannt (If-Match) und neu zusammengeführt.
 *  - Ohne Internet läuft die App normal weiter; abgeglichen wird, sobald wieder Verbindung besteht.
 */
'use strict';

const Sync = (() => {
  const CFG = (window.MN_CONFIG && window.MN_CONFIG.onedrive) || {};
  const GRAPH = 'https://graph.microsoft.com/v1.0';
  const enabled = () => !!(CFG.enabled && CFG.clientId);
  const authBase = () => `https://login.microsoftonline.com/${CFG.tenant || 'organizations'}/oauth2/v2.0`;
  const scope = () => `${CFG.useAppFolder ? 'Files.ReadWrite.AppFolder' : 'Files.ReadWrite'} offline_access openid profile`;
  const redirectUri = () => CFG.redirectUri || location.origin + location.pathname;
  const fileName = () => CFG.fileName || 'muendliche-noten-abgleich.json';
  const encPath = (p) => p.split('/').filter(Boolean).map(encodeURIComponent).join('/');
  const itemUrl = () => (CFG.useAppFolder
    ? `${GRAPH}/me/drive/special/approot:/${encPath(fileName())}`
    : `${GRAPH}/me/drive/root:/${encPath(`${CFG.folder || 'Apps/Muendliche Noten'}/${fileName()}`)}`);
  const displayPath = () => (CFG.useAppFolder ? `OneDrive › Apps › (App-Ordner) › ${fileName()}` : `OneDrive › ${(CFG.folder || '').split('/').join(' › ')} › ${fileName()}`);

  let meta = { dirty: false, eTag: null, lastSync: null, salt: null, key: null, account: null };
  let tokens = null; // { access, exp, refresh }
  let status = { state: 'off', msg: '' };
  let changeGen = 0;
  let timer = null, debounce = null, running = false, again = false, started = false;

  const b64u = (bytes) => b64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const rnd = (n) => b64u(crypto.getRandomValues(new Uint8Array(n)));
  const saveMeta = () => DB.set('sync', meta);
  const saveTokens = () => DB.set('od-tokens', tokens);
  const active = () => enabled() && !!tokens && !!meta.key;
  const err = (msg, extra = {}) => Object.assign(new Error(msg), extra);

  /* ---------- Status ---------- */
  function setStatus(state, msg = '') {
    status = { state, msg };
    const el = $('#syncStatus');
    if (el) {
      el.className = `syncstat ${state}`;
      el.title = `OneDrive-Abgleich: ${msg}`;
      el.textContent = { ok: '☁ ✓', busy: '☁ …', err: '☁ !', off: '☁' }[state] || '☁';
    }
    const m = $('#syncMsg');
    if (m) m.textContent = msg;
  }

  /* ---------- Anmeldung (PKCE) ---------- */
  async function login() {
    const verifier = rnd(32);
    const challenge = b64u(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
    const state = rnd(16);
    sessionStorage.setItem('mn-oauth', JSON.stringify({ verifier, state, ret: location.hash || '#settings' }));
    const p = new URLSearchParams({
      client_id: CFG.clientId, response_type: 'code', redirect_uri: redirectUri(), response_mode: 'query',
      scope: scope(), state, code_challenge: challenge, code_challenge_method: 'S256', prompt: 'select_account',
    });
    location.assign(`${authBase()}/authorize?${p}`);
  }

  async function handleRedirect() {
    const q = new URLSearchParams(location.search);
    if (!q.has('code') && !q.has('error')) return false;
    const saved = JSON.parse(sessionStorage.getItem('mn-oauth') || 'null');
    sessionStorage.removeItem('mn-oauth');
    history.replaceState(null, '', location.pathname + ((saved && saved.ret) || '#settings'));
    if (q.has('error')) { toast('Anmeldung abgebrochen: ' + (q.get('error_description') || q.get('error'))); return true; }
    if (!saved || saved.state !== q.get('state')) { toast('Anmeldung fehlgeschlagen (ungültige Antwort).'); return true; }
    const t = await tokenRequest({ grant_type: 'authorization_code', code: q.get('code'), redirect_uri: redirectUri(), code_verifier: saved.verifier });
    if (t) toast('Mit OneDrive verbunden');
    return true;
  }

  async function tokenRequest(params) {
    const body = new URLSearchParams({ client_id: CFG.clientId, scope: scope(), ...params });
    const r = await fetch(`${authBase()}/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      console.warn('Token-Anfrage fehlgeschlagen', j);
      if (params.grant_type === 'refresh_token') { tokens = null; await saveTokens(); }
      else toast('Anmeldung fehlgeschlagen: ' + (j.error_description || r.status));
      return null;
    }
    tokens = { access: j.access_token, exp: Date.now() + (Number(j.expires_in || 3600) - 60) * 1000, refresh: j.refresh_token || (tokens && tokens.refresh) };
    if (j.id_token) {
      try {
        const p = JSON.parse(new TextDecoder().decode(unb64(j.id_token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))));
        meta.account = p.preferred_username || p.name || meta.account;
        await saveMeta();
      } catch { /* Anzeige-Name ist optional */ }
    }
    await saveTokens();
    return tokens;
  }

  async function getToken() {
    if (tokens && tokens.access && Date.now() < tokens.exp) return tokens.access;
    if (tokens && tokens.refresh) {
      const t = await tokenRequest({ grant_type: 'refresh_token', refresh_token: tokens.refresh });
      if (t) return t.access;
    }
    throw err('Die Anmeldung ist abgelaufen – bitte in den Einstellungen erneut anmelden.', { login: true });
  }

  /* ---------- Zugriff auf OneDrive (Microsoft Graph) ---------- */
  async function httpErr(r) {
    let detail = '';
    try { detail = (await r.json()).error.message; } catch { /* ohne Details */ }
    const msg = { 401: 'Keine Berechtigung (Anmeldung erneuern)', 403: 'Zugriff verweigert – Freigabe durch die IT prüfen', 412: 'Datei wurde zwischenzeitlich geändert', 507: 'OneDrive-Speicher voll' }[r.status];
    return err(`${msg || 'OneDrive-Fehler ' + r.status}${detail ? ` (${detail})` : ''}`, { status: r.status, login: r.status === 401 });
  }
  const graphTransport = {
    async download() {
      const auth = { Authorization: 'Bearer ' + (await getToken()) };
      const r = await fetch(itemUrl(), { headers: auth, cache: 'no-store' });
      if (r.status === 404) return { exists: false };
      if (!r.ok) throw await httpErr(r);
      const item = await r.json();
      let c;
      try { c = await fetch(item['@microsoft.graph.downloadUrl'], { cache: 'no-store' }); } catch { c = null; }
      if (!c || !c.ok) c = await fetch(`${itemUrl()}:/content`, { headers: auth, cache: 'no-store' });
      if (!c.ok) throw await httpErr(c);
      return { exists: true, eTag: item.eTag, text: await c.text() };
    },
    async upload(text, eTag) {
      const h = { Authorization: 'Bearer ' + (await getToken()), 'Content-Type': 'application/json' };
      if (eTag) h['If-Match'] = eTag;
      const r = await fetch(`${itemUrl()}:/content`, { method: 'PUT', headers: h, body: text });
      if (!r.ok) throw await httpErr(r);
      return { eTag: (await r.json()).eTag };
    },
  };
  let transport = graphTransport;

  /* ---------- Verschlüsselung mit gespeichertem Schlüssel ---------- */
  async function encryptState(obj) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, meta.key, new TextEncoder().encode(JSON.stringify(obj)));
    return JSON.stringify({ format: 'muendliche-noten', kind: 'abgleich', v: 1, created: new Date().toISOString(), salt: meta.salt, iv: b64(iv), data: b64(new Uint8Array(ct)) });
  }
  async function decryptWith(key, file) {
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(file.iv) }, key, unb64(file.data));
    return JSON.parse(new TextDecoder().decode(pt));
  }

  /* ---------- Abgleich ---------- */
  function refreshView() {
    const a = document.activeElement;
    if (a && a.closest && a.closest('#app') && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) {
      // Nicht mitten in einer Eingabe neu zeichnen – erst wenn das Feld verlassen wird.
      a.addEventListener('blur', () => setTimeout(render, 0), { once: true });
    } else render();
  }

  async function syncNow() {
    if (!active()) return;
    if (running) { again = true; return; }
    if (!navigator.onLine) { setStatus('off', 'offline – Abgleich folgt, sobald Internet verfügbar ist'); return; }
    running = true;
    setStatus('busy', 'Abgleich läuft …');
    const startGen = changeGen;
    try {
      for (let attempt = 0; attempt < 4; attempt++) {
        const remote = await transport.download();
        let remoteState = null;
        if (remote.exists) {
          const file = JSON.parse(remote.text);
          if (file.salt !== meta.salt) {
            meta.key = null; meta.salt = null; await saveMeta();
            throw err('Die Datei in OneDrive gehört zu einem anderen Abgleich-Passwort. Bitte das Passwort in den Einstellungen neu eingeben.', { needKey: true });
          }
          remoteState = normalize(await decryptWith(meta.key, file));
        }
        // Zusammenführen und übernehmen ohne Unterbrechung (keine await dazwischen).
        let changed = false;
        if (remoteState) {
          const before = JSON.stringify(S);
          const merged = normalize(mergeState(S, remoteState));
          if (JSON.stringify(merged) !== before) { S = merged; changed = true; }
        }
        if (changed) await flush();
        if (!remote.exists || meta.dirty) {
          try {
            const r = await transport.upload(await encryptState(S), remote.exists ? remote.eTag : null);
            meta.eTag = r.eTag;
          } catch (e) {
            if (e.status === 412 && attempt < 3) { if (changed) refreshView(); continue; } // jemand anderes war schneller → neu zusammenführen
            throw e;
          }
        } else meta.eTag = remote.eTag;
        if (changeGen === startGen) meta.dirty = false;
        meta.lastSync = new Date().toISOString();
        await saveMeta();
        if (changed) refreshView();
        setStatus('ok', `abgeglichen um ${new Date().toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}`);
        break;
      }
    } catch (e) {
      console.warn('Abgleich fehlgeschlagen', e);
      if (e instanceof TypeError) setStatus('off', 'keine Verbindung – nächster Versuch folgt');
      else setStatus('err', e.message);
      if (e.login || e.needKey) render();
    } finally {
      running = false;
      if (again) { again = false; setTimeout(syncNow, 500); }
    }
  }

  function start() {
    if (started) return;
    started = true;
    timer = setInterval(() => { if (document.visibilityState === 'visible') syncNow(); }, Math.max(10, CFG.intervalSeconds || 30) * 1000);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') syncNow(); });
    window.addEventListener('online', () => syncNow());
  }

  /* ---------- Einrichtung ---------- */
  async function setupKey() {
    if (!tokens) return toast('Bitte zuerst mit dem Schulkonto anmelden.');
    setStatus('busy', 'Prüfe OneDrive …');
    let remote;
    try { remote = await transport.download(); } catch (e) { setStatus('err', e.message); return toast(e.message); }
    if (remote.exists) {
      const file = JSON.parse(remote.text);
      const fd = await dialog(`<h2>Abgleich-Passwort eingeben</h2>
        <p class="small muted">In deinem OneDrive liegen bereits abgeglichene Daten. Gib das Abgleich-Passwort ein, das du auf dem ersten Gerät festgelegt hast. Deine Daten auf diesem Gerät werden anschließend damit zusammengeführt.</p>
        <div class="field"><label>Abgleich-Passwort</label><input type="password" name="pw" required autocomplete="current-password"></div>`, { ok: 'Verbinden' });
      if (!fd) return setStatus('off', 'Passwort fehlt');
      const key = await deriveKey(fd.get('pw'), unb64(file.salt));
      try { await decryptWith(key, file); } catch { setStatus('off', 'Passwort fehlt'); return toast('Falsches Abgleich-Passwort.'); }
      meta.key = key; meta.salt = file.salt;
    } else {
      const pw = await askNewPassword('Abgleich-Passwort festlegen',
        'Mit diesem Passwort werden deine Daten auf dem Gerät verschlüsselt, bevor sie in OneDrive gespeichert werden – Microsoft kann sie nicht lesen. Auf jedem weiteren Gerät gibst du es einmal ein.', 'Festlegen');
      if (!pw) return setStatus('off', 'Passwort fehlt');
      const salt = crypto.getRandomValues(new Uint8Array(16));
      meta.salt = b64(salt);
      meta.key = await deriveKey(pw, salt);
    }
    meta.dirty = true;
    changeGen++;
    await saveMeta();
    start();
    await syncNow();
    render();
    toast('Automatischer Abgleich ist eingerichtet');
  }

  async function reset() {
    tokens = null;
    meta = { dirty: false, eTag: null, lastSync: null, salt: null, key: null, account: null };
    if (timer) clearInterval(timer);
    timer = null; started = false;
    await saveTokens(); await saveMeta();
    setStatus('off', 'nicht eingerichtet');
  }

  /* ---------- Einbindung in die App ---------- */
  function markDirty() {
    if (!enabled() || !meta.key) return;
    changeGen++;
    if (!meta.dirty) { meta.dirty = true; saveMeta(); }
    clearTimeout(debounce);
    debounce = setTimeout(syncNow, 2500);
  }

  function settingsHtml() {
    if (!enabled()) return '';
    let body;
    if (!tokens) {
      body = `<p class="small">Ist der Abgleich eingerichtet, speichert die App jede Änderung automatisch <b>verschlüsselt</b> in deinem OneDrive (Schulkonto) und übernimmt Änderungen von deinen anderen Geräten. Export und Import sind dann nicht mehr nötig. <b>Namen werden nie übertragen.</b></p>
        ${meta.key ? '<div class="notice">Die Anmeldung ist abgelaufen. Bitte erneut anmelden – das Abgleich-Passwort bleibt gespeichert.</div>' : ''}
        <div><button class="primary" data-action="od-login">Mit Schulkonto anmelden</button></div>`;
    } else if (!meta.key) {
      body = `<p class="small">Angemeldet${meta.account ? ` als <b>${esc(meta.account)}</b>` : ''}. Lege jetzt das Abgleich-Passwort fest bzw. gib es auf einem weiteren Gerät ein.</p>
        <div class="row"><button class="primary" data-action="od-key">Abgleich-Passwort …</button><button data-action="od-logout">Abmelden</button></div>`;
    } else {
      body = `<p class="small">Verbunden${meta.account ? ` als <b>${esc(meta.account)}</b>` : ''}<br><span class="muted">Datei: ${esc(displayPath())}</span></p>
        <p class="small">Status: <span id="syncMsg">${esc(status.msg || '–')}</span>${meta.lastSync ? ` <span class="muted">· letzter erfolgreicher Abgleich: ${esc(new Date(meta.lastSync).toLocaleString('de-DE'))}</span>` : ''}</p>
        <div class="row"><button class="primary" data-action="od-sync">Jetzt abgleichen</button><button class="danger" data-action="od-logout">Abgleich auf diesem Gerät beenden</button></div>`;
    }
    return `<div class="card stack"><h2>Automatischer Abgleich über OneDrive</h2>${body}</div>`;
  }

  Object.assign(ACTIONS, {
    'od-login': login,
    'od-key': setupKey,
    'od-sync': () => syncNow(),
    async 'od-logout'() {
      if (!(await confirmDlg('Abgleich auf diesem Gerät beenden? Die Daten auf diesem Gerät und in OneDrive bleiben erhalten; das Gerät gleicht nur nicht mehr automatisch ab.', 'Beenden'))) return;
      await reset();
      render();
    },
  });

  async function init() {
    if (!enabled()) return;
    meta = { ...meta, ...((await DB.get('sync')) || {}) };
    tokens = (await DB.get('od-tokens')) || null;
    const el = $('#syncStatus');
    if (el) el.classList.remove('hidden');
    const returned = await handleRedirect();
    if (active()) {
      setStatus('busy', 'Abgleich läuft …');
      start();
      syncNow();
    } else setStatus('off', tokens ? 'Abgleich-Passwort fehlt' : 'nicht eingerichtet');
    if (returned) {
      render();
      if (tokens && !meta.key) setTimeout(setupKey, 300);
    }
  }

  return {
    init, markDirty, settingsHtml, reset, syncNow,
    isActive: active,
    lastSync: () => meta.lastSync,
    // nur für Tests
    _test: { setTransport: (t) => { transport = t; }, setTokens: (t) => { tokens = t; }, meta: () => meta, encryptState, decryptWith },
  };
})();
window.Sync = Sync;
