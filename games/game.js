import * as THREE from 'three';

/* ============================================================================
   Constants — ITTF-inspired proportions (1 unit = 1 meter)
   ============================================================================ */
const TABLE_LENGTH = 2.74;
const TABLE_WIDTH = 1.525;
const TABLE_HALF_L = TABLE_LENGTH / 2;   // 1.37
const TABLE_HALF_W = TABLE_WIDTH / 2;    // 0.7625
const TABLE_TOP_Y = 0.76;
const TABLE_THICKNESS = 0.045;
const NET_HEIGHT = 0.1525;
const NET_OVERHANG = 0.1525;
const NET_WIDTH = TABLE_WIDTH + NET_OVERHANG * 2;

const BALL_RADIUS = 0.028;               // slightly enlarged for crisp laptop readability
const GRAVITY = -9.81;
const AIR_DRAG = 0.14;
const MAGNUS_COEFF = 0.0085;
const TABLE_RESTITUTION = 0.85;
const FIXED_DT = 1 / 240;

const PLAYER_Z = TABLE_HALF_L + 0.08;    // 1.45
const CPU_Z = -(TABLE_HALF_L + 0.08);    // -1.45

const WIN_SCORE = 11;
const PEER_PREFIX = 'arunk-tt-';

const ICE_CONFIG = {
  iceCandidatePoolSize: 2,
  iceServers: [
    { urls: 'stun:stun.cloudflare.com:3478' },
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' }
  ]
};

const DIFFICULTY = {
  easy: {
    name: 'Easy',
    moveSpeed: 3.1,
    aimSpread: 0.42,
    returnSpeedMin: 4.5,
    returnSpeedMax: 6.1,
    topspinMax: 24,
    errorChance: 0.14,
    reactZ: 0.15
  },
  medium: {
    name: 'Medium',
    moveSpeed: 4.6,
    aimSpread: 0.56,
    returnSpeedMin: 5.4,
    returnSpeedMax: 7.6,
    topspinMax: 42,
    errorChance: 0.07,
    reactZ: 0.35
  },
  hard: {
    name: 'Hard',
    moveSpeed: 6.4,
    aimSpread: 0.66,
    returnSpeedMin: 6.5,
    returnSpeedMax: 9.2,
    topspinMax: 60,
    errorChance: 0.025,
    reactZ: 0.65
  }
};

/* ============================================================================
   DOM References
   ============================================================================ */
const sceneContainer = document.getElementById('scene-container');
const connectionPill = document.getElementById('connection-pill');
const connectionText = document.getElementById('connection-text');
const scoreCpuEl = document.getElementById('score-cpu');
const scorePlayerEl = document.getElementById('score-player');
const serveDotCpu = document.getElementById('serve-dot-cpu');
const serveDotPlayer = document.getElementById('serve-dot-player');
const rallyBadgeEl = document.getElementById('rally-badge');
const matchInfoEl = document.getElementById('match-info');
const calloutEl = document.getElementById('callout');
const calloutMainEl = document.getElementById('callout-main');
const calloutSubEl = document.getElementById('callout-sub');
const shotTelemetryEl = document.getElementById('shot-telemetry');
const shotPowerEl = document.getElementById('shot-power');
const shotSpinEl = document.getElementById('shot-spin');

const inputModeLabel = document.getElementById('input-mode-label');
const sensorHzEl = document.getElementById('sensor-hz');
const batTiltReadoutEl = document.getElementById('bat-tilt-readout');
const swingBarFillEl = document.getElementById('swing-bar-fill');

const difficultySelect = document.getElementById('difficulty-select');
const btnPair = document.getElementById('btn-pair');
const btnCloseQr = document.getElementById('btn-close-qr');
const qrPanel = document.getElementById('qr-panel');
const qrcodeEl = document.getElementById('qrcode');
const roomCodeEl = document.getElementById('room-code');
const btnNewRoom = document.getElementById('btn-new-room');
const controllerUrlInput = document.getElementById('controller-url-input');
const btnCopyUrl = document.getElementById('btn-copy-url');
const qrFooterStatus = document.getElementById('qr-footer-status');

const btnMute = document.getElementById('btn-mute');
const iconSoundOn = document.getElementById('icon-sound-on');
const iconSoundOff = document.getElementById('icon-sound-off');

const btnServe = document.getElementById('btn-serve');
const btnRecenterHost = document.getElementById('btn-recenter-host');
const btnMouseToggle = document.getElementById('btn-mouse-toggle');
const btnReset = document.getElementById('btn-reset');

const gameoverModal = document.getElementById('gameover-modal');
const gameoverTitle = document.getElementById('gameover-title');
const gameoverScore = document.getElementById('gameover-score');
const statBestRally = document.getElementById('stat-best-rally');
const statTopSpeed = document.getElementById('stat-top-speed');
const btnRematch = document.getElementById('btn-rematch');

/* ============================================================================
   Procedural Web Audio SFX (Layered wood/rubber hit, plastic bounce, applause)
   ============================================================================ */
const sound = {
  ctx: null,
  noiseBuf: null,
  muted: false,
  ensure() {
    if (this.muted) return null;
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) {
        this.ctx = new AC();
        // Pre-build reusable short white noise buffer for rubber snap, whoosh & applause
        const len = Math.floor(this.ctx.sampleRate * 0.6);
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
  paddleHit(power01 = 0.5, spinMag = 0) {
    const ctx = this.ensure();
    if (!ctx) return;
    const t = ctx.currentTime;
    // 1) Woody blade "pok" resonance
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    const base = 260 + power01 * 210;
    osc.frequency.setValueAtTime(base * 1.55, t);
    osc.frequency.exponentialRampToValueAtTime(base * 0.52, t + 0.048);
    gain.gain.setValueAtTime(0.22 + power01 * 0.24, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.068);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.075);

    // 2) Crisp rubber snap / spin brush noise burst
    if (this.noiseBuf) {
      const n = ctx.createBufferSource();
      n.buffer = this.noiseBuf;
      const filt = ctx.createBiquadFilter();
      filt.type = 'bandpass';
      filt.frequency.setValueAtTime(1600 + power01 * 1400 + Math.min(800, spinMag * 12), t);
      filt.Q.setValueAtTime(2.2, t);
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.08 + power01 * 0.14 + Math.min(0.08, spinMag * 0.0012), t);
      ng.gain.exponentialRampToValueAtTime(0.001, t + 0.045);
      n.connect(filt).connect(ng).connect(ctx.destination);
      n.start(t);
      n.stop(t + 0.052);
    }
  },
  whoosh(power01 = 0.5) {
    const ctx = this.ensure();
    if (!ctx || !this.noiseBuf) return;
    const t = ctx.currentTime;
    const n = ctx.createBufferSource();
    n.buffer = this.noiseBuf;
    const filt = ctx.createBiquadFilter();
    filt.type = 'bandpass';
    filt.frequency.setValueAtTime(420, t);
    filt.frequency.exponentialRampToValueAtTime(980 + power01 * 500, t + 0.09);
    filt.Q.setValueAtTime(1.4, t);
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.001, t);
    ng.gain.linearRampToValueAtTime(0.04 + power01 * 0.05, t + 0.03);
    ng.gain.exponentialRampToValueAtTime(0.001, t + 0.13);
    n.connect(filt).connect(ng).connect(ctx.destination);
    n.start(t);
    n.stop(t + 0.14);
  },
  tableBounce(speed = 3) {
    const ctx = this.ensure();
    if (!ctx) return;
    const t = ctx.currentTime;
    const vol = THREE.MathUtils.clamp(speed / 8.5, 0.07, 0.30);
    // Authentic hollow celluloid ping-pong ball dual resonance
    [1180, 2420].forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, t);
      osc.frequency.exponentialRampToValueAtTime(freq * 0.62, t + 0.026);
      gain.gain.setValueAtTime(idx === 0 ? vol : vol * 0.42, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.034);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.04);
    });
  },
  netClip() {
    const ctx = this.ensure();
    if (!ctx) return;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(220, t);
    osc.frequency.exponentialRampToValueAtTime(95, t + 0.065);
    gain.gain.setValueAtTime(0.14, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.075);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.08);
  },
  point(won) {
    const ctx = this.ensure();
    if (!ctx) return;
    const t = ctx.currentTime;
    const notes = won ? [523.25, 659.25, 783.99] : [311.13, 246.94];
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      const st = t + i * 0.07;
      osc.frequency.setValueAtTime(freq, st);
      gain.gain.setValueAtTime(0.10, st);
      gain.gain.exponentialRampToValueAtTime(0.001, st + 0.24);
      osc.connect(gain).connect(ctx.destination);
      osc.start(st);
      osc.stop(st + 0.26);
    });
    // Soft arena applause swell when player scores!
    if (won && this.noiseBuf) {
      const n = ctx.createBufferSource();
      n.buffer = this.noiseBuf;
      const filt = ctx.createBiquadFilter();
      filt.type = 'bandpass';
      filt.frequency.setValueAtTime(1150, t);
      filt.Q.setValueAtTime(0.8, t);
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.001, t);
      ng.gain.linearRampToValueAtTime(0.045, t + 0.08);
      ng.gain.exponentialRampToValueAtTime(0.001, t + 0.55);
      n.connect(filt).connect(ng).connect(ctx.destination);
      n.start(t);
      n.stop(t + 0.58);
    }
  },
  victory(won) {
    const ctx = this.ensure();
    if (!ctx) return;
    const t = ctx.currentTime;
    const notes = won ? [523.25, 659.25, 783.99, 1046.5] : [293.66, 261.63, 220];
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      const st = t + i * 0.11;
      osc.frequency.setValueAtTime(freq, st);
      gain.gain.setValueAtTime(0.14, st);
      gain.gain.exponentialRampToValueAtTime(0.001, st + 0.45);
      osc.connect(gain).connect(ctx.destination);
      osc.start(st);
      osc.stop(st + 0.48);
    });
  }
};

window.addEventListener('pointerdown', () => sound.ensure(), { once: true });

btnMute.addEventListener('click', () => {
  sound.muted = !sound.muted;
  iconSoundOn.hidden = sound.muted;
  iconSoundOff.hidden = !sound.muted;
});

/* ============================================================================
   Three.js Scene Setup — Asian Games Hangzhou Tournament Arena Theme
   ============================================================================ */
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x28206f);
scene.fog = new THREE.Fog(0x28206f, 11, 28);

const camera = new THREE.PerspectiveCamera(46, window.innerWidth / window.innerHeight, 0.05, 45);
camera.position.set(0, 1.88, 3.02);
camera.lookAt(0, 0.84, -0.35);

const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.06;
sceneContainer.appendChild(renderer.domElement);

// Bright, crisp indoor stadium lighting
const hemiLight = new THREE.HemisphereLight(0xf3f0ff, 0x9c3f41, 1.08);
scene.add(hemiLight);

const keyLight = new THREE.DirectionalLight(0xffffff, 1.85);
keyLight.position.set(2.2, 6.0, 2.6);
keyLight.castShadow = true;
keyLight.shadow.mapSize.set(2048, 2048);
keyLight.shadow.camera.near = 1;
keyLight.shadow.camera.far = 16;
keyLight.shadow.camera.left = -4;
keyLight.shadow.camera.right = 4;
keyLight.shadow.camera.top = 4;
keyLight.shadow.camera.bottom = -4;
keyLight.shadow.bias = -0.0005;
scene.add(keyLight);

const rimLight = new THREE.DirectionalLight(0xc4b5fd, 0.72);
rimLight.position.set(-3.2, 3.0, -3.8);
scene.add(rimLight);

const overheadGlow = new THREE.PointLight(0xffffff, 1.35, 16);
overheadGlow.position.set(0, 3.4, 0);
scene.add(overheadGlow);

// Suspended arena LED light rig bars (broadcast stadium look)
const lightBarMat = new THREE.MeshBasicMaterial({ color: 0xf5f3ff });
const rigFrameMat = new THREE.MeshStandardMaterial({ color: 0x1e1b3a, roughness: 0.5, metalness: 0.6 });
[-0.85, 0.85].forEach((bx) => {
  const bar = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.05, 3.2), lightBarMat);
  bar.position.set(bx, 3.55, 0);
  scene.add(bar);
  const housing = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.08, 3.3), rigFrameMat);
  housing.position.set(bx, 3.61, 0);
  scene.add(housing);
});

/* ── Coral-Red Tournament Court Floor ── */
function createFloorTexture() {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 1024;
  const ctx = c.getContext('2d');

  // Vibrant coral-red / terracotta tournament rubber mat
  const grad = ctx.createRadialGradient(512, 480, 120, 512, 512, 740);
  grad.addColorStop(0, '#de6963');
  grad.addColorStop(0.65, '#ce5854');
  grad.addColorStop(1, '#b64947');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 1024, 1024);

  // Subtle matte vinyl grain
  ctx.fillStyle = 'rgba(255,255,255,0.025)';
  for (let i = 0; i < 6500; i++) {
    ctx.fillRect(Math.random() * 1024, Math.random() * 1024, 2, 2);
  }
  ctx.fillStyle = 'rgba(0,0,0,0.02)';
  for (let i = 0; i < 3500; i++) {
    ctx.fillRect(Math.random() * 1024, Math.random() * 1024, 2, 2);
  }

  // Court subtle border decal
  ctx.strokeStyle = 'rgba(255,255,255,0.12)';
  ctx.lineWidth = 4;
  ctx.strokeRect(215, 220, 594, 584);

  // Subtle floor lettering behind table
  ctx.save();
  ctx.fillStyle = 'rgba(255,255,255,0.22)';
  ctx.font = '800 32px Inter, Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('TABLE TENNIS ARENA', 512, 268);
  ctx.restore();

  const tex = new THREE.CanvasTexture(c);
  tex.anisotropy = 8;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const floor = new THREE.Mesh(
  new THREE.PlaneGeometry(18, 18),
  new THREE.MeshStandardMaterial({ map: createFloorTexture(), roughness: 0.88, metalness: 0.02 })
);
floor.rotation.x = -Math.PI / 2;
floor.receiveShadow = true;
scene.add(floor);

