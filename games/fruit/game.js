import * as THREE from 'three';

/* ============================================================================
   Night Market Blade — High-FPS 3D Fruit Slicer (Phone Sword Controller)
   Original palette: Indigo #1B1B4B, Lantern Orange #FF8A3D,
   Watermelon Pink #FF4D6D, Lime #B6F23C, Warm Cream #FFF1D6, Cyan #38BDF8.
   ============================================================================ */
const COLORS = {
  indigo: 0x1b1b4b,
  orange: 0xff8a3d,
  pink: 0xff4d6d,
  lime: 0xb6f23c,
  cream: 0xfff1d6,
  cyan: 0x38bdf8
};

const PEER_PREFIX = 'arunk-nmb-';
let activeIceConfig = {
  iceTransportPolicy: 'all', // always try direct host/srflx BEFORE relay
  iceCandidatePoolSize: 2,
  iceServers: [
    { urls: 'stun:stun.cloudflare.com:3478' },
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' }
  ]
};

async function loadIceConfig() {
  try {
    const r = await fetch('/turn-creds', { cache: 'no-store' });
    if (!r.ok) return activeIceConfig;
    const data = await r.json();
    if (data && Array.isArray(data.iceServers) && data.iceServers.length > 0) {
      activeIceConfig = {
        iceTransportPolicy: 'all',
        iceCandidatePoolSize: 2,
        iceServers: data.iceServers
      };
    }
  } catch {}
  return activeIceConfig;
}

function countSdpCandidates(sdp) {
  const counts = { host: 0, srflx: 0, relay: 0 };
  if (!sdp) return counts;
  const re = /typ (host|srflx|relay)/g;
  let m;
  while ((m = re.exec(sdp)) !== null) counts[m[1]] += 1;
  return counts;
}

let iceStatsTimer = null;
function startIceStatsMonitor(pc) {
  if (iceStatsTimer) clearInterval(iceStatsTimer);
  const poll = async () => {
    if (!pc || pc.connectionState === 'closed') return;
    try {
      const stats = await pc.getStats();
      let pair = null;
      stats.forEach((r) => {
        if (r.type === 'candidate-pair' && r.state === 'succeeded' && (r.nominated || r.selected)) {
          pair = r;
        }
      });
      if (!pair) {
        stats.forEach((r) => {
          if (!pair && r.type === 'candidate-pair' && r.state === 'succeeded') pair = r;
        });
      }
      if (pair) {
        const local = stats.get(pair.localCandidateId);
        const remote = stats.get(pair.remoteCandidateId);
        const lType = local ? local.candidateType : '?';
        const rType = remote ? remote.candidateType : '?';
        const proto = local && local.protocol ? local.protocol : '';
        phone.icePath = lType;
        candValEl.textContent = `${lType}->${rType} ${proto}`.trim();
        candValEl.style.color = (lType === 'relay' || rType === 'relay') ? '#FF8A3D' : '#B6F23C';
        inputLabelEl.textContent = `P2P (${lType})`;
      }
    } catch {}
  };
  poll();
  iceStatsTimer = setInterval(poll, 2000);
}

const BEST_KEYS = {
  rush60: 'nmb_best_60',
  endless: 'nmb_best_endless'
};

/* ── DOM References ── */
const sceneContainer = document.getElementById('scene-container');
const fxFlash = document.getElementById('fx-flash');
const connectionPill = document.getElementById('connection-pill');
const connectionText = document.getElementById('connection-text');
const scoreValEl = document.getElementById('score-val');
const modeLblEl = document.getElementById('mode-lbl');
const timerValEl = document.getElementById('timer-val');
const bestValEl = document.getElementById('best-val');
const lifeEls = [
  document.getElementById('life-0'),
  document.getElementById('life-1'),
  document.getElementById('life-2')
];
const comboPopEl = document.getElementById('combo-pop');

const startOverlay = document.getElementById('start-overlay');
const btnPlay60 = document.getElementById('btn-play-60');
const btnPlayEndless = document.getElementById('btn-play-endless');
const best60Lbl = document.getElementById('best-60-label');
const bestEndlessLbl = document.getElementById('best-endless-label');

const gameoverOverlay = document.getElementById('gameover-overlay');
const gameoverReasonEl = document.getElementById('gameover-reason');
const gameoverTitleEl = document.getElementById('gameover-title');
const goScoreEl = document.getElementById('go-score');
const goBestEl = document.getElementById('go-best');
const goComboEl = document.getElementById('go-combo');
const btnReplay = document.getElementById('btn-replay');
const btnMenu = document.getElementById('btn-menu');

const inputLabelEl = document.getElementById('input-label');
const candValEl = document.getElementById('cand-val');
const fpsValEl = document.getElementById('fps-val');
const delayValEl = document.getElementById('delay-val');
const ageValEl = document.getElementById('age-val');
const verdictValEl = document.getElementById('verdict-val');
const hzValEl = document.getElementById('hz-val');
const swingFillEl = document.getElementById('swing-fill');

const btnPair = document.getElementById('btn-pair');
const btnCloseQr = document.getElementById('btn-close-qr');
const qrPanel = document.getElementById('qr-panel');
const qrcodeEl = document.getElementById('qrcode');
const roomCodeEl = document.getElementById('room-code');
const btnNewRoom = document.getElementById('btn-new-room');
const controllerUrlInput = document.getElementById('controller-url-input');
const btnCopyUrl = document.getElementById('btn-copy-url');
const qrFooter = document.getElementById('qr-footer');

const btnMute = document.getElementById('btn-mute');
const iconSoundOn = document.getElementById('icon-sound-on');
const iconSoundOff = document.getElementById('icon-sound-off');
const btnRecenter = document.getElementById('btn-recenter');
const btnMouse = document.getElementById('btn-mouse');
const btnRestartHud = document.getElementById('btn-restart-hud');

/* ============================================================================
   Festival Web Audio Engine (Slices, Wet Splashes, Firecracker & Speeding Drums)
   ============================================================================ */
const sound = {
  ctx: null,
  noiseBuf: null,
  muted: false,
  drumStep: 0,
  drumTimer: 0,
  ensure() {
    if (this.muted) return null;
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) {
        this.ctx = new AC();
        const len = Math.floor(this.ctx.sampleRate * 0.5);
        this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
        const ch = this.noiseBuf.getChannelData(0);
        for (let i = 0; i < len; i++) ch[i] = Math.random() * 2 - 1;
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  },
  slice(combo = 1, sliceTier = 0) {
    const ctx = this.ensure();
    if (!ctx || !this.noiseBuf) return;
    const t = ctx.currentTime;
    // Ultra-crisp "sat-sat!" fast chef knife snick
    const n = ctx.createBufferSource();
    n.buffer = this.noiseBuf;
    const f = ctx.createBiquadFilter();
    f.type = 'highpass';
    f.frequency.setValueAtTime(2600 + sliceTier * 700 + Math.min(1400, combo * 140), t);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.18, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.055);
    n.connect(f).connect(g).connect(ctx.destination);
    n.start(t);
    n.stop(t + 0.062);

    // Tight rising pitch pop for rapid consecutive slices
    const osc = ctx.createOscillator();
    const og = ctx.createGain();
    osc.type = 'triangle';
    const base = 520 + sliceTier * 130 + Math.min(8, combo) * 55;
    osc.frequency.setValueAtTime(base, t);
    osc.frequency.exponentialRampToValueAtTime(base * 1.55, t + 0.048);
    og.gain.setValueAtTime(0.09, t);
    og.gain.exponentialRampToValueAtTime(0.001, t + 0.06);
    osc.connect(og).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.065);
  },
  splash() {
    const ctx = this.ensure();
    if (!ctx || !this.noiseBuf) return;
    const t = ctx.currentTime;
    const n = ctx.createBufferSource();
    n.buffer = this.noiseBuf;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.setValueAtTime(950, t);
    f.frequency.exponentialRampToValueAtTime(380, t + 0.16);
    f.Q.setValueAtTime(2.6, t);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.15, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
    n.connect(f).connect(g).connect(ctx.destination);
    n.start(t);
    n.stop(t + 0.19);
  },
  whoosh() {
    const ctx = this.ensure();
    if (!ctx || !this.noiseBuf) return;
    const t = ctx.currentTime;
    const n = ctx.createBufferSource();
    n.buffer = this.noiseBuf;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.setValueAtTime(420, t);
    f.frequency.exponentialRampToValueAtTime(1150, t + 0.07);
    f.Q.setValueAtTime(1.5, t);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(0.055, t + 0.025);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.12);
    n.connect(f).connect(g).connect(ctx.destination);
    n.start(t);
    n.stop(t + 0.13);
  },
  firecracker() {
    const ctx = this.ensure();
    if (!ctx || !this.noiseBuf) return;
    const t = ctx.currentTime;
    const n = ctx.createBufferSource();
    n.buffer = this.noiseBuf;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.setValueAtTime(1200, t);
    f.frequency.exponentialRampToValueAtTime(110, t + 0.36);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.36, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.38);
    n.connect(f).connect(g).connect(ctx.destination);
    n.start(t);
    n.stop(t + 0.4);

    const boom = ctx.createOscillator();
    const bg = ctx.createGain();
    boom.type = 'sine';
    boom.frequency.setValueAtTime(135, t);
    boom.frequency.exponentialRampToValueAtTime(38, t + 0.32);
    bg.gain.setValueAtTime(0.35, t);
    bg.gain.exponentialRampToValueAtTime(0.001, t + 0.35);
    boom.connect(bg).connect(ctx.destination);
    boom.start(t);
    boom.stop(t + 0.36);
  },
  firework(size = 1) {
    const ctx = this.ensure();
    if (!ctx || !this.noiseBuf) return;
    const t = ctx.currentTime;
    const n = ctx.createBufferSource();
    n.buffer = this.noiseBuf;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.setValueAtTime(1800, t);
    f.Q.setValueAtTime(1.1, t);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.08 * Math.min(1.6, size), t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.28);
    n.connect(f).connect(g).connect(ctx.destination);
    n.start(t);
    n.stop(t + 0.3);
  },
  lanternOut() {
    const ctx = this.ensure();
    if (!ctx) return;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(320, t);
    osc.frequency.exponentialRampToValueAtTime(150, t + 0.22);
    g.gain.setValueAtTime(0.11, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.24);
    osc.connect(g).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.26);
  },
  drumTick(dt, speedMult, playing) {
    if (!playing || this.muted || !this.ctx || this.ctx.state !== 'running') return;
    const beatSec = Math.max(0.19, 0.38 / Math.max(1, speedMult * 0.85));
    this.drumTimer -= dt;
    if (this.drumTimer > 0) return;
    this.drumTimer = beatSec;
    const step = this.drumStep % 8;
    this.drumStep += 1;
    const t = this.ctx.currentTime;
    // Light festival pattern: warm low taiko + crisp wooden rim clack
    if (step === 0 || step === 3 || step === 4 || step === 6) {
      const o = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      o.type = 'sine';
      const hi = step === 4 || step === 6;
      o.frequency.setValueAtTime(hi ? 145 : 112, t);
      o.frequency.exponentialRampToValueAtTime(hi ? 74 : 58, t + 0.11);
      g.gain.setValueAtTime(step === 0 ? 0.08 : 0.052, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.13);
      o.connect(g).connect(this.ctx.destination);
      o.start(t);
      o.stop(t + 0.14);
    }
    if (step === 2 || step === 5 || step === 7) {
      const c = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      c.type = 'triangle';
      c.frequency.setValueAtTime(step === 7 ? 780 : 620, t);
      c.frequency.exponentialRampToValueAtTime(340, t + 0.035);
      g.gain.setValueAtTime(0.032, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.045);
      c.connect(g).connect(this.ctx.destination);
      c.start(t);
      c.stop(t + 0.05);
    }
  }
};

