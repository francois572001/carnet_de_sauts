/* Carnet de sauts — appli web hors ligne.
 * Toutes les données restent dans le navigateur (IndexedDB).
 * Format des données : celui de carnet.json (format "carnet-sauts/1"). */
'use strict';

const APP_VERSION = '1.3.0';

/* ---------- utilitaires ---------- */
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const trim = s => (s ?? '').toString().trim();
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : 'id-' + Date.now().toString(36) + Math.random().toString(36).slice(2));
const today = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
const parseDate = s => { const [y, m, d] = (s || '').split('-').map(Number); return y ? new Date(y, (m || 1) - 1, d || 1) : null; };
const fmtDate = s => { const d = parseDate(s); return d ? d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' }) : ''; };
const fmtNum = n => (n ?? n === 0) ? Number(n).toLocaleString('fr-FR') : '';
const unitLabel = u => (u === 'Feet' ? 'ft' : 'm');
const fmtDuration = sec => {
  sec = Math.round(sec || 0);
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return (h ? h + ' h ' : '') + (h || m ? m + ' min ' : '') + s + ' s';
};
const isTrue = v => v === true || v === 'true';
const toInt = v => { if (v === '' || v == null) return null; const n = parseInt(String(v).replace(/[\s .,]/g, ''), 10); return Number.isFinite(n) ? n : null; };

function showUpdateBanner() {
  if ($('#updateBanner')) return;
  const b = document.createElement('div');
  b.id = 'updateBanner';
  b.innerHTML = `<span>Nouvelle version disponible.</span><button class="btn primary" type="button">Actualiser</button>`;
  b.querySelector('button').onclick = () => location.reload();
  document.body.appendChild(b);
}

function toast(msg, ms = 2500) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toast._t); toast._t = setTimeout(() => { t.hidden = true; }, ms);
}

