'use strict';
// El operador genera un código en la terminal de la notebook. El cliente recibe
// una sesión propia. En disco sólo quedan verificadores, nunca los códigos.
const fs = require('node:fs');
const path = require('node:path');
const { randomBytes, randomInt, createHash } = require('node:crypto');
const cfg = require('./config');
const file = path.join(cfg.dataDir, 'devices.json');
const digest = (value) => createHash('sha256').update(value).digest('hex');
const random = () => randomBytes(32).toString('hex');
const lifetime = 90 * 86400;

function read() {
  try {
    const state = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!Array.isArray(state?.devices)) throw Error('Estado de acceso inválido');
    return state;
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
}
function write(state) {
  fs.mkdirSync(cfg.dataDir, { recursive: true });
  const tmp = file + '.' + process.pid;
  fs.writeFileSync(tmp, JSON.stringify(state), { mode: 0o600 });
  fs.renameSync(tmp, file);
}
function issue() {
  const state = read() || { devices: [] };
  const code = String(randomInt(10000000, 100000000));
  state.pending = { hash: digest(code), expires: Date.now() + 300000, attempts: 5 };
  write(state);
  return code;
}
function exchange(code) {
  const state = read();
  const p = state?.pending;
  if (!p || p.expires <= Date.now() || !p.attempts) return null;
  if (digest(code) !== p.hash) {
    p.attempts--;
    write(state);
    return null;
  }
  delete state.pending;
  const token = random();
  state.devices = state.devices.filter((d) => d.expires > Date.now()).slice(-15);
  state.devices.push({ hash: digest(token), expires: Date.now() + lifetime * 1000 });
  write(state);
  return token;
}

// El video de FFmpeg entra por loopback. No eximir a cualquier cliente local.
const internal = random();
let ticket;
function mediaPrefix(req, play) {
  ticket = null;
  if (!req.device || !req.headers.authorization) return '';
  ticket = {
    key: random(),
    device: req.device,
    expires: Date.now() + 12 * 3600000,
    files: new Set([play.path, ...play.subtitles.map((s) => s.path.split('?')[0])]),
    hls: play.streamFormat === 'hls' ? play.path.split('/')[2] : null,
  };
  return '/media/' + ticket.key;
}
function authorize(req, parts) {
  const state = read();
  if (parts[0] === 'media') {
    if (!ticket || parts[1] !== ticket.key || Date.now() >= ticket.expires) return false;
    if (state && !state.devices.some((d) => d.hash === ticket.device && d.expires > Date.now())) return false;
    parts.splice(0, 2);
    // Las listas HLS usan rutas relativas para sus segmentos.
    return (
      ticket.files.has('/' + parts.join('/')) ||
      (parts[0] === 'hls' && parts[1] === ticket.hls && parts.length === 3)
    );
  }
  if (!state) return true;
  if (
    parts[0] === 'raw' &&
    req.socket.remoteAddress === '127.0.0.1' &&
    req.headers['x-babylon-internal'] === internal
  )
    return true;
  const token =
    /^Bearer ([a-f0-9]{64})$/.exec(req.headers.authorization || '')?.[1] ||
    /(?:^|;\s*)babylon=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie || '')?.[1];
  if (!token) return false;
  const hash = digest(token);
  if (!state.devices.some((d) => d.hash === hash && d.expires > Date.now())) return false;
  req.device = hash;
  return true;
}

function pair(req, res) {
  if (req.method !== 'POST' || !req.headers['x-babylon-pair']) return null;
  const token = exchange(req.headers['x-babylon-pair'] || '');
  if (!token) return null;
  if (req.headers['x-babylon-client'] === 'tv') return { token };
  res.setHeader('Set-Cookie', `babylon=${token}; Max-Age=${lifetime}; Path=/; HttpOnly; SameSite=Strict`);
  return { ok: true };
}

if (require.main === module) {
  switch (process.argv[2]) {
    case 'pair':
      console.log('Acceso restringido. Código para un dispositivo (5 minutos):', issue());
      break;
    case 'revoke':
      write({ devices: [] });
      console.log('Sesiones revocadas. El acceso sigue restringido.');
      break;
    case 'disable':
      fs.rmSync(file, { force: true });
      console.log('Vinculación desactivada. Acceso abierto en la red local.');
      break;
    default:
      console.log('Uso: node lib/access.js pair | revoke | disable');
      process.exitCode = 1;
  }
}
module.exports = { authorize, pair, mediaPrefix, issue, internal };
