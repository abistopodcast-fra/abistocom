// Petits effets sonores synthétisés (aucun fichier à télécharger).
const SFX = (() => {
  let ctx = null;
  let out = null;
  function init(c) {
    ctx = c;
    out = ctx.createGain();
    out.gain.value = 0.35;
    out.connect(ctx.destination);
  }
  function tone(freq, start, dur, type = 'sine', vol = 1, slideTo = null) {
    if (!ctx) return;
    const t0 = ctx.currentTime + start;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t0);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(vol, t0 + 0.01);
    g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
    o.connect(g).connect(out);
    o.start(t0);
    o.stop(t0 + dur + 0.05);
  }
  return {
    init,
    buzz() { tone(880, 0, 0.12, 'square', 0.5); tone(1320, 0.1, 0.25, 'square', 0.5); },
    wrong() { tone(220, 0, 0.35, 'sawtooth', 0.6, 110); tone(160, 0.3, 0.5, 'sawtooth', 0.6, 70); },
    correct() { [523, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.08, 0.35, 'triangle', 0.7)); },
    found() { tone(988, 0, 0.12, 'triangle', 0.6); tone(1319, 0.08, 0.25, 'triangle', 0.6); },
    tick() { tone(660, 0, 0.08, 'square', 0.25); },
    go() { tone(1320, 0, 0.3, 'square', 0.35); },
    step(i, n) { tone(330 * Math.pow(2, (i + 1) / Math.max(4, n)), 0, 0.16, 'triangle', 0.6); },
    hint() { tone(400, 0, 0.4, 'sine', 0.5, 1200); },
    join() { tone(660, 0, 0.1, 'triangle', 0.35); tone(990, 0.07, 0.18, 'triangle', 0.35); },
    nobody() { tone(392, 0, 0.25, 'triangle', 0.5); tone(311, 0.22, 0.45, 'triangle', 0.5); },
    fanfare() { [523, 523, 523, 659, 784, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.13, 0.3, 'triangle', 0.6)); },
  };
})();
