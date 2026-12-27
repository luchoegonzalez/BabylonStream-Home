'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { nextEpisode } = require('../lib/episodes');
function series() {
  return {
    name: 'Serie',
    id: 'tt12',
    seasons: [1, 2, 0].map((season) => ({
      season,
      episodes: [1, 2].map((episode) => ({ id: `tt12:${season}:${episode}`, episode, title: 'Título' })),
    })),
  };
}
test('siguiente episodio regular, incluso entre temporadas', () => {
  assert.equal(nextEpisode(series(), 'tt12:1:1').id, 'tt12:1:2');
  assert.equal(nextEpisode(series(), 'tt12:1:2').id, 'tt12:2:1');
});
test('se detiene ante final de serie, especiales, faltantes y estrenos pendientes', () => {
  for (const id of ['tt12:0:1', 'tt12:2:2', 'tt12:1:3', 'tt13:1:1', 'tt12'])
    assert.equal(nextEpisode(series(), id), null);
  const m = series();
  m.seasons[0].episodes[1].future = true;
  assert.equal(nextEpisode(m, 'tt12:1:1'), null);
  m.seasons[1].episodes.shift();
  assert.equal(nextEpisode(m, 'tt12:1:2'), null);
});
