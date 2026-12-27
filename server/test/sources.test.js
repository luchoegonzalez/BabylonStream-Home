'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const cfg = require('../lib/config');
const scrape = require('../lib/scrape');

test('la cuenta regresiva comparte consultas y la recomendación respeta el decodificador de cada equipo', async (t) => {
  const oldFetch = global.fetch;
  const oldScrape = scrape.scrape;
  const oldProviders = cfg.streamAddons;
  t.after(() => {
    global.fetch = oldFetch;
    scrape.scrape = oldScrape;
    cfg.streamAddons = oldProviders;
  });
  cfg.streamAddons = ['https://test.invalid'];
  let catalogs = 0, trackers = 0, providers = 0;
  const files = ['720p.x264.AAC', '1080p.HEVC.AAC', '720p.av1.AAC', '720p.h264.AAC'];
  global.fetch = async (url) => {
    if (url.includes('/meta/')) {
      catalogs++;
      return { ok: true, json: async () => ({ meta: { id: 'tt9', runtime: '45 min' } }) };
    }
    providers++;
    const streams = files.map((title, i) => ({ infoHash: String(i).repeat(40), title, fileIdx: i }));
    return { ok: true, json: async () => ({ streams }) };
  };
  scrape.scrape = async (hashes) => {
    trackers++;
    return new Map(hashes.map((hash, i) => [hash, { seeders: [50, 150, 200, 0][i] }]));
  };
  const addons = require('../lib/addons');
  const id = 'tt9:1:2';
  const [, tv, mobile] = await Promise.all([
    addons.sourceData('series', id),
    addons.streams('series', id, {}),
    addons.streams('series', id, { browser: true, hevc: true }),
  ]);
  assert.equal(tv.streams[0].idx, 0);
  assert.equal(mobile.streams[0].idx, 1);
  assert.match(tv.streams.find((s) => s.idx === 1).label, /Conversión de video/);
  assert.doesNotMatch(mobile.streams[0].label, /Conversión de video/);
  assert.equal(tv.streams.at(-1).seeds, 0);
  await addons.streams('series', id, {});
  assert.deepEqual([catalogs, trackers, providers], [1, 1, 1]);
});
