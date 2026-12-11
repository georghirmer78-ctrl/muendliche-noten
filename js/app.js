/* Mündliche Noten – Web-App (PWA)
 * Alle Daten liegen nur lokal im Browser (IndexedDB) dieses Geräts.
 * Abgleich zwischen Geräten: verschlüsselte Export-/Importdatei.
 * Klarnamen liegen getrennt (Schlüssel "names") und werden nie mit den Daten exportiert.
 */
'use strict';

/* ---------- Hilfsfunktionen ---------- */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const now = () => Date.now();
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : now().toString(36) + Math.random().toString(36).slice(2));
const todayISO = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
const fmtDate = (iso) => { if (!iso) return ''; const [y, m, d] = iso.split('-'); return `${d}.${m}.${y}`; };
const fmtShort = (iso) => { if (!iso) return ''; const [, m, d] = iso.split('-'); return `${d}.${m}.`; };
const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
const addDays = (iso, n) => { const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
const num = (x) => (x == null || isNaN(x) ? '–' : x.toFixed(1).replace('.', ','));
const weekday = (iso) => ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'][new Date(iso + 'T12:00:00').getDay()];

const LEVELS = [['pp', '++'], ['p', '+'], ['o', 'o'], ['m', '–'], ['mm', '– –']];
const LVL = Object.fromEntries(LEVELS);

/* ---------- Speicher (IndexedDB) ---------- */
const DB = {
  db: null,
  open() {
    return new Promise((res, rej) => {
      const r = indexedDB.open('muendliche-noten', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('kv');
      r.onsuccess = () => { this.db = r.result; res(); };
      r.onerror = () => rej(r.error);
    });
  },
  get(k) {
    return new Promise((res, rej) => {
      const q = this.db.transaction('kv').objectStore('kv').get(k);
      q.onsuccess = () => res(q.result);
      q.onerror = () => rej(q.error);
    });
  },
  set(k, v) {
    return new Promise((res, rej) => {
      const tx = this.db.transaction('kv', 'readwrite');
      tx.objectStore('kv').put(v, k);
      tx.oncomplete = () => res();
      tx.onerror = () => rej(tx.error);
    });
  },
};

/* ---------- Zustand ---------- */
let S;            // synchronisierte Daten (ohne Namen)
let NAMES = {};   // { studentId: "Name" } – nur auf diesem Gerät
let UI = JSON.parse(localStorage.getItem('mn-ui') || '{}'); // Geräteeinstellungen
const saveUI = () => localStorage.setItem('mn-ui', JSON.stringify(UI));

function defaultYear(startYear) {
  const t = new Date();
  const y = startYear ?? (t.getMonth() >= 7 ? t.getFullYear() : t.getFullYear() - 1);
  return { id: `y-${y}`, name: `${y}/${String(y + 1).slice(2)}`, start: `${y}-09-01`, mid: `${y + 1}-02-15`, end: `${y + 1}-07-31`, updated: 0 };
}
function defaultState() {
  return {
    app: 'muendliche-noten',
    version: 1,
    settings: {
      school: '', teacher: '', logo: '',
      scale: { pp: 14, p: 11, o: 8, m: 5, mm: 2 },
      levelDesc: {
        pp: 'Anforderungen in besonderem Maße erfüllt',
        p: 'Anforderungen voll erfüllt',
        o: 'Anforderungen im Allgemeinen erfüllt',
        m: 'Anforderungen mit Mängeln erfüllt',
        mm: 'Anforderungen nicht erfüllt',
      },
      minEntries: 3, staleWeeks: 3, suggestCount: 4,
      updated: 0,
    },
    categories: ['Frage beantwortet', 'Übungsaufgabe', 'Diskussionsbeitrag', 'Wiederholung / Abfrage', 'Präsentation / Referat', 'Gruppenarbeit']
      .map((name, i) => ({ id: `cat-${i + 1}`, name, order: i, updated: 0 })),
    years: [defaultYear()],
    courses: [],
    entries: [],
    grades: {},
  };
}

let saveTimer;
function persist() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flush, 200);
  if (window.Sync) Sync.markDirty(); // OneDrive-Abgleich (nur aktiv, wenn eingerichtet)
}
function flush() {
  clearTimeout(saveTimer);
  return DB.set('state', S).catch((e) => toast('Speichern fehlgeschlagen: ' + e.message));
}
const saveNames = () => DB.set('names', NAMES);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush(); });

/* ---------- Zugriffe ---------- */
const live = (arr) => (arr || []).filter((x) => !x.deleted);
const touch = (o) => { o.updated = now(); return o; };
const years = () => live(S.years).sort((a, b) => b.start.localeCompare(a.start));
const yearById = (id) => S.years.find((y) => y.id === id);
const courseById = (id) => S.courses.find((c) => c.id === id && !c.deleted);
const studentsOf = (c) => live(c.students).sort((a, b) => a.code.localeCompare(b.code, 'de', { numeric: true }));
const cats = () => live(S.categories).sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
const catName = (id) => (S.categories.find((c) => c.id === id) || {}).name || '';
const hasNames = () => Object.keys(NAMES).length > 0;
const nameOf = (sid) => (!UI.hideNames && NAMES[sid]) || '';
const label = (st) => (nameOf(st.id) ? `${st.code} · ${nameOf(st.id)}` : st.code);
const gradeKey = (cid, hj, sid) => `${cid}|${hj}|${sid}`;
const getGrade = (cid, hj, sid) => S.grades[gradeKey(cid, hj, sid)] || { points: '', comment: '' };
function gradeObj(cid, hj, sid) {
  const k = gradeKey(cid, hj, sid);
  return S.grades[k] || (S.grades[k] = { points: '', comment: '', updated: 0 });
}

function currentPeriod() {
  let y = yearById(UI.yearId);
  if (!y || y.deleted) {
    const t = todayISO();
    y = years().find((x) => t >= x.start && t <= x.end) || years()[0];
    UI.yearId = y.id;
    UI.hj = t < y.mid ? 1 : 2;
    saveUI();
  }
  return { year: y, hj: UI.hj === 2 ? 2 : 1 };
}
const hjRange = (y, hj) => (hj === 1 ? [y.start, addDays(y.mid, -1)] : [y.mid, y.end]);
const inHj = (date, y, hj) => (hj === 1 ? date < y.mid : date >= y.mid);
const hjOfDate = (date, y) => (date < y.mid ? 1 : 2);

/* Statistik eines Kurses im Halbjahr */
function courseStats(c, hj) {
  const y = yearById(c.yearId) || currentPeriod().year;
  const ents = live(S.entries).filter((e) => e.courseId === c.id && inHj(e.date, y, hj));
  const sts = studentsOf(c);
  const per = new Map(sts.map((s) => [s.id, { st: s, list: [], dist: { pp: 0, p: 0, o: 0, m: 0, mm: 0 }, last: null, avg: null, warn: [] }]));
  for (const e of ents) for (const sid of e.studentIds) {
    const p = per.get(sid);
    if (!p) continue;
    p.list.push(e);
    p.dist[e.level]++;
    if (!p.last || e.date > p.last) p.last = e.date;
  }
  const t = todayISO();
  const [hs, he] = hjRange(y, hj);
  const running = t >= hs && t <= he;
  const sc = S.settings.scale;
  for (const p of per.values()) {
    p.list.sort((a, b) => a.date.localeCompare(b.date) || (a.created || 0) - (b.created || 0));
    if (p.list.length) p.avg = p.list.reduce((s, e) => s + Number(sc[e.level]), 0) / p.list.length;
    if (!p.list.length) p.warn.push('none');
    else if (p.list.length < S.settings.minEntries) p.warn.push('few');
    if (running && p.last && daysBetween(p.last, t) > S.settings.staleWeeks * 7) p.warn.push('stale');
  }
  const sug = [...per.values()]
    .sort((a, b) => a.list.length - b.list.length || (a.last || '').localeCompare(b.last || ''))
    .slice(0, S.settings.suggestCount)
    .map((p) => p.st.id);
  const noText = ents.filter((e) => !e.text.trim()).length;
  return { y, ents, per, sug, running, noText };
}

/* ---------- UI-Helfer ---------- */
let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
}

function dialog(html, { ok = 'OK', cancel = 'Abbrechen', danger = false } = {}) {
  return new Promise((resolve) => {
    const d = $('#dialog');
    d.innerHTML = `<form method="dialog">${html}<div class="actions">${cancel ? `<button value="cancel" formnovalidate>${esc(cancel)}</button>` : ''}<button value="ok" class="${danger ? 'danger' : 'primary'}">${esc(ok)}</button></div></form>`;
    const f = d.querySelector('form');
    d.returnValue = '';
    d.onclose = () => resolve(d.returnValue === 'ok' ? new FormData(f) : null);
    d.showModal();
    const first = f.querySelector('input:not([type=hidden]),textarea,select');
    if (first) first.focus();
  });
}
const confirmDlg = (msg, ok = 'Löschen') => dialog(`<p>${msg}</p>`, { ok, danger: true }).then((r) => !!r);

