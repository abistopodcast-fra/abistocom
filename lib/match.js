// Comparaison « tolérante » entre ce que le joueur a dit/tapé et la bonne réponse.
// Objectif : accepter « billy jean » pour « Billie Jean », ignorer accents,
// articles, « (Remastered) », « feat. X », etc.

const STOP = new Set(['the', 'a', 'an', 'le', 'la', 'les', 'l', 'un', 'une', 'des', 'du', 'de', 'd', 'et', 'and', 'of']);

function baseNorm(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/&/g, ' et ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function words(s) {
  const all = baseNorm(s).split(' ').filter(Boolean);
  const kept = all.filter((w) => !STOP.has(w));
  return kept.length ? kept : all;
}

// Nettoie un titre : retire (Remastered), [Live], " - Radio Edit", feat. X...
function cleanTitle(title) {
  return String(title || '')
    .replace(/\(.*?\)|\[.*?\]/g, ' ')
    .replace(/\s[-–—]\s.*$/, '')
    .replace(/\b(feat|ft)\b\.?.*$/i, '')
    .trim() || String(title || '');
}

// ----- Noms affichés : courts et lisibles (les réponses sont toujours jugées sur le nom complet)
const cut = (s, max) => {
  if (s.length <= max) return s;
  const c = s.slice(0, max);
  return (c.lastIndexOf(' ') > max * 0.5 ? c.slice(0, c.lastIndexOf(' ')) : c).replace(/[\s,;:&/–—-]+$/, '') + '…';
};
// « Over the Rainbow (From "The Wizard of Oz") » → « Over the Rainbow » ; « (I Can't Get No) Satisfaction » reste entier
const INFO = /\b(feat|ft|featuring|with|avec|remaster\w*|version|edit|mix|remix|live|radio|extended|from|theme|soundtrack|bo|b\.o|générique|interlude|original|pt|part|film|medley)\b/i;
function shortTitle(title, max = 46) {
  const full = String(title || '').trim();
  let s = full
    // Une petite parenthèse qui fait partie du titre reste : « Blue (Da Ba Dee) »
    .replace(/\s+(\([^()]*\)|\[[^\[\]]*\])/g, (x) => (full.length <= 26 && !INFO.test(x) ? x : ' '))
    .replace(/(?!^)\s*[([][^)\]]*$/, '') // parenthèse jamais refermée
    .replace(/\s(feat|ft|featuring)\b\.?\s.*$/i, '')
    .replace(/\s[-–—]\s.*\b(remaster\w*|version|edit|mix|remix|live|single|mono|stereo|from|theme|soundtrack|bande originale|b\.?o\.?|générique|saison|season|main title)\b.*$/i, '')
    .replace(/\s+/g, ' ')
    .trim() || full;
  // Pots-pourris : on garde le premier morceau
  if (s.length > max) for (const sep of [/\s*\/\s*/, /\s*:\s+/, /\s[-–—]\s/]) {
    const first = s.split(sep)[0];
    if (first !== s && first.length >= 4) { s = first; break; }
  }
  return cut(s, max);
}
function shortArtist(artist, max = 32) {
  let s = String(artist || '').split(/\s*;\s*|\s+(?:feat|ft|featuring)\b\.?\s+/i)[0].trim();
  if (/soundtrack|motion picture/i.test(s)) s = String(artist).split(/\s+featuring\s+/i)[1] || s;
  if (s.length > max) for (const sep of [/\s*,\s*/, /\s+-\s+/, /\s*&\s*/, /\s+(?:et|and|with|avec)\s+/i]) {
    const first = s.split(sep)[0];
    if (first !== s && first.length >= 4) { s = first; break; }
  }
  return cut(s, 42);
}

function lev(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
}

function ratio(a, b) {
  const m = Math.max(a.length, b.length);
  return m ? 1 - lev(a, b) / m : 1;
}