/* ---------- stockage (IndexedDB) ---------- */
const DB = {
  _db: null,
  open() {
    if (this._db) return Promise.resolve(this._db);
    return new Promise((res, rej) => {
      const r = indexedDB.open('carnet-sauts', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('kv');
      r.onsuccess = () => { this._db = r.result; res(this._db); };
      r.onerror = () => rej(r.error);
    });
  },
  async get(k) {
    const db = await this.open();
    return new Promise((res, rej) => { const q = db.transaction('kv').objectStore('kv').get(k); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
  },
  async set(k, v) {
    const db = await this.open();
    return new Promise((res, rej) => { const tx = db.transaction('kv', 'readwrite'); tx.objectStore('kv').put(v, k); tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); });
  },
};

/* ---------- données ---------- */
let C = null; // le carnet en mémoire

function emptyCarnet() {
  return { format: 'carnet-sauts/1', jumps: [], rigs: [], aircrafts: [], locations: [], skydive_types: [],
    logbook_history: {}, settings: { altitude_unit: 'Meters' }, meta: {} };
}

/** Rend un carnet importé propre et complet (ids, types, champs manquants). */
function normalize(d) {
  const c = Object.assign(emptyCarnet(), d || {});
  c.settings = Object.assign({ altitude_unit: 'Meters' }, c.settings || {});
  c.meta = c.meta || {};
  for (const k of ['aircrafts', 'locations', 'skydive_types']) {
    c[k] = (c[k] || []).filter(x => trim(x.name)).map(x => ({ ...x, id: x.id || uid(), name: trim(x.name), active: x.active === undefined ? true : isTrue(x.active) }));
  }
  c.rigs = (c.rigs || []).filter(r => trim(r.name)).map(r => ({
    ...r, id: r.id || uid(), name: trim(r.name),
    active: r.active === undefined ? true : isTrue(r.active), archived: isTrue(r.archived), primary: isTrue(r.primary),
    components: (r.components || []).map(x => ({ name: x.name || '', serial_number: x.serial_number || '', notes: x.notes || '' })),
    reminders: (r.reminders || []).map(x => ({ name: x.name || '', last_completed_date: x.last_completed_date || '', interval: toInt(x.interval) || 0, interval_unit: x.interval_unit || 'Months' })),
  }));
  c.jumps = (c.jumps || []).map(j => ({
    id: j.id || uid(),
    jump_number: toInt(j.jump_number),
    date: j.date || '',
    location: trim(j.location) || null,
    aircraft: trim(j.aircraft) || null,
    rigs: (j.rigs || []).map(trim).filter(Boolean),
    skydive_type: trim(j.skydive_type) || null,
    exit_altitude: toInt(j.exit_altitude),
    deployment_altitude: toInt(j.deployment_altitude),
    altitude_unit: j.altitude_unit || c.settings.altitude_unit,
    freefall_time: toInt(j.freefall_time),
    distance_to_target: toInt(j.distance_to_target),
    cutaway: isTrue(j.cutaway),
    notes: j.notes || '',
    images: j.images || [],
    source: j.source || 'appli',
    modified: j.modified || null,
  })).filter(j => j.jump_number != null);
  sortJumps(c);
  return c;
}
const sortJumps = (c = C) => c.jumps.sort((a, b) => a.jump_number - b.jump_number || (a.date < b.date ? -1 : 1));

async function save() {
  C.meta.updated = new Date().toISOString();
  await DB.set('carnet', C);
}

async function load() {
  const d = await DB.get('carnet');
  C = d ? normalize(d) : emptyCarnet();
  // instantané de début de session : filet de sécurité en cas de fausse manœuvre
  if (d) await DB.set('carnet_debut_session', d);
}

const listOf = key => C[key];
const activeNames = (key, keep) => {
  const names = C[key].filter(x => x.active && !x.archived).map(x => x.name);
  for (const k of [].concat(keep || [])) if (k && !names.includes(k)) names.push(k);
  // les plus récemment utilisés d'abord, puis ordre alphabétique
  const f = FIELD_OF[key], lastUse = new Map();
  for (const j of C.jumps) for (const v of [].concat(f === 'rigs' ? j.rigs : j[f])) if (v && (lastUse.get(v) || '') < j.date) lastUse.set(v, j.date);
  const kept = new Set([].concat(keep || []));
  return names.sort((a, b) => (kept.has(b) - kept.has(a)) || (lastUse.get(b) || '').localeCompare(lastUse.get(a) || '') || a.localeCompare(b, 'fr'));
};
const ensureName = (key, name) => {
  name = trim(name); if (!name) return null;
  if (!C[key].some(x => x.name === name)) C[key].push(key === 'rigs'
    ? { id: uid(), name, active: true, archived: false, primary: false, components: [], reminders: [] }
    : { id: uid(), name, active: true });
  return name;
};
const usage = (field, name) => C.jumps.filter(j => field === 'rigs' ? j.rigs.includes(name) : j[field] === name);
const FIELD_OF = { locations: 'location', aircrafts: 'aircraft', skydive_types: 'skydive_type', rigs: 'rigs' };

function renameEverywhere(key, oldName, newName) {
  const f = FIELD_OF[key];
  for (const j of C.jumps) {
    if (f === 'rigs') j.rigs = j.rigs.map(r => (r === oldName ? newName : r));
    else if (j[f] === oldName) j[f] = newName;
  }
}

/* ---------- export / import ---------- */
function download(filename, text, type) {
  const blob = new Blob([text], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
const stamp = () => today();
const jsonText = () => JSON.stringify({ ...C, meta: { ...C.meta, exported: new Date().toISOString(), app_version: APP_VERSION } }, null, 1);

function csvText() {
  const cols = [['jump_number', 'Saut #'], ['date', 'Date'], ['location', 'Zone de saut'], ['aircraft', 'Aéronef'], ['rigs', 'Équipement'],
    ['skydive_type', 'Type de saut'], ['exit_altitude', 'Alt de sortie'], ['deployment_altitude', "Alt d'ouverture"], ['altitude_unit', 'Unité'],
    ['freefall_time', 'Délai (s)'], ['distance_to_target', 'Dist cible'], ['cutaway', 'Libération'], ['notes', 'Notes']];
  const q = v => { v = v == null ? '' : String(v); return /[";\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
  const lines = [cols.map(c => q(c[1])).join(';')];
  for (const j of C.jumps) lines.push(cols.map(([k]) => q(k === 'rigs' ? j.rigs.join(' + ') : k === 'cutaway' ? (j.cutaway ? 'oui' : 'non') : j[k])).join(';'));
  return '﻿' + lines.join('\r\n');
}

async function exportJson(share) {
  const name = `carnet-sauts_${stamp()}.json`, text = jsonText();
  if (share && navigator.canShare) {
    const file = new File([text], name, { type: 'application/json' });
    if (navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title: 'Carnet de sauts' }); await markBackup(); return; }
      catch (e) { if (e.name === 'AbortError') return; }
    }
  }
  download(name, text, 'application/json');
  await markBackup();
  toast('Fichier enregistré dans Téléchargements');
}
async function markBackup() { C.meta.last_backup = new Date().toISOString(); await save(); }

async function importFile(file) {
  const text = await file.text();
  let d;
  try { d = JSON.parse(text); } catch { throw new Error("Ce fichier n'est pas un JSON valide."); }
  if (!Array.isArray(d.jumps)) throw new Error("Ce fichier ne ressemble pas à un carnet (pas de liste de sauts).");
  return normalize(d);
}

/* ---------- statistiques ---------- */
function stats() {
  const J = C.jumps, h = C.logbook_history || {};
  const ff = J.reduce((s, j) => s + (j.freefall_time || 0), 0) + (toInt(h.freefall_time) || 0);
  const exits = J.map(j => j.exit_altitude).filter(v => v > 0);
  const deps = J.map(j => j.deployment_altitude).filter(v => v > 0);
  const now = new Date(), y1 = new Date(now), m1 = new Date(now);
  y1.setFullYear(now.getFullYear() - 1); m1.setMonth(now.getMonth() - 1);
  const last = J.length ? J.reduce((a, b) => (a.date > b.date ? a : b)) : null;
  const count = (f, key) => { const m = new Map(); for (const j of J) for (const v of [].concat(f(j) || [])) m.set(v, (m.get(v) || 0) + 1); return [...m].sort((a, b) => key ? (a[0] < b[0] ? 1 : -1) : b[1] - a[1]); };
  return {
    total: J.length ? Math.max(...J.map(j => j.jump_number)) : 0,
    entries: J.length,
    cutaways: J.filter(j => j.cutaway).length + (toInt(h.cutaways) || 0),
    freefall: ff,
    maxFreefall: Math.max(0, ...J.map(j => j.freefall_time || 0)),
    maxExit: exits.length ? Math.max(...exits) : null,
    minDep: deps.length ? Math.min(...deps) : null,
    last,
    lastYear: J.filter(j => parseDate(j.date) >= y1).length,
    lastMonth: J.filter(j => parseDate(j.date) >= m1).length,
    // toutes les valeurs présentes (donc > 0), sans limite de nombre
    byYear: count(j => (j.date || '').slice(0, 4) || NONE, true),
    byType: count(j => j.skydive_type || NONE),
    byLocation: count(j => j.location || NONE),
    byAircraft: count(j => j.aircraft || NONE),
    byRig: count(j => (j.rigs.length ? j.rigs : NONE)),
  };
}
const NONE = 'Non renseigné';

/* synthèses filtrables par année : 'all' = toutes les saisons (choix par défaut) */
const SUMMARIES = {
  types: j => j.skydive_type || NONE,
  zones: j => j.location || NONE,
  rigs: j => (j.rigs.length ? j.rigs : NONE),
  aircraft: j => j.aircraft || NONE,
};
const CUR_YEAR = String(new Date().getFullYear());
const tableYear = { types: CUR_YEAR, zones: CUR_YEAR, rigs: CUR_YEAR, aircraft: CUR_YEAR };
function summaryRows(key, year) {
  const m = new Map();
  for (const j of C.jumps) {
    if (year && year !== 'all' && (j.date || '').slice(0, 4) !== year) continue;
    for (const v of [].concat(SUMMARIES[key](j))) m.set(v, (m.get(v) || 0) + 1);
  }
  return [...m].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0]), 'fr'));
}
function barRows(rows) {
  if (!rows.length) return '<li class="muted">Aucun saut.</li>';
  const max = Math.max(1, ...rows.map(r => r[1]));
  return rows.map(([k, v]) => `<li><div class="bl"><span class="${k === NONE ? 'muted' : ''}">${esc(k)}</span><b>${v}</b></div>
    <div class="bar" style="width:${Math.max(2, v / max * 100)}%"></div></li>`).join('');
}

/* ---------- graphique mensuel ---------- */
const SERIES_SLOTS = 8; // au-delà, les types sont regroupés dans « Autres »
const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const OTHERS = 'Autres types';
let chartYear = null; // null = année en cours ; 'all' = toutes les saisons

/** Les 8 types les plus pratiqués sur la période affichée (une année, ou toutes les saisons)
 *  ont chacun leur couleur ; les autres sont regroupés en gris dans « Autres types ». */
