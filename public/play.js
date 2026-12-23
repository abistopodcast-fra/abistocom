// Interface téléphone : buzzer, micro, QCM, réponse tapée.
const socket = io();
const $ = (id) => document.getElementById(id);
const app = $('app');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];
const LETTER_COLORS = ['#ff3d81', '#22d3ee', '#a3e635', '#fbbf24', '#a78bfa', '#fb7185'];
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
const canSpeak = !!SR && window.isSecureContext;
const IS_ANDROID = /Android/i.test(navigator.userAgent);

let S = null;
let receivedAt = 0;
let myId = localStorage.getItem('bt:id');
let myName = localStorage.getItem('bt:name') || '';
let joined = false;
let viewKey = '';
let roundLocal = {}; // infos locales pour la chanson en cours
// Essai du micro : obligatoire une fois par partie (gardé tant que l'onglet reste ouvert). 'ok' ou 'skip' (il tapera)
let micState = sessionStorage.getItem('bt:mic') || '';
let micOk = micState === 'ok';
let micFails = 0;
function setMic(state) {
  micState = state;
  micOk = state === 'ok';
  if (state) sessionStorage.setItem('bt:mic', state);
  else sessionStorage.removeItem('bt:mic');
  if (joined) socket.emit('player:mic', canSpeak ? state : 'none', () => {});
}

// ---------------------------------------------------------------- Connexion
socket.on('connect', () => {
  $('offline').classList.add('hidden');
  if (window.ONLINE) return enterRoom(roomCode);
  if (myId && myName) join(myName);
});

// Version site : chaque groupe a sa partie, reconnue par son code
let roomCode = (location.pathname.match(/^\/play\/([a-z]{4})/i) || [])[1] || '';
function enterRoom(code) {
  if (!code) return renderRoom();
  if (!socket.connected) {
    roomCode = code;
    return socket.connect();
  }
  socket.emit('room:enter', code, (r) => {
    if (r.error) return renderRoom(r.error);
    roomCode = code.toUpperCase();
    history.replaceState(null, '', '/play/' + roomCode);
    if (myId && myName) join(myName);
  });
}
function renderRoom(error) {
  S = null;
  joined = false;
  roomCode = '';
  $('bar').classList.add('hidden');
  $('reactbar').classList.add('hidden');
  $('pausedBox').classList.add('hidden');
  document.body.classList.remove('has-react');
  viewKey = '';
  setView(
    'room',
    `<h1 class="logo"><span class="grad-text">BLIND</span><br>TEST</h1>
     <p class="sub">Entre le code affiché sur le grand écran</p>
     <form id="roomForm" style="display:contents">
       <input id="codeInput" class="field code" maxlength="4" placeholder="CODE" autocomplete="off" autocapitalize="characters" enterkeyhint="go">
       <button class="btn wide" type="submit">Rejoindre</button>
     </form>
     ${error ? `<p class="note warn">${esc(error)}. Vérifie le code ou scanne à nouveau le QR code.</p>` : ''}`,
    () => {
      $('roomForm').onsubmit = (e) => {
        e.preventDefault();
        const c = $('codeInput').value.trim();
        if (c.length === 4) enterRoom(c);
      };
    }
  );
}
socket.on('room:closed', () => renderRoom('La partie est terminée'));
socket.on('disconnect', (why) => why !== 'io server disconnect' && $('offline').classList.remove('hidden'));
socket.on('state', (s) => {
  S = s;
  receivedAt = performance.now();
  // Ce n'est plus à moi de parler (réponse refusée par l'écran, temps écoulé…) : on coupe le micro
  if (roundLocal.granted && !(S.phase === 'answering' && S.round && S.round.buzzer === myId)) {
    roundLocal.granted = false;
    stopListening();
  }
  if (joined && !S.players.some((p) => p.id === myId)) {
    // Retiré de la partie par l'écran principal
    joined = false;
    myId = null;
    localStorage.removeItem('bt:id');
  }
  render();
});
socket.on('fx', (e) => {
  if (e.type === 'wrong' && e.playerId === myId) {
    navigator.vibrate && navigator.vibrate([60, 60, 60]);
    flashRed();
  }
});
function flashRed() {
  const f = document.createElement('div');
  f.className = 'red-flash';
  f.onanimationend = () => f.remove();
  document.body.appendChild(f);
}
// Pluie de confettis quand on a été le plus rapide
function party() {
  const colors = ['#ff3d81', '#22d3ee', '#a3e635', '#fbbf24', '#a78bfa', '#fff'];
  const box = document.createElement('div');
  box.className = 'party';
  box.innerHTML = Array.from({ length: 60 }, (_, i) => `<i style="left:${Math.random() * 100}%;background:${colors[i % 6]};animation-delay:${Math.random() * 0.6}s;animation-duration:${1.6 + Math.random() * 1.4}s"></i>`).join('');
  document.body.appendChild(box);
  setTimeout(() => box.remove(), 4000);
}

// ---------- Réactions : des émojis qui s'envolent sur le grand écran
const REACTIONS = ['😂', '🔥', '👏', '😱', '❤️', '🙈'];
$('reactbar').innerHTML = REACTIONS.map((e) => `<button type="button">${e}</button>`).join('');
$('reactbar').onclick = (ev) => {
  const b = ev.target.closest('button');
  if (!b || $('reactbar').classList.contains('cooling')) return;
  socket.emit('player:react', b.textContent, () => {});
  navigator.vibrate && navigator.vibrate(20);
  b.classList.remove('sent');
  void b.offsetWidth;
  b.classList.add('sent');
  $('reactbar').classList.add('cooling');
  setTimeout(() => $('reactbar').classList.remove('cooling'), 750);
};

