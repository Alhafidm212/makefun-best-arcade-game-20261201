// Neon Harvest — Arcade Ore Rush. A single-screen arcade arena game written
// from scratch for make.fun's best-arcade-game-20261201-2000 bounty.
// Vanilla canvas 2D, no external assets, deterministic seeded play for shots.
// Pilot the harvest drone: collect ore crystals, blast asteroids, chain combos.

const W = 1280;
const H = 720;
const TAU = Math.PI * 2;

// ---- deterministic RNG (mulberry32) ---------------------------------------
function mulberry32(seed) {
  let a = seed >>> 0;
  return function rng() {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
let rng = mulberry32(1337);
function rr(a, b) { return a + rng() * (b - a); }
function pick(arr) { return arr[Math.floor(rng() * arr.length)]; }
function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
function dist2(ax, ay, bx, by) { const dx = ax - bx; const dy = ay - by; return dx * dx + dy * dy; }

// ---- tiny WebAudio synth (created lazily on first gesture) ------------------
const AudioFX = {
  ctx: null,
  muted: false,
  ensure() {
    if (!this.ctx) {
      try { this.ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch { /* no audio */ }
    }
    if (this.ctx && this.ctx.state === 'suspended') void this.ctx.resume();
  },
  blip(freq, dur, type, vol, slideTo) {
    if (!this.ctx || this.muted) return;
    const t = this.ctx.currentTime;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = type || 'square';
    o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t + dur);
    g.gain.setValueAtTime(vol || 0.08, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.ctx.destination);
    o.start(t); o.stop(t + dur + 0.02);
  },
  shoot() { this.blip(720, 0.08, 'square', 0.05, 240); },
  pickup(combo) { this.blip(520 + combo * 60, 0.12, 'sine', 0.09, 980 + combo * 80); },
  boom() { this.blip(160, 0.3, 'sawtooth', 0.12, 40); },
  hurt() { this.blip(220, 0.35, 'sawtooth', 0.14, 55); },
  power() { this.blip(440, 0.18, 'triangle', 0.1, 880); },
  over() { this.blip(330, 0.7, 'triangle', 0.12, 55); },
};

// ---- input -----------------------------------------------------------------
const keys = Object.create(null);
const mouse = { x: W / 2, y: H / 2 - 120, down: false };
function setupInput(canvas, game) {
  window.addEventListener('keydown', (e) => {
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
    keys[e.code] = true;
    AudioFX.ensure();
    if (e.code === 'KeyP') game.togglePause();
    if (e.code === 'KeyM') AudioFX.muted = !AudioFX.muted;
    if (e.code === 'Enter' || e.code === 'Space') game.confirm();
    if (e.code === 'KeyR' && game.phase === 'over') game.startRun();
  });
  window.addEventListener('keyup', (e) => { keys[e.code] = false; });
  canvas.addEventListener('mousemove', (e) => {
    const r = canvas.getBoundingClientRect();
    mouse.x = (e.clientX - r.left) * (W / r.width);
    mouse.y = (e.clientY - r.top) * (H / r.height);
  });
  canvas.addEventListener('mousedown', (e) => { mouse.down = true; AudioFX.ensure(); game.confirm(); });
  window.addEventListener('mouseup', () => { mouse.down = false; });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
}

// ---- game state -------------------------------------------------------------
const CRYSTAL_KINDS = [
  { color: '#22d3ee', glow: '#0ea5e9', value: 10, r: 9 },
  { color: '#a3e635', glow: '#65a30d', value: 25, r: 11 },
  { color: '#f472b6', glow: '#db2777', value: 50, r: 13 },
];
const POWER_KINDS = [
  { id: 'shield', label: 'SHIELD +1', color: '#34d399' },
  { id: 'magnet', label: 'MAGNET 8s', color: '#facc15' },
  { id: 'rapid', label: 'RAPID FIRE 8s', color: '#fb923c' },
];

function newRun(seed) {
  rng = mulberry32(seed);
  const stars = [];
  for (let i = 0; i < 110; i++) stars.push({ x: rr(0, W), y: rr(0, H), s: rr(0.5, 2.2), tw: rr(0, TAU) });
  return {
    phase: 'title', // title | playing | paused | over
    time: 0, elapsed: 0, wave: 1,
    score: 0, best: Number(localStorage.getItem('neon-harvest-best') || 0),
    combo: 0, comboTimer: 0,
    shields: 3, shake: 0, flash: 0,
    magnetTimer: 0, rapidTimer: 0,
    spawnCrystal: 0, spawnRock: 0,
    player: { x: W / 2, y: H / 2 + 40, vx: 0, vy: 0, angle: -Math.PI / 2, r: 14, invuln: 0, fireCd: 0, thrust: 0 },
    bullets: [], crystals: [], rocks: [], parts: [], powers: [], floats: [],
    stars, seed,
  };
}

// ---- spawning ---------------------------------------------------------------
function spawnCrystal(g, x, y) {
  const kind = rng() < 0.62 ? CRYSTAL_KINDS[0] : rng() < 0.72 ? CRYSTAL_KINDS[1] : CRYSTAL_KINDS[2];
  g.crystals.push({
    x: x !== undefined ? x : rr(60, W - 60), y: y !== undefined ? y : rr(80, H - 80),
    vx: rr(-14, 14), vy: rr(-10, 18), kind, spin: rr(0, TAU), rot: rr(-0.6, 0.6), born: g.time,
  });
}
function spawnRock(g, size, x, y, vx, vy) {
  const sizes = { big: 34, med: 22, small: 13 };
  const r = sizes[size] || 34;
  let px = x, py = y;
  if (px === undefined) {
    const edge = Math.floor(rng() * 4);
    px = edge === 0 ? -40 : edge === 1 ? W + 40 : rr(0, W);
    py = edge === 2 ? -40 : edge === 3 ? H + 40 : rr(0, H);
  }
  const ang = Math.atan2(H / 2 - py, W / 2 - px) + rr(-0.7, 0.7);
  const speed = rr(26, 60) + g.wave * 4 + (size === 'small' ? 34 : 0);
  g.rocks.push({
    x: px, y: py, vx: vx !== undefined ? vx : Math.cos(ang) * speed,
    vy: vy !== undefined ? vy : Math.sin(ang) * speed,
    r, size, rot: rr(0, TAU), vr: rr(-1.4, 1.4), hp: size === 'big' ? 3 : size === 'med' ? 2 : 1,
    verts: Array.from({ length: 9 }, () => rr(0.72, 1.15)),
  });
}
function spawnPower(g, x, y) {
  g.powers.push({ x, y, vx: rr(-12, 12), vy: rr(8, 22), kind: pick(POWER_KINDS), born: g.time, spin: rr(0, TAU) });
}
function burst(g, x, y, color, n, speed) {
  for (let i = 0; i < n; i++) {
    const a = rr(0, TAU), s = rr(speed * 0.3, speed);
    g.parts.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: rr(0.35, 0.8), max: 0.8, color, r: rr(1.5, 3.5) });
  }
}
function addFloat(g, x, y, text, color) {
  g.floats.push({ x, y, text, color, life: 1 });
}

