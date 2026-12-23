// Moteur de partie : un seul jeu par serveur (une soirée = une partie).
// Une partie = une suite de manches ; chaque manche a son mode, sa musique, son nombre de chansons.
const crypto = require('crypto');
const { judge, cleanTitle, shortTitle, shortArtist, baseNorm } = require('./match');
const deezer = require('./deezer');

const AVATARS = ['🦊', '🐼', '🐸', '🦁', '🐙', '🦄', '🐯', '🐨', '🐵', '🦉', '🐧', '🐝', '🦖', '🐬', '🦩', '🐲'];
const COLORS = ['#ff3d81', '#22d3ee', '#a3e635', '#fbbf24', '#a78bfa', '#fb7185', '#34d399', '#f97316', '#60a5fa', '#e879f9', '#facc15', '#2dd4bf'];

// Règles par défaut — toutes modifiables depuis l'écran principal.
// [valeur par défaut, min, max] ou [valeur par défaut, [choix possibles]]
// Barèmes : first = seul le premier marque et la chanson s'arrête ; same = tous ceux qui trouvent marquent pareil ;
// ladder = escalier : le 1er marque autant de points qu'il y a de joueurs, le dernier à bien répondre 1 point ;
// podium = 1er, 2e, 3e, suivants ; speed = plus on répond vite, plus on marque
const RULES = {
  buzzerScoring: ['same', ['same', 'speed']],
  buzzerSpeedMax: [10, 1, 100],
  buzzerSpeedMin: [1, 0, 100],
  qcmScoring: ['ladder', ['ladder', 'first', 'same', 'podium', 'speed']],
  qcmPts1: [5, 0, 100],
  qcmPts2: [3, 0, 100],
  qcmPts3: [2, 0, 100],
  qcmPtsOther: [1, 0, 100],
  qcmSpeedMax: [10, 1, 100],
  qcmSpeedMin: [1, 0, 100],
  typedScoring: ['same', ['first', 'same', 'podium', 'speed']],
  typedPts1: [5, 0, 100],
  typedPts2: [3, 0, 100],
  typedPts3: [2, 0, 100],
  typedPtsOther: [1, 0, 100],
  typedSpeedMax: [10, 1, 100],
  typedSpeedMin: [1, 0, 100],
  family: [true], // écarte les chansons aux paroles grossières
  tricky: [true], // démarre au passage le plus discret de l'extrait (Deezer ne donne pas l'intro)
  rap: ['few', ['none', 'few', 'all']], // few = 1 chanson sur 10 au maximum
  avoidRepeat: [true], // écarte les chansons déjà passées, même lors des parties précédentes
  buzzerBeforeHint: [3, -10, 50],
  buzzerAfterHint: [1, -10, 50],
  wrongPenalty: [0, 0, 50], // points retirés en cas de mauvaise réponse au buzzer
  lockAfterWrong: [true], // après une erreur, on ne peut plus buzzer sur cette chanson
  typedBeforeHint: [3, -10, 50],
  typedAfterHint: [1, -10, 50],
  typedMaxTries: [0, 0, 20], // 0 = illimité
  qcmCorrect: [1, -10, 50],
  qcmWrongPenalty: [0, 0, 50],
  hintEnabled: [true],
  hintDelay: [20, 3, 120], // s
  roundTime: [40, 10, 180], // s (buzzer & écrit)
  qcmTime: [20, 5, 120], // s
  qcmWait: [5, 0, 15], // s d'écoute et de lecture avant de pouvoir répondre
  answerTime: [15, 4, 60], // s pour répondre après un buzz
  autoNext: [true], // passer tout seul à la chanson suivante
  revealTime: [20, 3, 60], // s : la réponse, le classement de rapidité, puis la musique continue
  teamBalance: [true], // équipes de tailles différentes : les points de la plus petite sont remontés en proportion
};
const defaultRules = () => Object.fromEntries(Object.entries(RULES).map(([k, v]) => [k, v[0]]));

const COUNTDOWN = 3000;
const LOAD_TIMEOUT = 15000; // laisse le temps à une connexion lente de télécharger l'extrait
const TYPING_TIME = 20000; // micro en panne : le temps de taper la réponse
const REACTIONS = ['😂', '🔥', '👏', '😱', '❤️', '🙈'];
const MODES = ['buzzer', 'qcm', 'ecrit'];
const TEAMS = [
  { name: 'Rouge', color: '#ff4d6d', icon: '🔴' },
  { name: 'Bleue', color: '#38bdf8', icon: '🔵' },
  { name: 'Verte', color: '#4ade80', icon: '🟢' },
  { name: 'Jaune', color: '#facc15', icon: '🟡' },
];

const shuffle = (arr) => {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};
// Identifie une chanson quel que soit l'album : court, pour être gardé en mémoire par l'écran principal
const songKey = (t) => {
  if (!t.key) t.key = crypto.createHash('md5').update(`${baseNorm(cleanTitle(t.title))}|${baseNorm(t.artist)}`).digest('base64url').slice(0, 7);
  return t.key;
};
const MAX_PLAYED = 1500;
const sourceKey = (s) => `${s.type}:${String(s.value).toLowerCase()}`;

function newManche(from) {
  return {
    id: crypto.randomBytes(3).toString('hex'),
    mode: from ? from.mode : 'buzzer',
    target: from ? from.target : 'any',
    rounds: from ? from.rounds : 10,
    choices: from ? from.choices : 5,
    source: from ? { ...from.source } : { type: 'top50', value: '1950-2100-50', label: 'Toutes les époques' },
  };
}

class Game {
  constructor(emit) {
    this.emit = emit;
    this.players = new Map();
    this.settings = { manches: [newManche()], rules: defaultRules(), teams: 0 }; // teams : 0 = chacun pour soi
    this.queue = []; // tirage au sort en cours : qui reste à tirer, et pour quelle équipe
    this.sources = new Map(); // clé -> { status, tracks, name, picture, count, error, label }
    this.phase = 'lobby';
    this.schedule = []; // [{ manche, track }]
    this.roundIndex = -1;
    this.mancheIndex = -1;
    this.round = null;
    this.played = new Set(); // chansons déjà passées, de la plus ancienne à la plus récente
    this.audioCache = new Map();
    this.paused = ''; // '' : en cours, 'host' : pause demandée, 'screen' : le grand écran a disparu
    this.pausedAt = 0;
    this.incoming = new Map(); // playlists Deezer envoyées par le grand écran, en plusieurs morceaux
    this.timer = setInterval(() => this.tick(), 150);
    this.ensureSource(this.settings.manches[0].source);
  }

  destroy() {
    clearInterval(this.timer);
    this.audioCache.clear();
  }

