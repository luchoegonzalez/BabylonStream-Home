'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '../..');
const read = (file) => fs.readFileSync(path.join(root, file));

test('los recursos coinciden con el manifiesto y la portada', () => {
  const manifest = read('tv/manifest').toString();
  assert.match(manifest, /^title=BabylonStream$/m);
  assert.match(manifest, /pkg:\/images/);
  for (const [, image] of manifest.matchAll(/pkg:\/(images\/.+\.png)/g)) read('tv/' + image);
  const html = read('server/web/index.html').toString();
  assert.match(html, /<title>BabylonStream<\/title>/);
  for (const [, image] of html.matchAll(/(?:src|href)="\/(assets\/.+?\.png)"/g)) read('server/web/' + image);
  assert.deepEqual(read('tv/images/wordmark.png'), read('server/web/assets/wordmark.png'));
});

test('los íconos y la pantalla de inicio tienen las dimensiones esperadas', () => {
  for (const [file, width, height] of [
    ['tv/images/icon_hd.png', 336, 210],
    ['tv/images/icon_sd.png', 248, 140],
    ['tv/images/splash_fhd.png', 1920, 1080],
    ['server/web/assets/icon.png', 512, 512],
  ]) {
    const png = read(file);
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [width, height], file);
  }
});