function typeSlots(year) {
  const recent = new Map(), all = new Map();
  for (const j of C.jumps) {
    const t = j.skydive_type || NONE;
    all.set(t, (all.get(t) || 0) + 1);
    if (year === 'all' || (j.date || '').slice(0, 4) === String(year)) recent.set(t, (recent.get(t) || 0) + 1);
  }
  const ranked = [...all.keys()].sort((a, b) => (recent.get(b) || 0) - (recent.get(a) || 0) || all.get(b) - all.get(a) || a.localeCompare(b, 'fr'));
  if (ranked.includes(NONE)) { ranked.splice(ranked.indexOf(NONE), 1); ranked.push(NONE); } // jamais de couleur pour « Non renseigné »
  return new Map(ranked.slice(0, SERIES_SLOTS).filter(t => t !== NONE).map((t, i) => [t, i + 1]));
}
const seriesOf = (slots, t) => (slots.has(t) ? t : OTHERS);
const colorOf = (slots, s) => (s === OTHERS ? 'var(--s-other)' : `var(--s${slots.get(s)})`);

function monthlyData(year) {
  const months = Array.from({ length: 12 }, () => new Map());
  for (const j of C.jumps) {
    if (!j.date) continue;
    if (year !== 'all' && j.date.slice(0, 4) !== String(year)) continue;
    const m = Number(j.date.slice(5, 7)) - 1;
    if (m < 0 || m > 11) continue;
    const t = j.skydive_type || NONE;
    months[m].set(t, (months[m].get(t) || 0) + 1);
  }
  return months;
}

function niceStep(max) {
  const raw = max / 4, p = 10 ** Math.floor(Math.log10(raw || 1));
  return [1, 2, 5, 10].map(k => k * p).find(s => s >= raw) || p * 10;
}

function monthlyChartHtml() {
  const years = [...new Set(C.jumps.map(j => (j.date || '').slice(0, 4)).filter(Boolean))].sort().reverse();
  const cur = String(new Date().getFullYear());
  if (!years.includes(cur)) years.unshift(cur);
  const sel = chartYear ?? cur;
  return `<div class="card chart-card"><div class="chart-head"><h2>Sauts par mois</h2>
    <select id="chartYear" aria-label="Période du graphique">
      ${years.map(y => `<option value="${y}" ${String(sel) === y ? 'selected' : ''}>${y}</option>`).join('')}
      <option value="all" ${sel === 'all' ? 'selected' : ''}>Toutes les saisons</option></select></div>
    <div id="chart"></div></div>`;
}

function drawMonthly() {
  const box = $('#chart'); if (!box) return;
  const year = chartYear ?? String(new Date().getFullYear());
  const slots = typeSlots(year), months = monthlyData(year);
  // séries présentes dans la période, dans l'ordre fixe des couleurs (Autres en dernier)
  const order = [...slots.keys(), OTHERS];
  const seg = months.map(m => { const s = new Map(); for (const [t, n] of m) { const k = seriesOf(slots, t); s.set(k, (s.get(k) || 0) + n); } return s; });
  const totals = months.map(m => [...m.values()].reduce((a, b) => a + b, 0));
  const total = totals.reduce((a, b) => a + b, 0);
  const present = order.filter(k => seg.some(s => s.get(k)));
  const label = year === 'all' ? 'toutes saisons confondues' : 'en ' + year;
  if (!total) { box.innerHTML = `<p class="empty" style="padding:20px 0">Aucun saut ${label}.</p>`; return; }

  const W = 340, H = 210, L = 28, R = 4, T = 18, B = 22, pw = W - L - R, ph = H - T - B;
  const step = niceStep(Math.max(...totals)), top = Math.ceil(Math.max(...totals) / step) * step;
  const y = v => T + ph - (v / top) * ph, slotW = pw / 12, bw = Math.min(18, slotW * 0.62);
  let svg = '';
  for (let v = 0; v <= top; v += step) {
    svg += `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" class="grid${v ? '' : ' base'}"/><text x="${L - 5}" y="${y(v) + 3.5}" class="axis" text-anchor="end">${v}</text>`;
  }
  months.forEach((m, i) => {
    const x = L + i * slotW + (slotW - bw) / 2;
    let acc = 0;
    const parts = present.filter(k => seg[i].get(k));
    parts.forEach((k, pi) => {
      const n = seg[i].get(k), y0 = y(acc), y1 = y(acc + n); acc += n;
      const gap = pi < parts.length - 1 ? 2 : 0; // séparation de 2 px entre segments
      const h = Math.max(0.5, y0 - y1 - gap), yt = y1 + gap, isTop = pi === parts.length - 1, r = Math.min(4, h, bw / 2);
      svg += isTop
        ? `<path d="M${x},${yt + h}V${yt + r}Q${x},${yt} ${x + r},${yt}H${x + bw - r}Q${x + bw},${yt} ${x + bw},${yt + r}V${yt + h}Z" fill="${colorOf(slots, k)}"/>`
        : `<rect x="${x}" y="${yt}" width="${bw}" height="${h}" fill="${colorOf(slots, k)}"/>`;
    });
    if (totals[i]) svg += `<text x="${x + bw / 2}" y="${y(totals[i]) - 4}" class="val" text-anchor="middle">${totals[i]}</text>`;
    svg += `<text x="${L + i * slotW + slotW / 2}" y="${H - 6}" class="axis" text-anchor="middle">${MONTHS[i][0].toUpperCase()}</text>`;
    svg += `<rect x="${L + i * slotW}" y="${T}" width="${slotW}" height="${ph + B}" class="hit" data-m="${i}" tabindex="0" role="button" aria-label="${MONTHS[i]} : ${totals[i]} sauts"/>`;
  });
  box.innerHTML = `<div class="chart-wrap"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Sauts par mois ${label}, ${total} sauts au total">${svg}</svg><div class="tip" hidden></div></div>
    <p class="muted chart-note">${total} sauts ${label}. Touchez un mois pour le détail.</p>
    <ul class="legend">${present.map(k => {
      const n = seg.reduce((a, s) => a + (s.get(k) || 0), 0);
      return `<li><span class="sw" style="background:${colorOf(slots, k)}"></span>${esc(k)} <b>${n}</b></li>`;
    }).join('')}</ul>`;

  const tip = $('.tip', box), wrap = $('.chart-wrap', box);
  const show = el => {
    const i = +el.dataset.m;
    $$('.hit', box).forEach(h => h.classList.toggle('on', h === el));
    if (!totals[i]) { tip.hidden = true; return; }
    const rows = [...months[i]].sort((a, b) => b[1] - a[1]);
    tip.innerHTML = `<b>${MONTHS[i][0].toUpperCase() + MONTHS[i].slice(1)}${year === 'all' ? '' : ' ' + year} : ${totals[i]} sauts</b>` +
      rows.map(([t, n]) => `<div><span class="sw" style="background:${colorOf(slots, seriesOf(slots, t))}"></span>${esc(t)}<span class="n">${n}</span></div>`).join('');
    tip.hidden = false;
    const wr = wrap.getBoundingClientRect(), r = el.getBoundingClientRect();
    const left = Math.min(Math.max(0, r.left - wr.left + r.width / 2 - tip.offsetWidth / 2), wr.width - tip.offsetWidth);
    tip.style.left = left + 'px';
  };
  $$('.hit', box).forEach(h => { h.addEventListener('pointerenter', () => show(h)); h.addEventListener('click', () => show(h)); h.addEventListener('focus', () => show(h)); });
  wrap.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse') { tip.hidden = true; $$('.hit', box).forEach(h => h.classList.remove('on')); } });
}