window.addEventListener('pointerdown', () => sound.ensure(), { once: true });
btnMute.addEventListener('click', () => {
  sound.muted = !sound.muted;
  iconSoundOn.hidden = sound.muted;
  iconSoundOff.hidden = !sound.muted;
});

/* ============================================================================
   High-FPS 3D Scene — Night Market Fruit Stall
   ============================================================================ */
const scene = new THREE.Scene();
scene.background = new THREE.Color(COLORS.indigo);
scene.fog = new THREE.Fog(COLORS.indigo, 9, 24);

const camera = new THREE.PerspectiveCamera(48, window.innerWidth / window.innerHeight, 0.05, 40);
camera.position.set(0, 1.35, 5.2);
camera.lookAt(0, 1.25, 0);

// No expensive shadowMap pass => locked smooth 60 FPS on any laptop!
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
sceneContainer.appendChild(renderer.domElement);

scene.add(new THREE.HemisphereLight(0xfff1d6, 0x262266, 1.25));
const keyLight = new THREE.DirectionalLight(0xffd6a5, 1.35);
keyLight.position.set(3, 5, 5);
scene.add(keyLight);
const cyanRim = new THREE.DirectionalLight(0x38bdf8, 0.72);
cyanRim.position.set(-4, 2.5, 2.5);
scene.add(cyanRim);

/* ── Deep Indigo Sky Backdrop with Soft Bokeh Festival Lights ── */
function createSkyTexture() {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 512;
  const ctx = c.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, 0, 512);
  g.addColorStop(0, '#0f0f30');
  g.addColorStop(0.55, '#1B1B4B');
  g.addColorStop(1, '#2b2260');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 1024, 512);

  // Soft warm circular bokeh discs (aspect-matched so circles stay perfectly round!)
  const bokehCols = ['rgba(255,138,61,0.18)', 'rgba(255,77,109,0.13)', 'rgba(182,242,60,0.09)', 'rgba(255,241,214,0.14)'];
  for (let i = 0; i < 38; i++) {
    ctx.fillStyle = bokehCols[i % bokehCols.length];
    ctx.beginPath();
    ctx.arc(Math.random() * 1024, 50 + Math.random() * 410, 10 + Math.random() * 24, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const skyPlane = new THREE.Mesh(
  new THREE.PlaneGeometry(26, 13),
  new THREE.MeshBasicMaterial({ map: createSkyTexture() })
);
skyPlane.position.set(0, 2.0, -7.2);
scene.add(skyPlane);

/* ── Stall Awning, Wooden Pillars, Counter & Hanging Paper Lanterns ── */
const woodMat = new THREE.MeshStandardMaterial({ color: 0x6b3e26, roughness: 0.78 });
const woodDarkMat = new THREE.MeshStandardMaterial({ color: 0x452514, roughness: 0.85 });

// Left & right stall pillars
[-4.2, 4.2].forEach((px) => {
  const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.28, 7.0, 0.28), woodDarkMat);
  pillar.position.set(px, 1.3, -2.5);
  scene.add(pillar);
});

// Wooden fruit counter across bottom
const counterTop = new THREE.Mesh(new THREE.BoxGeometry(11.5, 0.22, 2.2), woodMat);
counterTop.position.set(0, -1.05, -1.5);
scene.add(counterTop);
const counterFront = new THREE.Mesh(new THREE.BoxGeometry(11.2, 1.4, 0.22), woodDarkMat);
counterFront.position.set(0, -1.8, -0.5);
scene.add(counterFront);

// Subtle decorative crate trim on counter
const trimMat = new THREE.MeshStandardMaterial({ color: COLORS.orange, roughness: 0.6 });
const trimStrip = new THREE.Mesh(new THREE.BoxGeometry(11.3, 0.08, 0.24), trimMat);
trimStrip.position.set(0, -1.16, -0.49);
scene.add(trimStrip);

// Hanging stall paper lanterns (sway gently!)
const lanterns = [];
const lanternGeo = new THREE.SphereGeometry(0.28, 12, 10);
lanternGeo.scale(0.95, 1.15, 0.95);
const lanternCols = [COLORS.orange, COLORS.pink, COLORS.cream, COLORS.orange, COLORS.pink];
const cordMat = new THREE.MeshBasicMaterial({ color: 0x3b2a58 });

// String cable curve
const cablePts = [];
for (let i = 0; i <= 16; i++) {
  const x = -4.2 + (8.4 * i) / 16;
  const y = 3.45 - Math.sin((i / 16) * Math.PI) * 0.45;
  cablePts.push(new THREE.Vector3(x, y, -2.4));
}
scene.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(cablePts), cordMat));

[-3.1, -1.55, 0, 1.55, 3.1].forEach((lx, i) => {
  const t = (lx + 4.2) / 8.4;
  const yAnchor = 3.45 - Math.sin(t * Math.PI) * 0.45;
  const pivot = new THREE.Group();
  pivot.position.set(lx, yAnchor, -2.4);

  const lMat = new THREE.MeshBasicMaterial({ color: lanternCols[i] });
  const body = new THREE.Mesh(lanternGeo, lMat);
  body.position.y = -0.36;
  pivot.add(body);

  const glow = new THREE.Mesh(
    new THREE.SphereGeometry(0.46, 10, 8),
    new THREE.MeshBasicMaterial({ color: lanternCols[i], transparent: true, opacity: 0.20, depthWrite: false })
  );
  glow.position.y = -0.36;
  pivot.add(glow);

  const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.06, 8), woodDarkMat);
  cap.position.y = -0.05;
  pivot.add(cap);

  const tassel = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.015, 0.22, 6), new THREE.MeshBasicMaterial({ color: COLORS.orange }));
  tassel.position.y = -0.78;
  pivot.add(tassel);

  scene.add(pivot);
  lanterns.push({ pivot, phase: i * 1.15 });
});

/* ============================================================================
   Original 3D Chef's Blade + Zero-Allocation Glowing Cyan Trail
   ============================================================================ */
const SWORD_BASE_Y = -0.86; // anchored cleanly at the bottom wooden counter!
const swordRoot = new THREE.Group();
swordRoot.position.set(0, SWORD_BASE_Y, 1.55);
scene.add(swordRoot);

const swordTilt = new THREE.Group();
swordRoot.add(swordTilt);

// Broad heroic chef's blade silhouette reaching from bottom counter up past the lanterns
const bladeShape = new THREE.Shape();
bladeShape.moveTo(-0.105, 0.0);
bladeShape.lineTo(0.115, 0.0);
bladeShape.quadraticCurveTo(0.14, 1.05, 0.07, 2.15);
bladeShape.lineTo(-0.04, 2.45);
bladeShape.quadraticCurveTo(-0.15, 1.48, -0.105, 0.0);

const bladeGeo = new THREE.ExtrudeGeometry(bladeShape, {
  depth: 0.016,
  bevelEnabled: true,
  bevelSize: 0.01,
  bevelThickness: 0.01,
  bevelSegments: 1
});
bladeGeo.translate(0, 0, -0.008);

const steelMat = new THREE.MeshStandardMaterial({
  color: 0xf1f5f9,
  metalness: 0.88,
  roughness: 0.18,
  emissive: COLORS.cyan,
  emissiveIntensity: 0.14
});
swordTilt.add(new THREE.Mesh(bladeGeo, steelMat));

// Glowing cyan razor edge highlight
const razorEdge = new THREE.Mesh(
  new THREE.BoxGeometry(0.018, 2.28, 0.028),
  new THREE.MeshBasicMaterial({ color: 0x67e8f9 })
);
razorEdge.position.set(-0.106, 1.15, 0);
razorEdge.rotation.z = -0.02;
swordTilt.add(razorEdge);

