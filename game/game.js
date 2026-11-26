/* Golden Hour Approach — an original flight game, written for make.fun's
 * "Make the best flight game" bounty. Plain canvas 2D, no libraries, no
 * network requests, no assets: every pixel and sound is made in this file.
 *
 * You are Kestrel 7, a little red prop plane, alone in a river valley at
 * golden hour. Thread eight golden rings, then land on runway 27 before
 * the sun drops. Keyboard + mouse. ?shot=cover|approach|ring|cockpit
 * poses a scene for screenshots (see stageShot at the bottom).
 */
'use strict';

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const W = 1280, H = 720;
const params = new URLSearchParams(location.search);
const SHOT = params.get('shot') || '';
const SEED = Number(params.get('seed') || 7);

/* ---- deterministic RNG (mulberry32) so every run poses the same valley ---- */
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = mulberry32(SEED * 2654435761);

/* ---- world: a river valley, ~2.4 km long, runway 27 at its far end ---- */
const WORLD = {
  length: 2400,          // metres north (runway heading 270 = west, so "north" is -z)
  width: 1400,
  riverX: -60,           // river snakes down the valley floor
  runway: { x: -40, z: -2050, len: 420, w: 30, hdg: 360 },
};
const TREES = [];
const RINGS = [];

/* Terrain height: valley floor near the river, rising ridges both sides,
 * gentle noise so the silhouette reads at golden hour. */
function terrainH(x, z) {
  const d = Math.abs(x - WORLD.riverX - Math.sin(z * 0.0016) * 90);
  let h = 6 + d * d * 0.00012;
  h += Math.sin(x * 0.011 + 1.7) * Math.cos(z * 0.007 + 0.4) * 7;
  h += Math.sin(x * 0.031 + z * 0.017) * 2.2;
  h += Math.max(0, d - 420) * 0.16;              // ridge walls
  h += Math.max(0, -z - 1800) * 0.02;            // valley rises toward the runway end
  return h;
}

function buildWorld() {
  // Trees: clustered on the valley sides, never on the runway.
  for (let i = 0; i < 420; i++) {
    const x = (rand() - 0.5) * WORLD.width;
    const z = -rand() * WORLD.length;
    if (Math.abs(x - WORLD.runway.x) < 60 && z < -1800) continue;
    if (Math.abs(x - WORLD.riverX) < 26) continue;
    TREES.push({ x, z, h: terrainH(x, z), s: 7 + rand() * 9, tint: rand() });
  }
  // Eight golden rings along the approach, descending toward the runway.
  const ringPath = [
    [140, 150, -260], [-120, 132, -520], [90, 112, -790], [-60, 96, -1050],
    [110, 82, -1300], [-90, 66, -1540], [40, 48, -1760], [-40, 30, -1980],
  ];
  for (const [x, y, z] of ringPath) RINGS.push({ x, y, z, r: 16, got: false, phase: rand() * 6.28 });
}

/* ---- aircraft state ---- */
const plane = {
  x: 30, y: 165, z: 120,        // metres; y is altitude above sea level
  hdg: 355,                     // degrees, 0 = north (-z), runway heading 270
  pitch: -2, roll: 0,           // degrees
  speed: 62,                    // knots
  throttle: 0.62,
  gearDown: true,
  crashed: false, landed: false, finished: false,
  score: 0, rings: 0, time: 0,
  vx: 0, vy: 0,
};
let mode = 'menu';               // menu | flying | paused | crashed | landed
let camMode = 'chase';           // chase | cockpit
let msg = '', msgT = 0;
let soundOn = true;

buildWorld();

/* ---- input ---- */
const keys = {};
let mouseX = null, mouseY = null, mouseSteer = false;
addEventListener('keydown', (e) => {
  keys[e.code] = true;
  if (e.code === 'KeyG' && mode === 'flying') {
    plane.gearDown = !plane.gearDown;
    flash(plane.gearDown ? 'GEAR DOWN' : 'GEAR UP');
  }
  if (e.code === 'KeyC' && mode === 'flying') camMode = camMode === 'chase' ? 'cockpit' : 'chase';
  if (e.code === 'KeyP' && (mode === 'flying' || mode === 'paused')) togglePause();
  if (e.code === 'KeyR') restart();
  if (e.code === 'KeyM') { soundOn = !soundOn; flash(soundOn ? 'SOUND ON' : 'SOUND OFF'); }
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
});
addEventListener('keyup', (e) => { keys[e.code] = false; });
canvas.addEventListener('mousemove', (e) => {
  const r = canvas.getBoundingClientRect();
  mouseX = (e.clientX - r.left) / r.width * W;
  mouseY = (e.clientY - r.top) / r.height * H;
  mouseSteer = true;
});
canvas.addEventListener('mousedown', () => { mouseSteer = true; });
document.getElementById('fly-btn').addEventListener('click', startFlying);

