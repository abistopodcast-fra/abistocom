// Photo de joueur avec filtre rigolo (gros yeux, gros nez, grande bouche…).
// Pas de détection du visage : le joueur place sa tête dans le rond, les déformations sont à des endroits fixes.
// Tout se passe sur le téléphone ; seule la petite photo finale (128 × 128) est envoyée à la partie.
(function () {
  const N = 240; // taille de travail de l'image
  // x, y : centre (fraction de l'image) · r : rayon · sx, sy : étirement · k : force du grossissement (0 à 0,8)
  const EYES = [
    { x: 0.385, y: 0.445, r: 0.13, k: 0.72 },
    { x: 0.615, y: 0.445, r: 0.13, k: 0.72 },
  ];
  const NOSE = [{ x: 0.5, y: 0.56, r: 0.15, k: 0.72 }];
  const MOUTH = [{ x: 0.5, y: 0.705, r: 0.14, sx: 1.4, sy: 0.9, k: 0.7 }];
  const FILTERS = [
    { id: 'none', label: '😐 Normal', fx: [] },
    { id: 'eyes', label: '👀 Gros yeux', fx: EYES },
    { id: 'nose', label: '👃 Gros nez', fx: NOSE },
    { id: 'mouth', label: '👄 Grande bouche', fx: MOUTH },
    { id: 'head', label: '🥚 Grosse tête', fx: [{ x: 0.5, y: 0.5, r: 0.48, sy: 1.1, k: 0.55 }] },
    { id: 'all', label: '🤪 Tout à la fois', fx: [{ ...NOSE[0], r: 0.12, k: 0.65 }, ...EYES.map((e) => ({ ...e, r: 0.11, k: 0.7 })), { ...MOUTH[0], k: 0.65 }] },
  ];

  // Table « pour chaque point de l'image finale, quel point de la caméra ? » (calculée une fois par filtre)
  function buildMap(fx) {
    const map = new Int32Array(N * N);
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        let sx = x + 0.5;
        let sy = y + 0.5;
        for (const e of fx) {
          const cx = e.x * N;
          const cy = e.y * N;
          const rx = e.r * N * (e.sx || 1);
          const ry = e.r * N * (e.sy || 1);
          const dx = sx - cx;
          const dy = sy - cy;
          const d = Math.sqrt((dx / rx) ** 2 + (dy / ry) ** 2);
          if (d < 1) {
            const f = 1 - e.k * (1 - d * d) * (1 - d * d); // fort au centre, sans cassure au bord
            sx = cx + dx * f;
            sy = cy + dy * f;
          }
        }
        const ix = Math.min(N - 1, Math.max(0, Math.floor(sx)));
        const iy = Math.min(N - 1, Math.max(0, Math.floor(sy)));
        map[y * N + x] = iy * N + ix;
      }
    }
    return map;
  }

  const supported = () => !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia) && window.isSecureContext;

  // Ouvre la caméra. done(photo) : photo = data URL JPEG, null pour « sans photo », undefined si annulé.
  function open({ current, done }) {
    let stream = null;
    let raf = 0;
    let map = null;
    let filter = 'eyes';
    let frozen = false;
    let closed = false;
    const maps = {};

    const box = document.createElement('div');
    box.className = 'cam';
    box.innerHTML = `
      <p class="sub" id="camMsg">Mets ta tête dans le rond 👇</p>
      <div class="cam-view">
        <video playsinline muted autoplay></video>
        <canvas width="${N}" height="${N}"></canvas>
        <div class="cam-guide"></div>
        <div class="cam-count hidden"></div>
      </div>
      <div class="cam-filters">${FILTERS.map((f) => `<button class="cam-f" data-f="${f.id}">${f.label}</button>`).join('')}</div>
      <div class="cam-actions" id="camLive">
        <button class="btn wide" id="camShoot">📸 Clic !</button>
      </div>
      <div class="cam-actions hidden" id="camDone">
        <button class="btn wide" id="camKeep">✅ Je garde !</button>
        <button class="btn ghost" id="camAgain">🔄 Reprendre</button>
      </div>
      <div class="cam-bottom">
        <button class="btn ghost small" id="camCancel">Annuler</button>
        ${current ? '<button class="btn ghost small" id="camRemove">Revenir à mon emoji</button>' : ''}
      </div>`;
    document.body.appendChild(box);
    const q = (s) => box.querySelector(s);
    const video = q('video');
    const canvas = q('canvas');
    const ctx = canvas.getContext('2d');
    const src = document.createElement('canvas');
    src.width = src.height = N;
    const sctx = src.getContext('2d', { willReadFrequently: true });
    const out = ctx.createImageData(N, N);
    const out32 = new Uint32Array(out.data.buffer);

    const msg = (t, warn) => {
      q('#camMsg').textContent = t;
      q('#camMsg').classList.toggle('warn', !!warn);
    };
    const setFilter = (id) => {
      filter = id;
      map = maps[id] || (maps[id] = buildMap(FILTERS.find((f) => f.id === id).fx));
      box.querySelectorAll('.cam-f').forEach((b) => b.classList.toggle('on', b.dataset.f === id));
      if (frozen) draw();
    };

    // Image de la caméra, en miroir et recadrée au carré, puis déformée
    let last = null;
    function grab() {
      const w = video.videoWidth;
      const h = video.videoHeight;
      if (!w || !h) return false;
      const side = Math.min(w, h);
      sctx.setTransform(-1, 0, 0, 1, N, 0);
      sctx.drawImage(video, (w - side) / 2, (h - side) / 2, side, side, 0, 0, N, N);
      last = new Uint32Array(sctx.getImageData(0, 0, N, N).data.buffer);
      return true;
    }
    function draw() {
      if (!last) return;
      for (let i = 0; i < out32.length; i++) out32[i] = last[map[i]];
      ctx.putImageData(out, 0, 0);
    }
    function loop() {
      if (closed) return;
      if (!frozen && grab()) draw();
      raf = requestAnimationFrame(loop);
    }

    function stop() {
      cancelAnimationFrame(raf);
      if (stream) stream.getTracks().forEach((t) => t.stop());
      stream = null;
    }
    function close(result) {
      if (closed) return;
      closed = true;
      stop();
      box.remove();
      done(result);
    }

    // Photo finale : on recadre autour du visage, en petit, pour l'envoyer
    function photo() {
      const c = document.createElement('canvas');
      c.width = c.height = 128;
      const x = c.getContext('2d');
      const m = N * 0.14;
      x.drawImage(canvas, m, m * 0.9, N - 2 * m, N - 2 * m, 0, 0, 128, 128);
      let data = c.toDataURL('image/jpeg', 0.82);
      if (data.length > 15000) data = c.toDataURL('image/jpeg', 0.6);
      return data;
    }

    function shoot() {
      q('#camShoot').disabled = true;
      const cnt = q('.cam-count');
      let n = 3;
      cnt.classList.remove('hidden');
      cnt.textContent = n;
      const t = setInterval(() => {
        n--;
        if (closed) return clearInterval(t);
        if (n > 0) return (cnt.textContent = n);
        clearInterval(t);
        cnt.classList.add('hidden');
        frozen = true;
        box.classList.add('flash');
        setTimeout(() => box.classList.remove('flash'), 300);
        q('#camLive').classList.add('hidden');
        q('#camDone').classList.remove('hidden');
        msg('Trop beau ! Tu peux encore changer de filtre 😄');
      }, 800);
    }

    box.querySelectorAll('.cam-f').forEach((b) => (b.onclick = () => setFilter(b.dataset.f)));
    q('#camShoot').onclick = shoot;
    q('#camAgain').onclick = () => {
      frozen = false;
      q('#camShoot').disabled = false;
      q('#camLive').classList.remove('hidden');
      q('#camDone').classList.add('hidden');
      msg('Mets ta tête dans le rond 👇');
    };
    q('#camKeep').onclick = () => close(photo());
    q('#camCancel').onclick = () => close(undefined);
    if (q('#camRemove')) q('#camRemove').onclick = () => close(null);
    setFilter(filter);

    if (!supported()) {
      q('#camShoot').disabled = true;
      return msg('La caméra n’est pas disponible ici (il faut ouvrir le lien en https). Tu joueras avec ton emoji !', true);
    }
    msg('Autorise la caméra pour prendre ta photo…');
    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 640 } }, audio: false })
      .then((s) => {
        if (closed) return s.getTracks().forEach((t) => t.stop());
        stream = s;
        video.srcObject = s;
        video.play().catch(() => {});
        msg('Mets ta tête dans le rond 👇');
        loop();
      })
      .catch((e) => {
        q('#camShoot').disabled = true;
        msg(
          e && e.name === 'NotAllowedError'
            ? 'Caméra refusée : autorise-la dans les réglages du navigateur, ou garde ton emoji.'
            : 'Impossible d’ouvrir la caméra. Tu joueras avec ton emoji !',
          true
        );
      });
  }

  window.PlayerPhoto = { open, supported, FILTERS };
})();
