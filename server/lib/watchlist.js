'use strict';
// Mi lista combina títulos locales con los de una lista pública externa.
const fs = require('fs');
const path = require('path');
const cfg = require('./config');
const log = require('./log');

const LB = 'https://letterboxd.com';
const LB_UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36';
const USER_RE = /^[A-Za-z0-9_]{1,40}$/;
const LB_TTL_MS = 30 * 60 * 1000;

const listFile = () => path.join(cfg.dataDir, 'watchlist.json');
const idsFile = () => path.join(cfg.dataDir, 'letterboxd-ids.json');

let state = { items: [], letterboxdUser: '' };
let ids = {}; // slug -> { id, type } o null si no tiene IMDb
const lb = { user: '', slugs: [], items: [], t: 0, syncing: null, done: 0, total: 0, error: '' };

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJson(file, data) {
  fs.mkdirSync(cfg.dataDir, { recursive: true });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data));
  fs.renameSync(tmp, file);
}

let idsTimer = null;
function saveIdsSoon() {
  if (idsTimer) return;
  idsTimer = setTimeout(() => {
    idsTimer = null;
    try {
      writeJson(idsFile(), ids);
    } catch (err) {
      log(`[letterboxd] no se pudo guardar el caché: ${err.message}`);
    }
  }, 3000);
}

function init() {
  state = { items: [], letterboxdUser: cfg.letterboxdUser || '', ...readJson(listFile(), {}) };
  ids = readJson(idsFile(), {});
  if (state.letterboxdUser) refreshLetterboxd();
}

const save = () => writeJson(listFile(), state);
const posterOf = (id) => `https://images.metahub.space/poster/small/${id}/img`;
const has = (type, id) => state.items.some((it) => it.type === type && it.id === id);
const inLetterboxd = (id) => lb.items.some((it) => it.id === id);

function add(meta) {
  if (has(meta.type, meta.id)) return;
  const year = (/\b(19|20)\d{2}\b/.exec(meta.info || '') || [''])[0];
  state.items.unshift({ id: meta.id, type: meta.type, name: meta.name, poster: meta.poster || posterOf(meta.id), year });
  save();
}

function remove(type, id) {
  const before = state.items.length;
  state.items = state.items.filter((it) => !(it.type === type && it.id === id));
  if (state.items.length !== before) save();
}

function setLetterboxdUser(user) {
  user = String(user || '').trim().replace(/^@/, '');
  if (user && !USER_RE.test(user)) throw new Error('Ese nombre de usuario de la cuenta externa no es válido');
  state.letterboxdUser = user;
  save();
  Object.assign(lb, { user: '', slugs: [], items: [], t: 0, done: 0, total: 0, error: '' });
  if (!user) return;
  if (lb.syncing) lb.syncing.then(() => refreshLetterboxd(true));
  else refreshLetterboxd(true);
}

// ---------------------------------------------------------------- El servicio externo