function join(name) {
  socket.emit('player:join', { name, playerId: myId, token: localStorage.getItem('bt:token') }, (r) => {
    if (r.error) return alert(r.error);
    myId = r.playerId;
    myName = r.name || name; // « Papa 2 » si le prénom est déjà pris
    joined = true;
    localStorage.setItem('bt:id', myId);
    localStorage.setItem('bt:token', r.token);
    localStorage.setItem('bt:name', myName);
    if (myPhoto) sendPhoto();
    socket.emit('player:mic', canSpeak ? micState : 'none', () => {});
    keepAwake();
    viewKey = '';
    render();
  });
}

// L'écran du téléphone reste allumé pendant la partie
let awake = false;
function keepAwake() {
  if (awake || !('wakeLock' in navigator)) return;
  awake = true;
  const lock = () => document.visibilityState === 'visible' && navigator.wakeLock.request('screen').catch(() => {});
  lock();
  document.addEventListener('visibilitychange', lock);
}

const curManche = () => S.manche || S.settings.manches[0];
// Ce qu'on peut répondre, selon la musique choisie
function answerHint() {
  const { source, target } = curManche();
  if (source.type === 'theme') {
    const one = { jeux: 'Nom du jeu vidéo…', disney: 'Film ou chanson…', films: 'Nom du film…', tele: 'Nom de la série…' }[source.value];
    if (one) return one;
    const keys = source.value.split(',');
    const works = keys.filter((k) => ['jeux', 'disney', 'films', 'tele'].includes(k));
    if (works.length === keys.length) return 'Film, série ou jeu…';
    if (works.length) return 'Ta réponse…';
  }
  return { any: 'Titre ou artiste…', title: 'Titre de la chanson…', artist: 'Nom de l’artiste…' }[target];
}
const me = () => S && S.players.find((p) => p.id === myId);
// Photo du joueur si il en a pris une, sinon son emoji
const face = (p) => (p.photo ? `<img src="/photo/${encodeURIComponent(p.id)}/${p.photo}" alt="">` : p.avatar);

// ---------------------------------------------------------------- Photo rigolote
let myPhoto = localStorage.getItem('bt:photo') || '';
function sendPhoto() {
  if (joined) socket.emit('player:photo', myPhoto || null, () => {});
}
function takePhoto() {
  PlayerPhoto.open({
    current: !!myPhoto,
    done: (data) => {
      if (data === undefined) return;
      myPhoto = data || '';
      if (myPhoto) localStorage.setItem('bt:photo', myPhoto);
      else localStorage.removeItem('bt:photo');
      sendPhoto();
      viewKey = '';
      render();
    },
  });
}
const playerById = (id) => (S && S.players.find((p) => p.id === id)) || { name: '?', avatar: '❔', color: '#888' };