/* ---------- vues ---------- */
const view = () => $('#view');
function setTop(title, { back = false, actions = '' } = {}) {
  $('#title').textContent = title;
  $('#backBtn').hidden = !back;
  $('#topActions').innerHTML = actions;
  document.title = title === 'Carnet de sauts' ? title : title + ' · Carnet de sauts';
}
function setTab(t) { $$('.tabbar a').forEach(a => a.classList.toggle('active', a.dataset.tab === t)); }
let fabHandler = null;
function setFab(label, handler) {
  $('.fab')?.remove(); fabHandler = handler;
  if (!handler) return;
  const b = document.createElement('button'); b.className = 'fab'; b.setAttribute('aria-label', label); b.textContent = '+';
  b.onclick = handler; document.body.appendChild(b);
}

function backupNotice() {
  if (!C.jumps.length) return '';
  const lb = C.meta.last_backup ? new Date(C.meta.last_backup) : null;
  const days = lb ? Math.floor((Date.now() - lb) / 864e5) : null;
  if (days !== null && days < 30) return '';
  return `<div class="card notice"><b>Pensez à sauvegarder.</b> ${lb ? `Dernière sauvegarde il y a ${days} jours.` : 'Aucune sauvegarde faite depuis cette appli.'}
    <div class="btns" style="margin-top:10px"><button class="btn primary" data-act="backup">Sauvegarder maintenant</button></div></div>`;
}

function renderSummary() {
  setTab('sommaire'); setTop('Carnet de sauts'); setFab('Nouveau saut', () => go('#/saut/nouveau'));
  if (!C.jumps.length) {
    view().innerHTML = `<div class="card"><h2>Bienvenue</h2><p>Le carnet est vide. Importez votre fichier <b>carnet.json</b> pour retrouver vos sauts.</p>
      <a class="btn primary block" href="#/plus">Importer mes données</a></div>`;
    return;
  }
  const s = stats(), u = unitLabel(C.settings.altitude_unit);
  const years = [...new Set([CUR_YEAR, ...C.jumps.map(j => (j.date || '').slice(0, 4)).filter(Boolean)])].sort().reverse();
  // synthèse : une ligne par valeur présente (aucune limite), barre proportionnelle ;
  // avec un choix d'année (année en cours par défaut) quand la synthèse en a un (key)
  const table = (title, rows, key) => `<div class="card"><div class="chart-head"><h2>${title} <span class="count" data-count="${key || ''}">${rows.length}</span></h2>
    ${key ? `<select data-tyear="${key}" aria-label="Année pour ${title}">
      ${years.map(y => `<option value="${y}" ${tableYear[key] === y ? 'selected' : ''}>${y}</option>`).join('')}
      <option value="all" ${tableYear[key] === 'all' ? 'selected' : ''}>Toutes les saisons</option></select>` : ''}</div>
    <ul class="bars" data-list="${key || ''}">${barRows(rows)}</ul></div>`;
  for (const k of Object.keys(SUMMARIES)) if (tableYear[k] !== 'all' && !years.includes(tableYear[k])) tableYear[k] = CUR_YEAR;
  const rowsFor = k => summaryRows(k, tableYear[k]);
  view().innerHTML = `${backupNotice()}
    <div class="stats">
      <div class="stat"><div class="v">${s.total}</div><div class="l">Total des sauts</div></div>
      <div class="stat"><div class="v">${s.cutaways}</div><div class="l">Libérations</div></div>
      <div class="stat wide"><div class="v">${fmtDuration(s.freefall)}</div><div class="l">Temps total de chute libre</div></div>
      <div class="stat"><div class="v">${s.maxFreefall} s</div><div class="l">Chute la plus longue</div></div>
      <div class="stat"><div class="v">${s.maxExit ? fmtNum(s.maxExit) + ' ' + u : '—'}</div><div class="l">Sortie la plus haute</div></div>
      <div class="stat"><div class="v">${s.minDep ? fmtNum(s.minDep) + ' ' + u : '—'}</div><div class="l">Ouverture la plus basse</div></div>
      <div class="stat"><div class="v">${s.last ? fmtDate(s.last.date) : '—'}</div><div class="l">Dernier saut</div></div>
      <div class="stat"><div class="v">${s.lastYear}</div><div class="l">Sauts sur 12 mois</div></div>
      <div class="stat"><div class="v">${s.lastMonth}</div><div class="l">Sauts sur 1 mois</div></div>
    </div>
    <div style="margin-top:12px">${monthlyChartHtml()}</div>
    ${table('Types de saut', rowsFor('types'), 'types')}
    ${table('Sauts par année', s.byYear)}
    ${table('Zones de saut', rowsFor('zones'), 'zones')}
    ${table('Équipements', rowsFor('rigs'), 'rigs')}
    ${table('Aéronefs', rowsFor('aircraft'), 'aircraft')}`;
  $('#chartYear').onchange = e => { chartYear = e.target.value; drawMonthly(); };
  $$('select[data-tyear]').forEach(sel => sel.onchange = () => {
    const k = sel.dataset.tyear; tableYear[k] = sel.value;
    const rows = summaryRows(k, sel.value);
    $(`[data-list="${k}"]`).innerHTML = barRows(rows);
    $(`[data-count="${k}"]`).textContent = rows.length;
  });
  drawMonthly();
}