// Dark walnut handle with warm cream rivets
const bolster = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.09, 0.06), new THREE.MeshStandardMaterial({ color: 0x94a3b8, metalness: 0.8, roughness: 0.25 }));
bolster.position.set(0.01, -0.02, 0);
swordTilt.add(bolster);

const handle = new THREE.Mesh(new THREE.BoxGeometry(0.105, 0.48, 0.062), new THREE.MeshStandardMaterial({ color: 0x3b1f14, roughness: 0.65 }));
handle.position.set(0.02, -0.28, 0);
swordTilt.add(handle);

const rivetMat = new THREE.MeshBasicMaterial({ color: COLORS.cream });
[-0.16, -0.28, -0.40].forEach((ry) => {
  const rv = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.072, 8), rivetMat);
  rv.rotation.x = Math.PI / 2;
  rv.position.set(0.02, ry, 0);
  swordTilt.add(rv);
});

const bladeTipLocal = new THREE.Vector3(-0.04, 2.45, 0);
const bladeBaseLocal = new THREE.Vector3(0.0, 0.04, 0);

// Zero-allocation circular ring buffer for buttery-smooth glowing cyan trail!
const TRAIL_MAX = 20;
const trailBuf = Array.from({ length: TRAIL_MAX }, () => ({
  tip: new THREE.Vector3(0, 1.5, 1.55),
  base: new THREE.Vector3(0, SWORD_BASE_Y, 1.55),
  energy: 0
}));
let trailHead = 0;

const trailPositions = new Float32Array((TRAIL_MAX - 1) * 6 * 3);
const trailColors = new Float32Array((TRAIL_MAX - 1) * 6 * 3);
const trailGeo = new THREE.BufferGeometry();
trailGeo.setAttribute('position', new THREE.BufferAttribute(trailPositions, 3));
trailGeo.setAttribute('color', new THREE.BufferAttribute(trailColors, 3));
const trailMat = new THREE.MeshBasicMaterial({
  vertexColors: true,
  transparent: true,
  opacity: 0.82,
  side: THREE.DoubleSide,
  depthWrite: false,
  blending: THREE.AdditiveBlending
});
const trailMesh = new THREE.Mesh(trailGeo, trailMat);
trailMesh.frustumCulled = false;
scene.add(trailMesh);

const _tipW = new THREE.Vector3();
const _baseW = new THREE.Vector3();
const _prevTipW = new THREE.Vector3(0, 1.5, 1.55);
const _prevBaseW = new THREE.Vector3(0, SWORD_BASE_Y, 1.55);
const _currSlashPos = new THREE.Vector3();
const _prevSlashPos = new THREE.Vector3();
const _slashDir = new THREE.Vector2(1, 0);
let _hasPrevBlade = false;

function updateSwordTrail(swingEnergy) {
  swordRoot.updateMatrixWorld(true);
  swordTilt.localToWorld(_tipW.copy(bladeTipLocal));
  swordTilt.localToWorld(_baseW.copy(bladeBaseLocal));

  trailHead = (trailHead - 1 + TRAIL_MAX) % TRAIL_MAX;
  const slot = trailBuf[trailHead];
  slot.tip.copy(_tipW);
  slot.base.copy(_baseW);
  slot.energy = Math.min(1, swingEnergy);

  let ptr = 0;
  for (let i = 0; i < TRAIL_MAX - 1; i++) {
    const a = trailBuf[(trailHead + i) % TRAIL_MAX];
    const b = trailBuf[(trailHead + i + 1) % TRAIL_MAX];
    const fa = Math.pow(1 - i / TRAIL_MAX, 1.45) * (0.25 + a.energy * 0.75);
    const fb = Math.pow(1 - (i + 1) / TRAIL_MAX, 1.45) * (0.25 + b.energy * 0.75);

    // Cyan glowing blade trail (#38BDF8 -> #67E8F9 -> white core)
    const ar = 0.22 * fa, ag = 0.84 * fa, ab = 1.0 * fa;
    const br = 0.14 * fb, bg = 0.65 * fb, bb = 0.98 * fb;

    const verts = [a.base, a.tip, b.tip, a.base, b.tip, b.base];
    const cols = [
      [ar * 0.15, ag * 0.2, ab * 0.25], [ar, ag, ab], [br, bg, bb],
      [ar * 0.15, ag * 0.2, ab * 0.25], [br, bg, bb], [br * 0.15, bg * 0.2, bb * 0.25]
    ];
    for (let v = 0; v < 6; v++) {
      trailPositions[ptr] = verts[v].x;
      trailPositions[ptr + 1] = verts[v].y;
      trailPositions[ptr + 2] = verts[v].z;
      trailColors[ptr] = cols[v][0];
      trailColors[ptr + 1] = cols[v][1];
      trailColors[ptr + 2] = cols[v][2];
      ptr += 3;
    }
  }
  trailGeo.attributes.position.needsUpdate = true;
  trailGeo.attributes.color.needsUpdate = true;
  steelMat.emissiveIntensity = 0.12 + Math.min(1, swingEnergy) * 0.65;
}

/* ============================================================================
   6 Distinct Fruits (Custom Outer & Inside Textures) + Firecracker Bomb
   ============================================================================ */
