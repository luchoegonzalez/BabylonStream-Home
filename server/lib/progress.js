'use strict';
const fs = require('fs');
const path = require('path');
const cfg = require('./config');
const file = path.join(cfg.dataDir, 'progress.json');
let entries = [];

function init() {
  fs.mkdirSync(cfg.dataDir, { recursive: true });
  entries = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : [];
  // Los archivos anteriores ya están en orden de reproducción, de más reciente a más vieja.
  // Conservar el minuto de cada episodio aunque deje de estar en la portada.
  const seen = new Set();
  for (const e of entries) {
    const key = e.type + ':' + e.id;
    if (seen.has(key)) e.hidden = true;
    seen.add(key);
  }
}

function title(type, id) {
  const entry = entries.find(e => e.type === type && e.id === id);
  if (entry) return { type, id, name: entry.name, poster: entry.poster };
}

function position(type, id) {
  return entries.find(e => e.type === type && e.videoId === id)?.position || 0;
}

function persist(next) {
  fs.writeFileSync(file + '.tmp', JSON.stringify(next));
  fs.renameSync(file + '.tmp', file);
  entries = next;
}

function hideTitle(type, id) {
  return entries.map(e => e.type === type && e.id === id && !e.hidden ? { ...e, hidden: true } : e);
}

function remove(type, id) {
  if (entries.some(e => e.type === type && e.id === id && !e.hidden)) persist(hideTitle(type, id));
}

function save(item, videoId, seconds, finished, duration = 0) {
  const position = Math.floor(seconds);
  if (!finished && position < 1) return;
  const next = hideTitle(item.type, item.id).filter(e => e.type !== item.type || e.videoId !== videoId);
  if (!finished) next.unshift({ ...item, videoId, position, duration });
  persist(next);
}

function homeRow() {
  const items = entries.filter(e => !e.hidden).slice(0, 24).map(e => {
    const [, season, episode] = e.videoId.split(':');
    const time = [Math.floor(e.position / 3600), Math.floor(e.position / 60) % 60, e.position % 60]
      .map(n => String(n).padStart(2, '0')).join(':');
    return { ...e, year: (season ? 'T' + season + ' E' + episode + ' · ' : '') + time };
  });
  return items.length ? { title: 'Continuar viendo', items } : null;
}

module.exports = { init, title, position, save, remove, homeRow };
