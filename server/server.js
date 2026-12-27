'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const cfg = require('./lib/config');
const log = require('./lib/log');
const addons = require('./lib/addons');
const torrents = require('./lib/torrents');
const media = require('./lib/media');
const access = require('./lib/access');
const { nextEpisode } = require('./lib/episodes');
const progress = require('./lib/progress');
const shiftSrt = require('./lib/offset');
const watchlist = require('./lib/watchlist');
const { normLang } = require('./lib/langs');
const { version } = require('./package.json');

const HASH_RE = /^[a-f0-9]{40}$/;
const ID_RE = /^tt\d+(:\d+:\d+)?$/;
const TYPE_RE = /^(movie|series)$/;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

const needHash = (h) => {
  const hash = String(h || '').toLowerCase();
  if (!HASH_RE.test(hash)) throw new HttpError(400, 'Hash de torrent inválido');
  return hash;
};

const needTitle = (type, id) => {
  if (!TYPE_RE.test(type) || !ID_RE.test(id)) throw new HttpError(400, 'Título inválido');
};

const parseCaps = (q) => {
  const on = (k) => q.get(k) === '1';
  return { unknownAudio: q.get('audio') === 'other', browser: on('browser'), hevc: on('hevc'), hevc10: on('hevc10'), vp9: on('vp9'), ac3: on('ac3'), eac3: on('eac3'), uhd: on('uhd') };
};

const pendingPlays = new Map();

let playback;
let serial = Math.floor(Date.now() / 1000);
const titles = new Map();

async function preparePlay(hash, wanted, caps, type, id, requested) {
  const token = ++serial;
  const hasTitle = TYPE_RE.test(type || '') && ID_RE.test(id || '');
  const seeking = requested !== null && playback && playback.id === id && playback.hash === hash;
  const subsP = seeking ? playback.subsP : hasTitle
    ? addons.subtitles(type, id).catch((err) => {
        log(`[subs] ${err.message}`);
        return [];
      })
    : Promise.resolve([]);

  const entry = torrents.get(hash);
  const engine = await entry.ready;
  if (serial !== token) throw new HttpError(409, 'Reproducción reemplazada');
  const ep = /^tt\d+:(\d+):(\d+)$/.exec(id || '');
  const fileIdx = torrents.pickFile(engine, wanted, ep ? { season: Number(ep[1]), episode: Number(ep[2]) } : null);
  if (fileIdx < 0) throw new HttpError(404, 'El torrent no tiene archivos');
  const file = engine.files[fileIdx];
  // En un pack el hash se repite. Liberar el lector y la CPU antes de analizar el próximo archivo.
  if (entry.selected !== fileIdx) media.stopHash(hash);
  torrents.select(hash, fileIdx);
  log(`[play] ${file.name} (${(file.length / 1e9).toFixed(2)} GB)`);

  const local = `http://127.0.0.1:${cfg.port}/raw/${hash}/${fileIdx}`;
  const info = entry.probedIdx === fileIdx ? entry.info : await media.probe(local);
  if (serial !== token) throw new HttpError(409, 'Reproducción reemplazada');
  if (info) {
    entry.info = info;
    entry.probedIdx = fileIdx;
  }
  const plan = media.plan(info, caps, file.name);
  const duration = Math.floor(Number(info?.format?.duration) || 0);
  let start = requested ?? progress.position(type, id);
  if (duration && start >= duration) start = 0;
  let offset = plan.mode === 'direct' ? 0 : start;
  log(`[play] ${plan.reason}${plan.codecs ? ' — ' + plan.codecs : ''}`);

  // Velocidad que necesita el video (si se convierte el audio a AAC, un poco menos).
  const fallbackSeconds = (ep ? 45 : 100) * 60;
  const needBps = Math.round(plan.bitrate ? plan.bitrate / 8 : file.length / (duration || fallbackSeconds));
  torrents.setNeed(hash, needBps);

  let path;
  let streamFormat;
  if (plan.mode === 'direct') {
    media.stopHash(hash);
    if (!start) await torrents.prebuffer(hash, fileIdx, cfg.prebufferMB * 1024 * 1024, cfg.prebufferTimeoutSec * 1000);
    const safeName = file.name.replace(/[^\w.-]+/g, '_');
    path = `/raw/${hash}/${fileIdx}/${safeName}`;
    streamFormat = plan.format;
  } else {
    const speed = engine.swarm.downloadSpeed();
    const s = await media.startHls(hash, fileIdx, plan, local, offset, speed > 0 && speed < needBps * 1.25);
    offset = s.offset;
    path = `/hls/${s.id}/${s.master ? 'master' : 'index'}.m3u8`;
    streamFormat = 'hls';
  }

  const subtitles = (await subsP).map((s) => ({
    lang: s.lang,
    label: s.label,
    path: `/sub/${Buffer.from(s.url).toString('base64url')}.srt` + (offset ? '?offset=' + offset : ''),
  }));
  let subtitleDefault = -1;
  if (cfg.autoSubtitles && !cfg.noSubtitlesForAudio.map(normLang).includes(plan.audioLang)) {
    subtitleDefault = subtitles.findIndex((s) => s.lang === normLang(cfg.subtitleLangs[0]));
  }
  if (serial !== token) throw new HttpError(409, 'Reproducción reemplazada');
  const root = (id || '').split(':')[0];
  const item = titles.get(type + root) || progress.title(type, root) || { id: root, type, name: file.name, poster: '' };
  playback = { token, item, id, duration, sequence: 0, hasTitle, hash, subsP };
  return {
    token, duration, start, offset, autoNext: !!cfg.autoNext && type === 'series',
    hash,
    path,
    streamFormat,
    mode: plan.mode,
    reason: plan.reason,
    needBps,
    audioCodec: plan.audioCopy === false && plan.audioIndex != null ? 'aac' : (plan.audioCodec || ''),
    audioLang: plan.audioLang,
    title: file.name,
    audioLangs: cfg.preferredAudioLangs.map(normLang),
    subtitles,
    subtitleDefault,
  };
}