/* ── Royal Purple Surround Barriers (Hangzhou Aesthetic) ── */
function createBarrierTexture(labelLeft, labelRight) {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 160;
  const ctx = c.getContext('2d');

  const g = ctx.createLinearGradient(0, 0, 1024, 160);
  g.addColorStop(0, '#3e3091');
  g.addColorStop(0.5, '#4c3ca8');
  g.addColorStop(1, '#392a87');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 1024, 160);

  // Soft lavender top trim line
  ctx.fillStyle = 'rgba(224, 215, 255, 0.55)';
  ctx.fillRect(0, 0, 1024, 6);

  // Stylized wave motif
  ctx.strokeStyle = 'rgba(216, 206, 255, 0.25)';
  ctx.lineWidth = 4;
  for (let w = 0; w < 3; w++) {
    ctx.beginPath();
    for (let x = 0; x <= 1024; x += 16) {
      const y = 115 + Math.sin(x * 0.015 + w * 0.7) * 14 + w * 10;
      if (x === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }

  // Divider panel seams
  ctx.fillStyle = 'rgba(20, 14, 60, 0.35)';
  ctx.fillRect(510, 0, 4, 160);

  // Clean original arena typography
  ctx.fillStyle = 'rgba(241, 238, 255, 0.78)';
  ctx.font = '800 38px Inter, Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(labelLeft, 256, 94);
  ctx.fillText(labelRight, 768, 94);

  const tex = new THREE.CanvasTexture(c);
  tex.anisotropy = 4;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const backBarrierMat = new THREE.MeshStandardMaterial({
  map: createBarrierTexture('TABLE TENNIS', 'CHAMPIONSHIP'),
  roughness: 0.65,
  metalness: 0.08
});
const sideBarrierMat = new THREE.MeshStandardMaterial({
  map: createBarrierTexture('ARENA COURT', 'PHONE BAT'),
  roughness: 0.65,
  metalness: 0.08
});
const barrierEdgeMat = new THREE.MeshStandardMaterial({ color: 0x302375, roughness: 0.7 });

const backBarrier = new THREE.Mesh(
  new THREE.BoxGeometry(6.8, 0.74, 0.09),
  [barrierEdgeMat, barrierEdgeMat, barrierEdgeMat, barrierEdgeMat, backBarrierMat, barrierEdgeMat]
);
backBarrier.position.set(0, 0.37, -3.55);
backBarrier.receiveShadow = true;
backBarrier.castShadow = true;
scene.add(backBarrier);

const leftBarrier = new THREE.Mesh(
  new THREE.BoxGeometry(0.09, 0.74, 7.2),
  [sideBarrierMat, barrierEdgeMat, barrierEdgeMat, barrierEdgeMat, barrierEdgeMat, barrierEdgeMat]
);
leftBarrier.position.set(-3.4, 0.37, 0);
leftBarrier.receiveShadow = true;
scene.add(leftBarrier);

const rightBarrier = new THREE.Mesh(
  new THREE.BoxGeometry(0.09, 0.74, 7.2),
  [barrierEdgeMat, sideBarrierMat, barrierEdgeMat, barrierEdgeMat, barrierEdgeMat, barrierEdgeMat]
);
rightBarrier.position.set(3.4, 0.37, 0);
rightBarrier.receiveShadow = true;
scene.add(rightBarrier);

/* ── Tall Indigo-Purple Stadium Backdrop Walls & Center Tunnel ── */
function createBackdropTexture(side) {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 512;
  const ctx = c.getContext('2d');

  const g = ctx.createLinearGradient(0, 0, 0, 512);
  g.addColorStop(0, '#36268c');
  g.addColorStop(0.55, '#2b2078');
  g.addColorStop(1, '#20185f');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 1024, 512);

  // Subtle top arena glow band
  const band = ctx.createLinearGradient(0, 0, 1024, 0);
  band.addColorStop(0, 'rgba(167, 139, 250, 0.14)');
  band.addColorStop(0.5, 'rgba(221, 214, 254, 0.24)');
  band.addColorStop(1, 'rgba(167, 139, 250, 0.14)');
  ctx.fillStyle = band;
  ctx.fillRect(0, 0, 1024, 20);

  if (side === 'left') {
    ctx.fillStyle = 'rgba(230, 224, 255, 0.36)';
    ctx.font = '800 88px Inter, Arial, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('ASIAN', 64, 210);
    ctx.fillText('ARENA', 64, 305);
  } else {
    // Stylized wave crest emblem (inspired by Hangzhou curves, original artwork)
    ctx.save();
    ctx.strokeStyle = 'rgba(226, 220, 255, 0.42)';
    ctx.lineWidth = 6;
    for (let r = 0; r < 5; r++) {
      ctx.beginPath();
      ctx.arc(270, 290, 62 + r * 20, Math.PI * 1.05, Math.PI * 1.88);
      ctx.stroke();
    }
    ctx.restore();
    ctx.fillStyle = 'rgba(230, 224, 255, 0.4)';
    ctx.font = '700 50px Inter, Arial, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('TABLE TENNIS', 440, 225);
    ctx.font = '600 32px Inter, Arial, sans-serif';
    ctx.fillStyle = 'rgba(205, 194, 255, 0.38)';
    ctx.fillText('GRAND FINALS', 440, 275);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const backdropLeft = new THREE.Mesh(
  new THREE.PlaneGeometry(7.2, 4.4),
  new THREE.MeshBasicMaterial({ map: createBackdropTexture('left') })
);
backdropLeft.position.set(-4.65, 2.2, -5.8);
scene.add(backdropLeft);

const backdropRight = new THREE.Mesh(
  new THREE.PlaneGeometry(7.2, 4.4),
  new THREE.MeshBasicMaterial({ map: createBackdropTexture('right') })
);
backdropRight.position.set(4.65, 2.2, -5.8);
scene.add(backdropRight);

// Dark central arena tunnel
const tunnel = new THREE.Mesh(
  new THREE.PlaneGeometry(2.3, 4.4),
  new THREE.MeshBasicMaterial({ color: 0x090814 })
);
tunnel.position.set(0, 2.2, -5.85);
scene.add(tunnel);

/* ── Official Props: Left Umpire Chair & Right Purple Score Desk ── */
const umpireGroup = new THREE.Group();
const frameDarkMat = new THREE.MeshStandardMaterial({ color: 0x1e2028, roughness: 0.5, metalness: 0.6 });
const purplePropMat = new THREE.MeshStandardMaterial({ color: 0x433291, roughness: 0.58, metalness: 0.1 });
[[-0.22, -0.22], [0.22, -0.22], [-0.22, 0.22], [0.22, 0.22]].forEach(([lx, lz]) => {
  const ul = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.02, 0.92, 8), frameDarkMat);
  ul.position.set(lx, 0.46, lz);
  ul.castShadow = true;
  umpireGroup.add(ul);
});
const seat = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.08, 0.48), purplePropMat);
seat.position.set(0, 0.92, 0);
umpireGroup.add(seat);
const backrest = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.42, 0.48), purplePropMat);
backrest.position.set(-0.22, 1.15, 0);
umpireGroup.add(backrest);
umpireGroup.position.set(-2.65, 0, -0.15);
scene.add(umpireGroup);

const deskGroup = new THREE.Group();
const deskBody = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.72, 0.88), purplePropMat);
deskBody.position.set(0, 0.36, 0);
deskBody.castShadow = true;
deskBody.receiveShadow = true;
deskGroup.add(deskBody);
const deskCanvas = document.createElement('canvas');
deskCanvas.width = 128;
deskCanvas.height = 128;
const dctx = deskCanvas.getContext('2d');
dctx.fillStyle = '#3b2c82';
dctx.fillRect(0, 0, 128, 128);
dctx.fillStyle = '#f8fafc';
dctx.font = '800 72px Inter, Arial, sans-serif';
dctx.textAlign = 'center';
dctx.textBaseline = 'middle';
dctx.fillText('5', 64, 66);
const deskNumTex = new THREE.CanvasTexture(deskCanvas);
deskNumTex.colorSpace = THREE.SRGBColorSpace;
const deskNumPlate = new THREE.Mesh(
  new THREE.PlaneGeometry(0.32, 0.32),
  new THREE.MeshBasicMaterial({ map: deskNumTex })
);
deskNumPlate.position.set(0, 0.42, 0.445);
deskGroup.add(deskNumPlate);
const deskTablet = new THREE.Mesh(
  new THREE.BoxGeometry(0.28, 0.18, 0.04),
  new THREE.MeshStandardMaterial({ color: 0x0f172a, emissive: 0x1e293b, roughness: 0.3 })
);
deskTablet.position.set(0, 0.81, 0);
deskTablet.rotation.x = -0.35;
deskGroup.add(deskTablet);
deskGroup.position.set(2.55, 0, 0.1);
scene.add(deskGroup);

/* ── Hangzhou Charcoal-Black Table with Sculpted Gold Arch Pedestal Legs ── */
function createTableTexture() {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 1792;
  const ctx = c.getContext('2d');

  // Sleek matte charcoal-black tournament top (matching the Hangzhou photo)
  const grad = ctx.createLinearGradient(0, 0, 1024, 1792);
  grad.addColorStop(0, '#23262b');
  grad.addColorStop(0.5, '#2b2e34');
  grad.addColorStop(1, '#1e2025');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 1024, 1792);

  // Subtle matte anti-glare grain
  ctx.fillStyle = 'rgba(255,255,255,0.012)';
  for (let i = 0; i < 4500; i++) {
    ctx.fillRect(Math.random() * 1024, Math.random() * 1792, 2, 2);
  }

  // Crisp bright white outer boundary lines
  const lw = 24;
  ctx.strokeStyle = '#f8fafc';
  ctx.lineWidth = lw;
  ctx.strokeRect(lw / 2, lw / 2, 1024 - lw, 1792 - lw);

  // White center line
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(1024 / 2 - 5, lw, 10, 1792 - lw * 2);

  // Subtle center seam under the net
  ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
  ctx.fillRect(0, 1792 / 2 - 3, 1024, 6);

  const tex = new THREE.CanvasTexture(c);
  tex.anisotropy = 8;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const tableGroup = new THREE.Group();
scene.add(tableGroup);

const tableTopMat = new THREE.MeshStandardMaterial({
  map: createTableTexture(),
  roughness: 0.36,
  metalness: 0.12
});
const tableSideMat = new THREE.MeshStandardMaterial({ color: 0x17191d, roughness: 0.5, metalness: 0.25 });

const tableTopMesh = new THREE.Mesh(
  new THREE.BoxGeometry(TABLE_WIDTH, TABLE_THICKNESS, TABLE_LENGTH),
  [tableSideMat, tableSideMat, tableTopMat, tableSideMat, tableSideMat, tableSideMat]
);
tableTopMesh.position.set(0, TABLE_TOP_Y - TABLE_THICKNESS / 2, 0);
tableTopMesh.receiveShadow = true;
tableTopMesh.castShadow = true;
tableGroup.add(tableTopMesh);

// Thin crisp white/silver underside accent trim
const apronTrim = new THREE.Mesh(
  new THREE.BoxGeometry(TABLE_WIDTH + 0.008, 0.012, TABLE_LENGTH + 0.008),
  new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.4, metalness: 0.3 })
);
apronTrim.position.set(0, TABLE_TOP_Y - TABLE_THICKNESS + 0.006, 0);
tableGroup.add(apronTrim);

// Dark recessed under-frame
const apron = new THREE.Mesh(
  new THREE.BoxGeometry(TABLE_WIDTH - 0.16, 0.075, TABLE_LENGTH - 0.22),
  new THREE.MeshStandardMaterial({ color: 0x16181c, roughness: 0.6, metalness: 0.35 })
);
apron.position.set(0, TABLE_TOP_Y - TABLE_THICKNESS - 0.038, 0);
tableGroup.add(apron);

// Sculpted champagne-gold arched pedestal base (signature Hangzhou table silhouette)
const goldBaseMat = new THREE.MeshStandardMaterial({
  color: 0xc8b257,
  roughness: 0.34,
  metalness: 0.68
});

function createGoldArchSide() {
  const s = new THREE.Shape();
  s.moveTo(-0.92, 0);
  s.lineTo(-0.68, 0);
  s.quadraticCurveTo(0, 0.44, 0.68, 0);
  s.lineTo(0.92, 0);
  s.quadraticCurveTo(0.82, 0.46, 0.56, 0.67);
  s.lineTo(-0.56, 0.67);
  s.quadraticCurveTo(-0.82, 0.46, -0.92, 0);
  const geo = new THREE.ExtrudeGeometry(s, {
    depth: 0.09,
    bevelEnabled: true,
    bevelSegments: 2,
    steps: 1,
    bevelSize: 0.012,
    bevelThickness: 0.012
  });
  const mesh = new THREE.Mesh(geo, goldBaseMat);
  mesh.rotation.y = Math.PI / 2;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

const leftArch = createGoldArchSide();
leftArch.position.set(-TABLE_HALF_W + 0.16, 0, 0);
tableGroup.add(leftArch);

const rightArch = createGoldArchSide();
rightArch.position.set(TABLE_HALF_W - 0.25, 0, 0);
tableGroup.add(rightArch);

// Center dark structural spine connecting both gold arches
const centerSpine = new THREE.Mesh(
  new THREE.BoxGeometry(TABLE_WIDTH - 0.38, 0.28, 0.18),
  new THREE.MeshStandardMaterial({ color: 0x1b1d22, roughness: 0.55, metalness: 0.4 })
);
centerSpine.position.set(0, 0.52, 0);
centerSpine.castShadow = true;
tableGroup.add(centerSpine);

/* ── Net & Posts (Charcoal mesh with crisp white tape) ── */
function createNetTexture() {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 64;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, 256, 64);
  ctx.strokeStyle = 'rgba(20, 20, 28, 0.72)';
  ctx.lineWidth = 2.5;
  for (let x = 0; x < 256; x += 8) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, 64);
    ctx.stroke();
  }
  for (let y = 0; y < 64; y += 8) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(256, y);
    ctx.stroke();
  }
  // White top tape
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, 0, 256, 7);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.repeat.set(6, 1);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const netMesh = new THREE.Mesh(
  new THREE.PlaneGeometry(NET_WIDTH, NET_HEIGHT),
  new THREE.MeshStandardMaterial({
    map: createNetTexture(),
    transparent: true,
    alphaTest: 0.1,
    side: THREE.DoubleSide,
    roughness: 0.8
  })
);
netMesh.position.set(0, TABLE_TOP_Y + NET_HEIGHT / 2, 0);
tableGroup.add(netMesh);

