// Écran principal (à afficher sur la télé).
const socket = io();
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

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
socket.on('connect', () => {
  let creds = null;
  try { creds = JSON.parse(sessionStorage.getItem('bt:room')); } catch (e) {}
  socket.emit('host:hello', creds, showJoin);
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
  render(prev);
});
socket.on('fx', onFx);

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

function loadRoundAudio(round) {
  if (audio && audio.roundId === round.id) return;
  stopAudio();
  const el = new Audio();
  el.src = round.audio;
  el.loop = true;
  el.preload = 'auto';
  const a = { el, roundId: round.id, readySent: false, gain: null };
  if (audioCtx) {
    const src = audioCtx.createMediaElementSource(el);
    a.gain = audioCtx.createGain();
    a.gain.gain.value = 0;
    src.connect(a.gain).connect(analyser);
  }
  const ready = () => {
    if (a.readySent) return;
    a.readySent = true;
    socket.emit('host:ready', round.id);
  };
  el.addEventListener('canplaythrough', ready);
  el.addEventListener('error', () => socket.emit('host:audioError', round.id));
  el.load();
  audio = a;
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
  const el = audio.el;
  fadeTo(0, 0.6);
  setTimeout(() => {
    el.pause();
    el.removeAttribute('src');
    el.load();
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
  if (phase === 'playing' && r.running) playAudio(1);
  else if (phase === 'answering') pauseAudio();
  else if (phase === 'reveal') {
    // Bonne réponse : la musique repart à fond (« passe au refrain »)
    if (audio) {
      if (prev && prev.phase !== 'reveal' && r.reveal.results.length && audio.el.duration) {
        audio.el.currentTime = Math.min(audio.el.duration - 12, Math.max(audio.el.currentTime, audio.el.duration * 0.45));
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
  $('countdown').classList.toggle('hidden', phase !== 'countdown');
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

function rulesText(m, R) {
  const t = TARGET_LABEL[m.target];
  const hint = R.hintEnabled ? ` · indice (${m.choices} propositions) à ${R.hintDelay} s` : ' · pas d’indice';
  const after = (v) => (R.hintEnabled ? ` · après l’indice : <b>${v} pt${Math.abs(v) > 1 ? 's' : ''}</b>` : '');
  return (
    {
      buzzer: `Le premier qui buzze coupe la musique et dit sa réponse dans son téléphone (${R.answerTime} s). Il faut trouver <b>${t}</b>.<br>
      Bonne réponse : <b>${R.buzzerBeforeHint} pts</b>${after(R.buzzerAfterHint)}${hint}<br>
      Erreur : ${R.wrongPenalty ? `<b>−${R.wrongPenalty} pt${R.wrongPenalty > 1 ? 's' : ''}</b>, ` : ''}la musique reprend${R.lockAfterWrong ? ' et il ne peut plus buzzer sur cette chanson' : ''}.`,
      qcm: `${m.choices} propositions sur les téléphones (${R.qcmTime} s max). Il faut trouver <b>${t}</b>.<br>
      <b>Le premier qui choisit la bonne réponse</b> gagne <b>${R.qcmCorrect} pt${R.qcmCorrect > 1 ? 's' : ''}</b> et la chanson s’arrête. Une erreur : éliminé pour cette chanson${R.qcmWrongPenalty ? ` (<b>−${R.qcmWrongPenalty}</b>)` : ''}.`,
      ecrit: `Chacun tape sa réponse sur son téléphone, ${R.typedMaxTries ? `${R.typedMaxTries} essai${R.typedMaxTries > 1 ? 's' : ''} max` : 'autant d’essais qu’il veut'}. Il faut trouver <b>${t}</b>.<br>
      Bonne réponse : <b>${R.typedBeforeHint} pts</b>${after(R.typedAfterHint)}${hint}.`,
    }[m.mode] + '<br>Personne ne trouve : 0 point.'
  );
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
    html = `${src.picture ? `<img src="${esc(src.picture)}" alt="">` : '🎵'} <div><b>${esc(src.name)}</b><br>${src.count} titres disponibles${src.count < m.rounds ? ` (seulement ${src.count} chansons seront jouées)` : ''}</div>`;
  else if (src.status === 'error') html = `<span class="err">⚠️ ${esc(src.error)}</span>`;
  $('sourceStatus').innerHTML = html;

  $('rules').innerHTML = rulesText(m, R);

  const players = S.players;
  $('playerCount').textContent = `${players.length} joueur${players.length > 1 ? 's' : ''}`;
  $('lobbyPlayers').innerHTML = players.length
    ? players
        .map(
          (p) => `<div class="lp ${p.connected ? '' : 'off'}">
            <button class="kick" data-kick="${p.id}" title="Retirer">✕</button>
            <div class="avatar" style="--c:${p.color}">${p.avatar}</div><span>${esc(p.name)}</span></div>`
        )
        .join('')
    : '<div class="empty">En attente des joueurs…</div>';
  const total = ms.reduce((n, x) => n + Math.min(x.rounds, x.sourceInfo.count || x.rounds), 0);
  $('startBtn').textContent = `Lancer la partie ▶  (${total} chanson${total > 1 ? 's' : ''})`;
  $('startBtn').disabled = ms.some((x) => x.sourceInfo.status !== 'ready') || !players.some((p) => p.connected);
  if (!$('rulesModal').classList.contains('hidden')) renderRules();
}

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
  setManche({ source: { type: isLink ? 'link' : 'search', value: v, label: isLink ? 'Playlist Deezer' : v } });
  $('customInput').value = '';
};
$('lobbyPlayers').onclick = (e) => {
  const b = e.target.closest('[data-kick]');
  if (b) socket.emit('host:kick', b.dataset.kick);
};
$('startBtn').onclick = () => {
  ensureAudioCtx();
  $('startError').textContent = '';
  socket.emit('host:start', (r) => {
    if (r && r.error) $('startError').textContent = r.error;
  });
};

// ----- Fenêtre « Règles du jeu »
const RULE_GROUPS = [
  ['🔔 Buzzer', [
    ['buzzerBeforeHint', 'Points avant l’indice'],
    ['buzzerAfterHint', 'Points après l’indice'],
    ['wrongPenalty', 'Points perdus si erreur'],
    ['lockAfterWrong', 'Bloqué après une erreur'],
    ['answerTime', 'Temps pour répondre (s)'],
  ]],
  ['🔢 QCM', [
    ['qcmCorrect', 'Points du premier qui trouve'],
    ['qcmWrongPenalty', 'Points perdus si erreur'],
    ['qcmTime', 'Temps pour répondre (s)'],
  ]],
  ['⌨️ Écrit', [
    ['typedBeforeHint', 'Points avant l’indice'],
    ['typedAfterHint', 'Points après l’indice'],
    ['typedMaxTries', 'Essais max (0 = illimité)'],
  ]],
  ['⏱️ Temps & indice', [
    ['hintEnabled', 'Indice (propositions)'],
    ['hintDelay', 'Indice au bout de (s)'],
    ['roundTime', 'Durée max d’une chanson (s)'],
    ['autoNext', 'Chanson suivante automatique'],
    ['revealTime', 'Affichage de la réponse (s)'],
  ]],
];

function renderRules() {
  const R = S.settings.rules;
  const focused = document.activeElement && document.activeElement.dataset.rule;
  $('rulesGrid').innerHTML = RULE_GROUPS.map(
    ([title, items]) => `<div class="rgroup"><h4>${title}</h4>${items
      .map(([k, label]) => {
        const v = R[k];
        const ctl =
          typeof v === 'boolean'
            ? `<button class="toggle ${v ? 'on' : ''}" data-toggle="${k}"></button>`
            : `<div class="stepper"><button data-step="${k}" data-d="-1">−</button><input type="number" data-rule="${k}" value="${v}"><button data-step="${k}" data-d="1">+</button></div>`;
        return `<div class="ritem"><label>${label}</label>${ctl}</div>`;
      })
      .join('')}</div>`
  ).join('');
  if (focused) {
    const el = $('rulesGrid').querySelector(`[data-rule="${focused}"]`);
    if (el) el.focus();
  }
}
$('rulesBtn').onclick = () => {
  $('rulesModal').classList.remove('hidden');
  renderRules();
};
$('rulesClose').onclick = () => $('rulesModal').classList.add('hidden');
$('rulesModal').onclick = (e) => {
  if (e.target.id === 'rulesModal') $('rulesModal').classList.add('hidden');
};
$('rulesReset').onclick = () => socket.emit('host:resetRules');
$('rulesGrid').onclick = (e) => {
  const t = e.target.closest('[data-toggle]');
  if (t) return socket.emit('host:rules', { [t.dataset.toggle]: !S.settings.rules[t.dataset.toggle] });
  const st = e.target.closest('[data-step]');
  if (st) socket.emit('host:rules', { [st.dataset.step]: S.settings.rules[st.dataset.step] + Number(st.dataset.d) });
};
$('rulesGrid').onchange = (e) => {
  const k = e.target.dataset.rule;
  if (k) socket.emit('host:rules', { [k]: Number(e.target.value) });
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
  $('modeBadge').textContent = `${s.total > 1 ? `Manche ${s.index + 1}/${s.total} · ` : ''}${MODE_LABEL[s.mode]} · ${TARGET_LABEL[s.target]}`;
  const pt = (v) => `${v} point${Math.abs(v) > 1 ? 's' : ''}`;

  const isReveal = S.phase === 'reveal';
  const newRound = !prev || !prev.round || prev.round.id !== r.id;

  // Disque / pochette
  $('disc').classList.toggle('spinning', S.phase === 'playing' && r.running);
  $('disc').classList.toggle('hidden', isReveal);
  const cover = $('revealCover');
  if (isReveal) {
    if (cover.dataset.round !== r.id) {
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
      status = `Buzzez dès que vous savez !<small>${r.hintShown ? `Indice affiché : ${pt(R.buzzerAfterHint)}` : `Bonne réponse : ${pt(R.buzzerBeforeHint)}`}${locked ? ` · ${locked} éliminé${locked > 1 ? 's' : ''} sur cette chanson` : ''}</small>`;
    } else if (s.mode === 'ecrit') {
      const n = S.players.filter((p) => p.found).length;
      status = `Tapez votre réponse !<small>${n} / ${cp.length} ont trouvé${r.hintShown ? ` · indice affiché : ${pt(R.typedAfterHint)}` : ''}</small>`;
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
                .map(([id]) => `<span class="avatar" style="--c:${player(id).color}">${player(id).avatar}</span>`)
                .join('');
            }
            return `<div class="choice ${cls}" style="animation-delay:${i * 0.07}s"><span class="letter" style="background:${LETTER_COLORS[i]}">${LETTERS[i]}</span>${esc(c)}<span class="who">${who}</span></div>`;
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
            ? `<div class="r-results">${res
                .map(
                  (x, i) => `<span class="r-chip" style="animation-delay:${0.3 + i * 0.1}s"><span class="avatar" style="--c:${player(x.playerId).color}">${player(x.playerId).avatar}</span>${esc(player(x.playerId).name)} <em>+${x.points}</em>${i === 0 ? ' ⚡' : ''}${x.time != null ? ` <small>${(x.time / 1000).toFixed(1).replace('.', ',')} s</small>` : ''}</span>`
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

function penChips(list) {
  if (!list || !list.length) return '';
  return `<div class="r-results">${list.map((x) => `<span class="r-chip pen"><span class="avatar" style="--c:${player(x.playerId).color}">${player(x.playerId).avatar}</span>${esc(player(x.playerId).name)} <em>${x.points}</em></span>`).join('')}</div>`;
}

function renderScores(prev, box = $('scores')) {
  const sorted = [...S.players].sort((a, b) => b.score - a.score);
  const existing = new Map([...box.children].map((el) => [el.dataset.id, el]));
  const prevScores = new Map(prev ? prev.players.map((p) => [p.id, p.score]) : []);
  sorted.forEach((p, i) => {
    let el = existing.get(p.id);
    if (!el) {
      el = document.createElement('div');
      el.className = 'sc';
      el.dataset.id = p.id;
      box.appendChild(el);
    }
    existing.delete(p.id);
    const tag = p.locked ? '🔇' : p.found || p.answered ? '✅' : '';
    el.innerHTML = `<span class="rank">${i + 1}</span><span class="avatar" style="--c:${p.color}">${p.avatar}</span><span class="nm">${esc(p.name)}</span><span class="tag">${tag}</span><span class="pts">${p.score}</span>`;
    el.style.transform = `translateY(${i * 3.8}em)`;
    el.classList.toggle('locked', p.locked);
    el.classList.toggle('done', p.found || p.answered);
    el.classList.toggle('off', !p.connected);
    if (prevScores.has(p.id) && prevScores.get(p.id) < p.score) {
      el.classList.remove('bump');
      void el.offsetWidth;
      el.classList.add('bump');
    }
  });
  existing.forEach((el) => el.remove());
}

function renderKeys() {
  const k = [];
  if (S.phase === 'reveal') k.push('<span><kbd>Espace</kbd> chanson suivante</span>', '<span><kbd>P</kbd> garder la réponse affichée</span>');
  else k.push('<span><kbd>Espace</kbd> passer la chanson</span>');
  k.push('<span><kbd>F</kbd> plein écran</span>', '<span><kbd>Échap</kbd> retour au salon (maintenir)</span>');
  $('keys').innerHTML = k.join('');
}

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
      $('buzzAvatar').textContent = p.avatar;
      $('buzzName').textContent = p.name;
      $('buzzHeard').textContent = '…';
    }
  } else ov.dataset.p = '';
  ov.classList.toggle('hidden', !on);
}

// ----- Fin
function renderFinal() {
  const sorted = [...S.players].sort((a, b) => b.score - a.score);
  $('podium').innerHTML = sorted
    .slice(0, 3)
    .map(
      (p, i) => `<div class="pod p${i + 1}">
        <div class="avatar" style="--c:${p.color}">${p.avatar}</div>
        <div class="nm">${esc(p.name)}</div><div class="pts">${p.score} pts</div>
        <div class="block">${i + 1}</div></div>`
    )
    .join('');
  $('finalRest').innerHTML = sorted
    .slice(3)
    .map((p, i) => `<span>${i + 4}. ${p.avatar} ${esc(p.name)} — ${p.score} pts</span>`)
    .join('');
}
// Corriger un score à la main (clic sur les points)
for (const id of ['scores', 'interScores']) {
  $(id).addEventListener('click', (e) => {
    const pts = e.target.closest('.pts');
    if (!pts) return;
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
function onFx(e) {
  if (!S) return;
  switch (e.type) {
    case 'buzz':
      SFX.buzz();
      break;
    case 'interim':
      $('buzzHeard').textContent = e.text || '…';
      break;
    case 'wrong': {
      SFX.wrong();
      const p = player(e.playerId);
      $('wrongText').innerHTML = `${p.avatar} ${esc(p.name)}${e.heard ? ` : « ${esc(e.heard)} »` : ' : pas de réponse'}${e.penalty ? ` <span style="color:var(--red)">−${e.penalty}</span>` : ''}`;
      const w = $('wrongOverlay');
      w.classList.remove('hidden');
      w.style.animation = 'none';
      void w.offsetWidth;
      w.style.animation = '';
      clearTimeout(w._t);
      w._t = setTimeout(() => w.classList.add('hidden'), 1800);
      document.body.classList.add('shake');
      setTimeout(() => document.body.classList.remove('shake'), 600);
      showOverride(p, e.heard);
      break;
    }
    case 'hint':
      SFX.hint();
      toast('💡 Indice : les propositions sont affichées !');
      break;
    case 'found':
      SFX.found();
      toast(`${player(e.playerId).avatar} ${esc(player(e.playerId).name)} a trouvé !`);
      break;
    case 'answered':
      SFX.tick();
      break;
    case 'correct':
      SFX.correct();
      setTimeout(showHero, 50);
      break;
    case 'nobody':
      SFX.nobody();
      break;
    case 'final':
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
  $('heroAvatar').textContent = p.avatar;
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
function hideHero() {
  clearTimeout(heroTimer);
  $('winnerHero').classList.add('hidden');
}

function showOverride(p, heard) {
  if (!S.manche || S.manche.mode !== 'buzzer') return;
  $('overrideText').innerHTML = `Refusé pour ${p.avatar} <b>${esc(p.name)}</b> ?`;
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
  if (k === 'f') {
    if (document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen().catch(() => {});
  } else if (k === ' ' && S && S.phase !== 'lobby' && S.phase !== 'final' && $('rulesModal').classList.contains('hidden')) {
    e.preventDefault();
    socket.emit('host:skip');
  } else if (k === 'v' && S && S.phase === 'answering') socket.emit('host:judge', true);
  else if (k === 'x' && S && S.phase === 'answering') socket.emit('host:judge', false);
  else if (k === 'a' && !$('override').classList.contains('hidden')) $('overrideBtn').click();
  else if (k === 'p' && S && (S.phase === 'reveal' || S.phase === 'intermission')) socket.emit('host:hold');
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
    $('interCount').textContent = left == null ? '⏸ En pause' : `Ça commence dans ${Math.max(1, Math.ceil((left - (performance.now() - receivedAt)) / 1000))} s…`;
  }
  if (!S || !S.round) return;
  const r = S.round;
  const dt = performance.now() - receivedAt;

  // Minuteur
  const elapsed = Math.min(r.duration, r.elapsed + (r.running && S.phase === 'playing' ? dt : 0));
  const remain = Math.max(0, Math.ceil((r.duration - elapsed) / 1000));
  $('timerText').textContent = remain;
  const bar = $('timerBar');
  bar.style.strokeDashoffset = String(289 * (elapsed / r.duration));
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
    if (S.phase === 'playing') SFX.go();
    lastCount = null;
  }

  // Barre de réponse (buzz)
  if (S.phase === 'answering') $('answerBar').style.width = `${Math.max(0, (r.answerRemaining - dt) / (r.answerTime / 100))}%`;

  // Barre « chanson suivante »
  const nb = $('nextBar');
  if (nb && S.phase === 'reveal') {
    nb.style.width = r.phaseRemaining == null ? '100%' : `${100 - Math.max(0, (r.phaseRemaining - dt) / (S.settings.rules.revealTime * 10))}%`;
  }

  drawViz();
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
