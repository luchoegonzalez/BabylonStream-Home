'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

const defaults = {
  port: 8095,
  // En Debian /var/tmp está en disco (no en RAM), importante con 2 GB de RAM.
  cacheDir: process.platform === 'linux' ? '/var/tmp/babylonstream' : path.join(os.tmpdir(), 'babylonstream'),
  // Datos que tienen que durar (Mi lista, identificadores externos). El instalador no toca esta carpeta.
  dataDir: path.join(__dirname, '..', 'data'),
  // Usuario externo cuya watchlist (pública) se muestra; también se cambia desde el televisor.
  letterboxdUser: '',
  letterboxdMax: 200,
  cinemetaUrl: 'https://v3-cinemeta.strem.io',
  streamAddons: ['https://torrentio.strem.fun', 'https://thepiratebay-plus.strem.fun'],
  // Códecs de audio que siempre se convierten a AAC, por ejemplo ["ac3", "eac3"] si hay pelis sin sonido.
  convertAudio: [],
  // Pistas con más canales que esto (5.1, 7.1) se consideran incompatibles con el televisor HD.
  maxAudioChannels: 2,
  subtitlesAddon: 'https://opensubtitles-v3.strem.io',
  subtitleLangs: ['spa', 'eng'],
  subtitlesPerLang: 3,
  // Si el audio elegido está en uno de estos idiomas no se activan subtítulos solos.
  autoSubtitles: true,
  autoNext: true,
  noSubtitlesForAudio: ['spa'],
  preferredAudioLangs: ['spa', 'eng'],
  maxStreams: 40,
  maxConnections: 50,
  // Colchón del principio de la peli antes de arrancar (MB) y cuánto esperarlo como máximo.
  prebufferMB: 10,
  prebufferTimeoutSec: 90,
  // Fuentes más pesadas que esto van al final de la lista.
  maxSizeGB: 4,
  metadataTimeoutSec: 60,
  probeTimeoutSec: 90,
  hlsStartTimeoutSec: 180,
  idleMinutes: 15,
  ffmpegPath: 'ffmpeg',
  ffprobePath: 'ffprobe',
  transcode: { maxHeight: 480, preset: 'ultrafast', crf: 26 },
};

const file = process.env.BABYLONSTREAM_CONFIG || path.join(__dirname, '..', 'config.json');
let user = {};
if (fs.existsSync(file)) {
  try {
    user = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    console.error(`[config] Error leyendo ${file}: ${err.message}`);
    process.exit(1);
  }
}

const cfg = { ...defaults, ...user, transcode: { ...defaults.transcode, ...(user.transcode || {}) } };
if (process.env.PORT) cfg.port = Number(process.env.PORT);

module.exports = cfg;
