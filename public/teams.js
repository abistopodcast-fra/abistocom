// Équipes sur le grand écran : la roue qui tire les joueurs un par un, et les colonnes d'équipes.
// Le hasard est décidé par le serveur (S.teams.next) ; la roue ne fait que s'arrêter au bon endroit.
// Utilise les outils de host.js (socket, S, $, esc, face, faceInl, player, SFX, confetti).

const teamName = (t) => `Équipe ${t.name}`;

// Les équipes en colonnes (salon et roue)
function teamColumns(T) {
  return T.list
    .map(
      (t) => `<div class="tcol" style="--t:${t.color}">
        <h4>${t.icon} ${teamName(t)}</h4>
        ${t.members
          .map((id) => {
            const p = player(id);
            return `<div class="tm ${p.connected ? '' : 'off'}"><span class="avatar" style="--c:${t.color}">${face(p)}</span><span>${esc(p.name)}</span><button class="kick" data-kick="${p.id}" title="Retirer">✕</button></div>`;
          })
          .join('')}
      </div>`
    )
    .join('');
}

const wheel = {
  open: false,
  spinning: false,
  run: 0, // change à chaque annulation : une ancienne animation s'arrête d'elle-même
  angle: 0,
  slices: [],
  images: new Map(),
};
const wheelCanvas = $('wheelCanvas');
const wctx = wheelCanvas.getContext('2d');

function openWheel() {
  wheel.open = true;
}
function closeWheel() {
  wheel.open = false;
  stopSpin();
  $('wheel').classList.add('hidden');
}
function stopSpin() {
  wheel.run++;
  wheel.spinning = false;
}

function faceImage(p) {
  if (!p.photo) return null;
  const url = photoUrl(p);
  if (!wheel.images.has(url)) {
    const im = new Image();
    im.src = url;
    wheel.images.set(url, im);
  }
  return wheel.images.get(url);
}

function drawWheel() {
  const size = wheelCanvas.width;
  const c = size / 2;
  const R = c - 12;
  const list = wheel.slices;
  const n = Math.max(1, list.length);
  const step = (Math.PI * 2) / n;
  wctx.clearRect(0, 0, size, size);
  wctx.save();
  wctx.translate(c, c);
  wctx.rotate(wheel.angle - Math.PI / 2); // la première part commence sous la flèche, en haut
  list.forEach((p, i) => {
    wctx.beginPath();
    wctx.moveTo(0, 0);
    wctx.arc(0, 0, R, i * step, (i + 1) * step);
    wctx.closePath();
    wctx.fillStyle = p.color;
    wctx.fill();
    wctx.lineWidth = 5;
    wctx.strokeStyle = '#120a24';
    wctx.stroke();

    wctx.save();
    wctx.rotate((i + 0.5) * step);
    const font = Math.max(22, Math.min(46, 460 / n));
    wctx.fillStyle = '#120a24';
    wctx.font = `800 ${font}px Manrope, sans-serif`;
    wctx.textAlign = 'right';
    wctx.textBaseline = 'middle';
    const r = Math.max(26, Math.min(52, 420 / n));
    wctx.fillText(p.name, R - r * 2 - 30, 0, R - r * 2 - 120);
    const im = faceImage(p);
    wctx.translate(R - r - 14, 0);
    wctx.rotate(Math.PI / 2);
    if (im && im.complete && im.naturalWidth) {
      wctx.beginPath();
      wctx.arc(0, 0, r, 0, Math.PI * 2);
      wctx.clip();
      wctx.drawImage(im, -r, -r, r * 2, r * 2);
    } else {
      wctx.font = `${r * 1.5}px sans-serif`;
      wctx.textAlign = 'center';
      wctx.fillText(p.avatar, 0, 4);
    }
    wctx.restore();
  });
  wctx.restore();
  // Moyeu
  wctx.beginPath();
  wctx.arc(c, c, 64, 0, Math.PI * 2);
  wctx.fillStyle = '#120a24';
  wctx.fill();
  wctx.lineWidth = 10;
  wctx.strokeStyle = '#fff';
  wctx.stroke();
  wctx.font = '60px sans-serif';
  wctx.textAlign = 'center';
  wctx.textBaseline = 'middle';
  wctx.fillText('🎵', c, c + 4);
}

// Part qui se trouve sous la flèche
function sliceAt(angle) {
  const n = wheel.slices.length;
  const full = Math.PI * 2;
  const a = ((-angle % full) + full) % full;
  return Math.floor(a / (full / n)) % n;
}

const wait = (ms) => new Promise((res) => setTimeout(res, ms));

