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
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:openrelay.metered.ca:80' },
    {
      urls: 'turn:openrelay.metered.ca:80',
      username: 'openrelayproject',
      credential: 'openrelayproject'
    },
    {
      urls: 'turn:openrelay.metered.ca:443',
      username: 'openrelayproject',
      credential: 'openrelayproject'
    },
    {
      urls: 'turn:openrelay.metered.ca:443?transport=tcp',
      username: 'openrelayproject',
      credential: 'openrelayproject'
    }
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
   Procedural Web Audio SFX
   ============================================================================ */
const sound = {
  ctx: null,
  muted: false,
  ensure() {
    if (this.muted) return null;
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) this.ctx = new AC();
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  },
  paddleHit(power01 = 0.5) {
    const ctx = this.ensure();
    if (!ctx) return;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    const base = 240 + power01 * 170;
    osc.frequency.setValueAtTime(base * 1.45, t);
    osc.frequency.exponentialRampToValueAtTime(base * 0.55, t + 0.055);
    gain.gain.setValueAtTime(0.24 + power01 * 0.22, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.075);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.08);
  },
  tableBounce(speed = 3) {
    const ctx = this.ensure();
    if (!ctx) return;
    const t = ctx.currentTime;
    const vol = THREE.MathUtils.clamp(speed / 9, 0.06, 0.28);
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(980, t);
    osc.frequency.exponentialRampToValueAtTime(520, t + 0.032);
    gain.gain.setValueAtTime(vol, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.04);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.045);
  },
  netClip() {
    const ctx = this.ensure();
    if (!ctx) return;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(165, t);
    osc.frequency.exponentialRampToValueAtTime(80, t + 0.07);
    gain.gain.setValueAtTime(0.09, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.08);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.085);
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
      const st = t + i * 0.075;
      osc.frequency.setValueAtTime(freq, st);
      gain.gain.setValueAtTime(0.11, st);
      gain.gain.exponentialRampToValueAtTime(0.001, st + 0.22);
      osc.connect(gain).connect(ctx.destination);
      osc.start(st);
      osc.stop(st + 0.24);
    });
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
   Three.js Scene Setup
   ============================================================================ */
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0c1424);
scene.fog = new THREE.Fog(0x0c1424, 9, 22);

const camera = new THREE.PerspectiveCamera(46, window.innerWidth / window.innerHeight, 0.05, 40);
camera.position.set(0, 1.88, 3.02);
camera.lookAt(0, 0.84, -0.35);

const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.08;
sceneContainer.appendChild(renderer.domElement);

// Arena lighting
const hemiLight = new THREE.HemisphereLight(0xdbeafe, 0x1e293b, 0.88);
scene.add(hemiLight);

const keyLight = new THREE.DirectionalLight(0xfff7ed, 1.75);
keyLight.position.set(2.4, 5.2, 2.8);
keyLight.castShadow = true;
keyLight.shadow.mapSize.set(2048, 2048);
keyLight.shadow.camera.near = 1;
keyLight.shadow.camera.far = 14;
keyLight.shadow.camera.left = -3;
keyLight.shadow.camera.right = 3;
keyLight.shadow.camera.top = 3;
keyLight.shadow.camera.bottom = -3;
keyLight.shadow.bias = -0.0005;
scene.add(keyLight);

const rimLight = new THREE.DirectionalLight(0x38bdf8, 0.65);
rimLight.position.set(-3.0, 2.8, -3.5);
scene.add(rimLight);

const overheadGlow = new THREE.PointLight(0xe0f2fe, 0.9, 10);
overheadGlow.position.set(0, 3.1, 0);
scene.add(overheadGlow);

/* ── Floor & Arena Backdrop ── */
function createFloorTexture() {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#11192b';
  ctx.fillRect(0, 0, 512, 512);
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.08)';
  ctx.lineWidth = 2;
  for (let i = 0; i <= 512; i += 64) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i, 512);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, i);
    ctx.lineTo(512, i);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(8, 8);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const floor = new THREE.Mesh(
  new THREE.PlaneGeometry(24, 24),
  new THREE.MeshStandardMaterial({ map: createFloorTexture(), roughness: 0.85, metalness: 0.05 })
);
floor.rotation.x = -Math.PI / 2;
floor.receiveShadow = true;
scene.add(floor);