// ---------------------------------------------------------------- Reconnaissance vocale
// Écoute « robuste » :
// - relance automatiquement le micro s'il se coupe sans rien avoir compris (silence, bruit…)
// - cumule tout ce qui est dit (« euh… c'est… Billie Jean ») au lieu de s'arrêter au premier mot
// - envoie la réponse après un court silence, ou quand le joueur appuie sur « Envoyer »
// - transmet toutes les variantes comprises au serveur, qui choisit la meilleure
const IS_IOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
// Navigateurs intégrés (lien ouvert depuis Messenger, Instagram…) : le micro y marche rarement
const IN_APP = /FBAN|FBAV|Instagram|Snapchat|Line\/|; wv\)/i.test(navigator.userAgent);
const BROWSER = IS_IOS ? 'Safari' : 'Chrome';
// Que faire quand le micro ne marche pas
function micHelp(why) {
  if (IN_APP) return `Ouvre ce lien dans ${BROWSER} : le micro ne marche pas depuis cette application.`;
  if (why === 'denied') return 'Micro refusé : touche l’icône à gauche de l’adresse (ou « aA »), autorise le micro, puis réessaie.';
  if (why === 'service') return IS_IOS ? 'Active la dictée : Réglages → Général → Clavier → «\u00a0Activer Dictée\u00a0». Puis recharge la page avec Safari.' : 'La reconnaissance vocale est coupée : ouvre le lien dans Chrome.';
  if (why === 'network') return 'Le micro a besoin d’internet : vérifie ta connexion.';
  if (why === 'nomic') return 'Aucun micro trouvé sur ce téléphone.';
  return 'Rien entendu… parle plus près du téléphone et réessaie.';
}
const FILLERS = new Set(['euh', 'heu', 'hum', 'hmm', 'bah', 'ben', 'bon', 'alors', 'c', 'est', 'cest', 'ce', 'je', 'crois', 'pense', 'attends', 'attend', 'ah', 'oh', 'eh', 'ok', 'oui', 'non', 'mais', 'euhh', 'mmh', 'ça', 'ca', 'sais', 'pas', 'que', 'le', 'la', 'les', 'un', 'une', 'de', 'du', 'des']);
const meaningful = (txt) =>
  String(txt || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .split(/[^a-z0-9]+/)
    .filter((w) => w && !FILLERS.has(w)).length > 0;

// Nettoyage des répétitions (Chrome sur Android renvoie souvent plusieurs fois les mêmes mots)
const normWords = (s) =>
  String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
// « billie jean billie jean billie jean » → « billie jean »
function collapseRepeats(s) {
  let w = String(s || '').trim().split(/\s+/).filter((x) => normWords(x)); // sans la ponctuation seule
  let changed = true;
  while (changed) {
    changed = false;
    for (let n = Math.floor(w.length / 2); n >= 1 && !changed; n--) {
      for (let i = 0; i + 2 * n <= w.length; i++) {
        const a = normWords(w.slice(i, i + n).join(' '));
        if (a && a === normWords(w.slice(i + n, i + 2 * n).join(' '))) {
          w.splice(i + n, n);
          changed = true;
          break;
        }
      }
    }
  }
  return w.join(' ');
}
// Ajoute une phrase entendue, sauf si c'est la même que la précédente (ou un morceau / une suite de celle-ci)
function addPhrase(list, alts) {
  const a = normWords(alts[0]);
  if (!a) return;
  const last = list[list.length - 1];
  const b = last ? normWords(last[0]) : '';
  if (b && (a === b || b.startsWith(a) || b.endsWith(a))) return;
  if (b && a.startsWith(b)) list[list.length - 1] = alts;
  else list.push(alts);
}

let listener = null;
// Le rond du micro s'anime quand le téléphone entend une voix
function hearing(on) {
  const mb = document.getElementById('micBig') || document.getElementById('micTest');
  if (mb) mb.classList.toggle('hearing', on);
}
function createListener({ onStart, onText, onSubmit, onFail, maxMs = 14000, silenceMs = 1500 }) {
  if (!canSpeak) return null;
  // prev : phrases des écoutes précédentes (le micro se relance) ; finals : prev + écoute en cours
  const L = { prev: [], finals: [], interim: '', guesses: [], errors: 0, stopped: false, started: false, restarts: 0, rec: null, silenceT: null, hardT: null };
  const until = Date.now() + maxMs;
  const rawText = () => {
    const list = L.finals.slice();
    if (L.interim) addPhrase(list, [L.interim]);
    return list.map((f) => f[0]).join(' ').replace(/\s+/g, ' ').trim();
  };
  const text = () => collapseRepeats(rawText());

  function candidates() {
    const out = [text(), rawText()];
    for (const f of L.finals) out.push(...f);
    if (L.interim) out.push(L.interim);
    // Combinaisons : chaque variante de la dernière phrase, précédée du reste
    if (L.finals.length > 1) {
      const head = L.finals.slice(0, -1).map((f) => f[0]).join(' ');
      for (const alt of L.finals[L.finals.length - 1]) out.push(`${head} ${alt}`);
    }
    return [...new Set(out.map((x) => x.trim()).filter(Boolean))].slice(0, 15);
  }

  function submit() {
    if (L.stopped) return;
    const t = text();
    if (!meaningful(t)) return fail('nothing');
    stop();
    onSubmit(candidates(), t);
  }
  function fail(reason) {
    if (L.stopped) return;
    stop();
    onFail(reason);
  }
  function armSilence() {
    clearTimeout(L.silenceT);
    if (meaningful(text())) L.silenceT = setTimeout(submit, silenceMs);
  }
  function stop() {
    L.stopped = true;
    clearTimeout(L.silenceT);
    clearTimeout(L.hardT);
    if (L.rec) {
      const r = L.rec;
      L.rec = null;
      r.onend = r.onresult = r.onerror = null;
      try { r.abort(); } catch (e) {}
    }
    if (listener === L) listener = null;
  }

  function launch() {
    if (L.stopped) return;
    let rec;
    try {
      rec = new SR();
    } catch (e) {
      return fail('unsupported');
    }
    L.rec = rec;
    rec.lang = 'fr-FR';
    rec.interimResults = true;
    rec.maxAlternatives = 5;
    // Le mode continu est instable sur iPhone et répète les mots sur Android : on écoute phrase par phrase et on relance
    rec.continuous = !IS_IOS && !IS_ANDROID;
    rec.onaudiostart = () => {
      if (!L.started) {
        L.started = true;
        onStart && onStart();
      }
    };
    rec.onspeechstart = () => hearing(true);
    rec.onspeechend = () => hearing(false);
    rec.onresult = (e) => {
      hearing(true);
      // On relit tous les résultats de cette écoute à chaque fois (au lieu d'ajouter les nouveaux) :
      // un même morceau renvoyé deux fois n'est donc compté qu'une fois
      const finals = L.prev.slice();
      let interim = '';
      L.guesses = [];
      for (let i = 0; i < e.results.length; i++) {
        const res = e.results[i];
        if (res.isFinal) {
          const alts = Array.from(res).map((a) => a.transcript.trim()).filter(Boolean);
          if (alts.length) addPhrase(finals, alts);
        } else {
          interim += ' ' + res[0].transcript;
          for (const a of res) L.guesses.push(a.transcript.trim());
        }
      }
      L.finals = finals;
      L.interim = interim.replace(/\s+/g, ' ').trim();
      // Toutes les variantes comprises, pas seulement la première : la bonne est parfois la 2e ou la 3e
      const last = L.finals[L.finals.length - 1] || [];
      onText(text(), [...new Set([text(), rawText(), ...L.guesses, ...last])].filter(Boolean).slice(0, 12));
      armSilence();
    };
    rec.onerror = (e) => {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
        // Déjà quelque chose d'entendu (iPhone, à la relance) : on l'envoie au lieu de tout perdre
        if (meaningful(text())) return submit();
        if (micState === 'ok') setMic('');
        fail(e.error === 'not-allowed' ? 'denied' : 'service');
      } else if (e.error === 'audio-capture') fail('nomic');
      else if (e.error === 'network' && ++L.errors >= 2 && !meaningful(text())) fail('network');
    };
    rec.onend = () => {
      if (L.stopped || L.rec !== rec) return;
      L.rec = null;
      if (L.interim) {
        addPhrase(L.finals, [L.interim]);
        L.interim = '';
      }
      L.prev = L.finals.slice();
      // Le micro s'est coupé : si on a déjà quelque chose, on laisse le temps de compléter
      if (Date.now() < until - 600 && L.restarts < 12) {
        L.restarts++;
        setTimeout(launch, 120);
      } else submit();
    };
    try {
      rec.start();
    } catch (e) {
      setTimeout(() => (L.restarts++ < 3 ? launch() : fail('start')), 250);
    }
  }

  L.hardT = setTimeout(() => (meaningful(text()) ? submit() : fail('nothing')), maxMs);
  L.submit = submit;
  L.stop = stop;
  L.text = text;
  listener = L;
  launch();
  return L;
}
function stopListening() {
  if (listener) listener.stop();
}

