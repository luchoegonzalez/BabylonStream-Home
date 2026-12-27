'use strict';
// Análisis del archivo con ffprobe y, si el televisor no lo soporta, conversión a HLS con ffmpeg.
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { createInterface } = require('readline');
const cfg = require('./config');
const access = require('./access');
const torrents = require('./torrents');
const localHeaders = url => url.startsWith(`http://127.0.0.1:${cfg.port}/raw/`)
  ? ['-headers', `X-Babylon-Internal: ${access.internal}\r\n`] : [];
const log = require('./log');
const { normLang } = require('./langs');

const hlsRoot = () => path.join(cfg.cacheDir, 'hls');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const lastLine = (text) => String(text).trim().split('\n').pop() || 'error desconocido';

function probe(url) {
  return new Promise((resolve) => {
    const args = [
      '-v', 'error', '-probesize', '3000000', '-analyzeduration', '3000000',
      '-show_entries', 'format=format_name,duration,bit_rate,start_time:stream=index,codec_type,codec_name,codec_tag_string,channels,pix_fmt,width,height:stream_tags=language:stream_disposition=default,attached_pic',
      ...(url.startsWith('concat:') ? ['-ignore_editlist', '1'] : []),
      '-of', 'json', ...localHeaders(url), url,
    ];
    let out = '';
    const proc = spawn(cfg.ffprobePath, args, { stdio: ['ignore', 'pipe', 'ignore'] });
    const timer = setTimeout(() => proc.kill('SIGKILL'), cfg.probeTimeoutSec * 1000);
    proc.stdout.on('data', (d) => { out += d; });
    proc.on('error', (err) => {
      clearTimeout(timer);
      log(`[media] ffprobe no disponible: ${err.message}`);
      resolve(null);
    });
    proc.on('close', () => {
      clearTimeout(timer);
      try {
        resolve(JSON.parse(out));
      } catch {
        resolve(null);
      }
    });
  });
}

const langOf = (s) => normLang((s.tags && (s.tags.language || s.tags.LANGUAGE)) || 'und');
const tenBit = (v) => /1[02]/.test(v.pix_fmt || '');

function pickAudio(audios, isOk) {
  const rank = (s) => {
    const l = cfg.preferredAudioLangs.map(normLang).indexOf(langOf(s));
    return [
      l < 0 ? 99 : l,
      isOk(s) ? 0 : 1,
      ['aac', 'mp3'].includes(s.codec_name) ? 0 : 1, // preferir los formatos de mayor compatibilidad
      s.disposition && s.disposition.default ? 0 : 1,
      s.index,
    ];
  };
  return audios
    .map((s) => ({ s, r: rank(s) }))
    .sort((a, b) => {
      for (let i = 0; i < a.r.length; i++) if (a.r[i] !== b.r[i]) return a.r[i] - b.r[i];
      return 0;
    })
    .map((x) => x.s)[0];
}

