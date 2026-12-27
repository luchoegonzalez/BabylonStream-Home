'use strict';
// Catálogo, fuentes y subtítulos mediante complementos HTTP.
const cfg = require('./config');
const torrents = require('./torrents');
const { normLang, langName } = require('./langs');
const { scrape } = require('./scrape');

const UA = 'Mozilla/5.0 (BabylonStream)';
const cache = new Map();
const pending = new Map();

async function getJson(url, ttlMs = 10 * 60 * 1000) {
  const hit = cache.get(url);
  if (hit && Date.now() - hit.t < ttlMs) return hit.data;
  if (!pending.has(url)) pending.set(url, fetchJson(url).finally(() => pending.delete(url)));
  return pending.get(url);
}

async function fetchJson(url) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 20000);
  try {
    const res = await fetch(url, { signal: ctrl.signal, headers: { 'user-agent': UA } });
    if (!res.ok) throw new Error(`HTTP ${res.status} desde ${new URL(url).host}`);
    const data = await res.json();
    cache.set(url, { t: Date.now(), data });
    if (cache.size > 300) cache.delete(cache.keys().next().value);
    return data;
  } catch (err) {
    if (err.name === 'AbortError') throw new Error(`Tiempo agotado consultando ${new URL(url).host}`);
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

const base = (url) => url.replace(/\/manifest\.json$/, '').replace(/\/+$/, '');
const yearOf = (m) => String(m.releaseInfo || m.year || '').slice(0, 9);

async function catalog(type, id, extra) {
  const url = `${base(cfg.cinemetaUrl)}/catalog/${type}/${id}${extra ? '/' + extra : ''}.json`;
  const data = await getJson(url);
  return (data.metas || [])
    .filter((m) => typeof m.id === 'string' && m.id.startsWith('tt'))
    .map((m, i) => ({
      id: m.id, type, name: String(m.name || ''), poster: String(m.poster || ''), year: yearOf(m),
      ...(!extra && id === 'top' && i < 5 && m.background ? { background: String(m.background) } : {}),
    }));
}

async function rowsFrom(defs) {
  const results = await Promise.allSettled(defs.map(([, type, id, extra]) => catalog(type, id, extra)));
  const rows = defs
    .map(([title], i) => ({ title, items: results[i].status === 'fulfilled' ? results[i].value : [] }))
    .filter((r) => r.items.length);
  if (!rows.length) {
    const failed = results.find((r) => r.status === 'rejected');
    if (failed) throw failed.reason;
  }
  return { rows };
}

function home() {
  return rowsFrom([
    ['Películas populares', 'movie', 'top'],
    ['Series populares', 'series', 'top'],
    ['Películas mejor puntuadas', 'movie', 'imdbRating'],
    ['Series mejor puntuadas', 'series', 'imdbRating'],
  ]);
}

function search(text) {
  const extra = 'search=' + encodeURIComponent(text);
  return rowsFrom([
    ['Películas', 'movie', 'top', extra],
    ['Series', 'series', 'top', extra],
  ]);
}

async function searchWeb(text, scope = 'all') {
  const extra = 'search=' + encodeURIComponent(text);
  const rows = [], errors = [];
  const query = async (type) => {
    try { return await catalog(type, 'top', extra); }
    catch (err) { errors.push({type, message: err.message}); return []; }
  };
  const [movies, series] = await Promise.all([
    scope !== 'series' ? query('movie') : [],
    scope !== 'movie' ? query('series') : [],
  ]);
  if (scope !== 'movie') rows.push({title:'Series', items:series});
  if (scope !== 'series') rows.push({title:'Películas', items:movies});
  return {rows, errors};
}

async function meta(type, id) {
  const data = await getJson(`${base(cfg.cinemetaUrl)}/meta/${type}/${id}.json`, 60 * 60 * 1000);
  const m = data.meta;
  if (!m) throw new Error('No se encontró la información del título');
  const info = [yearOf(m), (m.genres || []).slice(0, 3).join(', '), m.runtime, m.imdbRating ? `Puntaje ${m.imdbRating}` : '']
    .filter(Boolean)
    .join('  ·  ');
  const out = {
    id: m.id,
    type,
    name: String(m.name || ''),
    description: String(m.description || ''),
    poster: String(m.poster || ''),
    background: String(m.background || ''),
    info,
    minutes: runtimeMinutes(m.runtime),
    seasons: [],
  };
  if (type === 'series') {
    const now = Date.now();
    const bySeason = new Map();
    for (const v of m.videos || []) {
      const s = Number(v.season);
      const e = Number(v.episode ?? v.number);
      if (!Number.isFinite(s) || !Number.isFinite(e)) continue;
      const future = v.released && Date.parse(v.released) > now;
      if (!bySeason.has(s)) bySeason.set(s, []);
      bySeason.get(s).push({
        id: v.id || `${m.id}:${s}:${e}`,
        episode: e,
        future: !!future,
        title: `${e}. ${v.name || v.title || 'Episodio ' + e}${future ? '  (próximamente)' : ''}`,
      });
    }
    const order = [...bySeason.keys()].sort((a, b) => (a === 0) - (b === 0) || a - b);
    out.seasons = order.map((s) => ({
      season: s,
      title: s === 0 ? 'Especiales' : `Temporada ${s}`,
      episodes: bySeason.get(s).sort((a, b) => a.episode - b.episode),
    }));
  }
  return out;
}

// Algunos títulos vienen con emojis que el televisor no puede dibujar.
const EMOJI = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/gu;
const clean = (s) => String(s || '').replace(EMOJI, '').replace(/\s+/g, ' ').trim();

function flagsToCodes(text) {
  const flags = text.match(/[\u{1F1E6}-\u{1F1FF}]{2}/gu) || [];
  const codes = flags.map((f) => [...f].map((c) => String.fromCharCode(c.codePointAt(0) - 0x1f1e6 + 65)).join(''));
  return [...new Set(codes)].join('/');
}

const QUALITY_RE = /\b(2160p|4k|1080p|720p|576p|480p|360p)\b/i;

function qualityRank(q) {
  const m = QUALITY_RE.exec(q || '');
  if (!m) return 0;
  return { '2160p': 4, '4k': 4, '1080p': 3, '720p': 2, '576p': 1, '480p': 1, '360p': 0 }[m[1].toLowerCase()];
}

// Algunos proveedores ponen la calidad en el nombre y otros en la etiqueta.
function parseStream(s, hash) {
  const nameLines = String(s.name || '').split('\n');
  const text = String(s.title || s.description || '');
  const lines = text.split('\n');
  const file = clean((s.behaviorHints && s.behaviorHints.filename) || lines[0]);
  let quality = s.tag || (nameLines.length > 1 ? nameLines.slice(1).join(' ') : '');
  if (!QUALITY_RE.test(quality)) quality = (QUALITY_RE.exec(file) || [])[1] || quality;
  quality = clean(quality);
  const seeds = (text.match(/\u{1F464}\s*(\d+)/u) || [])[1];
  const size = (text.match(/\u{1F4BE}\s*([\d.,]+\s*[KMGT]i?B)/iu) || [])[1];
  const provider = (text.match(/\u{2699}\u{FE0F}?\s*([^\n]+)/u) || [])[1] || (nameLines.length === 1 ? nameLines[0] : '');
  return {
    hash,
    idx: Number.isInteger(s.fileIdx) ? s.fileIdx : -1,
    file,
    quality,
    qualityRank: qualityRank(quality + ' ' + file),
    size: size || '',
    bytes: parseSize(size),
    seeds: Number(seeds) || 0,
    langs: flagsToCodes(text),
    provider: clean(provider),
    hevc: /x265|hevc|h\.?265/i.test(file + ' ' + quality),
    uhd: /\b(4k|2160p|uhd)\b/i.test(quality + ' ' + file),
    audio: audioKind(`${file} ${lines.slice(0, 2).join(' ')}`),
  };
}

// Tipo de audio según el nombre: 'stereo' (anda seguro en el televisor HD),
// 'surround' (5.1/7.1, otros formatos: puede salir sin sonido) u 'other' (no lo dice).
function audioKind(text) {
  const t = String(text).replace(/\b\d{3,4}p\b/gi, ' ');
  if (/(^|[^\d])[5-7][ ._]?1([^\d]|$)|\b[68]ch\b/i.test(t)) return 'surround';
  if (/(^|[^\d])2[ ._]0([^\d]|$)|\bstereo\b|\b2ch\b/i.test(t)) return 'stereo';
  if (/dts|truehd|atmos|\bddp|dd\+|e-?ac-?3|\bac-?3\b|\bdd\b/i.test(t)) return 'surround';
  if (/\b(aac|mp3)\b/i.test(t)) return 'stereo';
  return 'other';
}

function formatRate(bps) {
  if (bps >= 1048576) return `${(bps / 1048576).toFixed(1)} MB/s`;
  return `${Math.round(bps / 1024)} KB/s`;
}

function buildLabel(s, recent) {
  const seeds = s.live != null ? `${s.live} seeds` : s.seeds ? `${s.seeds} seeds (viejo)` : '';
  let need = s.need ? `~${formatRate(s.need)}` : '';
  if (need && recent && s.need > recent) need += ' PESADA';
  return [s.quality, s.size, seeds, need, s.langs, s.provider, s.hevc ? 'HEVC' : ''].filter(Boolean).join('  |  ') || s.file;
}

function runtimeMinutes(text) {
  const t = String(text || '');
  const h = /(\d+)\s*h/i.exec(t);
  const m = /(\d+)\s*m/i.exec(t);
  if (h || m) return (h ? Number(h[1]) * 60 : 0) + (m ? Number(m[1]) : 0);
  return Number(t) || 0;
}

function parseSize(text) {
  const m = /([\d.,]+)\s*([KMGT])i?B/i.exec(text || '');
  if (!m) return 0;
  const units = { K: 1e3, M: 1e6, G: 1e9, T: 1e12 };
  return Number(m[1].replace(',', '.')) * units[m[2].toUpperCase()];
}

// Sólo se conserva la última consulta, suficiente para compartir la cuenta regresiva
// con la apertura de Fuentes sin almacenar otra copia de cada catálogo.
let latest;
function sourceData(type, id) {
  const key = type + ':' + id;
  if (latest?.key === key && Date.now() < latest.until) return latest.promise;
  const promise = loadSources(type, id);
  latest = { key, promise, until: Date.now() + 60000 };
  promise.catch(() => { if (latest?.promise === promise) latest = null; });
  return promise;
}

async function loadSources(type, id) {
  const duration = meta(type, id.split(':')[0]).then((m) => m.minutes).catch(() => 0);
  const results = await Promise.allSettled(
    cfg.streamAddons.map((a) => getJson(`${base(a)}/stream/${type}/${id}.json`, 30 * 60 * 1000)),
  );
  const list = [];
  const seen = new Map();
  for (const r of results) {
    if (r.status !== 'fulfilled') continue;
    for (const s of r.value.streams || []) {
      if (!s.infoHash) continue;
      const hash = String(s.infoHash).toLowerCase();
      if (!/^[a-f0-9]{40}$/.test(hash)) continue;
      const item = parseStream(s, hash);
      torrents.rememberTrackers(hash, (s.sources || []).filter((x) => x.startsWith('tracker:')).map((x) => x.slice(8)));
      // El mismo torrent puede venir de dos addons: se deja uno, mejor si indica el archivo exacto.
      const prev = seen.get(hash);
      if (prev) {
        if (prev.idx < 0 && item.idx >= 0) Object.assign(prev, { idx: item.idx, file: item.file });
        if (!prev.langs && item.langs) prev.langs = item.langs;
        continue;
      }
      seen.set(hash, item);
      list.push(item);
    }
  }
  if (!list.length) {
    const failed = results.find((r) => r.status === 'rejected');
    if (failed) throw failed.reason;
  }
  // Seeds en vivo (los de los addons pueden tener semanas) y duración para estimar la velocidad necesaria.
  const [live, minutes] = await Promise.all([
    scrape([...seen.keys()], 2500).catch(() => new Map()),
    duration,
  ]);
  for (const s of list) {
    const l = live.get(s.hash);
    s.live = l ? l.seeders : null;
    s.seeds = l ? l.seeders : s.seeds;
    s.need = s.bytes && minutes ? Math.round(s.bytes / (minutes * 60)) : 0;
  }
  return list;
}

function videoConversion(s, caps) {
  const name = s.file + ' ' + s.quality;
  if (!caps.uhd && s.uhd) return true;
  if (s.hevc) return /10.?bit|hdr/i.test(name) ? !caps.hevc10 : !caps.hevc;
  if (/\bvp0?9\b/i.test(name)) return !caps.vp9;
  return /\b(av1|av01|xvid|divx|hi10p)\b|10.?bit/i.test(name);
}

async function streams(type, id, caps) {
  const recent = torrents.recentSpeed();
  const list = (await sourceData(type, id)).map(s => ({ ...s, convertVideo: videoConversion(s, caps) }));
  // En la notebook convertir el video puede ser más lento que verlo, incluso con muchos seeds.
  // Dejar un 25% de margen para los picos de bitrate y las fluctuaciones del Wi-Fi.
  const maxBytes = cfg.maxSizeGB * 1e9;
  const penalty = (s) =>
    (s.live === 0 ? 64 : 0) +
    (s.convertVideo ? 32 : 0) +
    (!caps.uhd && s.uhd ? 16 : 0) +
    (s.bytes > maxBytes ? 8 : 0) +
    (recent && s.need * 1.25 > recent ? 4 : 0) +
    (s.seeds < 3 ? 2 : 0) +
    (s.audio !== 'stereo' ? 1 : 0);
  list.sort((a, b) => penalty(a) - penalty(b) || b.seeds - a.seeds);

  const out = list.slice(0, cfg.maxStreams).map((s, rank) => ({
    hash: s.hash,
    idx: s.idx,
    label: (s.convertVideo ? 'Conversión de video · ' : '') + buildLabel(s, recent),
    file: s.file,
    rank,
    seeds: s.seeds,
    mb: Math.round(s.bytes / 1e6),
    audio: s.audio,
    qualityRank: s.qualityRank,
  }));
  return { streams: out, recentSpeed: recent, recentText: recent ? formatRate(recent) : '' };
}

const subdlFiles = new Map();
const keyFile = require('path').join(require('os').homedir(), '.babylonstream-subdl');
function subdlKey() {
  try { return require('fs').readFileSync(keyFile, 'utf8').trim(); } catch { return ''; }
}

async function subdlRequest(url, key) {
  const target = new URL(url, 'https://api.subdl.com');
  if (!['https://api.subdl.com','https://dl.subdl.com'].includes(target.origin)) throw Error('Servidor de subtítulos inválido');
  const res = await fetch(target, { signal: AbortSignal.timeout(8500), headers: {
    Authorization: 'Bearer ' + key, 'user-agent': UA,
  } });
  if (!res.ok) throw Error('Servicio de subtítulos HTTP ' + res.status);
  return res;
}

async function searchSubdl(type, id) {
  const key = subdlKey();
  if (!key) return [];
  const [imdb_id, season, episode] = id.split(':');
  const languages = cfg.subtitleLangs.map(l => ({spa:'es', eng:'en',por:'pt',fre:'fr',ita:'it',ger:'de',jpn:'ja'})[normLang(l)]).filter(Boolean);
  const query = new URLSearchParams({imdb_id, type: type === 'series' ? 'tv' : 'movie', languages: languages.join(','), unpack:'1'});
  if (season && episode) { query.set('season', season); query.set('episode', episode); }
  const data = await (await subdlRequest('/api/v2/subtitles/search?' + query, key)).json();
  const items = data.subtitles || data.data?.subtitles || data.results?.subtitles || data.data || data.results || data;
  if (!Array.isArray(items)) throw Error('Formato de subtítulos inesperado');
  const out = [];
  for (const sub of items) {
    if (!sub) continue;
    const lang = normLang(sub.lang || sub.language_code || sub.language || '');
    if (season && sub.season != null && Number(sub.season) !== Number(season)) continue;
    if (episode && sub.episode > 0 && Number(sub.episode) !== Number(episode)) continue;
    const files = Array.isArray(sub.unpack_files) ? sub.unpack_files : [];
    let url;
    if (files.length > 1) {
      const file = files.find(f => {
        const name = String(f.file_name || f.name || f.filename || '');
        const match = /s(\d+)e(\d+)|\b(\d+)x(\d+)/i.exec(name);
        return f.url && !/\.(ass|ssa|sub|idx)$/i.test(name) && (!episode ||
          (Number(f.episode ?? match?.[2] ?? match?.[4]) === Number(episode) &&
           Number(f.season ?? match?.[1] ?? match?.[3] ?? season) === Number(season)));
      });
      if (file) url = file.url;
    } else if (/^[\w-]+$/.test(sub.n_id || '')) {
      url = '/api/v2/subtitles/' + sub.n_id + '/download?format=file';
    } else if (files.length) url = files[0].url;
    if (!url || typeof url !== 'string') continue;
    const token = require('crypto').createHash('sha256').update(url).digest('hex');
    subdlFiles.set(token, url);
    if (subdlFiles.size > 500) subdlFiles.delete(subdlFiles.keys().next().value);
    out.push({lang, url:'subdl:' + token});
  }
  return out;
}

async function downloadSubdl(token) {
  const url = subdlFiles.get(token);
  const key = subdlKey();
  if (!url || !key) throw Error('Pista de subtítulos vencida');
  const response = await subdlRequest(url, key);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length > 4000000 || bytes.slice(0,2).toString() === 'PK') throw Error('Archivo de subtítulos no compatible');
  let text;
  try { text = new TextDecoder('utf-8',{fatal:true}).decode(bytes); }
  catch { text = new TextDecoder('windows-1252').decode(bytes); }
  text = text.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n');
  if (!/^\d{1,3}:\d\d:\d\d[.,]\d{3}\s*-->/m.test(text)) throw Error('El servicio de subtítulos no devolvió una pista de texto válida');
  return text.replace(/^WEBVTT[^\n]*\n+/,'').replace(/(\d\d:\d\d:\d\d)\.(\d{3})/g,'$1,$2');
}

async function subtitles(type, id) {
  const lists = await Promise.allSettled([
    getJson(base(cfg.subtitlesAddon) + '/subtitles/' + type + '/' + id + '.json', 5 * 60 * 1000).then(d => d.subtitles || []),
    searchSubdl(type, id),
  ]);
  const out = [], seen = new Set();
  const names = ['Principal','Alternativa'];
  for (const lang of cfg.subtitleLangs) {
    const want = normLang(lang);
    lists.forEach((result, index) => {
      if (!Array.isArray(result.value)) return;
      let n = 0;
      for (const s of result.value) {
        if (!s?.url || seen.has(s.url) || normLang(s.lang || '') !== want) continue;
        if (n >= cfg.subtitlesPerLang) break;
        seen.add(s.url);
        out.push({lang:want, label:langName(want) + ' ' + (++n) + ' (' + names[index] + ')', url:s.url});
      }
    });
  }
  lists.forEach((r,i) => { if (r.status === 'rejected') console.warn('[subs] ' + names[i] + ' no disponible'); });
  return out;
}

module.exports = { home, search, searchWeb, meta, streams, sourceData, subtitles, downloadSubdl, UA };