function makeCanvasTex(drawFn) {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  drawFn(c.getContext('2d'));
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const FRUIT_DEFS = [
  {
    name: 'watermelon',
    radius: 0.42,
    juiceHex: 0xff4d6d,
    outerMat: new THREE.MeshStandardMaterial({
      roughness: 0.45,
      map: makeCanvasTex((ctx) => {
        ctx.fillStyle = '#1f7a38'; ctx.fillRect(0, 0, 128, 128);
        ctx.fillStyle = '#52c44d';
        for (let x = 0; x < 128; x += 24) ctx.fillRect(x, 0, 10, 128);
      })
    }),
    innerMat: new THREE.MeshBasicMaterial({
      map: makeCanvasTex((ctx) => {
        ctx.fillStyle = '#2d9348'; ctx.beginPath(); ctx.arc(64, 64, 64, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#fff1d6'; ctx.beginPath(); ctx.arc(64, 64, 56, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#FF4D6D'; ctx.beginPath(); ctx.arc(64, 64, 51, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#1b1b2f';
        for (let i = 0; i < 10; i++) {
          const a = (i / 10) * Math.PI * 2;
          ctx.beginPath(); ctx.ellipse(64 + Math.cos(a) * 28, 64 + Math.sin(a) * 28, 4, 2.5, a, 0, Math.PI * 2); ctx.fill();
        }
      })
    })
  },
  {
    name: 'mango',
    radius: 0.34,
    juiceHex: 0xffb703,
    outerMat: new THREE.MeshStandardMaterial({
      roughness: 0.38,
      map: makeCanvasTex((ctx) => {
        const g = ctx.createLinearGradient(0, 0, 128, 128);
        g.addColorStop(0, '#ff4d6d'); g.addColorStop(0.45, '#ff8a3d'); g.addColorStop(1, '#facc15');
        ctx.fillStyle = g; ctx.fillRect(0, 0, 128, 128);
      })
    }),
    innerMat: new THREE.MeshBasicMaterial({
      map: makeCanvasTex((ctx) => {
        ctx.fillStyle = '#ff8a3d'; ctx.beginPath(); ctx.arc(64, 64, 64, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#ffb703'; ctx.beginPath(); ctx.arc(64, 64, 54, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#fff1d6'; ctx.beginPath(); ctx.ellipse(64, 64, 18, 28, 0, 0, Math.PI * 2); ctx.fill();
      })
    })
  },
  {
    name: 'orange',
    radius: 0.33,
    juiceHex: 0xff8a3d,
    outerMat: new THREE.MeshStandardMaterial({ color: 0xff8a3d, roughness: 0.55 }),
    innerMat: new THREE.MeshBasicMaterial({
      map: makeCanvasTex((ctx) => {
        ctx.fillStyle = '#ff8a3d'; ctx.beginPath(); ctx.arc(64, 64, 64, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#fff1d6'; ctx.beginPath(); ctx.arc(64, 64, 56, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#ff9233';
        for (let i = 0; i < 8; i++) {
          const a = (i / 8) * Math.PI * 2;
          ctx.beginPath(); ctx.moveTo(64, 64); ctx.arc(64, 64, 50, a + 0.08, a + Math.PI / 4 - 0.08); ctx.closePath(); ctx.fill();
        }
        ctx.fillStyle = '#fff1d6'; ctx.beginPath(); ctx.arc(64, 64, 9, 0, Math.PI * 2); ctx.fill();
      })
    })
  },
  {
    name: 'kiwi',
    radius: 0.28,
    juiceHex: 0xb6f23c,
    outerMat: new THREE.MeshStandardMaterial({ color: 0x8b5e34, roughness: 0.85 }),
    innerMat: new THREE.MeshBasicMaterial({
      map: makeCanvasTex((ctx) => {
        ctx.fillStyle = '#7c4d25'; ctx.beginPath(); ctx.arc(64, 64, 64, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#B6F23C'; ctx.beginPath(); ctx.arc(64, 64, 56, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#FFF1D6'; ctx.beginPath(); ctx.arc(64, 64, 18, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#1f2419';
        for (let i = 0; i < 14; i++) {
          const a = (i / 14) * Math.PI * 2;
          ctx.beginPath(); ctx.arc(64 + Math.cos(a) * 28, 64 + Math.sin(a) * 28, 3, 0, Math.PI * 2); ctx.fill();
        }
      })
    })
  },
  {
    name: 'dragonfruit',
    radius: 0.35,
    juiceHex: 0xfff1d6,
    outerMat: new THREE.MeshStandardMaterial({
      roughness: 0.42,
      map: makeCanvasTex((ctx) => {
        ctx.fillStyle = '#e11d74'; ctx.fillRect(0, 0, 128, 128);
        ctx.fillStyle = '#B6F23C';
        for (let y = 16; y < 128; y += 36) {
          for (let x = 12; x < 128; x += 32) {
            ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + 12, y - 10); ctx.lineTo(x + 18, y + 4); ctx.fill();
          }
        }
      })
    }),
    innerMat: new THREE.MeshBasicMaterial({
      map: makeCanvasTex((ctx) => {
        ctx.fillStyle = '#e11d74'; ctx.beginPath(); ctx.arc(64, 64, 64, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#FFF1D6'; ctx.beginPath(); ctx.arc(64, 64, 54, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#18181b';
        for (let i = 0; i < 26; i++) {
          ctx.beginPath(); ctx.arc(26 + Math.random() * 76, 26 + Math.random() * 76, 2.4, 0, Math.PI * 2); ctx.fill();
        }
      })
    })
  },
  {
    name: 'pineapple',
    radius: 0.36,
    juiceHex: 0xffe066,
    outerMat: new THREE.MeshStandardMaterial({
      roughness: 0.62,
      map: makeCanvasTex((ctx) => {
        ctx.fillStyle = '#d97706'; ctx.fillRect(0, 0, 128, 128);
        ctx.strokeStyle = '#fbbf24'; ctx.lineWidth = 4;
        for (let i = -128; i < 256; i += 24) {
          ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i + 128, 128); ctx.stroke();
          ctx.beginPath(); ctx.moveTo(i + 128, 0); ctx.lineTo(i, 128); ctx.stroke();
        }
      })
    }),
    innerMat: new THREE.MeshBasicMaterial({
      map: makeCanvasTex((ctx) => {
        ctx.fillStyle = '#d97706'; ctx.beginPath(); ctx.arc(64, 64, 64, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#ffe066'; ctx.beginPath(); ctx.arc(64, 64, 54, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#fff1d6'; ctx.beginPath(); ctx.arc(64, 64, 15, 0, Math.PI * 2); ctx.fill();
      })
    })
  }
];

const sphereGeo = new THREE.SphereGeometry(1, 16, 14);
const hemiTopGeo = new THREE.SphereGeometry(1, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2);
const capGeo = new THREE.CircleGeometry(1, 16);
const crownMat = new THREE.MeshStandardMaterial({ color: 0x84cc16, roughness: 0.55 });
const crownGeo = new THREE.ConeGeometry(0.11, 0.34, 5);

const firecrackerBodyMat = new THREE.MeshStandardMaterial({
  roughness: 0.45,
  map: makeCanvasTex((ctx) => {
    ctx.fillStyle = '#dc2626'; ctx.fillRect(0, 0, 128, 128);
    ctx.fillStyle = '#fbbf24';
    ctx.fillRect(0, 18, 128, 14);
    ctx.fillRect(0, 96, 128, 14);
    ctx.fillStyle = '#1b1b4b';
    ctx.fillRect(0, 56, 128, 16);
  })
});
const fcGeo = new THREE.CylinderGeometry(0.22, 0.22, 0.58, 14);
const fcCapGeo = new THREE.CylinderGeometry(0.23, 0.23, 0.08, 14);
const fcFuseGeo = new THREE.CylinderGeometry(0.022, 0.022, 0.22, 6);
const sparkSphereGeo = new THREE.SphereGeometry(0.06, 6, 6);

/* ── Active Entities & Lightweight Particle Pools ── */
const activeItems = [];  // fruits, sliceable halves/quarters & firecrackers
const slicedHalves = []; // final tiny non-sliceable juice chunks
const slashLines = [];   // crisp white-cyan cut-line flash streaks!

const slashLineGeo = new THREE.PlaneGeometry(1.55, 0.085);
function spawnSlashLine(pos, cutAngle, isFinal = false) {
  const m = new THREE.Mesh(
    slashLineGeo,
    new THREE.MeshBasicMaterial({
      color: isFinal ? 0xfff1d6 : 0x67e8f9,
      transparent: true,
      opacity: 0.96,
      depthWrite: false,
      side: THREE.DoubleSide
    })
  );
  m.position.set(pos.x, pos.y, pos.z + 0.55);
  m.rotation.z = cutAngle;
  scene.add(m);
  slashLines.push({ mesh: m, life: 0.14, maxLife: 0.14 });
}

const dropGeo = new THREE.SphereGeometry(0.065, 6, 6);
const SPARK_POOL = 110;
const particlePool = [];
for (let i = 0; i < SPARK_POOL; i++) {
  const m = new THREE.Mesh(dropGeo, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 1 }));
  m.visible = false;
  scene.add(m);
  particlePool.push({ mesh: m, vel: new THREE.Vector3(), life: 0, maxLife: 1, gravity: -9.5, active: false });
}

function spawnParticle(pos, vel, colorHex, size = 1, life = 0.55, gravity = -9.5) {
  for (let i = 0; i < particlePool.length; i++) {
    const p = particlePool[i];
    if (!p.active) {
      p.active = true;
      p.mesh.position.copy(pos);
      p.mesh.material.color.setHex(colorHex);
      p.mesh.material.opacity = 1;
      p.mesh.scale.setScalar(size);
      p.mesh.visible = true;
      p.vel.copy(vel);
      p.life = life;
      p.maxLife = life;
      p.gravity = gravity;
      return;
    }
  }
}

const _tmpV = new THREE.Vector3();
function spawnJuiceSplash(pos, colorHex, count = 16) {
  for (let i = 0; i < count; i++) {
    const ang = Math.random() * Math.PI * 2;
    const spd = 1.6 + Math.random() * 3.8;
    _tmpV.set(Math.cos(ang) * spd, Math.sin(ang) * spd + 1.8, (Math.random() - 0.5) * 1.6);
    spawnParticle(pos, _tmpV, colorHex, 0.7 + Math.random() * 0.85, 0.48 + Math.random() * 0.3, -10.5);
  }
}

function spawnFireworkBurst(combo = 3) {
  const cols = [COLORS.orange, COLORS.pink, COLORS.lime, COLORS.cyan, COLORS.cream];
  const bursts = Math.min(3, Math.floor((combo - 1) / 2));
  const perBurst = Math.min(26, 14 + combo * 2);
  sound.firework(combo * 0.35);

  for (let b = 0; b < bursts; b++) {
    const cx = (Math.random() - 0.5) * 5.8;
    const cy = 2.0 + Math.random() * 1.9;
    const cz = -4.2 - Math.random() * 1.2;
    const col = cols[(combo + b) % cols.length];
    _currSlashPos.set(cx, cy, cz);
    for (let i = 0; i < perBurst; i++) {
      const a = (i / perBurst) * Math.PI * 2 + Math.random() * 0.2;
      const spd = 1.8 + Math.random() * (1.8 + combo * 0.35);
      _tmpV.set(Math.cos(a) * spd, Math.sin(a) * spd + 0.3, (Math.random() - 0.5) * 0.8);
      spawnParticle(_currSlashPos, _tmpV, col, 0.95 + Math.min(0.9, combo * 0.1), 0.75 + Math.random() * 0.35, -2.6);
    }
  }
}

function spawnWave() {
  const speedMult = game.speedMult;
  const count = Math.random() < 0.35 ? 1 : (Math.random() < 0.65 ? 2 : 3);
  for (let i = 0; i < count; i++) {
    const isBomb = Math.random() < Math.min(0.24, 0.11 + (speedMult - 1) * 0.08);
    const x = (Math.random() - 0.5) * 4.8;
    const vx = -x * (0.34 + Math.random() * 0.25) + (Math.random() - 0.5) * 0.7;
    const vy = (6.3 + Math.random() * 1.45) * (0.94 + Math.min(0.22, (speedMult - 1) * 0.12));
    const z = -0.35 + Math.random() * 0.7;

    if (isBomb) {
      const g = new THREE.Group();
      g.add(new THREE.Mesh(fcGeo, firecrackerBodyMat));
      const top = new THREE.Mesh(fcCapGeo, new THREE.MeshBasicMaterial({ color: 0xfbbf24 }));
      top.position.y = 0.29;
      g.add(top);
      const fuse = new THREE.Mesh(fcFuseGeo, new THREE.MeshBasicMaterial({ color: 0xfff1d6 }));
      fuse.position.set(0, 0.40, 0);
      fuse.rotation.z = 0.22;
      g.add(fuse);
      const tip = new THREE.Mesh(sparkSphereGeo, new THREE.MeshBasicMaterial({ color: 0xff8a3d }));
      tip.position.set(0.03, 0.50, 0);
      g.add(tip);
      g.position.set(x, -1.7, z);
      scene.add(g);
      activeItems.push({
        type: 'bomb',
        mesh: g,
        fuseTip: tip,
        radius: 0.30,
        vel: new THREE.Vector3(vx, vy, 0.12),
        spin: new THREE.Vector3((Math.random() - 0.5) * 3, (Math.random() - 0.5) * 3, (Math.random() - 0.5) * 3),
        sliced: false
      });
    } else {
      const def = FRUIT_DEFS[Math.floor(Math.random() * FRUIT_DEFS.length)];
      const g = new THREE.Group();
      const body = new THREE.Mesh(sphereGeo, def.outerMat);
      body.scale.setScalar(def.radius);
      g.add(body);
      if (def.name === 'pineapple') {
        for (let k = 0; k < 4; k++) {
          const leaf = new THREE.Mesh(crownGeo, crownMat);
          leaf.position.set(Math.cos(k * 1.57) * 0.08, def.radius + 0.1, Math.sin(k * 1.57) * 0.08);
          leaf.rotation.z = -Math.cos(k * 1.57) * 0.35;
          g.add(leaf);
        }
      }
      g.position.set(x, -1.7, z);
      scene.add(g);
      activeItems.push({
        type: 'fruit',
        def,
        mesh: g,
        radius: def.radius + 0.24, // generous forgiving slice radius!
        vel: new THREE.Vector3(vx, vy, 0.15),
        spin: new THREE.Vector3((Math.random() - 0.5) * 3.5, (Math.random() - 0.5) * 3.5, (Math.random() - 0.5) * 2.5),
        sliced: false
      });
    }
  }
}

function createFruitHalf(def, sign, cutAngle, scale = 1.0) {
  const g = new THREE.Group();
  const r = def.radius * scale;
  const dome = new THREE.Mesh(hemiTopGeo, def.outerMat);
  dome.scale.setScalar(r);
  g.add(dome);
  const cap = new THREE.Mesh(capGeo, def.innerMat);
  cap.rotation.x = Math.PI / 2;
  cap.scale.setScalar(r);
  g.add(cap);
  g.rotation.z = cutAngle + (sign > 0 ? 0 : Math.PI);
  return g;
}

/* ============================================================================
   Game State (60s Rush & Endless + Saved High Scores)
   ============================================================================ */
const game = {
  phase: 'menu', // 'menu' | 'playing' | 'over'
  mode: 'rush60',
  score: 0,
  lives: 3,
  timeLeft: 60,
  speedMult: 1.0,
  spawnTimer: 0.7,
  comboCount: 0,
  comboTimer: 0,
  maxCombo: 0,
  shake: 0,
  hitStop: 0,
  best60: Number(localStorage.getItem(BEST_KEYS.rush60) || 0),
  bestEndless: Number(localStorage.getItem(BEST_KEYS.endless) || 0)
};

function updateBestLabels() {
  best60Lbl.textContent = `Best: ${game.best60}`;
  bestEndlessLbl.textContent = `Best: ${game.bestEndless}`;
  bestValEl.textContent = String(game.mode === 'rush60' ? game.best60 : game.bestEndless);
}

function updateLivesUI() {
  for (let i = 0; i < 3; i++) {
    lifeEls[i].classList.toggle('lit', i < game.lives);
    lifeEls[i].classList.toggle('dark', i >= game.lives);
  }
}

function triggerFlash(kind) {
  fxFlash.classList.remove('boom', 'combo');
  void fxFlash.offsetWidth;
  fxFlash.classList.add(kind);
  setTimeout(() => fxFlash.classList.remove('boom', 'combo'), 180);
}

let comboPopTimer = null;
function showComboPop(text) {
  comboPopEl.textContent = text;
  comboPopEl.hidden = false;
  comboPopEl.style.animation = 'none';
  void comboPopEl.offsetWidth;
  comboPopEl.style.animation = '';
  if (comboPopTimer) clearTimeout(comboPopTimer);
  comboPopTimer = setTimeout(() => { comboPopEl.hidden = true; }, 820);
}

function clearEntities() {
  for (const it of activeItems) scene.remove(it.mesh);
  activeItems.length = 0;
  for (const h of slicedHalves) scene.remove(h.mesh);
  slicedHalves.length = 0;
  for (const s of slashLines) scene.remove(s.mesh);
  slashLines.length = 0;
}

function startGame(mode) {
  sound.ensure();
  clearEntities();
  game.phase = 'playing';
  game.mode = mode;
  game.score = 0;
  game.lives = 3;
  game.timeLeft = 60;
  game.speedMult = 1.0;
  game.spawnTimer = 0.45;
  game.comboCount = 0;
  game.comboTimer = 0;
  game.maxCombo = 0;
  game.shake = 0;

  scoreValEl.textContent = '0';
  modeLblEl.textContent = mode === 'rush60' ? '60S' : 'ENDLESS';
  timerValEl.textContent = mode === 'rush60' ? '60' : '∞';
  updateLivesUI();
  updateBestLabels();

  startOverlay.hidden = true;
  gameoverOverlay.hidden = true;
  btnRestartHud.hidden = false;
  qrPanel.classList.add('hidden');
}

function loseLife(reason = '') {
  if (game.phase !== 'playing') return;
  game.lives = Math.max(0, game.lives - 1);
  updateLivesUI();
  sound.lanternOut();
  if (game.lives <= 0) {
    endGame(reason || 'All lanterns went out!');
  }
}

function endGame(reason) {
  game.phase = 'over';
  const key = game.mode === 'rush60' ? BEST_KEYS.rush60 : BEST_KEYS.endless;
  const prevBest = game.mode === 'rush60' ? game.best60 : game.bestEndless;
  const nextBest = Math.max(prevBest, game.score);
  localStorage.setItem(key, String(nextBest));
  if (game.mode === 'rush60') game.best60 = nextBest;
  else game.bestEndless = nextBest;
  updateBestLabels();

  gameoverReasonEl.textContent = game.score > prevBest && game.score > 0 ? 'NEW HIGH SCORE!' : 'STALL CLOSED';
  gameoverTitleEl.textContent = reason;
  goScoreEl.textContent = String(game.score);
  goBestEl.textContent = String(nextBest);
  goComboEl.textContent = `${game.maxCombo}x`;
  gameoverOverlay.hidden = false;
  sendToPhone({ type: 'over', score: game.score });
}

/* ============================================================================
   Swept-Segment Forgiving Slice Detection (Never Tunnels Past Fast Swings!)
   ============================================================================ */
function distPointToSeg2D(px, py, ax, ay, bx, by) {
  const abx = bx - ax, aby = by - ay;
  const lenSq = abx * abx + aby * aby;
  if (lenSq < 1e-6) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * abx + (py - ay) * aby) / lenSq));
  return Math.hypot(px - (ax + t * abx), py - (ay + t * aby));
}

