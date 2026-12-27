'use strict';
// Motor de torrents: baja las piezas en el orden en que se piden, para poder ver mientras descarga.
const fs = require('fs');
const path = require('path');
const torrentStream = require('torrent-stream');
const cfg = require('./config');
const log = require('./log');

const DEFAULT_TRACKERS = [
  'udp://tracker.opentrackr.org:1337/announce',
  'udp://open.demonii.com:1337/announce',
  'udp://open.stealth.si:80/announce',
  'udp://tracker.torrent.eu.org:451/announce',
  'udp://exodus.desync.com:6969/announce',
  'udp://explodie.org:6969/announce',
  'udp://tracker.openbittorrent.com:6969/announce',
];

const VIDEO_EXT = /\.(mkv|mp4|m4v|avi|mov|ts|m2ts|webm|wmv|mpg|mpeg|flv)$/i;
const MIME = { '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.mkv': 'video/x-matroska', '.webm': 'video/webm', '.avi': 'video/x-msvideo', '.ts': 'video/mp2t' };

const engines = new Map(); // hash -> { hash, engine, ready, active, last, dir }
const trackers = new Map(); // hash -> [urls]
const destroyHooks = [];

const torrentsDir = () => path.join(cfg.cacheDir, 'torrents');

function rememberTrackers(hash, list) {
  if (list.length) trackers.set(hash, list);
  if (trackers.size > 2000) trackers.delete(trackers.keys().next().value);
}

function get(hash) {
  let entry = engines.get(hash);
  if (entry) {
    touch(hash);
    return entry;
  }
  // Una reproducción a la vez, incluido el cambio al episodio siguiente.
  for (const other of engines.keys()) destroy(other);

  const list = [...new Set([...(trackers.get(hash) || []), ...DEFAULT_TRACKERS])];
  const magnet = `magnet:?xt=urn:btih:${hash}` + list.map((t) => '&tr=' + encodeURIComponent(t)).join('');
  const dir = path.join(torrentsDir(), hash);
  // Los trackers se pasan también aparte: torrent-stream los ignora si ya tenía la metadata en caché.
  const engine = torrentStream(magnet, {
    path: dir,
    tmp: path.join(cfg.cacheDir, 'meta'),
    trackers: list,
    connections: cfg.maxConnections,
    uploads: 4,
    dht: true,
    verify: true,
  });
  engine.listen();
  entry = { hash, engine, dir, readers: new Map(), active: 0, last: Date.now(), ready: null };
  entry.ready = new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error('No se pudo obtener la info del torrent. Probá otra fuente con más seeds.')),
      cfg.metadataTimeoutSec * 1000,
    );
    engine.once('ready', () => {
      clearTimeout(timer);
      log(`[torrent] ${hash} listo: ${engine.torrent.name} (${engine.files.length} archivos)`);
      resolve(engine);
    });
    engine.once('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
  entry.ready.catch((err) => {
    log(`[torrent] ${hash} error: ${err.message}`);
    if (engines.get(hash) === entry) destroy(hash);
  });
  engines.set(hash, entry);
  log(`[torrent] ${hash} iniciando (${list.length} trackers)`);
  return entry;
}

function touch(hash) {
  const entry = engines.get(hash);
  if (entry) {
    entry.last = Date.now();
    entry.stopping = false;
  }
}

function pickFile(engine, wanted, episode) {
  const files = engine.files;
  if (Number.isInteger(wanted) && wanted >= 0 && wanted < files.length) return wanted;
  // Pack de temporada sin archivo indicado: buscar el episodio por nombre (S01E02, 1x02...).
  if (episode) {
    const s = episode.season;
    const e = episode.episode;
    const re = new RegExp(`(s0*${s}[ ._-]*e0*${e}(?!\\d))|(\\b0*${s}x0*${e}(?!\\d))`, 'i');
    const found = files
      .map((f, i) => ({ f, i }))
      .filter(({ f }) => VIDEO_EXT.test(f.name) && re.test(f.name))
      .sort((a, b) => b.f.length - a.f.length)[0];
    if (found) return found.i;
  }
  let best = -1;
  files.forEach((f, i) => {
    if (VIDEO_EXT.test(f.name) && (best < 0 || f.length > files[best].length)) best = i;
  });
  if (best < 0) files.forEach((f, i) => { if (best < 0 || f.length > files[best].length) best = i; });
  return best;
}

