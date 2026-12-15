// Moteur de partie : un seul jeu par serveur (une soirée = une partie).
// Une partie = une suite de manches ; chaque manche a son mode, sa musique, son nombre de chansons.
const crypto = require('crypto');
const { judge, cleanTitle } = require('./match');
const deezer = require('./deezer');

const AVATARS = ['🦊', '🐼', '🐸', '🦁', '🐙', '🦄', '🐯', '🐨', '🐵', '🦉', '🐧', '🐝', '🦖', '🐬', '🦩', '🐲'];
const COLORS = ['#ff3d81', '#22d3ee', '#a3e635', '#fbbf24', '#a78bfa', '#fb7185', '#34d399', '#f97316', '#60a5fa', '#e879f9', '#facc15', '#2dd4bf'];

// Règles par défaut — toutes modifiables depuis l'écran principal.
// [valeur par défaut, min, max]
const RULES = {
  buzzerBeforeHint: [3, -10, 50],
  buzzerAfterHint: [1, -10, 50],
  wrongPenalty: [0, 0, 50], // points retirés en cas de mauvaise réponse au buzzer
  lockAfterWrong: [true], // après une erreur, on ne peut plus buzzer sur cette chanson
  typedBeforeHint: [3, -10, 50],
  typedAfterHint: [1, -10, 50],
  typedMaxTries: [0, 0, 20], // 0 = illimité
  qcmCorrect: [1, -10, 50], // le premier qui trouve gagne, la chanson s'arrête
  qcmWrongPenalty: [0, 0, 50],
  hintEnabled: [true],
  hintDelay: [20, 3, 120], // s
  roundTime: [40, 10, 180], // s (buzzer & écrit)
  qcmTime: [20, 5, 120], // s
  answerTime: [15, 4, 60], // s pour répondre après un buzz
  autoNext: [true], // passer tout seul à la chanson suivante
  revealTime: [10, 3, 60], // s
};
const defaultRules = () => Object.fromEntries(Object.entries(RULES).map(([k, v]) => [k, v[0]]));

const COUNTDOWN = 3000;
const LOAD_TIMEOUT = 9000;
const MODES = ['buzzer', 'qcm', 'ecrit'];