// ---------------------------------------------------------------- Rendu
function setView(key, html, after) {
  if (key === viewKey) return false;
  viewKey = key;
  app.innerHTML = html;
  // Petite entrée en fondu, sauf là où chaque fraction de seconde compte
  app.classList.remove('enter');
  if (/^(lobby|ready|inter|reveal|final|found|other)/.test(key)) {
    void app.offsetWidth;
    app.classList.add('enter');
  }
  if (after) after();
  return true;
}

function render() {
  if (!S) return;
  const m = me();
  const inGame = joined && !!m;
  const showReact = inGame && ['lobby', 'reveal', 'intermission', 'final'].includes(S.phase);
  $('reactbar').classList.toggle('hidden', !showReact);
  document.body.classList.toggle('has-react', showReact);
  $('pausedBox').classList.toggle('hidden', !(inGame && S.paused));
  if (!inGame) return renderJoin();

  $('bar').classList.remove('hidden');
  $('meAvatar').innerHTML = face(m);
  $('meAvatar').style.setProperty('--c', m.color);
  $('meName').textContent = m.name;
  $('meScore').textContent = m.score;
  $('meUnit').textContent = Math.abs(m.score) > 1 ? 'pts' : 'pt';
  const rank = 1 + S.players.filter((p) => p.score > m.score).length; // à égalité, même place
  const team = myTeam(m);
  $('meRank').textContent = team ? `· ${team.icon} ${team.score}` : S.phase === 'lobby' ? '' : `· ${rank}${rank === 1 ? 'er' : 'e'}`;
  // La roue vient de s'arrêter sur moi : le téléphone vibre
  if (team && knownTeam === null) navigator.vibrate && navigator.vibrate([80, 60, 160]);
  knownTeam = team ? team.index : null;
  document.body.style.setProperty('--c', m.color);

  const r = S.round;
  if (r && roundLocal.id !== r.id) roundLocal = { id: r.id };

  switch (S.phase) {
    case 'lobby':
      return renderLobby(m);
    case 'loading':
    case 'countdown':
      return setView('ready' + r.id + S.phase, `<p class="sub">Chanson ${r.number} / ${r.total}</p><div class="big">Prépare-toi…</div>${S.phase === 'countdown' ? '<div class="cd" id="cd">3</div>' : '<div class="result-icon">🎧</div>'}<div class="waves"><i></i><i></i><i></i><i></i><i></i><i></i><i></i></div>`);
    case 'playing':
    case 'answering':
      if (curManche().mode === 'buzzer') return renderBuzzer(m, r);
      if (curManche().mode === 'qcm') return renderQcm(m, r);
      return renderTyped(m, r);
    case 'reveal':
      return renderReveal(m, r);
    case 'final':
      return renderFinal(m, rank);
    case 'intermission':
      return renderIntermission();
  }
}

function renderJoin() {
  $('bar').classList.add('hidden');
  $('reactbar').classList.add('hidden');
  setView(
    'join',
    `<h1 class="logo"><span class="grad-text">BLIND</span><br>TEST</h1>
     <button class="photo-pick" id="photoBtn" type="button">${
       myPhoto ? `<img src="${myPhoto}" alt="">` : '<span>📸</span><small>Ma photo rigolote</small>'
     }</button>
     <p class="sub">Entre ton prénom pour rejoindre la partie</p>
     <form id="joinForm" style="display:contents">
       <input id="nameInput" class="field" maxlength="16" placeholder="Ton prénom" value="${esc(myName)}" autocomplete="off" enterkeyhint="go">
       <button class="btn wide" type="submit">C’est parti !</button>
     </form>
     ${canSpeak ? '' : `<p class="note warn">🎤 Le micro n’est pas disponible sur ce navigateur${window.isSecureContext ? '' : ' (il faut ouvrir le lien en https)'}. Tu pourras taper tes réponses à la place.</p>`}`,
    () => {
      $('photoBtn').onclick = takePhoto;
      $('joinForm').onsubmit = (e) => {
        e.preventDefault();
        const n = $('nameInput').value.trim();
        if (n) join(n);
      };
    }
  );
}

