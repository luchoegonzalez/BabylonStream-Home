'use strict';
// Consulta en vivo a trackers UDP cuántos seeds y leechers tiene cada torrent (protocolo "scrape", BEP 15).
// Es una consulta chiquita por tracker: no descarga nada ni se conecta a peers.
const dgram = require('dgram');
const crypto = require('crypto');

const TRACKERS = [
  ['tracker.opentrackr.org', 1337],
  ['open.demonii.com', 1337],
  ['open.stealth.si', 80],
  ['tracker.torrent.eu.org', 451],
  ['exodus.desync.com', 6969],
];
const PROTOCOL_ID = Buffer.from('0000041727101980', 'hex');
const CHUNK = 70; // máximo de hashes por pedido de scrape
const cache = new Map(); // hash -> { t, seeders, leechers }
const TTL = 3 * 60 * 1000;

function scrapeTracker(host, port, hashes, timeoutMs) {
  return new Promise((resolve) => {
    const out = new Map();
    const sock = dgram.createSocket('udp4');
    let connId = null;
    let pending = 0;
    const txs = new Map(); // transaction id -> lista de hashes
    const done = () => {
      clearTimeout(timer);
      try { sock.close(); } catch {}
      resolve(out);
    };
    const timer = setTimeout(done, timeoutMs);
    const send = (buf) => sock.send(buf, port, host, (err) => { if (err) done(); });

    sock.on('error', done);
    sock.on('message', (msg) => {
      if (msg.length < 8) return;
      const action = msg.readUInt32BE(0);
      const tx = msg.readUInt32BE(4);
      if (action === 0 && msg.length >= 16 && connId === null) {
        connId = msg.subarray(8, 16);
        for (let i = 0; i < hashes.length; i += CHUNK) {
          const group = hashes.slice(i, i + CHUNK);
          const id = crypto.randomBytes(4).readUInt32BE(0);
          txs.set(id, group);
          pending++;
          const head = Buffer.alloc(16);
          connId.copy(head, 0);
          head.writeUInt32BE(2, 8);
          head.writeUInt32BE(id, 12);
          send(Buffer.concat([head, ...group.map((h) => Buffer.from(h, 'hex'))]));
        }
      } else if (action === 2 && txs.has(tx)) {
        const group = txs.get(tx);
        txs.delete(tx);
        group.forEach((h, i) => {
          const o = 8 + i * 12;
          if (o + 12 <= msg.length) out.set(h, { seeders: msg.readUInt32BE(o), leechers: msg.readUInt32BE(o + 8) });
        });
        if (--pending === 0) done();
      } else if (action === 3) {
        done();
      }
    });

    const connect = Buffer.alloc(16);
    PROTOCOL_ID.copy(connect, 0);
    connect.writeUInt32BE(0, 8);
    connect.writeUInt32BE(crypto.randomBytes(4).readUInt32BE(0), 12);
    send(connect);
  });
}

// Devuelve Map hash -> { seeders, leechers } con el máximo que informe algún tracker.
async function scrape(hashes, timeoutMs = 4000) {
  const now = Date.now();
  const result = new Map();
  const missing = [];
  for (const h of hashes) {
    const hit = cache.get(h);
    if (hit && now - hit.t < TTL) result.set(h, hit);
    else missing.push(h);
  }
  if (missing.length) {
    const answers = await Promise.all(TRACKERS.map(([host, port]) => scrapeTracker(host, port, missing, timeoutMs)));
    for (const h of missing) {
      let best = null;
      for (const a of answers) {
        const r = a.get(h);
        if (r && (!best || r.seeders > best.seeders)) best = r;
      }
      if (best) {
        const entry = { t: now, ...best };
        cache.set(h, entry);
        result.set(h, entry);
      }
    }
    if (cache.size > 3000) cache.clear();
  }
  return result;
}

module.exports = { scrape };
