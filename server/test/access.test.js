'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const cfg = require('../lib/config');
const request = (headers = {}) => ({ headers, socket: { remoteAddress: '192.0.2.7' }, method: 'POST' });
test('vinculación opcional, sesiones revocables y rutas de reproducción acotadas', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-devices-'));
  const old = cfg.dataDir;
  try {
    cfg.dataDir = dir;
    const access = require('../lib/access');
    const route = ['api', 'home'];
    const res = {
      setHeader(name, value) {
        this.cookie = value;
      },
    };
    assert(access.authorize(request(), route));
    const code = access.issue();
    assert(!access.authorize(request(), route));
    const web = request({ 'x-babylon-pair': code });
    assert.deepEqual(access.pair(web, res), { ok: true });
    assert.match(res.cookie, /HttpOnly; SameSite=Strict/);
    assert.equal(access.pair(web, res), null);
    const browser = request({ cookie: res.cookie.split(';')[0] });
    assert(access.authorize(browser, route));
    const { token } = access.pair(
      request({ 'x-babylon-pair': access.issue(), 'x-babylon-client': 'tv' }),
      res,
    );
    const tv = request({ authorization: 'Bearer ' + token });
    assert(access.authorize(tv, route));
    const prefix = access.mediaPrefix(tv, {
      path: '/hls/abc/master.m3u8',
      streamFormat: 'hls',
      subtitles: [{ path: '/sub/x.srt?offset=90' }],
    });
    const can = (p) => access.authorize(request(), (prefix + p).split('/').slice(1));
    assert(can('/hls/abc/seg00002.ts'));
    assert(can('/sub/x.srt'));
    for (const p of ['/api/home', '/raw/x/1', '/sub/y.srt', '/hls/def/index.m3u8']) assert(!can(p));
    const file = path.join(dir, 'devices.json');
    assert(!fs.readFileSync(file, 'utf8').includes(token));
    fs.writeFileSync(file, JSON.stringify({ devices: [] }));
    assert(!access.authorize(tv, route));
    assert(!access.authorize(browser, route));
    assert(!can('/hls/abc/index.m3u8'));
    const pin = access.issue();
    for (let i = 0; i < 5; i++)
      assert.equal(access.pair(request({ 'x-babylon-pair': '00000000' }), res), null);
    assert.equal(access.pair(request({ 'x-babylon-pair': pin }), res), null);
  } finally {
    cfg.dataDir = old;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