async function play(req, q) {
  const hash = needHash(q.get('hash'));
  const idxRaw = q.get('idx');
  const wanted = idxRaw != null && idxRaw !== '' ? parseInt(idxRaw, 10) : -1;
  const caps = parseCaps(q);
  let requested = q.has('start') ? Number(q.get('start')) : null;
  if (requested === null && q.has('legacy') && !progress.position(q.get('type'), q.get('id'))) {
    requested = Number(q.get('legacy'));
  }
  if (requested !== null && (!Number.isInteger(requested) || requested < 0 || requested > 86400))
    throw new HttpError(400, 'Posición inválida');
  const key = [hash, wanted, requested, JSON.stringify(caps), q.get('type'), q.get('id')].join('|');
  // Si el televisor repite el pedido mientras se prepara, se reutiliza el mismo.
  if (!pendingPlays.has(key)) {
    const p = preparePlay(hash, wanted, caps, q.get('type'), q.get('id'), requested).finally(() => pendingPlays.delete(key));
    pendingPlays.set(key, p);
  }
  const r = await pendingPlays.get(key);
  const base = `http://${req.headers.host}` + access.mediaPrefix(req, r);
  return {
    ...r,
    url: base + r.path,
    subtitles: r.subtitles.map((s) => ({ lang: s.lang, label: s.label, url: base + s.path })),
  };
}

const subCache = new Map();

