// Écran principal (à afficher sur la télé).
const $ = (id) => document.getElementById(id);
// Quelqu'un a tapé l'adresse du site sur son téléphone : on lui propose d'abord de rejoindre avec le code
const smallTouch = matchMedia('(max-width: 700px), (max-height: 500px)').matches && (navigator.maxTouchPoints > 0 || matchMedia('(pointer: coarse)').matches);
const socket = io({ autoConnect: !smallTouch });
if (smallTouch) {
  $('phoneGate').classList.remove('hidden');
  $('gateForm').onsubmit = (e) => {
    e.preventDefault();
    const code = $('gateCode').value.trim();
    if (code.length === 4) location.href = `/play/${code.toUpperCase()}`;
  };
  $('gateHost').onclick = () => {
    $('phoneGate').classList.add('hidden');
    socket.connect();
  };
}
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const load = (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } };
const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };
// Réglages propres à cet écran : ils ne passent pas par le serveur
const SCREEN = { anim: 'auto', gesture: 'rude', ...load('bt:screen') };
function setRule(k, v) {
  if (k in SCREEN) {
    SCREEN[k] = v;
    save('bt:screen', SCREEN);
    if (k === 'anim') start3D();
    renderRules();
    return;
  }
  save('bt:rules', { ...load('bt:rules'), [k]: v });
  socket.emit('host:rules', { [k]: v });
}
// Retient la chanson qui vient d'être dévoilée
function remember(key) {
  const list = (load('bt:played') || []).filter((k) => k !== key);
  list.push(key);
  save('bt:played', list.slice(-1500));
}

const ALL_YEARS = [1950, 2026];
const DECADES = [
  { label: '📻 Années 50', short: '50', range: [1950, 1959] },
  { label: '🎙️ Années 60', short: '60', range: [1960, 1969] },
  { label: '🪩 Années 70', short: '70', range: [1970, 1979] },
  { label: '🕺 Années 80', short: '80', range: [1980, 1989] },
  { label: '💿 Années 90', short: '90', range: [1990, 1999] },
  { label: '📀 Années 2000', short: '2000', range: [2000, 2009] },
  { label: '📱 Années 2010', short: '2010', range: [2010, 2019] },
  { label: '🔥 Années 2020', short: '2020', range: [2020, 2026] },
];
const THEMES = [
  { key: 'disney', label: '🏰 Disney (en français)', short: 'Disney' },
  { key: 'films', label: '🎬 Musiques de films', short: 'Films' },
  { key: 'jeux', label: '🎮 Jeux vidéo', short: 'Jeux vidéo' },
  { key: 'tele', label: '📺 Séries & dessins animés', short: 'Télé' },
  { key: 'soiree', label: '🥳 Fête entre amis', short: 'Fête', mood: true },
  { key: 'famille', label: '👨‍👩‍👧 Hits familiaux', short: 'Famille', mood: true },
  { key: 'francais', label: '🥖 Hits français', short: 'Hits français', mood: true },
  { key: 'feria', label: '🐂 Féria', short: 'Féria', mood: true },
  { key: 'ete', label: '🏖️ Tubes de l’été', short: 'Été', mood: true },
  { key: 'disco', label: '✨ Disco & funk', short: 'Disco', mood: true },
  { key: 'dance', label: '🎧 Dance & électro', short: 'Dance', mood: true },
  { key: 'rock', label: '🎸 Rock', short: 'Rock', mood: true },
  { key: 'slows', label: '❤️ Slows', short: 'Slows', mood: true },
  { key: 'noel', label: '🎄 Noël', short: 'Noël', mood: true },
];
const themesOf = (source) => (source.type === 'theme' ? THEMES.filter((t) => source.value.split(',').includes(t.key)) : []);
// Ce qu'il faut trouver, selon la musique choisie
function targetText(m) {
  const picked = themesOf(m.source);
  const k = picked.filter((t) => !t.mood).map((t) => t.key);
  if (!k.length) return TARGET_LABEL[m.target];
  const works = [];
  if (k.includes('films') || k.includes('disney')) works.push('le film');
  if (k.includes('tele')) works.push('la série');
  if (k.includes('jeux')) works.push('le jeu vidéo');
  if (picked.some((t) => t.mood)) return `${TARGET_LABEL[m.target]} (ou ${works.join(', ')})`;
  if (k.length === 1 && k[0] === 'disney') return 'le film ou la chanson';
  return works.join(' ou ');
}
const sameRange = (a, b) => a[0] === b[0] && a[1] === b[1];
// « 1980-1989-50 » ou « 1960-1969,1980-1989-50 » : une ou plusieurs périodes, puis le classement
const parseTop = (v) => {
  const [, periods, peak] = /^(.*)-(\d+)$/.exec(String(v)) || [];
  const ranges = String(periods || '').split(',').map((x) => x.split('-').map(Number)).filter((r) => r[0] && r[1]).map(([f, t]) => [f, Math.min(t, 2026)]);
  return { ranges: ranges.length ? ranges : [ALL_YEARS], peak: Number(peak) || 50 };
};
const isAll = (ranges) => ranges.length === 1 && sameRange(ranges[0], ALL_YEARS);
const decadesOf = (ranges) => DECADES.filter((d) => ranges.some((r) => sameRange(r, d.range)));
// Première et dernière année si les périodes se suivent, sinon null
const span = (ranges) => {
  for (let i = 1; i < ranges.length; i++) if (ranges[i][0] !== ranges[i - 1][1] + 1) return null;
  return [ranges[0][0], ranges[ranges.length - 1][1]];
};
function setTop50(ranges, peak) {
  if (!ranges.length || ranges.length === DECADES.length) ranges = [ALL_YEARS];
  const dec = decadesOf(ranges);
  const name = isAll(ranges) ? 'Toutes les époques' : dec.length === ranges.length ? `Années ${dec.map((d) => d.short).join(' + ')}` : `${ranges[0][0]}–${ranges[0][1]}`;
  const peakTxt = peak === 1 ? ' · N°1' : peak === 3 ? ' · podium' : peak === 10 ? ' · Top 10' : '';
  setManche({ source: { type: 'top50', value: `${ranges.map((r) => r.join('-')).join(',')}-${peak}`, label: name + peakTxt } });
}
const MODE_LABEL = { buzzer: '🔔 Buzzer', qcm: '🔢 QCM', ecrit: '⌨️ Écrit' };
const TARGET_LABEL = { any: 'le titre ou l’artiste', title: 'le titre', artist: 'l’artiste' };
const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];
const LETTER_COLORS = ['#ff3d81', '#22d3ee', '#a3e635', '#fbbf24', '#a78bfa', '#fb7185'];

let S = null; // dernier état reçu
let receivedAt = 0;
let joinInfo = null;
let audioCtx = null;
let analyser = null;
let freqData = null;
let audio = null; // { el, gain, roundId, readySent }
let overrideTimer = null;

// ---------------------------------------------------------------- Connexion
let hadRoom = false; // vrai après une coupure réseau (la page n'a pas été rechargée)
socket.on('connect', () => {
  let creds = null;
  try { creds = JSON.parse(sessionStorage.getItem('bt:room')); } catch (e) {}
  socket.emit('host:hello', creds, (info) => {
    showJoin(info);
    if (info.error) return;
    // Cet écran se souvient des règles choisies et des chansons déjà passées, d'une soirée à l'autre
    const rules = load('bt:rules');
    // Nouveau barème « escalier » : il remplace une fois les anciens barèmes où tout le monde répond
    if (!load('bt:ladder')) {
      save('bt:ladder', 1);
      if (rules && ['same', 'podium', 'speed'].includes(rules.qcmScoring)) {
        rules.qcmScoring = 'ladder';
        save('bt:rules', rules);
      }
    }
    if (rules) socket.emit('host:rules', rules);
    const played = load('bt:played');
    if (Array.isArray(played)) socket.emit('host:played', played);
    const teams = load('bt:teams');
    if (teams) socket.emit('host:teams', teams);
    if (hadRoom) socket.emit('host:pause', false, 'screen');
    hadRoom = true;
  });
});
socket.on('join-info', showJoin);
socket.on('room:closed', () => closed('Partie terminée (inactive) — en créer une nouvelle'));
function closed(msg) {
  sessionStorage.removeItem('bt:room');
  $('closedBtn').textContent = msg;
  $('closedBtn').onclick = () => location.reload();
  $('closed').classList.remove('hidden');
}
function showJoin(info) {
  if (info.error) return closed(info.error);
  if (info.token) sessionStorage.setItem('bt:room', JSON.stringify({ code: info.code, token: info.token }));
  joinInfo = info;
  const wait = info.mode === 'connecting';
  const qr = wait ? '<div class="qr-wait"><div class="spinner"></div></div>' : info.qrSvg;
  $('qr').innerHTML = qr;
  $('miniQr').innerHTML = qr;
  $('joinUrl').textContent = wait ? 'Création du lien…' : info.joinUrl.replace('https://', '');
  $('joinMode').classList.toggle('room-code', info.mode === 'online');
  $('joinMode').textContent = {
    online: `Code : ${info.code}`,
    connecting: '',
    public: '📶 4G, 5G ou Wi-Fi : tout marche',
    pending: '⏳ Lien 4G/5G en préparation… En attendant : même Wi-Fi que l’ordi',
    local: '⚠️ Même Wi-Fi que l’ordi obligatoire',
  }[info.mode];
}
socket.on('state', (s) => {
  const prev = S;
  S = s;
  receivedAt = performance.now();
  if (s.round && s.round.reveal && !(prev && prev.round && prev.round.reveal && prev.round.id === s.round.id)) remember(s.round.reveal.key);
  render(prev);
});
socket.on('fx', onFx);

// Photo du joueur si il en a pris une, sinon son emoji
const photoUrl = (p) => `/photo/${encodeURIComponent(p.id)}/${p.photo}`;
const face = (p) => (p.photo ? `<img src="${photoUrl(p)}" alt="">` : p.avatar);
const faceInl = (p) => (p.photo ? `<img class="face-inl" src="${photoUrl(p)}" alt="">` : p.avatar);
const player = (id) => (S && S.players.find((p) => p.id === id)) || { name: '?', avatar: '❔', color: '#888' };

// ---------------------------------------------------------------- Audio
function ensureAudioCtx() {
  if (!audioCtx) {
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    analyser = audioCtx.createAnalyser();
    analyser.fftSize = 512;
    analyser.smoothingTimeConstant = 0.8;
    freqData = new Uint8Array(analyser.frequencyBinCount);
    analyser.connect(audioCtx.destination);
    SFX.init(audioCtx);
  }
  if (audioCtx.state === 'suspended') audioCtx.resume();
}