function flash(text) { msg = text; msgT = 2.2; }

/* ---- audio: synthesized engine hum + ring chime, no assets ---- */
let audioCtx = null, engineOsc = null, engineGain = null;
function ensureAudio() {
  if (!soundOn) return;
  try {
    if (!audioCtx) {
      audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      engineOsc = audioCtx.createOscillator();
      engineOsc.type = 'sawtooth';
      engineOsc.frequency.value = 55;
      const lp = audioCtx.createBiquadFilter();
      lp.type = 'lowpass'; lp.frequency.value = 320;
      engineGain = audioCtx.createGain();
      engineGain.gain.value = 0.0;
      engineOsc.connect(lp).connect(engineGain).connect(audioCtx.destination);
      engineOsc.start();
    }
    if (audioCtx.state === 'suspended') audioCtx.resume();
  } catch (e) { /* audio is garnish; the game plays without it */ }
}
function chime() {
  if (!soundOn || !audioCtx) return;
  try {
    const t = audioCtx.currentTime;
    [880, 1318.5].forEach((f, i) => {
      const o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.type = 'sine'; o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t + i * 0.07);
      g.gain.exponentialRampToValueAtTime(0.16, t + i * 0.07 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.07 + 0.5);
      o.connect(g).connect(audioCtx.destination);
      o.start(t + i * 0.07); o.stop(t + i * 0.07 + 0.55);
    });
  } catch (e) { /* ignore */ }
}

/* ---- flight model: arcade, forgiving, honest ---- */
function step(dt) {
  if (mode !== 'flying') return;
  plane.time += dt;
  const k = dt;

  // Throttle.
  if (keys['KeyW']) plane.throttle += 0.35 * k;
  if (keys['KeyS']) plane.throttle -= 0.35 * k;
  if (keys['Space']) plane.throttle += 0.5 * k;
  plane.throttle = Math.max(0, Math.min(1, plane.throttle));

  // Pitch: Up arrow / mouse-up climbs; Down arrow / mouse-down dives.
  let pitchIn = 0;
  if (keys['ArrowUp']) pitchIn += 1;
  if (keys['ArrowDown']) pitchIn -= 1;
  if (mouseSteer && mouseY !== null) pitchIn -= Math.max(-1, Math.min(1, (mouseY - 360) / 260));
  plane.pitch += pitchIn * 14 * k;
  plane.pitch = Math.max(-14, Math.min(16, plane.pitch));

  // Roll / turn: Left/Right arrows or mouse; bank turns the heading.
  let rollIn = 0;
  if (keys['ArrowLeft']) rollIn -= 1;
  if (keys['ArrowRight']) rollIn += 1;
  if (mouseSteer && mouseX !== null) rollIn += Math.max(-1, Math.min(1, (mouseX - 640) / 420));
  plane.roll += rollIn * 55 * k;
  plane.roll = Math.max(-52, Math.min(52, plane.roll));
  plane.roll *= Math.pow(0.35, k);            // gentle auto-level
  plane.hdg = (plane.hdg + plane.roll * 0.42 * k + 360) % 360;

  // Speed: throttle pulls toward its target, climb bleeds speed, dive gains it.
  const target = 38 + plane.throttle * 92;
  plane.speed += (target - plane.speed) * 0.55 * k;
  plane.speed -= Math.sin(plane.pitch * Math.PI / 180) * 26 * k;
  plane.speed = Math.max(34, Math.min(148, plane.speed));
  const stalled = plane.speed < 46 && plane.pitch > 4;

  // Move.
  const hdgR = plane.hdg * Math.PI / 180;
  const v = plane.speed * 0.514;               // m/s
  const climb = Math.sin(plane.pitch * Math.PI / 180) * v - (stalled ? 6 : 0);
  plane.x += Math.sin(hdgR) * Math.cos(plane.pitch * Math.PI / 180) * v * k;
  plane.z -= Math.cos(hdgR) * Math.cos(plane.pitch * Math.PI / 180) * v * k;
  plane.y += climb * k;
  plane.vy = climb;

  // Soft valley walls: steer back inside.
  if (Math.abs(plane.x) > 640) { plane.x = Math.sign(plane.x) * 640; plane.hdg = (plane.hdg + 180) % 360; flash('TURN BACK — VALLEY WALL'); }
  if (plane.z > 260) { plane.z = 260; plane.hdg = 180; }
  if (plane.z < -2350) { plane.z = -2350; plane.hdg = 0; }

  // Rings.
  for (const ring of RINGS) {
    if (ring.got) continue;
    const dx = plane.x - ring.x, dy = plane.y - ring.y, dz = plane.z - ring.z;
    if (dx * dx + dy * dy + dz * dz < ring.r * ring.r * 1.15) {
      ring.got = true;
      plane.rings++;
      plane.score += 250;
      chime();
      flash('RING! +250');
    }
  }

  // Ground / runway.
  const ground = terrainH(plane.x, plane.z);
  const rw = WORLD.runway;
  const onRunway = Math.abs(plane.x - rw.x) < rw.w / 2 + 4 &&
    plane.z < rw.z + rw.len / 2 && plane.z > rw.z - rw.len / 2;
  if (plane.y <= ground + 1.2) {
    if (onRunway && plane.speed < 78 && Math.abs(plane.vy) < 4.5 && plane.gearDown && Math.abs(plane.roll) < 18) {
      land();
    } else {
      crash(onRunway ? 'TOO FAST FOR THE RUNWAY' : 'TERRAIN — YOU HIT THE VALLEY');
    }
  }
  if (plane.y > 420) { plane.y = 420; plane.pitch = Math.min(plane.pitch, 0); }

  if (engineGain) {
    engineGain.gain.value = soundOn ? 0.02 + plane.throttle * 0.035 : 0;
    engineOsc.frequency.value = 48 + plane.throttle * 46 + plane.speed * 0.12;
  }
  if (msgT > 0) msgT -= dt;
}