const shuffle = (arr) => {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};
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
    this.settings = { manches: [newManche()], rules: defaultRules() };
    this.sources = new Map(); // clé -> { status, tracks, name, picture, count, error, label }
    this.phase = 'lobby';
    this.schedule = []; // [{ manche, track }]
    this.roundIndex = -1;
    this.mancheIndex = -1;
    this.round = null;
    this.audioCache = new Map();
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

  sourceInfo(src) {
    const s = this.sources.get(sourceKey(src)) || { status: 'idle' };
    const { tracks, ...pub } = s;
    return pub;
  }

  poolFor(manche) {
    const s = this.sources.get(sourceKey(manche.source));
    return (s && s.tracks) || [];
  }

  // ---------- Joueurs ----------
  join(socketId, { name, playerId, token }) {
    name = String(name || '').trim().slice(0, 16);
    let p = playerId && this.players.get(playerId);
    if (p && p.token !== token) p = null;
    if (p) {
      p.socketId = socketId;
      p.connected = true;
      if (name) p.name = name;
    } else {
      if (!name) return { error: 'Choisis un prénom' };
      if (this.players.size >= 60) return { error: 'La partie est pleine' };
      const used = new Set([...this.players.values()].map((x) => x.avatar));
      const idx = this.players.size;
      p = {
        id: crypto.randomBytes(6).toString('hex'),
        token: crypto.randomBytes(16).toString('hex'),
        name,
        avatar: AVATARS.find((a) => !used.has(a)) || AVATARS[idx % AVATARS.length],
        color: COLORS[idx % COLORS.length],
        score: 0,
        connected: true,
        socketId,
      };
      this.players.set(p.id, p);
    }
    this.broadcast();
    return { playerId: p.id, token: p.token };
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

  updateManche(index, patch) {
    if (!this.editable()) return;
    const m = this.settings.manches[index];
    if (!m || !patch) return;
    if (MODES.includes(patch.mode)) m.mode = patch.mode;
    if (['title', 'artist', 'any'].includes(patch.target)) m.target = patch.target;
    if (patch.rounds !== undefined) m.rounds = Math.max(1, Math.min(100, Math.round(Number(patch.rounds) || 1)));
    if (patch.choices !== undefined) m.choices = Math.max(2, Math.min(6, Math.round(Number(patch.choices) || 4)));
    if (patch.source && patch.source.value !== undefined && ['search', 'chart', 'link', 'top50'].includes(patch.source.type)) {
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
      if (typeof spec[0] === 'boolean') this.rules[k] = !!v;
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
    for (const p of this.players.values()) p.score = 0;
    // Programme : on évite de repasser deux fois la même chanson dans la soirée
    const used = new Set();
    this.schedule = [];
    ms.forEach((m, mi) => {
      const picks = this.drawTracks(m, this.poolFor(m).filter((t) => !used.has(t.id)));
      picks.forEach((t) => {
        used.add(t.id);
        this.schedule.push({ manche: mi, track: t });
      });
    });
    this.audioCache.clear();
    this.roundIndex = -1;
    this.mancheIndex = -1;
    this.nextRound();
    return { ok: true };
  }

  // Si plusieurs décennies sont choisies, chacune a droit à la même part (sinon les plus fournies écrasent les autres)
  drawTracks(m, pool) {
    if (m.source.type !== 'top50' || !m.source.value.includes(',')) return shuffle(pool).slice(0, m.rounds);
    const byDecade = new Map();
    for (const t of shuffle(pool)) {
      const d = Math.floor(t.year / 10);
      if (!byDecade.has(d)) byDecade.set(d, []);
      byDecade.get(d).push(t);
    }
    const out = [];
    while (out.length < m.rounds && byDecade.size) {
      for (const d of shuffle([...byDecade.keys()])) {
        if (out.length >= m.rounds) break;
        out.push(byDecade.get(d).pop());
        if (!byDecade.get(d).length) byDecade.delete(d);
      }
    }
    return shuffle(out);
  }

  backToLobby() {
    this.phase = 'lobby';
    this.round = null;
    this.roundIndex = -1;
    this.mancheIndex = -1;
    for (const p of this.players.values()) p.score = 0;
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
      this.prefetchAudio(this.roundIndex + 1);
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
    // On ne garde en mémoire que la chanson en cours et la suivante
    const keep = new Set([this.roundIndex, this.roundIndex + 1].map((i) => this.schedule[i] && this.schedule[i].track.id));
    for (const id of this.audioCache.keys()) if (!keep.has(id)) this.audioCache.delete(id);
    this.prefetchAudio(this.roundIndex);
    this.prefetchAudio(this.roundIndex + 1);
    this.broadcast();
  }

  makeChoices(track, m) {
    const target = m.target;
    const n = m.choices;
    const label = (t) => (target === 'artist' ? t.artist : target === 'title' ? cleanTitle(t.title) : `${cleanTitle(t.title)} — ${t.artist}`);
    const key = (t) => label(t).toLowerCase();
    const correct = label(track);
    const seen = new Set([key(track)]);
    const others = [];
    for (const t of shuffle(this.poolFor(m))) {
      if (others.length >= n - 1) break;
      if (target === 'artist' && t.artist === track.artist) continue;
      const k = key(t);
      if (seen.has(k)) continue;
      seen.add(k);
      others.push(label(t));
    }
    const choices = shuffle([correct, ...others]);
    return { list: choices, correct: choices.indexOf(correct) };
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
    const used = new Set(this.schedule.map((x) => x.track.id));
    const spare = shuffle(this.poolFor(this.manche)).find((t) => !used.has(t.id));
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
    return (this.manche.mode === 'qcm' ? this.rules.qcmTime : this.rules.roundTime) * 1000;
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

  tick() {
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

  // ---------- Mode buzzer ----------
  buzz(playerId) {
    const r = this.round;
    if (this.manche.mode !== 'buzzer' || this.phase !== 'playing' || !r) return { ok: false, reason: 'not-now' };
    if (r.locked.has(playerId)) return { ok: false, reason: 'locked' };
    if (!this.players.has(playerId)) return { ok: false, reason: 'unknown' };
    this.pause();
    this.phase = 'answering';
    r.buzzer = playerId;
    r.buzzAt = this.elapsed();
    r.answerDeadline = Date.now() + this.rules.answerTime * 1000;
    r.heard = '';
    this.emit.fx({ type: 'buzz', playerId });
    this.broadcast();
    return { ok: true };
  }

  interim(playerId, text) {
    if (this.phase === 'answering' && this.round.buzzer === playerId) {
      this.round.heard = String(text || '').slice(0, 120);
      this.emit.fx({ type: 'interim', playerId, text: this.round.heard });
    }
  }

  buzzAnswer(playerId, answers) {
    const r = this.round;
    if (this.phase !== 'answering' || r.buzzer !== playerId) return;
    const list = (Array.isArray(answers) ? answers : [answers]).map((a) => String(a || '').slice(0, 200)).filter(Boolean);
    const heard = list[0] || '';
    if (judge(list, r.track, this.manche.target)) this.correctBuzz(playerId, heard);
    else this.wrongAnswer(playerId, heard);
  }

  correctBuzz(playerId, heard) {
    const r = this.round;
    const pts = r.hintShown ? this.rules.buzzerAfterHint : this.rules.buzzerBeforeHint;
    this.addPoints(playerId, pts);
    r.results = [{ playerId, points: pts, heard, time: r.buzzAt != null ? r.buzzAt : this.elapsed() }];
    this.reveal({ winner: playerId, heard });
  }

  wrongAnswer(playerId, heard) {
    const r = this.round;
    if (this.rules.lockAfterWrong) r.locked.add(playerId);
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
      r.locked.delete(lw.playerId);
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
    if (this.manche.mode !== 'ecrit' || this.phase !== 'playing' || !r) return { ok: false };
    if (r.found.has(playerId)) return { ok: true, already: true };
    const max = this.rules.typedMaxTries;
    const tries = r.tries.get(playerId) || 0;
    if (max && tries >= max) return { ok: false, out: true };
    const ok = judge([String(text || '').slice(0, 200)], r.track, this.manche.target);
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
    const pts = r.hintShown ? this.rules.typedAfterHint : this.rules.typedBeforeHint;
    r.found.set(playerId, { points: pts, at: this.elapsed() });
    this.addPoints(playerId, pts);
    this.emit.fx({ type: 'found', playerId });
    this.broadcast();
    this.checkAllDone();
    return { ok: true, points: pts };
  }

  // ---------- Mode QCM ----------
  // Le premier qui choisit la bonne réponse gagne ; une erreur élimine pour cette chanson
  pick(playerId, index) {
    const r = this.round;
    if (this.manche.mode !== 'qcm' || this.phase !== 'playing' || !r) return { ok: false };
    if (r.picks.has(playerId) || !this.players.has(playerId)) return { ok: false };
    if (!(index >= 0 && index < r.choices.list.length)) return { ok: false };
    const at = this.elapsed();
    r.picks.set(playerId, { index, at });
    if (index === r.choices.correct) {
      const pts = this.rules.qcmCorrect;
      this.addPoints(playerId, pts);
      r.results = [{ playerId, points: pts, time: at }];
      this.reveal({ winner: playerId });
      return { ok: true, correct: true };
    }
    r.locked.add(playerId);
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

  checkAllDone() {
    const r = this.round;
    if (!r || this.phase !== 'playing') return;
    const cp = this.connectedPlayers();
    if (!cp.length) return;
    const mode = this.manche.mode;
    if (mode === 'qcm' && cp.every((p) => r.picks.has(p.id))) this.endRound();
    if (mode === 'ecrit' && cp.every((p) => r.found.has(p.id) || r.locked.has(p.id))) this.endRound();
    if (mode === 'buzzer' && cp.every((p) => r.locked.has(p.id))) this.endRound();
  }

  endRound() {
    const r = this.round;
    this.pause();
    const mode = this.manche.mode;
    if (mode === 'qcm') {
      // personne n'a trouvé (sinon la manche s'est arrêtée au premier bon choix)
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
    r.winnerHeard = heard || '';
    r.phaseEndsAt = this.rules.autoNext ? Date.now() + this.rules.revealTime * 1000 : Infinity;
    this.emit.fx({ type: r.results.length ? 'correct' : 'nobody', playerId: winner });
    this.broadcast();
  }

  skip() {
    if (this.phase === 'intermission') this.nextRound();
    else if (this.phase === 'reveal') this.nextRound();
    else if (['playing', 'answering', 'countdown', 'loading'].includes(this.phase)) {
      if (this.phase === 'answering') this.round.buzzer = null;
      this.endRound();
    }
  }

  // Met en pause / relance le passage automatique
  holdReveal() {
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
      color: p.color,
      score: p.score,
      connected: p.connected,
      locked: !!(r && r.locked.has(p.id)),
      found: !!(r && r.found.has(p.id)),
      answered: !!(r && r.picks.has(p.id)),
    }));
    let round = null;
    if (r) {
      const showChoices = r.hintShown || m.mode === 'qcm';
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
        hintAt: this.hintAt(),
        buzzer: this.phase === 'answering' ? r.buzzer : null,
        answerRemaining: this.phase === 'answering' ? Math.max(0, r.answerDeadline - Date.now()) : 0,
        answerTime: this.rules.answerTime * 1000,
        phaseRemaining: Number.isFinite(r.phaseEndsAt) ? Math.max(0, r.phaseEndsAt - Date.now()) : null,
        lastWrong: r.lastWrong ? { playerId: r.lastWrong.playerId, heard: r.lastWrong.heard } : null,
        reveal:
          this.phase === 'reveal'
            ? {
                title: r.track.title,
                artist: r.track.artist,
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
      settings: {
        rules: this.rules,
        manches: this.settings.manches.map((x) => ({ ...x, sourceInfo: this.sourceInfo(x.source) })),
      },
      ruleSpecs: RULES,
      manche: inGame && this.mancheIndex >= 0 ? { index: this.mancheIndex, total: this.settings.manches.length, ...m } : null,
      intermissionRemaining: this.phase === 'intermission' && Number.isFinite(this.intermissionEndsAt) ? Math.max(0, this.intermissionEndsAt - Date.now()) : null,
      players,
      round,
    };
  }

  broadcast() {
    this.emit.state(this.publicState());
  }
}

module.exports = { Game };