// L'extrait de Deezer (30 s) est pris dans la chanson, souvent sans l'intro. On l'analyse pour trouver :
// - start : les 8 secondes les plus discrètes (peu de son, peu de voix) → début du jeu, plus difficile
// - peak : les 12 secondes les plus fortes → au moment de la réponse
async function analyseExtract(data) {
  const rate = 22050;
  const Off = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  const buf = await new Off(1, rate, rate).decodeAudioData(data);
  // Deux pistes : tout le son, et la bande de la voix (300 à 3400 Hz)
  const off = new Off(2, Math.ceil(buf.duration * rate), rate);
  const src = off.createBufferSource();
  src.buffer = buf;
  const merge = off.createChannelMerger(2);
  const mono = off.createGain();
  mono.channelCount = 1;
  mono.channelCountMode = 'explicit';
  const hi = off.createBiquadFilter();
  hi.type = 'highpass';
  hi.frequency.value = 300;
  const lo = off.createBiquadFilter();
  lo.type = 'lowpass';
  lo.frequency.value = 3400;
  src.connect(mono);
  mono.connect(merge, 0, 0);
  mono.connect(hi).connect(lo).connect(merge, 0, 1);
  merge.connect(off.destination);
  src.start();
  const out = await off.startRendering();
  const half = rate / 2;
  const db = (ch) => {
    const x = out.getChannelData(ch);
    const list = [];
    for (let i = 0; i + half <= x.length; i += half) {
      let s = 0;
      for (let j = i; j < i + half; j++) s += x[j] * x[j];
      list.push(10 * Math.log10(1e-9 + s / half));
    }
    return list;
  };
  const all = db(0);
  const voice = db(1);
  const avg = (l, i, n) => l.slice(i, i + n).reduce((a, b) => a + b, 0) / n;
  let start = 0;
  let peak = 0;
  let low = Infinity;
  let high = -Infinity;
  for (let i = 0; i + 16 <= all.length; i++) {
    if (avg(all, i, 2) < -45) continue; // pas de départ dans un silence
    const v = avg(all, i, 16) * 0.4 + avg(voice, i, 16) * 0.6;
    if (v < low) [low, start] = [v, i / 2];
  }
  for (let i = 0; i + 24 <= all.length; i++) {
    const v = avg(all, i, 24);
    if (v > high) [high, peak] = [v, i / 2];
  }
  return { start, peak };
}

// Demande à l'API Deezer depuis ce navigateur (Deezer ne permet pas fetch, mais permet ce « JSONP »)
function deezerApi(path) {
  return new Promise((resolve, reject) => {
    const cb = `dz${Date.now()}${Math.floor(Math.random() * 1e6)}`;
    const s = document.createElement('script');
    const end = () => {
      delete window[cb];
      s.remove();
      clearTimeout(t);
    };
    const t = setTimeout(() => (end(), reject(new Error('Deezer ne répond pas'))), 4000);
    window[cb] = (j) => (end(), j && j.error ? reject(new Error(j.error.message)) : resolve(j));
    s.onerror = () => (end(), reject(new Error('Deezer injoignable')));
    s.src = `https://api.deezer.com${path}${path.includes('?') ? '&' : '?'}output=jsonp&callback=${cb}`;
    document.head.appendChild(s);
  });
}
// L'extrait de 30 s. D'abord directement chez Deezer depuis cet écran (comme un navigateur normal) :
// le serveur du site partage son adresse avec d'autres sites et Deezer finit par le refuser.
// Sinon, par le serveur du jeu.
const extracts = new Map(); // identifiant Deezer -> extrait prêt à jouer
async function prepare(data) {
  const fallback = { start: 0, peak: null };
  const x = await Promise.race([analyseExtract(data.slice(0)).catch(() => fallback), new Promise((res) => setTimeout(res, 4000, fallback))]);
  return { data, ...x };
}
function extract(id) {
  if (!extracts.has(id)) {
    const p = (async () => {
      const t = await deezerApi(`/track/${id}`);
      if (!t.preview) throw new Error('pas d’extrait');
      const r = await fetch(t.preview);
      if (!r.ok) throw new Error(`extrait ${r.status}`);
      return prepare(await r.arrayBuffer());
    })();
    p.catch(() => extracts.delete(id));
    extracts.set(id, p);
    while (extracts.size > 3) extracts.delete(extracts.keys().next().value);
  }
  return extracts.get(id);
}
const trackRefs = (roundId) =>
  new Promise((res, rej) => {
    socket.emit('host:track', roundId, res);
    setTimeout(() => rej(new Error('pas de réponse')), 5000);
  });
// Pendant la réponse ou entre deux manches : on télécharge déjà la chanson suivante, elle partira sans attente
function prepareNext() {
  trackRefs(null)
    .then(({ next }) => next && extract(next))
    .catch(() => {});
}
async function fetchExtract(round) {
  try {
    const { id } = await trackRefs(round.id);
    if (id) return await extract(id);
  } catch (e) {
    console.warn('Extrait direct impossible, essai par le serveur :', e.message);
  }
  const r = await fetch(round.audio);
  if (!r.ok) throw new Error(`extrait ${r.status}`);
  return prepare(await r.arrayBuffer());
}

function loadRoundAudio(round) {
  if (audio && audio.roundId === round.id) return;
  stopAudio();
  const el = new Audio();
  el.loop = true;
  el.preload = 'auto';
  const a = { el, roundId: round.id, readySent: false, gain: null, peak: null };
  if (audioCtx) {
    const src = audioCtx.createMediaElementSource(el);
    a.gain = audioCtx.createGain();
    a.gain.gain.value = 0;
    src.connect(a.gain).connect(analyser);
  }
  let canPlay = false;
  let placed = false;
  const ready = () => {
    if (a.readySent || !canPlay || !placed) return;
    a.readySent = true;
    socket.emit('host:ready', round.id);
  };
  const place = (at) => {
    if (placed) return;
    placed = true;
    if (at) el.currentTime = at;
    ready();
  };
  el.addEventListener('canplaythrough', () => {
    canPlay = true;
    ready();
  });
  const tricky = S.settings.rules.tricky;
  const failed = () => audio === a && socket.emit('host:audioError', round.id);
  fetchExtract(round)
    .then((x) => {
      if (audio !== a) return;
      a.url = URL.createObjectURL(new Blob([x.data], { type: 'audio/mpeg' }));
      a.peak = x.peak;
      el.addEventListener('error', failed);
      el.addEventListener('loadedmetadata', () => place(tricky ? x.start : 0), { once: true });
      el.src = a.url;
      el.load();
      setTimeout(() => place(0), 4000);
    })
    .catch((e) => {
      console.warn('Extrait introuvable :', e.message);
      failed();
    });
  audio = a;
}

// ---------------------------------------------------------------- Playlists Deezer lues par cet écran
// Le serveur du site n'y arrive pas toujours : quand il échoue, l'écran va chercher la liste lui-même.
const triedSources = new Set();
function helpSources() {
  for (const m of S.settings.manches) {
    const { source, sourceInfo } = m;
    const key = `${source.type}:${source.value}`;
    if (!['link', 'search'].includes(source.type) || sourceInfo.status !== 'error' || triedSources.has(key)) continue;
    triedSources.add(key);
    sendPlaylist(source);
  }
}
async function sendPlaylist({ type, value }) {
  const send = (msg) => new Promise((res) => socket.emit('host:source', { type, value, ...msg }, res));
  await send({ first: true, tracks: [] });
  try {
    let id = (value.match(/playlist\/(\d+)/) || value.match(/^(\d+)$/) || [])[1];
    if (!id && type === 'search') {
      const j = await deezerApi(`/search/playlist?q=${encodeURIComponent(value)}&limit=15`);
      id = ((j.data || []).find((p) => p.nb_tracks >= 30) || {}).id;
    }
    if (!id) throw new Error(type === 'link' ? 'Colle le lien complet de la playlist (deezer.com/…/playlist/…)' : 'Aucune playlist trouvée pour cette recherche');
    const meta = await deezerApi(`/playlist/${id}`);
    for (let index = 0; index < 1200; index += 100) {
      const page = await deezerApi(`/playlist/${id}/tracks?limit=100&index=${index}`);
      const tracks = (page.data || []).filter((t) => t.preview && t.readable !== false).map((t) => ({
        id: t.id,
        title: t.title_short || t.title,
        artist: t.artist && t.artist.name,
        album: t.album && t.album.title,
        cover: t.album && (t.album.cover_big || t.album.cover_medium),
        preview: 1,
        explicit: t.explicit_lyrics ? 1 : 0,
      }));
      for (let i = 0; i < tracks.length; i += 30) await send({ tracks: tracks.slice(i, i + 30) });
      if (!page.next) break;
    }
    await send({ done: true, name: meta.title, picture: meta.picture_big || meta.picture_medium });
  } catch (e) {
    await send({ error: e.message });
  }
}

function fadeTo(v, dur = 0.4) {
  if (!audio) return;
  if (audio.gain) {
    const g = audio.gain.gain;
    g.cancelScheduledValues(audioCtx.currentTime);
    g.setValueAtTime(g.value, audioCtx.currentTime);
    g.linearRampToValueAtTime(v, audioCtx.currentTime + dur);
  } else {
    audio.el.volume = v;
  }
}

function playAudio(vol = 1) {
  if (!audio) return;
  ensureAudioCtx();
  audio.el.play().catch(() => showUnlock(true));
  fadeTo(vol, 0.35);
}

function pauseAudio() {
  if (!audio) return;
  const el = audio.el;
  fadeTo(0, 0.12);
  setTimeout(() => el.pause(), 130);
}

function stopAudio() {
  if (!audio) return;
  const a = audio;
  const el = audio.el;
  fadeTo(0, 0.6);
  setTimeout(() => {
    el.pause();
    el.removeAttribute('src');
    el.load();
    if (a.url) URL.revokeObjectURL(a.url);
  }, 650);
  audio = null;
}

function showUnlock(on) {
  $('unlock').classList.toggle('hidden', !on);
}
$('unlockBtn').onclick = () => {
  ensureAudioCtx();
  showUnlock(false);
  // Les éléments audio créés avant l'activation ne passent pas par le visualiseur : on recharge l'extrait
  if (S && S.round && audio && !audio.gain) {
    const r = S.round;
    audio = null;
    loadRoundAudio(r);
    audio.readySent = true;
  }
  syncAudio(null);
};