async function serveSub(res, encoded, offset) {
  const url = Buffer.from(encoded, 'base64url').toString('utf8');
  if (/^subdl:[a-f0-9]{64}$/.test(url)) {
    let body = subCache.get(url);
    if (!body) {
      try { body = await addons.downloadSubdl(url.slice(6)); }
      catch { throw new HttpError(502, 'Servicio de subtítulos no disponible. Probá otra pista.'); }
      subCache.set(url, body);
      if (subCache.size > 30) subCache.delete(subCache.keys().next().value);
    }
    body = shiftSrt(body, offset);
    res.writeHead(200, {'Content-Type':'text/plain; charset=utf-8','Content-Length':Buffer.byteLength(body)});
    return res.end(body);
  }
  if (!/^https?:\/\//.test(url)) throw new HttpError(400, 'URL de subtítulo inválida');
  let text = subCache.get(url);
  if (text == null) {
    const r = await fetch(url, { headers: { 'user-agent': addons.UA } });
    if (!r.ok) throw new HttpError(502, `No se pudo bajar el subtítulo (HTTP ${r.status})`);
    const buf = Buffer.from(await r.arrayBuffer());
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(buf);
    } catch {
      text = buf.toString('latin1'); // subtítulos viejos en Windows-1252
    }
    text = text.replace(/^﻿/, '');
    subCache.set(url, text);
    if (subCache.size > 30) subCache.delete(subCache.keys().next().value);
  }
  res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end(shiftSrt(text, offset));
}