async function spin(next, done) {
  const run = ++wheel.run;
  wheel.spinning = true;
  const T = S.teams;
  const t = T.list[next.team];
  wheel.slices = S.players.filter((p) => T.waiting.includes(p.id));
  const n = wheel.slices.length;
  const target = wheel.slices.findIndex((p) => p.id === next.id);
  if (target < 0) return (wheel.spinning = false);

  $('wheel').style.setProperty('--t', t.color);
  $('wheelTitle').innerHTML = `Qui rejoint l’<b style="color:${t.color}">équipe ${t.name}</b> ?`;
  $('wheelName').innerHTML = '';
  $('wheelName').classList.remove('landed');

  if (n > 1) {
    // Où s'arrêter : au milieu de la bonne part (un peu à côté, pour le suspense), après quelques tours
    const step = (Math.PI * 2) / n;
    const full = Math.PI * 2;
    const aim = -(target + 0.5 + (Math.random() - 0.5) * 0.7) * step;
    const from = wheel.angle;
    const delta = ((((aim - from) % full) + full) % full) + full * (done > 3 ? 3 : 4);
    const ms = Math.max(1500, 3600 - done * 300); // les derniers tirages vont plus vite
    const t0 = performance.now();
    let last = sliceAt(from);
    await new Promise((res) => {
      const frame = (now) => {
        if (run !== wheel.run) return res();
        const k = Math.min(1, (now - t0) / ms);
        wheel.angle = from + delta * (1 - Math.pow(1 - k, 3.4));
        drawWheel();
        const at = sliceAt(wheel.angle);
        if (at !== last) {
          last = at;
          SFX.tick();
        }
        if (k < 1) requestAnimationFrame(frame);
        else res();
      };
      requestAnimationFrame(frame);
      // Onglet en arrière-plan : requestAnimationFrame s'arrête, on ne reste pas bloqué
      setTimeout(res, ms + 1500);
    });
    if (run !== wheel.run) return;
    wheel.angle = from + delta;
    drawWheel();
  } else {
    drawWheel();
    await wait(600);
    if (run !== wheel.run) return;
  }

  const p = player(next.id);
  $('wheelName').innerHTML = `${faceInl(p)} <b>${esc(p.name)}</b> <span style="color:${t.color}">${t.icon} ${teamName(t)}</span>`;
  $('wheelName').classList.add('landed');
  SFX.found();
  await wait(done > 3 ? 900 : 1400);
  if (run !== wheel.run) return;
  socket.emit('host:drawNext', next.id, () => {
    if (run !== wheel.run) return;
    wheel.spinning = false;
    renderWheel();
  });
}

let wheelWasDrawing = false;
function renderWheel() {
  const T = S.teams;
  const where = S.phase === 'lobby' || S.phase === 'final';
  if (T && T.drawing && where) wheel.open = true; // écran rechargé en plein tirage : on reprend
  if (!wheel.open || !where || !T) return closeWheel();
  if (!T.drawing && !T.ready) return closeWheel();
  $('wheel').classList.remove('hidden');
  const cols = teamColumns(T);
  if ($('wheelTeams').dataset.html !== cols) {
    $('wheelTeams').dataset.html = cols;
    $('wheelTeams').innerHTML = cols;
  }
  $('wheelSkip').classList.toggle('hidden', !T.drawing);
  $('wheelAgain').classList.toggle('hidden', T.drawing);
  $('wheelClose').classList.toggle('hidden', T.drawing); // en plein tirage : « tout tirer d'un coup » pour aller vite
  $('wheelStart').classList.toggle('hidden', T.drawing);
  $('wheel').classList.toggle('done', !T.drawing);

  if (T.drawing) {
    wheelWasDrawing = true;
    if (!wheel.spinning) {
      const done = T.list.reduce((s, t) => s + t.members.length, 0);
      spin(T.next, done);
    }
    return;
  }
  stopSpin();
  $('wheelTitle').innerHTML = 'Les équipes sont prêtes !';
  $('wheelName').innerHTML = T.uneven && S.settings.rules.teamBalance ? '<small>Équipes inégales : les points de la plus petite sont remontés en proportion.</small>' : '';
  const ready = S.settings.manches.every((m) => m.sourceInfo.status === 'ready');
  $('wheelStart').disabled = !ready;
  $('wheelStart').textContent = ready ? 'Lancer la partie ▶' : '⏳ La musique se prépare…';
  if (wheelWasDrawing) {
    wheelWasDrawing = false;
    SFX.fanfare();
    confetti(220);
  }
}

function startDraw() {
  ensureAudioCtx();
  stopSpin();
  openWheel();
  socket.emit('host:draw', (r) => {
    if (r && r.error) {
      closeWheel();
      $('startError').textContent = r.error;
    }
  });
}

$('wheelSkip').onclick = () => {
  stopSpin();
  socket.emit('host:drawAll');
};
$('wheelAgain').onclick = startDraw;
$('wheelClose').onclick = closeWheel;
$('wheelStart').onclick = () => {
  ensureAudioCtx();
  closeWheel();
  socket.emit('host:start', (r) => {
    if (r && r.error) $('startError').textContent = r.error;
  });
};
$('wheelTeams').onclick = (e) => {
  const b = e.target.closest('[data-kick]');
  if (b) socket.emit('host:kick', b.dataset.kick);
};