// Decide cómo se reproduce: 'direct' (sin tocar), 'audio' (se convierte solo el audio),
// 'remux' (cambia el contenedor) o 'video' (se convierte todo; pesado para la notebook).
function plan(info, caps, name) {
  if (!info || !Array.isArray(info.streams)) {
    const fallback = planFromName(name, caps);
    return { ...fallback, browser: !!caps.browser };
  }
  const fmt = (info.format && info.format.format_name) || '';
  const container = /matroska|webm/.test(fmt) ? 'mkv' : /mp4|mov/.test(fmt) ? 'mp4' : null;
  const video = info.streams.find((s) => s.codec_type === 'video' && !(s.disposition && s.disposition.attached_pic));
  if (!video) throw new Error('El archivo no tiene video');

  let videoOk = false;
  if (video.codec_name === 'h264') videoOk = !tenBit(video);
  else if (video.codec_name === 'hevc') videoOk = tenBit(video) ? caps.hevc10 : caps.hevc;
  else if (video.codec_name === 'vp9') videoOk = caps.vp9 && container === 'mkv';
  if (!caps.uhd && (video.width > 1920 || video.height > 1080)) videoOk = false;

  const okAudio = new Set(['aac', 'mp3']);
  if (caps.browser && caps.ac3) okAudio.add('ac3');
  if (caps.browser && caps.eac3) okAudio.add('eac3');
  // Códecs que se convierten siempre (por ejemplo si el equipo informa soporte de AC3 pero no se oye).
  for (const c of cfg.convertAudio || []) okAudio.delete(String(c).toLowerCase());
  // El televisor HD no pasa a estéreo el audio de más canales (por ejemplo AAC 5.1): sale sin sonido.
  // Esas pistas se convierten a AAC estéreo (liviano: el video no se toca).
  const maxCh = caps.browser ? (cfg.maxAudioChannels || 2) : 2;
  const isOk = (s) => okAudio.has(s.codec_name) && Number(s.channels) > 0 && Number(s.channels) <= maxCh;
  const audios = info.streams.filter((s) => s.codec_type === 'audio');
  const audio = pickAudio(audios, isOk);
  const audioOk = !caps.unknownAudio && (!audio || isOk(audio));

  const p = {
    videoIndex: video.index,
    audioIndex: audio ? audio.index : (caps.unknownAudio ? 'a:0?' : null),
    audioCodec: audio ? audio.codec_name : '',
    audioLang: audio ? langOf(audio) : 'und',
    audioCopy: audioOk,
    bitrate: Number(info.format && info.format.bit_rate) || 0,
    codecs: `${video.codec_name}${tenBit(video) ? ' 10bit' : ''} / ${audio ? `${audio.codec_name} ${audio.channels || '?'}ch` : 'sin audio'} / ${fmt}`,
  };
  if (caps.browser) {
    const bp = { ...p, browser: true };
    if (!videoOk) return { ...bp, mode: 'video', reason: 'Video incompatible con el navegador: conversión a H.264' };
    bp.fmp4 = video.codec_name === 'hevc';
    if (container === 'mp4' && audioOk && audios.length <= 1 && (!bp.fmp4 || video.codec_tag_string === 'hvc1'))
      return { ...bp, mode: 'direct', format: 'mp4', reason: 'MP4 compatible: reproducción directa' };
    if (!audioOk) return { ...bp, mode: 'audio', reason: 'Audio convertido a AAC estéreo para el navegador' };
    return { ...bp, mode: 'remux', reason: 'Reempaquetado HLS para el navegador sin convertir el video' };
  }
  if (!videoOk) return { ...p, mode: 'video', reason: `Video ${video.codec_name} no compatible: se convierte (lento)` };
  // Aislar la pista estéreo para evitar que el televisor elija otra con el mismo idioma y códec.
  if (audioOk && audios.some(a => !isOk(a))) return { ...p, mode: 'remux', reason: 'Pista estéreo seleccionada para TV' };
  if (container && audioOk) return { ...p, mode: 'direct', format: container, reason: 'Compatible: reproducción directa' };
  if (!audioOk) {
    if (caps.unknownAudio) return { ...p, mode: 'audio', reason: 'Audio sin identificar: conversión a AAC estéreo' };
    const what = okAudio.has(audio.codec_name) ? `${audio.codec_name} de ${audio.channels} canales` : audio.codec_name;
    return { ...p, mode: 'audio', reason: `Audio ${what} no compatible: se convierte a AAC estéreo` };
  }
  return { ...p, mode: 'remux', reason: `Contenedor ${fmt} no compatible: se reempaqueta` };
}

// Si ffprobe no pudo (torrent muy lento), se adivina por el nombre del archivo.
function planFromName(name, caps) {
  const p = { videoIndex: 'v:0', audioIndex: 'a:0?', audioLang: 'und', codecs: 'sin analizar' };
  const hevc = /x265|hevc|h\.?265/i.test(name);
  const tenBitName = /10.?bit|hdr/i.test(name);
  if ((hevc && !(tenBitName ? caps.hevc10 : caps.hevc)) || /xvid|divx|\bav0?1\b/i.test(name) ||
      (!caps.uhd && /\b(4k|2160p|uhd)\b/i.test(name))) {
    return { ...p, mode: 'video', audioCopy: false, reason: 'Sin analizar; por el nombre, el video no es compatible: se convierte' };
  }
  return { ...p, mode: 'audio', fmp4: caps.browser && hevc, audioCopy: false, reason: 'Sin analizar: conversión a AAC estéreo' };
}

let sequence = 0;
const sessions = new Map(); // id ->{ id, hash, dir, proc, last, exited, stderr, ready }