const postGeo = new THREE.CylinderGeometry(0.014, 0.014, NET_HEIGHT + 0.04, 12);
const postMat = new THREE.MeshStandardMaterial({ color: 0x1e2026, metalness: 0.65, roughness: 0.35 });
const postL = new THREE.Mesh(postGeo, postMat);
postL.position.set(-NET_WIDTH / 2, TABLE_TOP_Y + NET_HEIGHT / 2 - 0.01, 0);
tableGroup.add(postL);
const postR = postL.clone();
postR.position.x = NET_WIDTH / 2;
tableGroup.add(postR);

/* ── Paddles ── */
function createPaddleMesh(rubberHex, handleHex, faceForwardSign = -1) {
  const pivot = new THREE.Group();

  // Blade geometry (rotated so front/back faces point along ±Z)
  const bladeRadius = 0.088;
  const bladeThick = 0.011;

  const woodMat = new THREE.MeshStandardMaterial({ color: 0xd9a066, roughness: 0.6 });
  const frontMat = new THREE.MeshStandardMaterial({ color: rubberHex, roughness: 0.42, metalness: 0.05 });
  const backMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.48, metalness: 0.05 });

  const bladeCore = new THREE.Mesh(new THREE.CylinderGeometry(bladeRadius, bladeRadius * 0.94, bladeThick, 32), woodMat);
  bladeCore.rotation.x = Math.PI / 2;
  bladeCore.scale.set(0.95, 1.08, 1);
  bladeCore.castShadow = true;
  pivot.add(bladeCore);

  // Rubber caps
  const capGeo = new THREE.CircleGeometry(bladeRadius * 0.97, 32);
  const frontCap = new THREE.Mesh(capGeo, frontMat);
  frontCap.scale.set(0.95, 1.08, 1);
  frontCap.position.z = faceForwardSign * (bladeThick / 2 + 0.001);
  if (faceForwardSign < 0) frontCap.rotation.y = Math.PI;
  pivot.add(frontCap);

  const backCap = new THREE.Mesh(capGeo, backMat);
  backCap.scale.set(0.95, 1.08, 1);
  backCap.position.z = -faceForwardSign * (bladeThick / 2 + 0.001);
  if (faceForwardSign > 0) backCap.rotation.y = Math.PI;
  pivot.add(backCap);

  // Edge tape
  const edgeRing = new THREE.Mesh(
    new THREE.TorusGeometry(bladeRadius * 0.96, 0.006, 8, 36),
    new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.5 })
  );
  edgeRing.scale.set(0.95, 1.08, 1);
  pivot.add(edgeRing);

  // Flared handle (extends downward from blade)
  const handle = new THREE.Mesh(
    new THREE.CylinderGeometry(0.014, 0.019, 0.115, 14),
    new THREE.MeshStandardMaterial({ color: handleHex, roughness: 0.65 })
  );
  handle.position.set(0, -bladeRadius - 0.042, 0);
  handle.scale.set(1.15, 1, 0.72);
  handle.castShadow = true;
  pivot.add(handle);

  return pivot;
}

// Player paddle (red rubber facing -Z toward CPU) + subtle translucent forearm for real feel
const playerPaddleRoot = new THREE.Group();
const playerPaddleTilt = createPaddleMesh(0xef4444, 0x92400e, -1);
playerPaddleRoot.add(playerPaddleTilt);

const playerHandMat = new THREE.MeshStandardMaterial({
  color: 0xe6b89c,
  roughness: 0.7,
  transparent: true,
  opacity: 0.58
});
const playerWrist = new THREE.Mesh(new THREE.SphereGeometry(0.026, 12, 12), playerHandMat);
playerWrist.position.set(0, -0.145, 0.015);
playerPaddleTilt.add(playerWrist);

const playerForearm = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.032, 0.24, 12), playerHandMat);
playerForearm.position.set(0.035, -0.22, 0.11);
playerForearm.rotation.set(0.95, 0, -0.25);
playerPaddleTilt.add(playerForearm);

playerPaddleRoot.position.set(0, 1.02, PLAYER_Z);
scene.add(playerPaddleRoot);

// Soft glow ring around player paddle when swinging / hitting
const swingRing = new THREE.Mesh(
  new THREE.RingGeometry(0.10, 0.135, 32),
  new THREE.MeshBasicMaterial({ color: 0xfde047, transparent: true, opacity: 0, side: THREE.DoubleSide })
);
playerPaddleTilt.add(swingRing);

// Incoming ball target / bounce prediction ring on player side
const targetMarker = new THREE.Mesh(
  new THREE.RingGeometry(0.055, 0.085, 32),
  new THREE.MeshBasicMaterial({ color: 0xfde047, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false })
);
targetMarker.rotation.x = -Math.PI / 2;
targetMarker.position.y = TABLE_TOP_Y + 0.004;
scene.add(targetMarker);

// Impact spark particle pool (Wii Sports / arcade smash juice!)
const SPARK_COUNT = 18;
const sparkMeshes = [];
const sparkGeo = new THREE.SphereGeometry(0.012, 6, 6);
for (let i = 0; i < SPARK_COUNT; i++) {
  const m = new THREE.Mesh(
    sparkGeo,
    new THREE.MeshBasicMaterial({ color: 0xfde047, transparent: true, opacity: 0 })
  );
  m.visible = false;
  scene.add(m);
  sparkMeshes.push({ mesh: m, vel: new THREE.Vector3(), life: 0 });
}

function spawnHitSparks(pos, power01 = 0.5, isPerfect = false) {
  const color = isPerfect ? 0xfde047 : (power01 > 0.72 ? 0xf97316 : 0x7dd3fc);
  for (let i = 0; i < sparkMeshes.length; i++) {
    const sp = sparkMeshes[i];
    sp.mesh.position.copy(pos);
    sp.mesh.material.color.setHex(color);
    const speed = 1.6 + Math.random() * (2.2 + power01 * 2.4);
    const ang = Math.random() * Math.PI * 2;
    const elev = (Math.random() - 0.35) * 2.2;
    sp.vel.set(Math.cos(ang) * speed, elev + 1.2, Math.sin(ang) * speed);
    sp.life = 0.25 + Math.random() * 0.22;
    sp.mesh.visible = true;
    sp.mesh.scale.setScalar(0.8 + power01 * 0.9);
  }
}

/* ── Articulated 3D Human Opponent (Hangzhou Tournament Athlete) ── */
const cpuAvatar = new THREE.Group();
cpuAvatar.position.set(0, 0, -TABLE_HALF_L - 0.52);
scene.add(cpuAvatar);

const skinMat = new THREE.MeshStandardMaterial({ color: 0xe3b18d, roughness: 0.68 });
const jerseyMat = new THREE.MeshStandardMaterial({ color: 0x262270, roughness: 0.55 });
const trimCoralMat = new THREE.MeshStandardMaterial({ color: 0xe05d5a, roughness: 0.5 });
const shortsMat = new THREE.MeshStandardMaterial({ color: 0x161724, roughness: 0.65 });
const hairMat = new THREE.MeshStandardMaterial({ color: 0x18161a, roughness: 0.8 });
const shoeMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.45 });

function makeLimb(rTop, rBot, len, mat) {
  const g = new THREE.Mesh(new THREE.CylinderGeometry(rTop, rBot, len, 12), mat);
  g.castShadow = true;
  return g;
}

// Legs
const cpuLegL = new THREE.Group();
cpuLegL.position.set(-0.11, 0.82, 0);
const thighL = makeLimb(0.068, 0.056, 0.42, skinMat);
thighL.position.y = -0.21;
const shinL = makeLimb(0.052, 0.04, 0.4, skinMat);
shinL.position.y = -0.58;
const shoeL = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.075, 0.22), shoeMat);
shoeL.position.set(0, -0.78, 0.045);
shoeL.castShadow = true;
cpuLegL.add(thighL, shinL, shoeL);
cpuAvatar.add(cpuLegL);

const cpuLegR = new THREE.Group();
cpuLegR.position.set(0.11, 0.82, 0);
const thighR = makeLimb(0.068, 0.056, 0.42, skinMat);
thighR.position.y = -0.21;
const shinR = makeLimb(0.052, 0.04, 0.4, skinMat);
shinR.position.y = -0.58;
const shoeR = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.075, 0.22), shoeMat);
shoeR.position.set(0, -0.78, 0.045);
shoeR.castShadow = true;
cpuLegR.add(thighR, shinR, shoeR);
cpuAvatar.add(cpuLegR);

// Pelvis / Shorts
const shorts = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.22, 0.21), shortsMat);
shorts.position.set(0, 0.88, 0);
shorts.castShadow = true;
cpuAvatar.add(shorts);

// Upper torso pivot (rotates for athletic twist on every swing!)
const cpuTorsoPivot = new THREE.Group();
cpuTorsoPivot.position.set(0, 0.96, 0);
cpuAvatar.add(cpuTorsoPivot);

const torsoMesh = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.48, 0.21), jerseyMat);
torsoMesh.position.set(0, 0.26, 0);
torsoMesh.castShadow = true;
cpuTorsoPivot.add(torsoMesh);

const neckMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.062, 0.09, 12), skinMat);
neckMesh.position.set(0, 0.54, 0);
cpuTorsoPivot.add(neckMesh);

// Rounded jersey shoulder sleeves
const sleeveL = new THREE.Mesh(new THREE.SphereGeometry(0.068, 12, 10), jerseyMat);
sleeveL.position.set(0.21, 0.44, 0);
const sleeveR = sleeveL.clone();
sleeveR.position.x = -0.21;
cpuTorsoPivot.add(sleeveL, sleeveR);

// Coral shoulder accent stripe
const chestStripe = new THREE.Mesh(new THREE.BoxGeometry(0.40, 0.075, 0.225), trimCoralMat);
chestStripe.position.set(0, 0.44, 0);
cpuTorsoPivot.add(chestStripe);

// Back number decal (looks crisp from behind & front)
const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.095, 0.06, 14), trimCoralMat);
collar.position.set(0, 0.51, 0);
cpuTorsoPivot.add(collar);

// Head pivot (tracks player & incoming ball!)
const cpuHeadPivot = new THREE.Group();
cpuHeadPivot.position.set(0, 0.56, 0);
cpuTorsoPivot.add(cpuHeadPivot);

const headSphere = new THREE.Mesh(new THREE.SphereGeometry(0.125, 20, 18), skinMat);
headSphere.position.y = 0.12;
headSphere.castShadow = true;
cpuHeadPivot.add(headSphere);

const hairCap = new THREE.Mesh(
  new THREE.SphereGeometry(0.132, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.56),
  hairMat
);
hairCap.position.set(0, 0.135, -0.012);
cpuHeadPivot.add(hairCap);

const headband = new THREE.Mesh(new THREE.TorusGeometry(0.126, 0.015, 8, 24), trimCoralMat);
headband.rotation.x = Math.PI / 2 - 0.14;
headband.position.set(0, 0.165, 0.005);
cpuHeadPivot.add(headband);

const eyeMat = new THREE.MeshBasicMaterial({ color: 0x111827 });
const eyeL = new THREE.Mesh(new THREE.SphereGeometry(0.014, 8, 8), eyeMat);
eyeL.position.set(-0.042, 0.125, 0.112);
const eyeR = eyeL.clone();
eyeR.position.x = 0.042;
cpuHeadPivot.add(eyeL, eyeR);

// Left balance arm
const cpuArmL = new THREE.Group();
cpuArmL.position.set(0.24, 0.44, 0);
const upperL = makeLimb(0.048, 0.04, 0.27, skinMat);
upperL.position.y = -0.135;
const foreL = makeLimb(0.038, 0.03, 0.24, skinMat);
foreL.position.set(-0.03, -0.32, 0.11);
foreL.rotation.x = -1.05;
cpuArmL.add(upperL, foreL);
cpuTorsoPivot.add(cpuArmL);

// Right playing arm (from opponent's perspective: on -X side facing +Z!)
const cpuRightShoulder = new THREE.Group();
cpuRightShoulder.position.set(-0.24, 0.44, 0);
const upperR = makeLimb(0.05, 0.042, 0.27, skinMat);
upperR.position.y = -0.135;
cpuRightShoulder.add(upperR);

const cpuRightElbow = new THREE.Group();
cpuRightElbow.position.set(0, -0.26, 0);
const foreR = makeLimb(0.04, 0.032, 0.24, skinMat);
foreR.position.set(0, 0, 0.12);
foreR.rotation.x = Math.PI / 2;
cpuRightElbow.add(foreR);

// CPU paddle mounted directly in the opponent's hand!
const cpuPaddleRoot = new THREE.Group();
const cpuPaddleTilt = createPaddleMesh(0x0ea5e9, 0x475569, 1);
cpuPaddleRoot.add(cpuPaddleTilt);
cpuPaddleRoot.position.set(0, 0.01, 0.30);
cpuPaddleTilt.rotation.x = -0.12;
cpuRightElbow.add(cpuPaddleRoot);
cpuRightShoulder.add(cpuRightElbow);
cpuTorsoPivot.add(cpuRightShoulder);