const MODE_TXT = { buzzer: '🔔 Buzzer', qcm: '🔢 QCM', ecrit: '⌨️ Écrit' };
// ---------- Équipes
let knownTeam = null;
const myTeam = (m) => (S.teams && m && m.team != null ? S.teams.list[m.team] : null);
const teamName = (t) => `Équipe ${t.name}`;
function teamCard(m) {
  if (!S.teams) return '';
  const t = myTeam(m);
  if (t) return `<div class="team-card" style="--t:${t.color}"><small>Tu es dans</small><b>${t.icon} ${teamName(t)}</b></div>`;
  return `<p class="note">${S.teams.drawing ? '🎡 La roue tourne… regarde le grand écran !' : '🎡 Les équipes seront tirées au sort sur le grand écran.'}</p>`;
}
function renderLobby(m) {
  const ms = S.settings.manches;
  const needMic = ms.some((x) => x.mode === 'buzzer');
  if (needMic && canSpeak && !micState) return renderMicTest(m);
  setView(
    'lobby' + JSON.stringify(ms.map((x) => [x.mode, x.rounds, x.source.label])) + micState + m.avatar + m.photo + m.team + m.color + (S.teams ? `${S.teams.count}${S.teams.drawing}` : ''),
    `<button class="me-big photo-change" id="meBig" type="button"><span class="avatar" style="--c:${m.color}">${face(m)}</span><small>${m.photo ? '📸 Changer ma photo' : '📸 Prendre ma photo'}</small></button>
     <div class="big">Tu es dans la partie !</div>
     ${teamCard(m)}
     <p class="sub">En attente du lancement sur l’écran…</p>
     <div class="prog">${ms
       .map((x, i) => `<span class="chip">${ms.length > 1 ? `${i + 1}. ` : ''}${MODE_TXT[x.mode]} · ${esc(x.source.label || x.source.value)}</span>`)
       .join('')}</div>
     ${
       !needMic
         ? ''
         : !canSpeak
           ? '<p class="note warn">Micro indisponible : après ton buzz, tu taperas ta réponse.</p>'
           : micOk
             ? '<p class="note">🎤 Micro prêt</p>'
             : '<p class="note warn">⌨️ Après ton buzz, tu taperas ta réponse.</p>'
     }
     <div class="crew" id="crew"></div>
     <button class="btn ghost" id="leave" style="margin-top:12px;font-size:13px;padding:10px 16px">Changer de prénom</button>`,
    () => {
      $('meBig').onclick = takePhoto;
      $('leave').onclick = () => {
        joined = false;
        viewKey = '';
        render();
      };
    }
  );
  renderCrew();
}
// Les autres joueurs, qui apparaissent au fur et à mesure (sans redessiner toute la page)
function renderCrew() {
  const box = $('crew');
  if (!box) return;
  const known = new Map([...box.children].map((el) => [el.dataset.id, el]));
  // Équipes tirées : on montre ses coéquipiers
  const mine = me().team;
  for (const p of S.players.filter((x) => x.id !== myId && x.connected && (mine == null || x.team === mine))) {
    let el = known.get(p.id);
    known.delete(p.id);
    if (!el) {
      el = document.createElement('div');
      el.dataset.id = p.id;
      el.className = 'mate';
      box.appendChild(el);
    }
    const html = `<span class="avatar" style="--c:${p.color}">${face(p)}</span><small>${esc(p.name)}</small>`;
    if (el.dataset.html !== html) {
      el.dataset.html = html;
      el.innerHTML = html;
    }
  }
  known.forEach((el) => el.remove());
}

// Étape obligatoire avant de jouer au buzzer : dire une phrase au micro (autorise le micro et le « réveille »)
function renderMicTest(m) {
  const canSkip = micFails >= 2;
  setView(
    'mictest' + canSkip,
    `<div class="me-big"><span class="avatar" style="--c:${m.color}">${face(m)}</span></div>
     <div class="big">Dernière étape :<br>teste ton micro 🎤</div>
     <p class="sub">Appuie sur le bouton, puis dis bien fort<br><b class="say">« Billie Jean »</b></p>
     <button class="btn wide" id="micTest">🎤 J’appuie et je parle</button>
     <p class="note" id="micNote">Obligatoire pour jouer au buzzer : ça règle le micro de ton téléphone.</p>
     ${IN_APP ? `<p class="note warn">${micHelp()}</p>` : ''}
     ${canSkip ? '<button class="btn ghost" id="micSkip" style="font-size:13px;padding:10px 16px">Mon micro ne marche pas : je taperai mes réponses</button>' : ''}`,
    () => {
      const note = (t) => ($('micNote').textContent = t);
      $('micTest').onclick = () => {
        $('micTest').disabled = true;
        note('Un instant…');
        const again = (msg) => {
          micFails++;
          note(msg);
          $('micTest').disabled = false;
          $('micTest').textContent = '🎤 Réessayer';
          if (micFails >= 2 && !$('micSkip')) {
            viewKey = '';
            render();
            note(msg);
          }
        };
        const L = createListener({
          maxMs: 8000,
          onStart: () => note('🎤 Je t’écoute… dis « Billie Jean »'),
          onText: (txt) => note(`« ${txt} »`),
          onSubmit: (alts, txt) => {
            note(`✅ Entendu : « ${txt} »`);
            $('micTest').textContent = '✅ Micro prêt !';
            setTimeout(() => {
              setMic('ok');
              viewKey = '';
              render();
            }, 1500);
          },
          onFail: (why) => again(micHelp(why)),
        });
        if (!L) again('Impossible de démarrer le micro.');
      };
      if ($('micSkip')) $('micSkip').onclick = () => {
        setMic('skip');
        viewKey = '';
        render();
      };
    }
  );
}

function renderIntermission() {
  const x = S.manche;
  const how = { buzzer: 'Buzze dès que tu sais, puis dis ta réponse !', qcm: S.settings.rules.qcmScoring === 'first' ? 'Le premier qui choisit la bonne réponse gagne !' : 'Choisis ta réponse : une seule chance !', ecrit: 'Tape ta réponse sur ton téléphone !' }[x.mode];
  setView(
    'inter' + x.index,
    `<p class="sub">Manche ${x.index + 1} sur ${x.total}</p><div class="result-icon">${MODE_TXT[x.mode].split(' ')[0]}</div>
     <div class="big">${MODE_TXT[x.mode].split(' ').slice(1).join(' ')}</div><p class="sub">${how}</p>
     <span class="chip">🎵 ${esc(x.source.label || x.source.value)}</span>`
  );
}

// « Titre — Artiste » sur deux lignes
function choiceText(c) {
  const i = c.lastIndexOf(' — ');
  return i < 0 ? `<span class="ct">${esc(c)}</span>` : `<span class="ct">${esc(c.slice(0, i))}<small>${esc(c.slice(i + 3))}</small></span>`;
}

function hintList(r) {
  if (!r.hintShown || !r.choices) return '';
  return `<div class="mini-choices"><div class="hint-label">💡 Indice</div>${r.choices.map((c, i) => `<div><b>${LETTERS[i]}</b>${esc(c)}</div>`).join('')}</div>`;
}

