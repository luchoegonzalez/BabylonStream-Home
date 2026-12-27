'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { once } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { createHash } = require('node:crypto');
const torrentStream = require('torrent-stream');

test('dependencias de producción sin módulos binarios ni scripts de instalación', () => {
  for (const [name, p] of Object.entries(require('../package-lock.json').packages)) {
    assert(!p.cpu && !p.os && !p.hasInstallScript, name);
  }
});

test('motor local: magnet, metadatos en caché y lectura parcial sin red', { timeout: 10000 }, async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'babylon-engine-'));
  const bytes = Buffer.from('BabylonStream prueba local');
  const info = Buffer.concat([
    Buffer.from(`d6:lengthi${bytes.length}e4:name8:test.mp412:piece lengthi16384e6:pieces20:`),
    createHash('sha1').update(bytes).digest(),
    Buffer.from('e'),
  ]);
  const hash = createHash('sha1').update(info).digest('hex');
  const metadata = Buffer.concat([Buffer.from('d4:info'), info, Buffer.from('e')]);
  fs.mkdirSync(path.join(tmp, 'torrent-stream'));
  fs.writeFileSync(path.join(tmp, 'torrent-stream', hash + '.torrent'), metadata);
  fs.writeFileSync(path.join(tmp, 'test.mp4'), bytes);
  const engine = torrentStream('magnet:?xt=urn:btih:' + hash, {
    tmp,
    path: tmp,
    dht: false,
    tracker: false,
    verify: true,
  });
  try {
    await once(engine, 'ready');
    assert.equal(engine.infoHash, hash);
    assert.equal(engine.files[0].name, 'test.mp4');
    assert(engine.bitfield.get(0));
    engine.files[0].select();
    const parts = [];
    for await (const chunk of engine.files[0].createReadStream({ start: 2, end: 8 })) parts.push(chunk);
    assert.deepEqual(Buffer.concat(parts), bytes.subarray(2, 9));
    engine.files[0].deselect();
  } finally {
    await new Promise((resolve) => engine.destroy(resolve));
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