async function serveFile(req, res, hash, idx) {
  // Sólo /api/play inicia un torrent. Una lectura atrasada no debe reabrir el episodio anterior.
  const entry = engines.get(hash);
  if (!entry) {
    res.writeHead(404);
    return res.end();
  }
  const engine = await entry.ready;
  const file = engine.files[idx];
  if (!file || engines.get(hash) !== entry || idx !== entry.selected) {
    res.writeHead(404);
    return res.end();
  }
  const total = file.length;
  let start = 0;
  let end = total - 1;
  let status = 200;
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  if (m) {
    if (m[1] === '' && m[2] !== '') start = Math.max(0, total - Number(m[2]));
    else {
      start = Number(m[1] || 0);
      if (m[2] !== '') end = Math.min(Number(m[2]), total - 1);
    }
    if (start > end || start >= total) {
      res.writeHead(416, { 'Content-Range': `bytes */${total}` });
      return res.end();
    }
    status = 206;
  }
  const headers = {
    'Content-Type': MIME[path.extname(file.name).toLowerCase()] || 'application/octet-stream',
    'Accept-Ranges': 'bytes',
    'Content-Length': end - start + 1,
  };
  if (status === 206) headers['Content-Range'] = `bytes ${start}-${end}/${total}`;
  res.writeHead(status, headers);
  if (req.method === 'HEAD') return res.end();

  if (res.destroyed) return;
  // El lector ya selecciona el rango con prioridad sobre la descarga de fondo.
  const piece = Math.floor((file.offset + start) / engine.torrent.pieceLength);
  engine.critical(piece, 2);
  entry.active++;
  touch(hash);
  const stream = file.createReadStream({ start, end });
  const reader = { next: file.offset + start, end: file.offset + end, last: Date.now() };
  entry.readers.set(res, reader);
  stream.on('data', chunk => {
    reader.next += chunk.length;
    reader.last = Date.now();
  });
  let closed = false;
  const finish = () => {
    if (closed) return;
    closed = true;
    entry.readers.delete(res);
    entry.active--;
    // El cierre de FFmpeg también cierra /raw. No prolongar la descarga otros 15 minutos.
    if (!entry.stopping) entry.last = Date.now();
    stream.destroy();
  };
  res.on('close', finish);
  stream.on('error', (err) => {
    log(`[torrent] error leyendo ${file.name}: ${err.message}`);
    finish();
    res.destroy();
  });
  stream.pipe(res);
}

function status(hash) {
  const entry = engines.get(hash);
  if (!entry || !entry.engine.torrent) return { active: !!entry, peers: 0, speed: 0, progress: 0 };
  const { engine } = entry;
  const swarm = engine.swarm;
  // Progreso del archivo que se está bajando (el seleccionado, o el más grande).
  const idx = pickFile(engine, entry.selected);
  let progress = 0;
  const file = engine.files[idx];
  if (file) {
    const pl = engine.torrent.pieceLength;
    const first = Math.floor(file.offset / pl);
    const last = Math.floor((file.offset + file.length - 1) / pl);
    let have = 0;
    for (let i = first; i <= last; i++) if (engine.bitfield.get(i)) have++;
    progress = Math.floor((have / (last - first + 1)) * 100);
  }
  const buffer = entry.prebuffer ? Math.min(100, Math.round((contiguous(entry, entry.prebuffer.idx) / entry.prebuffer.bytes) * 100)) : -1;
  // Una buena tasa global no garantiza que esté disponible la pieza que pide FFmpeg.
  let waitingForPiece = false;
  for (const reader of entry.readers.values()) {
    if (reader.next > reader.end || Date.now() - reader.last < 2000) continue;
    const piece = Math.floor(reader.next / engine.torrent.pieceLength);
    if (!engine.bitfield.get(piece)) {
      waitingForPiece = true;
      engine.critical(piece, 2);
    }
  }
  return {
    active: true,
    waitingForPiece,
    peers: swarm.wires.length,
    speed: Math.round(swarm.downloadSpeed()),
    need: entry.needBps || 0,
    downloaded: swarm.downloaded,
    progress,
    buffer,
  };
}

// Bytes ya descargados de corrido desde el principio del archivo.
function contiguous(entry, idx) {
  const { engine } = entry;
  const file = engine.files[idx];
  if (!file) return 0;
  const pl = engine.torrent.pieceLength;
  const first = Math.floor(file.offset / pl);
  const last = Math.floor((file.offset + file.length - 1) / pl);
  let i = first;
  while (i <= last && engine.bitfield.get(i)) i++;
  if (i > last) return file.length;
  return Math.max(0, (i - first) * pl - (file.offset % pl));
}