const lvTag = (l) => `<span class="lvtag ${l}" title="${esc(S.settings.levelDesc[l] || '')}">${LVL[l]}</span>`;
function distBar(dist) {
  const n = Object.values(dist).reduce((a, b) => a + b, 0);
  if (!n) return '<span class="muted small">–</span>';
  return `<span class="dist" title="${LEVELS.map(([k, l]) => `${l}: ${dist[k]}`).join('   ')}">${LEVELS.map(([k]) => (dist[k] ? `<i class="${k}" style="width:${(dist[k] / n) * 100}%"></i>` : '')).join('')}</span>`;
}
function warnBadges(p) {
  const s = S.settings;
  return p.warn.map((w) => ({
    none: '<span class="badge red">kein Beitrag</span>',
    few: `<span class="badge orange">unter ${s.minEntries}</span>`,
    stale: `<span class="badge orange">seit ${daysBetween(p.last, todayISO())} Tagen nicht</span>`,
  }[w])).join(' ');
}
const pointsOptions = (sel) => ['<option value="">–</option>', ...Array.from({ length: 16 }, (_, i) => 15 - i).map((p) => `<option value="${p}" ${String(sel) === String(p) ? 'selected' : ''}>${p} P.</option>`)].join('');

/* ---------- Router ---------- */
const app = () => $('#app');
function go(hash) {
  if (location.hash === '#' + hash || (hash === '' && !location.hash)) render();
  else location.hash = hash;
}
function render() {
  const parts = location.hash.replace(/^#/, '').split('/').filter(Boolean).map(decodeURIComponent);
  const [r, ...args] = parts;
  const views = { course: viewCourse, student: viewStudent, settings: viewSettings, newcourse: viewNewCourse, print: viewPrint };
  renderPeriodSelect();
  const html = (views[r] || viewHome)(...args);
  app().innerHTML = html;
  if (r === 'course' && (args[1] || 'erfassen') === 'erfassen') afterCapture();
}
window.addEventListener('hashchange', () => { render(); window.scrollTo(0, 0); });

function renderPeriodSelect() {
  const sel = $('#periodSelect');
  const { year, hj } = currentPeriod();
  sel.innerHTML = years().map((y) => [1, 2].map((h) => `<option value="${y.id}|${h}" ${y.id === year.id && h === hj ? 'selected' : ''}>${esc(y.name)} · ${h}. Hj.</option>`).join('')).join('');
}
document.addEventListener('DOMContentLoaded', () => {
  $('#periodSelect').addEventListener('change', (e) => {
    const [id, h] = e.target.value.split('|');
    UI.yearId = id; UI.hj = Number(h); saveUI();
    const r = location.hash.split('/')[0];
    if (r === '#course' || r === '#student' || r === '#print') {
      // Kurs gehört zu einem Schuljahr: bei Wechsel des Schuljahres zur Startseite
      const c = courseById(decodeURIComponent(location.hash.split('/')[1] || ''));
      if (c && c.yearId !== id) return go('');
    }
    render();
  });
});

/* ---------- Ansicht: Start ---------- */
function viewHome() {
  const { year, hj } = currentPeriod();
  const courses = live(S.courses).filter((c) => c.yearId === year.id).sort((a, b) => a.name.localeCompare(b.name, 'de', { numeric: true }));
  let html = '';
  if (installEvt) html += `<div class="notice info row between"><span>Diese App lässt sich auf dem Gerät installieren.</span><button data-action="install" class="primary">Installieren</button></div>`;
  const totalEntries = live(S.entries).length;
  const synced = window.Sync && Sync.isActive() && Sync.lastSync() && daysBetween(Sync.lastSync().slice(0, 10), todayISO()) <= 14;
  if (totalEntries && !synced && (!UI.lastExport || daysBetween(UI.lastExport, todayISO()) > 14)) {
    html += `<div class="notice"><b>Datensicherung:</b> ${UI.lastExport ? `Letzter Export am ${fmtDate(UI.lastExport)}.` : 'Noch kein Export auf diesem Gerät.'} Die Daten liegen nur im Browser dieses Geräts. <a href="#settings">Jetzt exportieren</a></div>`;
  }
  if (!courses.length) {
    html += `<div class="card stack"><h1>Willkommen</h1>
      <p>Für <b>${esc(year.name)}</b> ist noch kein Kurs angelegt.</p>
      <ol><li>Unter <a href="#settings">Einstellungen</a> Schule, Lehrkraft und die Halbjahresgrenzen prüfen.</li>
      <li>Einen Kurs anlegen (Klasse + Fach) und die Namensliste einfügen. Die App vergibt Kürzel.</li>
      <li>Im Reiter <i>Kurs &amp; Sitzplan</i> die Kürzel auf die Plätze verteilen.</li>
      <li>Im Unterricht unter <i>Erfassen</i> auf Plätze tippen, Stufe wählen, Beobachtung schreiben oder diktieren.</li></ol>
      <p><a class="btn primary" href="#newcourse">+ Kurs anlegen</a></p></div>`;
    return html;
  }
  // Hinweise
  const none = [], few = [], stale = [];
  let noText = 0;
  const cards = courses.map((c) => {
    const st = courseStats(c, hj);
    noText += st.noText;
    let cn = 0, cf = 0, cs = 0;
    for (const p of st.per.values()) {
      const link = `<a class="chip" href="#student/${c.id}/${p.st.id}">${esc(c.name)}: ${esc(label(p.st))}</a>`;
      if (p.warn.includes('none')) { none.push(link); cn++; }
      if (p.warn.includes('few')) { few.push(link); cf++; }
      if (p.warn.includes('stale')) { stale.push(link); cs++; }
    }
    return `<a class="card coursecard" href="#course/${c.id}/erfassen">
      <h2>${esc(c.name)} <span class="muted">· ${esc(c.subject)}</span></h2>
      <div class="muted small">${st.per.size} Schüler/innen · ${st.ents.length} Beiträge im ${hj}. Hj.</div>
      <div class="badges">${cn ? `<span class="badge red">${cn} ohne Beitrag</span>` : ''}${cf ? `<span class="badge orange">${cf} unter ${S.settings.minEntries}</span>` : ''}${cs ? `<span class="badge orange">${cs} lange nicht beobachtet</span>` : ''}${st.noText ? `<span class="badge">${st.noText} ohne Text</span>` : ''}${!cn && !cf && !cs && st.per.size ? '<span class="badge green">alle erfasst</span>' : ''}</div>
    </a>`;
  });
  html += `<div class="row between"><h1>${esc(year.name)} · ${hj}. Halbjahr</h1><a class="btn" href="#newcourse">+ Kurs</a></div>`;
  if (none.length) html += `<div class="notice red"><b>Noch kein Unterrichtsbeitrag (${none.length}):</b><div class="codes">${none.join('')}</div></div>`;
  if (few.length) html += `<div class="notice"><b>Weniger als ${S.settings.minEntries} Beiträge (${few.length}):</b><div class="codes">${few.join('')}</div></div>`;
  if (stale.length) html += `<div class="notice"><b>Seit mehr als ${S.settings.staleWeeks} Wochen nicht beobachtet (${stale.length}):</b><div class="codes">${stale.join('')}</div></div>`;
  if (noText) html += `<div class="notice info">${noText} Beitrag/Beiträge noch ohne Beobachtungstext – im Kurs unter <i>Beiträge</i> mit dem Filter „nur ohne Text“ ergänzen.</div>`;
  html += `<div class="courselist">${cards.join('')}</div>`;
  return html;
}

/* ---------- Ansicht: Kurs anlegen ---------- */
function viewNewCourse() {
  const { year } = currentPeriod();
  return `<div class="card stack"><h1>Kurs anlegen</h1>
    <div class="grid2">
      <div><label for="nc-name">Klasse / Kurs</label><input type="text" id="nc-name" placeholder="z. B. FOS 12b" required></div>
      <div><label for="nc-subject">Fach</label><input type="text" id="nc-subject" placeholder="z. B. BwR, VWL, K"></div>
      <div><label for="nc-year">Schuljahr</label><select id="nc-year">${years().map((y) => `<option value="${y.id}" ${y.id === year.id ? 'selected' : ''}>${esc(y.name)}</option>`).join('')}</select></div>
      <div><label for="nc-prefix">Kürzel-Präfix</label><input type="text" id="nc-prefix" placeholder="z. B. 12b"></div>
    </div>
    <div><label for="nc-names">Namensliste (eine Person pro Zeile, z. B. aus Excel/ASV kopiert)</label>
      <textarea id="nc-names" rows="8" placeholder="Müller, Anna&#10;Schmidt, Ben&#10;…"></textarea>
      <p class="small muted">Die Namen werden <b>nur auf diesem Gerät</b> und getrennt von den Noten gespeichert. In Beiträgen, Export und auf dem Handy erscheinen nur Kürzel (z. B. 12b-01). Ohne Namensliste: Anzahl angeben.</p></div>
    <div class="row"><div><label for="nc-count">Anzahl (nur ohne Namensliste)</label><input type="number" id="nc-count" min="1" max="60" value="25"></div>
      <div><label for="nc-rows">Sitzreihen</label><input type="number" id="nc-rows" min="1" max="12" value="5"></div>
      <div><label for="nc-cols">Plätze pro Reihe</label><input type="number" id="nc-cols" min="1" max="12" value="6"></div></div>
    <div class="row"><button class="primary" data-action="create-course">Kurs anlegen</button><a class="btn" href="#">Abbrechen</a></div>
  </div>`;
}
function parseNames(text) {
  return text.split(/\r?\n/).map((l) => l.replace(/\t+/g, ' ').replace(/\s+/g, ' ').trim()).filter(Boolean);
}
function makeCode(prefix, i) { return `${prefix ? prefix + '-' : ''}${String(i).padStart(2, '0')}`; }
function autoSeat(c) {
  const sts = studentsOf(c);
  sts.forEach((s, i) => {
    const r = Math.floor(i / c.cols), col = i % c.cols;
    s.seat = r < c.rows ? { r, c: col } : null;
    touch(s);
  });
}

/* ---------- Ansicht: Kurs ---------- */
const TABS = [['erfassen', 'Erfassen'], ['uebersicht', 'Übersicht'], ['beitraege', 'Beiträge'], ['noten', 'Noten & Bögen'], ['kurs', 'Kurs & Sitzplan']];
function viewCourse(cid, tab = 'erfassen') {
  const c = courseById(cid);
  if (!c) return '<div class="card">Kurs nicht gefunden. <a href="#">Zur Startseite</a></div>';
  const { hj } = currentPeriod();
  const head = `<div class="row between"><h1>${esc(c.name)} <span class="muted">· ${esc(c.subject)}</span></h1><span class="muted small">${hj}. Halbjahr</span></div>
    <nav class="tabs">${TABS.map(([k, l]) => `<a href="#course/${c.id}/${k}" class="${k === tab ? 'active' : ''}">${l}</a>`).join('')}</nav>`;
  const body = { erfassen: tabCapture, uebersicht: tabOverview, beitraege: tabEntries, noten: tabGrades, kurs: tabCourse }[tab] || tabCapture;
  return head + body(c, hj);
}

/* Sitzplan-Raster */
function seatGrid(c, mode, st) {
  const sts = studentsOf(c);
  const map = new Map();
  for (const s of sts) if (s.seat && s.seat.r < c.rows && s.seat.c < c.cols) map.set(`${s.seat.r}-${s.seat.c}`, s);
  let cells = '';
  for (let r = 0; r < c.rows; r++) for (let col = 0; col < c.cols; col++) {
    const s = map.get(`${r}-${col}`);
    if (s) cells += seatBtn(s, mode, st);
    else if (mode === 'edit') cells += `<button class="seat empty" data-action="ecell" data-r="${r}" data-c="${col}" aria-label="freier Platz">·</button>`;
    else cells += '<div class="seat empty" aria-hidden="true"></div>';
  }
  const loose = sts.filter((s) => !(s.seat && map.get(`${s.seat.r}-${s.seat.c}`) === s));
  return `<div class="board">TAFEL / PULT</div>
    <div class="seatgrid" style="grid-template-columns:repeat(${c.cols},minmax(0,1fr))">${cells}</div>
    ${loose.length ? `<p class="small muted" style="margin-top:.6rem">Ohne Sitzplatz:</p><div class="seatgrid" style="grid-template-columns:repeat(auto-fill,minmax(5rem,1fr))">${loose.map((s) => seatBtn(s, mode, st)).join('')}</div>` : ''}`;
}
function seatBtn(s, mode, st) {
  const nm = nameOf(s.id);
  if (mode === 'edit') {
    return `<button class="seat ${EDIT.pick === s.id ? 'pick' : ''}" data-action="eseat" data-sid="${s.id}">${esc(s.code)}${nm ? `<span class="nm">${esc(nm)}</span>` : ''}</button>`;
  }
  const p = st.per.get(s.id);
  const w = p.warn.includes('none') ? 'w-none' : (p.warn.includes('few') || p.warn.includes('stale') ? 'w-few' : '');
  return `<button class="seat ${w} ${CAP.sel.has(s.id) ? 'sel' : ''}" data-action="seat" data-sid="${s.id}" aria-pressed="${CAP.sel.has(s.id)}">
    ${st.sug.includes(s.id) ? '<span class="star" title="Vorschlag">★</span>' : ''}<span class="cnt">${p.list.length}</span>${esc(s.code)}${nm ? `<span class="nm">${esc(nm)}</span>` : ''}</button>`;
}

/* Erfassen */
const CAP = { courseId: null, sel: new Set(), level: null, cat: null, text: '', date: todayISO(), editId: null };
function resetCap(cid, keepDate) {
  CAP.courseId = cid; CAP.sel = new Set(); CAP.level = null; CAP.text = ''; CAP.editId = null;
  if (!keepDate) { CAP.date = todayISO(); CAP.cat = null; }
}
function tabCapture(c, hj) {
  if (CAP.courseId !== c.id) resetCap(c.id);
  const st = courseStats(c, hj);
  const y = st.y;
  const sts = studentsOf(c);
  if (!sts.length) return `<div class="card">Dieser Kurs hat noch keine Schüler/innen. <a href="#course/${c.id}/kurs">Im Reiter „Kurs &amp; Sitzplan“ hinzufügen</a>.</div>`;
  const dateWarn = CAP.date < y.start || CAP.date > y.end
    ? `<span class="badge red">liegt außerhalb des Schuljahres ${esc(y.name)}</span>`
    : (hjOfDate(CAP.date, y) !== hj ? `<span class="badge orange">zählt zum ${hjOfDate(CAP.date, y)}. Halbjahr</span>` : '');
  const sugTxt = st.sug.map((id) => esc(label(st.per.get(id).st))).join(', ');
  const dayEntries = live(S.entries).filter((e) => e.courseId === c.id && e.date === CAP.date).sort((a, b) => (b.created || 0) - (a.created || 0));
  return `
  <div class="card">
    <div class="row between">
      <div class="row"><label for="capDate" style="margin:0">Stunde vom</label><input type="date" id="capDate" data-change="cap-date" value="${CAP.date}" style="width:auto"> <span class="muted small">${weekday(CAP.date)}</span> ${dateWarn}</div>
      ${CAP.editId ? '<span class="badge orange">Beitrag wird bearbeitet</span>' : ''}
    </div>
    <p class="small muted">★ Vorschlag für diese Stunde: ${sugTxt}</p>
    ${seatGrid(c, 'capture', st)}
    <div class="legend"><span class="l-none">kein Beitrag</span><span class="l-few">unter ${S.settings.minEntries} / lange nicht beobachtet</span><span class="l-sug">Vorschlag</span><span>Zahl = Beiträge im Halbjahr</span></div>
  </div>
  <div class="card capture-form stack" id="capForm">
    <div class="row between"><div><b>Ausgewählt:</b> <span id="capSel"></span></div><button class="link" data-action="clear-sel">Auswahl aufheben</button></div>
    <div class="levels" role="group" aria-label="Bewertungsstufe">${LEVELS.map(([k, l]) => `<button class="lv ${k}" data-action="level" data-l="${k}" title="${esc(S.settings.levelDesc[k])}">${l}</button>`).join('')}</div>
    <div class="codes" role="group" aria-label="Art des Beitrags">${cats().map((k) => `<button class="chip" data-action="cat" data-id="${k.id}">${esc(k.name)}</button>`).join('')}</div>
    <textarea id="capText" data-input="cap-text" rows="3" placeholder="Beobachtung schreiben oder diktieren (Mikrofon-Taste der Tastatur, unter Windows: Win + H)">${esc(CAP.text)}</textarea>
    <div class="row"><button class="primary grow" id="capSave" data-action="save-entry">Speichern</button>${CAP.editId ? '<button data-action="cancel-edit">Abbrechen</button>' : ''}</div>
  </div>
  <div class="card"><h3>Beiträge am ${fmtDate(CAP.date)} (${dayEntries.length})</h3>${dayEntries.length ? dayEntries.map((e) => entryHtml(e, c)).join('') : '<p class="muted small">Noch keine.</p>'}</div>`;
}
function afterCapture() { updateCaptureUI(); }
function updateCaptureUI() {
  if (!$('#capForm')) return;
  const c = courseById(CAP.courseId);
  $$('.seat[data-sid]').forEach((b) => { const on = CAP.sel.has(b.dataset.sid); b.classList.toggle('sel', on); b.setAttribute('aria-pressed', on); });
  const sel = c ? studentsOf(c).filter((s) => CAP.sel.has(s.id)).map((s) => esc(label(s))) : [];
  $('#capSel').innerHTML = sel.length ? sel.join(', ') : '<span class="muted">niemand – auf einen Platz tippen (mehrere möglich)</span>';
  $$('.lv').forEach((b) => b.classList.toggle('on', b.dataset.l === CAP.level));
  $$('[data-action=cat]').forEach((b) => b.classList.toggle('on', b.dataset.id === CAP.cat));
  const save = $('#capSave');
  save.textContent = CAP.editId ? 'Änderung speichern' : (CAP.sel.size > 1 ? `Für ${CAP.sel.size} speichern` : 'Speichern');
}
function saveEntry() {
  const c = courseById(CAP.courseId);
  if (!c) return;
  if (!CAP.sel.size) return toast('Bitte zuerst mindestens eine Person auswählen.');
  if (!CAP.level) return toast('Bitte eine Bewertungsstufe wählen.');
  const text = ($('#capText')?.value || '').trim();
  const data = { date: CAP.date, level: CAP.level, categoryId: CAP.cat, text, studentIds: [...CAP.sel] };
  const y = yearById(c.yearId);
  if (CAP.editId) {
    const e = S.entries.find((x) => x.id === CAP.editId);
    if (e) touch(Object.assign(e, data));
    toast('Änderung gespeichert');
  } else {
    S.entries.push({ id: uid(), courseId: c.id, ...data, created: now(), updated: now() });
    toast(`Gespeichert${y && hjOfDate(CAP.date, y) !== currentPeriod().hj ? ` (zählt zum ${hjOfDate(CAP.date, y)}. Halbjahr)` : ''}${text ? '' : ' – Text kann später ergänzt werden'}`);
  }
  persist();
  resetCap(c.id, true);
  render();
}

function entryHtml(e, c, opts = {}) {
  const sts = new Map(live(c.students).map((s) => [s.id, s]));
  const who = e.studentIds.map((id) => sts.get(id)).filter(Boolean).map((s) => (opts.linkStudents ? `<a href="#student/${c.id}/${s.id}">${esc(label(s))}</a>` : esc(label(s)))).join(', ');
  return `<div class="entry">
    <div class="meta">${lvTag(e.level)} <b>${weekday(e.date)} ${fmtDate(e.date)}</b>${e.categoryId ? ` · ${esc(catName(e.categoryId))}` : ''}${opts.hideWho ? '' : ` · ${who}`}
      <span class="grow"></span><button class="link" data-action="edit-entry" data-id="${e.id}">bearbeiten</button><button class="link" data-action="del-entry" data-id="${e.id}">löschen</button></div>
    <div class="txt ${e.text ? '' : 'missing'}">${e.text ? esc(e.text) : 'noch kein Beobachtungstext'}</div>
  </div>`;
}

/* Übersicht */
function tabOverview(c, hj) {
  const st = courseStats(c, hj);
  const rows = [...st.per.values()].map((p) => `<tr>
    <td><a href="#student/${c.id}/${p.st.id}">${esc(label(p.st))}</a></td>
    <td class="num">${p.list.length}</td>
    <td>${p.last ? fmtDate(p.last) : '–'}</td>
    <td>${distBar(p.dist)}</td>
    <td>${warnBadges(p)} ${st.sug.includes(p.st.id) ? '<span class="badge">★ Vorschlag</span>' : ''}</td></tr>`).join('');
  return `<div class="card"><p class="small muted">${st.ents.length} Beiträge im ${hj}. Halbjahr (${fmtDate(hjRange(st.y, hj)[0])} – ${fmtDate(hjRange(st.y, hj)[1])}). Hinweise: mind. ${S.settings.minEntries} Beiträge, spätestens alle ${S.settings.staleWeeks} Wochen beobachten.</p>
    <div class="tablewrap"><table><thead><tr><th>Schüler/in</th><th class="num">Beiträge</th><th>zuletzt</th><th>Verteilung</th><th>Hinweise</th></tr></thead><tbody>${rows}</tbody></table></div></div>`;
}

/* Beiträge */
function tabEntries(c, hj) {
  const st = courseStats(c, hj);
  let list = [...st.ents].sort((a, b) => b.date.localeCompare(a.date) || (b.created || 0) - (a.created || 0));
  if (UI.onlyMissing) list = list.filter((e) => !e.text.trim());
  return `<div class="card"><div class="row between"><b>${list.length} Beiträge</b>
    <label class="inline"><input type="checkbox" data-change="only-missing" ${UI.onlyMissing ? 'checked' : ''}> nur ohne Text (${st.noText})</label></div>
    ${list.map((e) => entryHtml(e, c, { linkStudents: true })).join('') || '<p class="muted">Keine Beiträge.</p>'}</div>`;
}

/* Noten */
function tabGrades(c, hj) {
  const st = courseStats(c, hj);
  let missingGrade = 0, missingComment = 0;
  const rows = [...st.per.values()].map((p) => {
    const g = getGrade(c.id, hj, p.st.id);
    if (g.points === '') missingGrade++;
    if (!g.comment.trim()) missingComment++;
    return `<tr><td><a href="#student/${c.id}/${p.st.id}">${esc(label(p.st))}</a></td>
      <td class="num">${p.list.length}</td><td>${distBar(p.dist)}</td><td class="num">${num(p.avg)}</td>
      <td><select data-change="grade" data-cid="${c.id}" data-sid="${p.st.id}" style="width:5.5rem">${pointsOptions(g.points)}</select></td>
      <td class="num">${g.comment.trim() ? '✓' : '<span class="muted">–</span>'}</td>
      <td><a href="#print/${c.id}/${p.st.id}">Bogen</a></td></tr>`;
  }).join('');
  return `<div class="card stack">
    <p class="small muted">Ø = Orientierungswert aus der Umrechnung ${LEVELS.map(([k, l]) => `${l}=${S.settings.scale[k]}`).join(', ')} Punkte. Die Note legst du selbst fest. Der Gesamtkommentar wird auf der Seite der Person eingetragen (Name anklicken).</p>
    ${missingGrade || missingComment ? `<div class="notice">${missingGrade ? `${missingGrade} ohne Note` : ''}${missingGrade && missingComment ? ' · ' : ''}${missingComment ? `${missingComment} ohne Gesamtkommentar` : ''}</div>` : '<div class="notice info">Alle Noten und Kommentare sind eingetragen.</div>'}
    <div class="tablewrap"><table><thead><tr><th>Schüler/in</th><th class="num">Beitr.</th><th>Verteilung</th><th class="num">Ø</th><th>Note</th><th class="num">Komm.</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>
    <div><a class="btn primary" href="#print/${c.id}/all">Alle Feedbackbögen (Druckansicht / PDF)</a></div></div>`;
}

/* Kurs & Sitzplan */
const EDIT = { pick: null };
function tabCourse(c) {
  const sts = studentsOf(c);
  return `
  <div class="card stack"><h2>Sitzplan</h2>
    <p class="small muted">Erst ein Kürzel antippen (gelb markiert), dann einen anderen Platz: Die Person wird dorthin gesetzt bzw. getauscht.</p>
    <div class="row">
      <div><label for="cRows">Reihen</label><input type="number" id="cRows" min="1" max="12" value="${c.rows}" data-change="course-dim" data-f="rows"></div>
      <div><label for="cCols">Plätze pro Reihe</label><input type="number" id="cCols" min="1" max="12" value="${c.cols}" data-change="course-dim" data-f="cols"></div>
      <div class="grow"></div>
      <button data-action="unseat" ${EDIT.pick ? '' : 'disabled'}>Platz leeren</button>
      <button data-action="autoseat">Automatisch anordnen</button>
    </div>
    ${seatGrid(c, 'edit')}
  </div>
  <div class="card stack"><h2>Schüler/innen (${sts.length})</h2>
    <p class="small muted">Kürzel werden exportiert und auf allen Geräten angezeigt. Namen bleiben <b>nur auf diesem Gerät</b>${hasNames() ? '' : ' (hier ist keine Namensliste gespeichert)'}.</p>
    <div class="tablewrap"><table><thead><tr><th>Kürzel</th><th>Name (nur dieses Gerät)</th><th></th></tr></thead><tbody>
    ${sts.map((s) => `<tr><td><input type="text" value="${esc(s.code)}" data-change="code" data-sid="${s.id}" style="max-width:9rem"></td>
      <td><input type="text" value="${esc(NAMES[s.id] || '')}" data-change="name" data-sid="${s.id}" placeholder="optional"></td>
      <td><button class="link" data-action="del-student" data-sid="${s.id}">entfernen</button></td></tr>`).join('')}
    </tbody></table></div>
    <div><label for="addNames">Weitere Schüler/innen hinzufügen (ein Name pro Zeile – oder nur eine Zahl für reine Kürzel)</label>
      <textarea id="addNames" rows="3"></textarea></div>
    <div class="row"><div><label for="addPrefix">Kürzel-Präfix</label><input type="text" id="addPrefix" value="${esc(c.prefix || '')}" style="max-width:9rem"></div>
      <div class="grow"></div><button data-action="add-students">Hinzufügen</button></div>
  </div>
  <div class="card stack"><h2>Kursdaten</h2>
    <div class="grid2">
      <div><label>Klasse / Kurs</label><input type="text" value="${esc(c.name)}" data-change="course-f" data-f="name"></div>
      <div><label>Fach</label><input type="text" value="${esc(c.subject)}" data-change="course-f" data-f="subject"></div>
      <div><label>Schuljahr</label><select data-change="course-f" data-f="yearId">${years().map((y) => `<option value="${y.id}" ${y.id === c.yearId ? 'selected' : ''}>${esc(y.name)}</option>`).join('')}</select></div>
    </div>
    <div><button class="danger" data-action="del-course">Kurs löschen</button></div>
  </div>`;
}

/* ---------- Ansicht: Person ---------- */
function viewStudent(cid, sid) {
  const c = courseById(cid);
  const s = c && live(c.students).find((x) => x.id === sid);
  if (!s) return '<div class="card">Nicht gefunden. <a href="#">Zur Startseite</a></div>';
  const { hj } = currentPeriod();
  const st = courseStats(c, hj);
  const p = st.per.get(s.id);
  const g = getGrade(c.id, hj, s.id);
  const list = [...p.list].reverse();
  return `<p><a href="#course/${c.id}/uebersicht">← ${esc(c.name)} · ${esc(c.subject)}</a></p>
  <div class="card stack">
    <div class="row between"><h1>${esc(label(s))}</h1><div class="row"><button data-action="new-for" data-cid="${c.id}" data-sid="${s.id}">+ Beitrag</button><a class="btn" href="#print/${c.id}/${s.id}">Feedbackbogen</a></div></div>
    <div class="row">${warnBadges(p)}</div>
    <div class="row"><span><b>${p.list.length}</b> Beiträge im ${hj}. Hj.</span> ${distBar(p.dist)} <span class="muted">Ø ${num(p.avg)} Punkte (Orientierung)</span></div>
    <div class="row">${LEVELS.map(([k]) => `${lvTag(k)} ${p.dist[k]}`).join(' &nbsp; ')}</div>
  </div>
  <div class="card stack"><h2>Halbjahresbewertung</h2>
    <div><label for="gComment">Gesamtkommentar (Stärken, Entwicklungsfelder) – erscheint auf dem Feedbackbogen</label>
      <textarea id="gComment" rows="5" data-input="comment" data-cid="${c.id}" data-sid="${s.id}">${esc(g.comment)}</textarea></div>
    <div class="row"><label for="gPoints" style="margin:0">Mündliche Note</label><select id="gPoints" data-change="grade" data-cid="${c.id}" data-sid="${s.id}" style="width:6rem">${pointsOptions(g.points)}</select>
      <span class="muted small">Vorschlag aus Ø: ${p.avg == null ? '–' : Math.round(p.avg) + ' P.'}</span></div>
  </div>
  <div class="card"><h2>Unterrichtsbeiträge</h2>${list.map((e) => entryHtml(e, c)).join('') || '<p class="muted">Noch keine.</p>'}</div>`;
}

/* ---------- Ansicht: Feedbackbogen (Druck) ---------- */
function viewPrint(cid, which) {
  const c = courseById(cid);
  if (!c) return '<div class="card">Kurs nicht gefunden.</div>';
  const { hj } = currentPeriod();
  const st = courseStats(c, hj);
  const people = which === 'all' ? [...st.per.values()] : [st.per.get(which)].filter(Boolean);
  const back = which === 'all' ? `#course/${c.id}/noten` : `#student/${c.id}/${which}`;
  const anyNames = people.some((p) => NAMES[p.st.id]);
  return `<div class="printbar no-print">
      <a class="btn" href="${back}">← zurück</a>
      <button class="primary" data-action="print">Drucken / als PDF speichern</button>
      <span class="small muted">Im Druckdialog als Ziel „Als PDF speichern“ wählen. ${people.length} Seite(n).</span>
    </div>
    ${!anyNames && hasNames() === false ? '<div class="notice no-print">Auf diesem Gerät ist keine Namensliste gespeichert – auf den Bögen stehen nur die Kürzel.</div>' : ''}
    ${UI.hideNames ? '<div class="notice no-print">Namen sind ausgeblendet (Einstellungen) – auf den Bögen stehen nur die Kürzel.</div>' : ''}
    ${people.map((p) => sheetHtml(c, p, st.y, hj)).join('')}`;
}
function sheetHtml(c, p, y, hj) {
  const s = S.settings;
  const g = getGrade(c.id, hj, p.st.id);
  const [from, to] = hjRange(y, hj);
  const nm = nameOf(p.st.id);
  return `<section class="sheet">
    <div class="head"><div><div class="school">${esc(s.school || '')}</div>${s.teacher ? `<div>Lehrkraft: ${esc(s.teacher)}</div>` : ''}</div>${s.logo ? `<img src="${s.logo}" alt="">` : ''}</div>
    <h1>Rückmeldung zur mündlichen Note</h1>
    <div class="facts">
      <b>Schüler/in:</b><span>${esc(nm || p.st.code)}</span>
      <b>Klasse:</b><span>${esc(c.name)}</span>
      <b>Fach:</b><span>${esc(c.subject)}</span>
      <b>Zeitraum:</b><span>${esc(y.name)}, ${hj}. Halbjahr (${fmtDate(from)} – ${fmtDate(to)})</span>
    </div>
    <h2>Unterrichtsbeiträge (${p.list.length})</h2>
    ${p.list.length ? `<table><thead><tr><th>Datum</th><th>Art</th><th class="num">Stufe</th><th>Beobachtung</th></tr></thead><tbody>
      ${p.list.map((e) => `<tr><td class="date">${fmtDate(e.date)}</td><td>${esc(catName(e.categoryId))}</td><td class="lvl">${LVL[e.level]}</td><td>${esc(e.text)}</td></tr>`).join('')}
    </tbody></table>` : '<p>Im Halbjahr wurden keine Unterrichtsbeiträge erfasst.</p>'}
    <div class="legendline">Bewertungsstufen: ${LEVELS.map(([k, l]) => `<b>${l}</b> ${esc(s.levelDesc[k])}`).join(' · ')}</div>
    <h2>Gesamteinschätzung</h2>
    <div class="comment">${esc(g.comment)}</div>
    <div class="grade">Mündliche Note: <b>${g.points === '' ? '____' : esc(g.points)} Punkte</b></div>
  </section>`;
}

/* ---------- Ansicht: Einstellungen ---------- */
function viewSettings() {
  const s = S.settings;
  return `<h1>Einstellungen</h1>
  <div class="card stack"><h2>Feedbackbogen</h2>
    <div class="grid2">
      <div><label>Schule</label><input type="text" value="${esc(s.school)}" data-change="set-text" data-k="school" placeholder="z. B. Staatl. FOS/BOS …"></div>
      <div><label>Lehrkraft</label><input type="text" value="${esc(s.teacher)}" data-change="set-text" data-k="teacher"></div>
    </div>
    <div class="row"><div><label>Logo (optional)</label><input type="file" accept="image/*" data-change="logo"></div>
      ${s.logo ? `<img src="${s.logo}" alt="Logo" style="max-height:3rem"><button class="link" data-action="del-logo">Logo entfernen</button>` : ''}</div>
  </div>
  <div class="card stack"><h2>Bewertungsstufen</h2>
    <p class="small muted">Punkte = Umrechnung für den Orientierungswert (Ø). Die Beschreibung steht als Legende auf dem Feedbackbogen.</p>
    ${LEVELS.map(([k, l]) => `<div class="row">${lvTag(k)}<input type="number" min="0" max="15" step="1" value="${s.scale[k]}" data-change="scale" data-l="${k}" aria-label="Punkte für ${l}"><input type="text" class="grow" style="width:auto" value="${esc(s.levelDesc[k])}" data-change="lvdesc" data-l="${k}" aria-label="Beschreibung für ${l}"></div>`).join('')}
  </div>
  <div class="card stack"><h2>Hinweise</h2>
    <div class="row"><input type="number" min="1" max="20" value="${s.minEntries}" data-change="set-num" data-k="minEntries"><span>Mindestzahl an Beiträgen pro Halbjahr</span></div>
    <div class="row"><input type="number" min="1" max="20" value="${s.staleWeeks}" data-change="set-num" data-k="staleWeeks"><span>Warnen, wenn so viele Wochen kein Beitrag erfasst wurde</span></div>
    <div class="row"><input type="number" min="1" max="15" value="${s.suggestCount}" data-change="set-num" data-k="suggestCount"><span>Vorschläge pro Stunde (★)</span></div>
  </div>
  <div class="card stack"><h2>Arten von Beiträgen</h2>
    ${cats().map((k) => `<div class="row"><input type="text" class="grow" style="width:auto" value="${esc(k.name)}" data-change="cat-name" data-id="${k.id}"><button class="link" data-action="del-cat" data-id="${k.id}">entfernen</button></div>`).join('')}
    <div class="row"><input type="text" id="newCat" class="grow" style="width:auto" placeholder="neue Art, z. B. Hausaufgabe vorgestellt"><button data-action="add-cat">Hinzufügen</button></div>
  </div>
  <div class="card stack"><h2>Schuljahre &amp; Halbjahre</h2>
    <p class="small muted">Das 2. Halbjahr beginnt am eingetragenen Datum. Beiträge werden nach ihrem Datum dem Halbjahr zugeordnet.</p>
    <div class="tablewrap"><table><thead><tr><th>Schuljahr</th><th>Beginn</th><th>Beginn 2. Hj.</th><th>Ende</th></tr></thead><tbody>
    ${years().map((y) => `<tr><td><input type="text" value="${esc(y.name)}" data-change="year-f" data-id="${y.id}" data-f="name" style="max-width:7rem"></td>
      ${['start', 'mid', 'end'].map((f) => `<td><input type="date" value="${y[f]}" data-change="year-f" data-id="${y.id}" data-f="${f}"></td>`).join('')}</tr>`).join('')}
    </tbody></table></div>
    <div><button data-action="add-year">+ Nächstes Schuljahr</button></div>
  </div>
  ${window.Sync ? Sync.settingsHtml() : ''}
  <div class="card stack"><h2>Datensicherung &amp; Abgleich zwischen Geräten</h2>
    <p class="small">Alle Daten liegen nur in diesem Browser auf diesem Gerät. Der Export erzeugt eine mit Passwort <b>verschlüsselte</b> Datei (Kurse, Kürzel, Beiträge, Noten, Einstellungen – <b>ohne Namen</b>). Auf dem anderen Gerät importieren: Beim <i>Zusammenführen</i> gewinnt jeweils die neuere Änderung.</p>
    <p class="small muted">Letzter Export auf diesem Gerät: ${UI.lastExport ? fmtDate(UI.lastExport) : 'noch nie'}</p>
    <div class="row"><button class="primary" data-action="export">Daten exportieren</button>${canShareFiles() ? '<button data-action="export-share">Exportieren &amp; teilen</button>' : ''}<button data-action="import">Daten importieren</button></div>
  </div>
  <div class="card stack"><h2>Namensliste (nur dieses Gerät)</h2>
    <p class="small">Auf diesem Gerät sind <b>${Object.keys(NAMES).length}</b> Namen gespeichert. Die Namensliste wird getrennt gesichert und gehört nur auf den PC, auf dem du die Feedbackbögen erstellst.</p>
    <label class="inline"><input type="checkbox" data-change="hide-names" ${UI.hideNames ? 'checked' : ''}> Namen ausblenden (z. B. bei Beamer-Projektion)</label>
    <div class="row"><button data-action="export-names" ${hasNames() ? '' : 'disabled'}>Namensliste sichern</button><button data-action="import-names">Namensliste importieren</button><button class="danger" data-action="wipe-names" ${hasNames() ? '' : 'disabled'}>Namensliste von diesem Gerät löschen</button></div>
  </div>
  <div class="card stack"><h2>App</h2>
    <p class="small muted">${UI.persisted === undefined ? '' : UI.persisted ? 'Der Speicher ist als dauerhaft markiert.' : 'Hinweis: Der Browser hat den Speicher nicht als dauerhaft markiert – bitte regelmäßig exportieren.'}</p>
    ${installEvt ? '<div><button class="primary" data-action="install">App installieren</button></div>' : ''}
    <p class="small muted">Diktieren: Android – Mikrofon-Symbol der Tastatur (für Datenschutz in Gboard „Offline-Spracherkennung“ nutzen); Windows – Taste Win + H im Textfeld.</p>
    <div><button class="danger" data-action="wipe-all">Alle Daten auf diesem Gerät löschen</button></div>
  </div>`;
}

/* ---------- Verschlüsselung & Dateien ---------- */
function b64(bytes) { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); }
function unb64(str) { const s = atob(str); const b = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i); return b; }
async function deriveKey(pw, salt) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 250000, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
async function encryptFile(kind, obj, pw) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(pw, salt);
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(obj)));
  return { format: 'muendliche-noten', kind, v: 1, created: new Date().toISOString(), salt: b64(salt), iv: b64(iv), data: b64(new Uint8Array(ct)) };
}
async function decryptFile(file, pw) {
  const key = await deriveKey(pw, unb64(file.salt));
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(file.iv) }, key, unb64(file.data));
  return JSON.parse(new TextDecoder().decode(pt));
}
function canShareFiles() {
  try { return !!(navigator.canShare && navigator.canShare({ files: [new File(['x'], 'x.json', { type: 'application/json' })] })); } catch { return false; }
}
async function deliver(name, obj, share) {
  const file = new File([JSON.stringify(obj)], name, { type: 'application/json' });
  if (share && canShareFiles()) {
    try { await navigator.share({ files: [file], title: name }); return true; } catch (e) { if (e.name === 'AbortError') return false; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  return true;
}
function pickFile() {
  return new Promise((res) => {
    const i = document.createElement('input');
    i.type = 'file';
    i.onchange = () => res(i.files[0] || null);
    i.click();
  });
}
async function askNewPassword(title, info, okLabel = 'Exportieren') {
  const fd = await dialog(`<h2>${title}</h2><p class="small muted">${info}</p>
    <div class="field"><label>Passwort (mind. 6 Zeichen)</label><input type="password" name="pw" required minlength="6" autocomplete="new-password"></div>
    <div class="field"><label>Passwort wiederholen</label><input type="password" name="pw2" required minlength="6" autocomplete="new-password"></div>
    <p class="small muted">Ohne dieses Passwort lassen sich die Daten nicht mehr entschlüsseln.</p>`, { ok: okLabel });
  if (!fd) return null;
  if (fd.get('pw') !== fd.get('pw2')) { toast('Die Passwörter stimmen nicht überein.'); return null; }
  return fd.get('pw');
}
async function readEncrypted(kind) {
  const f = await pickFile();
  if (!f) return null;
  let file;
  try { file = JSON.parse(await f.text()); } catch { toast('Die Datei ist keine gültige Exportdatei.'); return null; }
  if (file.format !== 'muendliche-noten') { toast('Die Datei stammt nicht aus dieser App.'); return null; }
  if (file.kind !== kind) { toast(kind === 'daten' ? 'Das ist eine Namensliste – bitte unter „Namensliste importieren“ einlesen.' : 'Das ist eine Datendatei – bitte unter „Daten importieren“ einlesen.'); return null; }
  const extra = kind === 'daten' ? `<div class="field"><label class="inline"><input type="radio" name="mode" value="merge" checked> Zusammenführen (empfohlen)</label><br><label class="inline"><input type="radio" name="mode" value="replace"> Alle Daten auf diesem Gerät ersetzen</label></div>` : '';
  const fd = await dialog(`<h2>${kind === 'daten' ? 'Daten' : 'Namensliste'} importieren</h2><p class="small muted">Datei vom ${esc(new Date(file.created).toLocaleString('de-DE'))}</p>
    <div class="field"><label>Passwort</label><input type="password" name="pw" required autocomplete="current-password"></div>${extra}`, { ok: 'Importieren' });
  if (!fd) return null;
  try { return { data: await decryptFile(file, fd.get('pw')), mode: fd.get('mode') }; } catch { toast('Falsches Passwort oder beschädigte Datei.'); return null; }
}

/* Zusammenführen: pro Datensatz gewinnt die neuere Änderung; Löschungen sind Markierungen */
function mergeArr(a = [], b = []) {
  const m = new Map(a.map((x) => [x.id, x]));
  for (const x of b) { const y = m.get(x.id); if (!y || (x.updated || 0) > (y.updated || 0)) m.set(x.id, x); }
  return [...m.values()];
}
function mergeState(a, b) {
  const out = { ...a };
  out.settings = (b.settings?.updated || 0) > (a.settings?.updated || 0) ? b.settings : a.settings;
  out.categories = mergeArr(a.categories, b.categories);
  out.years = mergeArr(a.years, b.years);
  out.entries = mergeArr(a.entries, b.entries);
  const cm = new Map(a.courses.map((c) => [c.id, c]));
  for (const c of b.courses || []) {
    const x = cm.get(c.id);
    if (!x) cm.set(c.id, c);
    else { const base = (c.updated || 0) > (x.updated || 0) ? c : x; cm.set(c.id, { ...base, students: mergeArr(x.students, c.students) }); }
  }
  out.courses = [...cm.values()];
  out.grades = { ...a.grades };
  for (const [k, g] of Object.entries(b.grades || {})) if (!out.grades[k] || (g.updated || 0) > (out.grades[k].updated || 0)) out.grades[k] = g;
  return out;
}
function normalize(st) {
  const d = defaultState();
  st.settings = { ...d.settings, ...st.settings, scale: { ...d.settings.scale, ...(st.settings || {}).scale }, levelDesc: { ...d.settings.levelDesc, ...(st.settings || {}).levelDesc } };
  for (const k of ['categories', 'years', 'courses', 'entries']) st[k] = st[k] || [];
  st.grades = st.grades || {};
  if (!live(st.years).length) st.years.push(defaultYear());
  return st;
}

/* ---------- Aktionen (Klicks) ---------- */
let installEvt = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvt = e; if (!location.hash || location.hash === '#' || location.hash === '#settings') render(); });