// World-space CPU paddle position tracker used by ball hit detection
const cpuWorldPaddlePos = new THREE.Vector3(0, 1.02, CPU_Z);

/* ── Ball, Spin Stripe Texture, Shadow & Trail ── */
function createBallTexture() {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 128;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff7ed';
  ctx.fillRect(0, 0, 256, 128);
  // Orange stripe + subtle brand mark so spin rotation is clearly visible!
  ctx.fillStyle = '#f97316';
  ctx.fillRect(0, 56, 256, 16);
  ctx.beginPath();
  ctx.arc(128, 64, 18, 0, Math.PI * 2);
  ctx.fillStyle = '#ea580c';
  ctx.fill();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const ballMesh = new THREE.Mesh(
  new THREE.SphereGeometry(BALL_RADIUS, 24, 24),
  new THREE.MeshStandardMaterial({ map: createBallTexture(), roughness: 0.25, metalness: 0.02 })
);
ballMesh.castShadow = true;
scene.add(ballMesh);

// Grounded blob shadow on the table / floor for effortless depth reading
const ballShadow = new THREE.Mesh(
  new THREE.CircleGeometry(BALL_RADIUS * 1.15, 24),
  new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.42, depthWrite: false })
);
ballShadow.rotation.x = -Math.PI / 2;
scene.add(ballShadow);

// Bounce ripple ring
const bounceRing = new THREE.Mesh(
  new THREE.RingGeometry(0.025, 0.045, 28),
  new THREE.MeshBasicMaterial({ color: 0x7dd3fc, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false })
);
bounceRing.rotation.x = -Math.PI / 2;
bounceRing.position.y = TABLE_TOP_Y + 0.002;
scene.add(bounceRing);
let bounceRingLife = 0;

// Ball trail
const TRAIL_LEN = 22;
const trailPositions = new Float32Array(TRAIL_LEN * 3);
const trailGeo = new THREE.BufferGeometry();
trailGeo.setAttribute('position', new THREE.BufferAttribute(trailPositions, 3));
const trailLine = new THREE.Line(
  trailGeo,
  new THREE.LineBasicMaterial({ color: 0xfdba74, transparent: true, opacity: 0.55 })
);
scene.add(trailLine);
const trailHistory = [];

function resetTrail(pos) {
  trailHistory.length = 0;
  for (let i = 0; i < TRAIL_LEN; i++) {
    trailHistory.push(pos.clone());
  }
  updateTrailGeometry();
}

function updateTrailGeometry() {
  for (let i = 0; i < TRAIL_LEN; i++) {
    const p = trailHistory[i] || ball.pos;
    trailPositions[i * 3] = p.x;
    trailPositions[i * 3 + 1] = p.y;
    trailPositions[i * 3 + 2] = p.z;
  }
  trailGeo.attributes.position.needsUpdate = true;
}

/* ============================================================================
   Game State
   ============================================================================ */
const ball = {
  pos: new THREE.Vector3(0, TABLE_TOP_Y + 0.25, PLAYER_Z - 0.14),
  vel: new THREE.Vector3(),
  spin: new THREE.Vector3() // rad/s (wx: topspin<0 / backspin>0, wy: sidespin)
};

const state = {
  phase: 'serve_player', // 'serve_player' | 'serve_cpu' | 'rally' | 'point_pause' | 'match_over'
  server: 'player',      // 'player' | 'cpu'
  playerScore: 0,
  cpuScore: 0,
  rally: 0,
  bestRally: 0,
  topSpeedKmh: 0,
  lastHitter: null,      // 'player' | 'cpu'
  bounceOwnHalf: false,  // serve legality helper
  bounceOppHalf: false,
  bouncesSinceHit: 0,
  phaseTimer: 0,
  difficulty: 'medium',
  hitCooldown: 0,
  cpuSwingAnim: 0,
  playerSwingAnim: 0,
  playerSwingFlash: 0,
  playerTargetX: 0,
  playerTargetY: 1.0,
  playerSwingDir: 1,       // +1 forehand, -1 backhand
  playerManualSwing: 0,    // live shadow-swing anim when user swings phone anytime
  cpuTargetX: 0,
  cpuTargetY: 1.0,
  cpuSwingDir: 1,
  cpuMood: 'neutral',      // 'neutral' | 'win' | 'miss'
  cpuMoodTimer: 0,
  cameraShake: 0,
  lastBallBounceApex: false
};

/* ============================================================================
   Phone Motion & Bat Orientation State (Quaternion + Recenter)
   ============================================================================ */
const phone = {
  connected: false,
  useMouseFallback: false,
  hasOrientation: false,
  packetsThisSec: 0,
  hz: 0,
  lastPacketAt: 0,
  // Raw latest quaternion from deviceorientation
  rawQuat: new THREE.Quaternion(),
  yawRefInv: new THREE.Quaternion(),
  gripRefInv: new THREE.Quaternion(),
  // Clamped Euler representation used for physics & readout
  batYaw: 0,   // rad (+left, -right)
  batPitch: 0, // rad (-closed/topspin, +open/backspin)
  batRoll: 0,  // rad (sidespin)
  batQuat: new THREE.Quaternion(),
  // Rolling swing energy buffer (captures fast snaps between frames)
  swingHistory: [],
  liveSwingEnergy: 0, // 0..1
  lastSwingTriggerAt: 0,
  // Live phone acceleration & offset so bat visibly moves with your arm!
  lastAx: 0,
  lastAy: 0,
  lastAz: 0,
  liveOffsetX: 0,
  liveOffsetY: 0,
  // Mouse fallback state
  mouseNormX: 0,
  mouseNormY: 0,
  mouseVelMag: 0,
  prevMouseX: 0,
  prevMouseY: 0,
  prevMouseT: 0
};

const _euler = new THREE.Euler();
const _q1 = new THREE.Quaternion(-Math.sqrt(0.5), 0, 0, Math.sqrt(0.5)); // -90 deg X (W3C -> Three.js Y-up)
const _qScreen = new THREE.Quaternion();
const _zee = new THREE.Vector3(0, 0, 1);
const _yAxis = new THREE.Vector3(0, 1, 0);
const _tmpQuat = new THREE.Quaternion();
const _tmpEuler = new THREE.Euler(0, 0, 0, 'YXZ');
const _batNormal = new THREE.Vector3(0, 0, -1);
const _batRight = new THREE.Vector3(1, 0, 0);

// Pure quaternion orientation helper (YXZ + X-axis -90° + screenOrientation)
function deviceAnglesToQuat(alphaDeg, betaDeg, gammaDeg, screenOrientDeg = 0, out = new THREE.Quaternion()) {
  const alpha = THREE.MathUtils.degToRad(alphaDeg || 0);
  const beta = THREE.MathUtils.degToRad(betaDeg || 0);
  const gamma = THREE.MathUtils.degToRad(gammaDeg || 0);
  const orient = THREE.MathUtils.degToRad(screenOrientDeg || 0);
  _euler.set(beta, alpha, -gamma, 'YXZ');
  out.setFromEuler(_euler);
  out.multiply(_q1);
  if (orient !== 0) {
    _qScreen.setFromAxisAngle(_zee, -orient);
    out.multiply(_qScreen);
  }
  return out;
}

function updateDerivedBatAngles() {
  // Derive yaw/pitch/roll from quaternion face vectors for HUD telemetry (never clamps the quaternion!)
  _batNormal.set(0, 0, -1).applyQuaternion(phone.batQuat);
  _batRight.set(1, 0, 0).applyQuaternion(phone.batQuat);
  phone.batYaw = Math.atan2(-_batNormal.x, -_batNormal.z);
  phone.batPitch = Math.asin(THREE.MathUtils.clamp(_batNormal.y, -0.99, 0.99));
  phone.batRoll = Math.asin(THREE.MathUtils.clamp(_batRight.y, -0.99, 0.99));
}

function recenterPhone() {
  if (phone.hasOrientation) {
    // Zero heading around world vertical Y so neutral grip always faces opponent
    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(phone.rawQuat);
    const yaw = Math.atan2(-forward.x, -forward.z);
    phone.yawRefInv.setFromAxisAngle(_yAxis, -yaw);

    // Store comfortable resting grip angle inverse so neutral phone = vertical paddle
    const noYaw = phone.yawRefInv.clone().multiply(phone.rawQuat);
    phone.gripRefInv.copy(noYaw).invert();
  } else {
    phone.mouseNormX = 0;
    phone.mouseNormY = 0;
  }
  showCallout('Bat Recentered', 'Neutral grip set — ready to swing!', 1100);
}

function processMotionSample(pkt) {
  const now = performance.now();
  phone.lastPacketAt = now;
  phone.packetsThisSec += 1;

  if (typeof pkt.b === 'number' && typeof pkt.g === 'number') {
    deviceAnglesToQuat(pkt.a || 0, pkt.b, pkt.g, pkt.so || 0, phone.rawQuat);
    if (!phone.hasOrientation) {
      phone.hasOrientation = true;
      recenterPhone();
    }

    // Pure quaternion recenter — NO Euler round-trip or gimbal flipping!
    phone.batQuat.copy(phone.yawRefInv).multiply(phone.rawQuat).multiply(phone.gripRefInv).normalize();
    updateDerivedBatAngles();
  }

  // Compute swing speed energy from peak linear acceleration + gyro rotation rate
  const ax = pkt.ax || 0;
  const ay = pkt.ay || 0;
  const az = pkt.az || 0;
  const rx = pkt.rx || 0;
  const ry = pkt.ry || 0;
  const rz = pkt.rz || 0;

  const linMag = Math.hypot(ax, ay, az);          // m/s^2 (gravity removed when available)
  const rotMag = Math.hypot(rx, ry, rz);          // deg/s

  // More forgiving swing curve so natural wrist flicks register cleanly every time
  const combined = Math.max(linMag / 17.5, rotMag / 430);
  const energy = THREE.MathUtils.clamp(combined, 0, 1.4);

  phone.swingHistory.push({ t: now, energy, linMag, rotMag, az });
  const cutoff = now - 260;
  while (phone.swingHistory.length && phone.swingHistory[0].t < cutoff) {
    phone.swingHistory.shift();
  }

  phone.liveSwingEnergy = Math.max(energy, phone.liveSwingEnergy * 0.86);
  phone.lastAx = ax;
  phone.lastAy = ay;
  phone.lastAz = az;

  // Live bat lateral/vertical offset driven directly by 3D bat face normal & arm motion!
  _batNormal.set(0, 0, -1).applyQuaternion(phone.batQuat);
  _batRight.set(1, 0, 0).applyQuaternion(phone.batQuat);
  const targetOffX = THREE.MathUtils.clamp(_batNormal.x * 0.88 - _batRight.y * 0.28 + ax * 0.02, -0.82, 0.82);
  const targetOffY = THREE.MathUtils.clamp(_batNormal.y * 0.30 + ay * 0.012, -0.20, 0.30);
  phone.liveOffsetX = THREE.MathUtils.lerp(phone.liveOffsetX, targetOffX, 0.52);
  phone.liveOffsetY = THREE.MathUtils.lerp(phone.liveOffsetY, targetOffY, 0.45);

  // Trigger a visible live forehand/backhand whip-swing whenever you swing your phone!
  if (energy > 0.24 && now - phone.lastSwingTriggerAt > 230) {
    phone.lastSwingTriggerAt = now;
    state.playerSwingDir = ax >= 0 ? 1 : -1;
    state.playerManualSwing = Math.max(state.playerManualSwing, THREE.MathUtils.clamp(energy, 0.48, 1.0));
    sound.whoosh(energy * 0.7);
    if (state.phase === 'serve_player' && energy > 0.34) {
      triggerPlayerServe(getPeakSwingEnergy());
    }
  }
}

function getPeakSwingEnergy() {
  const now = performance.now();
  let peak = phone.useMouseFallback ? phone.mouseVelMag : 0;
  for (let i = phone.swingHistory.length - 1; i >= 0; i--) {
    const s = phone.swingHistory[i];
    if (now - s.t > 260) break;
    if (s.energy > peak) peak = s.energy;
  }
  return THREE.MathUtils.clamp(peak, 0, 1.35);
}

// Compute Hz readout once per second
setInterval(() => {
  phone.hz = phone.packetsThisSec;
  phone.packetsThisSec = 0;
  sensorHzEl.textContent = `${phone.connected ? phone.hz : 0} Hz`;
}, 1000);

/* ============================================================================
   Mouse Fallback Controls (for testing without phone)
   ============================================================================ */
function setMouseMode(enabled) {
  phone.useMouseFallback = enabled;
  btnMouseToggle.classList.toggle('active', enabled);
  btnMouseToggle.textContent = enabled ? 'Mouse On' : 'Use Mouse';
  inputModeLabel.textContent = enabled ? 'Mouse' : (phone.connected ? 'Phone Bat' : 'Phone / Mouse');
}

btnMouseToggle.addEventListener('click', () => {
  setMouseMode(!phone.useMouseFallback);
  if (phone.useMouseFallback) {
    showCallout('Mouse Mode Enabled', 'Move to tilt bat • Click or Space to swing/serve', 1800);
  }
});

window.addEventListener('mousemove', (e) => {
  if (!phone.useMouseFallback && phone.connected) return;
  const nx = (e.clientX / window.innerWidth) * 2 - 1;
  const ny = (e.clientY / window.innerHeight) * 2 - 1;
  const now = performance.now();
  const dt = Math.max(8, now - phone.prevMouseT) / 1000;
  const speed = Math.hypot(nx - phone.prevMouseX, ny - phone.prevMouseY) / dt;
  phone.mouseVelMag = THREE.MathUtils.clamp(speed * 0.24, 0, 1.15);
  phone.prevMouseX = nx;
  phone.prevMouseY = ny;
  phone.prevMouseT = now;
  phone.mouseNormX = nx;
  phone.mouseNormY = ny;
  if (phone.useMouseFallback) {
    phone.batYaw = THREE.MathUtils.clamp(-nx * 0.72, -0.85, 0.85);
    phone.batPitch = THREE.MathUtils.clamp(-ny * 0.72, -0.85, 0.85);
    phone.batRoll = THREE.MathUtils.clamp(-nx * 0.25, -0.4, 0.4);
    phone.batQuat.setFromEuler(new THREE.Euler(phone.batPitch, phone.batYaw, phone.batRoll, 'YXZ'));
    phone.liveSwingEnergy = Math.max(phone.liveSwingEnergy, phone.mouseVelMag);
  }
});

