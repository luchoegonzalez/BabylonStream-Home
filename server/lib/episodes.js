'use strict';

// El catálogo ordena las temporadas regulares antes de los especiales.
// No saltear un episodio ausente ni anticipar estrenos.
function nextEpisode(meta, id) {
  const [root, season, number] = id.split(':');
  const s = Number(season);
  const n = Number(number);
  if (root !== meta.id || !(s > 0 && n > 0)) return null;
  const episodes = meta.seasons?.find((row) => row.season === s)?.episodes;
  if (!episodes?.some((e) => e.id === id)) return null;
  const last = episodes.every((e) => e.episode <= n);
  const nextSeason = last ? s + 1 : s;
  const nextNumber = last ? 1 : n + 1;
  const next = meta.seasons
    .find((row) => row.season === nextSeason)
    ?.episodes.find((e) => e.episode === nextNumber);
  if (!next || next.future || next.id !== `${root}:${nextSeason}:${nextNumber}`) return null;
  return { id: next.id, title: `${meta.name} · T${nextSeason} E${nextNumber}`, name: next.title };
}
module.exports = { nextEpisode };