function threshold(len) {
  if (len <= 3) return 1;
  if (len <= 5) return 0.8;
  if (len <= 9) return 0.75;
  return 0.7;
}

// Clé phonétique approximative (à la française) : rapproche « ouaïte » de « white »,
// « bili djine » de « billie jean », « mickael jakson » de « michael jackson »…
function phonWord(w) {
  let x = w;
  // « e » muet anglais : take → tek, time → taim, white → wait
  x = x.replace(/a([bcdfgklmnprstvz])e$/, 'e$1').replace(/i([bcdfgklmnprstvz])e$/, 'ai$1');
  x = x.replace(/gu(?=[eiy]|$)/g, 'g');
  x = x.replace(/(?<=.{2})(es|e|s|t|d|x|z)$/, '');
  const rules = [
    [/ph/g, 'f'], [/th/g, 't'], [/gh/g, ''], [/ck/g, 'k'], [/qu/g, 'k'], [/q/g, 'k'],
    [/dj/g, 'j'], [/dg/g, 'j'], [/tch/g, 'ch'], [/sh/g, 'ch'],
    [/eau|au/g, 'o'], [/oo|ou|w/g, 'u'], [/ee|ea|ie|y/g, 'i'], [/ai|ei|ay|ey/g, 'e'],
    [/c(?=[eiy])/g, 's'], [/c/g, 'k'], [/z/g, 's'], [/x/g, 'ks'],
    [/(an|en|am|em)(?![aeiou])/g, 'a'], [/(on|om)(?![aeiou])/g, 'o'], [/(in|ein|ain|un)(?![aeiou])/g, 'i'],
    [/h/g, ''], [/(.)\1+/g, '$1'],
  ];
  for (const [re, rep] of rules) x = x.replace(re, rep);
  return x;
}
const phon = (s) => words(s).map(phonWord).join('');

function matchPhon(answer, target) {
  const t = phon(target);
  if (t.length < 3) return false;
  const aw = words(answer).map(phonWord);
  const a = aw.join('');
  if (a.includes(t)) return true;
  const thr = Math.max(0.75, threshold(t.length));
  if (ratio(a, t) >= thr) return true;
  const n = words(target).length;
  for (let size = Math.max(1, n - 1); size <= n + 2; size++) {
    for (let i = 0; i + size <= aw.length; i++) if (ratio(aw.slice(i, i + size).join(''), t) >= thr) return true;
  }
  return false;
}

// Le micro écrit « 4 minutes » ou « quatre minutes », « 7 nation army » ou « seven nation army » : on essaie tout
const DIGITS = {
  fr: ['zero', 'un', 'deux', 'trois', 'quatre', 'cinq', 'six', 'sept', 'huit', 'neuf', 'dix', 'onze', 'douze', 'treize', 'quatorze', 'quinze', 'seize', 'dix sept', 'dix huit', 'dix neuf', 'vingt'],
  en: ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty'],
};
const TENS = { fr: { 20: 'vingt', 30: 'trente', 40: 'quarante', 50: 'cinquante', 60: 'soixante', 70: 'soixante dix', 80: 'quatre vingt', 90: 'quatre vingt dix' }, en: { 20: 'twenty', 30: 'thirty', 40: 'forty', 50: 'fifty', 60: 'sixty', 70: 'seventy', 80: 'eighty', 90: 'ninety' } };
function numberWord(n, lang) {
  if (n <= 20) return DIGITS[lang][n];
  if (n > 99) return String(n);
  const fr79 = lang === 'fr' && (Math.floor(n / 10) === 7 || Math.floor(n / 10) === 9);
  const base = fr79 ? Math.floor(n / 10) * 10 - 10 : Math.floor(n / 10) * 10;
  const rest = n - base;
  return rest ? `${TENS[lang][base]} ${DIGITS[lang][rest]}` : TENS[lang][base];
}
function numberForms(s) {
  const b = baseNorm(s);
  if (!/\b\d{1,2}\b/.test(b)) return [s];
  return [s, ...['fr', 'en'].map((l) => b.replace(/\b\d{1,2}\b/g, (x) => numberWord(Number(x), l)))];
}