function land() {
  mode = 'landed';
  plane.landed = true;
  plane.score += 1000 + plane.rings * 100;
  plane.y = terrainH(plane.x, plane.z) + 1.2;
  showOverlay('TOUCHDOWN', 'Runway 36, wheels down, sunset still burning. Score ' + plane.score +
    ' — ' + plane.rings + ' of 8 rings. Press R to fly it again.');
}
function crash(why) {
  mode = 'crashed';
  plane.crashed = true;
  showOverlay('DOWN IN THE VALLEY', why + '. The Kestrel is tough — press R and fly it again.');
}
function startFlying() {
  ensureAudio();
  document.getElementById('overlay').classList.add('hidden');
  document.getElementById('hud').classList.add('on');
  mode = 'flying';
  flash('RINGS AHEAD — FLY THE VALLEY');
}
function togglePause() {
  if (mode === 'flying') { mode = 'paused'; showOverlay('PAUSED', 'Press P to keep flying, R to restart.'); }
  else if (mode === 'paused') {
    document.getElementById('overlay').classList.add('hidden');
    mode = 'flying';
  }
}
function restart() {
  plane.x = 30; plane.y = 165; plane.z = 120; plane.hdg = 355;
  plane.pitch = -2; plane.roll = 0; plane.speed = 62; plane.throttle = 0.62;
  plane.gearDown = true; plane.crashed = false; plane.landed = false;
  plane.score = 0; plane.rings = 0; plane.time = 0;
  for (const r of RINGS) r.got = false;
  document.getElementById('overlay').classList.add('hidden');
  document.getElementById('hud').classList.add('on');
  mode = 'flying';
  flash('RINGS AHEAD — FLY THE VALLEY');
}
function showOverlay(title, sub) {
  const o = document.getElementById('overlay');
  o.querySelector('h1').innerHTML = title.replace(' ', '<br>');
  o.querySelector('.tag').textContent = sub;
  o.querySelector('.controls').style.display = 'none';
  o.querySelector('#fly-btn').textContent = mode === 'landed' ? 'FLY AGAIN' : 'TRY AGAIN';
  o.querySelector('#fly-btn').onclick = restart;
  o.classList.remove('hidden');
}

/* ---- rendering ---- */
const F = 640;                       // focal length (px)
const HORIZON = 330;                 // horizon line at level flight

function camPos() {
  const hdgR = plane.hdg * Math.PI / 180;
  if (camMode === 'cockpit') return { x: plane.x, y: plane.y + 1.1, z: plane.z, hdg: plane.hdg, pitch: plane.pitch, roll: plane.roll };
  // Chase: 9 m behind, 3.5 m above the plane, looking along its heading.
  return {
    x: plane.x - Math.sin(hdgR) * 9, y: plane.y + 3.2, z: plane.z + Math.cos(hdgR) * 9,
    hdg: plane.hdg, pitch: plane.pitch, roll: plane.roll,
  };
}