// ----- Buzzer
function renderBuzzer(m, r) {
  if (S.phase === 'answering' && r.buzzer === myId) return renderSpeak(m, r);
  if (S.phase === 'answering') {
    const b = playerById(r.buzzer);
    const t = myTeam(b);
    const mate = !!t && b.team === m.team;
    return setView(
      'other' + r.id + r.buzzer,
      `<div class="me-big"><span class="avatar" style="--c:${b.color}">${face(b)}</span></div><div class="big">${esc(b.name)} a buzzé !</div>${
        t ? `<p class="sub">${mate ? '🤞 C’est ton équipe !' : `${t.icon} ${teamName(t)}`}</p>` : ''
      }<p class="sub">Chut… on écoute sa réponse 🤫</p>`
    );
  }
  const locked = m.locked;
  setView(
    'buzz' + r.id + locked + r.hintShown,
    `${locked ? `<div class="big">${myTeam(m) ? 'Raté pour ton équipe 😬' : 'Raté pour cette chanson 😬'}</div><p class="sub">Attends la suivante…</p>` : '<p class="sub">Appuie dès que tu as trouvé !</p>'}
     <button class="buzzer ${locked ? 'off' : ''} ${r.hintShown ? 'small' : ''}" id="buzzBtn" style="--c:${m.color}">BUZZ</button>
     ${hintList(r)}`,
    () => {
      const btn = $('buzzBtn');
      btn.addEventListener('pointerdown', onBuzz);
    }
  );
}

function onBuzz(e) {
  e.preventDefault();
  if (!S || S.phase !== 'playing' || roundLocal.buzzing) return;
  const btn = $('buzzBtn');
  btn.classList.add('pressed');
  navigator.vibrate && navigator.vibrate(80);
  Object.assign(roundLocal, { buzzing: true, granted: false, pending: null, heard: '', all: null, micReady: false, micFailed: false, micWhy: '', sent: false, askedTime: false });
  // On démarre le micro tout de suite, dans le geste du doigt (obligatoire sur iPhone) ; « je taperai » : clavier directement
  roundLocal.listening = micState === 'skip' ? false : startMic();
  socket.emit('player:buzz', (res) => {
    roundLocal.buzzing = false;
    btn && btn.classList.remove('pressed');
    if (!res || !res.ok) {
      stopListening();
      return;
    }
    roundLocal.granted = true;
    if (!roundLocal.listening) roundLocal.micFailed = true;
    if (roundLocal.all) socket.emit('player:interim', roundLocal.all);
    if (roundLocal.pending) sendAnswer(roundLocal.pending);
    viewKey = '';
    render();
  });
}

function startMic() {
  const answerMs = (S.round && S.round.answerTime) || 12000;
  return !!createListener({
    maxMs: answerMs - 800,
    onStart: () => {
      roundLocal.micReady = true;
      // Petite vibration : le micro est vraiment ouvert (parler avant, c'est perdre le premier mot)
      navigator.vibrate && navigator.vibrate(30);
      const st = $('micState');
      if (st) st.textContent = 'Parle maintenant !';
      const mb = $('micBig');
      if (mb) mb.classList.add('live');
    },
    onText: (txt, all) => {
      roundLocal.heard = txt;
      roundLocal.all = all;
      const h = $('heard');
      if (h) h.textContent = txt || '…';
      if (roundLocal.granted) socket.emit('player:interim', all);
    },
    onSubmit: (alts) => {
      if (roundLocal.granted) sendAnswer(alts);
      else roundLocal.pending = alts;
    },
    onFail: (why) => {
      roundLocal.micFailed = true;
      roundLocal.micWhy = why;
      viewKey = '';
      render();
    },
  });
}

function sendAnswer(alts) {
  if (roundLocal.sent) return;
  roundLocal.sent = true;
  stopListening();
  socket.emit('player:answer', alts);
  const h = $('heard');
  if (h) h.textContent = `« ${alts[0]} »`;
  const st = $('micState');
  if (st) st.textContent = 'Réponse envoyée…';
}

function renderSpeak(m, r) {
  const typed = roundLocal.micFailed || !roundLocal.listening;
  const why = roundLocal.micWhy ? (roundLocal.micWhy === 'nothing' ? 'Je n’ai rien entendu 🤔' : micHelp(roundLocal.micWhy)) : '';
  // Taper prend plus de temps que parler : on demande un peu de temps en plus
  if (typed && !roundLocal.askedTime) {
    roundLocal.askedTime = true;
    socket.emit('player:needTime', () => {});
  }
  setView(
    'speak' + r.id + typed,
    typed
      ? `<div class="big">À toi ! Tape ta réponse</div>
         ${why ? `<p class="note warn">${why}</p>` : ''}
         <form class="typed-row" id="tf"><input class="field" id="ta" placeholder="${answerHint()}" autocomplete="off" enterkeyhint="send"><button class="btn">OK</button></form>
         ${canSpeak && !['denied', 'service', 'nomic'].includes(roundLocal.micWhy) ? '<button class="btn ghost" id="retryMic">🎤 Réessayer au micro</button>' : ''}
         <div class="timer-line"><i id="tl"></i></div>${hintList(r)}`
      : `<div class="mic-big ${roundLocal.micReady ? 'live' : ''}" id="micBig" style="--c:${m.color}">🎤</div>
         <div class="big" id="micState">${roundLocal.micReady ? 'Parle maintenant !' : 'Un instant…'}</div>
         <p class="sub">Téléphone près de la bouche, titre ou nom bien fort</p>
         <div class="heard" id="heard">${esc(roundLocal.heard || '…')}</div>
         <div class="timer-line"><i id="tl"></i></div>
         <div class="speak-actions">
           <button class="btn" id="sendNow">✅ Envoyer</button>
           <button class="btn ghost" id="toType">⌨️ Taper</button>
         </div>${hintList(r)}`,
    () => {
      const tf = $('tf');
      if (tf) {
        $('ta').focus();
        tf.onsubmit = (e) => {
          e.preventDefault();
          const v = $('ta').value.trim();
          if (v) sendAnswer([v]);
        };
      }
      const rm = $('retryMic');
      if (rm)
        rm.onclick = () => {
          roundLocal.micFailed = false;
          roundLocal.micWhy = '';
          roundLocal.micReady = false;
          roundLocal.listening = startMic();
          viewKey = '';
          render();
        };
      const sn = $('sendNow');
      if (sn) sn.onclick = () => listener && listener.submit();
      const tt = $('toType');
      if (tt)
        tt.onclick = () => {
          stopListening();
          roundLocal.micFailed = true;
          roundLocal.micWhy = '';
          viewKey = '';
          render();
        };
    }
  );
}