// Synchronise la lecture avec la phase de jeu
function syncAudio(prev) {
  const phase = S.phase;
  const r = S.round;
  if (r && ['loading', 'countdown', 'playing', 'answering', 'reveal'].includes(phase)) loadRoundAudio(r);
  const entered = !prev || prev.phase !== phase;
  if (entered && phase === 'reveal') setTimeout(prepareNext, 1200);
  if (entered && phase === 'intermission') prepareNext();
  if (S.paused) return pauseAudio();
  if (phase === 'playing' && r.running) playAudio(1);
  else if (phase === 'answering') pauseAudio();
  else if (phase === 'reveal') {
    // Réponse : la musique saute au passage le plus fort de l'extrait
    if (audio) {
      if (prev && prev.phase !== 'reveal' && audio.el.duration) {
        audio.el.currentTime = audio.peak != null ? audio.peak : Math.min(audio.el.duration - 12, Math.max(audio.el.currentTime, audio.el.duration * 0.45));
      }
      playAudio(1);
    }
  } else if (phase === 'lobby' || phase === 'final' || phase === 'intermission') stopAudio();
}

// ---------------------------------------------------------------- Rendu
function show(screen) {
  for (const id of ['lobby', 'game', 'final', 'intermission']) $(id).classList.toggle('hidden', id !== screen);
}

function render(prev) {
  const phase = S.phase;
  if (phase === 'lobby') {
    show('lobby');
    renderLobby();
  } else if (phase === 'intermission') {
    show('intermission');
    renderIntermission();
  } else if (phase === 'final') {
    show('final');
    if (!prev || prev.phase !== 'final') renderFinal();
  } else {
    show('game');
    renderGame(prev);
  }
  if (typeof renderWheel === 'function') renderWheel();
  $('countdown').classList.toggle('hidden', phase !== 'countdown' || S.paused);
  $('paused').classList.toggle('hidden', !S.paused);
  render3D(prev);
  renderBuzz();
  if (phase !== 'playing') hideOverride();
  if (phase !== 'reveal') hideHero();
  if (['loading', 'countdown', 'playing', 'reveal'].includes(phase) && (!audioCtx || audioCtx.state !== 'running')) showUnlock(true);
  syncAudio(prev);
}

// ----- Salon
let selM = 0; // manche sélectionnée dans le salon
const MODE_ICON = { buzzer: '🔔', qcm: '🔢', ecrit: '⌨️' };
const MODE_NAME = { buzzer: 'Buzzer', qcm: 'QCM', ecrit: 'Écrit' };

const pts = (v) => `<b>${v} pt${Math.abs(v) > 1 ? 's' : ''}</b>`;
// Explique le barème choisi pour ce jeu
function scoreText(prefix, R, flat) {
  const k = R[`${prefix}Scoring`];
  const P = (x) => R[`${prefix}${x}`];
  if (k === 'ladder') return '<b>Tous ceux qui trouvent</b> marquent : le plus rapide autant de points qu’il y a de joueurs, puis en escalier jusqu’à 1 point';
  if (k === 'podium') return `Tous ceux qui trouvent marquent : 1er ${pts(P('Pts1'))}, 2e ${pts(P('Pts2'))}, 3e ${pts(P('Pts3'))}, les suivants ${pts(P('PtsOther'))}`;
  if (k === 'speed') return `${prefix === 'buzzer' ? 'Plus il buzze vite, plus il marque' : 'Tous ceux qui trouvent marquent, et plus on est rapide, plus on marque'} : de ${pts(P('SpeedMax'))} à ${pts(Math.min(P('SpeedMax'), P('SpeedMin')))}`;
  if (prefix === 'buzzer') return `Bonne réponse : ${flat}`;
  return k === 'first' ? `<b>Seul le premier qui trouve</b> marque ${flat}, et la chanson s’arrête` : `<b>Tous ceux qui trouvent</b> marquent ${flat}`;
}
function rulesText(m, R) {
  const t = targetText(m);
  const hint = R.hintEnabled ? ` · indice (${m.choices} propositions) à ${R.hintDelay} s` : ' · pas d’indice';
  const flat = (a, b) => `${pts(a)}${R.hintEnabled ? ` (${pts(b)} après l’indice)` : ''}`;
  return {
    buzzer: () => `Le premier qui buzze coupe la musique et dit sa réponse dans son téléphone (${R.answerTime} s). Il faut trouver <b>${t}</b>.<br>
      ${scoreText('buzzer', R, flat(R.buzzerBeforeHint, R.buzzerAfterHint))}${hint}.<br>
      Erreur : ${R.wrongPenalty ? `<b>−${R.wrongPenalty}</b>, ` : ''}la musique reprend${R.lockAfterWrong ? (S.settings.teams ? ' et toute son équipe attend la chanson suivante' : ' et il ne peut plus buzzer sur cette chanson') : ''}.`,
    qcm: () => `${m.choices} propositions sur les téléphones (${R.qcmTime} s max), une seule réponse chacun${R.qcmWait ? `, après <b>${R.qcmWait} s d’écoute</b>` : ''}. Il faut trouver <b>${t}</b>.<br>
      ${scoreText('qcm', R, pts(R.qcmCorrect))}.${R.qcmWrongPenalty ? ` Erreur : <b>−${R.qcmWrongPenalty}</b>.` : ''}`,
    ecrit: () => `Chacun tape sa réponse sur son téléphone, ${R.typedMaxTries ? `${R.typedMaxTries} essai${R.typedMaxTries > 1 ? 's' : ''} max` : 'autant d’essais qu’il veut'}. Il faut trouver <b>${t}</b>.<br>
      ${scoreText('typed', R, flat(R.typedBeforeHint, R.typedAfterHint))}${hint}.`,
  }[m.mode]();
}

function renderLobby() {
  const ms = S.settings.manches;
  if (selM >= ms.length) selM = ms.length - 1;
  const m = ms[selM];
  const R = S.settings.rules;

  $('manches').innerHTML =
    ms
      .map((x, i) => {
        const st = x.sourceInfo.status;
        const dot = st === 'ready' ? '' : `<span class="warn-dot ${st === 'error' ? 'err' : ''}"></span>`;
        return `<button data-i="${i}" class="${i === selM ? 'on' : ''}"><span class="n">${i + 1}</span>${MODE_ICON[x.mode]} ${esc(x.source.label || x.source.value)} <small>· ${x.rounds}</small>${dot}</button>`;
      })
      .join('') + (ms.length < 12 ? '<button class="add" data-add="1">＋ Manche</button>' : '');
  $('mancheTitle').textContent = ms.length > 1 ? `Manche ${selM + 1} sur ${ms.length}` : 'Réglages de la partie';
  const tools = $('mancheTools').querySelectorAll('button');
  tools[0].disabled = selM === 0;
  tools[1].disabled = selM === ms.length - 1;
  tools[2].disabled = ms.length === 1;
  $('mancheTools').classList.toggle('hidden', ms.length === 1);

  document.querySelectorAll('#modes button').forEach((b) => b.classList.toggle('on', b.dataset.mode === m.mode));
  document.querySelectorAll('#target button').forEach((b) => b.classList.toggle('on', b.dataset.v === m.target));
  document.querySelectorAll('#choices button').forEach((b) => b.classList.toggle('on', Number(b.dataset.v) === m.choices));
  if (document.activeElement !== $('roundsInput')) $('roundsInput').value = m.rounds;

  const top = m.source.type === 'top50' ? parseTop(m.source.value) : null;
  const themed = themesOf(m.source);
  const chips = (list) => list.map((t) => `<button data-k="${t.key}" class="${themed.includes(t) ? 'on' : ''}">${t.label}</button>`).join('');
  $('moods').innerHTML = chips(THEMES.filter((t) => t.mood));
  $('themes').innerHTML = chips(THEMES.filter((t) => !t.mood));
  $('targetBox').classList.toggle('hidden', themed.length > 0 && !themed.some((t) => t.mood));
  document.querySelectorAll('.top50-only').forEach((el) => el.classList.toggle('hidden', themed.length > 0));
  const picked = top ? decadesOf(top.ranges) : [];
  $('presets').innerHTML =
    `<button data-all="1" class="${top && isAll(top.ranges) ? 'on' : ''}">🌍 Toutes les époques</button>` +
    DECADES.map((d, i) => `<button data-i="${i}" class="${picked.includes(d) ? 'on' : ''}">${d.label}</button>`).join('');
  if (top) {
    const years = span(top.ranges) || ['', ''];
    if (document.activeElement !== $('yFrom')) $('yFrom').value = years[0];
    if (document.activeElement !== $('yTo')) $('yTo').value = years[1];
  }
  document.querySelectorAll('#peak button').forEach((b) => b.classList.toggle('on', !!top && Number(b.dataset.v) === top.peak));
  const src = m.sourceInfo;
  let html = '';
  if (src.status === 'loading') html = `<div class="spinner"></div> Chargement de « ${esc(src.label)} »…`;
  else if (src.status === 'ready')
    html = `${src.picture ? `<img src="${esc(src.picture)}" alt="">` : '🎵'} <div><b>${esc(src.name)}</b><br>${src.count} titres disponibles${src.fresh != null && src.fresh < src.count ? ` · ${src.fresh} jamais passés` : ''}${src.count < m.rounds ? ` (seulement ${src.count} chansons seront jouées)` : ''}</div>`;
  else if (src.status === 'error') html = `<span class="err">⚠️ ${esc(src.error)}</span>`;
  $('sourceStatus').innerHTML = html;

  $('rules').innerHTML = `${rulesText(m, R)}<button class="btn ghost small" id="editRules">✏️ Changer les règles ${m.mode === 'ecrit' ? 'de l’' : 'du '}${MODE_NAME[m.mode]}</button>`;
  $('editRules').onclick = () => openRules(m.mode);
  document.querySelector('#modes [data-mode="qcm"] span').textContent = R.qcmScoring === 'first' ? 'Le premier qui trouve la bonne réponse gagne' : 'Chacun choisit parmi les propositions';

  const players = S.players;
  const needMic = ms.some((x) => x.mode === 'buzzer');
  const T = S.teams;
  $('playerCount').textContent = `${players.length} joueur${players.length > 1 ? 's' : ''}`;
  document.querySelectorAll('#teamSeg button').forEach((b) => b.classList.toggle('on', Number(b.dataset.n) === S.settings.teams));
  renderLobbyPlayers(players, needMic);
  // Équipes tirées : la liste des joueurs laisse la place aux colonnes
  const byTeam = !!(T && T.ready);
  $('lobbyPlayers').classList.toggle('hidden', byTeam);
  $('lobbyTeams').classList.toggle('hidden', !byTeam);
  if (byTeam) {
    const cols = teamColumns(T);
    if ($('lobbyTeams').dataset.html !== cols) {
      $('lobbyTeams').dataset.html = cols;
      $('lobbyTeams').innerHTML = cols;
    }
  }
  $('redrawBtn').classList.toggle('hidden', !byTeam);
  const noMic = needMic ? players.filter((p) => p.connected && !p.mic) : [];
  $('micWait').textContent = noMic.length ? `🎤 Test du micro pas encore fait : ${noMic.map((p) => p.name).join(', ')}` : '';
  $('micWait').classList.toggle('hidden', !noMic.length);
  const total = ms.reduce((n, x) => n + Math.min(x.rounds, x.sourceInfo.count || x.rounds), 0);
  $('startBtn').textContent = `Lancer la partie ▶  (${total} chanson${total > 1 ? 's' : ''})`;
  const waiting = ms.some((x) => x.sourceInfo.status !== 'ready');
  const here = players.filter((p) => p.connected).length;
  const alone = !here;
  const needDraw = !!T && !T.ready;
  if (needDraw) $('startBtn').textContent = T.drawing ? '🎡 Tirage en cours…' : '🎡 Tirer les équipes au sort';
  $('startBtn').dataset.draw = needDraw ? '1' : '';
  // La roue n'a pas besoin que la musique soit prête
  $('startBtn').disabled = needDraw ? here < T.count : waiting || alone;
  $('startError').textContent = '';
  $('startHint').textContent = needDraw
    ? here < T.count ? `📱 Il faut au moins ${T.count} joueurs pour faire ${T.count} équipes` : 'Attendez que tout le monde soit là, puis faites tourner la roue'
    : waiting ? '⏳ La musique se prépare…' : alone ? '📱 Scannez le QR code : il faut au moins un joueur' : '';
  helpSources();
  if (!$('rulesModal').classList.contains('hidden')) renderRules();
}