const ACTIONS = {
  /* Erfassen */
  seat(el) {
    const id = el.dataset.sid;
    CAP.sel.has(id) ? CAP.sel.delete(id) : CAP.sel.add(id);
    updateCaptureUI();
  },
  level(el) { CAP.level = CAP.level === el.dataset.l ? null : el.dataset.l; updateCaptureUI(); },
  cat(el) { CAP.cat = CAP.cat === el.dataset.id ? null : el.dataset.id; updateCaptureUI(); },
  'clear-sel'() { CAP.sel.clear(); updateCaptureUI(); },
  'save-entry': saveEntry,
  'cancel-edit'() { resetCap(CAP.courseId, true); render(); },
  'edit-entry'(el) {
    const e = S.entries.find((x) => x.id === el.dataset.id);
    if (!e) return;
    Object.assign(CAP, { courseId: e.courseId, sel: new Set(e.studentIds), level: e.level, cat: e.categoryId, text: e.text, date: e.date, editId: e.id });
    go(`course/${e.courseId}/erfassen`);
    setTimeout(() => { const t = $('#capText'); if (t) { t.scrollIntoView({ block: 'center' }); t.focus(); } }, 50);
  },
  async 'del-entry'(el) {
    const e = S.entries.find((x) => x.id === el.dataset.id);
    if (!e || !(await confirmDlg(`Beitrag vom ${fmtDate(e.date)} löschen?`))) return;
    touch(e).deleted = true;
    if (CAP.editId === e.id) resetCap(e.courseId, true);
    persist(); render(); toast('Beitrag gelöscht');
  },
  'new-for'(el) {
    resetCap(el.dataset.cid);
    CAP.sel.add(el.dataset.sid);
    go(`course/${el.dataset.cid}/erfassen`);
  },

  /* Kurs */
  'create-course'() {
    const name = $('#nc-name').value.trim();
    if (!name) return toast('Bitte eine Bezeichnung für den Kurs eingeben.');
    const prefix = $('#nc-prefix').value.trim() || name.replace(/^(FOS|BOS)\s*/i, '').replace(/\s+/g, '');
    const names = parseNames($('#nc-names').value);
    const count = names.length || Math.max(1, Math.min(60, Number($('#nc-count').value) || 0));
    const c = touch({
      id: uid(), yearId: $('#nc-year').value, name, subject: $('#nc-subject').value.trim(), prefix,
      rows: Math.max(1, Math.min(12, Number($('#nc-rows').value) || 5)), cols: Math.max(1, Math.min(12, Number($('#nc-cols').value) || 6)),
      students: [],
    });
    for (let i = 0; i < count; i++) {
      const s = touch({ id: uid(), code: makeCode(prefix, i + 1), seat: null });
      c.students.push(s);
      if (names[i]) NAMES[s.id] = names[i];
    }
    autoSeat(c);
    S.courses.push(c);
    if (names.length) saveNames();
    UI.yearId = c.yearId; saveUI();
    persist();
    toast(`Kurs angelegt (${count} Kürzel)`);
    go(`course/${c.id}/kurs`);
  },
  eseat(el) {
    const c = courseById(location.hash.split('/')[1]);
    const id = el.dataset.sid;
    if (!EDIT.pick) EDIT.pick = id;
    else if (EDIT.pick === id) EDIT.pick = null;
    else {
      const a = c.students.find((s) => s.id === EDIT.pick), b = c.students.find((s) => s.id === id);
      [a.seat, b.seat] = [b.seat, a.seat];
      touch(a); touch(b); persist();
      EDIT.pick = null;
    }
    render();
  },
  ecell(el) {
    if (!EDIT.pick) return toast('Erst ein Kürzel antippen, dann den freien Platz.');
    const c = courseById(location.hash.split('/')[1]);
    const a = c.students.find((s) => s.id === EDIT.pick);
    a.seat = { r: Number(el.dataset.r), c: Number(el.dataset.c) };
    touch(a); persist();
    EDIT.pick = null;
    render();
  },
  unseat() {
    const c = courseById(location.hash.split('/')[1]);
    const a = c.students.find((s) => s.id === EDIT.pick);
    if (a) { a.seat = null; touch(a); persist(); }
    EDIT.pick = null; render();
  },
  async autoseat() {
    if (!(await confirmDlg('Alle Kürzel der Reihe nach neu auf die Plätze verteilen? Die bisherige Anordnung geht verloren.', 'Neu anordnen'))) return;
    const c = courseById(location.hash.split('/')[1]);
    autoSeat(c); persist(); render();
  },
  'add-students'() {
    const c = courseById(location.hash.split('/')[1]);
    const raw = $('#addNames').value.trim();
    if (!raw) return;
    const prefix = $('#addPrefix').value.trim();
    const onlyNum = /^\d+$/.test(raw);
    const names = onlyNum ? Array(Math.min(60, Number(raw))).fill('') : parseNames(raw);
    const used = new Set(live(c.students).map((s) => s.code));
    let i = 1;
    for (const n of names) {
      while (used.has(makeCode(prefix, i))) i++;
      const s = touch({ id: uid(), code: makeCode(prefix, i), seat: null });
      used.add(s.code);
      c.students.push(s);
      if (n) NAMES[s.id] = n;
    }
    c.prefix = prefix; touch(c);
    saveNames(); persist(); render();
    toast(`${names.length} hinzugefügt – bitte im Sitzplan platzieren`);
  },
  async 'del-student'(el) {
    const c = courseById(location.hash.split('/')[1]);
    const s = c.students.find((x) => x.id === el.dataset.sid);
    if (!(await confirmDlg(`${esc(label(s))} aus dem Kurs entfernen? Bereits erfasste Beiträge bleiben bei den anderen beteiligten Personen erhalten.`, 'Entfernen'))) return;
    touch(s).deleted = true; s.seat = null;
    delete NAMES[s.id]; saveNames();
    persist(); render();
  },
  async 'del-course'() {
    const c = courseById(location.hash.split('/')[1]);
    if (!(await confirmDlg(`Kurs „${esc(c.name)} · ${esc(c.subject)}“ mit allen Beiträgen und Noten löschen?`))) return;
    touch(c).deleted = true;
    for (const e of S.entries) if (e.courseId === c.id && !e.deleted) touch(e).deleted = true;
    for (const s of c.students) delete NAMES[s.id];
    saveNames(); persist(); go('');
  },

  /* Druck */
  print() { window.print(); },

  /* Einstellungen */
  'del-logo'() { S.settings.logo = ''; touch(S.settings); persist(); render(); },
  'add-cat'() {
    const n = $('#newCat').value.trim();
    if (!n) return;
    S.categories.push(touch({ id: uid(), name: n, order: S.categories.length }));
    persist(); render();
  },
  'del-cat'(el) { const k = S.categories.find((x) => x.id === el.dataset.id); touch(k).deleted = true; persist(); render(); },
  'add-year'() {
    const last = years()[0];
    const y0 = Number(last.start.slice(0, 4)) + 1;
    const ny = defaultYear(y0);
    if (yearById(ny.id)) { const ex = yearById(ny.id); ex.deleted = false; touch(ex); } else S.years.push(touch(ny));
    persist(); render();
  },
  async export() { await doExport(false); },
  async 'export-share'() { await doExport(true); },
  async import() {
    const r = await readEncrypted('daten');
    if (!r) return;
    await flush();
    S = normalize(r.mode === 'replace' ? r.data : mergeState(S, normalize(r.data)));
    await flush();
    if (window.Sync) Sync.markDirty();
    toast(r.mode === 'replace' ? 'Daten ersetzt' : 'Daten zusammengeführt');
    render();
  },
  async 'export-names'() {
    const pw = await askNewPassword('Namensliste sichern', 'Die Namensliste wird verschlüsselt gespeichert. Bitte nicht auf das Handy übertragen.');
    if (!pw) return;
    await deliver(`muendliche-noten_namensliste_${todayISO()}.json`, await encryptFile('namen', NAMES, pw), false);
  },
  async 'import-names'() {
    const r = await readEncrypted('namen');
    if (!r) return;
    Object.assign(NAMES, r.data); await saveNames();
    toast(`${Object.keys(r.data).length} Namen importiert`); render();
  },
  async 'wipe-names'() {
    if (!(await confirmDlg('Alle Namen von diesem Gerät löschen? Kürzel, Beiträge und Noten bleiben erhalten. Ohne Sicherung lassen sich die Namen nicht wiederherstellen.'))) return;
    NAMES = {}; await saveNames(); render();
  },
  async 'wipe-all'() {
    if (!(await confirmDlg('Wirklich ALLE Daten (Kurse, Beiträge, Noten, Namen) auf diesem Gerät löschen? Das lässt sich nicht rückgängig machen. Vorher exportieren!', 'Alles löschen'))) return;
    if (window.Sync) await Sync.reset(); // Abgleich auf diesem Gerät beenden (OneDrive-Datei bleibt bestehen)
    S = defaultState(); NAMES = {};
    await flush(); await saveNames();
    UI = {}; saveUI(); go('');
  },
  async install() { if (!installEvt) return; installEvt.prompt(); await installEvt.userChoice; installEvt = null; render(); },
};
async function doExport(share) {
  const pw = await askNewPassword('Daten exportieren', 'Die Datei enthält Kurse, Kürzel, Beiträge, Noten und Einstellungen – keine Namen. Sie wird mit diesem Passwort verschlüsselt.');
  if (!pw) return;
  await flush();
  const ok = await deliver(`muendliche-noten_daten_${todayISO()}.json`, await encryptFile('daten', S, pw), share);
  if (ok) { UI.lastExport = todayISO(); saveUI(); toast('Export erstellt'); render(); }
}

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-action]');
  if (!el || el.disabled) return;
  e.preventDefault();
  const fn = ACTIONS[el.dataset.action];
  if (fn) Promise.resolve(fn(el, e)).catch((err) => { console.error(err); toast('Fehler: ' + err.message); });
});