// Court surround barrier
const courtRingMat = new THREE.MeshStandardMaterial({ color: 0x162238, roughness: 0.7, metalness: 0.1 });
const backBarrier = new THREE.Mesh(new THREE.BoxGeometry(6.4, 0.72, 0.08), courtRingMat);
backBarrier.position.set(0, 0.36, -3.55);
backBarrier.receiveShadow = true;
scene.add(backBarrier);

const leftBarrier = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.72, 7.1), courtRingMat);
leftBarrier.position.set(-3.2, 0.36, 0);
scene.add(leftBarrier);

const rightBarrier = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.72, 7.1), courtRingMat);
rightBarrier.position.set(3.2, 0.36, 0);
scene.add(rightBarrier);

// Subtle accent stripe on far barrier
const stripe = new THREE.Mesh(
  new THREE.BoxGeometry(6.42, 0.05, 0.09),
  new THREE.MeshBasicMaterial({ color: 0x38bdf8 })
);
stripe.position.set(0, 0.69, -3.55);
scene.add(stripe);

/* ── Table Tennis Table ── */
function createTableTexture() {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 1792;
  const ctx = c.getContext('2d');

  // Classic ITTF tournament blue gradient
  const grad = ctx.createLinearGradient(0, 0, 1024, 1792);
  grad.addColorStop(0, '#0f4c81');
  grad.addColorStop(0.5, '#155fa0');
  grad.addColorStop(1, '#0d4473');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 1024, 1792);

  // Very subtle micro-grain
  ctx.fillStyle = 'rgba(255,255,255,0.015)';
  for (let i = 0; i < 4000; i++) {
    ctx.fillRect(Math.random() * 1024, Math.random() * 1792, 2, 2);
  }

  // White boundary lines (2cm proportional)
  const lw = 22;
  ctx.strokeStyle = '#f8fafc';
  ctx.lineWidth = lw;
  ctx.strokeRect(lw / 2, lw / 2, 1024 - lw, 1792 - lw);

  // Center line
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(1024 / 2 - 5, lw, 10, 1792 - lw * 2);

  // Midline seam
  ctx.fillStyle = 'rgba(15, 23, 42, 0.35)';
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
  roughness: 0.44,
  metalness: 0.04
});
const tableSideMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.55, metalness: 0.25 });

const tableTopMesh = new THREE.Mesh(
  new THREE.BoxGeometry(TABLE_WIDTH, TABLE_THICKNESS, TABLE_LENGTH),
  [tableSideMat, tableSideMat, tableTopMat, tableSideMat, tableSideMat, tableSideMat]
);
tableTopMesh.position.set(0, TABLE_TOP_Y - TABLE_THICKNESS / 2, 0);
tableTopMesh.receiveShadow = true;
tableTopMesh.castShadow = true;
tableGroup.add(tableTopMesh);

// Apron frame
const apron = new THREE.Mesh(
  new THREE.BoxGeometry(TABLE_WIDTH - 0.14, 0.06, TABLE_LENGTH - 0.14),
  new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.5, metalness: 0.3 })
);
apron.position.set(0, TABLE_TOP_Y - TABLE_THICKNESS - 0.03, 0);
tableGroup.add(apron);

// Four legs + crossbars
const legMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.4, metalness: 0.65 });
const legPositions = [
  [-TABLE_HALF_W + 0.16, -TABLE_HALF_L + 0.32],
  [TABLE_HALF_W - 0.16, -TABLE_HALF_L + 0.32],
  [-TABLE_HALF_W + 0.16, TABLE_HALF_L - 0.32],
  [TABLE_HALF_W - 0.16, TABLE_HALF_L - 0.32]
];
const legH = TABLE_TOP_Y - TABLE_THICKNESS;
legPositions.forEach(([lx, lz]) => {
  const leg = new THREE.Mesh(new THREE.BoxGeometry(0.05, legH, 0.05), legMat);
  leg.position.set(lx, legH / 2, lz);
  leg.castShadow = true;
  leg.receiveShadow = true;
  tableGroup.add(leg);
});