renderer.domElement.addEventListener('pointerdown', () => {
  if (!phone.useMouseFallback && phone.connected) return;
  phone.mouseVelMag = Math.max(phone.mouseVelMag, 0.72);
  phone.liveSwingEnergy = 0.78;
  state.playerSwingAnim = 1;
  if (state.phase === 'serve_player') {
    triggerPlayerServe(0.65);
  }
});

/* ============================================================================
   WebRTC Pairing — Same-Origin Cloudflare Signaling (/tt-signal) + PeerJS Fallback
   ============================================================================ */
let peer = null;
let dataConn = null;
let nativePc = null;
let nativeDc = null;
let signalPollTimer = null;
let relayPollTimer = null;
let relayMode = false;
let lastRelaySeq = 0;
let currentRoomId = '';
let activeTransport = 'auto'; // 'cf-signal' | 'cf-relay' | 'peerjs'

function generateRoomId() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 4; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return `TT-${out}`;
}

function buildControllerUrl(roomId) {
  const path = window.location.pathname;
  let baseDir;
  if (path.endsWith('/')) {
    baseDir = path;
  } else if (path.endsWith('.html')) {
    baseDir = path.slice(0, path.lastIndexOf('/') + 1);
  } else {
    baseDir = `${path}/`;
  }
  return `${window.location.origin}${baseDir}controller/?room=${encodeURIComponent(roomId)}`;
}

function renderQrCode(url) {
  qrcodeEl.innerHTML = '';
  if (typeof window.QRCode === 'function') {
    new window.QRCode(qrcodeEl, {
      text: url,
      width: 196,
      height: 196,
      colorDark: '#20185f',
      colorLight: '#ffffff',
      correctLevel: window.QRCode.CorrectLevel.M
    });
  } else {
    qrcodeEl.innerHTML = `<div style="color:#20185f;font-size:12px;text-align:center;padding:12px;">QR library unavailable.<br>Open the link below on your phone.</div>`;
  }
}

function setConnectionUI(status, text) {
  connectionPill.dataset.state = status;
  connectionText.textContent = text;
  if (status === 'connected') {
    qrFooterStatus.classList.add('connected');
    qrFooterStatus.textContent = 'Phone connected! Hold like a bat & press Recenter.';
    inputModeLabel.textContent = phone.useMouseFallback ? 'Mouse' : 'Phone Bat';
  } else if (status === 'error') {
    qrFooterStatus.classList.remove('connected');
    qrFooterStatus.textContent = text;
  } else {
    qrFooterStatus.classList.remove('connected');
    qrFooterStatus.textContent = activeTransport === 'cf-signal'
      ? 'Ready via same-origin WebRTC — scan QR to pair!'
      : 'Waiting for phone to connect via WebRTC…';
    inputModeLabel.textContent = phone.useMouseFallback ? 'Mouse' : 'Phone / Mouse';
  }
}

function handlePhoneMessage(data) {
  if (!data || typeof data !== 'object') return;
  if (data.type === 'm') {
    processMotionSample(data);
  } else if (data.type === 'recenter') {
    recenterPhone();
  } else if (data.type === 'serve') {
    if (state.phase === 'serve_player') triggerPlayerServe(0.58);
  } else if (data.type === 'sensor_ready') {
    showCallout('Sensors Active', 'Swing fast for power • Tilt for spin', 1600);
  }
}

function onPhoneConnected(viaRelay = false) {
  phone.connected = true;
  phone.hasOrientation = false;
  relayMode = viaRelay;
  setMouseMode(false);
  const label = viaRelay ? `Phone Connected (${currentRoomId} • Relay)` : `Phone Connected (${currentRoomId})`;
  setConnectionUI('connected', label);
  sendToPhone({ type: 'welcome', roomId: currentRoomId, server: state.server });
  showCallout(viaRelay ? 'Phone Connected (Relay)!' : 'Phone Bat Connected!', 'Tap Start & Recenter on your phone', 2200);
  setTimeout(() => {
    if (phone.connected) qrPanel.classList.add('hidden');
  }, 900);
}

function sendToPhone(payload) {
  if (nativeDc && nativeDc.readyState === 'open') {
    try { nativeDc.send(JSON.stringify(payload)); } catch {}
    return;
  }
  if (dataConn && dataConn.open) {
    try { dataConn.send(payload); } catch {}
    return;
  }
  if (relayMode && currentRoomId) {
    fetch('/tt-signal', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'relay_event', room: currentRoomId, ev: payload })
    }).catch(() => {});
  }
}

function waitForIceComplete(pc, timeoutMs = 900) {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      pc.removeEventListener('icegatheringstatechange', onChange);
      clearTimeout(t);
      resolve();
    };
    const onChange = () => {
      if (pc.iceGatheringState === 'complete') finish();
    };
    const t = setTimeout(finish, timeoutMs);
    pc.addEventListener('icegatheringstatechange', onChange);
  });
}

function teardownConnections() {
  if (signalPollTimer) {
    clearInterval(signalPollTimer);
    signalPollTimer = null;
  }
  if (relayPollTimer) {
    clearInterval(relayPollTimer);
    relayPollTimer = null;
  }
  relayMode = false;
  lastRelaySeq = 0;
  if (nativeDc) {
    try { nativeDc.close(); } catch {}
    nativeDc = null;
  }
  if (nativePc) {
    try { nativePc.close(); } catch {}
    nativePc = null;
  }
  if (dataConn) {
    try { dataConn.close(); } catch {}
    dataConn = null;
  }
  if (peer) {
    try { peer.destroy(); } catch {}
    peer = null;
  }
}

function startHostRelayLoop(roomId) {
  if (relayPollTimer) return;
  if (signalPollTimer) {
    clearInterval(signalPollTimer);
    signalPollTimer = null;
  }
  activeTransport = 'cf-relay';
  relayMode = true;
  if (!phone.connected) onPhoneConnected(true);

  let busy = false;
  relayPollTimer = setInterval(async () => {
    if (!relayMode || busy) return;
    busy = true;
    try {
      const r = await fetch(`/tt-signal?room=${encodeURIComponent(roomId)}&mode=relay`, { cache: 'no-store' });
      if (!r.ok) return;
      const data = await r.json();
      if (!data || !data.ok) return;
      if (data.sample && data.sample.seq !== lastRelaySeq) {
        lastRelaySeq = data.sample.seq;
        processMotionSample(data.sample);
      }
      if (Array.isArray(data.events)) {
        data.events.forEach(handlePhoneMessage);
      }
    } catch {
      // ignore transient network blip
    } finally {
      busy = false;
    }
  }, 45);
}

async function detectCfSignal() {
  try {
    const res = await fetch('/tt-signal?ping=1', { cache: 'no-store' });
    if (!res.ok) return false;
    const data = await res.json();
    return Boolean(data && data.ok);
  } catch {
    return false;
  }
}

async function startCfSignalRoom(roomId) {
  activeTransport = 'cf-signal';
  setConnectionUI('waiting', `Creating room • ${roomId}`);

  const pc = new RTCPeerConnection(ICE_CONFIG);
  nativePc = pc;
  const dc = pc.createDataChannel('tt-bat', { ordered: true });
  nativeDc = dc;

  let answerApplied = false;
  let roomSeq = 0;

  dc.addEventListener('open', () => {
    if (nativeDc !== dc) return;
    if (signalPollTimer) {
      clearInterval(signalPollTimer);
      signalPollTimer = null;
    }
    onPhoneConnected();
  });

  dc.addEventListener('message', (ev) => {
    try {
      handlePhoneMessage(JSON.parse(ev.data));
    } catch {}
  });

  dc.addEventListener('close', () => {
    if (nativeDc !== dc) return;
    phone.connected = false;
    setConnectionUI('waiting', `Phone disconnected • ${roomId}`);
    // Re-publish a fresh offer so phone can tap Retry immediately
    startCfSignalRoom(roomId);
  });

  pc.addEventListener('iceconnectionstatechange', () => {
    if (nativePc !== pc) return;
    const s = pc.iceConnectionState;
    if (s === 'checking' && !phone.connected) {
      setConnectionUI('waiting', `Linking phone… (${roomId})`);
    } else if (s === 'failed' && !phone.connected) {
      setConnectionUI('error', `Network blocked • Retry on phone`);
      setTimeout(() => {
        if (nativePc === pc && !phone.connected) startCfSignalRoom(roomId);
      }, 1500);
    }
  });

  try {
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    await waitForIceComplete(pc, 950);

    const res = await fetch('/tt-signal', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'host',
        room: roomId,
        offer: pc.localDescription
      })
    });
    const saved = await res.json();
    if (!res.ok || !saved.ok) {
      throw new Error(saved.error || 'Signal host failed');
    }
    roomSeq = saved.seq || 0;
    setConnectionUI('waiting', `Waiting • ${roomId}`);
  } catch (err) {
    console.warn('cf-signal unavailable, falling back to PeerJS:', err);
    startPeerJsRoom(roomId);
    return;
  }

  // Poll same-origin /tt-signal for the phone's WebRTC answer OR automatic relay takeover
  signalPollTimer = setInterval(async () => {
    if (nativePc !== pc || phone.connected) return;
    try {
      const r = await fetch(`/tt-signal?room=${encodeURIComponent(roomId)}`, { cache: 'no-store' });
      if (!r.ok) return;
      const data = await r.json();
      if (!data.ok || data.seq !== roomSeq) return;
      if (data.relay_active) {
        startHostRelayLoop(roomId);
        return;
      }
      if (data.answer && !answerApplied) {
        answerApplied = true;
        setConnectionUI('waiting', `Phone linking… (${roomId})`);
        await pc.setRemoteDescription(data.answer);
      }
    } catch {
      // keep polling quietly
    }
  }, 600);
}

function startPeerJsRoom(roomId) {
  activeTransport = 'peerjs';
  if (typeof window.Peer !== 'function') {
    setConnectionUI('error', 'WebRTC signaling unavailable');
    return;
  }

  const peerId = `${PEER_PREFIX}${roomId}`;
  peer = new window.Peer(peerId);

  peer.on('open', () => {
    setConnectionUI('waiting', `Waiting • ${roomId}`);
  });

  peer.on('connection', (conn) => {
    if (dataConn && dataConn !== conn) {
      try { dataConn.close(); } catch {}
    }
    dataConn = conn;
    setConnectionUI('waiting', `Phone linking… (${roomId})`);
    qrFooterStatus.textContent = 'Phone reached laptop — finishing WebRTC handshake…';

    const attachIceMonitor = () => {
      const pc = conn.peerConnection;
      if (!pc) return;
      pc.addEventListener('iceconnectionstatechange', () => {
        if (dataConn !== conn) return;
        const s = pc.iceConnectionState;
        if (s === 'checking') {
          setConnectionUI('waiting', `Checking network… (${roomId})`);
        } else if (s === 'failed') {
          setConnectionUI('error', `ICE failed • retry on phone`);
        } else if (s === 'disconnected' && !conn.open) {
          setConnectionUI('waiting', `Network interrupted…`);
        }
      });
    };
    attachIceMonitor();
    setTimeout(attachIceMonitor, 400);

    conn.on('open', onPhoneConnected);
    conn.on('data', handlePhoneMessage);

    conn.on('close', () => {
      if (dataConn === conn) {
        dataConn = null;
        phone.connected = false;
        setConnectionUI('waiting', `Phone disconnected • ${roomId}`);
      }
    });

    conn.on('error', () => {
      if (dataConn === conn) {
        phone.connected = false;
        setConnectionUI('waiting', `Reconnecting • ${roomId}`);
      }
    });
  });

  peer.on('error', (err) => {
    if (err && err.type === 'unavailable-id') {
      initPeerRoom(generateRoomId());
      return;
    }
    setConnectionUI('error', `WebRTC: ${err ? err.type : 'error'}`);
  });

  peer.on('disconnected', () => {
    if (peer && !peer.destroyed) {
      try { peer.reconnect(); } catch {}
    }
  });
}

async function initPeerRoom(roomId) {
  teardownConnections();
  phone.connected = false;
  phone.hasOrientation = false;
  currentRoomId = roomId || generateRoomId();

  const url = buildControllerUrl(currentRoomId);
  roomCodeEl.textContent = currentRoomId;
  controllerUrlInput.value = url;
  renderQrCode(url);
  setConnectionUI('waiting', `Room ${currentRoomId} • Initializing…`);

  const hasCfSignal = await detectCfSignal();
  if (hasCfSignal) {
    startCfSignalRoom(currentRoomId);
  } else {
    startPeerJsRoom(currentRoomId);
  }
}

/* ============================================================================
   UI Callouts & Scoreboard Updates
   ============================================================================ */
let calloutTimer = null;
let shotTimer = null;

function showCallout(main, sub = '', durationMs = 1400) {
  calloutMainEl.textContent = main;
  calloutSubEl.textContent = sub;
  calloutEl.hidden = false;
  if (calloutTimer) clearTimeout(calloutTimer);
  if (durationMs > 0) {
    calloutTimer = setTimeout(() => {
      calloutEl.hidden = true;
    }, durationMs);
  }
}

function showShotTelemetry(speedKmh, spinX, spinY) {
  let spinLabel = 'Flat';
  if (spinX < -16) spinLabel = 'Topspin';
  else if (spinX > 16) spinLabel = 'Backspin';
  if (Math.abs(spinY) > 14) {
    spinLabel += spinLabel === 'Flat'
      ? (spinY > 0 ? 'Left Sidespin' : 'Right Sidespin')
      : (spinY > 0 ? ' + Left' : ' + Right');
  }
  shotPowerEl.textContent = `${Math.round(speedKmh)} km/h`;
  shotSpinEl.textContent = spinLabel;
  shotTelemetryEl.hidden = false;
  if (shotTimer) clearTimeout(shotTimer);
  shotTimer = setTimeout(() => {
    shotTelemetryEl.hidden = true;
  }, 1900);
}