// Seuls les nouveaux arrivants s'animent (et font « ding »)
let knownPlayers = null;
function renderLobbyPlayers(players, needMic) {
  const box = $('lobbyPlayers');
  // À partir de 12 joueurs, des pastilles plus petites pour que tout le monde tienne
  box.classList.toggle('many', players.length > 12);
  box.classList.toggle('crowd', players.length > 24);
  if (knownPlayers && players.some((p) => !knownPlayers.has(p.id))) SFX.join();
  knownPlayers = new Set(players.map((p) => p.id));
  if (!players.length) {
    box.innerHTML = '<div class="empty">En attente des joueurs…</div>';
    return;
  }
  const empty = box.querySelector('.empty');
  if (empty) empty.remove();
  const old = new Map([...box.children].map((el) => [el.dataset.id, el]));
  for (const p of players) {
    let el = old.get(p.id);
    if (!el) {
      el = document.createElement('div');
      el.dataset.id = p.id;
      box.appendChild(el);
    }
    old.delete(p.id);
    const html = `<button class="kick" data-kick="${p.id}" title="Retirer">✕</button>
      <div class="avatar" style="--c:${p.color}">${face(p)}</div><span>${esc(p.name)}</span>${
        needMic && p.connected && !p.mic ? '<em class="mic-wait" title="Micro pas encore testé">🎤…</em>' : ''
      }`;
    if (el.dataset.html !== html) {
      el.dataset.html = html;
      el.innerHTML = html;
    }
    el.className = `lp ${p.connected ? '' : 'off'}`;
  }
  old.forEach((el) => el.remove());
}
document.addEventListener('pointerdown', ensureAudioCtx, { once: true });

const setManche = (patch) => socket.emit('host:manche', selM, patch);
$('manches').onclick = (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.add) {
    selM = S.settings.manches.length;
    socket.emit('host:addManche');
  } else {
    selM = Number(b.dataset.i);
    renderLobby();
  }
};
$('mancheTools').onclick = (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.act === 'del') {
    socket.emit('host:removeManche', selM);
    selM = Math.max(0, selM - 1);
  } else {
    const dir = b.dataset.act === 'up' ? -1 : 1;
    socket.emit('host:moveManche', selM, dir);
    selM += dir;
  }
};
$('modes').onclick = (e) => {
  const b = e.target.closest('button');
  if (b) setManche({ mode: b.dataset.mode });
};
$('target').onclick = (e) => {
  const b = e.target.closest('button');
  if (b) setManche({ target: b.dataset.v });
};
$('choices').onclick = (e) => {
  const b = e.target.closest('button');
  if (b) setManche({ choices: Number(b.dataset.v) });
};
$('rounds').onclick = (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  const cur = S.settings.manches[selM].rounds;
  const d = Number(b.dataset.d);
  setManche({ rounds: cur + d * (cur >= 10 && d > 0 ? 5 : cur > 10 ? 5 : 1) });
};
$('roundsInput').onchange = (e) => setManche({ rounds: Number(e.target.value) });
const curTop = () => {
  const m = S.settings.manches[selM];
  return m.source.type === 'top50' ? parseTop(m.source.value) : { ranges: [ALL_YEARS], peak: 50 };
};
$('presets').onclick = (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  const { ranges, peak } = curTop();
  if (b.dataset.all) return setTop50([ALL_YEARS], peak);
  // Chaque décennie s'ajoute ou s'enlève
  const d = DECADES[b.dataset.i];
  const cur = decadesOf(ranges);
  setTop50(DECADES.filter((x) => (x === d ? !cur.includes(d) : cur.includes(x))).map((x) => x.range), peak);
};
$('moods').onclick = $('themes').onclick = (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  const cur = themesOf(S.settings.manches[selM].source);
  const next = THEMES.filter((t) => (t.key === b.dataset.k ? !cur.includes(t) : cur.includes(t)));
  if (!next.length) return setTop50([ALL_YEARS], 50);
  setManche({ source: { type: 'theme', value: next.map((t) => t.key).join(','), label: next.map((t) => t.short).join(' + ') } });
};
$('yFrom').onchange = $('yTo').onchange = () => {
  const year = (v, def) => Math.max(1950, Math.min(2026, Math.round(Number(v)) || def));
  const from = year($('yFrom').value, 1950);
  setTop50([[from, Math.max(from, year($('yTo').value, 2026))]], curTop().peak);
};
$('peak').onclick = (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  const t = curTop();
  setTop50(t.ranges, Number(b.dataset.v));
};
$('customSource').onsubmit = (e) => {
  e.preventDefault();
  const v = $('customInput').value.trim();
  if (!v) return;
  const isLink = /^https?:\/\//.test(v) || /^\d+$/.test(v);
  triedSources.delete(`${isLink ? 'link' : 'search'}:${v}`);
  setManche({ source: { type: isLink ? 'link' : 'search', value: v, label: isLink ? 'Playlist Deezer' : v } });
  $('customInput').value = '';
};
$('lobbyPlayers').onclick = (e) => {
  const b = e.target.closest('[data-kick]');
  if (b) socket.emit('host:kick', b.dataset.kick);
};
$('teamSeg').onclick = (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  save('bt:teams', Number(b.dataset.n));
  socket.emit('host:teams', Number(b.dataset.n));
};
$('lobbyTeams').onclick = (e) => {
  const b = e.target.closest('[data-kick]');
  if (b) socket.emit('host:kick', b.dataset.kick);
};
$('redrawBtn').onclick = () => startDraw();
$('startBtn').onclick = () => {
  if ($('startBtn').dataset.draw) return startDraw();
  ensureAudioCtx();
  $('startError').textContent = '';
  socket.emit('host:start', (r) => {
    if (r && r.error) $('startError').textContent = r.error;
  });
};

// ----- Fenêtre « Règles du jeu »
const SCORING = {
  first: ['🥇 Le premier', 'Seul le premier qui trouve marque, la chanson s’arrête'],
  same: ['🤝 Tous pareil', 'Tous ceux qui trouvent marquent la même chose'],
  podium: ['🏅 Podium', 'Tous ceux qui trouvent marquent, selon leur ordre d’arrivée'],
  speed: ['⚡ Vitesse', 'Plus on trouve vite, plus on marque'],
};
// Réglages de points à montrer selon le barème
const QCM_SCORING = { ladder: ['🪜 Escalier', 'Tous ceux qui trouvent marquent : le 1er autant de points qu’il y a de joueurs, puis de moins en moins, jusqu’à 1 point'], ...SCORING };
const scoringRows = (p, first, rest) => [
  [`${p}Scoring`, 'Qui marque des points ?', SCORING],
  ...first.map((x) => [...x, (R) => ['first', 'same'].includes(R[`${p}Scoring`])]),
  ...(p === 'buzzer' ? [] : [['Pts1', '1er'], ['Pts2', '2e'], ['Pts3', '3e'], ['PtsOther', 'Les suivants']].map(([k, l]) => [p + k, `Points : ${l}`, null, (R) => R[`${p}Scoring`] === 'podium'])),
  ...[['SpeedMax', 'Points si réponse immédiate'], ['SpeedMin', 'Points à la dernière seconde']].map(([k, l]) => [p + k, l, null, (R) => R[`${p}Scoring`] === 'speed']),
  ...rest,
];
const BUZZ_SCORING = { same: ['🔔 Points fixes', 'Le plus rapide à buzzer répond, pour un nombre de points fixe'], speed: ['⚡ Vitesse', 'Plus on buzze vite, plus on marque'] };
const RAP = { none: ['Aucun', 'Aucune chanson de rap'], few: ['Un peu', 'Une chanson sur 10 au maximum'], all: ['Sans limite', 'Le rap est tiré au sort comme le reste'] };
// [titre, jeu concerné, [[règle, libellé, choix, condition d'affichage]]]
const RULE_GROUPS = [
  ['🔔 Buzzer', 'buzzer', scoringRows('buzzer', [['buzzerBeforeHint', 'Points avant l’indice', null], ['buzzerAfterHint', 'Points après l’indice', null]], [
    ['wrongPenalty', 'Points perdus si erreur'],
    ['lockAfterWrong', 'Bloqué après une erreur'],
    ['answerTime', 'Temps pour répondre (s)'],
  ]).map((x) => (x[0] === 'buzzerScoring' ? [x[0], 'Comment marque-t-on ?', BUZZ_SCORING] : x))],
  ['🔢 QCM', 'qcm', scoringRows('qcm', [['qcmCorrect', 'Points si bonne réponse', null]], [
    ['qcmWrongPenalty', 'Points perdus si erreur'],
    ['qcmTime', 'Temps pour répondre (s)'],
    ['qcmWait', 'Écoute avant de répondre (s)'],
  ]).map((x) => (x[0] === 'qcmScoring' ? [x[0], x[1], QCM_SCORING] : x))],
  ['⌨️ Écrit', 'ecrit', scoringRows('typed', [['typedBeforeHint', 'Points avant l’indice', null], ['typedAfterHint', 'Points après l’indice', null]], [['typedMaxTries', 'Essais max (0 = illimité)']])],
  ['🎡 Équipes', '', [
    ['teamBalance', 'Équipes inégales : compenser'],
  ]],
  ['⏱️ Temps & indice', '', [
    ['hintEnabled', 'Indice (propositions)'],
    ['hintDelay', 'Indice au bout de (s)'],
    ['roundTime', 'Durée max d’une chanson (s)'],
    ['autoNext', 'Chanson suivante automatique'],
    ['revealTime', 'Affichage de la réponse (s)'],
  ]],
  ['🎵 Choix des chansons', '', [
    ['family', 'Écarter les paroles grossières'],
    ['rap', 'Rap', RAP],
    ['avoidRepeat', 'Éviter les chansons déjà passées'],
    ['tricky', 'Commencer par un passage difficile'],
  ]],
];
RULE_GROUPS.push(['🎬 Animations (cet écran)', '', [
  ['anim', 'Animations 3D', { auto: ['Auto', 'Les plus belles, allégées toutes seules si l’écran rame'], light: ['Légères', 'Pour une télé ou un ordinateur lent'], off: ['Sans 3D', 'Les anciennes animations, à plat'] }],
  ['gesture', 'Le gagnant fait…', { rude: ['🖕 Des fucks', 'Le premier nargue tout le monde, des deux mains'], wave: ['👋 Coucou', 'Le premier fait coucou, comme les autres'] }],
]]);
let rulesMode = ''; // jeu mis en avant dans la fenêtre

