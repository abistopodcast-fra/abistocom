// Version site internet : plusieurs groupes jouent en même temps, chacun dans sa partie (code à 4 lettres).
// - /            → écran principal : crée une partie
// - /play/ABCD   → téléphones
// Rien n'est enregistré : les parties vivent en mémoire et disparaissent quand elles ne servent plus.
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const express = require('express');
const { Server } = require('socket.io');
const QRCode = require('qrcode');
const { Game } = require('./lib/game');
const { bindHost, bindPlayer, sendAudio, sendPhoto } = require('./lib/events');

const PORT = Number(process.env.PORT || 10000);
const BASE = (process.env.RENDER_EXTERNAL_URL || process.env.PUBLIC_URL || `http://localhost:${PORT}`).replace(/\/$/, '');
const MAX_ROOMS = Number(process.env.MAX_ROOMS || 40);
const MINUTE = 60 * 1000;
const NO_HOST = 10 * MINUTE; // écran principal parti
const UNUSED = 2 * MINUTE; // écran parti sans qu'aucun joueur ne soit venu
const IDLE = 2 * 60 * MINUTE; // plus aucune action
const LETTERS = 'BCDFGHJKLMNPRSTVWXZ'; // sans voyelles : pas de mots malheureux ni de 0/O, 1/I

const PUBLIC = path.join(__dirname, 'public');
const app = express();
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.setHeader('X-Robots-Tag', 'noindex');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  next();
});
app.get('/env.js', (req, res) => res.type('js').send('window.ONLINE = true;\n'));
app.get('/health', (req, res) => res.send('ok'));
app.get('/', (req, res) => res.sendFile(path.join(PUBLIC, 'host.html')));
app.get(['/play', '/play/:code'], (req, res) => res.sendFile(path.join(PUBLIC, 'play.html')));
app.use(express.static(PUBLIC));

const server = http.createServer(app);
const io = new Server(server, { maxHttpBufferSize: 20000 });
const rooms = new Map(); // code -> partie

app.get('/audio/:roundId', (req, res) => {
  for (const r of rooms.values()) {
    const p = r.game.audioFor(req.params.roundId);
    if (p) return sendAudio(req, res, p);
  }
  res.status(404).end();
});

app.get('/photo/:id/:v', (req, res) => {
  for (const r of rooms.values()) {
    const b = r.game.photoOf(req.params.id, req.params.v);
    if (b) return sendPhoto(res, b);
  }
  res.status(404).end();
});

async function createRoom() {
  if (rooms.size >= MAX_ROOMS) return null;
  let code;
  do code = Array.from({ length: 4 }, () => LETTERS[crypto.randomInt(LETTERS.length)]).join('');
  while (rooms.has(code));
  const now = Date.now();
  const room = { code, token: crypto.randomBytes(16).toString('hex'), hosts: 0, hostLeftAt: now, activeAt: now, used: false };
  room.game = new Game({
    state: (s) => io.to(code).emit('state', s),
    fx: (e) => io.to(code).emit('fx', e),
  });
  rooms.set(code, room);
  const joinUrl = `${BASE}/play/${code}`;
  const qrSvg = await QRCode.toString(joinUrl, { type: 'svg', margin: 1, color: { dark: '#0b0618', light: '#ffffff' } });
  room.info = { joinUrl, qrSvg, mode: 'online', code, token: room.token };
  return room;
}

function closeRoom(room) {
  rooms.delete(room.code);
  room.game.destroy();
  io.to(room.code).emit('room:closed');
  io.in(room.code).disconnectSockets();
}

setInterval(() => {
  const now = Date.now();
  for (const r of rooms.values()) {
    const away = r.hosts ? 0 : now - r.hostLeftAt;
    if (away > (r.used ? NO_HOST : UNUSED) || now - r.activeAt > IDLE) closeRoom(r);
  }
}, 30000).unref();

io.on('connection', (socket) => {
  let room = null;
  let isHost = false;
  let entering = false;
  let misses = 0;

  // Limite le nombre de messages par connexion
  let budget = 60;
  let last = Date.now();
  socket.use((packet, next) => {
    const now = Date.now();
    budget = Math.min(60, budget + ((now - last) / 1000) * 20);
    last = now;
    if (budget < 1) return;
    budget--;
    if (room) room.activeAt = now;
    next();
  });

  const getGame = () => (room && rooms.has(room.code) ? room.game : null);
  const enter = (r) => {
    room = r;
    room.activeAt = Date.now();
    socket.join(r.code);
    socket.emit('state', r.game.publicState());
  };

  socket.on('host:hello', async (creds, cb) => {
    if (typeof cb !== 'function' || room || entering) return;
    entering = true;
    try {
      const known = creds && rooms.get(String(creds.code));
      const r = known && known.token === creds.token ? known : await createRoom();
      if (!r) return cb({ error: 'Trop de parties en cours, réessaie dans quelques minutes.' });
      if (!socket.connected) return;
      r.hosts++;
      isHost = true;
      cb(r.info);
      enter(r);
    } finally {
      entering = false;
    }
  });

  socket.on('room:enter', (code, cb) => {
    if (typeof cb !== 'function' || room) return;
    const r = rooms.get(String(code || '').toUpperCase());
    if (!r) {
      cb({ error: 'Partie introuvable' });
      if (++misses >= 8) socket.disconnect();
      return;
    }
    cb({ ok: true });
    enter(r);
  });

  bindHost(socket, getGame, () => isHost);
  bindPlayer(socket, getGame);
  socket.on('player:join', () => room && (room.used = true));
  socket.on('disconnect', () => {
    if (isHost && room) {
      room.hosts--;
      room.hostLeftAt = Date.now();
      if (!room.hosts && rooms.has(room.code)) room.game.setPaused(true, 'screen');
    }
  });
});

server.listen(PORT, '0.0.0.0', () => console.log(`Blind test en ligne : ${BASE}`));