/* Project a world point into screen space. Returns null behind the camera. */
function project(p, cam) {
  const hdgR = cam.hdg * Math.PI / 180;
  const fx = Math.sin(hdgR), fz = -Math.cos(hdgR);
  const rx = Math.cos(hdgR), rz = Math.sin(hdgR);
  const dx = p.x - cam.x, dy = p.y - cam.y, dz = p.z - cam.z;
  const fwd = dx * fx + dz * fz;
  if (fwd < 2) return null;
  const rgt = dx * rx + dz * rz;
  const up = dy + Math.tan(cam.pitch * Math.PI / 180) * fwd;
  let sx = W / 2 + (rgt / fwd) * F;
  let sy = HORIZON - (up / fwd) * F;
  // Roll the whole frame around the centre.
  const rollR = -cam.roll * Math.PI / 180 * 0.6;
  const cx = sx - W / 2, cy = sy - H / 2;
  const c = Math.cos(rollR), s = Math.sin(rollR);
  sx = W / 2 + cx * c - cy * s;
  sy = H / 2 + cx * s + cy * c;
  return { x: sx, y: sy, d: fwd };
}

function haze(t) { // 0 near -> 1 far: warm golden haze
  const r = Math.round(214 + (255 - 214) * t);
  const g = Math.round(150 + (196 - 150) * t);
  const b = Math.round(74 + (130 - 74) * t);
  return `rgb(${r},${g},${b})`;
}
function mix(a, b, t) {
  return [0, 1, 2].map((i) => Math.round(a[i] + (b[i] - a[i]) * t));
}

function drawSky(cam) {
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#3a1c5e');     // violet dusk above
  g.addColorStop(0.32, '#8a3a6e');
  g.addColorStop(0.48, '#e2603a');  // burning horizon band
  g.addColorStop(0.55, '#ffb347');
  g.addColorStop(0.62, '#7a4a26');  // haze below the horizon
  g.addColorStop(1, '#3d2210');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);

  // Sun: low ahead-left of the approach path, the light the game chases.
  const hdgR = cam.hdg * Math.PI / 180;
  const sunDir = {
    x: cam.x + Math.sin(hdgR) * 4000 - Math.cos(hdgR) * 1500,
    y: cam.y + 300,
    z: cam.z - Math.cos(hdgR) * 4000 - Math.sin(hdgR) * 1500,
  };
  const s = project(sunDir, cam);
  if (s) {
    const glow = ctx.createRadialGradient(s.x, s.y, 10, s.x, s.y, 260);
    glow.addColorStop(0, 'rgba(255,236,170,0.95)');
    glow.addColorStop(0.25, 'rgba(255,190,90,0.55)');
    glow.addColorStop(1, 'rgba(255,150,50,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(s.x - 260, s.y - 260, 520, 520);
    ctx.fillStyle = '#fff3c4';
    ctx.beginPath(); ctx.arc(s.x, s.y, 46, 0, 6.2832); ctx.fill();
    ctx.fillStyle = '#ffdf8a';
    ctx.beginPath(); ctx.arc(s.x, s.y, 58, 0, 6.2832); ctx.globalAlpha = 0.5; ctx.fill(); ctx.globalAlpha = 1;
  }
  // A few high clouds, lit from below.
  ctx.fillStyle = 'rgba(255,190,140,0.28)';
  for (let i = 0; i < 7; i++) {
    const cxp = ((i * 173 + 90) % 1280);
    const cyp = 60 + (i * 47) % 150;
    ctx.beginPath();
    ctx.ellipse(cxp, cyp, 120 + (i % 3) * 40, 10 + (i % 2) * 5, 0, 0, 6.2832);
    ctx.fill();
  }
}

function terrainColor(x, z, h) {
  const river = Math.abs(x - WORLD.riverX - Math.sin(z * 0.0016) * 90);
  if (river < 20 && h < 12) return [64, 110, 150];            // river, catching the sun
  if (h > 95) return [122, 74, 96];                            // high rock, purple in the dusk
  if (h > 55) return [104, 84, 52];                            // dry upper slopes
  const t = Math.max(0, Math.min(1, (h - 6) / 40));
  return mix([86, 122, 52], [196, 158, 74], t);                // valley grass, gold-lit
}