function ffmpegArgs(p, input, dir, offset) {
  const args = ['-hide_banner', '-loglevel', 'error', '-nostdin', '-fflags', '+genpts',
    '-nostats', '-stats_period', '2', '-progress', 'pipe:1'];
  // Acotar los fotogramas en memoria del decodificador, el filtro y x264 en i386.
  if (p.mode === 'video') args.push('-threads:v', '2', '-filter_threads', '1');
  // Buscar en la entrada HTTP para que ffmpeg solicite el rango nuevo al torrent.
  if (offset) {
    args.push('-ss', String(offset));
    // Con video copiado, conservar también el audio desde el fotograma clave anterior.
    if (p.mode !== 'video') args.push('-noaccurate_seek', '-copyts', '-start_at_zero');
  }
  args.push(...localHeaders(input), '-i', input, '-map', `0:${p.videoIndex}`);
  if (p.audioIndex != null) args.push('-map', `0:${p.audioIndex}`);
  if (p.mode === 'video') {
    const t = cfg.transcode;
    args.push(
      '-c:v', 'libx264', '-threads:v', '2', '-preset', t.preset, '-crf', String(t.crf), '-pix_fmt', 'yuv420p',
      '-vf', `scale=-2:'min(${t.maxHeight},ih)':flags=fast_bilinear`, '-force_key_frames', 'expr:gte(t,n_forced*6)',
    );
  } else {
    args.push('-c:v', 'copy');
    if (p.fmp4) args.push('-tag:v', 'hvc1');
  }
  if (p.audioIndex != null) {
    if (p.audioCopy) args.push('-c:a', 'copy');
    else args.push('-c:a', 'aac', '-aac_coder', 'fast', '-profile:a', 'aac_low', '-ar', '48000', '-ac', '2', '-b:a', '192k');
  }
  if (offset && p.mode !== 'video') args.push('-muxdelay', '0');
  args.push(
    '-sn', '-dn', '-max_muxing_queue_size', '2048',
    '-f', 'hls', '-hls_time', '6', '-hls_list_size', '0', '-hls_playlist_type', 'event', '-start_number', '0',
    '-hls_flags', 'temp_file',
    '-hls_segment_filename', path.join(dir, p.fmp4 ? 'seg%05d.m4s' : 'seg%05d.ts'),
  );
  if (p.fmp4) args.push('-hls_segment_type', 'fmp4', '-hls_fmp4_init_filename', 'init.mp4');
  if (!p.browser) args.push('-master_pl_name', 'master.m3u8');
  args.push(path.join(dir, 'index.m3u8'));
  return args;
}

// Diferencias entre muestras, no la hora absoluta: -copyts puede empezar a mitad del episodio.
function conversionRate(samples, now) {
  if (!samples.length) return null;
  const first = samples[0], last = samples[samples.length - 1];
  if (now - last.at >= 10000) return 0;
  if (last.at - first.at < 6000) return null;
  return Math.max(0, Math.round(100000 * (last.seconds - first.seconds) / (last.at - first.at)) / 100);
}