function checkSlices(dt) {
  if (game.phase !== 'playing' || !_hasPrevBlade) return;

  // Measure actual blade tip velocity in world space + phone swing energy!
  const tipSpeed = Math.hypot(_tipW.x - _prevTipW.x, _tipW.y - _prevTipW.y) / Math.max(0.004, dt);
  const isFast = tipSpeed >= 2.2 || phone.liveSwingEnergy >= 0.16 || phone.mouseSpeed >= 0.22;
  if (!isFast) return;

  const cutAngle = Math.atan2(_slashDir.y, _slashDir.x);

  const nowCheck = performance.now();
  for (let i = activeItems.length - 1; i >= 0; i--) {
    const it = activeItems[i];
    if (it.sliced) continue;
    if (it.canSliceAt && nowCheck < it.canSliceAt) continue;
    const p = it.mesh.position;

    // Swept check across 5 interpolated blade positions between prev frame & current frame
    // so even ultra-fast wrist flicks NEVER tunnel past a fruit!
    let hit = false;
    const pad = it.type === 'bomb' ? 0.04 : 0.16;
    const hitR = it.radius + pad;
    for (let s = 0; s <= 4; s++) {
      const k = s / 4;
      const b0x = _prevBaseW.x + (_baseW.x - _prevBaseW.x) * k;
      const b0y = _prevBaseW.y + (_baseW.y - _prevBaseW.y) * k;
      const t0x = _prevTipW.x + (_tipW.x - _prevTipW.x) * k;
      const t0y = _prevTipW.y + (_tipW.y - _prevTipW.y) * k;
      if (distPointToSeg2D(p.x, p.y, b0x, b0y, t0x, t0y) <= hitR) {
        hit = true;
        break;
      }
    }
    if (hit) {
      it.sliced = true;
      scene.remove(it.mesh);
      activeItems.splice(i, 1);

      if (it.type === 'bomb') {
        sound.firecracker();
        spawnJuiceSplash(p, COLORS.orange, 22);
        spawnJuiceSplash(p, COLORS.pink, 14);
        game.shake = 0.28;
        game.hitStop = 0.06;
        triggerFlash('boom');
        sendToPhone({ type: 'bomb' });
        game.comboCount = 0;
        loseLife('Boom! Firecracker!');
      } else {
        // Multi-slice "sat-sat" progression: whole (0) -> 2 halves (1) -> 4 wedges (2) -> juicy burst!
        const def = it.def;
        const tier = it.tier || 0;
        const isFinal = tier >= 2;
        spawnSlashLine(p, cutAngle, isFinal);
        game.hitStop = 0.016; // ultra-snappy micro-impact (never sluggish!)

        if (tier < 2) {
          const nextTier = tier + 1;
          const nextScale = nextTier === 1 ? 0.88 : 0.68;
          const h1 = createFruitHalf(def, 1, cutAngle, nextScale);
          const h2 = createFruitHalf(def, -1, cutAngle, nextScale);
          // Stay close together with a slight upward pop so you can slash again "sat-sat-sat"!
          const nudgeX = -Math.sin(cutAngle) * (nextTier === 1 ? 0.16 : 0.22);
          const nudgeY = Math.cos(cutAngle) * (nextTier === 1 ? 0.16 : 0.22);
          h1.position.set(p.x + nudgeX, p.y + nudgeY, p.z);
          h2.position.set(p.x - nudgeX, p.y - nudgeY, p.z);
          scene.add(h1, h2);

          const sep = nextTier === 1 ? 0.88 : 1.15;
          const popUp = Math.max(2.6, it.vel.y * 0.45 + 1.8);
          const nowT = performance.now();
          activeItems.push(
            {
              type: 'piece', tier: nextTier, def, mesh: h1,
              radius: def.radius * nextScale + 0.16,
              vel: new THREE.Vector3(it.vel.x * 0.45 + (-Math.sin(cutAngle) * sep), popUp, 0.1),
              spin: new THREE.Vector3(1.5, 1.0, 4.2),
              sliced: false, canSliceAt: nowT + 135
            },
            {
              type: 'piece', tier: nextTier, def, mesh: h2,
              radius: def.radius * nextScale + 0.16,
              vel: new THREE.Vector3(it.vel.x * 0.45 + (Math.sin(cutAngle) * sep), popUp - 0.15, -0.1),
              spin: new THREE.Vector3(-1.5, -1.0, -4.2),
              sliced: false, canSliceAt: nowT + 135
            }
          );
          spawnJuiceSplash(p, def.juiceHex, nextTier === 1 ? 12 : 16);
        } else {
          // Final crisp slice bursts into juicy flying chunks & splash!
          const c1 = createFruitHalf(def, 1, cutAngle, 0.46);
          const c2 = createFruitHalf(def, -1, cutAngle, 0.46);
          c1.position.copy(p);
          c2.position.copy(p);
          scene.add(c1, c2);
          const px = -Math.sin(cutAngle) * 2.2;
          const py = Math.cos(cutAngle) * 2.2;
          slicedHalves.push(
            { mesh: c1, vel: new THREE.Vector3(it.vel.x * 0.35 + px, 1.8 + py, 0.25), spin: 9.0 },
            { mesh: c2, vel: new THREE.Vector3(it.vel.x * 0.35 - px, 1.8 - py, -0.25), spin: -9.0 }
          );
          spawnJuiceSplash(p, def.juiceHex, 22);
        }

        game.comboCount += 1;
        game.comboTimer = 0.72;
        if (game.comboCount > game.maxCombo) game.maxCombo = game.comboCount;

        const basePts = tier === 0 ? 1 : (tier === 1 ? 1 : 2);
        const pts = game.comboCount >= 3 ? basePts + Math.min(5, game.comboCount - 1) : basePts;
        game.score += pts;
        scoreValEl.textContent = String(game.score);
        sound.slice(game.comboCount, tier);
        sound.splash();
        sendToPhone({ type: 'hit', intensity: Math.min(1, 0.4 + tier * 0.2 + game.comboCount * 0.08), score: game.score });

        if (game.comboCount >= 3) {
          showComboPop(`SAT-SAT ${game.comboCount}x! +${pts}`);
          triggerFlash('combo');
          spawnFireworkBurst(game.comboCount);
        }
      }
    }
  }
}

