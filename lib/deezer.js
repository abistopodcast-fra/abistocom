// Accès à l'API publique Deezer (sans compte) : playlists + extraits de 30 s.
const { YEARS } = require('./years');
const { LANGS } = require('./langs');
const { baseNorm, cleanTitle } = require('./match');
const API = 'https://api.deezer.com';

async function dz(path) {
  const url = path.startsWith('http') ? path : API + path;
  const r = await fetch(url, { headers: { 'Accept-Language': 'fr' } });
  const j = await r.json();
  if (j && j.error) throw new Error(j.error.message || 'Erreur Deezer');
  return j;
}

function mapTrack(t) {
  return {
    id: t.id,
    title: t.title_short || t.title,
    artist: t.artist && t.artist.name,
    album: t.album && t.album.title,
    cover: t.album && (t.album.cover_xl || t.album.cover_big || t.album.cover_medium),
    hasPreview: !!t.preview,
    readable: t.readable !== false,
    explicit: !!t.explicit_lyrics,
    rap: isRapArtist(t.artist && t.artist.name),
  };
}

function usable(tracks) {
  const seen = new Set();
  return tracks.map(mapTrack).filter((t) => {
    if (!t.hasPreview || !t.readable || !t.title || !t.artist) return false;
    const k = (t.title + '|' + t.artist).toLowerCase();
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

// Images : uniquement celles de Deezer (elles s'affichent sur tous les téléphones)
const safeImage = (u) => (/^https:\/\/[a-z0-9.-]+\.(dzcdn\.net|deezer\.com)\/[\w./-]*$/i.test(String(u || '')) && String(u).length < 300 ? String(u) : null);
// Titres d'une playlist envoyés par le grand écran : on ne garde que ce qu'on attend
function fromHost(list) {
  const text = (v) => (typeof v === 'string' ? v.slice(0, 120) : '');
  return usable(
    list
      .filter((t) => t && Number.isSafeInteger(t.id) && t.id > 0)
      .map((t) => ({
        id: t.id,
        title: text(t.title),
        artist: { name: text(t.artist) },
        album: { title: text(t.album), cover_xl: safeImage(t.cover) },
        preview: t.preview ? 'oui' : '',
        explicit_lyrics: !!t.explicit,
      }))
  );
}

async function playlist(id) {
  const meta = await dz(`/playlist/${id}`);
  let tracks = [];
  let next = `/playlist/${id}/tracks?limit=400`;
  while (next && tracks.length < 1200) {
    const page = await dz(next);
    tracks = tracks.concat(page.data || []);
    next = page.next;
  }
  return { name: meta.title, picture: meta.picture_big || meta.picture_medium, tracks: usable(tracks) };
}

async function chart() {
  const j = await dz('/chart/0/tracks?limit=100');
  return { name: 'Hits du moment', picture: null, tracks: usable(j.data || []) };
}

async function searchPlaylist(q) {
  const j = await dz(`/search/playlist?q=${encodeURIComponent(q)}&limit=15`);
  const list = (j.data || []).filter((p) => p.nb_tracks >= 30);
  if (!list.length) throw new Error(`Aucune playlist trouvée pour « ${q} »`);
  return playlist(list[0].id);
}

// Accepte un ID, un lien deezer.com/.../playlist/123 ou un lien court link.deezer.com
async function resolvePlaylistId(input) {
  const s = String(input || '').trim();
  if (/^\d+$/.test(s)) return s;
  let m = s.match(/playlist\/(\d+)/);
  if (m) return m[1];
  // Uniquement des liens Deezer : le serveur ne doit pas aller ouvrir n'importe quelle adresse
  if (/^https:\/\/([a-z0-9-]+\.)*(deezer\.com|deezer\.page\.link)\//i.test(s)) {
    const r = await fetch(s, { redirect: 'follow' });
    m = r.url.match(/playlist\/(\d+)/);
    if (m) return m[1];
    const body = await r.text();
    m = body.match(/playlist\/(\d+)/);
    if (m) return m[1];
  }
  return null;
}

// Base locale : chansons classées au Top 50 France (1984-2026) + n°1 des ventes (1955-1983)
const fs = require('fs');
const path = require('path');
let top50Cache = null;
let rapArtists = new Set();
const isRapArtist = (a) => top50Data() && rapArtists.has(String(a).toLowerCase());
function top50Data() {
  if (!top50Cache) {
    const f = path.join(__dirname, '..', 'data', 'top50.json');
    top50Cache = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : [];
    for (const t of top50Cache) t.year = YEARS.get(t.id) || t.year;
    rapArtists = new Set(top50Cache.filter((t) => t.rap).map((t) => String(t.artist).toLowerCase()));
  }
  return top50Cache;
}
// « 1980-1989-50 » ou plusieurs périodes : « 1960-1969,1980-1989-50 » (le dernier nombre est le classement)
function parseTop50(value) {
  const [, periods, peak] = /^(.*)-(\d+)$/.exec(String(value || '')) || [];
  const ranges = String(periods || '')
    .split(',')
    .slice(0, 12)
    .map((x) => x.split('-').map(Number))
    .filter(([from, to]) => from && to && from <= to)
    .sort((a, b) => a[0] - b[0]);
  return { ranges: ranges.length ? ranges : [[1950, 2100]], peak: Number(peak) || 50 };
}
function top50Source(value) {
  const { ranges, peak } = parseTop50(value);
  const tracks = top50Data().filter((t) => t.peak <= peak && ranges.some(([from, to]) => t.year >= from && t.year <= to));
  const merged = [];
  for (const [from, to] of ranges) {
    const last = merged[merged.length - 1];
    if (last && from <= last[1] + 1) last[1] = Math.max(last[1], to);
    else merged.push([from, to]);
  }
  const years = merged.map(([from, to]) => `${Math.max(from, 1955)}–${Math.min(to, 2026)}`).join(', ');
  return { name: `${peak === 1 ? 'N°1' : `Top ${peak}`} France ${years}`, picture: null, tracks };
}

// Thèmes. Disney, films, jeux et télé : on cherche l'œuvre (t.work). Ambiances : on cherche le titre ou l'artiste.
const THEMES = {
  disney: 'Disney en français', films: 'Musiques de films', jeux: 'Jeux vidéo', tele: 'Séries & dessins animés',
  soiree: 'Fête entre amis', famille: 'Hits familiaux', feria: 'Féria', francais: 'Hits français', noel: 'Noël',
  disco: 'Disco & funk', rock: 'Rock', slows: 'Slows', ete: 'Tubes de l’été', dance: 'Dance & électro',
};
let themesCache = null;
function themesData() {
  if (!themesCache) {
    themesCache = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'themes.json'), 'utf8'));
    for (const [k, list] of Object.entries(themesCache)) for (const t of list) {
      t.theme = k;
      t.year = YEARS.get(t.id) || t.year;
    }
  }
  return themesCache;
}
function themeSource(value) {
  const keys = [...new Set(String(value).split(','))].filter((k) => Object.hasOwn(THEMES, k));
  if (!keys.length) throw new Error('Thème inconnu');
  return { name: keys.map((k) => THEMES[k]).join(' + '), picture: null, tracks: keys.flatMap((k) => themesData()[k] || []) };
}