function playlistInfo(text) {
  let seconds = 0, count = 0;
  for (const m of text.matchAll(/^#EXTINF:([\d.]+)/gm)) {
    seconds += Number(m[1]);
    count++;
  }
  return { count, seconds: Math.floor(seconds), complete: text.includes('#EXT-X-ENDLIST') };
}

function status(hash) {
  for (const s of sessions.values()) {
    if (s.hash !== hash) continue;
    let text = '';
    try { text = fs.readFileSync(path.join(s.dir, 'index.m3u8'), 'utf8'); } catch {}
    const { seconds, complete } = playlistInfo(text);
    return {
      mode: s.mode, readyUntil: s.offset + seconds, prepared: seconds, complete,
      rate: complete ? null : conversionRate(s.samples, Date.now()),
      failed: s.exited && !complete,
    };
  }
  return {};
}

async function waitPlaylist(s) {
  const deadline = Date.now() + cfg.hlsStartTimeoutSec * 1000;
  const file = path.join(s.dir, 'index.m3u8');
  let playableAt = 0;
  while (Date.now() < deadline) {
    let text = '';
    try {
      text = fs.readFileSync(file, 'utf8');
    } catch {}
    const { count: n, complete, seconds } = playlistInfo(text);
    const minimum = s.browser ? 2 : 4;
    if (n >= minimum && !playableAt) playableAt = Date.now();
    const rate = conversionRate(s.samples, Date.now());
    // Si la preparación apenas alcanza, guardar más margen en disco, con espera adicional acotada.
    const tight = rate !== null ? rate < 1.25 : s.slow;
    const target = tight ? 36 : (s.browser ? 12 : 24);
    const limit = Math.min(deadline, playableAt + (tight ? 18000 : 6000));
    if ((complete && n > 0) || (playableAt && (seconds >= target || Date.now() + 250 >= limit))) {
      if (!s.browser) {
        const master = path.join(s.dir, 'master.m3u8');
        const body = fs.existsSync(master) ? fs.readFileSync(master, 'utf8') : '';
        s.master = body.includes('#EXT-X-STREAM-INF:') && body.includes('index.m3u8');
      }
      return s;
    }
    if (s.exited) throw new Error('ffmpeg falló: ' + lastLine(s.stderr));
    if (!sessions.has(s.id)) throw new Error('Conversión cancelada');
    await sleep(250);
  }
  throw new Error('La conversión tardó demasiado en arrancar (¿torrent lento?)');
}

function startHls(hash, fileIdx, p, input, offset = 0, slow = false) {
  const id = `${hash}_${fileIdx}_${++sequence}`;
  // La notebook no da para dos conversiones a la vez.
  for (const other of [...sessions.keys()]) stop(other);

  const dir = path.join(hlsRoot(), id);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const args = ffmpegArgs(p, input, dir, offset);
  log(`[hls] ${id}: ${p.reason} (${p.codecs})`);
  const proc = spawn(cfg.ffmpegPath, args, { stdio: ['ignore', 'pipe', 'pipe'] });
  const s = { id, hash, dir, proc, slow, mode: p.mode, offset, samples: [],
    browser: !!p.browser, last: Date.now(), exited: false, stderr: '' };
  createInterface({ input: proc.stdout }).on('line', (line) => {
    if (!line.startsWith('out_time_us=')) return;
    const seconds = Number(line.slice(12)) / 1e6;
    if (!Number.isFinite(seconds)) return;
    s.samples.push({ at: Date.now(), seconds });
    if (s.samples.length > 9) s.samples.shift();
  });
  proc.stderr.on('data', (d) => { s.stderr = (s.stderr + d).slice(-4000); });
  proc.on('error', (err) => {
    s.exited = true;
    s.stderr += `\n${err.message}`;
  });
  proc.on('exit', (code) => {
    s.exited = true;
    log(`[hls] ${id}: ffmpeg terminó (código ${code})${code ? ' ' + lastLine(s.stderr) : ''}`);
  });
  sessions.set(id, s);
  s.ready = waitPlaylist(s).then(async () => {
    s.offset = offset;
    if (offset && p.mode !== 'video') {
      // El fragmento MP4 necesita la cabecera y sus tiempos sin aplicar dos veces la edit list.
      const first = await probe(p.fmp4
        ? 'concat:' + path.join(dir, 'init.mp4') + '|' + path.join(dir, 'seg00000.m4s')
        : path.join(dir, 'seg00000.ts'));
      const actual = Math.round(Number(first?.format?.start_time));
      if (actual >= 0 && actual <= offset) s.offset = actual;
    }
    return s;
  });
  s.ready.catch(() => stop(id));
  return s.ready;
}

function stop(id) {
  const s = sessions.get(id);
  if (!s) return;
  sessions.delete(id);
  if (!s.exited) s.proc.kill('SIGKILL');
  setTimeout(() => { if (!sessions.has(id)) fs.rm(s.dir, { recursive: true, force: true }, () => {}); }, 1000);
}

function stopHash(hash) {
  for (const [id, s] of sessions) if (s.hash === hash) stop(id);
}

function stopSoon(hash) {
  for (const s of sessions.values()) {
    if (s.hash === hash) s.last = Math.min(s.last, Date.now() - cfg.idleMinutes * 60000 + 20000);
  }
}

function serve(req, res, id, name) {
  const s = sessions.get(id);
  if (!s || !/^((?:master|index)\.m3u8|init\.mp4|seg\d{5}\.(?:ts|m4s))$/.test(name)) {
    res.writeHead(404);
    return res.end();
  }
  s.last = Date.now();
  // Aunque FFmpeg ya haya cerrado /raw, el cliente todavía necesita esta sesión y sus segmentos.
  torrents.touch(s.hash);
  const file = path.join(s.dir, name);
  if (name.endsWith('.m3u8')) {
    let text;
    try {
      text = fs.readFileSync(file, 'utf8');
    } catch {
      res.writeHead(404);
      return res.end();
    }
    // Que el televisor empiece desde el principio y no "en vivo".
    if (name === 'index.m3u8') text = text.replace('#EXTM3U\n', '#EXTM3U\n#EXT-X-START:TIME-OFFSET=0,PRECISE=YES\n');
    res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl', 'Cache-Control': 'no-store', 'Content-Length': Buffer.byteLength(text) });
    return res.end(text);
  }
  fs.stat(file, (err, st) => {
    if (err) {
      res.writeHead(404);
      return res.end();
    }
    res.writeHead(200, { 'Content-Type': name.endsWith('.ts') ? 'video/mp2t' : 'video/mp4', 'Content-Length': st.size });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
  });
}

function init() {
  fs.rmSync(hlsRoot(), { recursive: true, force: true });
  fs.mkdirSync(hlsRoot(), { recursive: true });
  setInterval(() => {
    const limit = Date.now() - cfg.idleMinutes * 60000;
    for (const [id, s] of sessions) if (s.last < limit) stop(id);
  }, 15000).unref();
}

module.exports = { init, probe, plan, startHls, serve, status, stopHash, stopSoon, playlistInfo, conversionRate };