let searchText = '';
function renderJumps() {
  setTab('sauts'); setTop('Sauts'); setFab('Nouveau saut', () => go('#/saut/nouveau'));
  view().innerHTML = `<input class="search" type="search" placeholder="Rechercher (n°, lieu, type, notes…)" value="${esc(searchText)}" aria-label="Rechercher">
    <div id="count" class="muted" style="margin:0 2px 8px;font-size:14px"></div><ul class="list" id="jl"></ul>`;
  const input = $('.search'), ul = $('#jl');
  const draw = () => {
    const q = searchText.toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '');
    const rows = [...C.jumps].reverse().filter(j => !q || [j.jump_number, j.date, fmtDate(j.date), j.location, j.aircraft, j.skydive_type, j.notes, ...j.rigs]
      .join(' ').toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '').includes(q));
    $('#count').textContent = rows.length + (rows.length > 1 ? ' sauts' : ' saut');
    ul.innerHTML = rows.length ? rows.map(j => `<li><a class="row" href="#/saut/${encodeURIComponent(j.id)}">
        <div class="num">${j.jump_number}</div>
        <div class="main"><div class="top"><b>${esc(j.location || '—')}</b><span class="date">${fmtDate(j.date)}</span></div>
        <div class="sub">${esc(j.skydive_type || '')}${j.aircraft ? ' · ' + esc(j.aircraft) : ''}${j.cutaway ? ' <span class="tag warn">libération</span>' : ''}</div>
        ${j.notes ? `<div class="note">${esc(j.notes.replace(/\s*\n\s*/g, ' · '))}</div>` : ''}</div></a></li>`).join('')
      : `<li class="empty">Aucun saut ${q ? 'ne correspond' : 'pour le moment'}.</li>`;
  };
  input.oninput = () => { searchText = input.value; draw(); };
  draw();
}

function selectField(id, label, key, value, opts = {}) {
  let names = activeNames(key, value);
  if (opts.alpha) names = names.sort((a, b) => a.localeCompare(b, 'fr', { sensitivity: 'base' }));
  const missing = opts.hint && !value;
  return `<div class="field${missing ? ' missing' : ''}"><label for="${id}">${label}</label><select id="${id}" data-key="${key}">
    <option value="">${opts.hint ? '— à choisir —' : '—'}</option>${names.map(n => `<option ${n === value ? 'selected' : ''}>${esc(n)}</option>`).join('')}
    <option value="__new__">＋ Nouveau…</option></select>${opts.hint ? `<div class="hint">${opts.hint}</div>` : ''}</div>`;
}

function renderJumpForm(id) {
  setTab('sauts'); setFab(null);
  const isNew = id === 'nouveau' || id.startsWith('copie-');
  let j;
  if (id === 'nouveau' || id.startsWith('copie-')) {
    const src = id.startsWith('copie-') ? C.jumps.find(x => x.id === id.slice(6)) : C.jumps[C.jumps.length - 1];
    const next = C.jumps.length ? Math.max(...C.jumps.map(x => x.jump_number)) + 1 : 1;
    j = src ? { ...src, rigs: [...src.rigs], id: uid(), jump_number: next, date: today(), notes: '', cutaway: false, distance_to_target: 0, images: [], source: 'appli',
          // nouveau saut : le type n'est pas repris du saut précédent (il l'est pour « Dupliquer »)
          skydive_type: id === 'nouveau' ? null : src.skydive_type }
      :{ id: uid(), jump_number: next, date: today(), rigs: [], altitude_unit: C.settings.altitude_unit, notes: '', cutaway: false, source: 'appli' };
  } else {
    j = C.jumps.find(x => x.id === id);
    if (!j) { view().innerHTML = '<div class="empty">Saut introuvable.</div>'; setTop('Saut', { back: true }); return; }
  }
  setTop(isNew ? 'Nouveau saut' : 'Saut n° ' + j.jump_number, { back: true, actions: `<button class="text-btn" form="jf" type="submit">Enregistrer</button>` });
  const u = unitLabel(j.altitude_unit);
  const rigNames = activeNames('rigs', j.rigs);
  view().innerHTML = `<form id="jf" autocomplete="off">
    <div class="card">
      <div class="grid2">
        <div class="field"><label for="f_num">Saut n°</label><input id="f_num" type="number" inputmode="numeric" required value="${j.jump_number ?? ''}"></div>
        <div class="field"><label for="f_date">Date</label><input id="f_date" type="date" required value="${esc(j.date)}"></div>
      </div>
      ${selectField('f_loc', 'Zone de saut', 'locations', j.location)}
      ${selectField('f_air', 'Aéronef', 'aircrafts', j.aircraft)}
      ${selectField('f_type', 'Type de saut', 'skydive_types', j.skydive_type, { alpha: true, hint: 'Type de saut non renseigné' })}
      <div class="field"><span class="label">Équipement</span><div class="checks" id="f_rigs">
        ${rigNames.map(n => `<label class="check"><input type="checkbox" value="${esc(n)}" ${j.rigs.includes(n) ? 'checked' : ''}> ${esc(n)}</label>`).join('') || '<div class="muted" style="padding:8px 0">Aucun équipement</div>'}
      </div><button type="button" class="btn" style="margin-top:6px" id="addRig">＋ Nouvel équipement</button></div>
    </div>
    <div class="card"><h2>Profil du saut</h2>
      <div class="grid2">
        <div class="field"><label for="f_exit">Alt. de sortie (${u})</label><input id="f_exit" type="number" inputmode="numeric" value="${j.exit_altitude ?? ''}"></div>
        <div class="field"><label for="f_dep">Alt. d'ouverture (${u})</label><input id="f_dep" type="number" inputmode="numeric" value="${j.deployment_altitude ?? ''}"></div>
        <div class="field"><label for="f_ff">Délai (s)</label><input id="f_ff" type="number" inputmode="numeric" value="${j.freefall_time ?? ''}"></div>
        <div class="field"><label for="f_dist">Distance cible (m)</label><input id="f_dist" type="number" inputmode="numeric" value="${j.distance_to_target ?? ''}"></div>
      </div>
      <label class="check"><input id="f_cut" type="checkbox" ${j.cutaway ? 'checked' : ''}> Libération</label>
    </div>
    <div class="card"><div class="field"><label for="f_notes">Notes</label><textarea id="f_notes">${esc(j.notes)}</textarea></div></div>
    <div class="btns">
      <button class="btn primary" type="submit">Enregistrer</button>
      ${isNew ? '' : `<button class="btn" type="button" id="dup">Dupliquer</button><button class="btn danger" type="button" id="del">Supprimer</button>`}
    </div>
    ${j.source && j.source !== 'appli' ? `<p class="muted" style="font-size:13px">Origine : ${esc(j.source)}</p>` : ''}
  </form>`;

  $$('select[data-key]').forEach(sel => sel.onchange = () => {
    if (sel.value !== '__new__') return;
    const n = trim(prompt('Nom :'));
    if (!n) { sel.value = ''; return; }
    ensureName(sel.dataset.key, n);
    const o = new Option(n, n, true, true); sel.add(o, sel.options.length - 1);
    sel.dispatchEvent(new Event('input'));
  });
  const ft = $('#f_type');
  ft.addEventListener('input', () => ft.closest('.field').classList.toggle('missing', !ft.value || ft.value === '__new__'));
  ft.addEventListener('change', () => ft.closest('.field').classList.toggle('missing', !ft.value || ft.value === '__new__'));
  $('#addRig').onclick = () => {
    const n = trim(prompt("Nom de l'équipement :")); if (!n) return;
    ensureName('rigs', n);
    const box = $('#f_rigs'); box.querySelector('.muted')?.remove();
    box.insertAdjacentHTML('beforeend', `<label class="check"><input type="checkbox" value="${esc(n)}" checked> ${esc(n)}</label>`);
  };
  $('#jf').onsubmit = async e => {
    e.preventDefault();
    const num = toInt($('#f_num').value);
    if (num == null) return toast('Numéro de saut manquant');
    const clash = C.jumps.find(x => x.jump_number === num && x.id !== j.id);
    if (clash && !confirm(`Le saut n° ${num} existe déjà. Enregistrer quand même ?`)) return;
    const val = s => { const v = $(s).value; return v === '__new__' ? null : trim(v) || null; };
    // type manquant : on prévient et on laisse corriger, sans bloquer l'enregistrement
    if (!val('#f_type') && !confirm("Le type de saut n'est pas renseigné.\n\nOK : enregistrer quand même\nAnnuler : choisir le type")) {
      ft.scrollIntoView({ block: 'center' }); ft.focus(); return;
    }
    Object.assign(j, {
      jump_number: num, date: $('#f_date').value,
      location: val('#f_loc'), aircraft: val('#f_air'), skydive_type: val('#f_type'),
      rigs: $$('#f_rigs input:checked').map(i => i.value),
      exit_altitude: toInt($('#f_exit').value), deployment_altitude: toInt($('#f_dep').value),
      freefall_time: toInt($('#f_ff').value), distance_to_target: toInt($('#f_dist').value),
      cutaway: $('#f_cut').checked, notes: $('#f_notes').value, modified: new Date().toISOString(),
    });
    if (!C.jumps.includes(j)) C.jumps.push(j);
    sortJumps(); await save();
    toast('Saut n° ' + num + ' enregistré');
    go('#/sauts', true);
  };
  if (!isNew) {
    $('#dup').onclick = () => go('#/saut/copie-' + j.id);
    $('#del').onclick = async () => {
      if (!confirm(`Supprimer définitivement le saut n° ${j.jump_number} ?`)) return;
      C.jumps = C.jumps.filter(x => x !== j); await save(); toast('Saut supprimé'); go('#/sauts', true);
    };
  }
}