function renderRules() {
  const R = { ...S.settings.rules, ...SCREEN };
  const focused = document.activeElement && document.activeElement.dataset.rule;
  $('rulesGrid').innerHTML = RULE_GROUPS.map(
    ([title, mode, items]) => `<div class="rgroup ${mode && mode === rulesMode ? 'focus' : ''}"><h4>${title}</h4>${items
      .filter((x) => !x[3] || x[3](R))
      .map(([k, label, opts]) => {
        const v = R[k];
        if (opts)
          return `<div class="rchoice"><label>${label}</label><div class="seg">${Object.entries(opts)
            .map(([o, [name]]) => `<button data-opt="${k}" data-v="${o}" class="${o === v ? 'on' : ''}">${name}</button>`)
            .join('')}</div><small>${opts[v][1]}</small></div>`;
        const ctl =
          typeof v === 'boolean'
            ? `<button class="toggle ${v ? 'on' : ''}" data-toggle="${k}"></button>`
            : `<div class="stepper"><button data-step="${k}" data-d="-1">−</button><input type="number" data-rule="${k}" value="${v}"><button data-step="${k}" data-d="1">+</button></div>`;
        return `<div class="ritem"><label>${label}</label>${ctl}</div>`;
      })
      .join('')}${
      title.startsWith('🎵') && S.playedCount
        ? `<div class="ritem"><label>${S.playedCount} chanson${S.playedCount > 1 ? 's' : ''} déjà passée${S.playedCount > 1 ? 's' : ''}</label><button class="btn ghost small" data-forget="1">Oublier</button></div>`
        : ''
    }</div>`
  ).join('');
  if (focused) {
    const el = $('rulesGrid').querySelector(`[data-rule="${focused}"]`);
    if (el) el.focus();
  }
}
function openRules(mode) {
  rulesMode = mode || '';
  $('rulesModal').classList.remove('hidden');
  renderRules();
  const f = $('rulesGrid').querySelector('.focus');
  if (f) f.scrollIntoView({ block: 'nearest' });
}
$('rulesBtn').onclick = () => openRules();
$('rulesClose').onclick = () => $('rulesModal').classList.add('hidden');
$('rulesModal').onclick = (e) => {
  if (e.target.id === 'rulesModal') $('rulesModal').classList.add('hidden');
};
$('rulesReset').onclick = () => {
  localStorage.removeItem('bt:rules');
  localStorage.removeItem('bt:screen');
  Object.assign(SCREEN, { anim: 'auto', gesture: 'rude' });
  start3D();
  socket.emit('host:resetRules');
};
$('rulesGrid').onclick = (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  const R = S.settings.rules;
  const d = b.dataset;
  if (d.opt) setRule(d.opt, d.v);
  else if (d.toggle) setRule(d.toggle, !R[d.toggle]);
  else if (d.step) setRule(d.step, R[d.step] + Number(d.d));
  else if (d.forget) {
    localStorage.removeItem('bt:played');
    socket.emit('host:forget');
  }
};
$('rulesGrid').onchange = (e) => {
  const k = e.target.dataset.rule;
  if (k) setRule(k, Number(e.target.value));
};

// ----- Entre deux manches
function renderIntermission() {
  const m = S.manche;
  $('interNum').textContent = `Manche ${m.index + 1} sur ${m.total}`;
  $('interMode').innerHTML = `${MODE_ICON[m.mode]} <span class="grad-text">${MODE_NAME[m.mode]}</span>`;
  $('interMusic').textContent = `🎵 ${m.source.label || m.source.value} · ${S.settings.manches[m.index].rounds} chansons`;
  $('interRules').innerHTML = rulesText(m, S.settings.rules);
  renderScores(null, $('interScores'));
}

// ----- Jeu
function renderGame(prev) {
  const r = S.round;
  const s = S.manche;
  const R = S.settings.rules;
  if (!r || !s) return;
  $('roundNum').textContent = `Chanson ${r.number}`;
  $('roundTotal').textContent = `/ ${r.total}`;
  $('modeBadge').textContent = `${s.total > 1 ? `Manche ${s.index + 1}/${s.total} · ` : ''}${MODE_LABEL[s.mode]} · ${targetText(s)}`;
  const pt = (v) => `${v} point${Math.abs(v) > 1 ? 's' : ''}`;

  const isReveal = S.phase === 'reveal';
  const newRound = !prev || !prev.round || prev.round.id !== r.id;

  // Disque / pochette
  $('disc').classList.toggle('spinning', S.phase === 'playing' && r.running);
  $('disc').classList.toggle('hidden', isReveal);
  const cover = $('revealCover');
  if (isReveal) {
    if (!s3 && cover.dataset.round !== r.id) {
      cover.src = r.reveal.cover || '';
      cover.dataset.round = r.id;
    }
    cover.classList.remove('hidden');
  } else cover.classList.add('hidden');
  $('hintMark').style.display = r.hintAt ? '' : 'none';
  if (r.hintAt) $('hintMark').style.strokeDashoffset = String(-289 * (r.hintAt / r.duration));

  // Ligne d'état
  const cp = S.players.filter((p) => p.connected);
  let status = '';
  if (S.phase === 'loading' || S.phase === 'countdown') status = 'Préparez-vous…';
  else if (S.phase === 'playing' || S.phase === 'answering') {
    if (s.mode === 'buzzer') {
      const locked = S.players.filter((p) => p.locked).length;
      const out = (teamRanking() || []).filter((t) => S.players.some((p) => p.team === t.index && p.locked));
      const outText = out.length ? ` · ${out.map((t) => `${t.icon} ${teamName(t)}`).join(', ')} : raté` : locked ? ` · ${locked} éliminé${locked > 1 ? 's' : ''} sur cette chanson` : '';
      status = `Buzzez dès que vous savez !<small>${R.buzzerScoring === 'speed' ? 'Plus c’est rapide, plus ça rapporte' : r.hintShown ? `Indice affiché : ${pt(R.buzzerAfterHint)}` : `Bonne réponse : ${pt(R.buzzerBeforeHint)}`}${outText}</small>`;
    } else if (s.mode === 'ecrit') {
      const n = S.players.filter((p) => p.found).length;
      status = `Tapez votre réponse !<small>${n} / ${cp.length} ont trouvé${R.typedScoring === 'first' ? ' · seul le premier marque' : ['podium', 'speed'].includes(R.typedScoring) ? ' · les plus rapides marquent plus' : r.hintShown ? ` · indice affiché : ${pt(R.typedAfterHint)}` : ''}</small>`;
    } else if (!r.open) {
      status = 'Écoutez et lisez bien…<small>🔒 Réponses bloquées pour l’instant</small>';
    } else if (R.qcmScoring !== 'first') {
      const n = cp.filter((p) => p.answered).length;
      status = `Choisissez votre réponse !<small>${n} / ${cp.length} ont répondu${R.qcmScoring === 'same' ? '' : ' · les plus rapides marquent plus'}</small>`;
    } else {
      const n = S.players.filter((p) => p.locked).length;
      status = `Le premier qui trouve gagne !<small>${n ? `${n} éliminé${n > 1 ? 's' : ''} sur cette chanson` : 'Une seule chance chacun'}</small>`;
    }
  }
  $('statusLine').innerHTML = status;
  $('statusLine').classList.toggle('hidden', isReveal);

  // Propositions (indice ou QCM)
  const hb = $('hintBox');
  if (r.choices && (S.phase !== 'reveal' || s.mode === 'qcm' || r.hintShown)) {
    const key = r.id + '|' + S.phase + '|' + JSON.stringify(r.reveal ? r.reveal.picks : null);
    if (hb.dataset.key !== key) {
      hb.dataset.key = key;
      const title = s.mode === 'qcm' ? '' : '<div class="hint-title">💡 Indice</div>';
      hb.innerHTML =
        title +
        r.choices
          .map((c, i) => {
            let cls = '';
            let who = '';
            if (isReveal) {
              cls = i === r.reveal.correctChoice ? 'good' : 'bad';
              who = Object.entries(r.reveal.picks)
                .filter(([, v]) => v === i)
                .map(([id]) => `<span class="avatar" style="--c:${player(id).color}">${face(player(id))}</span>`)
                .join('');
            }
            return `<div class="choice ${cls}" style="animation-delay:${i * 0.07}s"><span class="letter" style="background:${LETTER_COLORS[i]}">${LETTERS[i]}</span>${choiceText(c)}<span class="who">${who}</span></div>`;
          })
          .join('');
    }
    hb.classList.remove('hidden');
  } else {
    hb.classList.add('hidden');
    hb.dataset.key = '';
  }
  if (isReveal && s.mode !== 'qcm' && hb.classList.contains('hidden') === false && !r.hintShown) hb.classList.add('hidden');

  // Réponse
  const ri = $('revealInfo');
  if (isReveal) {
    if (ri.dataset.round !== r.id) {
      ri.dataset.round = r.id;
      const res = r.reveal.results;
      ri.innerHTML = `
        <div class="r-title">${esc(r.reveal.title)}</div>
        <div class="r-artist">${esc(r.reveal.artist)}</div>
        ${r.reveal.year ? `<div class="r-meta">${r.reveal.year}${r.reveal.peak ? ` · ${r.reveal.peak === 1 ? 'N°1' : `n°${r.reveal.peak}`} en France` : ''}</div>` : ''}
        ${
          res.length
            ? `<div class="r-results">${(s.mode === 'qcm' && res.length > 3 ? res.slice(0, 3) : res)
                .map(
                  (x, i) => `<span class="r-chip" style="animation-delay:${0.3 + i * 0.1}s"><span class="avatar" style="--c:${player(x.playerId).color}">${face(player(x.playerId))}</span>${esc(player(x.playerId).name)} <em>+${x.points}</em>${i === 0 ? ' ⚡' : ''}${x.time != null ? ` <small>${(x.time / 1000).toFixed(1).replace('.', ',')} s</small>` : ''}</span>`
                )
                .join('')}</div>${r.reveal.heard ? `<div class="r-heard">« ${esc(r.reveal.heard)} »</div>` : ''}${penChips(r.reveal.penalties)}`
            : `<div class="r-none">Personne n’a trouvé… 0 point</div>${penChips(r.reveal.penalties)}`
        }
        <div class="next-bar"><i id="nextBar"></i></div>`;
    }
    ri.classList.remove('hidden');
  } else {
    ri.classList.add('hidden');
    ri.dataset.round = '';
  }

  renderScores(prev);
  renderKeys();
  if (newRound) $('revealCover').dataset.round = '';
}