async function getHtml(url) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 20000);
  try {
    const res = await fetch(url, { signal: ctrl.signal, headers: { 'user-agent': LB_UA, accept: 'text/html' } });
    const text = await res.text();
    if (/<title>Just a moment/.test(text)) throw new Error('El servicio externo pidió verificación anti-bots');
    return { status: res.status, text };
  } catch (err) {
    if (err.name === 'AbortError') throw new Error('El servicio externo tardó demasiado en responder');
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

const decode = (s) =>
  s
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&');

function parsePage(html) {
  const out = [];
  const re = /data-item-name="([^"]*)"[^>]*?data-item-slug="([^"]*)"/g;
  let m;
  while ((m = re.exec(html))) {
    const full = decode(m[1]);
    const y = /^(.*) \((\d{4})\)$/.exec(full);
    out.push({ slug: m[2], name: y ? y[1] : full, year: y ? y[2] : '' });
  }
  return out;
}

async function resolveSlug(slug) {
  if (slug in ids) return ids[slug];
  const { status, text } = await getHtml(`${LB}/film/${encodeURIComponent(slug)}/`);
  if (status !== 200) throw new Error(`HTTP ${status} en la ficha de ${slug}`);
  const imdb = /imdb\.com\/title\/(tt\d+)/.exec(text);
  const tv = /data-tmdb-type="tv"/.test(text);
  ids[slug] = imdb ? { id: imdb[1], type: tv ? 'series' : 'movie' } : null;
  saveIdsSoon();
  return ids[slug];
}

function rebuildItems() {
  lb.items = lb.slugs
    .filter((s) => ids[s.slug])
    .map((s) => ({ id: ids[s.slug].id, type: ids[s.slug].type, name: s.name, poster: posterOf(ids[s.slug].id), year: s.year }));
}

async function syncLetterboxd(user) {
  const max = cfg.letterboxdMax;
  const slugs = [];
  for (let page = 1; slugs.length < max; page++) {
    const { status, text } = await getHtml(`${LB}/${user}/watchlist/page/${page}/`);
    if (status === 404) throw new Error(`No existe el usuario "${user}" en la lista externa`);
    if (status !== 200) throw new Error(`El servicio externo respondió HTTP ${status}`);
    const found = parsePage(text);
    slugs.push(...found);
    if (!found.length || !text.includes(`/watchlist/page/${page + 1}/`)) break;
  }
  if (state.letterboxdUser !== user) return;
  lb.slugs = slugs.slice(0, max);
  lb.total = lb.slugs.length;
  lb.done = lb.slugs.filter((s) => s.slug in ids).length;
  rebuildItems();

  // Fichas nuevas, de a pocas a la vez para no molestar al servicio externo.
  const pending = lb.slugs.filter((s) => !(s.slug in ids));
  let failed = 0;
  const worker = async () => {
    while (pending.length && state.letterboxdUser === user) {
      const s = pending.shift();
      try {
        await resolveSlug(s.slug);
      } catch (err) {
        failed++;
        log(`[letterboxd] ${s.slug}: ${err.message}`);
      }
      lb.done++;
      rebuildItems();
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  if (failed) log(`[letterboxd] ${failed} fichas no se pudieron leer; se reintentan en la próxima sincronización`);
}

function refreshLetterboxd(force = false) {
  const user = state.letterboxdUser;
  if (!user || lb.syncing) return;
  if (!force && lb.user === user && Date.now() - lb.t < LB_TTL_MS) return;
  lb.user = user;
  lb.error = '';
  log(`[letterboxd] sincronizando la watchlist de ${user}`);
  lb.syncing = syncLetterboxd(user)
    .then(() => log(`[letterboxd] ${lb.items.length} títulos de ${user}`))
    .catch((err) => {
      lb.error = err.message;
      log(`[letterboxd] ${err.message}`);
    })
    .finally(() => {
      lb.t = Date.now();
      lb.syncing = null;
    });
}

// ---------------------------------------------------------------- filas para el televisor

// Una sola fila para el inicio: lo agregado en el televisor y después lo de la cuenta externa.
function homeRow() {
  refreshLetterboxd();
  const seen = new Set();
  const items = [...state.items, ...lb.items].filter((it) => !seen.has(it.id) && seen.add(it.id)).slice(0, 100);
  return items.length ? { title: 'Mi lista', items } : null;
}

function screen() {
  refreshLetterboxd();
  const user = state.letterboxdUser;
  const rows = [];
  if (state.items.length) rows.push({ title: 'Agregadas desde el televisor', items: state.items });
  let lbTitle = `Lista externa (${user})`;
  if (lb.syncing && lb.total) lbTitle += `  —  cargando ${lb.done} de ${lb.total}...`;
  if (user && lb.items.length) rows.push({ title: lbTitle, items: lb.items });

  let message = '';
  if (user && lb.error) message = `Lista externa: ${lb.error}`;
  else if (user && lb.syncing && !lb.items.length) message = 'Cargando tu lista externa. Probá de nuevo en unos segundos.';
  else if (user && !lb.syncing && !lb.slugs.length && lb.t) message = `La lista de ${user} está vacía o es privada.`;
  else if (!rows.length) message = 'Tu lista está vacía. Agregá títulos desde su ficha, o vinculá tu cuenta con la opción "Importar".';
  return { rows, letterboxdUser: user, syncing: Boolean(lb.syncing), message };
}

module.exports = {
  init,
  add,
  remove,
  has,
  inLetterboxd,
  setLetterboxdUser,
  homeRow,
  screen,
  letterboxdUser: () => state.letterboxdUser,
};