/* ---------- Eingaben ---------- */
let commentTimer;
const ON_INPUT = {
  'cap-text'(el) { CAP.text = el.value; },
  comment(el) {
    const { hj } = currentPeriod();
    const g = gradeObj(el.dataset.cid, hj, el.dataset.sid);
    g.comment = el.value; touch(g);
    clearTimeout(commentTimer); commentTimer = setTimeout(persist, 300);
  },
};
const ON_CHANGE = {
  'cap-date'(el) { if (el.value) { CAP.date = el.value; CAP.text = $('#capText')?.value || CAP.text; render(); } },
  'only-missing'(el) { UI.onlyMissing = el.checked; saveUI(); render(); },
  grade(el) {
    const { hj } = currentPeriod();
    const g = gradeObj(el.dataset.cid, hj, el.dataset.sid);
    g.points = el.value; touch(g); persist(); toast('Note gespeichert');
  },
  'course-dim'(el) {
    const c = courseById(location.hash.split('/')[1]);
    c[el.dataset.f] = Math.max(1, Math.min(12, Number(el.value) || 1));
    for (const s of c.students) if (s.seat && (s.seat.r >= c.rows || s.seat.c >= c.cols)) { s.seat = null; touch(s); }
    touch(c); persist(); render();
  },
  'course-f'(el) {
    const c = courseById(location.hash.split('/')[1]);
    const v = el.value.trim();
    if (el.dataset.f === 'name' && !v) return render();
    c[el.dataset.f] = v; touch(c); persist();
    if (el.dataset.f === 'yearId') { UI.yearId = v; saveUI(); }
    render();
  },
  code(el) {
    const c = courseById(location.hash.split('/')[1]);
    const s = c.students.find((x) => x.id === el.dataset.sid);
    const v = el.value.trim();
    if (!v || live(c.students).some((x) => x.id !== s.id && x.code === v)) { toast('Kürzel leer oder schon vergeben.'); el.value = s.code; return; }
    s.code = v; touch(s); persist();
  },
  name(el) {
    const v = el.value.trim();
    if (v) NAMES[el.dataset.sid] = v; else delete NAMES[el.dataset.sid];
    saveNames();
  },
  'set-text'(el) { S.settings[el.dataset.k] = el.value.trim(); touch(S.settings); persist(); },
  'set-num'(el) { S.settings[el.dataset.k] = Math.max(1, Number(el.value) || 1); touch(S.settings); persist(); },
  scale(el) { S.settings.scale[el.dataset.l] = Math.max(0, Math.min(15, Number(el.value) || 0)); touch(S.settings); persist(); },
  lvdesc(el) { S.settings.levelDesc[el.dataset.l] = el.value.trim(); touch(S.settings); persist(); },
  'cat-name'(el) { const k = S.categories.find((x) => x.id === el.dataset.id); if (el.value.trim()) { k.name = el.value.trim(); touch(k); persist(); } },
  'year-f'(el) {
    const y = yearById(el.dataset.id);
    const v = el.value.trim();
    if (!v) return render();
    const next = { ...y, [el.dataset.f]: v };
    if (!(next.start < next.mid && next.mid <= next.end)) { toast('Bitte Reihenfolge beachten: Beginn < Beginn 2. Hj. ≤ Ende'); return render(); }
    y[el.dataset.f] = v; touch(y); persist(); renderPeriodSelect();
  },
  'hide-names'(el) { UI.hideNames = el.checked; saveUI(); },
  logo(el) {
    const f = el.files[0];
    if (!f) return;
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, 400 / Math.max(img.width, img.height));
      const cv = document.createElement('canvas');
      cv.width = Math.round(img.width * k); cv.height = Math.round(img.height * k);
      cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
      S.settings.logo = cv.toDataURL('image/png');
      touch(S.settings); persist(); render();
      URL.revokeObjectURL(img.src);
    };
    img.src = URL.createObjectURL(f);
  },
};
document.addEventListener('input', (e) => { const k = e.target.dataset?.input; if (k && ON_INPUT[k]) ON_INPUT[k](e.target); });
document.addEventListener('change', (e) => { const k = e.target.dataset?.change; if (k && ON_CHANGE[k]) ON_CHANGE[k](e.target); });

/* ---------- Start ---------- */
(async function init() {
  try {
    await DB.open();
    S = normalize((await DB.get('state')) || defaultState());
    NAMES = (await DB.get('names')) || {};
  } catch (e) {
    document.body.innerHTML = `<p style="padding:1rem">Der lokale Speicher ist nicht verfügbar (${esc(e.message)}). Bitte die App nicht im privaten Modus öffnen.</p>`;
    return;
  }
  if (document.readyState === 'loading') await new Promise((r) => document.addEventListener('DOMContentLoaded', r));
  render();
  if (window.Sync) await Sync.init().catch((e) => console.warn('OneDrive-Abgleich:', e));
  if (navigator.storage && navigator.storage.persist) {
    const ok = (await navigator.storage.persisted()) || (await navigator.storage.persist());
    UI.persisted = ok; saveUI();
  }
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
})();