// « Titre — Artiste » sur deux lignes
function choiceText(c) {
  const i = c.lastIndexOf(' — ');
  return i < 0 ? `<span class="ct">${esc(c)}</span>` : `<span class="ct">${esc(c.slice(0, i))}<small>${esc(c.slice(i + 3))}</small></span>`;
}

function penChips(list) {
  if (!list || !list.length) return '';
  return `<div class="r-results">${list.map((x) => `<span class="r-chip pen"><span class="avatar" style="--c:${player(x.playerId).color}">${face(player(x.playerId))}</span>${esc(player(x.playerId).name)} <em>${x.points}</em></span>`).join('')}</div>`;
}

// Classement des équipes, du meilleur au moins bon score
const teamRanking = () => (S.teams && S.teams.ready ? [...S.teams.list].filter((t) => t.members.length).sort((a, b) => b.score - a.score) : null);
const teamOf = (p) => (S.teams && p.team != null ? S.teams.list[p.team] : null);

function renderScores(prev, box = $('scores')) {
  const byScore = [...S.players].sort((a, b) => b.score - a.score);
  const ranking = teamRanking();
  const sorted = ranking
    ? ranking.flatMap((t, i) => [{ id: `team${t.index}`, head: t, place: i + 1, score: t.score }, ...byScore.filter((p) => p.team === t.index)])
    : byScore;
  const existing = new Map([...box.children].map((el) => [el.dataset.id, el]));
  const prevScores = new Map(prev ? prev.players.map((p) => [p.id, p.score]) : []);
  if (prev && prev.teams) for (const t of prev.teams.list) prevScores.set(`team${t.index}`, t.score);
  // Beaucoup de joueurs : on resserre les lignes pour que tout le monde reste visible
  const fs = parseFloat(getComputedStyle(box).fontSize) || 16;
  const room = box.clientHeight || 38 * fs;
  const row = Math.min(3.8 * fs, Math.max(1.9 * fs, room / Math.max(1, sorted.length)));
  box.classList.toggle('tight', row < 3.1 * fs);
  box.style.setProperty('--row', `${row * 0.9}px`);
  sorted.forEach((p, i) => {
    let el = existing.get(p.id);
    if (el && !!p.head !== el.classList.contains('team')) {
      el.remove();
      el = null;
    }
    if (!el) {
      el = document.createElement('div');
      el.className = 'sc';
      el.dataset.id = p.id;
      box.appendChild(el);
    }
    existing.delete(p.id);
    const tag = p.head ? '' : p.locked ? '🔇' : p.found ? '✅' : p.answered && S.phase === 'playing' ? '☑️' : p.streak >= 3 ? `<span class="streak">🔥${p.streak}</span>` : '';
    const html = p.head
      ? `<span class="rank">${p.place}</span><span class="nm">${p.head.icon} ${teamName(p.head)}</span><span class="pts">${p.score}</span>`
      : `<span class="rank">${ranking ? '' : i + 1}</span><span class="avatar" style="--c:${p.color}">${face(p)}</span><span class="nm">${esc(p.name)}</span><span class="tag">${tag}</span><span class="pts">${p.score}</span>`;
    if (p.head) {
      el.classList.add('team');
      el.style.setProperty('--t', p.head.color);
    }
    if (el.dataset.html !== html) {
      el.dataset.html = html;
      el.innerHTML = html;
    }
    el.style.transform = `translateY(${i * row}px)`;
    el.classList.toggle('locked', !!p.locked);
    el.classList.toggle('done', !!(p.found || p.answered));
    el.classList.toggle('off', !p.head && !p.connected);
    el.classList.toggle('member', !!ranking && !p.head);
    if (prevScores.has(p.id) && prevScores.get(p.id) < p.score) {
      el.classList.remove('bump');
      void el.offsetWidth;
      el.classList.add('bump');
      const plus = document.createElement('span');
      plus.className = 'delta';
      plus.textContent = `+${p.score - prevScores.get(p.id)}`;
      plus.onanimationend = () => plus.remove();
      el.appendChild(plus);
    }
  });
  existing.forEach((el) => el.remove());
}

const cmd = (act, label, key) => `<button data-cmd="${act}">${label}${key ? ` <kbd>${key}</kbd>` : ''}</button>`;
function renderKeys() {
  const reveal = S.phase === 'reveal';
  const html = [
    reveal ? cmd('skip', '⏭ Chanson suivante', 'Espace') : cmd('skip', '⏭ Passer', 'Espace'),
    reveal ? cmd('hold', '📌 Garder la réponse', 'P') : cmd('pause', '⏸ Pause', 'P'),
    cmd('full', '⛶ Plein écran', 'F'),
    cmd('quit', '✕ Quitter'),
  ].join('');
  // On ne réécrit que si ça change, sinon un clic peut tomber sur un bouton qui vient d'être remplacé
  if ($('keys').dataset.html !== html) {
    $('keys').dataset.html = html;
    $('keys').innerHTML = html;
  }
}
function fullscreen() {
  if (document.fullscreenElement) document.exitFullscreen();
  else document.documentElement.requestFullscreen().catch(() => {});
}
const COMMANDS = {
  skip: () => socket.emit('host:skip'),
  hold: () => socket.emit('host:hold'),
  pause: () => socket.emit('host:togglePause'),
  full: fullscreen,
  quit: () => confirm('Arrêter la partie et revenir au salon ?') && socket.emit('host:lobby'),
};
$('keys').onclick = (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  ensureAudioCtx();
  b.blur();
  COMMANDS[b.dataset.cmd]();
};
$('resumeBtn').onclick = () => {
  ensureAudioCtx();
  socket.emit('host:pause', false);
};
$('pauseQuit').onclick = () => COMMANDS.quit();
$('okBtn').onclick = () => socket.emit('host:judge', true);
$('noBtn').onclick = () => socket.emit('host:judge', false);

// ----- Buzz
function renderBuzz() {
  const r = S.round;
  const on = S.phase === 'answering' && r && r.buzzer;
  const ov = $('buzzOverlay');
  if (on) {
    const p = player(r.buzzer);
    if (ov.dataset.p !== p.id + r.id) {
      ov.dataset.p = p.id + r.id;
      ov.style.setProperty('--c', p.color);
      $('buzzAvatar').style.setProperty('--c', p.color);
      $('buzzAvatar').innerHTML = face(p);
      $('buzzName').textContent = p.name;
      const t = teamOf(p);
      $('buzzTeam').textContent = t ? `${t.icon} ${teamName(t)}` : '';
      $('buzzTeam').classList.toggle('hidden', !t);
      $('buzzHeard').textContent = '…';
    }
  } else ov.dataset.p = '';
  ov.classList.toggle('hidden', !on);
}

// ----- Fin
function renderFinal() {
  const sorted = [...S.players].sort((a, b) => b.score - a.score);
  const ranking = teamRanking();
  $('finalTitle').textContent = !ranking ? 'Et le gagnant est…' : ranking.length > 1 && ranking[0].score === ranking[1].score ? 'Égalité entre les équipes !' : 'Et l’équipe gagnante est…';
  $('final').classList.toggle('by-team', !!ranking);
  if (ranking) return renderTeamFinal(ranking);
  $('podium').innerHTML = sorted
    .slice(0, 3)
    .map(
      (p, i) => `<div class="pod p${i + 1}">
        <div class="avatar" style="--c:${p.color}">${face(p)}</div>
        <div class="nm">${esc(p.name)}</div><div class="pts">${p.score} ${Math.abs(p.score) > 1 ? 'pts' : 'pt'}</div>
        <div class="block">${i + 1}</div></div>`
    )
    .join('');
  renderAwards();
  const shown = s3 ? 12 : 3;
  $('finalRest').innerHTML = sorted
    .slice(shown)
    .map((p, i) => `<span>${i + 1 + shown}. ${faceInl(p)} ${esc(p.name)} — ${p.score} ${Math.abs(p.score) > 1 ? 'pts' : 'pt'}</span>`)
    .join('');
}
// Fin en équipes : le podium des équipes, et qui a rapporté quoi
function renderTeamFinal(ranking) {
  $('podium').innerHTML = ranking
    .slice(0, 3)
    .map((t, i) => {
      const best = [...S.players].filter((p) => p.team === t.index).sort((a, b) => b.score - a.score)[0];
      return `<div class="pod p${i + 1}">
        <div class="avatar" style="--c:${t.color}">${face(best)}</div>
        <div class="nm" style="color:${t.color}">${t.icon} ${teamName(t)}</div><div class="pts">${t.score} ${Math.abs(t.score) > 1 ? 'pts' : 'pt'}</div>
        <div class="block">${i + 1}</div></div>`;
    })
    .join('');
  renderAwards();
  $('finalRest').innerHTML = ranking
    .map((t) => {
      const list = [...S.players].filter((p) => p.team === t.index).sort((a, b) => b.score - a.score);
      return `<div class="fteam" style="--t:${t.color}"><b>${t.icon} ${teamName(t)} · ${t.score}</b><span>${list.map((p) => `${faceInl(p)} ${esc(p.name)} ${p.score}`).join(' &nbsp; ')}</span></div>`;
    })
    .join('');
}