async function handle(req, res) {
  const u = new URL(req.url, 'http://x');
  const q = u.searchParams;
  const parts = u.pathname.split('/').filter(Boolean).map(decodeURIComponent);
  if (u.pathname === '/api/pair') {
    const result = access.pair(req, res);
    if (!result) throw new HttpError(401, 'Código inválido o vencido. Generá otro en la notebook.');
    return sendJson(res, 200, result);
  }

  const removing = u.pathname === '/api/progress/remove';
  if (removing ? req.method !== 'POST' : !['GET', 'HEAD'].includes(req.method))
    throw new HttpError(405, 'Método no permitido');

  if (parts[0] === 'assets' && parts.length === 2 && ['icon.png', 'wordmark.png'].includes(parts[1])) {
    const body = fs.readFileSync(path.join(__dirname, 'web', 'assets', parts[1]));
    res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': body.length, 'Cache-Control': 'public, max-age=3600' });
    return res.end(req.method === 'HEAD' ? undefined : body);
  }

  if (u.pathname === '/web' || u.pathname === '/web/') {
    const body = fs.readFileSync(path.join(__dirname, 'web', 'index.html'));
    res.writeHead(200, {'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-cache','X-Content-Type-Options':'nosniff'});
    return res.end(req.method === 'HEAD' ? undefined : body);
  }

  if (u.pathname !== '/api/ping' && !access.authorize(req, parts)) {
    throw new HttpError(401, 'Vinculá este dispositivo para usar BabylonStream.');
  }
  const [a, b, c, d] = parts;
  if (a === 'raw' && b && c != null) {
    return torrents.serveFile(req, res, needHash(b), parseInt(c, 10));
  }
  if (a === 'hls' && b && c && parts.length === 3) return media.serve(req, res, b, c);
  if (a === 'sub' && b && parts.length === 2) return serveSub(res, b.replace(/\.srt$/, ''), Math.min(86400, Math.max(0, Number(q.get('offset')) || 0)));

  if (a === 'api') {
    let out;
    if (b === 'ping') out = { ok: true, name: 'BabylonStream', version };
    else if (b === 'home') {
      out = await addons.home().catch(err => {
        if (!progress.homeRow()) throw err;
        return { rows: [] };
      });
      const mine = watchlist.homeRow();
      if (mine) out.rows.unshift(mine);
      const row = progress.homeRow();
      if (row) out.rows.unshift(row);
      out.letterboxdUser = watchlist.letterboxdUser();
    } else if (b === 'watchlist' && !c) out = watchlist.screen();
    else if (b === 'watchlist' && (c === 'add' || c === 'remove')) {
      const type = q.get('type') || '';
      const id = q.get('id') || '';
      needTitle(type, id);
      if (c === 'add') watchlist.add(await addons.meta(type, id));
      else watchlist.remove(type, id);
      out = { ok: true, inList: watchlist.has(type, id) };
    } else if (b === 'letterboxd') {
      try {
        watchlist.setLetterboxdUser(q.get('user'));
      } catch (err) {
        throw new HttpError(400, err.message);
      }
      out = { ok: true, user: watchlist.letterboxdUser() };
    }
    else if (b === 'search') {
      const text = (q.get('q') || '').trim();
      if (!text) throw new HttpError(400, 'Búsqueda vacía');
      const scope = q.get('scope');
      out = ['all', 'movie', 'series'].includes(scope) ? await addons.searchWeb(text, scope) : await addons.search(text);
    } else if (b === 'meta' && c && d) {
      needTitle(c, d);
      out = { ...(await addons.meta(c, d)), inList: watchlist.has(c, d), inLetterboxd: watchlist.inLetterboxd(d) };
      titles.set(c + d, { type: c, id: d, name: out.name, poster: out.poster });
      if (titles.size > 100) titles.delete(titles.keys().next().value);
    } else if (removing) {
      const type = q.get('type') || '';
      const id = q.get('id') || '';
      if (req.headers['x-babylon-action'] !== 'remove' || !TYPE_RE.test(type) || !/^tt\d+$/.test(id))
        throw new HttpError(400, 'Título inválido');
      progress.remove(type, id);
      // Una última marca en vuelo al cerrar el reproductor no debe volver a ponerlo en Inicio.
      if (playback?.item.type === type && playback.item.id === id) playback.hidden = true;
      out = { items: progress.homeRow()?.items || [] };
    } else if (b === 'progress' && c === 'row') {
      out = { items: progress.homeRow()?.items || [] };
    } else if (b === 'progress' && !c) {
      const seconds = Number(q.get('position'));
      const sequence = Number(q.get('seq'));
      if (!Number.isInteger(seconds) || seconds < 0 || seconds > 86400 || !Number.isSafeInteger(sequence))
        throw new HttpError(400, 'Progreso inválido');
      const p = playback;
      if (p?.hasTitle && !p.hidden && Number(q.get('token')) === p.token && sequence > p.sequence) {
        const finished = q.get('finished') === '1' && (!p.duration || seconds >= p.duration - 15);
        progress.save(p.item, p.id, seconds, finished, p.duration);
        p.sequence = sequence;
      }
      out = { ok: true };
    } else if (b === 'next' && c === 'series' && d) {
      needTitle(c, d);
      const meta = await addons.meta(c, d.split(':')[0]);
      out = { next: cfg.autoNext ? nextEpisode(meta, d) : null };
      // Durante la cuenta regresiva sólo consultar proveedores y trackers. No abrir otro motor.
      if (out.next) addons.sourceData(c, out.next.id).catch(err => log('[next]', err.message));
    } else if (b === 'streams' && c && d) {
      needTitle(c, d);
      out = await addons.streams(c, d, parseCaps(q));
    } else if (b === 'play') out = await play(req, q);
    else if (b === 'status') {
      const hash = needHash(q.get('hash'));
      out = { ...torrents.status(hash), ...media.status(hash) };
    } else if (b === 'stop') {
      const hash = needHash(q.get('hash'));
      if (!q.has('token') || Number(q.get('token')) === serial) {
        torrents.stopSoon(hash);
        media.stopSoon(hash);
      }
      out = { ok: true };
    } else throw new HttpError(404, 'No existe');
    return sendJson(res, 200, out);
  }

  if (u.pathname === '/') {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end(`BabylonStream ${version} funcionando.\n`);
  }
  throw new HttpError(404, 'No existe');
}

const server = http.createServer((req, res) => {
  const route = req.url.split(/[/?]/)[2];
  if (req.url.startsWith('/api/')) log(`${req.method} /api/${route}`);
  handle(req, res).catch((err) => {
    const status = err.status || 500;
    if (status >= 500) log(`[error] ${status}: ${err.message}`);
    if (res.headersSent) return res.destroy();
    sendJson(res, status, { error: err.message });
  });
});

torrents.init();
watchlist.init();
progress.init();
media.init();
torrents.onDestroy((hash) => media.stopHash(hash));

server.listen(cfg.port, '0.0.0.0', () => {
  log(`BabylonStream ${version} escuchando en el puerto ${cfg.port} (caché: ${cfg.cacheDir})`);
});

process.on('uncaughtException', (err) => log('[uncaught]', err.stack || err));
process.on('unhandledRejection', (err) => log('[unhandled]', (err && err.stack) || err));