// ----- QCM
function renderQcm(m, r) {
  if (m.locked) {
    return setView('qcmout' + r.id, `<div class="result-icon">❌</div><div class="big">Mauvaise réponse</div><p class="sub">${myTeam(m) ? 'Ton équipe est éliminée' : 'Tu es éliminé'} pour cette chanson… croise les doigts !</p>`);
  }
  const mine = roundLocal.pick;
  const done = mine != null || m.answered;
  setView(
    'qcm' + r.id + (mine ?? '') + done + r.open,
    `<p class="sub">Chanson ${r.number} / ${r.total} · ${!r.open ? 'Écoute et lis les propositions…' : done ? 'Réponse envoyée, attends les autres…' : S.settings.rules.qcmScoring === 'first' ? 'Le premier qui trouve gagne !' : 'Une seule réponse : choisis bien !'}</p>
     ${r.open ? '' : '<div class="wait-line">🔒 Réponses dans <b id="waitN"></b></div>'}
     <div class="qcm ${!r.open ? 'wait' : done ? 'done' : ''}" id="qcm">
       ${(r.choices || [])
         .map((c, i) => `<button data-i="${i}" class="${mine === i ? 'mine' : ''}"><span class="letter" style="background:${LETTER_COLORS[i]}">${LETTERS[i]}</span>${choiceText(c)}</button>`)
         .join('')}
     </div>
     <div class="timer-line"><i id="tl"></i></div>`,
    () => {
      $('qcm').onclick = (e) => {
        const b = e.target.closest('button');
        if (!b || roundLocal.pick != null || me().answered || !S.round || !S.round.open) return;
        const i = Number(b.dataset.i);
        roundLocal.pick = i;
        navigator.vibrate && navigator.vibrate(40);
        socket.emit('player:pick', i, (res) => {
          if (res && res.early) {
            roundLocal.pick = null;
            viewKey = '';
            render();
          }
          if (res && res.correct === false) navigator.vibrate && navigator.vibrate([60, 60, 60]);
        });
        viewKey = '';
        render();
      };
    }
  );
}

// ----- Réponse écrite
function renderTyped(m, r) {
  if (m.locked && !m.found) {
    return setView('out' + r.id, `<div class="result-icon">😬</div><div class="big">Plus d’essais</div><p class="sub">Attends la réponse…</p>`);
  }
  if (m.found) {
    return setView('found' + r.id, `<div class="result-icon">✅</div><div class="big">Trouvé !</div>${roundLocal.points != null ? `<div class="result-pts">+${roundLocal.points}</div>` : ''}<p class="sub">Attends les autres…</p>`);
  }
  const placeholder = answerHint();
  const fresh = setView(
    'typed' + r.id,
    `<p class="sub">Chanson ${r.number} / ${r.total}</p>
     <div class="big" id="tmsg">Tape ta réponse !</div>
     <form class="typed-row" id="tf"><input class="field" id="ta" placeholder="${placeholder}" autocomplete="off" autocorrect="off" enterkeyhint="send"><button class="btn">OK</button></form>
     <div class="timer-line"><i id="tl"></i></div>
     <div id="hint"></div>`,
    () => {
      $('ta').focus();
      $('tf').onsubmit = (e) => {
        e.preventDefault();
        const input = $('ta');
        const v = input.value.trim();
        if (!v) return;
        socket.emit('player:typed', v, (res) => {
          if (res && res.idle) return;
          if (res && res.ok) {
            roundLocal.points = res.points;
            navigator.vibrate && navigator.vibrate(80);
            render();
          } else {
            navigator.vibrate && navigator.vibrate([40, 40, 40]);
            const msg = $('tmsg');
            msg.textContent = `Non, pas « ${v} »` + (res && res.left ? ` (${res.left} essai${res.left > 1 ? 's' : ''} restant${res.left > 1 ? 's' : ''})` : '');
            msg.classList.add('flash-red');
            input.classList.remove('wrong-shake');
            void input.offsetWidth;
            input.classList.add('wrong-shake');
            input.select();
          }
        });
      };
    }
  );
  const hint = $('hint');
  const want = r.hintShown ? 'y' : 'n';
  if (hint && (fresh || hint.dataset.v !== want)) {
    hint.dataset.v = want;
    hint.innerHTML = hintList(r);
  }
}

