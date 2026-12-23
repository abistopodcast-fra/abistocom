// Commandes reçues par le jeu — communes à la version ordi (server.js) et à la version site (online.js).
const reply = (cb, r) => typeof cb === 'function' && cb(r);

// allowed() : vrai si cette connexion est l'écran principal ; getGame() : la partie concernée
function bindHost(socket, getGame, allowed) {
  const on = (ev, fn) =>
    socket.on(ev, (...args) => {
      const game = getGame();
      if (!game || !allowed()) return;
      const cb = typeof args[args.length - 1] === 'function' ? args.pop() : null;
      reply(cb, fn(game, ...args) || { ok: true });
    });
  on('host:manche', (g, index, patch) => g.updateManche(Number(index), patch));
  on('host:addManche', (g) => g.addManche());
  on('host:removeManche', (g, index) => g.removeManche(Number(index)));
  on('host:moveManche', (g, index, dir) => g.moveManche(Number(index), dir > 0 ? 1 : -1));
  on('host:rules', (g, patch) => g.updateRules(patch));
  on('host:played', (g, list) => g.setPlayed(list));
  on('host:forget', (g) => g.forgetPlayed());
  on('host:resetRules', (g) => g.resetRules());
  on('host:score', (g, id, score) => g.setScore(id, score));
  on('host:start', (g) => g.start());
  on('host:teams', (g, n) => g.setTeams(Number(n)));
  on('host:draw', (g) => g.drawTeams());
  on('host:drawNext', (g, id) => g.drawNext(id));
  on('host:drawAll', (g) => g.drawAll());
  // Références Deezer de la chanson et de la suivante (pour la préparer à l'avance) :
  // seulement pour l'écran principal, les téléphones ne doivent pas les voir
  on('host:track', (g, roundId) => {
    const next = g.schedule[g.roundIndex + 1];
    return { id: g.round && g.round.id === roundId ? g.round.track.id : null, next: g.phase !== 'lobby' && next ? next.track.id : null };
  });
  on('host:source', (g, msg) => g.feedSource(msg));
  on('host:pause', (g, on, why) => g.setPaused(!!on, why === 'screen' ? 'screen' : 'host'));
  on('host:togglePause', (g) => g.togglePause());
  on('host:ready', (g, roundId) => g.hostReady(roundId));
  on('host:audioError', (g, roundId) => g.hostAudioError(roundId));
  on('host:judge', (g, correct) => g.hostJudge(!!correct));
  on('host:skip', (g) => g.skip());
  on('host:hold', (g) => g.holdReveal());
  on('host:lobby', (g) => g.backToLobby());
  on('host:kick', (g, id) => g.kick(id));
}

function bindPlayer(socket, getGame) {
  let me = null;
  const on = (ev, fn) =>
    socket.on(ev, (...args) => {
      const game = getGame();
      if (!game) return;
      const cb = typeof args[args.length - 1] === 'function' ? args.pop() : null;
      reply(cb, fn(game, ...args));
    });
  on('player:join', (g, data) => {
    const r = g.join(socket.id, data || {});
    if (r.playerId) me = r.playerId;
    return r;
  });
  on('player:buzz', (g) => g.buzz(me));
  on('player:interim', (g, text) => g.interim(me, text));
  on('player:answer', (g, answers) => g.buzzAnswer(me, Array.isArray(answers) ? answers.slice(0, 20) : answers));
  on('player:typed', (g, text) => g.typedAnswer(me, text));
  on('player:pick', (g, index) => g.pick(me, Number(index)));
  on('player:mic', (g, state) => g.setMic(me, state));
  on('player:needTime', (g) => g.needTime(me));
  on('player:react', (g, emoji) => g.react(me, emoji));
  on('player:photo', (g, data) => g.setPhoto(me, typeof data === 'string' ? data : null));
  socket.on('disconnect', () => {
    const game = getGame();
    if (game) game.disconnect(socket.id);
  });
}

// Sert l'extrait audio (avec Range, nécessaire pour Safari)
async function sendAudio(req, res, pending) {
  if (!pending) return res.status(404).end();
  let buf;
  try {
    buf = await pending;
  } catch (e) {
    return res.status(502).end();
  }
  const total = buf.length;
  const range = req.headers.range && /bytes=(\d*)-(\d*)/.exec(req.headers.range);
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Content-Type', 'audio/mpeg');
  res.setHeader('Cache-Control', 'no-store');
  if (range) {
    const start = range[1] ? Number(range[1]) : 0;
    const end = range[2] ? Math.min(Number(range[2]), total - 1) : total - 1;
    if (start > end) return res.status(416).end();
    res.status(206);
    res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
    res.setHeader('Content-Length', end - start + 1);
    return res.end(buf.subarray(start, end + 1));
  }
  res.setHeader('Content-Length', total);
  res.end(buf);
}

// Photo d'un joueur (l'adresse change à chaque nouvelle photo, on peut donc la garder en cache)
function sendPhoto(res, buf) {
  if (!buf) return res.status(404).end();
  res.setHeader('Content-Type', 'image/jpeg');
  res.setHeader('Cache-Control', 'private, max-age=86400');
  res.end(buf);
}

module.exports = { bindHost, bindPlayer, sendAudio, sendPhoto };