function drawTerrain(cam) {
  // Painter's algorithm: rows far -> near, columns across.
  const rows = 30, cols = 22;
  const depths = [];
  for (let i = 0; i < rows; i++) depths.push(28 * Math.pow(1.16, i)); // 28 m .. ~2.4 km
  for (let ri = rows - 1; ri >= 0; ri--) {
    const d0 = depths[ri], d1 = depths[Math.min(ri + 1, rows - 1)];
    for (let ci = 0; ci < cols; ci++) {
      const a0 = -1 + (ci / cols) * 2, a1 = -1 + ((ci + 1) / cols) * 2;
      const w0 = d0 * 1.05, w1 = d1 * 1.05;
      const pts = [];
      let ok = true;
      for (const [dd, aa] of [[d0, a0], [d0, a1], [d1, a1], [d1, a0]]) {
        const wx = cam.x + Math.sin(cam.hdg * Math.PI / 180) * dd + Math.cos(cam.hdg * Math.PI / 180) * aa * dd * 1.35;
        const wz = cam.z - Math.cos(cam.hdg * Math.PI / 180) * dd + Math.sin(cam.hdg * Math.PI / 180) * aa * dd * 1.35;
        void w0; void w1;
        const p = project({ x: wx, y: terrainH(wx, wz), z: wz }, cam);
        if (!p) { ok = false; break; }
        pts.push(p);
      }
      if (!ok) continue;
      const mx = cam.x + Math.sin(cam.hdg * Math.PI / 180) * d0;
      const mz = cam.z - Math.cos(cam.hdg * Math.PI / 180) * d0;
      const base = terrainColor(mx, mz, terrainH(mx, mz));
      const hz = Math.max(0, Math.min(1, pts[0].d / 2200));
      const col = mix(base, [255, 196, 130], hz * 0.75);
      ctx.fillStyle = `rgb(${col[0]},${col[1]},${col[2]})`;
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < 4; i++) ctx.lineTo(pts[i].x, pts[i].y);
      ctx.closePath(); ctx.fill();
    }
  }
  // Far ridge silhouette: a thin jagged skyline sampled across the valley
  // ~1.6 km out (clamped inside the world), hugging the horizon so the
  // runway and rings in front of it stay visible.
  const farZ = Math.max(-2350, cam.z - Math.cos(cam.hdg * Math.PI / 180) * 1600);
  ctx.fillStyle = 'rgba(72,40,84,0.92)';
  ctx.beginPath();
  let started = false;
  for (let x = -1500; x <= 1500; x += 90) {
    const wx = cam.x + x;
    const wy = Math.min(200, terrainH(wx, farZ) * 1.6 + 30);
    const p = project({ x: wx, y: wy, z: farZ }, cam);
    if (!p) continue;
    if (!started) { ctx.moveTo(p.x, p.y); started = true; }
    else ctx.lineTo(p.x, p.y);
  }
  if (started) {
    ctx.lineTo(W, HORIZON + 80); ctx.lineTo(0, HORIZON + 80);
    ctx.closePath(); ctx.fill();
  }
}

function drawTrees(cam) {
  for (const t of TREES) {
    const p = project({ x: t.x, y: t.h, z: t.z }, cam);
    if (!p || p.d > 520 || p.d < 4) continue;
    const s = (t.s / p.d) * F;
    if (s < 2) continue;
    const hz = Math.min(1, p.d / 500);
    ctx.fillStyle = `rgb(${Math.round(38 + hz * 120)},${Math.round(72 + hz * 90)},${Math.round(34 + hz * 60)})`;
    ctx.beginPath();
    ctx.moveTo(p.x, p.y - s * 2.1);
    ctx.lineTo(p.x - s * 0.75, p.y);
    ctx.lineTo(p.x + s * 0.75, p.y);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = `rgba(255,170,80,${0.5 - hz * 0.3})`;   // sunlit edge
    ctx.beginPath();
    ctx.moveTo(p.x, p.y - s * 2.1);
    ctx.lineTo(p.x + s * 0.75, p.y);
    ctx.lineTo(p.x, p.y);
    ctx.closePath(); ctx.fill();
  }
}