  get rules() {
    return this.settings.rules;
  }
  get manche() {
    return this.settings.manches[Math.max(0, this.mancheIndex)] || this.settings.manches[0];
  }

  // ---------- Sources musicales (une par manche, mises en cache) ----------
  async ensureSource(src, force) {
    const key = sourceKey(src);
    const cur = this.sources.get(key);
    if (cur && !force && cur.status !== 'error') return;
    // On oublie les musiques qui ne servent plus à aucune manche
    const inUse = new Set(this.settings.manches.map((m) => sourceKey(m.source)));
    for (const k of this.sources.keys()) if (!inUse.has(k)) this.sources.delete(k);
    this.sources.set(key, { status: 'loading', label: src.label || src.value });
    this.broadcast();
    try {
      const res = await deezer.loadSource(src);
      if (res.tracks.length < 6) throw new Error('Playlist trop courte (il faut au moins 6 titres avec extrait)');
      this.sources.set(key, { status: 'ready', label: src.label || res.name, name: res.name, picture: res.picture, count: res.tracks.length, tracks: res.tracks });
    } catch (e) {
      this.sources.set(key, { status: 'error', label: src.label || src.value, error: e.message });
    }
    this.broadcast();
  }

  // Deezer refuse parfois le serveur du site : le grand écran va alors chercher la playlist lui-même
  // et l'envoie ici par petits paquets
  feedSource(msg) {
    if (!msg || !['link', 'search'].includes(msg.type)) return { ok: false };
    const manche = this.settings.manches.find((m) => m.source.type === msg.type && m.source.value === msg.value);
    if (!manche) return { ok: false };
    const key = sourceKey(manche.source);
    const cur = this.sources.get(key);
    let box = this.incoming.get(key);
    if (msg.first) {
      if (!cur || cur.status !== 'error') return { ok: false };
      box = [];
      this.incoming.set(key, box);
      this.sources.set(key, { status: 'loading', label: manche.source.label });
    }
    if (!box) return { ok: false };
    if (msg.error) {
      this.incoming.delete(key);
      this.sources.set(key, { status: 'error', label: manche.source.label, error: String(msg.error).slice(0, 160) });
    } else {
      if (Array.isArray(msg.tracks) && box.length < 1200) box.push(...msg.tracks.slice(0, 40));
      if (msg.done) {
        this.incoming.delete(key);
        const tracks = deezer.fromHost(box);
        const name = String(msg.name || manche.source.label).slice(0, 80);
        if (tracks.length < 6) this.sources.set(key, { status: 'error', label: manche.source.label, error: 'Playlist trop courte (il faut au moins 6 titres avec extrait)' });
        else this.sources.set(key, { status: 'ready', label: manche.source.label, name, picture: deezer.safeImage(msg.picture), count: tracks.length, tracks });
      }
    }
    if (msg.first || msg.done || msg.error) this.broadcast();
    return { ok: true };
  }

  sourceInfo(src) {
    const s = this.sources.get(sourceKey(src)) || { status: 'idle' };
    const { tracks, pool: _pool, poolKey, ...pub } = s;
    if (tracks) {
      const pool = this.poolFor({ source: src });
      pub.count = pool.length;
      if (!this.round && this.rules.avoidRepeat) pub.fresh = pool.reduce((n, t) => n + !this.played.has(songKey(t)), 0);
    }
    return pub;
  }

  poolFor(manche) {
    const s = this.sources.get(sourceKey(manche.source));
    if (!s || !s.tracks) return [];
    const { family, rap } = this.rules;
    const k = `${family}|${rap}`;
    if (s.poolKey !== k) {
      s.poolKey = k;
      s.pool = s.tracks.filter((t) => !(family && t.explicit) && !(rap === 'none' && t.rap));
    }
    return s.pool;
  }

  // Chansons déjà passées : l'écran principal les garde en mémoire d'une soirée à l'autre
  setPlayed(list) {
    if (!Array.isArray(list)) return;
    this.played = new Set([...list.filter((k) => typeof k === 'string' && k.length <= 8).slice(-MAX_PLAYED), ...this.played]);
    this.broadcast();
  }
  forgetPlayed() {
    this.played.clear();
    this.broadcast();
  }
  markPlayed(track) {
    const k = songKey(track);
    this.played.delete(k);
    this.played.add(k);
    if (this.played.size > MAX_PLAYED) this.played.delete(this.played.values().next().value);
  }

