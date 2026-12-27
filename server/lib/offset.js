'use strict';

// El HLS nuevo empieza en cero. Recortar el primer subtítulo si cruza el salto.
module.exports = function shiftSrt(body, seconds) {
  if (!seconds) return body;
  const ms = s => s.split(/[:,.]/).reduce((t, n, i) => t * (i === 3 ? 1000 : 60) + Number(n), 0);
  const stamp = t => new Date(Math.max(0, t)).toISOString().slice(11, 23).replace('.', ',');
  const result = [];
  for (const block of body.replace(/\r/g, '').trim().split(/\n[ \t]*\n+/)) {
    const match = /(\d+:\d\d:\d\d[,.]\d{3})\s*-->\s*(\d+:\d\d:\d\d[,.]\d{3})/.exec(block);
    if (!match) continue;
    const end = ms(match[2]) - seconds * 1000;
    if (end <= 0) continue;
    const start = ms(match[1]) - seconds * 1000;
    result.push(`${result.length + 1}\n${stamp(start)} --> ${stamp(end)}` + block.slice(match.index + match[0].length));
  }
  return result.join('\n\n') + '\n';
};