function reminderDue(r) {
  const d = parseDate(r.last_completed_date); if (!d || !r.interval) return null;
  const n = new Date(d);
  if (r.interval_unit === 'Days') n.setDate(n.getDate() + r.interval);
  else if (r.interval_unit === 'Years') n.setFullYear(n.getFullYear() + r.interval);
  else n.setMonth(n.getMonth() + r.interval);
  return n;
}

function renderRigs() {
  setTab('materiel'); setTop('Matériel'); setFab('Nouvel équipement', () => {
    const n = trim(prompt("Nom de l'équipement :")); if (!n) return;
    if (C.rigs.some(r => r.name === n)) return toast('Ce nom existe déjà');
    ensureName('rigs', n); save().then(() => go('#/rig/' + C.rigs.find(r => r.name === n).id));
  });
  const row = r => {
    const used = usage('rigs', r.name), last = used.length ? used[used.length - 1].date : null;
    const due = r.reminders.map(reminderDue).filter(Boolean).sort((a, b) => a - b)[0];
    const late = due && due < new Date();
    return `<li><a class="row" href="#/rig/${encodeURIComponent(r.id)}"><div class="num">${used.length}</div><div class="main">
      <div class="top"><b>${esc(r.name)}</b>${late ? '<span class="tag warn">rappel dépassé</span>' : ''}</div>
      <div class="sub">${r.components.map(c => esc(c.name)).filter(Boolean).join(' · ') || '<span class="muted">aucun composant</span>'}</div>
      <div class="sub">${last ? 'Dernier saut : ' + fmtDate(last) : 'Jamais utilisé'}</div></div></a></li>`;
  };
  const byUse = (a, b) => usage('rigs', b.name).length - usage('rigs', a.name).length;
  const act = C.rigs.filter(r => !r.archived).sort(byUse), arch = C.rigs.filter(r => r.archived).sort(byUse);
  view().innerHTML = `<p class="muted" style="margin:0 2px 10px;font-size:14px">Le chiffre indique le nombre de sauts avec cet équipement.</p>
    <ul class="list">${act.map(row).join('') || '<li class="empty">Aucun équipement.</li>'}</ul>
    ${arch.length ? `<h3 class="muted" style="font-size:14px;margin:18px 2px 8px">Archivés</h3><ul class="list">${arch.map(row).join('')}</ul>` : ''}`;
}