  // ---------- Joueurs ----------
  join(socketId, { name, playerId, token }) {
    name = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 16);
    let p = playerId && this.players.get(playerId);
    if (p && p.token !== token) p = null;
    // Même prénom qu'un joueur déconnecté (autre téléphone, autre navigateur) : il reprend sa place et ses points
    if (!p && name) {
      p = [...this.players.values()].find((x) => !x.connected && x.name.toLowerCase() === name.toLowerCase()) || null;
      if (p) p.token = crypto.randomBytes(16).toString('hex');
    }
    if (p) {
      p.socketId = socketId;
      p.connected = true;
      if (name) p.name = this.freeName(name, p);
    } else {
      if (!name) return { error: 'Choisis un prénom' };
      if (this.players.size >= 60) return { error: 'La partie est pleine' };
      const used = new Set([...this.players.values()].map((x) => x.avatar));
      const idx = this.players.size;
      p = {
        id: crypto.randomBytes(6).toString('hex'),
        token: crypto.randomBytes(16).toString('hex'),
        name: this.freeName(name),
        ...this.freshStats(),
        avatar: AVATARS.find((a) => !used.has(a)) || AVATARS[idx % AVATARS.length],
        color: COLORS[idx % COLORS.length],
        score: 0,
        connected: true,
        socketId,
      };
      this.players.set(p.id, p);
    }
    this.placeInTeam(p);
    this.broadcast();
    return { playerId: p.id, token: p.token, name: p.name };
  }

  // Deux « Papa » à table : le second devient « Papa 2 »
  freeName(name, self) {
    const taken = new Set([...this.players.values()].filter((x) => x !== self).map((x) => x.name.toLowerCase()));
    let out = name;
    for (let i = 2; taken.has(out.toLowerCase()); i++) out = `${name.slice(0, 13).trim()} ${i}`;
    return out;
  }

  // Petites statistiques de la partie, pour les séries et les trophées de la fin
  freshStats() {
    return { good: 0, streak: 0, bestStreak: 0, fastest: null };
  }

  // Émoji envoyé depuis un téléphone, affiché sur le grand écran
  react(playerId, emoji) {
    const p = this.players.get(playerId);
    if (!p || !REACTIONS.includes(emoji) || Date.now() - (p.reactedAt || 0) < 700) return { ok: false };
    p.reactedAt = Date.now();
    this.emit.fx({ type: 'react', playerId, emoji });
    return { ok: true };
  }

  // Essai du micro fait sur le téléphone : 'ok', 'skip' (tapera), 'none' (pas de micro possible), '' (pas encore)
  setMic(playerId, state) {
    const p = this.players.get(playerId);
    if (!p) return { ok: false };
    const v = ['ok', 'skip', 'none'].includes(state) ? state : '';
    if (p.mic !== v) {
      p.mic = v;
      this.broadcast();
    }
    return { ok: true };
  }

  // Photo du joueur (JPEG en data URL, petite) : gardée en mémoire seulement, le temps de la partie
  setPhoto(playerId, data) {
    const p = this.players.get(playerId);
    if (!p) return { ok: false };
    if (!data) {
      p.photo = null;
    } else {
      const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/]+=*)$/.exec(String(data));
      if (!m || m[1].length > 16000) return { ok: false, error: 'Photo trop grande' };
      const buf = Buffer.from(m[1], 'base64');
      if (buf[0] !== 0xff || buf[1] !== 0xd8) return { ok: false, error: 'Photo illisible' };
      if (p.photo && p.photo.equals(buf)) return { ok: true };
      p.photo = buf;
    }
    p.photoV = (p.photoV || 0) + 1;
    this.broadcast();
    return { ok: true };
  }

  photoOf(playerId, v) {
    const p = this.players.get(playerId);
    return p && p.photo && String(p.photoV) === String(v) ? p.photo : null;
  }

  disconnect(socketId) {
    for (const p of this.players.values()) {
      if (p.socketId === socketId) {
        p.connected = false;
        this.broadcast();
        this.checkAllDone();
      }
    }
  }

  kick(id) {
    this.players.delete(id);
    this.queue = this.queue.filter((x) => x.id !== id);
    const r = this.round;
    if (r) {
      r.picks.delete(id);
      r.found.delete(id);
      // Retiré alors qu'il avait la parole : la musique reprend
      if (this.phase === 'answering' && r.buzzer === id) {
        r.buzzer = null;
        this.phase = 'playing';
        if (!this.paused) this.resume();
      }
    }
    this.broadcast();
    this.checkAllDone();
  }

  setScore(id, score) {
    const p = this.players.get(id);
    if (p && Number.isFinite(Number(score))) {
      p.score = Math.round(Number(score));
      this.broadcast();
    }
  }

  connectedPlayers() {
    return [...this.players.values()].filter((p) => p.connected);
  }

  // ---------- Réglages ----------
  editable() {
    return this.phase === 'lobby' || this.phase === 'final';
  }

  // ---------- Équipes (tirées au sort, pour que personne n'ait à choisir) ----------
  setTeams(n) {
    if (!this.editable() || ![0, 2, 3, 4].includes(n) || n === this.settings.teams) return;
    this.settings.teams = n;
    this.clearDraw();
    this.broadcast();
  }

  clearDraw() {
    this.queue = [];
    for (const p of this.players.values()) p.team = null;
  }

  // Le hasard est tiré ici : la roue du grand écran ne fait que le montrer, joueur après joueur
  drawTeams() {
    const n = this.settings.teams;
    if (!this.editable() || !n) return { ok: false };
    const list = shuffle(this.connectedPlayers());
    if (list.length < n) return { error: `Il faut au moins ${n} joueurs pour faire ${n} équipes` };
    this.clearDraw();
    const order = shuffle([...Array(n).keys()]); // l'équipe qui a un joueur de plus est aussi au hasard
    this.queue = list.map((p, i) => ({ id: p.id, team: order[i % n] }));
    this.broadcast();
    return { ok: true };
  }

  // id : le joueur sur lequel la roue vient de s'arrêter
  drawNext(id) {
    const next = this.queue[0];
    if (!next || next.id !== id) return { ok: false };
    this.queue.shift();
    const p = this.players.get(id);
    if (p) p.team = next.team;
    this.broadcast();
    return { ok: true };
  }

  drawAll() {
    for (const x of this.queue) {
      const p = this.players.get(x.id);
      if (p) p.team = x.team;
    }
    this.queue = [];
    this.broadcast();
  }

  drawn() {
    return !!this.settings.teams && [...this.players.values()].some((p) => p.team != null);
  }

  // Arrivé après le tirage (ou absent à ce moment-là) : il rejoint l'équipe la moins nombreuse
  placeInTeam(p) {
    if (!this.settings.teams || (!this.drawn() && !this.queue.length)) return;
    if (p.team != null || this.queue.some((x) => x.id === p.id)) return;
    const size = Array(this.settings.teams).fill(0);
    for (const x of this.players.values()) if (x.team != null) size[x.team]++;
    for (const x of this.queue) size[x.team]++;
    const min = Math.min(...size);
    const team = shuffle(size.map((s, i) => [s, i]).filter(([s]) => s === min))[0][1];
    if (this.queue.length) this.queue.push({ id: p.id, team });
    else p.team = team;
  }

  teamsState() {
    const n = this.settings.teams;
    if (!n) return null;
    const players = [...this.players.values()];
    const list = TEAMS.slice(0, n).map((t, index) => {
      const members = players.filter((p) => p.team === index);
      return { index, ...t, members: members.map((p) => p.id), raw: members.reduce((s, p) => s + p.score, 0) };
    });
    const biggest = Math.max(1, ...list.map((t) => t.members.length));
    for (const t of list) t.score = this.rules.teamBalance && t.members.length ? Math.round((t.raw * biggest) / t.members.length) : t.raw;
    return {
      count: n,
      drawing: this.queue.length > 0,
      ready: !this.queue.length && this.drawn(),
      next: this.queue[0] || null,
      waiting: this.queue.map((x) => x.id).sort(),
      uneven: list.some((t) => t.members.length && t.members.length !== biggest),
      list,
    };
  }

  // Après une erreur : en équipe, toute l'équipe attend la chanson suivante (sinon chacun tente à son tour)
  mates(playerId) {
    const p = this.players.get(playerId);
    if (!this.settings.teams || !p || p.team == null) return [playerId];
    return [...this.players.values()].filter((x) => x.team === p.team).map((x) => x.id);
  }
  lockOut(playerId) {
    for (const id of this.mates(playerId)) this.round.locked.add(id);
  }

  updateManche(index, patch) {
    if (!this.editable()) return;
    const m = this.settings.manches[index];
    if (!m || !patch) return;
    if (MODES.includes(patch.mode)) m.mode = patch.mode;
    if (['title', 'artist', 'any'].includes(patch.target)) m.target = patch.target;
    if (patch.rounds !== undefined) m.rounds = Math.max(1, Math.min(100, Math.round(Number(patch.rounds) || 1)));
    if (patch.choices !== undefined) m.choices = Math.max(2, Math.min(6, Math.round(Number(patch.choices) || 4)));
    if (patch.source && patch.source.value !== undefined && ['search', 'chart', 'link', 'top50', 'theme'].includes(patch.source.type)) {
      m.source = { type: patch.source.type, value: String(patch.source.value).slice(0, 300), label: String(patch.source.label || patch.source.value).slice(0, 60) };
      this.ensureSource(m.source, true);
    }
    this.broadcast();
  }

  addManche() {
    if (!this.editable() || this.settings.manches.length >= 12) return;
    const last = this.settings.manches[this.settings.manches.length - 1];
    this.settings.manches.push(newManche(last));
    this.broadcast();
  }

  removeManche(index) {
    if (!this.editable() || this.settings.manches.length <= 1) return;
    this.settings.manches.splice(index, 1);
    this.broadcast();
  }

  moveManche(index, dir) {
    if (!this.editable()) return;
    const ms = this.settings.manches;
    const j = index + dir;
    if (!ms[index] || !ms[j]) return;
    [ms[index], ms[j]] = [ms[j], ms[index]];
    this.broadcast();
  }

  updateRules(patch) {
    if (!this.editable() || !patch) return;
    for (const [k, v] of Object.entries(patch)) {
      const spec = RULES[k];
      if (!spec) continue;
      if (Array.isArray(spec[1])) {
        if (spec[1].includes(v)) this.rules[k] = v;
      } else if (typeof spec[0] === 'boolean') this.rules[k] = !!v;
      else {
        const n = Math.round(Number(v));
        if (Number.isFinite(n)) this.rules[k] = Math.max(spec[1], Math.min(spec[2], n));
      }
    }
    this.broadcast();
  }

  resetRules() {
    if (!this.editable()) return;
    this.settings.rules = defaultRules();
    this.broadcast();
  }

  // ---------- Déroulé ----------
  start() {
    const ms = this.settings.manches;
    for (let i = 0; i < ms.length; i++) {
      const info = this.sourceInfo(ms[i].source);
      if (info.status !== 'ready') return { error: `La musique de la manche ${i + 1} n’est pas prête` };
    }
    if (!this.connectedPlayers().length) return { error: 'Personne n’a rejoint la partie' };
    if (this.settings.teams) {
      if (!this.drawn()) return { error: 'Tirez d’abord les équipes au sort' };
      this.drawAll();
      for (const p of this.players.values()) this.placeInTeam(p);
    }
    for (const p of this.players.values()) Object.assign(p, { score: 0 }, this.freshStats());
    this.paused = '';
    // Programme : jamais deux fois la même chanson dans la soirée
    const used = new Set();
    this.schedule = [];
    ms.forEach((m, mi) => {
      for (const t of this.drawTracks(m, used)) this.schedule.push({ manche: mi, track: t });
    });
    if (!this.schedule.length) return { error: 'Aucune chanson avec ces réglages' };
    this.audioCache.clear();
    this.roundIndex = -1;
    this.mancheIndex = -1;
    this.nextRound();
    return { ok: true };
  }

  // Ordre de passage : d'abord les chansons jamais entendues, puis celles entendues il y a le plus longtemps
  ordered(pool) {
    const all = shuffle(pool);
    if (!this.rules.avoidRepeat) return all;
    const rank = new Map([...this.played].map((k, i) => [k, i + 1]));
    return all.map((t) => [rank.get(songKey(t)) || 0, t]).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
  }

  // used : chansons, titres, films et artistes déjà au programme de la partie
  drawTracks(m, used) {
    const groupOf = ['top50', 'theme'].includes(m.source.type) && m.source.value.includes(',') ? (t) => t.theme || Math.floor(t.year / 10) : () => 0;
    const marks = (t) => [`k${songKey(t)}`, `t${baseNorm(cleanTitle(t.title))}`];
    const soft = (t) => (t.work ? `w${t.work}` : `a${baseNorm(t.artist)}`);
    // Si plusieurs décennies ou thèmes sont choisis, chacun a droit à la même part
    const groups = new Map();
    for (const t of this.ordered(this.poolFor(m))) {
      if (!groups.has(groupOf(t))) groups.set(groupOf(t), []);
      groups.get(groupOf(t)).push(t);
    }
    let rapLeft = this.rules.rap === 'few' ? Math.ceil(m.rounds / 10) : Infinity;
    const out = [];
    // D'abord du jamais entendu (un seul titre par artiste ou par film si possible), puis on complète si la liste est trop courte
    const fresh = (t) => !this.rules.avoidRepeat || !this.played.has(songKey(t));
    for (const [onlyFresh, strict] of [[true, true], [true, false], [false, true], [false, false]]) {
      const queues = new Map([...groups].map(([g, list]) => [g, list.slice()]));
      while (out.length < m.rounds && queues.size) {
        for (const g of shuffle([...queues.keys()])) {
          if (out.length >= m.rounds) break;
          const q = queues.get(g);
          const i = q.findIndex((t) => !(onlyFresh && !fresh(t)) && !(t.rap && rapLeft <= 0) && !marks(t).some((x) => used.has(x)) && !(strict && used.has(soft(t))));
          if (i < 0) {
            queues.delete(g);
            continue;
          }
          const t = q[i];
          q.splice(0, i + 1);
          if (t.rap) rapLeft--;
          [...marks(t), soft(t)].forEach((x) => used.add(x));
          out.push(t);
        }
      }
    }
    return shuffle(out);
  }

  backToLobby() {
    this.phase = 'lobby';
    this.round = null;
    this.roundIndex = -1;
    this.mancheIndex = -1;
    this.paused = '';
    for (const p of this.players.values()) Object.assign(p, { score: 0 }, this.freshStats());
    this.broadcast();
  }

  nextRound() {
    this.roundIndex++;
    const item = this.schedule[this.roundIndex];
    if (!item) {
      this.phase = 'final';
      this.round = null;
      this.broadcast();
      this.emit.fx({ type: 'final' });
      return;
    }
    // Nouvelle manche : écran de présentation
    if (item.manche !== this.mancheIndex) {
      this.mancheIndex = item.manche;
      this.round = null;
      this.phase = 'intermission';
      this.intermissionEndsAt = Date.now() + 7000;
      this.roundIndex--; // la chanson sera jouée après la présentation
      this.broadcast();
      return;
    }
    const m = this.manche;
    const track = item.track;
    const mancheRounds = this.schedule.filter((x) => x.manche === item.manche);
    this.round = {
      id: crypto.randomBytes(4).toString('hex'),
      track,
      number: mancheRounds.indexOf(item) + 1,
      total: mancheRounds.length,
      choices: this.makeChoices(track, m),
      hintShown: m.mode === 'qcm',
      open: !(m.mode === 'qcm' && this.rules.qcmWait), // QCM : réponses encore bloquées au début
      acc: 0,
      runningSince: null,
      buzzer: null,
      answerDeadline: 0,
      locked: new Set(),
      tries: new Map(),
      found: new Map(),
      picks: new Map(),
      results: [],
      penalties: [],
      lastWrong: null,
      phaseEndsAt: Date.now() + LOAD_TIMEOUT,
    };
    this.phase = 'loading';
    // Le serveur ne garde que la chanson en cours, s'il a dû la télécharger en secours
    for (const id of this.audioCache.keys()) if (id !== track.id) this.audioCache.delete(id);
    this.broadcast();
  }

  // Chansons rangées de la plus proche à la plus éloignée dans le temps (avec un peu de hasard)
  byEra(list, year, spread) {
    const far = (t) => {
      const y = deezer.yearOf(t);
      return y ? Math.abs(y - year) : 50;
    };
    return list.map((t) => [far(t) + Math.random() * spread, t]).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
  }

  // Propositions de la même époque et de la même langue que la bonne réponse, sinon elle se devine
  decoys(track, m) {
    const { family, rap } = this.rules;
    const lang = deezer.langOf(track);
    const same = (t) => !lang || deezer.langOf(t) === lang;
    // Peu de chansons en espagnol, en italien… : on complète avec les autres langues étrangères, sauf l'anglais
    const rare = lang && lang !== 'fr' && lang !== 'en';
    const cousin = (t) => rare && ['es', 'it', 'xx'].includes(deezer.langOf(t));
    const ranked = (list) => [...list.filter(same), ...list.filter((t) => !same(t) && cousin(t)), ...list.filter((t) => !same(t) && !cousin(t))];
    const year = deezer.yearOf(track);
    const pool = this.poolFor(m).filter((x) => !x.work);
    // Plusieurs ambiances mélangées : d'abord la même (pas de chant de Noël au milieu du disco)
    const mine = track.theme ? pool.filter((x) => x.theme === track.theme) : pool;
    if (!year) return ranked([...shuffle(mine), ...shuffle(pool.filter((x) => !mine.includes(x)))]);
    const near = (t, max) => {
      const y = deezer.yearOf(t);
      return y && Math.abs(y - year) <= max;
    };
    const own = this.byEra(mine, year, track.theme ? 2 : 0.9);
    // Noël : toujours d'autres chansons de Noël
    if (track.theme === 'noel') return ranked(own);
    const charts = this.byEra(deezer.top50Data().filter((t) => near(t, rare ? 8 : 4) && !(family && t.explicit) && !(t.rap && !track.rap && rap !== 'all')), year, 0.9);
    const reach = track.theme ? 3 : 1;
    return ranked([...own.filter((t) => near(t, reach)), ...charts, ...own.filter((t) => !near(t, reach))]);
  }

  makeChoices(track, m) {
    if (track.work) return this.makeWorkChoices(track, m);
    const target = m.target;
    const n = m.choices;
    const label = (t) => (target === 'artist' ? shortArtist(t.artist) : target === 'title' ? shortTitle(t.title) : `${shortTitle(t.title)} — ${shortArtist(t.artist)}`);
    const correct = label(track);
    const artistKey = (t) => baseNorm(shortArtist(t.artist));
    const seen = new Set([baseNorm(correct), baseNorm(shortTitle(track.title))]);
    const artists = new Set([artistKey(track)]);
    const others = [];
    // D'abord un seul titre par artiste, puis on complète si la liste est trop courte
    const list = this.decoys(track, m);
    for (const strict of target === 'artist' ? [true] : [true, false]) {
      for (const t of list) {
        if (others.length >= n - 1) break;
        const k = baseNorm(label(t));
        if (seen.has(k) || (target !== 'artist' && seen.has(baseNorm(shortTitle(t.title)))) || (strict && artists.has(artistKey(t)))) continue;
        seen.add(k);
        if (target !== 'artist') seen.add(baseNorm(shortTitle(t.title)));
        artists.add(artistKey(t));
        others.push(label(t));
      }
    }
    const choices = shuffle([correct, ...others]);
    return { list: choices, correct: choices.indexOf(correct) };
  }

  // Thèmes : on propose des films ou des jeux, sans deux titres de la même série (Rocky / Rocky III)
  makeWorkChoices(track, m) {
    const names = (t) => [t.work, ...t.alias].map(baseNorm);
    const related = (a, b) => names(a).some((x) => names(b).some((y) => x === y || ` ${x} `.includes(` ${y} `) || ` ${y} `.includes(` ${x} `)));
    const chosen = [track];
    const year = deezer.yearOf(track);
    const all = this.poolFor(m).filter((x) => x.work);
    const pool = year ? this.byEra(all, year, 4) : shuffle(all);
    // De préférence dans le même thème et de la même époque, sinon la réponse se devinerait
    for (const t of [...pool.filter((x) => x.theme === track.theme), ...pool]) {
      if (chosen.length >= m.choices) break;
      if (!chosen.some((c) => related(c, t))) chosen.push(t);
    }
    const list = shuffle(chosen.map((t) => t.work));
    return { list, correct: list.indexOf(track.work) };
  }

  hostReady(roundId) {
    if (this.phase !== 'loading' || !this.round || this.round.id !== roundId) return;
    this.phase = 'countdown';
    this.round.phaseEndsAt = Date.now() + COUNTDOWN;
    this.broadcast();
  }

  hostAudioError(roundId) {
    if (!this.round || this.round.id !== roundId) return;
    this.replaceCurrentTrack();
  }

  replaceCurrentTrack() {
    const item = this.schedule[this.roundIndex];
    const used = new Set(this.schedule.map((x) => songKey(x.track)));
    const spare = this.ordered(this.poolFor(this.manche)).find((t) => !used.has(songKey(t)) && !t.rap);
    if (spare) item.track = spare;
    else this.schedule.splice(this.roundIndex, 1);
    this.roundIndex--;
    this.nextRound();
  }

  elapsed() {
    const r = this.round;
    if (!r) return 0;
    return r.acc + (r.runningSince ? Date.now() - r.runningSince : 0);
  }

  roundDuration() {
    return (this.manche.mode === 'qcm' ? this.rules.qcmTime + this.rules.qcmWait : this.rules.roundTime) * 1000;
  }

  // QCM : temps d'écoute pendant lequel personne ne peut répondre
  waitTime() {
    return this.manche.mode === 'qcm' ? this.rules.qcmWait * 1000 : 0;
  }

  hintAt() {
    if (this.manche.mode === 'qcm' || !this.rules.hintEnabled) return null;
    return Math.min(this.rules.hintDelay * 1000, this.roundDuration());
  }

  resume() {
    if (!this.round.runningSince) this.round.runningSince = Date.now();
  }

  pause() {
    const r = this.round;
    if (r && r.runningSince) {
      r.acc += Date.now() - r.runningSince;
      r.runningSince = null;
    }
  }

  // Pause : tous les chronos s'arrêtent, puis reprennent là où ils en étaient
  setPaused(on, why = 'host') {
    if (on) {
      if (this.paused || this.phase === 'lobby' || this.phase === 'final') return;
      this.paused = why;
      this.pausedAt = Date.now();
      this.pause();
    } else {
      // Le retour de l'écran ne lève que la pause due à son absence
      if (!this.paused || (why === 'screen' && this.paused !== 'screen')) return;
      const lost = Date.now() - this.pausedAt;
      this.paused = '';
      const r = this.round;
      if (this.phase === 'intermission') this.intermissionEndsAt += lost;
      else if (r) {
        if (this.phase === 'countdown') r.phaseEndsAt = Date.now() + COUNTDOWN;
        else r.phaseEndsAt += lost;
        if (r.answerDeadline) r.answerDeadline += lost;
        if (this.phase === 'playing') this.resume();
      }
    }
    this.broadcast();
  }

  togglePause() {
    this.setPaused(!this.paused);
  }

  tick() {
    if (this.paused) return;
    const now = Date.now();
    if (this.phase === 'intermission') {
      if (now >= this.intermissionEndsAt) this.nextRound();
      return;
    }
    const r = this.round;
    if (!r) return;
    if (this.phase === 'loading' && now >= r.phaseEndsAt) {
      this.replaceCurrentTrack();
    } else if (this.phase === 'countdown' && now >= r.phaseEndsAt) {
      this.phase = 'playing';
      this.resume();
      this.broadcast();
    } else if (this.phase === 'playing') {
      const el = this.elapsed();
      if (!r.open && el >= this.waitTime()) {
        r.open = true;
        this.emit.fx({ type: 'open' });
        this.broadcast();
      }
      const h = this.hintAt();
      if (!r.hintShown && h !== null && el >= h) {
        r.hintShown = true;
        this.emit.fx({ type: 'hint' });
        this.broadcast();
      }
      if (el >= this.roundDuration()) this.endRound();
    } else if (this.phase === 'answering' && now >= r.answerDeadline) {
      this.wrongAnswer(r.buzzer, null);
    } else if (this.phase === 'reveal' && now >= r.phaseEndsAt) {
      this.nextRound();
    }
  }

  addPoints(playerId, pts) {
    const p = this.players.get(playerId);
    if (p) p.score += pts;
  }

  // Points gagnés selon le barème choisi pour ce jeu (prefix : buzzer, qcm ou typed)
  pointsFor(prefix, at, rank, flat) {
    const R = this.rules;
    const kind = R[`${prefix}Scoring`];
    if (kind === 'podium') return R[`${prefix}Pts${rank <= 3 ? rank : 'Other'}`];
    if (kind === 'speed') {
      const max = R[`${prefix}SpeedMax`];
      const min = Math.min(max, R[`${prefix}SpeedMin`]);
      return Math.round(max - (max - min) * Math.min(1, at / (this.roundDuration() - this.waitTime())));
    }
    return flat;
  }

  isRight(answers) {
    const { track } = this.round;
    return judge(answers, track, this.manche.target, track.work ? deezer.allWorks() : []);
  }

  // ---------- Mode buzzer ----------
  buzz(playerId) {
    const r = this.round;
    if (this.manche.mode !== 'buzzer' || this.phase !== 'playing' || !r) return { ok: false, reason: 'not-now' };
    if (this.paused) return { ok: false, reason: 'paused' };
    if (r.locked.has(playerId)) return { ok: false, reason: 'locked' };
    if (!this.players.has(playerId)) return { ok: false, reason: 'unknown' };
    this.pause();
    this.phase = 'answering';
    r.buzzer = playerId;
    r.buzzAt = this.elapsed();
    r.answerSpan = this.rules.answerTime * 1000;
    r.answerDeadline = Date.now() + r.answerSpan;
    r.extended = false;
    r.heard = '';
    r.hyps = [];
    this.emit.fx({ type: 'buzz', playerId });
    this.broadcast();
    return { ok: true };
  }

  // Ce que le micro comprend au fil de la voix : dès que la bonne réponse y est, on la valide
  // (le micro « corrige » parfois ensuite un titre qu'il avait bien compris)
  interim(playerId, heard) {
    if (this.phase === 'answering' && this.round.buzzer === playerId) {
      const list = (Array.isArray(heard) ? heard : [heard]).slice(0, 12).map((x) => String(x || '').slice(0, 200)).filter(Boolean);
      this.round.heard = (list[0] || '').slice(0, 120);
      // Films, séries et jeux : on attend la fin (« Star Wars » peut devenir « Star Wars : L'Empire contre-attaque »)
      if (Array.isArray(heard) && !this.round.track.work) {
        this.round.hyps = [...new Set([...this.round.hyps, ...list])].slice(-12);
        const good = list.find((x) => this.isRight([x]));
        if (good) return this.correctBuzz(playerId, good.slice(0, 120));
      }
      this.emit.fx({ type: 'interim', playerId, text: this.round.heard });
    }
  }

  // Le micro du joueur n'a pas marché : on lui laisse le temps de taper (une fois par buzz)
  needTime(playerId) {
    const r = this.round;
    if (this.phase !== 'answering' || r.buzzer !== playerId || r.extended) return { ok: false };
    r.extended = true;
    if (r.answerDeadline - Date.now() < TYPING_TIME) {
      r.answerSpan = TYPING_TIME;
      r.answerDeadline = Date.now() + TYPING_TIME;
      this.broadcast();
    }
    return { ok: true };
  }

  buzzAnswer(playerId, answers) {
    const r = this.round;
    if (this.phase !== 'answering' || r.buzzer !== playerId) return;
    const list = (Array.isArray(answers) ? answers : [answers]).map((a) => String(a || '').slice(0, 200)).filter(Boolean);
    const heard = list[0] || '';
    if (this.isRight([...list.slice(0, 8), ...r.hyps])) this.correctBuzz(playerId, heard);
    else this.wrongAnswer(playerId, heard);
  }

  correctBuzz(playerId, heard) {
    const r = this.round;
    const at = r.buzzAt != null ? r.buzzAt : this.elapsed();
    const pts = this.pointsFor('buzzer', at, 1, r.hintShown ? this.rules.buzzerAfterHint : this.rules.buzzerBeforeHint);
    this.addPoints(playerId, pts);
    r.results = [{ playerId, points: pts, heard, time: at }];
    this.reveal({ winner: playerId, heard });
  }

  wrongAnswer(playerId, heard) {
    const r = this.round;
    if (this.rules.lockAfterWrong) this.lockOut(playerId);
    r.buzzer = null;
    const pen = this.rules.wrongPenalty;
    if (pen) {
      this.addPoints(playerId, -pen);
      r.penalties.push({ playerId, points: -pen });
    }
    r.lastWrong = { playerId, heard: heard || '', at: Date.now(), penalty: pen };
    this.emit.fx({ type: 'wrong', playerId, heard: heard || '', penalty: pen });
    if (this.rules.lockAfterWrong && !this.connectedPlayers().some((p) => !r.locked.has(p.id))) return this.endRound();
    this.phase = 'playing';
    this.resume();
    this.broadcast();
  }

  hostJudge(correct) {
    const r = this.round;
    if (!r) return;
    if (this.phase === 'answering') {
      if (correct) this.correctBuzz(r.buzzer, r.heard || '');
      else this.wrongAnswer(r.buzzer, r.heard || '');
    } else if (correct && this.phase === 'playing' && r.lastWrong && Date.now() - r.lastWrong.at < 10000) {
      // « Accorder quand même » : on annule l'éventuelle pénalité
      const lw = r.lastWrong;
      for (const id of this.mates(lw.playerId)) r.locked.delete(id);
      if (lw.penalty) {
        this.addPoints(lw.playerId, lw.penalty);
        const i = r.penalties.findIndex((x) => x.playerId === lw.playerId);
        if (i >= 0) r.penalties.splice(i, 1);
      }
      this.pause();
      this.correctBuzz(lw.playerId, lw.heard);
    }
  }

  // ---------- Mode réponse écrite ----------
  typedAnswer(playerId, text) {
    const r = this.round;
    if (this.manche.mode !== 'ecrit' || this.phase !== 'playing' || !r || this.paused) return { ok: false, idle: true };
    if (r.found.has(playerId)) return { ok: true, already: true };
    const max = this.rules.typedMaxTries;
    const tries = r.tries.get(playerId) || 0;
    if (max && tries >= max) return { ok: false, out: true };
    const ok = this.isRight([String(text || '').slice(0, 200)]);
    if (!ok) {
      r.tries.set(playerId, tries + 1);
      const left = max ? max - tries - 1 : null;
      if (left === 0) {
        r.locked.add(playerId);
        this.broadcast();
        this.checkAllDone();
      }
      return { ok: false, wrong: true, left };
    }
    const at = this.elapsed();
    const pts = this.pointsFor('typed', at, r.found.size + 1, r.hintShown ? this.rules.typedAfterHint : this.rules.typedBeforeHint);
    r.found.set(playerId, { points: pts, at });
    this.addPoints(playerId, pts);
    if (this.rules.typedScoring === 'first') {
      this.endRound();
      return { ok: true, points: pts };
    }
    this.emit.fx({ type: 'found', playerId });
    this.broadcast();
    this.checkAllDone();
    return { ok: true, points: pts };
  }

  // ---------- Mode QCM ----------
  // « first » : le premier qui trouve gagne. Sinon chacun répond une fois, et on découvre tout à la fin
  pick(playerId, index) {
    const r = this.round;
    if (this.manche.mode !== 'qcm' || this.phase !== 'playing' || !r) return { ok: false };
    if (!r.open || this.paused) return { ok: false, early: true };
    if (r.picks.has(playerId) || r.locked.has(playerId) || !this.players.has(playerId)) return { ok: false };
    if (!(index >= 0 && index < r.choices.list.length)) return { ok: false };
    const at = Math.max(0, this.elapsed() - this.waitTime()); // temps compté à partir du déblocage
    r.picks.set(playerId, { index, at });
    if (this.rules.qcmScoring !== 'first') {
      this.emit.fx({ type: 'answered', playerId });
      this.broadcast();
      this.checkAllDone();
      return { ok: true };
    }
    if (index === r.choices.correct) {
      const pts = this.rules.qcmCorrect;
      this.addPoints(playerId, pts);
      r.results = [{ playerId, points: pts, time: at }];
      this.reveal({ winner: playerId });
      return { ok: true, correct: true };
    }
    this.lockOut(playerId);
    const pen = this.rules.qcmWrongPenalty;
    if (pen) {
      this.addPoints(playerId, -pen);
      r.penalties.push({ playerId, points: -pen });
    }
    this.emit.fx({ type: 'wrong', playerId, heard: r.choices.list[index], penalty: pen, qcm: true });
    this.broadcast();
    this.checkAllDone();
    return { ok: true, correct: false };
  }

  scoreQcm(r) {
    const picks = [...r.picks.entries()].sort((a, b) => a[1].at - b[1].at);
    const good = picks.filter(([id, v]) => v.index === r.choices.correct && this.players.has(id));
    // Escalier : 10 joueurs → 10 points pour le 1er, 1 point pour le dernier qui a bon, et des marches régulières entre les deux
    const size = [...this.players.values()].filter((p) => p.connected || r.picks.has(p.id)).length;
    const step = (i) => (good.length > 1 ? Math.round(size - ((size - 1) * i) / (good.length - 1)) : size);
    const ladder = this.rules.qcmScoring === 'ladder';
    r.results = good.map(([id, v], i) => ({ playerId: id, points: ladder ? step(i) : this.pointsFor('qcm', v.at, i + 1, this.rules.qcmCorrect), time: v.at }));
    const pen = this.rules.qcmWrongPenalty;
    if (pen) r.penalties = picks.filter(([id, v]) => v.index !== r.choices.correct && this.players.has(id)).map(([id]) => ({ playerId: id, points: -pen }));
    for (const x of [...r.results, ...r.penalties]) this.addPoints(x.playerId, x.points);
  }

  checkAllDone() {
    const r = this.round;
    if (!r || this.phase !== 'playing') return;
    const cp = this.connectedPlayers();
    if (!cp.length) return;
    const mode = this.manche.mode;
    if (mode === 'qcm' && cp.every((p) => r.picks.has(p.id) || r.locked.has(p.id))) this.endRound();
    if (mode === 'ecrit' && cp.every((p) => r.found.has(p.id) || r.locked.has(p.id))) this.endRound();
    if (mode === 'buzzer' && cp.every((p) => r.locked.has(p.id))) this.endRound();
  }

  endRound() {
    const r = this.round;
    this.pause();
    const mode = this.manche.mode;
    if (mode === 'qcm') {
      // « first » : personne n'a trouvé, sinon la chanson se serait arrêtée au premier bon choix
      if (this.rules.qcmScoring !== 'first') this.scoreQcm(r);
    } else if (mode === 'ecrit') {
      r.results = [...r.found.entries()].sort((a, b) => a[1].at - b[1].at).map(([id, v]) => ({ playerId: id, points: v.points, time: v.at }));
    }
    this.reveal({ winner: r.results[0] ? r.results[0].playerId : null });
  }

  reveal({ winner, heard }) {
    const r = this.round;
    this.pause();
    this.phase = 'reveal';
    r.buzzer = null;
    r.winner = winner;
    this.markPlayed(r.track);
    for (const p of this.players.values()) {
      const x = r.results.find((y) => y.playerId === p.id);
      if (x) {
        p.good++;
        p.streak++;
        p.bestStreak = Math.max(p.bestStreak, p.streak);
        if (x.time != null && (p.fastest == null || x.time < p.fastest)) p.fastest = x.time;
      } else p.streak = 0;
    }
    r.winnerHeard = heard || '';
    r.phaseEndsAt = this.rules.autoNext ? Date.now() + this.rules.revealTime * 1000 : Infinity;
    this.emit.fx({ type: r.results.length ? 'correct' : 'nobody', playerId: winner });
    this.broadcast();
  }

  skip() {
    // Double appui sur Espace ou double clic : sans ça, la chanson suivante serait sautée aussitôt
    if (Date.now() - (this.skippedAt || 0) < 1200) return;
    this.skippedAt = Date.now();
    if (this.paused) this.setPaused(false);
    if (this.phase === 'intermission') this.nextRound();
    else if (this.phase === 'reveal') this.nextRound();
    else if (['playing', 'answering', 'countdown', 'loading'].includes(this.phase)) {
      if (this.phase === 'answering') this.round.buzzer = null;
      this.endRound();
    }
  }

  // Met en pause / relance le passage automatique
  holdReveal() {
    if (this.paused) return;
    if (this.phase === 'reveal') {
      this.round.phaseEndsAt = Number.isFinite(this.round.phaseEndsAt) ? Infinity : Date.now() + this.rules.revealTime * 1000;
      this.broadcast();
    } else if (this.phase === 'intermission') {
      this.intermissionEndsAt = Number.isFinite(this.intermissionEndsAt) ? Infinity : Date.now() + 5000;
      this.broadcast();
    }
  }

  // ---------- Audio (proxy de l'extrait Deezer) ----------
  prefetchAudio(i) {
    const item = this.schedule[i];
    if (!item) return;
    const t = item.track;
    if (this.audioCache.has(t.id)) return;
    const p = deezer
      .previewUrl(t.id)
      .then((url) => fetch(url))
      .then((r) => {
        if (!r.ok) throw new Error('audio ' + r.status);
        return r.arrayBuffer();
      })
      .then((b) => Buffer.from(b));
    p.catch(() => this.audioCache.delete(t.id));
    this.audioCache.set(t.id, p);
  }

  audioFor(roundId) {
    if (!this.round || this.round.id !== roundId) return null;
    this.prefetchAudio(this.roundIndex);
    return this.audioCache.get(this.round.track.id);
  }

  // ---------- État public ----------
  publicState() {
    const r = this.round;
    const m = this.manche;
    const players = [...this.players.values()].map((p) => ({
      id: p.id,
      name: p.name,
      avatar: p.avatar,
      photo: p.photo ? p.photoV : 0,
      mic: p.mic || '',
      // En équipe, chacun porte la couleur de son équipe partout
      color: this.settings.teams && p.team != null ? TEAMS[p.team].color : p.color,
      team: this.settings.teams && p.team != null ? p.team : null,
      score: p.score,
      connected: p.connected,
      locked: !!(r && r.locked.has(p.id)),
      found: !!(r && r.found.has(p.id)),
      answered: !!(r && r.picks.has(p.id)),
      good: p.good,
      streak: p.streak,
      bestStreak: p.bestStreak,
      fastest: p.fastest,
    }));
    const now = this.paused ? this.pausedAt : Date.now();
    let round = null;
    if (r) {
      // QCM : rien avant le départ du son, ni sur l'écran ni sur les téléphones
      const showChoices = r.hintShown && !['loading', 'countdown'].includes(this.phase);
      round = {
        id: r.id,
        number: r.number,
        total: r.total,
        audio: `/audio/${r.id}`,
        hintShown: r.hintShown,
        choices: showChoices ? r.choices.list : null,
        elapsed: this.elapsed(),
        running: !!r.runningSince,
        duration: this.roundDuration(),
        wait: this.waitTime(),
        open: r.open,
        hintAt: this.hintAt(),
        buzzer: this.phase === 'answering' ? r.buzzer : null,
        answerRemaining: this.phase === 'answering' ? Math.max(0, r.answerDeadline - now) : 0,
        answerTime: r.answerSpan || this.rules.answerTime * 1000,
        phaseRemaining: Number.isFinite(r.phaseEndsAt) ? Math.max(0, r.phaseEndsAt - now) : null,
        lastWrong: r.lastWrong ? { playerId: r.lastWrong.playerId, heard: r.lastWrong.heard } : null,
        reveal:
          this.phase === 'reveal'
            ? {
                key: songKey(r.track),
                title: r.track.work || shortTitle(r.track.title),
                artist: r.track.work ? [shortTitle(r.track.title), shortArtist(r.track.artist)].filter((x) => !/^(chœurs|cast)\b/i.test(x)).join(' · ') : shortArtist(r.track.artist),
                album: r.track.album,
                cover: r.track.cover,
                year: r.track.year || null,
                peak: r.track.peak || null,
                winner: r.winner,
                heard: r.winnerHeard,
                results: r.results,
                penalties: r.penalties,
                correctChoice: r.choices.correct,
                picks: Object.fromEntries([...r.picks.entries()].map(([k, v]) => [k, v.index])),
              }
            : null,
      };
    }
    const inGame = this.phase !== 'lobby';
    return {
      phase: this.phase,
      paused: !!this.paused,
      teams: this.teamsState(),
      settings: {
        teams: this.settings.teams,
        rules: this.rules,
        manches: this.settings.manches.map((x) => ({ ...x, sourceInfo: this.sourceInfo(x.source) })),
      },
      playedCount: this.played.size,
      manche: inGame && this.mancheIndex >= 0 ? { index: this.mancheIndex, total: this.settings.manches.length, ...m } : null,
      intermissionRemaining: this.phase === 'intermission' && Number.isFinite(this.intermissionEndsAt) ? Math.max(0, this.intermissionEndsAt - now) : null,
      players,
      round,
    };
  }

  broadcast() {
    this.emit.state(this.publicState());
  }
}

module.exports = { Game, REACTIONS };