async function loadSource(source) {
  if (source.type === 'theme') return themeSource(source.value);
  if (source.type === 'top50') return top50Source(source.value);
  if (source.type === 'chart') return chart();
  if (source.type === 'link') {
    const id = await resolvePlaylistId(source.value);
    if (!id) throw new Error('Lien de playlist Deezer non reconnu');
    return playlist(id);
  }
  return searchPlaylist(source.value);
}

async function previewUrl(trackId) {
  const t = await dz(`/track/${trackId}`);
  if (!t.preview) throw new Error('Pas d’extrait pour ce titre');
  releases.set(Number(trackId), Number(String(t.release_date || '').slice(0, 4)) || 0);
  if (releases.size > 5000) releases.delete(releases.keys().next().value);
  return t.preview;
}

// Année d'une chanson. Playlists Deezer : on la cherche d'abord dans nos listes, car la date donnée
// par Deezer est souvent celle d'une compilation (« Best of 2019 » pour un tube de 1983)
const releases = new Map();
let known = null;
function yearOf(t) {
  if (t.year) return t.year;
  if (!known) {
    known = { songs: new Map(), artists: new Map() };
    for (const x of [...top50Data(), ...Object.values(themesData()).flat()]) {
      if (!x.year || x.work) continue;
      known.songs.set(`${baseNorm(cleanTitle(x.title))}|${baseNorm(x.artist)}`, x.year);
      const a = baseNorm(x.artist);
      if (!known.artists.has(a)) known.artists.set(a, []);
      known.artists.get(a).push(x.year);
    }
    for (const l of known.artists.values()) l.sort((a, b) => a - b);
  }
  const a = baseNorm(t.artist);
  const song = known.songs.get(`${baseNorm(cleanTitle(t.title))}|${a}`);
  if (song) return song;
  const rel = releases.get(Number(t.id)) || 0;
  const career = known.artists.get(a);
  if (!career) return rel || null;
  return rel && rel <= career[career.length - 1] + 2 ? rel : career[Math.floor(career.length / 2)];
}

// Langue d'une chanson (fr, en, es, it, xx = autre), ou null. Playlists Deezer : langue habituelle de l'artiste
let artistLangs = null;
function langOf(t) {
  const known = LANGS.get(t.id);
  if (known) return known;
  if (!artistLangs) {
    const votes = new Map();
    for (const x of [...top50Data(), ...Object.values(themesData()).flat()]) {
      const l = LANGS.get(x.id);
      if (!l) continue;
      const a = baseNorm(x.artist);
      if (!votes.has(a)) votes.set(a, {});
      votes.get(a)[l] = (votes.get(a)[l] || 0) + 1;
    }
    artistLangs = new Map([...votes].map(([a, v]) => [a, Object.entries(v).sort((x, y) => y[1] - x[1])[0][0]]));
  }
  return artistLangs.get(baseNorm(t.artist)) || null;
}

const allWorks = () => Object.values(themesData()).flat().filter((t) => t.work);

module.exports = { loadSource, previewUrl, top50Data, allWorks, yearOf, langOf, fromHost, safeImage };