/* ============================================================================
   Pure Quaternion Phone Motion + Low-Latency Swing Detection
   ============================================================================ */
const phone = {
  connected: false,
  useMouse: false,
  hasOrientation: false,
  packetsThisSec: 0,
  hz: 0,
  rawQuat: new THREE.Quaternion(),
  yawRefInv: new THREE.Quaternion(),
  gripRefInv: new THREE.Quaternion(),
  targetQuat: new THREE.Quaternion(),
  liveOffsetX: 0,
  liveOffsetY: 0,
  liveSwingEnergy: 0,
  lastSwingAt: 0,
  lastPacketAt: 0,
  lastMotionSeq: -1,
  oneWayMs: null,
  rttMs: null,
  icePath: '',
  mouseX: 0,
  mouseY: 0,
  prevMouseX: 0,
  prevMouseY: 0,
  prevMouseT: 0,
  mouseSpeed: 0
};

const _euler = new THREE.Euler();
const _q1 = new THREE.Quaternion(-Math.sqrt(0.5), 0, 0, Math.sqrt(0.5));
const _qScreen = new THREE.Quaternion();
const _zee = new THREE.Vector3(0, 0, 1);
const _yAxis = new THREE.Vector3(0, 1, 0);
const _swordFwd = new THREE.Vector3(0, 1, 0);

function deviceAnglesToQuat(alphaDeg, betaDeg, gammaDeg, screenOrientDeg = 0, out = new THREE.Quaternion()) {
  _euler.set(
    THREE.MathUtils.degToRad(betaDeg || 0),
    THREE.MathUtils.degToRad(alphaDeg || 0),
    -THREE.MathUtils.degToRad(gammaDeg || 0),
    'YXZ'
  );
  out.setFromEuler(_euler).multiply(_q1);
  if (screenOrientDeg) {
    _qScreen.setFromAxisAngle(_zee, -THREE.MathUtils.degToRad(screenOrientDeg));
    out.multiply(_qScreen);
  }
  return out;
}

function recenterBlade() {
  if (phone.hasOrientation) {
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(phone.rawQuat);
    const yaw = Math.atan2(-fwd.x, -fwd.z);
    phone.yawRefInv.setFromAxisAngle(_yAxis, -yaw);
    phone.gripRefInv.copy(phone.yawRefInv).multiply(phone.rawQuat).invert();
  }
  showComboPop('RECENTERED!');
}

function processMotionSample(pkt) {
  // Never process stale/out-of-order motion packets!
  if (typeof pkt.seq === 'number') {
    if (pkt.seq <= phone.lastMotionSeq && phone.lastMotionSeq - pkt.seq < 1000) return;
    phone.lastMotionSeq = pkt.seq;
  }
  const now = performance.now();
  phone.lastPacketAt = now;
  phone.packetsThisSec += 1;

  if (typeof pkt.b === 'number' && typeof pkt.g === 'number') {
    deviceAnglesToQuat(pkt.a || 0, pkt.b, pkt.g, pkt.so || 0, phone.rawQuat);
    if (!phone.hasOrientation) {
      phone.hasOrientation = true;
      recenterBlade();
    }
    phone.targetQuat.copy(phone.yawRefInv).multiply(phone.rawQuat).multiply(phone.gripRefInv).normalize();
    _swordFwd.set(0, 1, 0).applyQuaternion(phone.targetQuat);
    // Keep the handle anchored along the bottom counter; sweep freely left/right!
    phone.liveOffsetX = THREE.MathUtils.clamp(_swordFwd.x * 3.2, -3.2, 3.2);
    phone.liveOffsetY = THREE.MathUtils.clamp(-_swordFwd.z * 0.28, -0.16, 0.28);
  }

  const lin = Math.hypot(pkt.ax || 0, pkt.ay || 0, pkt.az || 0);
  const rot = Math.hypot(pkt.rx || 0, pkt.ry || 0, pkt.rz || 0);
  const energy = THREE.MathUtils.clamp(Math.max(lin / 15, rot / 360), 0, 1.4);
  phone.liveSwingEnergy = Math.max(energy, phone.liveSwingEnergy * 0.85);

  if (energy > 0.34 && now - phone.lastSwingAt > 220) {
    phone.lastSwingAt = now;
    sound.whoosh();
  }
}

let fpsFrames = 0;
let fpsValue = 0;
let lastFpsSample = performance.now();

// Periodic clock-free RTT/2 ping right on the motion channel (falls back to ctrl)
setInterval(() => {
  if (!phone.connected) return;
  const pkt = JSON.stringify({ type: 'ping', pt: performance.now() });
  if (motionDc && motionDc.readyState === 'open') {
    try { motionDc.send(pkt); return; } catch {}
  }
  sendToPhone({ type: 'ping', pt: performance.now() });
}, 500);

setInterval(() => {
  const now = performance.now();
  const hz = phone.connected ? phone.packetsThisSec : 0;
  phone.packetsThisSec = 0;
  hzValEl.textContent = `${hz} Hz`;

  fpsValue = Math.round((fpsFrames * 1000) / Math.max(1, now - lastFpsSample));
  fpsFrames = 0;
  lastFpsSample = now;
  fpsValEl.textContent = `${fpsValue}`;
  fpsValEl.style.color = fpsValue >= 50 ? '#B6F23C' : (fpsValue >= 32 ? '#FF8A3D' : '#FF4D6D');

  const ow = phone.oneWayMs;
  delayValEl.textContent = ow !== null && phone.connected ? `${Math.round(ow)} ms` : '-- ms';
  delayValEl.style.color = ow === null ? '#FFF1D6' : (ow <= 30 ? '#B6F23C' : (ow <= 70 ? '#FF8A3D' : '#FF4D6D'));

  const age = phone.connected && phone.lastPacketAt ? Math.round(now - phone.lastPacketAt) : null;
  ageValEl.textContent = age !== null ? `${age} ms` : '-- ms';
  ageValEl.style.color = age === null ? '#FFF1D6' : (age <= 40 ? '#B6F23C' : (age <= 90 ? '#FF8A3D' : '#FF4D6D'));

  // Clear one-line live diagnosis
  let verdict = 'Pair phone';
  let vColor = '#FFF1D6';
  if (phone.useMouse) {
    verdict = fpsValue >= 50 ? 'FPS OK (mouse)' : 'LOW FPS';
    vColor = fpsValue >= 50 ? '#B6F23C' : '#FF4D6D';
  } else if (phone.connected) {
    if (fpsValue < 40) { verdict = 'LAPTOP FPS'; vColor = '#FF4D6D'; }
    else if (relayMode) { verdict = 'D1 RELAY ~2Hz'; vColor = '#FF4D6D'; }
    else if (ow !== null && ow > 55) { verdict = 'HIGH DELAY'; vColor = '#FF4D6D'; }
    else if (hz > 0 && hz < 40) { verdict = 'LOW RATE'; vColor = '#FF8A3D'; }
    else if (hz === 0) { verdict = 'Tap Start'; vColor = '#FF8A3D'; }
    else { verdict = 'GOOD 60Hz'; vColor = '#B6F23C'; }
  }
  verdictValEl.textContent = verdict;
  verdictValEl.style.color = vColor;
}, 1000);

/* ── Mouse Fallback (Playable instantly on laptop!) ── */
function setMouseMode(on) {
  phone.useMouse = on;
  btnMouse.classList.toggle('active', on);
  btnMouse.textContent = on ? 'Mouse On' : 'Use Mouse';
  inputLabelEl.textContent = on ? 'Mouse' : (phone.connected ? 'Phone Blade' : 'Phone / Mouse');
}

btnMouse.addEventListener('click', () => setMouseMode(!phone.useMouse));