const sideBarL = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.03, TABLE_LENGTH - 0.64), legMat);
sideBarL.position.set(-TABLE_HALF_W + 0.16, 0.28, 0);
tableGroup.add(sideBarL);
const sideBarR = sideBarL.clone();
sideBarR.position.x = TABLE_HALF_W - 0.16;
tableGroup.add(sideBarR);

/* ── Net & Posts ── */
function createNetTexture() {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 64;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, 256, 64);
  ctx.strokeStyle = 'rgba(226, 232, 240, 0.62)';
  ctx.lineWidth = 2;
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
const postMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, metalness: 0.8, roughness: 0.25 });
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

// Player paddle (red rubber facing -Z toward CPU)
const playerPaddleRoot = new THREE.Group();
const playerPaddleTilt = createPaddleMesh(0xef4444, 0x92400e, -1);
playerPaddleRoot.add(playerPaddleTilt);
playerPaddleRoot.position.set(0, 1.02, PLAYER_Z);
scene.add(playerPaddleRoot);

// Soft glow ring around player paddle when swinging / hitting
const swingRing = new THREE.Mesh(
  new THREE.RingGeometry(0.10, 0.135, 32),
  new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0, side: THREE.DoubleSide })
);
playerPaddleTilt.add(swingRing);

// CPU paddle (cyan/blue rubber facing +Z toward player)
const cpuPaddleRoot = new THREE.Group();
const cpuPaddleTilt = createPaddleMesh(0x0ea5e9, 0x475569, 1);
cpuPaddleRoot.add(cpuPaddleTilt);
cpuPaddleRoot.position.set(0, 1.02, CPU_Z);
scene.add(cpuPaddleRoot);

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
  cpuTargetX: 0,
  cpuTargetY: 1.0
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

function recenterPhone() {
  if (phone.hasOrientation) {
    // Extract current world heading (yaw around Y) to point straight at the table
    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(phone.rawQuat);
    const yaw = Math.atan2(-forward.x, -forward.z);
    phone.yawRefInv.setFromAxisAngle(_yAxis, -yaw);

    // Remaining comfortable tilt/grip becomes neutral upright paddle pose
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

    // Apply yaw zeroing & grip recenter in world (table) space
    _tmpQuat.copy(phone.yawRefInv).multiply(phone.rawQuat).multiply(phone.gripRefInv);
    _tmpEuler.setFromQuaternion(_tmpQuat, 'YXZ');

    // Clamp to sensible wrist angles so bat never flips backward
    const maxAngle = THREE.MathUtils.degToRad(58);
    phone.batYaw = THREE.MathUtils.clamp(_tmpEuler.y, -maxAngle, maxAngle);
    phone.batPitch = THREE.MathUtils.clamp(_tmpEuler.x, -maxAngle, maxAngle);
    phone.batRoll = THREE.MathUtils.clamp(_tmpEuler.z, -maxAngle, maxAngle);
    phone.batQuat.setFromEuler(new THREE.Euler(phone.batPitch, phone.batYaw, phone.batRoll, 'YXZ'));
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

  // Blend linear swing acceleration + wrist snap angular velocity
  const combined = Math.max(linMag / 22, rotMag / 520);
  const energy = THREE.MathUtils.clamp(combined, 0, 1.35);

  phone.swingHistory.push({ t: now, energy, linMag, rotMag, az });
  const cutoff = now - 210;
  while (phone.swingHistory.length && phone.swingHistory[0].t < cutoff) {
    phone.swingHistory.shift();
  }

  phone.liveSwingEnergy = Math.max(energy, phone.liveSwingEnergy * 0.86);

  // Trigger serve on phone swing!
  if (state.phase === 'serve_player' && energy > 0.44 && now - phone.lastSwingTriggerAt > 450) {
    phone.lastSwingTriggerAt = now;
    triggerPlayerServe(getPeakSwingEnergy());
  }
}

function getPeakSwingEnergy() {
  const now = performance.now();
  let peak = phone.useMouseFallback ? phone.mouseVelMag : 0;
  for (let i = phone.swingHistory.length - 1; i >= 0; i--) {
    const s = phone.swingHistory[i];
    if (now - s.t > 200) break;
    if (s.energy > peak) peak = s.energy;
  }
  return THREE.MathUtils.clamp(peak, 0, 1.3);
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
   WebRTC Pairing (PeerJS) & QR Code Generation
   ============================================================================ */
let peer = null;
let dataConn = null;
let currentRoomId = '';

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
      colorDark: '#0f172a',
      colorLight: '#ffffff',
      correctLevel: window.QRCode.CorrectLevel.M
    });
  } else {
    qrcodeEl.innerHTML = `<div style="color:#0f172a;font-size:12px;text-align:center;padding:12px;">QR library unavailable.<br>Open the link below on your phone.</div>`;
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
    qrFooterStatus.textContent = 'Waiting for phone to connect via WebRTC…';
    inputModeLabel.textContent = phone.useMouseFallback ? 'Mouse' : 'Phone / Mouse';
  }
}