// ----- Réponse
const ordinal = (n) => (n === 1 ? '1er' : `${n}e`);
const seconds = (t) => (t / 1000).toFixed(1).replace('.', ',');
// « Tu es 2e, à 3 pts de Tom » (à égalité de points, même place pour tout le monde)
function standing() {
  const t = myTeam(me());
  if (t) return teamStanding(t);
  const mine = me() && me().score;
  if (S.players.length < 2 || mine == null) return '';
  const ahead = S.players.filter((p) => p.score > mine).sort((a, b) => a.score - b.score);
  const tied = S.players.some((p) => p.id !== myId && p.score === mine);
  if (!ahead.length) {
    if (tied) return '👑 Ex æquo en tête !';
    const gap = mine - Math.max(...S.players.filter((p) => p.id !== myId).map((p) => p.score));
    return `👑 Tu es en tête, avec ${gap} pt${gap > 1 ? 's' : ''} d’avance`;
  }
  const gap = ahead[0].score - mine;
  return `Tu es ${ordinal(ahead.length + 1)}${tied ? ' ex æquo' : ''}, à ${gap} pt${gap > 1 ? 's' : ''} de ${esc(ahead[0].name)}`;
}
function teamStanding(t) {
  const others = S.teams.list.filter((x) => x.index !== t.index && x.members.length);
  if (!others.length) return '';
  const best = [...others].sort((a, b) => b.score - a.score)[0];
  const gap = t.score - best.score;
  if (gap === 0) return `${t.icon} Ton équipe est à égalité avec l’équipe ${best.name}`;
  return gap > 0 ? `👑 Ton équipe est en tête, avec ${gap} pt${gap > 1 ? 's' : ''} d’avance` : `${t.icon} Ton équipe est à ${-gap} pt${gap < -1 ? 's' : ''} de l’équipe ${best.name}`;
}
function renderReveal(m, r) {
  stopListening();
  const rv = r.reveal;
  const mineRes = rv.results.find((x) => x.playerId === myId);
  const pen = rv.penalties.find((x) => x.playerId === myId);
  const winner = rv.winner && rv.winner !== myId ? playerById(rv.winner) : null;
  const rank = rv.results.indexOf(mineRes) + 1;
  const n = rv.results.length;
  const first = !!mineRes && rv.results[0] === mineRes;
  const fresh = setView(
    'reveal' + r.id,
    `${
      mineRes
        ? `<div class="result-icon">${first ? '🏆' : '🎉'}</div><div class="big">${first ? (n > 1 ? 'Le plus rapide !' : 'Bravo !') : `${ordinal(rank)} sur ${n} bonnes réponses`}</div><div class="result-pts">+${mineRes.points}</div>${mineRes.time != null ? `<p class="sub">en ${seconds(mineRes.time)} s</p>` : ''}${m.streak >= 2 ? `<div class="chip streak-chip">🔥 ${m.streak} d’affilée !</div>` : ''}`
        : `<div class="result-icon">${winner ? '😅' : '🤷'}</div><div class="big">${n > 1 ? `${n} joueurs ont trouvé` : winner ? `${esc(winner.name)} a trouvé` : 'Personne n’a trouvé'}</div>${pen ? `<div class="result-pts lost">${pen.points}</div>` : ''}`
    }
     <div class="track">${rv.cover ? `<img src="${esc(rv.cover)}" alt="">` : ''}<div><b>${esc(rv.title)}</b><span>${esc(rv.artist)}</span></div></div>
     <p class="standing">${standing()}</p>`
  );
  if (fresh && first) {
    party();
    navigator.vibrate && navigator.vibrate([60, 40, 60, 40, 120]);
  }
}

function renderFinal(m, rank) {
  // En équipes, c'est la place de l'équipe qui compte
  const team = myTeam(m);
  if (team) rank = 1 + S.teams.list.filter((t) => t.members.length && t.score > team.score).length;
  const icon = rank === 1 ? '🏆' : rank === 2 ? '🥈' : rank === 3 ? '🥉' : '🎵';
  const stats = [
    ['🎯', 'bonnes réponses', m.good],
    ['🔥', 'meilleure série', m.bestStreak],
    ['⚡', 'record', m.fastest != null ? `${seconds(m.fastest)} s` : '—'],
  ];
  const fresh = setView(
    'final' + m.score + rank + (team ? team.score : ''),
    `<div class="result-icon">${icon}</div>
     <div class="big">${rank === 1 ? 'Victoire !' : `${ordinal(rank)} place`}</div>
     ${team ? `<div class="team-card" style="--t:${team.color}"><small>${teamName(team)}</small><b>${team.score} ${Math.abs(team.score) > 1 ? 'pts' : 'pt'}</b></div><p class="sub">Toi, tu as rapporté</p>` : ''}
     <div class="result-pts">${m.score} ${Math.abs(m.score) > 1 ? 'pts' : 'pt'}</div>
     <div class="stats">${stats.map(([i, l, v]) => `<div><b>${i} ${v}</b><small>${l}</small></div>`).join('')}</div>
     <p class="sub">Regarde le podium sur l’écran !</p>`
  );
  if (fresh && rank === 1) party();
}

// ---------------------------------------------------------------- Barre de temps
function tickLoop() {
  requestAnimationFrame(tickLoop);
  if (!S || !S.round) return;
  const r = S.round;
  const dt = S.paused ? 0 : performance.now() - receivedAt;
  const cd = document.getElementById('cd');
  if (cd && S.phase === 'countdown') {
    const n = String(Math.max(1, Math.ceil((r.phaseRemaining - dt) / 1000)));
    if (cd.textContent !== n) cd.textContent = n;
  }
  const tl = document.getElementById('tl');
  if (!tl) return;
  let frac;
  if (S.phase === 'answering') frac = Math.max(0, (r.answerRemaining - dt) / r.answerTime);
  else {
    const el = r.elapsed + (r.running ? dt : 0);
    const wait = r.wait || 0;
    const n = document.getElementById('waitN');
    if (n) n.textContent = `${Math.max(1, Math.ceil((wait - el) / 1000))} s`;
    frac = r.open === false ? Math.min(1, el / wait) : 1 - Math.min(1, Math.max(0, el - wait) / (r.duration - wait));
  }
  tl.style.width = `${frac * 100}%`;
}
requestAnimationFrame(tickLoop);