// ---- scoring / damage ---------------------------------------------------------
function gainScore(g, base, x, y) {
  const pts = base * Math.max(1, g.combo);
  g.score += pts;
  addFloat(g, x, y, '+' + pts, '#fef08a');
}
function hurtPlayer(g) {
  const p = g.player;
  if (p.invuln > 0 || g.phase !== 'playing') return;
  g.shields -= 1;
  g.combo = 0; g.comboTimer = 0;
  p.invuln = 2.0;
  g.shake = 14; g.flash = 0.35;
  AudioFX.hurt();
  burst(g, p.x, p.y, '#fb7185', 26, 260);
  if (g.shields <= 0) {
    g.phase = 'over';
    AudioFX.over();
    burst(g, p.x, p.y, '#67e8f9', 60, 340);
    burst(g, p.x, p.y, '#f472b6', 40, 260);
    if (g.score > g.best) { g.best = g.score; localStorage.setItem('neon-harvest-best', String(g.best)); }
  }
}

// ---- per-frame update ---------------------------------------------------------
function update(g, dt) {
  g.time += dt;
  if (g.phase !== 'playing') return;
  g.elapsed += dt;
  g.wave = 1 + Math.floor(g.elapsed / 25);
  const p = g.player;

  // --- player movement (thrust toward keys, aim at mouse) ---
  let ax = 0, ay = 0;
  if (keys['KeyW'] || keys['ArrowUp']) ay -= 1;
  if (keys['KeyS'] || keys['ArrowDown']) ay += 1;
  if (keys['KeyA'] || keys['ArrowLeft']) ax -= 1;
  if (keys['KeyD'] || keys['ArrowRight']) ax += 1;
  const al = Math.hypot(ax, ay);
  if (al > 0) { ax /= al; ay /= al; }
  p.vx += ax * 900 * dt; p.vy += ay * 900 * dt;
  p.vx *= Math.pow(0.12, dt); p.vy *= Math.pow(0.12, dt);
  p.x = clamp(p.x + p.vx * dt, 20, W - 20);
  p.y = clamp(p.y + p.vy * dt, 20, H - 20);
  p.angle = Math.atan2(mouse.y - p.y, mouse.x - p.x);
  p.thrust = al > 0 ? 1 : 0;
  if (p.invuln > 0) p.invuln -= dt;
  if (g.magnetTimer > 0) g.magnetTimer -= dt;
  if (g.rapidTimer > 0) g.rapidTimer -= dt;
  if (g.comboTimer > 0) { g.comboTimer -= dt; if (g.comboTimer <= 0) g.combo = 0; }

  // --- firing ---
  p.fireCd -= dt;
  const firing = mouse.down || keys['Space'];
  if (firing && p.fireCd <= 0) {
    p.fireCd = g.rapidTimer > 0 ? 0.07 : 0.16;
    const spread = g.rapidTimer > 0 ? 0.09 : 0.02;
    const a = p.angle + rr(-spread, spread);
    g.bullets.push({ x: p.x + Math.cos(a) * 20, y: p.y + Math.sin(a) * 20, vx: Math.cos(a) * 620 + p.vx * 0.4, vy: Math.sin(a) * 620 + p.vy * 0.4, life: 0.9 });
    AudioFX.shoot();
  }

  // --- bullets ---
  for (let i = g.bullets.length - 1; i >= 0; i--) {
    const b = g.bullets[i];
    b.x += b.vx * dt; b.y += b.vy * dt; b.life -= dt;
    if (b.life <= 0 || b.x < -20 || b.x > W + 20 || b.y < -20 || b.y > H + 20) g.bullets.splice(i, 1);
  }

  // --- spawning ---
  g.spawnCrystal -= dt;
  if (g.spawnCrystal <= 0 && g.crystals.length < 9 + g.wave) { spawnCrystal(g); g.spawnCrystal = Math.max(0.35, 0.95 - g.wave * 0.05); }
  g.spawnRock -= dt;
  const rockCap = 3 + g.wave;
  if (g.spawnRock <= 0 && g.rocks.length < rockCap) { spawnRock(g, rng() < 0.55 ? 'big' : 'med'); g.spawnRock = Math.max(0.9, 2.4 - g.wave * 0.18); }

  // --- crystals: drift, magnet, pickup ---
  for (let i = g.crystals.length - 1; i >= 0; i--) {
    const c = g.crystals[i];
    c.spin += c.rot * dt;
    const d2p = dist2(c.x, c.y, p.x, p.y);
    if (g.magnetTimer > 0 && d2p < 300 * 300) {
      const d = Math.sqrt(d2p) || 1;
      c.vx += ((p.x - c.x) / d) * 520 * dt; c.vy += ((p.y - c.y) / d) * 520 * dt;
    }
    c.x += c.vx * dt; c.y += c.vy * dt;
    if (c.x < 16 || c.x > W - 16) c.vx *= -1;
    if (c.y < 16 || c.y > H - 16) c.vy *= -1;
    if (d2p < (c.kind.r + p.r + 4) * (c.kind.r + p.r + 4)) {
      g.combo = Math.min(8, g.combo + 1);
      g.comboTimer = 4;
      gainScore(g, c.kind.value, c.x, c.y);
      burst(g, c.x, c.y, c.kind.color, 12, 180);
      AudioFX.pickup(g.combo);
      g.crystals.splice(i, 1);
    }
  }

  // --- rocks: drift, bullet hits, player hits ---
  for (let i = g.rocks.length - 1; i >= 0; i--) {
    const r = g.rocks[i];
    r.x += r.vx * dt; r.y += r.vy * dt; r.rot += r.vr * dt;
    if (r.x < -70 || r.x > W + 70 || r.y < -70 || r.y > H + 70) { g.rocks.splice(i, 1); continue; }
    let dead = false;
    for (let j = g.bullets.length - 1; j >= 0; j--) {
      const b = g.bullets[j];
      if (dist2(b.x, b.y, r.x, r.y) < (r.r + 4) * (r.r + 4)) {
        g.bullets.splice(j, 1);
        r.hp -= 1;
        burst(g, b.x, b.y, '#fbbf24', 6, 140);
        if (r.hp <= 0) { dead = true; break; }
      }
    }
    if (dead) {
      gainScore(g, r.size === 'big' ? 5 : r.size === 'med' ? 10 : 20, r.x, r.y);
      burst(g, r.x, r.y, '#94a3b8', r.size === 'big' ? 22 : 14, 240);
      AudioFX.boom();
      if (r.size === 'big') { spawnRock(g, 'med', r.x, r.y, rr(-90, 90), rr(-90, 90)); spawnRock(g, 'med', r.x, r.y, rr(-90, 90), rr(-90, 90)); }
      else if (r.size === 'med') { spawnRock(g, 'small', r.x, r.y, rr(-140, 140), rr(-140, 140)); spawnRock(g, 'small', r.x, r.y, rr(-140, 140), rr(-140, 140)); }
      if (rng() < 0.12) spawnPower(g, r.x, r.y);
      g.rocks.splice(i, 1);
      continue;
    }
    if (dist2(r.x, r.y, p.x, p.y) < (r.r + p.r - 4) * (r.r + p.r - 4)) {
      hurtPlayer(g);
      const d = Math.sqrt(dist2(r.x, r.y, p.x, p.y)) || 1;
      p.vx += ((p.x - r.x) / d) * 320; p.vy += ((p.y - r.y) / d) * 320;
      g.rocks.splice(i, 1);
    }
  }

  // --- power-ups ---
  for (let i = g.powers.length - 1; i >= 0; i--) {
    const pw = g.powers[i];
    pw.x += pw.vx * dt; pw.y += pw.vy * dt; pw.spin += dt * 2;
    if (g.time - pw.born > 12) { g.powers.splice(i, 1); continue; }
    if (dist2(pw.x, pw.y, p.x, p.y) < (p.r + 16) * (p.r + 16)) {
      if (pw.kind.id === 'shield') { g.shields = Math.min(5, g.shields + 1); addFloat(g, p.x, p.y - 24, 'SHIELD +1', '#34d399'); }
      if (pw.kind.id === 'magnet') { g.magnetTimer = 8; addFloat(g, p.x, p.y - 24, 'MAGNET!', '#facc15'); }
      if (pw.kind.id === 'rapid') { g.rapidTimer = 8; addFloat(g, p.x, p.y - 24, 'RAPID FIRE!', '#fb923c'); }
      AudioFX.power();
      burst(g, pw.x, pw.y, pw.kind.color, 14, 160);
      g.powers.splice(i, 1);
    }
  }

  // --- particles & floats ---
  for (let i = g.parts.length - 1; i >= 0; i--) {
    const pt = g.parts[i];
    pt.x += pt.vx * dt; pt.y += pt.vy * dt; pt.vx *= 0.96; pt.vy *= 0.96; pt.life -= dt;
    if (pt.life <= 0) g.parts.splice(i, 1);
  }
  for (let i = g.floats.length - 1; i >= 0; i--) {
    const f = g.floats[i];
    f.y -= 34 * dt; f.life -= dt * 0.9;
    if (f.life <= 0) g.floats.splice(i, 1);
  }
  if (g.shake > 0) g.shake = Math.max(0, g.shake - 40 * dt);
  if (g.flash > 0) g.flash = Math.max(0, g.flash - dt);
}