function matchOne(answer, target) {
  const answers = numberForms(answer);
  return numberForms(target).some((t) => answers.some((a) => matchPlain(a, t) || matchPhon(a, t)));
}

function matchPlain(answer, target) {
  const tw = words(target);
  const t = tw.join('');
  if (!t) return false;
  const aw = words(answer);
  const a = aw.join('');
  if (!a) return false;
  if (t.length >= 3 && a.includes(t)) return true;
  const thr = threshold(t.length);
  if (ratio(a, t) >= thr) return true;
  // Même comparaison sans retirer les petits mots (« a-ha » → « aha »)
  const tFull = baseNorm(target).replace(/ /g, '');
  const aFull = baseNorm(answer).replace(/ /g, '');
  if (tFull.length >= 3 && (aFull.includes(tFull) || ratio(aFull, tFull) >= threshold(tFull.length))) return true;
  // Fenêtres de mots : « euh c'est billy jean je crois » contient « billy jean »
  for (let size = Math.max(1, tw.length - 1); size <= tw.length + 1; size++) {
    for (let i = 0; i + size <= aw.length; i++) {
      if (ratio(aw.slice(i, i + size).join(''), t) >= thr) return true;
    }
  }
  return false;
}

function artistNames(artist) {
  const names = [artist];
  // Le nom de famille seul suffit (« Sardou » pour Michel Sardou)
  const parts = String(artist || '').trim().split(/\s+/);
  if (parts.length >= 2 && parts[parts.length - 1].length >= 4) names.push(parts[parts.length - 1]);
  String(artist || '').split(/\s*(?:,|&|\bx\b|\bfeat\.?|\bft\.?|\bet\b|\band\b)\s*/i).forEach((n) => n && names.push(n));
  return [...new Set(names.filter((n) => n && n.trim().length > 1))];
}

const workNames = (t) => [t.work, ...(t.alias || [])];
const key = (s) => words(s).join(' ');
// Longueur du plus long nom cité mot pour mot dans la réponse (0 si aucun)
function exactLength(answer, names) {
  const a = ` ${key(answer)} `;
  return names.reduce((best, n) => (key(n).length > best && a.includes(` ${key(n)} `) ? key(n).length : best), 0);
}

/**
 * @param {string|string[]} answers  une ou plusieurs transcriptions possibles
 * @param {{title:string, artist:string}} track
 * @param {'title'|'artist'|'any'} target
 * @param {object[]} [others]  thèmes : tous les films et jeux connus, pour refuser une réponse qui en désigne clairement un autre
 * @returns {false|'title'|'artist'}
 */
function judge(answers, track, target, others = []) {
  const list = (Array.isArray(answers) ? answers : [answers]).filter(Boolean).slice(0, 20);
  // Thèmes (Disney, films, jeux) : on cherche le film ou le jeu ; le titre compte aussi pour une chanson connue
  if (track.work) {
    const own = workNames(track);
    const names = [...own, ...(track.song ? [cleanTitle(track.title)] : [])];
    const ownKeys = new Set(own.map(key));
    const rivals = others.filter((t) => !workNames(t).some((n) => ownKeys.has(key(n)))).flatMap(workNames);
    return list.some((ans) => names.some((n) => matchOne(ans, n)) && exactLength(ans, rivals) <= exactLength(ans, names)) ? 'title' : false;
  }
  for (const ans of list) {
    if (target !== 'artist') {
      if (matchOne(ans, cleanTitle(track.title)) || matchOne(ans, track.title)) return 'title';
    }
    if (target !== 'title') {
      if (artistNames(track.artist).some((n) => matchOne(ans, n))) return 'artist';
    }
  }
  return false;
}

module.exports = { judge, cleanTitle, shortTitle, shortArtist, baseNorm, words };