function sendToPhone(payload) {
  if (dataConn && dataConn.open) {
    try {
      dataConn.send(payload);
    } catch {
      // ignore transient send error
    }
  }
}

function initPeerRoom(roomId) {
  if (dataConn) {
    try { dataConn.close(); } catch {}
    dataConn = null;
  }
  if (peer) {
    try { peer.destroy(); } catch {}
    peer = null;
  }

  phone.connected = false;
  phone.hasOrientation = false;
  currentRoomId = roomId || generateRoomId();

  const url = buildControllerUrl(currentRoomId);
  roomCodeEl.textContent = currentRoomId;
  controllerUrlInput.value = url;
  renderQrCode(url);
  setConnectionUI('waiting', `Room ${currentRoomId} • Scan QR`);

  if (typeof window.Peer !== 'function') {
    setConnectionUI('error', 'PeerJS failed to load');
    return;
  }

  const peerId = `${PEER_PREFIX}${currentRoomId}`;
  peer = new window.Peer(peerId, {
    debug: 0,
    config: ICE_CONFIG
  });

  peer.on('open', () => {
    setConnectionUI('waiting', `Waiting • ${currentRoomId}`);
  });

  peer.on('connection', (conn) => {
    if (dataConn && dataConn !== conn) {
      try { dataConn.close(); } catch {}
    }
    dataConn = conn;
    setConnectionUI('waiting', `Phone linking… (${currentRoomId})`);
    qrFooterStatus.textContent = 'Phone reached laptop — finishing WebRTC handshake…';

    const attachIceMonitor = () => {
      const pc = conn.peerConnection;
      if (!pc) return;
      pc.addEventListener('iceconnectionstatechange', () => {
        if (dataConn !== conn) return;
        const s = pc.iceConnectionState;
        if (s === 'checking') {
          setConnectionUI('waiting', `Checking network… (${currentRoomId})`);
        } else if (s === 'failed') {
          setConnectionUI('error', `ICE failed • retry on phone`);
        } else if (s === 'disconnected' && !conn.open) {
          setConnectionUI('waiting', `Network interrupted…`);
        }
      });
    };
    attachIceMonitor();
    setTimeout(attachIceMonitor, 400);

    conn.on('open', () => {
      phone.connected = true;
      phone.hasOrientation = false;
      setMouseMode(false);
      setConnectionUI('connected', `Phone Connected (${currentRoomId})`);
      sendToPhone({ type: 'welcome', roomId: currentRoomId, server: state.server });
      showCallout('Phone Bat Connected!', 'Tap Start & Recenter on your phone', 2200);
      // Automatically tuck QR panel away after a brief beat so the table is wide open
      setTimeout(() => {
        if (phone.connected) qrPanel.classList.add('hidden');
      }, 900);
    });

    conn.on('data', (data) => {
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
    });

    conn.on('close', () => {
      if (dataConn === conn) {
        dataConn = null;
        phone.connected = false;
        setConnectionUI('waiting', `Phone disconnected • ${currentRoomId}`);
      }
    });

    conn.on('error', () => {
      if (dataConn === conn) {
        phone.connected = false;
        setConnectionUI('waiting', `Reconnecting • ${currentRoomId}`);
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
  calloutEl.hidden = true;

  const kmh = ball.vel.length() * 3.6 * 2.1; // scaled for sporty ping-pong feel
  if (kmh > state.topSpeedKmh) state.topSpeedKmh = kmh;
  showShotTelemetry(kmh, spinX, spinY);
  sound.paddleHit(power01);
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

  // Bat angle sets aim direction & spin!
  // Closed bat (batPitch < 0) => topspin (negative wx, dives onto table fast!)
  // Open bat   (batPitch > 0) => backspin (positive wx, floats & slows on bounce!)
  const spinX = THREE.MathUtils.clamp(phone.batPitch * (58 + power01 * 32) - power01 * 16, -75, 60);
  const spinY = THREE.MathUtils.clamp(phone.batRoll * 55 + phone.batYaw * 16, -55, 55);

  // Target point on opponent side driven by bat yaw (plus mild ball position bias)
  const yawAim = -Math.sin(phone.batYaw) * 1.35;
  const targetX = THREE.MathUtils.clamp(ball.pos.x * 0.28 + yawAim, -0.92, 0.92);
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
  const pitchLiftBias = THREE.MathUtils.clamp(phone.batPitch * 0.18, -0.18, 0.24);
  let vy = (TABLE_TOP_Y + BALL_RADIUS - ball.pos.y - 0.5 * effG * tFlight * tFlight) / tFlight + pitchLiftBias;

  // Ensure sensible net clearance on normal angles, but let extreme tilts hit net or go long
  const tToNet = ball.pos.z / targetSpeedZ;
  const yAtNet = ball.pos.y + vy * tToNet + 0.5 * effG * tToNet * tToNet;
  const minClear = TABLE_TOP_Y + NET_HEIGHT + BALL_RADIUS + 0.055;
  if (yAtNet < minClear && phone.batPitch > -0.62) {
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

  const kmh = ball.vel.length() * 3.6 * 2.1;
  if (kmh > state.topSpeedKmh) state.topSpeedKmh = kmh;
  showShotTelemetry(kmh, spinX, spinY);
  sound.paddleHit(power01);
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
    ball.pos.set(cpuPaddleRoot.position.x - 0.12, TABLE_TOP_Y + 0.29 + bob, -TABLE_HALF_L + 0.12);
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
    if (Math.abs(xAtNet) <= NET_WIDTH / 2 + BALL_RADIUS && yAtNet <= TABLE_TOP_Y + NET_HEIGHT + BALL_RADIUS * 0.65) {
      sound.netClip();
      // Let it tumble weakly
      ball.vel.z *= -0.18;
      ball.vel.y = Math.max(ball.vel.y * 0.25, 0.2);
      awardPoint(state.lastHitter === 'player' ? 'cpu' : 'player', 'Net fault');
      return;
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

  // Player paddle hit window (auto-moves to ball; active swing gives power, passive block still returns!)
  if (state.lastHitter === 'cpu' && ball.vel.z > 0 && state.hitCooldown <= 0) {
    const inPlayerZ = ball.pos.z >= PLAYER_Z - 0.36 && ball.pos.z <= PLAYER_Z + 0.22;
    if (inPlayerZ && state.bounceOppHalf) {
      const swingPeak = getPeakSwingEnergy();
      const activeSwing = swingPeak >= 0.36;
      const reachedPlane = _prevPos.z < PLAYER_Z - 0.02 && ball.pos.z >= PLAYER_Z - 0.02;

      if (activeSwing || reachedPlane) {
        const isBlock = !activeSwing;
        // Very wild ball far out of reach can still pass if player didn't swing
        const reachDist = Math.hypot(
          ball.pos.x - playerPaddleRoot.position.x,
          ball.pos.y - playerPaddleRoot.position.y
        );
        if (reachDist < 0.42 || activeSwing) {
          executePlayerReturn(swingPeak, isBlock);
          return;
        }
      }
    }
  }

  // CPU paddle hit window
  if (state.lastHitter === 'player' && ball.vel.z < 0 && state.hitCooldown <= 0) {
    const inCpuZ = ball.pos.z <= CPU_Z + 0.16 && ball.pos.z >= CPU_Z - 0.18;
    if (inCpuZ && state.bounceOppHalf) {
      const reachX = Math.abs(ball.pos.x - cpuPaddleRoot.position.x);
      if (reachX <= 0.34) {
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
   Automatic Player Footwork, CPU AI & Visual Updates
   ============================================================================ */
function updatePaddles(dt) {
  // Player moves automatically to track the ball laterally & vertically
  if (state.phase === 'rally' && ball.vel.z > 0) {
    const tToPlayer = THREE.MathUtils.clamp((PLAYER_Z - ball.pos.z) / Math.max(0.5, ball.vel.z), 0, 0.7);
    const predX = THREE.MathUtils.clamp(ball.pos.x + ball.vel.x * tToPlayer * 0.75, -0.96, 0.96);
    const predY = THREE.MathUtils.clamp(ball.pos.y, TABLE_TOP_Y + 0.12, TABLE_TOP_Y + 0.62);
    state.playerTargetX = predX;
    state.playerTargetY = predY;
  } else {
    state.playerTargetX = THREE.MathUtils.lerp(state.playerTargetX, 0, dt * 1.8);
    state.playerTargetY = 1.02;
  }

  playerPaddleRoot.position.x = THREE.MathUtils.lerp(playerPaddleRoot.position.x, state.playerTargetX, Math.min(1, dt * 12));
  playerPaddleRoot.position.y = THREE.MathUtils.lerp(playerPaddleRoot.position.y, state.playerTargetY, Math.min(1, dt * 10));

  // Swing lunge forward animation
  if (state.playerSwingAnim > 0) {
    state.playerSwingAnim = Math.max(0, state.playerSwingAnim - dt * 6.5);
  }
  const swingForward = Math.sin(state.playerSwingAnim * Math.PI) * 0.18;
  playerPaddleRoot.position.z = PLAYER_Z - swingForward;

  // Player bat tilt smoothly follows the phone (or mouse fallback)
  playerPaddleTilt.quaternion.slerp(phone.batQuat, Math.min(1, dt * 22));

  // Impact glow ring
  if (state.playerSwingFlash > 0) {
    state.playerSwingFlash = Math.max(0, state.playerSwingFlash - dt * 4.5);
    swingRing.material.opacity = state.playerSwingFlash * 0.85;
    swingRing.scale.setScalar(1 + (1 - state.playerSwingFlash) * 1.15);
  } else {
    swingRing.material.opacity = 0;
  }

  // CPU AI tracking
  const diff = DIFFICULTY[state.difficulty];
  if (state.phase === 'rally' && ball.vel.z < 0 && ball.pos.z < diff.reactZ) {
    state.cpuTargetX = THREE.MathUtils.clamp(ball.pos.x, -0.92, 0.92);
    state.cpuTargetY = THREE.MathUtils.clamp(ball.pos.y, TABLE_TOP_Y + 0.12, TABLE_TOP_Y + 0.62);
  } else {
    state.cpuTargetX = 0;
    state.cpuTargetY = 1.02;
  }
  const maxStep = diff.moveSpeed * dt;
  const dx = state.cpuTargetX - cpuPaddleRoot.position.x;
  cpuPaddleRoot.position.x += THREE.MathUtils.clamp(dx, -maxStep, maxStep);
  cpuPaddleRoot.position.y = THREE.MathUtils.lerp(cpuPaddleRoot.position.y, state.cpuTargetY, Math.min(1, dt * 8));

  if (state.cpuSwingAnim > 0) {
    state.cpuSwingAnim = Math.max(0, state.cpuSwingAnim - dt * 6.2);
  }
  cpuPaddleRoot.position.z = CPU_Z + Math.sin(state.cpuSwingAnim * Math.PI) * 0.16;
  cpuPaddleTilt.rotation.x = Math.sin(state.cpuSwingAnim * Math.PI) * 0.35;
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

  // Gentle camera parallax follow
  const targetCamX = THREE.MathUtils.clamp(ball.pos.x * 0.22, -0.32, 0.32);
  camera.position.x = THREE.MathUtils.lerp(camera.position.x, targetCamX, Math.min(1, dt * 3));
  camera.lookAt(targetCamX * 0.35, 0.84, -0.35);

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