window.addEventListener('mousemove', (e) => {
  if (!phone.useMouse && phone.connected) return;
  const nx = (e.clientX / window.innerWidth) * 2 - 1;
  const ny = (e.clientY / window.innerHeight) * 2 - 1;
  const now = performance.now();
  const dt = Math.max(8, now - phone.prevMouseT) / 1000;
  const spd = Math.hypot(nx - phone.prevMouseX, ny - phone.prevMouseY) / dt;
  phone.prevMouseX = nx; phone.prevMouseY = ny; phone.prevMouseT = now;
  phone.mouseX = nx; phone.mouseY = ny;
  phone.mouseSpeed = THREE.MathUtils.clamp(spd * 0.42, 0, 1.4);

  if (phone.useMouse) {
    const dx = nx - (swordRoot.position.x / 3.4);
    phone.targetQuat.setFromEuler(new THREE.Euler(-ny * 0.25, 0, -nx * 0.95 - dx * 0.35, 'YXZ'));
    phone.liveOffsetX = nx * 3.3;
    phone.liveOffsetY = THREE.MathUtils.clamp(-ny * 0.35, -0.20, 0.32);
    phone.liveSwingEnergy = Math.max(phone.liveSwingEnergy, phone.mouseSpeed);
    if (phone.mouseSpeed > 0.65 && now - phone.lastSwingAt > 240) {
      phone.lastSwingAt = now;
      sound.whoosh();
    }
  }
});

/* ============================================================================
   Ultra-Low-Latency QR Pairing (Unordered WebRTC DataChannel + Clean Relay)
   ============================================================================ */
let peer = null, dataConn = null, nativePc = null, motionDc = null, ctrlDc = null;
let signalPollTimer = null, relayPollTimer = null, relayMode = false, lastRelaySeq = 0, currentRoomId = '';

function generateRoomId() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = '';
  for (let i = 0; i < 4; i++) s += chars[Math.floor(Math.random() * chars.length)];
  return `NM-${s}`;
}

function buildControllerUrl(roomId) {
  const path = window.location.pathname;
  const gamesRoot = path.replace(/\/fruit(\/index\.html|\/)?$/, '/');
  const root = gamesRoot.endsWith('/') ? gamesRoot : `${gamesRoot}/`;
  return `${window.location.origin}${root}controller/?room=${encodeURIComponent(roomId)}&mode=fruit`;
}

function renderQrCode(url) {
  qrcodeEl.innerHTML = '';
  if (typeof window.QRCode === 'function') {
    new window.QRCode(qrcodeEl, {
      text: url, width: 178, height: 178, colorDark: '#1B1B4B', colorLight: '#FFF1D6',
      correctLevel: window.QRCode.CorrectLevel.M
    });
  }
}

function setConnUI(status, text) {
  connectionPill.dataset.state = status;
  connectionText.textContent = text;
  qrFooter.classList.toggle('connected', status === 'connected');
  qrFooter.textContent = status === 'connected'
    ? 'Blade connected! Tap Start & Recenter on your phone.'
    : (status === 'error' ? text : 'Waiting for phone blade…');
  inputLabelEl.textContent = phone.useMouse
    ? 'Mouse'
    : (status === 'connected' ? (relayMode ? 'Relay' : (phone.icePath ? `P2P (${phone.icePath})` : 'P2P')) : 'None');
}

function sendToPhone(payload) {
  if (ctrlDc && ctrlDc.readyState === 'open') {
    try { ctrlDc.send(JSON.stringify(payload)); } catch {}
    return;
  }
  if (dataConn && dataConn.open) {
    try { dataConn.send(payload); } catch {}
    return;
  }
  if (relayMode && currentRoomId) {
    fetch('/tt-signal', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'relay_event', room: currentRoomId, ev: payload })
    }).catch(() => {});
  }
}

function handlePhoneMessage(data) {
  if (!data || typeof data !== 'object') return;
  if (data.type === 'm') processMotionSample(data);
  else if (data.type === 'pong' && typeof data.pt === 'number') {
    const rtt = Math.max(0, performance.now() - data.pt);
    phone.rttMs = phone.rttMs === null ? rtt : (phone.rttMs * 0.65 + rtt * 0.35);
    phone.oneWayMs = phone.rttMs / 2;
  }
  else if (data.type === 'recenter') recenterBlade();
  else if (data.type === 'sensor_ready') showComboPop('SENSORS LIVE!');
}

function onPhoneConnected(viaRelay = false) {
  phone.connected = true;
  phone.hasOrientation = false;
  phone.lastMotionSeq = -1;
  relayMode = viaRelay;
  setMouseMode(false);
  setConnUI('connected', viaRelay ? `${currentRoomId} · Relay` : `${currentRoomId} · P2P`);
  setTimeout(() => { if (phone.connected) qrPanel.classList.add('hidden'); }, 700);
  if (!viaRelay && nativePc && nativePc.getStats) {
    startIceStatsMonitor(nativePc);
  } else if (viaRelay) {
    candValEl.textContent = 'http-d1 (~2Hz)';
    candValEl.style.color = '#FF4D6D';
  }
}

function waitForIceComplete(pc, ms = 1100) {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((resolve) => {
    let done = false;
    const fin = () => { if (done) return; done = true; pc.removeEventListener('icegatheringstatechange', onC); clearTimeout(t); resolve(); };
    const onC = () => { if (pc.iceGatheringState === 'complete') fin(); };
    const t = setTimeout(fin, ms);
    pc.addEventListener('icegatheringstatechange', onC);
  });
}

function teardown() {
  if (signalPollTimer) { clearInterval(signalPollTimer); signalPollTimer = null; }
  if (relayPollTimer) { clearInterval(relayPollTimer); relayPollTimer = null; }
  if (iceStatsTimer) { clearInterval(iceStatsTimer); iceStatsTimer = null; }
  relayMode = false; lastRelaySeq = 0;
  phone.icePath = '';
  candValEl.textContent = '--';
  [motionDc, ctrlDc, nativePc, dataConn].forEach((x) => { if (x) { try { x.close(); } catch {} } });
  motionDc = ctrlDc = nativePc = dataConn = null;
  if (peer) { try { peer.destroy(); } catch {} peer = null; }
}

function startHostRelayLoop(roomId) {
  if (relayPollTimer) return;
  if (signalPollTimer) { clearInterval(signalPollTimer); signalPollTimer = null; }
  relayMode = true;
  if (!phone.connected) onPhoneConnected(true);
  let busy = false;
  relayPollTimer = setInterval(async () => {
    if (!relayMode || busy) return;
    busy = true;
    try {
      const ac = new AbortController();
      const tm = setTimeout(() => ac.abort(), 900);
      const r = await fetch(`/tt-signal?room=${encodeURIComponent(roomId)}&mode=relay`, { cache: 'no-store', signal: ac.signal });
      clearTimeout(tm);
      if (!r.ok) return;
      const data = await r.json();
      if (data.sample && data.sample.seq !== lastRelaySeq) {
        lastRelaySeq = data.sample.seq;
        processMotionSample(data.sample);
      }
      if (Array.isArray(data.events)) data.events.forEach(handlePhoneMessage);
    } catch {} finally { busy = false; }
  }, 75);
}

async function detectCfSignal() {
  try {
    const r = await fetch('/tt-signal?ping=1', { cache: 'no-store' });
    return r.ok && (await r.json()).ok === true;
  } catch { return false; }
}

async function startCfSignalRoom(roomId) {
  setConnUI('waiting', `Room ${roomId}…`);
  await loadIceConfig();
  const pc = new RTCPeerConnection(activeIceConfig);
  nativePc = pc;
  // Unordered, zero-retransmit channel for ultra-snappy 60 Hz motion (no head-of-line lag!)
  const mDc = pc.createDataChannel('motion', { ordered: false, maxRetransmits: 0 });
  const cDc = pc.createDataChannel('ctrl', { ordered: true });
  motionDc = mDc; ctrlDc = cDc;
  let answerApplied = false, roomSeq = 0;

  mDc.addEventListener('message', (ev) => { try { handlePhoneMessage(JSON.parse(ev.data)); } catch {} });
  cDc.addEventListener('message', (ev) => { try { handlePhoneMessage(JSON.parse(ev.data)); } catch {} });
  mDc.addEventListener('open', () => {
    if (motionDc !== mDc) return;
    if (signalPollTimer) { clearInterval(signalPollTimer); signalPollTimer = null; }
    onPhoneConnected(false);
  });
  cDc.addEventListener('close', () => {
    if (ctrlDc !== cDc) return;
    phone.connected = false;
    setConnUI('waiting', `Disconnected • ${roomId}`);
    startCfSignalRoom(roomId);
  });

  pc.addEventListener('iceconnectionstatechange', () => {
    if (nativePc !== pc || phone.connected) return;
    const s = pc.iceConnectionState;
    candValEl.textContent = `ice:${s}`;
    if (s === 'failed') {
      const localC = countSdpCandidates(pc.localDescription && pc.localDescription.sdp);
      verdictValEl.textContent = `ICE FAIL h${localC.host}/s${localC.srflx}/r${localC.relay}`;
      verdictValEl.style.color = '#FF4D6D';
      setConnUI('error', `Direct P2P failed (relay:${localC.relay})`);
    }
  });

  try {
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    await waitForIceComplete(pc, 4000);
    const localC = countSdpCandidates(pc.localDescription && pc.localDescription.sdp);
    candValEl.textContent = `h:${localC.host} s:${localC.srflx} r:${localC.relay}`;
    const res = await fetch('/tt-signal', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'host', room: roomId, offer: pc.localDescription })
    });
    const saved = await res.json();
    if (!res.ok || !saved.ok) throw new Error('signal fail');
    roomSeq = saved.seq || 0;
    setConnUI('waiting', `Waiting • ${roomId}`);
  } catch {
    startPeerJsRoom(roomId);
    return;
  }

  signalPollTimer = setInterval(async () => {
    if (nativePc !== pc || phone.connected) return;
    try {
      const r = await fetch(`/tt-signal?room=${encodeURIComponent(roomId)}`, { cache: 'no-store' });
      if (!r.ok) return;
      const data = await r.json();
      if (!data.ok || data.seq !== roomSeq) return;
      if (data.relay_active) { startHostRelayLoop(roomId); return; }
      if (data.answer && !answerApplied) {
        answerApplied = true;
        setConnUI('waiting', `Linking… ${roomId}`);
        await pc.setRemoteDescription(data.answer);
      }
    } catch {}
  }, 550);
}