// Trophées de la partie
function renderAwards() {
  const best = (key, better) => S.players.filter((p) => p[key] != null && p[key] > 0).sort((a, b) => better(a[key], b[key]))[0];
  const fast = best('fastest', (a, b) => a - b);
  const serie = best('bestStreak', (a, b) => b - a);
  const good = best('good', (a, b) => b - a);
  const list = [
    fast && ['⚡', 'Le plus rapide', fast, `${(fast.fastest / 1000).toFixed(1).replace('.', ',')} s`],
    serie && serie.bestStreak >= 2 && ['🔥', 'La plus belle série', serie, `${serie.bestStreak} d’affilée`],
    good && ['🎯', 'Le plus de bonnes réponses', good, `${good.good}`],
  ].filter(Boolean);
  $('awards').innerHTML = list
    .map(([icon, label, p, value], i) => `<div class="award" style="--d:${2.5 + i * 0.7}s;--c:${p.color}"><b>${icon}</b><div><small>${label}</small>${faceInl(p)} ${esc(p.name)} <em>${value}</em></div></div>`)
    .join('');
}

// Corriger un score à la main (clic sur les points)
for (const id of ['scores', 'interScores']) {
  $(id).addEventListener('click', (e) => {
    const pts = e.target.closest('.pts');
    if (!pts || pts.closest('.sc.team')) return; // le score d'équipe se calcule : on corrige les joueurs
    const pid = pts.closest('.sc').dataset.id;
    const p = player(pid);
    const v = prompt(`Score de ${p.name} :`, p.score);
    if (v !== null && v.trim() !== '' && !isNaN(Number(v))) socket.emit('host:score', pid, Number(v));
  });
}
$('againBtn').onclick = () => {
  ensureAudioCtx();
  socket.emit('host:start');
};
$('lobbyBtn').onclick = () => socket.emit('host:lobby');

// ---------------------------------------------------------------- Effets
// Émoji lancé depuis un téléphone : il monte sur l'écran avec le prénom
function floatReaction(e) {
  const box = $('reactions');
  if (box.children.length > 40) return;
  const p = player(e.playerId);
  const el = document.createElement('div');
  el.className = 'react';
  el.style.left = `${6 + Math.random() * 82}%`;
  el.style.setProperty('--x', `${(Math.random() - 0.5) * 10}vw`);
  el.style.setProperty('--c', p.color);
  el.innerHTML = `<b>${esc(e.emoji)}</b><span>${esc(p.name)}</span>`;
  el.onanimationend = () => el.remove();
  box.appendChild(el);
}

function onFx(e) {
  if (!S) return;
  switch (e.type) {
    case 'react':
      floatReaction(e);
      break;
    case 'buzz':
      SFX.buzz();
      break;
    case 'interim':
      $('buzzHeard').textContent = e.text || '…';
      break;
    case 'wrong': {
      SFX.wrong();
      const p = player(e.playerId);
      $('wrongText').innerHTML = `${faceInl(p)} ${esc(p.name)}${e.heard ? ` : « ${esc(e.heard)} »` : ' : pas de réponse'}${e.penalty ? ` <span style="color:var(--red)">−${e.penalty}</span>` : ''}`;
      const w = $('wrongOverlay');
      w.classList.remove('hidden');
      w.style.animation = 'none';
      void w.offsetWidth;
      w.style.animation = '';
      clearTimeout(w._t);
      w._t = setTimeout(() => w.classList.add('hidden'), 1800);
      document.body.classList.add('shake');
      setTimeout(() => document.body.classList.remove('shake'), 600);
      if (s3) s3.kick();
      showOverride(p, e.heard);
      break;
    }
    case 'hint':
      SFX.hint();
      toast('💡 Indice : les propositions sont affichées !');
      break;
    case 'found':
      SFX.found();
      toast(`${faceInl(player(e.playerId))} ${esc(player(e.playerId).name)} a trouvé !`);
      break;
    case 'answered':
      SFX.tick();
      break;
    case 'open':
      SFX.go();
      break;
    case 'correct':
      if (s3) {
        SFX.correct(); // la suite est dans reveal3D
        break;
      }
      // Plusieurs bonnes réponses au QCM : le classement de rapidité, sinon le gagnant en grand
      if (S.manche && S.manche.mode === 'qcm' && S.settings.rules.qcmScoring !== 'first') {
        setTimeout(() => (S.round && S.round.reveal && S.round.reveal.results.length > 1 ? showRanks() : (SFX.correct(), showHero())), 50);
        break;
      }
      SFX.correct();
      setTimeout(showHero, 50);
      break;
    case 'nobody':
      SFX.nobody();
      break;
    case 'final':
      if (s3) break;
      setTimeout(() => {
        SFX.fanfare();
        confetti(400);
      }, 1300);
      break;
  }
}

// Le gagnant (le plus rapide) en énorme
let heroTimer;
function showHero() {
  const r = S.round;
  if (!r || !r.reveal || !r.reveal.results.length) return;
  const best = r.reveal.results[0];
  const p = player(best.playerId);
  const h = $('winnerHero');
  h.style.setProperty('--c', p.color);
  $('heroAvatar').style.setProperty('--c', p.color);
  $('heroAvatar').innerHTML = face(p);
  $('heroName').textContent = p.name;
  $('heroPts').textContent = `+${best.points}`;
  $('heroTime').textContent = best.time != null ? `en ${(best.time / 1000).toFixed(1).replace('.', ',')} s` : '';
  $('heroSong').textContent = `${r.reveal.title} — ${r.reveal.artist}`;
  h.classList.remove('hidden', 'out');
  confetti(260);
  clearTimeout(heroTimer);
  heroTimer = setTimeout(() => {
    h.classList.add('out');
    heroTimer = setTimeout(() => h.classList.add('hidden'), 500);
  }, 4200);
}
// Tous ceux qui ont trouvé, du moins rapide au plus rapide, qui arrive en dernier avec sa couronne
let rankTimers = [];
function showRanks(seconds) {
  const r = S.round;
  const res = r.reveal.results;
  const n = res.length;
  const stay = seconds ? Math.max(1500, seconds * 1000 - Math.min(450, 2600 / n) * n - 300) : 4200;
  const gap = Math.min(450, 2600 / n);
  const slowest = Math.max(...res.map((x) => x.time), 1);
  const sec = (t) => (t / 1000).toFixed(1).replace('.', ',');
  const box = $('rankShow');
  box.style.setProperty('--c', player(res[0].playerId).color);
  $('rankHead').innerHTML = `${r.reveal.cover ? `<img src="${esc(r.reveal.cover)}" alt="">` : ''}<div><b>${esc(r.reveal.title)}</b><span>${esc(r.reveal.artist)}</span></div>`;
  $('rankTitle').textContent = n > 1 ? `${n} bonnes réponses !` : 'Bonne réponse !';
  const list = $('rankList');
  list.style.setProperty('--rows', n > 14 ? Math.ceil(n / 3) : n > 7 ? Math.ceil(n / 2) : n);
  list.classList.toggle('dense', n > 7);
  list.innerHTML = res
    .map((x, i) => {
      const p = player(x.playerId);
      return `<div class="rk ${i === 0 ? 'first' : ''}" style="--c:${p.color};--d:${((n - 1 - i) * gap) / 1000}s;--w:${100 - 65 * (x.time / slowest)}%">
        <span class="rk-n">${['🥇', '🥈', '🥉'][i] || i + 1}</span><span class="avatar" style="--c:${p.color}">${face(p)}</span>
        <span class="rk-name">${esc(p.name)}<i></i></span><span class="rk-time">${sec(x.time)} s</span><em>+${x.points}</em></div>`;
    })
    .join('');
  box.classList.remove('hidden', 'out');
  rankTimers.forEach(clearTimeout);
  rankTimers = res.map((_, i) => setTimeout(() => SFX.step(i, n), i * gap));
  rankTimers.push(
    setTimeout(() => {
      SFX.correct();
      confetti(260);
    }, (n - 1) * gap + 250),
    setTimeout(() => box.classList.add('out'), n * gap + stay),
    setTimeout(() => box.classList.add('hidden'), n * gap + stay + 500)
  );
}
function hideHero() {
  rankTimers.forEach(clearTimeout);
  $('rankShow').classList.add('hidden');
  clearTimeout(heroTimer);
  $('winnerHero').classList.add('hidden');
}

function showOverride(p, heard) {
  if (!S.manche || S.manche.mode !== 'buzzer') return;
  $('overrideText').innerHTML = `Refusé pour ${faceInl(p)} <b>${esc(p.name)}</b> ?`;
  $('override').classList.remove('hidden');
  clearTimeout(overrideTimer);
  overrideTimer = setTimeout(hideOverride, 9500);
}
function hideOverride() {
  $('override').classList.add('hidden');
}
$('overrideBtn').onclick = () => {
  socket.emit('host:judge', true);
  hideOverride();
};

let toastTimer;
function toast(html) {
  const t = $('toast');
  t.innerHTML = html;
  t.classList.remove('hidden');
  t.style.animation = 'none';
  void t.offsetWidth;
  t.style.animation = '';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add('hidden'), 2600);
}

// ---------------------------------------------------------------- Clavier
let escDown = 0;
document.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT') return;
  const k = e.key.toLowerCase();
  if (k === 'f') fullscreen();
  else if (k === ' ' && S && S.phase !== 'lobby' && S.phase !== 'final' && $('rulesModal').classList.contains('hidden')) {
    e.preventDefault();
    if (!e.repeat) socket.emit('host:skip');
  } else if (k === 'v' && S && S.phase === 'answering') socket.emit('host:judge', true);
  else if (k === 'x' && S && S.phase === 'answering') socket.emit('host:judge', false);
  else if (k === 'a' && !$('override').classList.contains('hidden')) $('overrideBtn').click();
  else if (k === 'p' && !e.repeat && S && S.phase !== 'lobby' && S.phase !== 'final') socket.emit(!S.paused && (S.phase === 'reveal' || S.phase === 'intermission') ? 'host:hold' : 'host:togglePause');
  else if (k === 'escape' && !e.repeat) escDown = Date.now();
});
document.addEventListener('keyup', (e) => {
  if (e.key === 'Escape' && escDown && Date.now() - escDown > 800 && S && S.phase !== 'lobby') socket.emit('host:lobby');
  escDown = 0;
});

// ---------------------------------------------------------------- Animation (minuteur, visualiseur)
const viz = $('viz');
const vctx = viz.getContext('2d');
let lastCount = null;