function renderRig(id) {
  setTab('materiel'); setFab(null);
  const r = C.rigs.find(x => x.id === id);
  if (!r) { setTop('Équipement', { back: true }); view().innerHTML = '<div class="empty">Équipement introuvable.</div>'; return; }
  setTop(r.name, { back: true, actions: `<button class="text-btn" form="rf" type="submit">Enregistrer</button>` });
  const comps = r.components.length ? r.components : [];
  const compRow = (c = {}) => `<div class="comp"><input type="text" placeholder="Élément (voile, réserve, DAD…)" value="${esc(c.name)}" data-c="name">
    <input type="text" placeholder="N° de série" value="${esc(c.serial_number)}" data-c="serial_number"><button type="button" class="btn" data-rm aria-label="Retirer">✕</button></div>`;
  const remRow = (m = {}) => `<div class="card" style="padding:10px;margin-bottom:8px" data-rem>
    <div class="field"><input type="text" placeholder="Rappel (ex. pliage réserve)" value="${esc(m.name)}" data-m="name"></div>
    <div class="grid2"><div class="field"><label>Fait le</label><input type="date" value="${esc(m.last_completed_date)}" data-m="last_completed_date"></div>
    <div class="field"><label>Tous les</label><div style="display:flex;gap:6px"><input type="number" inputmode="numeric" value="${m.interval || ''}" data-m="interval">
    <select data-m="interval_unit">${[['Days', 'jours'], ['Months', 'mois'], ['Years', 'ans']].map(([v, l]) => `<option value="${v}" ${m.interval_unit === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div></div></div>
    ${reminderDue(m) ? `<div class="${reminderDue(m) < new Date() ? 'tag warn' : 'tag ok'}">Échéance : ${reminderDue(m).toLocaleDateString('fr-FR')}</div>` : ''}
    <button type="button" class="btn danger" style="margin-top:8px" data-rmrem>Supprimer le rappel</button></div>`;
  const used = usage('rigs', r.name);
  view().innerHTML = `<form id="rf" autocomplete="off">
    <div class="card"><div class="field"><label for="r_name">Nom</label><input id="r_name" type="text" value="${esc(r.name)}"></div>
      <div class="field"><label for="r_notes">Notes</label><textarea id="r_notes" style="min-height:70px">${esc(r.notes)}</textarea></div>
      <label class="check"><input id="r_arch" type="checkbox" ${r.archived ? 'checked' : ''}> Archivé (n'apparaît plus dans la saisie)</label>
      <p class="muted" style="margin:4px 0 0">${used.length} saut(s) avec cet équipement${used.length ? `, du ${fmtDate(used[0].date)} au ${fmtDate(used[used.length - 1].date)}` : ''}.</p></div>
    <div class="card"><h2>Composants</h2><div id="comps">${comps.map(compRow).join('')}</div>
      <button type="button" class="btn" id="addComp">＋ Ajouter un composant</button></div>
    <div class="card"><h2>Rappels</h2><div id="rems">${r.reminders.map(remRow).join('')}</div>
      <button type="button" class="btn" id="addRem">＋ Ajouter un rappel</button></div>
    <div class="btns"><button class="btn primary" type="submit">Enregistrer</button>
      ${used.length ? '' : '<button class="btn danger" type="button" id="delRig">Supprimer</button>'}</div>
  </form>`;
  const wire = () => {
    $$('[data-rm]').forEach(b => b.onclick = () => b.parentElement.remove());
    $$('[data-rmrem]').forEach(b => b.onclick = () => b.closest('[data-rem]').remove());
  };
  wire();
  $('#addComp').onclick = () => { $('#comps').insertAdjacentHTML('beforeend', compRow()); wire(); };
  $('#addRem').onclick = () => { $('#rems').insertAdjacentHTML('beforeend', remRow({ interval_unit: 'Months' })); wire(); };
  $('#rf').onsubmit = async e => {
    e.preventDefault();
    const name = trim($('#r_name').value);
    if (!name) return toast('Nom manquant');
    if (name !== r.name) {
      if (C.rigs.some(x => x !== r && x.name === name)) return toast('Ce nom existe déjà');
      renameEverywhere('rigs', r.name, name); r.name = name;
    }
    r.notes = $('#r_notes').value; r.archived = $('#r_arch').checked;
    r.components = $$('#comps .comp').map(d => ({ name: trim($('[data-c=name]', d).value), serial_number: trim($('[data-c=serial_number]', d).value), notes: '' })).filter(c => c.name || c.serial_number);
    r.reminders = $$('#rems [data-rem]').map(d => ({ name: trim($('[data-m=name]', d).value), last_completed_date: $('[data-m=last_completed_date]', d).value,
      interval: toInt($('[data-m=interval]', d).value) || 0, interval_unit: $('[data-m=interval_unit]', d).value })).filter(m => m.name || m.last_completed_date);
    await save(); toast('Équipement enregistré'); go('#/materiel', true);
  };
  $('#delRig')?.addEventListener('click', async () => {
    if (!confirm(`Supprimer « ${r.name} » ?`)) return;
    C.rigs = C.rigs.filter(x => x !== r); await save(); go('#/materiel', true);
  });
}

const LISTS = { locations: ['Zones de saut', 'zone'], aircrafts: ['Aéronefs', 'aéronef'], skydive_types: ['Types de saut', 'type'] };

function renderNameList(key) {
  setTab('plus'); setFab('Ajouter', async () => {
    const n = trim(prompt('Nom :')); if (!n) return;
    if (C[key].some(x => x.name === n)) return toast('Ce nom existe déjà');
    ensureName(key, n); await save(); renderNameList(key);
  });
  setTop(LISTS[key][0], { back: true });
  const items = [...C[key]].sort((a, b) => usage(FIELD_OF[key], b.name).length - usage(FIELD_OF[key], a.name).length);
  view().innerHTML = `<p class="muted" style="margin:0 2px 10px;font-size:14px">Touchez un élément pour le renommer, l'archiver ou le supprimer. Le chiffre est le nombre de sauts.
    Un élément <b>archivé</b> n'est plus proposé lors de la saisie d'un saut, mais reste sur les anciens sauts.</p>
    <ul class="list">${items.map(x => `<li><button class="row" data-id="${esc(x.id)}"><div class="num">${usage(FIELD_OF[key], x.name).length}</div>
    <div class="main"><div class="top"><b>${esc(x.name)}</b>${x.active ? '' : '<span class="tag">archivé</span>'}</div></div></button></li>`).join('')}</ul>`;
  $$('[data-id]').forEach(b => b.onclick = () => editNameItem(key, C[key].find(i => i.id === b.dataset.id)));
}

/** Fenêtre : renommer (partout), archiver / réactiver, supprimer (seulement si aucun saut ne l'utilise). */
function editNameItem(key, x) {
  const used = usage(FIELD_OF[key], x.name).length;
  const d = document.createElement('dialog');
  d.className = 'sheet';
  d.innerHTML = `<form method="dialog">
    <h3>${{ locations: 'Zone de saut', aircrafts: 'Aéronef', skydive_types: 'Type de saut' }[key]}</h3>
    <p class="muted">${used ? `Utilisé par ${used} saut${used > 1 ? 's' : ''}.` : 'Utilisé par aucun saut.'}</p>
    <div class="field"><label for="ni_name">Nom</label><input id="ni_name" type="text" value="${esc(x.name)}"></div>
    <p class="muted" style="font-size:13px">Un nouveau nom est appliqué à tous les sauts concernés.</p>
    <div class="btns">
      <button class="btn primary" value="rename">Enregistrer le nom</button>
      <button class="btn" value="archive">${x.active ? 'Archiver' : 'Réactiver'}</button>
    </div>
    <div class="btns">
      <button class="btn danger" value="delete" ${used ? 'disabled' : ''}>Supprimer</button>
      <button class="btn" value="cancel">Annuler</button>
    </div>
    ${used ? `<p class="muted" style="font-size:13px;margin-top:8px">Suppression impossible tant que des sauts l'utilisent : vous pouvez l'archiver.</p>` : ''}
  </form>`;
  document.body.appendChild(d);
  d.addEventListener('close', async () => {
    const action = d.returnValue, n = trim($('#ni_name', d).value);
    d.remove();
    if (action === 'rename') {
      if (!n || n === x.name) return;
      if (C[key].some(i => i !== x && i.name === n)) return toast('Ce nom existe déjà');
      renameEverywhere(key, x.name, n); x.name = n; toast('Renommé');
    } else if (action === 'archive') {
      x.active = !x.active; toast(x.active ? 'Réactivé' : 'Archivé');
    } else if (action === 'delete') {
      if (usage(FIELD_OF[key], x.name).length) return toast('Utilisé par des sauts : suppression impossible');
      C[key] = C[key].filter(i => i !== x); toast('Supprimé');
    } else return;
    await save(); renderNameList(key);
  });
  d.showModal();
}

async function renderMore() {
  setTab('plus'); setTop('Plus'); setFab(null);
  const lb = C.meta.last_backup ? new Date(C.meta.last_backup).toLocaleString('fr-FR') : 'jamais';
  let persisted = null;
  try { persisted = await navigator.storage?.persisted?.(); } catch { /* ignore */ }
  view().innerHTML = `
    <div class="card"><h2>Sauvegarde</h2>
      <p style="margin-top:0">Vos données sont stockées uniquement sur cet appareil. Sauvegardez régulièrement le fichier JSON (Drive, e-mail, PC…).</p>
      <p class="muted">Dernière sauvegarde : ${esc(lb)}</p>
      <div class="btns">
        <button class="btn primary" data-act="share">Partager la sauvegarde</button>
        <button class="btn" data-act="backup">Télécharger (JSON)</button>
        <button class="btn" data-act="csv">Exporter en CSV (Excel)</button>
      </div></div>
    <div class="card"><h2>Importer</h2>
      <p style="margin-top:0">Charge un fichier <b>carnet.json</b> (ou une sauvegarde de cette appli). <b>Remplace</b> le carnet actuel.</p>
      <input type="file" id="imp" accept=".json,application/json" hidden>
      <button class="btn block" data-act="import">Choisir un fichier…</button></div>
    <div class="card"><h2>Listes</h2>
      <div class="btns">${Object.entries(LISTS).map(([k, [t]]) => `<a class="btn" href="#/liste/${k}">${t} (${C[k].length})</a>`).join('')}</div></div>
    <div class="card"><h2>Réglages</h2>
      <div class="field"><label for="unit">Unité d'altitude des nouveaux sauts</label>
        <select id="unit"><option value="Meters" ${C.settings.altitude_unit !== 'Feet' ? 'selected' : ''}>Mètres</option><option value="Feet" ${C.settings.altitude_unit === 'Feet' ? 'selected' : ''}>Pieds</option></select></div>
      <p class="muted" style="margin:0">Stockage protégé contre le nettoyage automatique : ${persisted === null ? 'inconnu' : persisted ? 'oui' : 'non'}</p></div>
    <p class="muted" style="text-align:center;font-size:13px">Carnet de sauts · version ${APP_VERSION} · ${C.jumps.length} sauts</p>`;
  $('#unit').onchange = async e => { C.settings.altitude_unit = e.target.value; await save(); toast('Réglage enregistré'); };
  $('#imp').onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    try {
      const n = await importFile(f);
      if (!confirm(`Importer ${n.jumps.length} sauts, ${n.rigs.length} équipements, ${n.locations.length} zones, ${n.aircrafts.length} aéronefs ?\n\nLe carnet actuel (${C.jumps.length} sauts) sera remplacé.`)) return;
      if (C.jumps.length) await DB.set('carnet_avant_import', C);
      C = n; await save(); toast(`${n.jumps.length} sauts importés`); go('#/sommaire');
    } catch (err) { alert(err.message); } finally { e.target.value = ''; }
  };
}

/* actions communes (boutons data-act) */
document.addEventListener('click', e => {
  const b = e.target.closest('[data-act]'); if (!b) return;
  const a = b.dataset.act;
  if (a === 'backup') exportJson(false);
  else if (a === 'share') exportJson(true);
  else if (a === 'csv') { download(`carnet-sauts_${stamp()}.csv`, csvText(), 'text/csv'); toast('Fichier CSV enregistré'); }
  else if (a === 'import') $('#imp').click();
});

/* ---------- routeur ---------- */
function go(hash, replace) {
  if (replace) { location.replace(hash); } else { location.hash = hash; }
}
function route() {
  const h = location.hash || '#/sommaire';
  const [, page, arg] = h.split('/').map(decodeURIComponent);
  window.scrollTo(0, 0);
  if (page === 'sauts') renderJumps();
  else if (page === 'saut') renderJumpForm(arg || 'nouveau');
  else if (page === 'materiel') renderRigs();
  else if (page === 'rig') renderRig(arg);
  else if (page === 'liste' && LISTS[arg]) renderNameList(arg);
  else if (page === 'plus') renderMore();
  else renderSummary();
}
$('#backBtn').onclick = () => {
  const h = location.hash;
  if (history.length > 1) history.back();
  else go(h.startsWith('#/rig') ? '#/materiel' : h.startsWith('#/liste') ? '#/plus' : '#/sauts', true);
};
window.addEventListener('hashchange', route);

/* ---------- démarrage ---------- */
(async () => {
  try {
    await load();
    navigator.storage?.persist?.().catch(() => {});
  } catch (e) {
    view().innerHTML = `<div class="card notice"><b>Erreur de stockage :</b> ${esc(e.message)}</div>`;
    return;
  }
  route();
  if ('serviceWorker' in navigator) {
    // Nouvelle version installée en arrière-plan : proposer de l'afficher tout de suite
    const hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadController) showUpdateBanner(); });
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' })
      .then(reg => {
        // vérifier aussi quand l'appli revient au premier plan (elle reste souvent ouverte en mémoire)
        document.addEventListener('visibilitychange', () => { if (!document.hidden) reg.update().catch(() => {}); });
      })
      .catch(() => {});
  }
})();

// accès pour les tests (console)
window.__carnet = { get data() { return C; }, async replace(d) { C = normalize(d); await save(); route(); } };