function updateScoreboard() {
  scoreCpuEl.textContent = state.cpuScore;
  scorePlayerEl.textContent = state.playerScore;
  rallyBadgeEl.textContent = `RALLY ${state.rally}`;
  serveDotPlayer.classList.toggle('active', state.server === 'player');
  serveDotCpu.classList.toggle('active', state.server === 'cpu');

  const isDeuce = state.playerScore >= 10 && state.cpuScore >= 10;
  matchInfoEl.textContent = isDeuce ? 'DEUCE • WIN BY 2' : `FIRST TO ${WIN_SCORE}`;
}

function determineServer() {
  const total = state.playerScore + state.cpuScore;
  if (state.playerScore >= 10 && state.cpuScore >= 10) {
    return (total % 2 === 0) ? 'player' : 'cpu';
  }
  return (Math.floor(total / 2) % 2 === 0) ? 'player' : 'cpu';
}

function prepareServe(server) {
  state.server = server;
  state.phase = server === 'player' ? 'serve_player' : 'serve_cpu';
  state.phaseTimer = server === 'cpu' ? 1.05 : 0;
  state.rally = 0;
  state.lastHitter = null;
  state.bounceOwnHalf = false;
  state.bounceOppHalf = false;
  state.bouncesSinceHit = 0;
  state.hitCooldown = 0;

  ball.vel.set(0, 0, 0);
  ball.spin.set(0, 0, 0);

  if (server === 'player') {
    ball.pos.set(0.18, TABLE_TOP_Y + 0.28, TABLE_HALF_L - 0.16);
    showCallout('Your Serve', phone.connected ? 'Swing phone or tap Serve' : 'Swing, click table, or press Space', 0);
  } else {
    ball.pos.set(-0.18, TABLE_TOP_Y + 0.30, -TABLE_HALF_L + 0.16);
    showCallout('CPU Serve', 'Get ready…', 900);
  }
  resetTrail(ball.pos);
  updateScoreboard();
  sendToPhone({ type: 'serve', server });
}

function awardPoint(winner, reason = '') {
  if (state.phase === 'point_pause' || state.phase === 'match_over') return;
  if (winner === 'player') state.playerScore++;
  else state.cpuScore++;

  if (state.rally > state.bestRally) state.bestRally = state.rally;
  state.cpuMood = winner === 'cpu' ? 'win' : 'miss';
  state.cpuMoodTimer = 1.0;
  sound.point(winner === 'player');
  sendToPhone({
    type: 'point',
    winner,
    playerScore: state.playerScore,
    cpuScore: state.cpuScore
  });

  const maxS = Math.max(state.playerScore, state.cpuScore);
  const diff = Math.abs(state.playerScore - state.cpuScore);
  if (maxS >= WIN_SCORE && diff >= 2) {
    state.phase = 'match_over';
    updateScoreboard();
    sound.victory(winner === 'player');
    calloutEl.hidden = true;
    gameoverTitle.textContent = winner === 'player' ? 'You Win!' : 'CPU Wins';
    gameoverScore.textContent = `${state.playerScore} — ${state.cpuScore}`;
    statBestRally.textContent = String(state.bestRally);
    statTopSpeed.textContent = String(Math.round(state.topSpeedKmh));
    gameoverModal.hidden = false;
    return;
  }

  state.phase = 'point_pause';
  state.phaseTimer = 1.25;
  updateScoreboard();
  showCallout(winner === 'player' ? 'Point! YOU' : 'Point! CPU', reason, 1150);
}

function resetMatch() {
  state.playerScore = 0;
  state.cpuScore = 0;
  state.rally = 0;
  state.bestRally = 0;
  state.topSpeedKmh = 0;
  gameoverModal.hidden = true;
  prepareServe('player');
}

/* ============================================================================
   Shot Launch Helpers (Bat Angle -> Direction & Spin, Swing Speed -> Power)
   ============================================================================ */
function triggerPlayerServe(swingEnergy = 0.55) {
  if (state.phase !== 'serve_player') return;

  const power01 = THREE.MathUtils.clamp((swingEnergy - 0.12) / 0.9, 0.18, 0.95);
  // Serve bounces on player half first, then clears the net toward CPU half
  const startX = THREE.MathUtils.clamp(playerPaddleRoot.position.x, -0.58, 0.58);
  const speedZ = THREE.MathUtils.lerp(3.25, 4.75, power01);
  const ownBounceZ = THREE.MathUtils.lerp(0.68, 0.82, power01);
  const tToBounce = (TABLE_HALF_L - 0.04 - ownBounceZ) / speedZ;
  const tNet = ownBounceZ / speedZ;
  const minNetY = TABLE_TOP_Y + NET_HEIGHT + BALL_RADIUS + 0.06;
  const minVyAfter = (minNetY - (TABLE_TOP_Y + BALL_RADIUS) - 0.5 * GRAVITY * tNet * tNet) / tNet;
  const targetVyAfter = Math.max(minVyAfter, 2.05);
  const vyImpact = targetVyAfter / TABLE_RESTITUTION;
  const vy = -vyImpact - GRAVITY * tToBounce;
  const startY = Math.max(
    TABLE_TOP_Y + 0.24,
    TABLE_TOP_Y + BALL_RADIUS - vy * tToBounce - 0.5 * GRAVITY * tToBounce * tToBounce
  );
  ball.pos.set(startX, startY, TABLE_HALF_L - 0.04);
  resetTrail(ball.pos);

  // Direction from bat yaw
  const aimX = THREE.MathUtils.clamp(-Math.sin(phone.batYaw) * 1.15, -0.66, 0.66);
  const vx = (aimX * 0.36 - ball.pos.x) / Math.max(0.18, tToBounce + tNet * 1.1);

  // Spin from bat pitch (closed = topspin, open = backspin) & roll (sidespin)
  const spinX = THREE.MathUtils.clamp(phone.batPitch * 42, -40, 40);
  const spinY = THREE.MathUtils.clamp(phone.batRoll * 38, -36, 36);

  ball.vel.set(vx, vy, -speedZ);
  ball.spin.set(spinX, spinY, 0);

  state.phase = 'rally';
  state.lastHitter = 'player';
  state.bounceOwnHalf = false;
  state.bounceOppHalf = false;
  state.bouncesSinceHit = 0;
  state.hitCooldown = 0.22;
  state.rally = 1;
  state.playerSwingAnim = 1;
  state.playerSwingFlash = 1;
  state.cameraShake = Math.max(state.cameraShake, power01 * 0.028);
  spawnHitSparks(ball.pos, power01, power01 > 0.72);
  calloutEl.hidden = true;

  const kmh = ball.vel.length() * 3.6 * 2.1; // scaled for sporty ping-pong feel
  if (kmh > state.topSpeedKmh) state.topSpeedKmh = kmh;
  showShotTelemetry(kmh, spinX, spinY);
  sound.paddleHit(power01, Math.hypot(spinX, spinY));
  sendToPhone({ type: 'hit', intensity: Math.max(0.35, power01), role: 'serve' });
  updateScoreboard();
}

function triggerCpuServe() {
  const diff = DIFFICULTY[state.difficulty];
  const startX = (Math.random() * 0.6 - 0.3);
  const speedZ = THREE.MathUtils.lerp(3.2, 4.15, diff === DIFFICULTY.easy ? 0.1 : diff === DIFFICULTY.medium ? 0.45 : 0.85);
  const ownBounceZ = 0.72;
  const tToBounce = (TABLE_HALF_L - 0.04 - ownBounceZ) / speedZ;
  const tNet = ownBounceZ / speedZ;
  const minNetY = TABLE_TOP_Y + NET_HEIGHT + BALL_RADIUS + 0.065;
  const minVyAfter = (minNetY - (TABLE_TOP_Y + BALL_RADIUS) - 0.5 * GRAVITY * tNet * tNet) / tNet;
  const vyImpact = Math.max(minVyAfter, 2.0) / TABLE_RESTITUTION;
  const vy = -vyImpact - GRAVITY * tToBounce;
  const startY = Math.max(
    TABLE_TOP_Y + 0.25,
    TABLE_TOP_Y + BALL_RADIUS - vy * tToBounce - 0.5 * GRAVITY * tToBounce * tToBounce
  );
  ball.pos.set(startX, startY, -TABLE_HALF_L + 0.04);

  const aimX = (Math.random() * 2 - 1) * 0.44;
  const vx = (aimX * 0.42 - ball.pos.x) / Math.max(0.2, tToBounce + tNet * 1.1);

  ball.vel.set(vx, vy, speedZ);
  ball.spin.set(-8 + Math.random() * 16, 0, 0);

  state.phase = 'rally';
  state.lastHitter = 'cpu';
  state.bounceOwnHalf = false;
  state.bounceOppHalf = false;
  state.bouncesSinceHit = 0;
  state.hitCooldown = 0.22;
  state.rally = 1;
  state.cpuSwingAnim = 1;
  sound.paddleHit(0.45);
  updateScoreboard();
}

function executePlayerReturn(swingEnergy, isBlock = false) {
  const power01 = isBlock
    ? 0.14
    : THREE.MathUtils.clamp((swingEnergy - 0.14) / 0.88, 0.2, 1.0);

  // Swing speed sets forward ball speed
  const targetSpeedZ = isBlock
    ? 4.35
    : THREE.MathUtils.lerp(4.9, 9.6, power01);

  // Bat face normal (pure quaternion — zero Euler gimbal lock!) drives direction & spin!
  _batNormal.set(0, 0, -1).applyQuaternion(phone.batQuat);
  _batRight.set(1, 0, 0).applyQuaternion(phone.batQuat);

  // Closed bat (normal.y < 0) => topspin (negative wx, dives onto table!)
  // Open bat   (normal.y > 0) => backspin (positive wx, floats & checks on bounce!)
  const faceLoft = THREE.MathUtils.clamp(_batNormal.y, -0.78, 0.78);
  const faceAimX = THREE.MathUtils.clamp(_batNormal.x, -0.82, 0.82);
  const faceRoll = THREE.MathUtils.clamp(_batRight.y, -0.75, 0.75);

  const spinX = THREE.MathUtils.clamp(faceLoft * (68 + power01 * 34) - power01 * 18, -78, 64);
  const spinY = THREE.MathUtils.clamp(faceRoll * 58 - faceAimX * 18, -55, 55);

  // Target point on opponent side driven directly by where the bat face points!
  const targetX = THREE.MathUtils.clamp(ball.pos.x * 0.24 + faceAimX * 1.15, -0.88, 0.88);
  // Stronger swing lands deeper; topspin lets you drive deeper while still dipping in!
  const targetZ = THREE.MathUtils.clamp(
    -0.62 - power01 * 0.48 + (spinX < 0 ? 0.04 : -0.06),
    -TABLE_HALF_L - 0.12,
    -0.45
  );

  // Compute flight time & exact vy accounting for Magnus dip: (ω × v).y = -wx * vz
  const distZ = Math.max(0.4, ball.pos.z - targetZ);
  const tFlight = distZ / targetSpeedZ;
  const vz0 = -targetSpeedZ;
  const effG = GRAVITY + MAGNUS_COEFF * (-spinX * vz0) * 0.92;

  // Pitch slightly adjusts arc height (open bat lifts slightly higher, very closed bat drives lower)
  const pitchLiftBias = THREE.MathUtils.clamp(faceLoft * 0.18, -0.18, 0.24);
  let vy = (TABLE_TOP_Y + BALL_RADIUS - ball.pos.y - 0.5 * effG * tFlight * tFlight) / tFlight + pitchLiftBias;

  // Ensure sensible net clearance on normal angles, but let extreme tilts hit net or go long
  const tToNet = ball.pos.z / targetSpeedZ;
  const yAtNet = ball.pos.y + vy * tToNet + 0.5 * effG * tToNet * tToNet;
  const minClear = TABLE_TOP_Y + NET_HEIGHT + BALL_RADIUS + 0.055;
  if (yAtNet < minClear && faceLoft > -0.58) {
    vy += (minClear - yAtNet) / Math.max(0.12, tToNet);
  }

  // Compensate gently for sidespin Magnus curve while keeping lateral feel: (ω × v).x = wy * vz
  const magnusApproxAx = MAGNUS_COEFF * (spinY * vz0);
  const vx = (targetX - ball.pos.x - 0.5 * magnusApproxAx * tFlight * tFlight * 0.45) / tFlight;

  ball.vel.set(vx, vy, -targetSpeedZ);
  ball.spin.set(spinX, spinY, 0);

  state.lastHitter = 'player';
  state.bounceOwnHalf = true;
  state.bounceOppHalf = false;
  state.bouncesSinceHit = 0;
  state.hitCooldown = 0.24;
  state.rally += 1;
  state.playerSwingAnim = 1;
  state.playerSwingFlash = 1;
  const isPerfect = !isBlock && Math.abs(ball.pos.z - (PLAYER_Z - 0.14)) < 0.16 && power01 > 0.42;
  if (isPerfect) {
    ball.vel.z *= 1.1;
    showCallout('PERFECT!', power01 > 0.74 ? 'SMASH!' : 'Great timing', 620);
  }
  state.cameraShake = Math.max(state.cameraShake, (isPerfect ? 0.055 : 0.022) * Math.max(0.35, power01));
  spawnHitSparks(ball.pos, power01, isPerfect);

  const kmh = ball.vel.length() * 3.6 * 2.1;
  if (kmh > state.topSpeedKmh) state.topSpeedKmh = kmh;
  showShotTelemetry(kmh, spinX, spinY);
  sound.paddleHit(power01, Math.hypot(spinX, spinY));
  sendToPhone({ type: 'hit', intensity: isBlock ? 0.28 : Math.max(0.35, power01), role: 'player' });
  updateScoreboard();
}