// ---- rendering ---------------------------------------------------------------
function draw(g, ctx) {
  ctx.save();
  if (g.shake > 0) ctx.translate(rr(-g.shake, g.shake) * 0.5, rr(-g.shake, g.shake) * 0.5);
  // background
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#070818'); bg.addColorStop(0.55, '#0a1030'); bg.addColorStop(1, '#12082e');
  ctx.fillStyle = bg; ctx.fillRect(-20, -20, W + 40, H + 40);
  // stars
  for (const s of g.stars) {
    ctx.globalAlpha = 0.35 + 0.35 * Math.sin(g.time * 1.5 + s.tw);
    ctx.fillStyle = '#cbd5e1';
    ctx.fillRect(s.x, s.y, s.s, s.s);
  }
  ctx.globalAlpha = 1;
  // nebula blobs
  ctx.globalAlpha = 0.10;
  ctx.fillStyle = '#7c3aed'; ctx.beginPath(); ctx.arc(220, 150, 180, 0, TAU); ctx.fill();
  ctx.fillStyle = '#0ea5e9'; ctx.beginPath(); ctx.arc(1080, 560, 200, 0, TAU); ctx.fill();
  ctx.fillStyle = '#db2777'; ctx.beginPath(); ctx.arc(1020, 120, 120, 0, TAU); ctx.fill();
  ctx.globalAlpha = 1;

  // crystals
  for (const c of g.crystals) {
    ctx.save();
    ctx.translate(c.x, c.y); ctx.rotate(c.spin);
    ctx.shadowColor = c.kind.glow; ctx.shadowBlur = 16;
    ctx.fillStyle = c.kind.color;
    ctx.beginPath();
    ctx.moveTo(0, -c.kind.r); ctx.lineTo(c.kind.r * 0.7, 0); ctx.lineTo(0, c.kind.r); ctx.lineTo(-c.kind.r * 0.7, 0);
    ctx.closePath(); ctx.fill();
    ctx.shadowBlur = 0; ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.beginPath(); ctx.arc(-c.kind.r * 0.2, -c.kind.r * 0.25, c.kind.r * 0.22, 0, TAU); ctx.fill();
    ctx.restore();
  }
  // power-ups
  for (const pw of g.powers) {
    ctx.save();
    ctx.translate(pw.x, pw.y);
    const pulse = 1 + 0.12 * Math.sin(pw.spin * 3);
    ctx.scale(pulse, pulse);
    ctx.shadowColor = pw.kind.color; ctx.shadowBlur = 14;
    ctx.strokeStyle = pw.kind.color; ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.arc(0, 0, 14, 0, TAU); ctx.stroke();
    ctx.fillStyle = pw.kind.color; ctx.font = 'bold 13px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(pw.kind.id === 'shield' ? '+' : pw.kind.id === 'magnet' ? 'M' : 'R', 0, 1);
    ctx.restore();
  }
  // rocks
  for (const r of g.rocks) {
    ctx.save();
    ctx.translate(r.x, r.y); ctx.rotate(r.rot);
    ctx.shadowColor = '#64748b'; ctx.shadowBlur = 8;
    ctx.fillStyle = '#3f4a63';
    ctx.beginPath();
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * TAU, rad = r.r * r.verts[i];
      if (i === 0) ctx.moveTo(Math.cos(a) * rad, Math.sin(a) * rad); else ctx.lineTo(Math.cos(a) * rad, Math.sin(a) * rad);
    }
    ctx.closePath(); ctx.fill();
    ctx.shadowBlur = 0; ctx.strokeStyle = '#94a3b8'; ctx.lineWidth = 1.5; ctx.stroke();
    ctx.fillStyle = '#1e293b';
    ctx.beginPath(); ctx.arc(-r.r * 0.25, -r.r * 0.2, r.r * 0.22, 0, TAU); ctx.fill();
    ctx.beginPath(); ctx.arc(r.r * 0.3, r.r * 0.25, r.r * 0.16, 0, TAU); ctx.fill();
    ctx.restore();
  }
  // bullets
  ctx.fillStyle = '#fde047';
  for (const b of g.bullets) {
    ctx.save();
    ctx.translate(b.x, b.y);
    ctx.shadowColor = '#facc15'; ctx.shadowBlur = 10;
    ctx.beginPath(); ctx.arc(0, 0, 4, 0, TAU); ctx.fill();
    ctx.restore();
  }
  // player drone
  const p = g.player;
  if (g.phase !== 'over') {
    ctx.save();
    ctx.translate(p.x, p.y);
    if (p.invuln > 0 && Math.floor(g.time * 12) % 2 === 0) ctx.globalAlpha = 0.35;
    ctx.rotate(p.angle);
    if (p.thrust > 0) {
      ctx.fillStyle = '#fb923c';
      ctx.beginPath(); ctx.moveTo(-12, 7); ctx.lineTo(-22 - rr(0, 8), 0); ctx.lineTo(-12, -7); ctx.closePath(); ctx.fill();
    }
    ctx.shadowColor = '#22d3ee'; ctx.shadowBlur = 18;
    ctx.fillStyle = '#e0f2fe';
    ctx.beginPath(); ctx.moveTo(18, 0); ctx.lineTo(-12, 11); ctx.lineTo(-6, 0); ctx.lineTo(-12, -11); ctx.closePath(); ctx.fill();
    ctx.shadowBlur = 0; ctx.fillStyle = '#0ea5e9';
    ctx.beginPath(); ctx.arc(2, 0, 5, 0, TAU); ctx.fill();
    ctx.restore();
  }
  // particles
  for (const pt of g.parts) {
    ctx.globalAlpha = Math.max(0, pt.life / pt.max);
    ctx.fillStyle = pt.color;
    ctx.beginPath(); ctx.arc(pt.x, pt.y, pt.r, 0, TAU); ctx.fill();
  }
  ctx.globalAlpha = 1;
  // floating score texts
  ctx.font = 'bold 16px sans-serif'; ctx.textAlign = 'center';
  for (const f of g.floats) {
    ctx.globalAlpha = Math.max(0, f.life);
    ctx.fillStyle = f.color;
    ctx.fillText(f.text, f.x, f.y);
  }
  ctx.globalAlpha = 1;
  if (g.flash > 0) { ctx.fillStyle = `rgba(251,113,133,${g.flash * 0.5})`; ctx.fillRect(-20, -20, W + 40, H + 40); }
  ctx.restore();
}