function drawRunway(cam) {
  const rw = WORLD.runway;
  const segs = 14;
  const left = [], right = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const z = rw.z + rw.len / 2 - t * rw.len;
    const gy = terrainH(rw.x, z) + 0.4;
    const l = project({ x: rw.x - rw.w / 2, y: gy, z }, cam);
    const r = project({ x: rw.x + rw.w / 2, y: gy, z }, cam);
    if (l) left.push(l); if (r) right.push(r);
  }
  if (left.length < 2) return;
  ctx.fillStyle = '#3a3a42';
  ctx.beginPath();
  ctx.moveTo(left[0].x, left[0].y);
  for (const p of left) ctx.lineTo(p.x, p.y);
  for (let i = right.length - 1; i >= 0; i--) ctx.lineTo(right[i].x, right[i].y);
  ctx.closePath(); ctx.fill();
  // Centreline dashes.
  ctx.fillStyle = '#f5f0dc';
  for (let i = 0; i < segs; i += 2) {
    const z = rw.z + rw.len / 2 - (i + 0.5) / segs * rw.len;
    const gy2 = terrainH(rw.x, z) + 0.55;
    const a = project({ x: rw.x - 1.2, y: gy2, z: z + 6 }, cam);
    const b = project({ x: rw.x + 1.2, y: gy2, z: z - 6 }, cam);
    if (a && b) ctx.fillRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(a.x - b.x) + 1, Math.abs(a.y - b.y) + 1);
  }
  // Edge lights: warm dots, brighter near the threshold.
  for (let i = 0; i <= 20; i++) {
    const z = rw.z + rw.len / 2 - (i / 20) * rw.len;
    for (const sx of [-1, 1]) {
      const p = project({ x: rw.x + sx * (rw.w / 2 + 1.5), y: terrainH(rw.x, z) + 1, z }, cam);
      if (!p || p.d > 1400) continue;
      const g2 = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, 7);
      g2.addColorStop(0, 'rgba(255,220,130,0.95)');
      g2.addColorStop(1, 'rgba(255,180,60,0)');
      ctx.fillStyle = g2;
      ctx.beginPath(); ctx.arc(p.x, p.y, 7, 0, 6.2832); ctx.fill();
    }
  }
  // Threshold bar + "27" painted on the approach end.
  const th = project({ x: rw.x, y: terrainH(rw.x, rw.z + rw.len / 2 - 14) + 0.6, z: rw.z + rw.len / 2 - 14 }, cam);
  if (th && th.d < 900) {
    ctx.fillStyle = '#ffe9b0';
    ctx.font = `bold ${Math.max(10, Math.round(9000 / th.d))}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillText('36', th.x, th.y);
  }
}

function drawRings(cam) {
  for (const ring of RINGS) {
    if (ring.got) continue;
    const p = project({ x: ring.x, y: ring.y, z: ring.z }, cam);
    if (!p || p.d < 4 || p.d > 1600) continue;
    const rx = (ring.r / p.d) * F;
    const ry = rx * 0.92;
    const pulse = 0.75 + 0.25 * Math.sin(plane.time * 3 + ring.phase);
    const glow = ctx.createRadialGradient(p.x, p.y, rx * 0.4, p.x, p.y, rx * 1.7);
    glow.addColorStop(0, `rgba(255,200,80,${0.28 * pulse})`);
    glow.addColorStop(1, 'rgba(255,180,60,0)');
    ctx.fillStyle = glow;
    ctx.beginPath(); ctx.arc(p.x, p.y, rx * 1.7, 0, 6.2832); ctx.fill();
    ctx.strokeStyle = '#ffcf4d';
    ctx.lineWidth = Math.max(2, rx * 0.14);
    ctx.beginPath(); ctx.ellipse(p.x, p.y, rx, ry, 0, 0, 6.2832); ctx.stroke();
    ctx.strokeStyle = '#fff3c4';
    ctx.lineWidth = Math.max(1, rx * 0.05);
    ctx.beginPath(); ctx.ellipse(p.x, p.y, rx * 0.86, ry * 0.86, 0, 0, 6.2832); ctx.stroke();
  }
}

/* ---- the Kestrel: a little red prop plane, drawn in code ---- */
function drawPlane() {
  ctx.save();
  ctx.translate(W / 2, H * 0.62);
  ctx.rotate(-plane.roll * Math.PI / 180 * 0.85);
  const s = 1.05;
  ctx.scale(s, s);
  // Prop blur disc.
  ctx.fillStyle = 'rgba(230,230,220,0.28)';
  ctx.beginPath(); ctx.ellipse(0, -58, 46, 10, 0, 0, 6.2832); ctx.fill();
  ctx.strokeStyle = 'rgba(40,20,10,0.5)'; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.ellipse(0, -58, 46, 10, 0, 0, 6.2832); ctx.stroke();
  // Wings.
  ctx.fillStyle = '#c22e1f';
  ctx.beginPath();
  ctx.moveTo(-118, -34); ctx.quadraticCurveTo(0, -52, 118, -34);
  ctx.lineTo(104, -14); ctx.quadraticCurveTo(0, -28, -104, -14);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#ffd98a';   // sunlit wing tips
  ctx.beginPath(); ctx.moveTo(-118, -34); ctx.lineTo(-96, -30); ctx.lineTo(-96, -18); ctx.lineTo(-112, -16); ctx.closePath(); ctx.fill();
  ctx.beginPath(); ctx.moveTo(118, -34); ctx.lineTo(96, -30); ctx.lineTo(96, -18); ctx.lineTo(112, -16); ctx.closePath(); ctx.fill();
  // Tail.
  ctx.fillStyle = '#a32418';
  ctx.beginPath(); ctx.moveTo(-34, 62); ctx.lineTo(0, 34); ctx.lineTo(34, 62); ctx.lineTo(20, 72); ctx.lineTo(-20, 72); ctx.closePath(); ctx.fill();
  // Fuselage.
  const fg = ctx.createLinearGradient(-14, 0, 14, 0);
  fg.addColorStop(0, '#8f1f14'); fg.addColorStop(0.5, '#e0402c'); fg.addColorStop(1, '#7c1a10');
  ctx.fillStyle = fg;
  ctx.beginPath();
  ctx.moveTo(0, -78);
  ctx.quadraticCurveTo(15, -40, 13, 10);
  ctx.quadraticCurveTo(11, 52, 0, 74);
  ctx.quadraticCurveTo(-11, 52, -13, 10);
  ctx.quadraticCurveTo(-15, -40, 0, -78);
  ctx.closePath(); ctx.fill();
  // Canopy, catching the sunset.
  const cg = ctx.createLinearGradient(0, -70, 0, -20);
  cg.addColorStop(0, '#ffe9a8'); cg.addColorStop(1, '#e08a3a');
  ctx.fillStyle = cg;
  ctx.beginPath(); ctx.ellipse(0, -46, 9, 20, 0, 0, 6.2832); ctx.fill();
  // Registration.
  ctx.fillStyle = '#ffe9b0';
  ctx.font = 'bold 11px sans-serif'; ctx.textAlign = 'center';
  ctx.fillText('KESTREL 7', 0, 44);
  ctx.restore();
}

/* ---- cockpit view: lit instruments under the windshield ---- */
function drawCockpit(cam) {
  // Glareshield + panel.
  ctx.fillStyle = '#241610';
  ctx.beginPath(); ctx.moveTo(0, H); ctx.lineTo(0, 560); ctx.quadraticCurveTo(W / 2, 500, W, 560); ctx.lineTo(W, H); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#160d08';
  ctx.fillRect(0, 600, W, 120);
  ctx.strokeStyle = 'rgba(255,180,100,0.35)'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(0, 600); ctx.lineTo(W, 600); ctx.stroke();

  function dial(cx, cy, r, label, valueText, needleAngle) {
    ctx.fillStyle = '#0e0a06';
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, 6.2832); ctx.fill();
    ctx.strokeStyle = '#ffb45e'; ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, 6.2832); ctx.stroke();
    ctx.fillStyle = 'rgba(255,200,110,0.9)';
    for (let i = 0; i < 12; i++) {
      const a = i * Math.PI / 6;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * (r - 4), cy + Math.sin(a) * (r - 4));
      ctx.lineTo(cx + Math.cos(a) * (r - 9), cy + Math.sin(a) * (r - 9));
      ctx.stroke();
    }
    ctx.strokeStyle = '#ffe9b0'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(needleAngle) * (r - 10), cy + Math.sin(needleAngle) * (r - 10));
    ctx.stroke();
    ctx.fillStyle = '#ffd98a'; ctx.font = 'bold 13px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText(label, cx, cy + r + 16);
    ctx.font = 'bold 15px sans-serif';
    ctx.fillText(valueText, cx, cy + 6);
  }
  const ft = Math.round(plane.y * 3.28084);
  dial(300, 645, 42, 'ALT ft', String(ft), -Math.PI / 2 + (ft % 1000) / 1000 * Math.PI * 2);
  dial(430, 645, 42, 'SPD kt', String(Math.round(plane.speed)), -Math.PI / 2 + (plane.speed / 150) * Math.PI * 2);
  dial(560, 645, 42, 'HDG', String(Math.round(plane.hdg)).padStart(3, '0'), -Math.PI / 2 + (plane.hdg / 360) * Math.PI * 2);
  // Attitude indicator: a little horizon ball that tilts with the plane.
  ctx.save();
  ctx.translate(700, 645);
  ctx.fillStyle = '#0e0a06'; ctx.beginPath(); ctx.arc(0, 0, 42, 0, 6.2832); ctx.fill();
  ctx.strokeStyle = '#ffb45e'; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.arc(0, 0, 42, 0, 6.2832); ctx.stroke();
  ctx.beginPath(); ctx.arc(0, 0, 38, 0, 6.2832); ctx.clip();
  ctx.rotate(-plane.roll * Math.PI / 180);
  const py = -plane.pitch * 2.2;
  ctx.fillStyle = '#7a86c8'; ctx.fillRect(-42, -42 + py, 84, 42 - py + 42);
  ctx.fillStyle = '#8a5a2e'; ctx.fillRect(-42, py, 84, 84);
  ctx.fillStyle = '#ffe9b0'; ctx.fillRect(-42, py - 2, 84, 4);
  ctx.restore();
  ctx.fillStyle = '#ffd98a'; ctx.font = 'bold 13px sans-serif'; ctx.textAlign = 'center';
  ctx.fillText('ATT', 700, 703);
  dial(830, 645, 42, 'VSI', (plane.vy >= 0 ? '+' : '') + Math.round(plane.vy * 196), -Math.PI / 2 + Math.max(-1, Math.min(1, plane.vy / 12)) * 1.2);
  dial(960, 645, 42, 'THR %', String(Math.round(plane.throttle * 100)), -Math.PI / 2 + plane.throttle * Math.PI * 2);
  // Yoke.
  ctx.strokeStyle = '#3a2a1c'; ctx.lineWidth = 14; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(W / 2 - 70, 720); ctx.quadraticCurveTo(W / 2, 660 + plane.pitch, W / 2 + 70, 720); ctx.stroke();
  ctx.strokeStyle = '#5a3a22'; ctx.lineWidth = 10;
  ctx.beginPath(); ctx.moveTo(W / 2 - 70, 720); ctx.quadraticCurveTo(W / 2, 660 + plane.pitch, W / 2 + 70, 720); ctx.stroke();
}

/* ---- HUD (DOM) ---- */
const el = (id) => document.getElementById(id);
function updateHud() {
  el('hud-alt').textContent = Math.round(plane.y * 3.28084).toLocaleString('en-US');
  el('hud-vsi').textContent = (plane.vy >= 0 ? '+' : '') + Math.round(plane.vy * 196.85);
  el('hud-spd').textContent = Math.round(plane.speed);
  el('hud-hdg').textContent = String(Math.round(plane.hdg)).padStart(3, '0');
  el('hud-thr').textContent = Math.round(plane.throttle * 100) + '%';
  el('hud-thr-fill').style.width = (plane.throttle * 100) + '%';
  el('hud-rings').textContent = plane.rings + ' / ' + RINGS.length;
  el('hud-score').textContent = plane.score.toLocaleString('en-US');
  el('hud-gear').textContent = plane.gearDown ? 'GEAR DOWN' : 'GEAR UP';
  el('hud-gear').classList.toggle('up', !plane.gearDown);
  el('hud-msg').textContent = msgT > 0 ? msg : '';
}

/* ---- frame ---- */
let lastT = 0, frames = 0;
function frame(t) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.05, (t - lastT) / 1000 || 0.016);
  lastT = t;
  if (mode === 'flying') step(dt);
  const cam = camPos();
  drawSky(cam);
  drawTerrain(cam);
  drawRunway(cam);
  drawTrees(cam);
  drawRings(cam);
  if (camMode === 'chase' && mode !== 'menu') drawPlane();
  if (camMode === 'cockpit' && mode !== 'menu') drawCockpit(cam);
  if (mode === 'menu') {
    // Menu backdrop: slow cinematic drift over the valley.
    plane.hdg = (plane.hdg + dt * 1.2) % 360;
  }
  updateHud();
  frames++;
  if (frames === 5) window.__shotReady = true;
}

/* ---- ?shot= staging: pose a scene exactly as the game renders it ---- */
function stageShot() {
  if (!SHOT) return;
  document.getElementById('overlay').classList.add('hidden');
  document.getElementById('hud').classList.add('on');
  mode = 'flying';
  ensureAudio();
  const poses = {
    cover:    { x: 60, y: 118, z: -860, hdg: 352, pitch: -2, roll: -6, speed: 88, throttle: 0.62 },
    approach: { x: 55, y: 58, z: -1700, hdg: 350, pitch: -3, roll: 0, speed: 74, throttle: 0.45 },
    ring:     { x: 96, y: 82, z: -1270, hdg: 348, pitch: -1, roll: 8, speed: 92, throttle: 0.66 },
    cockpit:  { x: 55, y: 58, z: -1600, hdg: 350, pitch: -3, roll: 0, speed: 74, throttle: 0.45 },
  };
  const p = poses[SHOT] || poses.cover;
  Object.assign(plane, p);
  plane.rings = SHOT === 'cover' ? 3 : SHOT === 'ring' ? 5 : 2;
  plane.score = plane.rings * 250;
  for (let i = 0; i < plane.rings; i++) RINGS[i].got = true;
  if (SHOT === 'cockpit') camMode = 'cockpit';
  if (SHOT === 'ring') flash('RING AHEAD');
  if (SHOT === 'approach') flash('RUNWAY 36 — CLEARED TO LAND');
  msgT = 99; // keep the staged caption on for the screenshot
}

stageShot();
requestAnimationFrame(frame);