function startPeerJsRoom(roomId) {
  if (typeof window.Peer !== 'function') { setConnUI('error', 'Pairing unavailable'); return; }
  peer = new window.Peer(`${PEER_PREFIX}${roomId}`);
  peer.on('open', () => setConnUI('waiting', `Waiting • ${roomId}`));
  peer.on('connection', (c) => {
    if (dataConn && dataConn !== c) { try { dataConn.close(); } catch {} }
    dataConn = c;
    c.on('open', () => onPhoneConnected(false));
    c.on('data', handlePhoneMessage);
    c.on('close', () => { if (dataConn === c) { dataConn = null; phone.connected = false; setConnUI('waiting', `Waiting • ${roomId}`); } });
  });
  peer.on('error', (err) => {
    if (err && err.type === 'unavailable-id') initRoom(generateRoomId());
    else setConnUI('error', `WebRTC: ${err ? err.type : 'error'}`);
  });
}

async function initRoom(roomId) {
  teardown();
  phone.connected = false; phone.hasOrientation = false;
  currentRoomId = roomId || generateRoomId();
  const url = buildControllerUrl(currentRoomId);
  roomCodeEl.textContent = currentRoomId;
  controllerUrlInput.value = url;
  renderQrCode(url);
  if (await detectCfSignal()) startCfSignalRoom(currentRoomId);
  else startPeerJsRoom(currentRoomId);
}

/* ── UI Events ── */
btnPlay60.addEventListener('click', () => startGame('rush60'));
btnPlayEndless.addEventListener('click', () => startGame('endless'));
btnReplay.addEventListener('click', () => startGame(game.mode));
btnMenu.addEventListener('click', () => { gameoverOverlay.hidden = true; startOverlay.hidden = false; btnRestartHud.hidden = true; });
btnRestartHud.addEventListener('click', () => { clearEntities(); game.phase = 'menu'; startOverlay.hidden = false; btnRestartHud.hidden = true; });
btnPair.addEventListener('click', () => qrPanel.classList.toggle('hidden'));
btnCloseQr.addEventListener('click', () => qrPanel.classList.add('hidden'));
btnNewRoom.addEventListener('click', () => initRoom(generateRoomId()));
btnRecenter.addEventListener('click', recenterBlade);
btnCopyUrl.addEventListener('click', async () => {
  try { await navigator.clipboard.writeText(controllerUrlInput.value); btnCopyUrl.textContent = 'Copied!'; setTimeout(() => { btnCopyUrl.textContent = 'Copy'; }, 1200); } catch {}
});
window.addEventListener('keydown', (e) => { if (e.code === 'KeyR') recenterBlade(); });
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

/* ============================================================================
   Main 60 FPS Animation Loop
   ============================================================================ */
let lastTime = performance.now();
let uiTick = 0;

function animate(now) {
  requestAnimationFrame(animate);
  fpsFrames += 1;
  const rawDt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
  lastTime = now;

  // Brief juicy hit-stop slow-down on every cut!
  let dt = rawDt;
  if (game.hitStop > 0) {
    game.hitStop = Math.max(0, game.hitStop - rawDt);
    dt = rawDt * 0.2;
  }

  // Sway hanging paper lanterns
  for (let i = 0; i < lanterns.length; i++) {
    const l = lanterns[i];
    l.pivot.rotation.z = Math.sin(now * 0.0016 + l.phase) * 0.09;
  }

  // Save previous blade segment BEFORE updating sword transform
  if (_hasPrevBlade) {
    _prevBaseW.copy(_baseW);
    _prevTipW.copy(_tipW);
  }

  // Ultra-snappy zero-drag blade tracking (direct newest reading, light smoothing only!)
  swordRoot.position.x = THREE.MathUtils.lerp(swordRoot.position.x, phone.liveOffsetX, Math.min(1, rawDt * 38));
  swordRoot.position.y = THREE.MathUtils.lerp(swordRoot.position.y, SWORD_BASE_Y + phone.liveOffsetY, Math.min(1, rawDt * 36));
  const ang = swordTilt.quaternion.angleTo(phone.targetQuat);
  swordTilt.quaternion.slerp(phone.targetQuat, Math.min(1, rawDt * (ang > 0.14 ? 62 : 34)));

  updateSwordTrail(phone.liveSwingEnergy);

  // Track swept slash vector (mid-blade)
  _prevSlashPos.copy(_currSlashPos);
  _currSlashPos.copy(_baseW).lerp(_tipW, 0.58);
  _slashDir.set(_currSlashPos.x - _prevSlashPos.x, _currSlashPos.y - _prevSlashPos.y);
  if (_slashDir.lengthSq() > 0.0001) _slashDir.normalize();
  if (!_hasPrevBlade) {
    _prevBaseW.copy(_baseW);
    _prevTipW.copy(_tipW);
    _hasPrevBlade = true;
  }

  if (game.phase === 'playing') {
    // Speed ramps up gently over time!
    game.speedMult = Math.min(2.25, game.speedMult + dt * 0.022);
    if (game.mode === 'rush60') {
      game.timeLeft = Math.max(0, game.timeLeft - dt);
      if (game.timeLeft <= 0) endGame("Time's Up!");
    }
    sound.drumTick(dt, game.speedMult, true);

    if (game.comboTimer > 0) {
      game.comboTimer -= dt;
      if (game.comboTimer <= 0) game.comboCount = 0;
    }

    game.spawnTimer -= dt;
    if (game.spawnTimer <= 0) {
      spawnWave();
      game.spawnTimer = Math.max(0.75, 1.85 / game.speedMult) + Math.random() * 0.35;
    }

    checkSlices(rawDt);
  }

  // Update flying fruits & firecrackers
  for (let i = activeItems.length - 1; i >= 0; i--) {
    const it = activeItems[i];
    it.vel.y -= 8.8 * dt;
    it.mesh.position.addScaledVector(it.vel, dt);
    it.mesh.rotation.x += it.spin.x * dt;
    it.mesh.rotation.y += it.spin.y * dt;
    it.mesh.rotation.z += it.spin.z * dt;

    // Firecracker sizzling sparks!
    if (it.type === 'bomb' && Math.random() < 0.45) {
      it.fuseTip.getWorldPosition(_tmpV);
      spawnParticle(_tmpV, new THREE.Vector3((Math.random() - 0.5) * 1.4, 1.1 + Math.random(), 0.2), COLORS.orange, 0.55, 0.22, -4);
    }

    if (it.mesh.position.y < -2.2) {
      scene.remove(it.mesh);
      activeItems.splice(i, 1);
      if (it.type === 'fruit' && game.phase === 'playing') {
        loseLife('Missed a fruit!');
      }
    }
  }

  // Update crisp slash-line streaks
  for (let i = slashLines.length - 1; i >= 0; i--) {
    const s = slashLines[i];
    s.life -= rawDt;
    if (s.life <= 0) {
      scene.remove(s.mesh);
      slashLines.splice(i, 1);
      continue;
    }
    const ratio = s.life / s.maxLife;
    s.mesh.material.opacity = ratio;
    s.mesh.scale.set(1 + (1 - ratio) * 0.45, Math.max(0.15, ratio), 1);
  }

  // Update cut fruit chunks (final burst)
  for (let i = slicedHalves.length - 1; i >= 0; i--) {
    const h = slicedHalves[i];
    h.vel.y -= 10.5 * dt;
    h.mesh.position.addScaledVector(h.vel, dt);
    h.mesh.rotation.z += h.spin * dt;
    h.mesh.rotation.x += h.spin * 0.4 * dt;
    if (h.mesh.position.y < -2.8) {
      scene.remove(h.mesh);
      slicedHalves.splice(i, 1);
    }
  }

  // Update pooled particles (juice, bomb sparks, sky fireworks!)
  for (let i = 0; i < particlePool.length; i++) {
    const p = particlePool[i];
    if (!p.active) continue;
    p.life -= dt;
    if (p.life <= 0) {
      p.active = false;
      p.mesh.visible = false;
      continue;
    }
    p.vel.y += p.gravity * dt;
    p.mesh.position.addScaledVector(p.vel, dt);
    p.mesh.material.opacity = Math.max(0, p.life / p.maxLife);
  }

  // Camera shake on firecracker bombs
  if (game.shake > 0) {
    game.shake = Math.max(0, game.shake - dt * 1.1);
    camera.position.x = (Math.random() - 0.5) * game.shake;
    camera.position.y = 1.35 + (Math.random() - 0.5) * game.shake;
  } else {
    camera.position.x = 0;
    camera.position.y = 1.35;
  }

  // Decay swing meter & throttle HUD DOM updates (~12 Hz)
  phone.liveSwingEnergy *= Math.pow(0.06, dt);
  phone.mouseSpeed *= Math.pow(0.04, dt);
  swingFillEl.style.width = `${Math.round(Math.min(1, phone.liveSwingEnergy) * 100)}%`;

  uiTick += dt;
  if (uiTick >= 0.08) {
    uiTick = 0;
    if (game.mode === 'rush60' && game.phase === 'playing') {
      timerValEl.textContent = String(Math.ceil(game.timeLeft));
    }
  }

  renderer.render(scene, camera);
}

updateBestLabels();
updateLivesUI();
initRoom(generateRoomId());
requestAnimationFrame(animate);