// ---- HUD + overlay -------------------------------------------------------------
const $ = (id) => document.getElementById(id);
function renderHud(g) {
  $('hud-score').textContent = String(g.score);
  $('hud-wave').textContent = 'WAVE ' + g.wave;
  $('hud-best').textContent = 'BEST ' + g.best;
  $('hud-shields').textContent = '♥'.repeat(Math.max(0, g.shields)) + '♡'.repeat(Math.max(0, 5 - g.shields));
  const comboEl = $('hud-combo');
  if (g.combo >= 2 && g.phase === 'playing') {
    comboEl.style.display = 'block';
    $('hud-combo-n').textContent = '×' + g.combo;
    $('hud-combo-bar').style.width = Math.round((g.comboTimer / 4) * 100) + '%';
  } else comboEl.style.display = 'none';
  const pw = [];
  if (g.magnetTimer > 0) pw.push('MAGNET ' + Math.ceil(g.magnetTimer) + 's');
  if (g.rapidTimer > 0) pw.push('RAPID ' + Math.ceil(g.rapidTimer) + 's');
  $('hud-power').innerHTML = pw.join('<br>');
}
function renderOverlay(g) {
  const ov = $('overlay');
  if (g.phase === 'title') {
    ov.className = '';
    ov.innerHTML = '<h1>NEON HARVEST</h1><h2>ARCADE ORE RUSH</h2>' +
      '<p>Fly the harvest drone. Grab glowing ore crystals to build your combo — ' +
      'each pickup multiplies the next. Blast asteroids before they ram you. ' +
      'Three shields. No mercy after that.</p>' +
      '<div class="keys">WASD / ARROWS — fly &nbsp;·&nbsp; MOUSE — aim &nbsp;·&nbsp; CLICK / SPACE — fire &nbsp;·&nbsp; P — pause &nbsp;·&nbsp; M — mute</div>' +
      '<div class="big">CLICK OR PRESS ENTER TO LAUNCH</div>';
  } else if (g.phase === 'paused') {
    ov.className = '';
    ov.innerHTML = '<h1>PAUSED</h1><p>Score ' + g.score + ' · Wave ' + g.wave + '</p><div class="big">PRESS P TO RESUME</div>';
  } else if (g.phase === 'over') {
    ov.className = '';
    ov.innerHTML = '<h1 style="color:#fb7185;text-shadow:0 0 24px #e11d48">DRONE DOWN</h1>' +
      '<p>Final score <b style="color:#fff">' + g.score + '</b> · Best <b style="color:#fff">' + g.best + '</b> · Wave ' + g.wave + '</p>' +
      '<div class="big">PRESS R TO FLY AGAIN</div>';
  } else ov.className = 'hidden';
}

