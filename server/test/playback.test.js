'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const cfg = require('../lib/config');
const media = require('../lib/media');
const shiftSrt = require('../lib/offset');

for (const browser of [false, true]) {
  test((browser ? 'Navegador' : 'TV') + ' convierte audio desconocido y conserva estéreo identificado', () => {
    const plan = (unknownAudio, channels = 2, codec = 'aac') =>
      media.plan(
        {
          format: { format_name: 'mp4' },
          streams: [
            { codec_type: 'video', codec_name: 'h264', index: 0 },
            { codec_type: 'audio', codec_name: codec, channels, index: 1 },
          ],
        },
        { browser, unknownAudio },
        'movie.mp4',
      );
    assert.equal(plan(false).mode, 'direct');
    for (const p of [
      plan(true),
      plan(false, 6),
      plan(false, 2, 'dts'),
      plan(false, 0),
      media.plan(null, { browser }, 'movie.mp4'),
    ]) {
      assert.equal(p.mode, 'audio');
      assert.equal(p.audioCopy, false);
    }
  });
}

test('desplaza los SRT y conserva el subtítulo que atraviesa el salto', () => {
  const srt =
    '1\r\n00:00:01,000 --> 00:00:02,000\r\nAntes\r\n\r\n2\r\n01:20:00,500 --> 01:20:05,123\r\nA\r\nB';
  assert.equal(shiftSrt(srt, 0), srt);
  assert.equal(shiftSrt(srt, 4802), '1\n00:00:00,000 --> 00:00:03,123\nA\nB\n');
});

test('Continuar viendo reúne cada serie, conserva minutos y no revive episodios al terminar o quitar', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tv-test-'));
  const previous = cfg.dataDir;
  cfg.dataDir = dir;
  try {
    const p = require('../lib/progress');
    const show = { id: 'tt12', type: 'series', name: 'Serie', poster: '' };
    const file = path.join(dir, 'progress.json');
    fs.writeFileSync(file, JSON.stringify([
      { ...show, videoId: 'tt12:2:3', position: 3610 },
      { ...show, videoId: 'tt12:2:2', position: 3456 },
    ]));
    p.init();
    assert.equal(p.homeRow().items.length, 1);
    assert.equal(p.homeRow().items[0].year, 'T2 E3 · 01:00:10');
    p.save(show, 'tt12:2:4', 45, false, 2700);
    p.save({ id: 'tt34', type: 'movie', name: 'Peli' }, 'tt34', 70, false);
    p.init();
    assert.equal(p.position('series', 'tt12:2:3'), 3610);
    assert.equal(p.homeRow().items.length, 2);
    assert.equal(p.homeRow().items[1].year, 'T2 E4 · 00:00:45');
    assert.equal(p.homeRow().items[1].duration, 2700);
    assert.equal(p.homeRow().items[0].id, 'tt34');
    p.save(show, 'tt12:2:4', 100, true);
    assert.equal(p.position('series', 'tt12:2:4'), 0);
    p.init();
    assert.equal(p.homeRow().items.length, 1);
    p.save(show, 'tt12:3:1', 12, false);
    p.save(show, 'tt12:1:2', 25, false);
    assert.equal(p.homeRow().items[0].videoId, 'tt12:1:2');
    p.remove('series', show.id);
    p.init();
    assert.equal(p.position('series', 'tt12:1:2'), 25);
    assert.deepEqual(p.homeRow().items.map(i => i.id), ['tt34']);
    p.remove('movie', 'tt34');
    assert.equal(p.homeRow(), null);
    assert.equal(p.position('movie', 'tt34'), 70);
    p.save(show, 'tt12:1:2', 26, false);
    assert.equal(p.homeRow().items[0].position, 26);
  } finally {
    cfg.dataDir = previous;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('HEVC en el navegador usa el decodificador anunciado, en televisores HD convierte el video', () => {
  const info = {
    format: { format_name: 'matroska' },
    streams: [
      { index: 0, codec_type: 'video', codec_name: 'hevc', pix_fmt: 'yuv420p10le' },
      { index: 1, codec_type: 'audio', codec_name: 'aac', channels: 6 },
    ],
  };
  assert.equal(media.plan(info, {}, 'a.mkv').mode, 'video');
  assert.equal(media.plan(info, { browser: true, hevc: true }, 'a.mkv').mode, 'video');
  const mobile = { browser: true, hevc10: true };
  const p = media.plan(info, mobile, 'a.mkv');
  assert.equal(p.mode, 'audio');
  assert.equal(p.fmp4, true);
  info.streams[1].channels = 2;
  info.format.format_name = 'mp4';
  assert.equal(media.plan(info, mobile, 'a.mp4').mode, 'remux');
  info.streams[0].codec_tag_string = 'hvc1';
  assert.equal(media.plan(info, mobile, 'a.mp4').mode, 'direct');
});

test('el ritmo de preparación excluye el salto inicial y sólo se cuentan segmentos publicados', () => {
  const samples = [{ at: 100, seconds: 3600 }, { at: 8100, seconds: 3606 }];
  assert.equal(media.conversionRate([], 8100), null);
  assert.equal(media.conversionRate(samples, 8100), 0.75);
  assert.equal(media.conversionRate(samples, 20100), 0);
  const index = '#EXTM3U\n#EXTINF:8.50,\na.ts\n#EXTINF:4.51,\nb.ts\n';
  assert.deepEqual(media.playlistInfo(index), { count: 2, seconds: 13, complete: false });
  assert.equal(media.playlistInfo(index + '#EXT-X-ENDLIST').complete, true);
});

test('la precarga sólo se acorta cuando la descarga tiene margen', () => {
  const { bufferBytes } = require('../lib/torrents');
  const max = 10 * 1024 * 1024;
  assert.equal(bufferBytes(max, 230000, 1100000), 3450000);
  assert.equal(bufferBytes(max, 230000, 240000), max);
  assert.equal(bufferBytes(max, 230000, 0), max);
  assert.equal(bufferBytes(0, 230000, 1100000), 0);
});