function frame() {
  requestAnimationFrame(frame);
  if (S && S.phase === 'intermission') {
    const left = S.intermissionRemaining;
    $('interCount').textContent = left == null || S.paused ? '⏸ En pause' : `Ça commence dans ${Math.max(1, Math.ceil((left - (performance.now() - receivedAt)) / 1000))} s…`;
  }
  // Fin de partie : il n'y a plus de chanson, mais l'escalier en 3D continue de bouger
  if (S && !S.round && s3 && document.body.classList.contains('three')) s3.tick(performance.now(), null, null);
  if (!S || !S.round) return;
  const r = S.round;
  const dt = S.paused ? 0 : performance.now() - receivedAt;

  // Minuteur
  const elapsed = Math.min(r.duration, r.elapsed + (r.running && S.phase === 'playing' ? dt : 0));
  const wait = r.wait || 0;
  const locked = r.open === false && S.phase === 'playing';
  const remain = Math.max(0, Math.ceil(((locked ? wait : r.duration) - elapsed) / 1000));
  $('timerText').textContent = ['loading', 'countdown'].includes(S.phase) ? Math.ceil((r.duration - wait) / 1000) : locked ? `🔒 ${remain}` : remain;
  const bar = $('timerBar');
  bar.style.strokeDashoffset = String(289 * (locked ? 1 - elapsed / wait : Math.max(0, elapsed - wait) / (r.duration - wait)));
  bar.classList.toggle('late', r.duration - elapsed < 8000);

  // Compte à rebours
  if (S.phase === 'countdown') {
    const n = Math.max(1, Math.ceil((r.phaseRemaining - dt) / 1000));
    if (n !== lastCount) {
      lastCount = n;
      $('countNum').textContent = n;
      SFX.tick();
    }
  } else if (lastCount !== null) {
    if (S.phase === 'playing' && r.open !== false) SFX.go();
    lastCount = null;
  }

  // Barre de réponse (buzz)
  if (S.phase === 'answering') $('answerBar').style.width = `${Math.max(0, (r.answerRemaining - dt) / (r.answerTime / 100))}%`;

  // Barre « chanson suivante »
  const nb = $('nextBar');
  if (nb && S.phase === 'reveal') {
    nb.style.width = r.phaseRemaining == null ? '100%' : `${100 - Math.max(0, (r.phaseRemaining - dt) / (S.settings.rules.revealTime * 10))}%`;
  }

  if (!s3) return drawViz();
  if (!document.body.classList.contains('three')) return;
  if (analyser) analyser.getByteFrequencyData(freqData);
  s3.tick(performance.now(), {
    text: ['loading', 'countdown', 'playing'].includes(S.phase) ? $('timerText').textContent : '',
    gone: locked ? elapsed / wait : Math.max(0, elapsed - wait) / (r.duration - wait),
    hint: r.hintAt ? (r.hintAt - wait) / (r.duration - wait) : 0,
    late: S.phase === 'playing' && !locked && r.duration - elapsed < 8000,
    locked,
    playing: S.phase === 'playing' && r.running,
  }, analyser ? freqData : null);
}

function drawViz() {
  const w = viz.width;
  const h = viz.height;
  vctx.clearRect(0, 0, w, h);
  if (S.phase === 'reveal' && !audio) return;
  const cx = w / 2;
  const cy = h / 2;
  const r0 = w * 0.39 * 0.82;
  const n = 96;
  const t = performance.now() / 1000;
  if (analyser) analyser.getByteFrequencyData(freqData);
  for (let i = 0; i < n; i++) {
    const idx = Math.floor((i < n / 2 ? i : n - i) * 1.6) + 2;
    let v = analyser ? freqData[idx] / 255 : 0;
    v = Math.max(v, 0.04 + 0.03 * Math.sin(t * 2 + i * 0.4));
    const a = (i / n) * Math.PI * 2 - Math.PI / 2;
    const len = 12 + v * w * 0.11;
    const x1 = cx + Math.cos(a) * (r0 + 14);
    const y1 = cy + Math.sin(a) * (r0 + 14);
    const x2 = cx + Math.cos(a) * (r0 + 14 + len);
    const y2 = cy + Math.sin(a) * (r0 + 14 + len);
    const hue = 330 + (i / n) * 200;
    vctx.strokeStyle = `hsla(${hue % 360}, 95%, 62%, ${0.35 + v * 0.65})`;
    vctx.lineWidth = 6;
    vctx.lineCap = 'round';
    vctx.beginPath();
    vctx.moveTo(x1, y1);
    vctx.lineTo(x2, y2);
    vctx.stroke();
  }
}
requestAnimationFrame(frame);

// ---------------------------------------------------------------- Animations 3D (scene3d.js)
let s3 = null; // null : pas de 3D, on garde les animations à plat
let show3 = ''; // moment déjà lancé, pour ne pas le relancer à chaque état reçu
let timers3 = [];
let drop3 = null; // libère la carte graphique avant de recommencer
const later3 = (s, fn) => timers3.push(setTimeout(fn, s * 1000));
function stop3D() {
  timers3.forEach(clearTimeout);
  timers3 = [];
}
function start3D() {
  stop3D();
  s3 = null;
  show3 = '';
  document.body.classList.remove('three', 'cinema');
  // Nouvelle toile à chaque fois : une toile ne peut servir qu'une fois
  const old = $('scene');
  const cv = old.cloneNode();
  old.replaceWith(cv);
  if (drop3) drop3();
  $('tags').innerHTML = '';
  if (SCREEN.anim === 'off' || !window.Scene3D) return S && render(S);
  let mine = null;
  try {
    mine = Scene3D.create(cv, $('tags'), {
      level: SCREEN.anim === 'light' ? 0 : 2,
      calm: matchMedia('(prefers-reduced-motion: reduce)').matches,
      onOff: () => mine === s3 && setTimeout(no3D),
    });
  } catch (e) {
    console.warn('3D indisponible :', e.message);
  }
  s3 = mine;
  drop3 = mine && mine.free;
  if (S) render(S);
}
// L'écran est trop lent ou la 3D a planté : retour aux animations à plat, sans couper la partie
function no3D() {
  stop3D();
  s3 = null;
  show3 = '';
  document.body.classList.remove('three', 'cinema');
  if (S) render(S);
  if (S && S.phase === 'final') renderFinal();
}
const for3D = (p) => ({ ...p, photoUrl: p.photo ? photoUrl(p) : '' });

function render3D() {
  if (!s3) return;
  const phase = S.phase;
  const r = S.round;
  const on = phase === 'final' || (r && ['loading', 'countdown', 'playing', 'answering', 'reveal'].includes(phase));
  document.body.classList.toggle('three', !!on);
  s3.players(S.players.map(for3D));
  const key = !on ? '' : phase === 'final' ? 'final' : phase === 'answering' ? `buzz ${r.id} ${r.buzzer}` : phase === 'reveal' ? `reveal ${r.id}` : 'listen';
  if (key === show3) return;
  show3 = key;
  stop3D();
  document.body.classList.toggle('cinema', phase === 'answering' || phase === 'reveal');
  if (key === 'listen') s3.listen($('discWrap'));
  else if (phase === 'answering') s3.buzz(for3D(player(r.buzzer)));
  else if (phase === 'reveal') reveal3D(r.reveal);
  else if (phase === 'final') final3D();
}

// La réponse sur le disque, puis l'escalier de ceux qui ont trouvé, puis les détails jusqu'à la chanson suivante
function reveal3D(v) {
  const res = v.results;
  // Avec 20 s : 5 s de disque, 7 s de classement, puis 8 s de musique avec les détails
  const total = S.settings.rules.autoNext ? S.settings.rules.revealTime : 20;
  const first = Math.min(5, Math.max(3, total * 0.25));
  const room = Math.min(7, total - first - 2);
  s3.answer({
    title: v.title,
    artist: v.artist,
    meta: [v.year, v.peak && (v.peak === 1 ? 'N°1' : `n°${v.peak} en France`)].filter(Boolean).join(' · '),
    cover: v.cover,
    text: !res.length ? 'Personne n’a trouvé' : `${res.length > 1 ? 'Le plus rapide :' : 'Bonne réponse de'} ${player(res[0].playerId).name}`,
    party: res.length > 0,
  });
  const details = () => {
    document.body.classList.remove('cinema');
    s3.aside($('discWrap'));
  };
  // Classement de rapidité tout simple (l'escalier en 3D est gardé pour la fin de partie)
  if (!res.length || room < 2.5) return later3(first, details);
  later3(first, () => showRanks(room));
  later3(first + room + 0.3, details);
}
function sounds3D(lands) {
  lands.forEach((at, i) => later3(at, () => (i ? SFX.step(lands.length - 1 - i, lands.length) : SFX.correct())));
}
// Fin de partie : tous les joueurs sur l'escalier
function final3D() {
  const sorted = [...S.players].sort((a, b) => b.score - a.score);
  if (!sorted.length) return;
  const ranking = teamRanking();
  // En équipes, l'escalier classe les équipes : chacune a la tête de son meilleur joueur et sa couleur
  const steps = ranking
    ? ranking.map((t) => {
        const members = sorted.filter((p) => p.team === t.index);
        const best = for3D(members[0]);
        return { player: { ...best, id: `team-${t.index}-${best.id}`, name: teamName(t), color: t.color }, points: String(t.score), sub: members.map((p) => p.name).join(', ') };
      })
    : sorted.map((p) => ({ player: for3D(p), points: String(p.score), sub: '' }));
  const { lands } = s3.stairs(steps, { final: true, gesture: SCREEN.gesture === 'rude' });
  sounds3D([lands[0], ...lands.slice(1)]);
  later3(lands[0] + 0.3, () => SFX.fanfare());
}

// ---------------------------------------------------------------- Confettis
const cf = $('confetti');
const cctx = cf.getContext('2d');
let parts = [];
function confetti(count) {
  cf.width = innerWidth;
  cf.height = innerHeight;
  const colors = ['#ff3d81', '#22d3ee', '#a3e635', '#fbbf24', '#a78bfa', '#ffffff'];
  for (let i = 0; i < count; i++) {
    parts.push({
      x: innerWidth / 2 + (Math.random() - 0.5) * innerWidth * 0.3,
      y: innerHeight * 0.55,
      vx: (Math.random() - 0.5) * 22,
      vy: -Math.random() * 24 - 8,
      r: Math.random() * 360,
      vr: (Math.random() - 0.5) * 20,
      s: 6 + Math.random() * 8,
      c: colors[(Math.random() * colors.length) | 0],
      life: 0,
    });
  }
  if (parts.length === count) requestAnimationFrame(stepConfetti);
}
function stepConfetti() {
  cctx.clearRect(0, 0, cf.width, cf.height);
  parts = parts.filter((p) => p.y < cf.height + 40 && p.life < 400);
  for (const p of parts) {
    p.vy += 0.55;
    p.vx *= 0.99;
    p.x += p.vx;
    p.y += p.vy;
    p.r += p.vr;
    p.life++;
    cctx.save();
    cctx.translate(p.x, p.y);
    cctx.rotate((p.r * Math.PI) / 180);
    cctx.fillStyle = p.c;
    cctx.fillRect(-p.s / 2, -p.s / 4, p.s, p.s / 2);
    cctx.restore();
  }
  if (parts.length) requestAnimationFrame(stepConfetti);
  else cctx.clearRect(0, 0, cf.width, cf.height);
}

start3D();