// ---- game object + loop ---------------------------------------------------------
function makeGame(seed) {
  const g = newRun(seed);
  // a few decorative entities on the title screen
  for (let i = 0; i < 5; i++) spawnCrystal(g);
  for (let i = 0; i < 3; i++) spawnRock(g, 'big');
  // methods live on the same object the loop reads, so state stays in sync
  g.startRun = function () {
    const fresh = newRun(g.seed);
    Object.assign(g, fresh);
    g.phase = 'playing';
    renderOverlay(g);
  };
  g.confirm = function () {
    if (g.phase === 'title' || g.phase === 'over') g.startRun();
    else if (g.phase === 'paused') { g.phase = 'playing'; renderOverlay(g); }
  };
  g.togglePause = function () {
    if (g.phase === 'playing') { g.phase = 'paused'; renderOverlay(g); }
    else if (g.phase === 'paused') { g.phase = 'playing'; renderOverlay(g); }
  };
  return g;
}

// ---- deterministic shot mode (?shot=start|play|combo|end&seed=N) ----------------
function runShot(game, shot, seed) {
  const g = game;
  if (shot === 'start') {
    g.phase = 'title';
    for (let i = 0; i < 4; i++) spawnCrystal(g);
    spawnRock(g, 'big'); spawnRock(g, 'med');
  } else if (shot === 'play' || shot === 'combo') {
    g.phase = 'playing';
    // autopilot: chase nearest crystal, fire at nearest rock, fixed ticks
    const ticks = shot === 'combo' ? 60 * 14 : 60 * 9;
    for (let t = 0; t < ticks; t++) {
      const p = g.player;
      let target = null, best = Infinity;
      for (const c of g.crystals) { const d = dist2(c.x, c.y, p.x, p.y); if (d < best) { best = d; target = c; } }
      if (target) {
        mouse.x = target.x; mouse.y = target.y;
        const dx = target.x - p.x, dy = target.y - p.y, dl = Math.hypot(dx, dy) || 1;
        keys['KeyW'] = dy < -20; keys['KeyS'] = dy > 20; keys['KeyA'] = dx < -20; keys['KeyD'] = dx > 20;
      }
      let rock = null; best = Infinity;
      for (const r of g.rocks) { const d = dist2(r.x, r.y, p.x, p.y); if (d < best) { best = d; rock = r; } }
      mouse.down = !!rock && best < 420 * 420;
      if (rock) { mouse.x = rock.x; mouse.y = rock.y; }
      update(g, 1 / 60);
      if (g.phase === 'over') break;
    }
    if (shot === 'combo') { g.combo = 6; g.comboTimer = 3.2; for (let i = 0; i < 5; i++) spawnCrystal(g); }
    mouse.down = false;
    keys['KeyW'] = keys['KeyS'] = keys['KeyA'] = keys['KeyD'] = false;
  } else if (shot === 'end') {
    g.phase = 'over';
    g.score = 2840; g.wave = 4; g.shields = 0;
    burst(g, W / 2, H / 2, '#67e8f9', 40, 300);
  }
  renderHud(g); renderOverlay(g);
  draw(g, ctx);
  window.__shotReady = true;
}

// ---- boot -----------------------------------------------------------------------
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const params = new URLSearchParams(location.search);
const seed = Number(params.get('seed') || 7);
const shot = params.get('shot');
const game = makeGame(seed);
window.__game = game;
setupInput(canvas, game);
renderHud(game); renderOverlay(game);

if (shot) {
  runShot(game, shot, seed);
} else {
  let last = performance.now();
  function frame(now) {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    if (game.phase === 'playing' || game.phase === 'title') update(game, dt);
    // gentle title-screen drift
    if (game.phase === 'title') {
      game.time += dt;
      for (const c of game.crystals) { c.x += c.vx * dt; c.y += c.vy * dt; if (c.x < 16 || c.x > W - 16) c.vx *= -1; if (c.y < 16 || c.y > H - 16) c.vy *= -1; }
      for (const r of game.rocks) { r.x += r.vx * dt; r.y += r.vy * dt; r.rot += r.vr * dt; if (r.x < -70) r.x = W + 60; if (r.x > W + 70) r.x = -60; if (r.y < -70) r.y = H + 60; if (r.y > H + 70) r.y = -60; }
    }
    draw(game, ctx);
    renderHud(game);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}