// Si ya baja holgado, bastan 15 s de video. Con poca velocidad se mantiene toda la precarga.
function bufferBytes(max, need, speed) {
  if (!need || speed < need * 1.5) return max;
  return Math.min(max, Math.max(2 * 1024 * 1024, need * 15));
}

// El archivo ya está seleccionado. Esperar las piezas verificadas sin releer los MB del disco.
function prebuffer(hash, idx, bytes, timeoutMs) {
  const entry = engines.get(hash);
  if (!entry || !entry.engine.files[idx]) return;
  const { engine, needBps } = entry;
  const file = engine.files[idx];
  const target = Math.min(bufferBytes(bytes, needBps, engine.swarm.downloadSpeed()), file.length);
  if (contiguous(entry, idx) >= target) return;
  const first = Math.floor(file.offset / engine.torrent.pieceLength);
  const last = Math.floor((file.offset + target - 1) / engine.torrent.pieceLength);
  return new Promise((resolve) => {
    function finish() {
      clearTimeout(timer);
      engine.off('download', check);
      engine.deselect(first, last, true);
      entry.prebuffer = null;
      resolve();
    }
    function check(piece) {
      if (piece >= first && piece <= last && contiguous(entry, idx) >= target) finish();
    }
    const timer = setTimeout(finish, timeoutMs);
    entry.prebuffer = { idx, bytes: target, finish };
    engine.on('download', check);
    engine.critical(first, Math.min(2, last - first + 1));
    engine.select(first, last, true);
  });
}

// Velocidad de descarga que se viene logrando (promedio de las últimas pelis), para
// avisar qué fuentes probablemente no den abasto.
let recent = 0;
function sampleSpeed() {
  for (const e of engines.values()) {
    if (!e.engine.torrent || e.engine.swarm.wires.length === 0) continue;
    const speed = e.engine.swarm.downloadSpeed();
    if (speed < 30 * 1024) continue; // arrancando o ya terminó: no representa la conexión
    recent = recent ? Math.round(recent * 0.95 + speed * 0.05) : Math.round(speed);
    fs.writeFile(path.join(cfg.cacheDir, 'recent-speed'), String(recent), () => {});
  }
}

function recentSpeed() {
  return recent;
}

function setNeed(hash, bps) {
  const entry = engines.get(hash);
  if (entry) entry.needBps = bps;
}

// Baja el archivo completo en segundo plano (además de lo que se pide al reproducir).
function select(hash, idx) {
  const entry = engines.get(hash);
  if (!entry || !entry.engine.files[idx]) return;
  entry.prebuffer?.finish();
  if (entry.selected === idx) return;
  if (entry.selected != null) {
    entry.engine.files[entry.selected].deselect();
    // Un pack puede reutilizar el mismo motor para varios capítulos.
    for (const response of entry.readers.keys()) response.destroy();
    entry.needBps = 0;
  }
  entry.selected = idx;
  entry.engine.files[idx].select();
}

// Pide cerrar el torrent en ~20 s (si nadie lo vuelve a usar).
function stopSoon(hash) {
  const entry = engines.get(hash);
  if (entry) {
    entry.stopping = true;
    entry.last = Math.min(entry.last, Date.now() - cfg.idleMinutes * 60000 + 20000);
  }
}

function destroy(hash) {
  const entry = engines.get(hash);
  if (!entry) return;
  engines.delete(hash);
  entry.prebuffer?.finish();
  for (const response of entry.readers.keys()) response.destroy();
  log(`[torrent] ${hash} cerrado y borrado`);
  for (const fn of destroyHooks) fn(hash);
  const rm = () => {
    if (!engines.has(hash)) fs.rm(entry.dir, { recursive: true, force: true }, () => {});
  };
  try {
    entry.engine.destroy(rm);
  } catch {
    rm();
  }
}

function onDestroy(fn) {
  destroyHooks.push(fn);
}

function init() {
  fs.rmSync(torrentsDir(), { recursive: true, force: true });
  fs.mkdirSync(torrentsDir(), { recursive: true });
  setInterval(() => {
    const limit = Date.now() - cfg.idleMinutes * 60000;
    for (const [hash, e] of engines) if (e.active === 0 && e.last < limit) destroy(hash);
  }, 15000).unref();
  try {
    recent = Number(fs.readFileSync(path.join(cfg.cacheDir, 'recent-speed'), 'utf8')) || 0;
  } catch {}
  setInterval(sampleSpeed, 5000).unref();
}

module.exports = { init, get, pickFile, select, prebuffer, bufferBytes, setNeed, recentSpeed, serveFile, status, stopSoon, rememberTrackers, onDestroy, touch };