function executeCpuReturn() {
  const diff = DIFFICULTY[state.difficulty];
  const makeError = Math.random() < diff.errorChance && state.rally > 2;

  const speedZ = THREE.MathUtils.lerp(diff.returnSpeedMin, diff.returnSpeedMax, Math.random());
  let targetX = (Math.random() * 2 - 1) * diff.aimSpread;
  let targetZ = 0.52 + Math.random() * 0.62;
  if (makeError) {
    targetX = Math.random() < 0.5 ? (Math.random() < 0.5 ? -1.06 : 1.06) : targetX;
    targetZ = Math.random() < 0.5 ? TABLE_HALF_L + 0.36 : 0.72;
  }

  // CPU moving +Z: topspin is positive wx (so (ω × v).y = -wx * vz < 0)
  const spinX = Math.random() * diff.topspinMax;
  const spinY = (Math.random() * 2 - 1) * (diff.topspinMax * 0.3);

  const distZ = Math.max(0.4, targetZ - ball.pos.z);
  const tFlight = distZ / speedZ;
  const effG = GRAVITY + MAGNUS_COEFF * (-spinX * speedZ) * 0.92;
  let vy = (TABLE_TOP_Y + BALL_RADIUS - ball.pos.y - 0.5 * effG * tFlight * tFlight) / tFlight;
  const tToNet = Math.abs(ball.pos.z) / speedZ;
  const yAtNet = ball.pos.y + vy * tToNet + 0.5 * effG * tToNet * tToNet;
  const minClear = TABLE_TOP_Y + NET_HEIGHT + BALL_RADIUS + 0.055;
  if (yAtNet < minClear) {
    vy += (minClear - yAtNet) / Math.max(0.12, tToNet);
  }
  const vx = (targetX - ball.pos.x) / tFlight;

  ball.vel.set(vx, vy, speedZ);
  ball.spin.set(spinX, spinY, 0);

  state.lastHitter = 'cpu';
  state.bounceOwnHalf = true;
  state.bounceOppHalf = false;
  state.bouncesSinceHit = 0;
  state.hitCooldown = 0.24;
  state.rally += 1;
  state.cpuSwingAnim = 1;
  state.cpuSwingDir = ball.pos.x < cpuAvatar.position.x ? 1 : -1;
  spawnHitSparks(cpuWorldPaddlePos, 0.48, false);
  sound.paddleHit(0.5);
  updateScoreboard();
}

/* ============================================================================
   Fixed-Step Physics Simulation
   ============================================================================ */
const _magnus = new THREE.Vector3();
const _prevPos = new THREE.Vector3();

function triggerBounceRing(x, z, colorHex = 0x7dd3fc) {
  bounceRing.position.set(x, TABLE_TOP_Y + 0.003, z);
  bounceRing.material.color.setHex(colorHex);
  bounceRing.scale.setScalar(1);
  bounceRingLife = 1;
}

function stepPhysics(dt) {
  if (state.hitCooldown > 0) state.hitCooldown -= dt;

  if (state.phase === 'serve_player') {
    // Ball gently floats in front of player paddle
    const bob = Math.sin(performance.now() * 0.004) * 0.03;
    ball.pos.x = THREE.MathUtils.lerp(ball.pos.x, playerPaddleRoot.position.x + 0.14, dt * 8);
    ball.pos.y = TABLE_TOP_Y + 0.28 + bob;
    ball.pos.z = TABLE_HALF_L - 0.12;
    return;
  }

  if (state.phase === 'serve_cpu') {
    const bob = Math.sin(performance.now() * 0.005) * 0.025;
    ball.pos.set(cpuAvatar.position.x + 0.22, TABLE_TOP_Y + 0.30 + bob, -TABLE_HALF_L + 0.10);
    state.phaseTimer -= dt;
    if (state.phaseTimer <= 0) triggerCpuServe();
    return;
  }

  if (state.phase === 'point_pause') {
    state.phaseTimer -= dt;
    if (state.phaseTimer <= 0) {
      prepareServe(determineServer());
    }
    return;
  }

  if (state.phase !== 'rally') return;

  _prevPos.copy(ball.pos);

  // Gravity + air drag + Magnus force (ω × v)
  _magnus.crossVectors(ball.spin, ball.vel).multiplyScalar(MAGNUS_COEFF);
  ball.vel.x += (_magnus.x - ball.vel.x * AIR_DRAG) * dt;
  ball.vel.y += (GRAVITY + _magnus.y - ball.vel.y * AIR_DRAG) * dt;
  ball.vel.z += (_magnus.z - ball.vel.z * AIR_DRAG) * dt;

  ball.pos.addScaledVector(ball.vel, dt);

  // Visual spin rotation
  ballMesh.rotation.x += ball.spin.x * dt * 0.35;
  ballMesh.rotation.y += ball.spin.y * dt * 0.35;
  ballMesh.rotation.z += ball.vel.x * dt * 1.4;

  // Net collision (crossing Z = 0)
  if ((_prevPos.z > 0 && ball.pos.z <= 0) || (_prevPos.z < 0 && ball.pos.z >= 0)) {
    const frac = Math.abs(_prevPos.z) / (Math.abs(_prevPos.z) + Math.abs(ball.pos.z) + 1e-6);
    const yAtNet = THREE.MathUtils.lerp(_prevPos.y, ball.pos.y, frac);
    const xAtNet = THREE.MathUtils.lerp(_prevPos.x, ball.pos.x, frac);
    const netTopY = TABLE_TOP_Y + NET_HEIGHT;
    if (Math.abs(xAtNet) <= NET_WIDTH / 2 + BALL_RADIUS && yAtNet <= netTopY + BALL_RADIUS * 0.65) {
      sound.netClip();
      // Realistic lucky net-cord tip if ball grazes the very top tape!
      if (yAtNet >= netTopY - 0.008 && Math.abs(ball.vel.z) > 2.2) {
        ball.vel.z *= 0.62;
        ball.vel.y = Math.max(1.15, ball.vel.y + 0.95);
        ball.spin.multiplyScalar(0.5);
        showCallout('NET!', 'Lucky clip!', 650);
      } else {
        ball.vel.z *= -0.18;
        ball.vel.y = Math.max(ball.vel.y * 0.25, 0.2);
        awardPoint(state.lastHitter === 'player' ? 'cpu' : 'player', 'Net fault');
        return;
      }
    }
  }

  // Table surface bounce
  const onTableXZ = Math.abs(ball.pos.x) <= TABLE_HALF_W + BALL_RADIUS * 0.6 &&
                    Math.abs(ball.pos.z) <= TABLE_HALF_L + BALL_RADIUS * 0.6;
  const hitTableY = TABLE_TOP_Y + BALL_RADIUS;

  if (onTableXZ && _prevPos.y >= hitTableY && ball.pos.y <= hitTableY && ball.vel.y < 0) {
    ball.pos.y = hitTableY;
    const impactSpeed = Math.abs(ball.vel.y);
    ball.vel.y = impactSpeed * TABLE_RESTITUTION;

    // Spin friction kick on table bounce
    const wx = ball.spin.x;
    const wz = ball.spin.z;
    const vContactX = ball.vel.x + wz * BALL_RADIUS;
    const vContactZ = ball.vel.z - wx * BALL_RADIUS;
    ball.vel.x -= vContactX * 0.085;
    ball.vel.z -= vContactZ * 0.085;
    // Direct kick feel for noticeable topspin acceleration / backspin check in BOTH directions
    ball.vel.z += wx * 0.012;
    ball.spin.multiplyScalar(0.86);

    sound.tableBounce(impactSpeed);
    triggerBounceRing(ball.pos.x, ball.pos.z, ball.pos.z > 0 ? 0x38bdf8 : 0xfb923c);

    const onPlayerHalf = ball.pos.z > 0;
    state.bouncesSinceHit += 1;

    if (state.lastHitter === 'player') {
      if (onPlayerHalf && !state.bounceOwnHalf) {
        state.bounceOwnHalf = true;
      } else if (!onPlayerHalf) {
        state.bounceOppHalf = true;
        if (state.bouncesSinceHit >= 2) {
          awardPoint('player', 'Winner! Double bounce');
          return;
        }
      } else if (state.bounceOppHalf || state.bouncesSinceHit >= 2) {
        awardPoint('cpu', 'Double bounce on your side');
        return;
      }
    } else if (state.lastHitter === 'cpu') {
      if (!onPlayerHalf && !state.bounceOwnHalf) {
        state.bounceOwnHalf = true;
      } else if (onPlayerHalf) {
        state.bounceOppHalf = true;
        if (state.bouncesSinceHit >= 2) {
          awardPoint('cpu', 'CPU winner!');
          return;
        }
      } else if (state.bounceOppHalf || state.bouncesSinceHit >= 2) {
        awardPoint('player', 'CPU double bounce');
        return;
      }
    }
  }

  // Player paddle hit window (generous & forgiving, auto-moves to ball; active swing gives power, passive block still returns!)
  if (state.lastHitter === 'cpu' && ball.vel.z > 0 && state.hitCooldown <= 0) {
    const inPlayerZ = ball.pos.z >= PLAYER_Z - 0.46 && ball.pos.z <= PLAYER_Z + 0.28;
    if (inPlayerZ && state.bounceOppHalf) {
      const swingPeak = getPeakSwingEnergy();
      const activeSwing = swingPeak >= 0.24;
      const reachedPlane = _prevPos.z < PLAYER_Z - 0.02 && ball.pos.z >= PLAYER_Z - 0.02;

      if (activeSwing || reachedPlane) {
        const isBlock = !activeSwing;
        const reachDist = Math.hypot(
          ball.pos.x - playerPaddleRoot.position.x,
          ball.pos.y - playerPaddleRoot.position.y
        );
        if (reachDist < 0.56 || activeSwing) {
          executePlayerReturn(swingPeak, isBlock);
          return;
        }
      }
    }
  }

  // CPU paddle hit window (fair reach so crisp angled shots score real winners!)
  if (state.lastHitter === 'player' && ball.vel.z < 0 && state.hitCooldown <= 0) {
    const inCpuZ = ball.pos.z <= CPU_Z + 0.18 && ball.pos.z >= CPU_Z - 0.22;
    if (inCpuZ && state.bounceOppHalf) {
      const fairReach = state.difficulty === 'easy' ? 0.45 : state.difficulty === 'medium' ? 0.51 : 0.56;
      const reachX = Math.abs(ball.pos.x - cpuAvatar.position.x);
      if (reachX <= fairReach) {
        executeCpuReturn();
        return;
      }
    }
  }

  // Floor / out-of-bounds checks
  const outDeep = Math.abs(ball.pos.z) > TABLE_HALF_L + 1.15;
  const outWide = Math.abs(ball.pos.x) > TABLE_HALF_W + 1.0;
  const hitFloor = ball.pos.y < BALL_RADIUS;

  if (hitFloor || outDeep || outWide) {
    if (state.lastHitter === 'player') {
      if (state.bounceOppHalf) {
        awardPoint('player', 'CPU missed!');
      } else {
        awardPoint('cpu', 'Long / out');
      }
    } else {
      if (state.bounceOppHalf) {
        awardPoint('cpu', 'Missed return');
      } else {
        awardPoint('player', 'CPU out!');
      }
    }
  }
}

/* ============================================================================
   Live Player Arm + Articulated Human Opponent Animation + Juice
   ============================================================================ */
