'use strict';

const ALIASES = {
  spa: ['spa', 'es', 'esp', 'spl', 'spn', 'lat', 'es-419', 'es-mx', 'es-es', 'es-ar', 'spanish', 'castellano', 'latino'],
  eng: ['eng', 'en', 'en-us', 'en-gb', 'english'],
  por: ['por', 'pt', 'pob', 'pt-br', 'portuguese'],
  ita: ['ita', 'it'],
  fre: ['fre', 'fra', 'fr'],
  ger: ['ger', 'deu', 'de'],
  jpn: ['jpn', 'ja'],
};

const NAMES = { spa: 'Español', eng: 'Inglés', por: 'Portugués', ita: 'Italiano', fre: 'Francés', ger: 'Alemán', jpn: 'Japonés' };

function normLang(lang) {
  const l = String(lang || 'und').toLowerCase();
  for (const [code, list] of Object.entries(ALIASES)) if (list.includes(l)) return code;
  return l;
}

const langName = (lang) => NAMES[normLang(lang)] || lang;

module.exports = { normLang, langName };