function updatePaddles(dt) {
  const tNow = performance.now() * 0.001;

  // Player paddle combines smart ball-lane tracking + live phone lean/arm movement!
  if (state.phase === 'rally' && ball.vel.z > 0) {
    const tToPlayer = THREE.MathUtils.clamp((PLAYER_Z - ball.pos.z) / Math.max(0.5, ball.vel.z), 0, 0.7);
    const predX = THREE.MathUtils.clamp(ball.pos.x + ball.vel.x * tToPlayer * 0.72, -0.88, 0.88);
    const predY = THREE.MathUtils.clamp(ball.pos.y, TABLE_TOP_Y + 0.12, TABLE_TOP_Y + 0.58);
    state.playerTargetX = THREE.MathUtils.clamp(predX + phone.liveOffsetX * 0.22, -0.96, 0.96);
    state.playerTargetY = THREE.MathUtils.clamp(predY + phone.liveOffsetY * 0.18, TABLE_TOP_Y + 0.10, TABLE_TOP_Y + 0.65);
  } else {
    // When idle / serving / shadowing, the bat moves freely LEFT/RIGHT & UP/DOWN with your phone!
    const manualX = phone.useMouseFallback ? phone.mouseNormX * 0.72 : phone.liveOffsetX;
    const manualY = phone.useMouseFallback ? (-phone.mouseNormY * 0.24) : phone.liveOffsetY;
    state.playerTargetX = THREE.MathUtils.clamp(manualX, -0.88, 0.88);
    state.playerTargetY = THREE.MathUtils.clamp(1.02 + manualY, TABLE_TOP_Y + 0.14, TABLE_TOP_Y + 0.62);
  }

  playerPaddleRoot.position.x = THREE.MathUtils.lerp(playerPaddleRoot.position.x, state.playerTargetX, Math.min(1, dt * 18));
  playerPaddleRoot.position.y = THREE.MathUtils.lerp(playerPaddleRoot.position.y, state.playerTargetY, Math.min(1, dt * 16));

  // Decay both hit-swing and free-swing animations
  if (state.playerSwingAnim > 0) state.playerSwingAnim = Math.max(0, state.playerSwingAnim - dt * 6.0);
  if (state.playerManualSwing > 0) state.playerManualSwing = Math.max(0, state.playerManualSwing - dt * 5.2);
  const swingPhase = Math.max(state.playerSwingAnim, state.playerManualSwing);
  const swingCurve = Math.sin(swingPhase * Math.PI);

  // Dynamic forehand / backhand whip arc!
  playerPaddleRoot.position.z = PLAYER_Z - swingCurve * 0.28;
  playerPaddleRoot.position.x += Math.sin((swingPhase - 0.5) * Math.PI) * 0.08 * state.playerSwingDir;

  // Adaptive quaternion slerp: silky-smooth when holding steady, instant on fast wrist snaps!
  const qAngle = playerPaddleTilt.quaternion.angleTo(phone.batQuat);
  const slerpRate = qAngle > 0.22 ? 36 : 16;
  playerPaddleTilt.quaternion.slerp(phone.batQuat, Math.min(1, dt * slerpRate));
  // Subtle whip pitch during active stroke
  playerPaddleTilt.rotation.x -= swingCurve * 0.22;

  // Impact glow ring
  if (state.playerSwingFlash > 0) {
    state.playerSwingFlash = Math.max(0, state.playerSwingFlash - dt * 4.5);
    swingRing.material.opacity = state.playerSwingFlash * 0.88;
    swingRing.scale.setScalar(1 + (1 - state.playerSwingFlash) * 1.25);
  } else if (swingCurve > 0.35) {
    swingRing.material.opacity = (swingCurve - 0.35) * 0.35;
    swingRing.scale.setScalar(1.0 + swingCurve * 0.35);
  } else {
    swingRing.material.opacity = 0;
  }

  // ── Human Opponent Footwork, Mirroring, Head Tracking & Full Body Swing ──
  const diff = DIFFICULTY[state.difficulty];
  if (state.phase === 'rally' && ball.vel.z < 0 && ball.pos.z < diff.reactZ + 0.35) {
    state.cpuTargetX = THREE.MathUtils.clamp(ball.pos.x + 0.14, -0.95, 0.95);
    state.cpuTargetY = THREE.MathUtils.clamp(ball.pos.y, TABLE_TOP_Y + 0.12, TABLE_TOP_Y + 0.62);
  } else {
    // Mirror the player's lateral stance & lean so the opponent feels alive!
    state.cpuTargetX = THREE.MathUtils.clamp(playerPaddleRoot.position.x * 0.72, -0.78, 0.78);
    state.cpuTargetY = 1.02;
  }

  const prevCpuX = cpuAvatar.position.x;
  const maxStep = diff.moveSpeed * dt;
  const dx = state.cpuTargetX - cpuAvatar.position.x;
  cpuAvatar.position.x += THREE.MathUtils.clamp(dx, -maxStep, maxStep);
  const cpuMoveVel = (cpuAvatar.position.x - prevCpuX) / Math.max(0.001, dt);

  // Subtle athletic bounce & footwork leg sway
  const speedRatio = Math.min(1, Math.abs(cpuMoveVel) / 2.2);
  const idleBounce = Math.sin(tNow * 5.2) * 0.015;
  const moveBounce = Math.abs(Math.sin(tNow * 14)) * 0.03 * speedRatio;
  cpuAvatar.position.y = idleBounce + moveBounce;
  cpuLegL.rotation.z = Math.sin(tNow * 14) * 0.22 * speedRatio - 0.06;
  cpuLegR.rotation.z = -Math.sin(tNow * 14) * 0.22 * speedRatio + 0.06;
  cpuLegL.rotation.x = 0.08 + speedRatio * 0.12;
  cpuLegR.rotation.x = 0.08 + speedRatio * 0.12;

  // Opponent swing / anticipatory backswing animation
  if (state.cpuSwingAnim > 0) {
    state.cpuSwingAnim = Math.max(0, state.cpuSwingAnim - dt * 5.6);
  }
  const cSwing = Math.sin(state.cpuSwingAnim * Math.PI);
  const anticipating = (state.phase === 'rally' && ball.vel.z < 0 && ball.pos.z < -0.25 && state.cpuSwingAnim <= 0);
  const mirrorSwing = (state.phase !== 'rally' && swingCurve > 0.25) ? swingCurve * 0.32 : 0;

  // Mood reaction (fist pump on win, slumped shoulders on miss)
  if (state.cpuMoodTimer > 0) {
    state.cpuMoodTimer = Math.max(0, state.cpuMoodTimer - dt);
    if (state.cpuMoodTimer <= 0) state.cpuMood = 'neutral';
  }

  // Torso lean & twist into forehand/backhand stroke
  const torsoTwist = -cpuMoveVel * 0.05 + (cSwing * 0.42 * state.cpuSwingDir) + (anticipating ? -0.28 : 0);
  cpuTorsoPivot.rotation.y = THREE.MathUtils.lerp(cpuTorsoPivot.rotation.y, torsoTwist, Math.min(1, dt * 12));
  cpuTorsoPivot.rotation.x = THREE.MathUtils.lerp(
    cpuTorsoPivot.rotation.x,
    state.cpuMood === 'miss' ? 0.28 : (0.14 + cSwing * 0.18 + mirrorSwing * 0.12),
    Math.min(1, dt * 10)
  );
  cpuTorsoPivot.rotation.z = THREE.MathUtils.lerp(cpuTorsoPivot.rotation.z, -cpuMoveVel * 0.04, Math.min(1, dt * 10));

  // Head tracks the ball during rally or looks directly at your paddle when idle!
  const lookTargetX = state.phase === 'rally' ? ball.pos.x : playerPaddleRoot.position.x;
  const headYaw = THREE.MathUtils.clamp((lookTargetX - cpuAvatar.position.x) * 0.55, -0.55, 0.55);
  cpuHeadPivot.rotation.y = THREE.MathUtils.lerp(cpuHeadPivot.rotation.y, headYaw, Math.min(1, dt * 10));
  cpuHeadPivot.rotation.x = state.cpuMood === 'miss' ? 0.2 : -0.05;

  // Right playing arm: full athletic backswing -> forward whip -> follow-through!
  const armBaseX = -0.35;
  const targetShoulderX = state.cpuMood === 'win'
    ? -1.45 + Math.sin(tNow * 14) * 0.18
    : armBaseX - cSwing * 0.85 + (anticipating ? 0.45 : 0) - mirrorSwing * 0.5;
  const targetShoulderZ = -0.22 - cSwing * 0.35 * state.cpuSwingDir + (anticipating ? -0.32 : 0);
  cpuRightShoulder.rotation.x = THREE.MathUtils.lerp(cpuRightShoulder.rotation.x, targetShoulderX, Math.min(1, dt * 18));
  cpuRightShoulder.rotation.z = THREE.MathUtils.lerp(cpuRightShoulder.rotation.z, targetShoulderZ, Math.min(1, dt * 16));
  cpuRightElbow.rotation.y = THREE.MathUtils.lerp(cpuRightElbow.rotation.y, cSwing * 0.45 * state.cpuSwingDir, Math.min(1, dt * 16));
  cpuPaddleTilt.rotation.x = -0.14 + cSwing * 0.32;

  // Left balance arm (tosses ball slightly on CPU serve!)
  cpuArmL.rotation.x = state.phase === 'serve_cpu'
    ? -0.65 - Math.abs(Math.sin(tNow * 5)) * 0.25
    : 0.12 - cSwing * 0.3;

  // Cache live world-space paddle position for accurate sparks
  cpuPaddleRoot.getWorldPosition(cpuWorldPaddlePos);
}

function updateVisuals(dt) {
  ballMesh.position.copy(ball.pos);

  // Dynamic shadow sits on the table if over table bounds, else on floor
  const overTable = Math.abs(ball.pos.x) <= TABLE_HALF_W && Math.abs(ball.pos.z) <= TABLE_HALF_L;
  const shadowY = overTable ? TABLE_TOP_Y + 0.002 : 0.003;
  const height = Math.max(0, ball.pos.y - shadowY);
  ballShadow.position.set(ball.pos.x, shadowY, ball.pos.z);
  const scale = THREE.MathUtils.clamp(1.25 - height * 0.55, 0.45, 1.3);
  ballShadow.scale.setScalar(scale);
  ballShadow.material.opacity = THREE.MathUtils.clamp(0.45 - height * 0.25, 0.1, 0.45);

  // Incoming ball bounce prediction ring on player's side (huge help for timing!)
  if (state.phase === 'rally' && ball.vel.z > 0 && !state.bounceOppHalf && ball.vel.y !== undefined) {
    const a = 0.5 * GRAVITY;
    const b = ball.vel.y;
    const c = ball.pos.y - (TABLE_TOP_Y + BALL_RADIUS);
    const disc = b * b - 4 * a * c;
    if (disc >= 0) {
      const tHit = (-b - Math.sqrt(disc)) / (2 * a);
      if (tHit > 0 && tHit < 1.2) {
        const bx = ball.pos.x + ball.vel.x * tHit;
        const bz = ball.pos.z + ball.vel.z * tHit;
        if (Math.abs(bx) <= TABLE_HALF_W + 0.1 && bz > 0 && bz <= TABLE_HALF_L + 0.1) {
          targetMarker.position.set(bx, TABLE_TOP_Y + 0.004, bz);
          targetMarker.material.opacity = 0.55 + Math.sin(performance.now() * 0.018) * 0.2;
          targetMarker.scale.setScalar(0.85 + tHit * 0.8);
        } else {
          targetMarker.material.opacity = 0;
        }
      } else {
        targetMarker.material.opacity = 0;
      }
    }
  } else {
    targetMarker.material.opacity = 0;
  }

  // Update impact spark particles
  for (let i = 0; i < sparkMeshes.length; i++) {
    const sp = sparkMeshes[i];
    if (sp.life <= 0) continue;
    sp.life -= dt;
    if (sp.life <= 0) {
      sp.mesh.visible = false;
      continue;
    }
    sp.vel.y += GRAVITY * 0.7 * dt;
    sp.mesh.position.addScaledVector(sp.vel, dt);
    sp.mesh.material.opacity = Math.min(1, sp.life * 3.5);
  }

  // Bounce ripple fade
  if (bounceRingLife > 0) {
    bounceRingLife = Math.max(0, bounceRingLife - dt * 3.0);
    bounceRing.material.opacity = bounceRingLife * 0.75;
    bounceRing.scale.setScalar(1 + (1 - bounceRingLife) * 2.2);
  }

  // Ball trail
  trailHistory.pop();
  trailHistory.unshift(ball.pos.clone());
  updateTrailGeometry();

  // Gentle camera parallax follow + micro screen shake on smashes!
  let shakeX = 0;
  let shakeY = 0;
  if (state.cameraShake > 0) {
    state.cameraShake = Math.max(0, state.cameraShake - dt * 0.22);
    shakeX = (Math.random() * 2 - 1) * state.cameraShake;
    shakeY = (Math.random() * 2 - 1) * state.cameraShake * 0.7;
  }
  const targetCamX = THREE.MathUtils.clamp(ball.pos.x * 0.22 + playerPaddleRoot.position.x * 0.14, -0.42, 0.42);
  camera.position.x = THREE.MathUtils.lerp(camera.position.x, targetCamX, Math.min(1, dt * 4)) + shakeX;
  camera.position.y = 1.88 + shakeY;
  camera.lookAt(targetCamX * 0.35, 0.88, -0.42);

  // Update telemetry readouts
  const yawDeg = Math.round(THREE.MathUtils.radToDeg(phone.batYaw));
  const pitchDeg = Math.round(THREE.MathUtils.radToDeg(phone.batPitch));
  batTiltReadoutEl.textContent = `${yawDeg}° / ${pitchDeg}°`;

  phone.liveSwingEnergy *= Math.pow(0.08, dt);
  phone.mouseVelMag *= Math.pow(0.04, dt);
  swingBarFillEl.style.width = `${Math.round(THREE.MathUtils.clamp(phone.liveSwingEnergy, 0, 1) * 100)}%`;
}

/* ============================================================================
   Controls & Events
   ============================================================================ */
difficultySelect.addEventListener('change', () => {
  state.difficulty = difficultySelect.value;
});

btnPair.addEventListener('click', () => {
  qrPanel.classList.toggle('hidden');
});

btnCloseQr.addEventListener('click', () => {
  qrPanel.classList.add('hidden');
});

btnNewRoom.addEventListener('click', () => {
  initPeerRoom(generateRoomId());
});

btnCopyUrl.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(controllerUrlInput.value);
    btnCopyUrl.textContent = 'Copied!';
    setTimeout(() => { btnCopyUrl.textContent = 'Copy'; }, 1200);
  } catch {
    controllerUrlInput.select();
    document.execCommand('copy');
  }
});

btnServe.addEventListener('click', () => {
  if (state.phase === 'serve_player') {
    triggerPlayerServe(0.58);
  } else if (state.phase === 'match_over') {
    resetMatch();
  }
});

btnRecenterHost.addEventListener('click', () => {
  recenterPhone();
});

btnReset.addEventListener('click', () => {
  resetMatch();
});

btnRematch.addEventListener('click', () => {
  resetMatch();
});

window.addEventListener('keydown', (e) => {
  if (e.code === 'Space') {
    e.preventDefault();
    if (state.phase === 'serve_player') triggerPlayerServe(0.62);
    else if (state.phase === 'match_over') resetMatch();
    else {
      phone.liveSwingEnergy = 0.72;
      state.playerSwingAnim = 1;
    }
  } else if (e.code === 'KeyR') {
    recenterPhone();
  }
});

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

/* ============================================================================
   Main Animation Loop
   ============================================================================ */
let lastTime = performance.now();
let accumulator = 0;

function animate(now) {
  requestAnimationFrame(animate);
  const frameDt = Math.min(0.05, Math.max(0, (now - lastTime) / 1000));
  lastTime = now;
  accumulator += frameDt;

  while (accumulator >= FIXED_DT) {
    stepPhysics(FIXED_DT);
    accumulator -= FIXED_DT;
  }

  updatePaddles(frameDt);
  updateVisuals(frameDt);
  renderer.render(scene, camera);
}

// Boot!
resetMatch();
initPeerRoom(generateRoomId());
requestAnimationFrame(animate);
