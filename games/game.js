import * as THREE from 'three';

/* ============================================================================
   Blade Orchard — Stage 1: QR Pairing, Pure-Quaternion Sword & Glowing Trail
   Original art: sunlit bamboo & cedar orchard courtyard + curved steel katana.
   ============================================================================ */
const PEER_PREFIX = 'arunk-blade-';
const ICE_CONFIG = {
  iceCandidatePoolSize: 2,
  iceServers: [
    { urls: 'stun:stun.cloudflare.com:3478' },
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' }
  ]
};

/* ── DOM References ── */
const sceneContainer = document.getElementById('scene-container');
const connectionPill = document.getElementById('connection-pill');
const connectionText = document.getElementById('connection-text');
const calloutEl = document.getElementById('callout');
const calloutMainEl = document.getElementById('callout-main');
const calloutSubEl = document.getElementById('callout-sub');
const swingBadgeEl = document.getElementById('swing-badge');

const inputModeLabel = document.getElementById('input-mode-label');
const sensorHzEl = document.getElementById('sensor-hz');
const tiltReadoutEl = document.getElementById('tilt-readout');
const swingBarFillEl = document.getElementById('swing-bar-fill');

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
const btnRecenter = document.getElementById('btn-recenter');
const btnMouse = document.getElementById('btn-mouse');

/* ============================================================================
   Procedural Web Audio (Sword Whoosh — ready to expand in Stages 2 & 3!)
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
  whoosh(power01 = 0.6) {
    const ctx = this.ensure();
    if (!ctx || !this.noiseBuf) return;
    const t = ctx.currentTime;
    const n = ctx.createBufferSource();
    n.buffer = this.noiseBuf;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(340 + power01 * 200, t);
    filter.frequency.exponentialRampToValueAtTime(1250 + power01 * 900, t + 0.08);
    filter.frequency.exponentialRampToValueAtTime(420, t + 0.22);
    filter.Q.setValueAtTime(1.6, t);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, t);
    gain.gain.linearRampToValueAtTime(0.09 + power01 * 0.14, t + 0.045);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.24);
    n.connect(filter).connect(gain).connect(ctx.destination);
    n.start(t);
    n.stop(t + 0.25);
  }
};

window.addEventListener('pointerdown', () => sound.ensure(), { once: true });
btnMute.addEventListener('click', () => {
  sound.muted = !sound.muted;
  iconSoundOn.hidden = sound.muted;
  iconSoundOff.hidden = !sound.muted;
});

/* ============================================================================
   Bright, Polished Original 3D Scene — Sunlit Bamboo Orchard Courtyard
   ============================================================================ */
const scene = new THREE.Scene();

const camera = new THREE.PerspectiveCamera(48, window.innerWidth / window.innerHeight, 0.05, 60);
camera.position.set(0, 1.45, 4.6);
camera.lookAt(0, 1.35, 0);

const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.1;
sceneContainer.appendChild(renderer.domElement);

// Warm sunlit lighting
const hemi = new THREE.HemisphereLight(0xe0f2fe, 0xf59e0b, 1.05);
scene.add(hemi);

const sun = new THREE.DirectionalLight(0xfffbeb, 1.9);
sun.position.set(4, 7, 5);
sun.castShadow = true;
sun.shadow.mapSize.set(1024, 1024);
scene.add(sun);

const rim = new THREE.DirectionalLight(0x7dd3fc, 0.85);
rim.position.set(-4, 3, -3);
scene.add(rim);

/* ── Sunlit Cedar Deck & Decorative Shoji Courtyard Wall ── */
function createWoodWallTexture() {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 1024;
  const ctx = c.getContext('2d');

  // Warm sunlit cedar planks
  const grad = ctx.createLinearGradient(0, 0, 0, 1024);
  grad.addColorStop(0, '#fef3c7');
  grad.addColorStop(0.55, '#fde68a');
  grad.addColorStop(1, '#fcd34d');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 1024, 1024);

  // Subtle vertical wood grain slats
  const plankW = 64;
  for (let x = 0; x < 1024; x += plankW) {
    ctx.fillStyle = (x / plankW) % 2 === 0 ? 'rgba(180, 83, 9, 0.08)' : 'rgba(217, 119, 6, 0.04)';
    ctx.fillRect(x, 0, plankW - 2, 1024);
    ctx.fillStyle = 'rgba(120, 53, 15, 0.14)';
    ctx.fillRect(x + plankW - 2, 0, 2, 1024);
  }

  // Soft sunlit circular courtyard window motif
  const rad = ctx.createRadialGradient(512, 390, 40, 512, 390, 320);
  rad.addColorStop(0, 'rgba(255, 255, 255, 0.72)');
  rad.addColorStop(0.65, 'rgba(254, 249, 195, 0.35)');
  rad.addColorStop(1, 'rgba(254, 249, 195, 0)');
  ctx.fillStyle = rad;
  ctx.beginPath();
  ctx.arc(512, 390, 320, 0, Math.PI * 2);
  ctx.fill();

  // Horizontal wooden beam rails
  ctx.fillStyle = 'rgba(146, 64, 14, 0.32)';
  ctx.fillRect(0, 160, 1024, 14);
  ctx.fillRect(0, 840, 1024, 18);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const backWall = new THREE.Mesh(
  new THREE.PlaneGeometry(18, 10.5),
  new THREE.MeshStandardMaterial({ map: createWoodWallTexture(), roughness: 0.85, metalness: 0.02 })
);
backWall.position.set(0, 2.2, -5.2);
backWall.receiveShadow = true;
scene.add(backWall);

// Soft bamboo stalks framing left and right edges
const bambooMat = new THREE.MeshStandardMaterial({ color: 0x4d7c0f, roughness: 0.55 });
const bambooNodeMat = new THREE.MeshStandardMaterial({ color: 0x3f6212, roughness: 0.6 });
[[-4.9, -3.5, 0.14], [-4.3, -4.1, 0.11], [4.5, -3.8, 0.13], [5.1, -3.3, 0.10]].forEach(([bx, bz, br]) => {
  const stalk = new THREE.Mesh(new THREE.CylinderGeometry(br * 0.9, br, 8.5, 12), bambooMat);
  stalk.position.set(bx, 1.5, bz);
  stalk.rotation.z = (bx < 0 ? -0.05 : 0.05);
  scene.add(stalk);
  for (let y = -1.5; y < 5.2; y += 1.15) {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(br * 0.98, 0.022, 6, 14), bambooNodeMat);
    ring.rotation.x = Math.PI / 2;
    ring.position.set(bx, y, bz);
    scene.add(ring);
  }
});

// Wooden cutting ledge at the bottom edge (grounding the orchard scene)
const deck = new THREE.Mesh(
  new THREE.BoxGeometry(16, 0.35, 6),
  new THREE.MeshStandardMaterial({ color: 0xb45309, roughness: 0.72 })
);
deck.position.set(0, -1.65, -1.2);
deck.receiveShadow = true;
scene.add(deck);

// Floating cherry blossom petals for living depth
const PETAL_COUNT = 26;
const petals = [];
const petalGeo = new THREE.EllipseCurve(0, 0, 0.065, 0.038, 0, Math.PI * 2, false, 0);
const petalShape = new THREE.Shape(petalGeo.getPoints(10));
const petalGeom = new THREE.ShapeGeometry(petalShape);
const petalMat = new THREE.MeshBasicMaterial({ color: 0xfda4af, side: THREE.DoubleSide, transparent: true, opacity: 0.78 });
for (let i = 0; i < PETAL_COUNT; i++) {
  const m = new THREE.Mesh(petalGeom, petalMat);
  m.position.set((Math.random() - 0.5) * 11, (Math.random() - 0.3) * 6, -4.4 + Math.random() * 5.2);
  m.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
  scene.add(m);
  petals.push({
    mesh: m,
    vy: 0.25 + Math.random() * 0.3,
    vx: -0.18 + Math.random() * 0.36,
    spin: (Math.random() - 0.5) * 2.2
  });
}

/* ============================================================================
   Original 3D Katana / Curved Orchard Sword
   ============================================================================ */
const swordRoot = new THREE.Group();
swordRoot.position.set(0, 0.58, 1.55);
scene.add(swordRoot);

const swordTilt = new THREE.Group();
swordRoot.add(swordTilt);

// Curved tapered mirror-steel blade extending upward along +Y
const bladeShape = new THREE.Shape();
bladeShape.moveTo(-0.048, 0.0);
bladeShape.lineTo(0.052, 0.0);
bladeShape.quadraticCurveTo(0.068, 0.68, 0.025, 1.48); // subtle curved sharp spine
bladeShape.lineTo(-0.008, 1.72);                       // kissaki tip
bladeShape.quadraticCurveTo(-0.058, 1.12, -0.048, 0.0); // razor edge

const bladeGeo = new THREE.ExtrudeGeometry(bladeShape, {
  depth: 0.018,
  bevelEnabled: true,
  bevelThickness: 0.012,
  bevelSize: 0.012,
  bevelSegments: 2
});
bladeGeo.translate(0, 0, -0.009);

const steelMat = new THREE.MeshStandardMaterial({
  color: 0xf1f5f9,
  metalness: 0.92,
  roughness: 0.16,
  emissive: 0x0ea5e9,
  emissiveIntensity: 0.08
});
const bladeMesh = new THREE.Mesh(bladeGeo, steelMat);
bladeMesh.castShadow = true;
swordTilt.add(bladeMesh);

// Gleaming razor highlight edge
const edgeStrip = new THREE.Mesh(
  new THREE.BoxGeometry(0.014, 1.56, 0.026),
  new THREE.MeshBasicMaterial({ color: 0xe0f2fe })
);
edgeStrip.position.set(-0.044, 0.80, 0);
edgeStrip.rotation.z = -0.025;
swordTilt.add(edgeStrip);

// Golden blade collar (habaki)
const goldMat = new THREE.MeshStandardMaterial({ color: 0xf59e0b, metalness: 0.85, roughness: 0.25 });
const habaki = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.09, 0.065), goldMat);
habaki.position.set(0, -0.02, 0);
swordTilt.add(habaki);

// Ornate bronze-gold guard (tsuba)
const tsuba = new THREE.Mesh(new THREE.CylinderGeometry(0.165, 0.165, 0.036, 24), goldMat);
tsuba.position.set(0, -0.08, 0);
tsuba.scale.set(1.1, 1, 0.82);
tsuba.castShadow = true;
swordTilt.add(tsuba);

// Indigo cord-wrapped handle (tsuka)
const handle = new THREE.Mesh(
  new THREE.CylinderGeometry(0.052, 0.046, 0.46, 14),
  new THREE.MeshStandardMaterial({ color: 0x1e3a8a, roughness: 0.72 })
);
handle.position.set(0, -0.32, 0);
swordTilt.add(handle);

// Decorative diamond wrap bands on handle
const wrapMat = new THREE.MeshStandardMaterial({ color: 0xfde68a, roughness: 0.4, metalness: 0.4 });
for (let i = 0; i < 5; i++) {
  const band = new THREE.Mesh(new THREE.TorusGeometry(0.051, 0.011, 6, 16), wrapMat);
  band.rotation.x = Math.PI / 2;
  band.position.set(0, -0.17 - i * 0.075, 0);
  swordTilt.add(band);
}

// Gold pommel cap
const pommel = new THREE.Mesh(new THREE.SphereGeometry(0.056, 14, 12), goldMat);
pommel.position.set(0, -0.56, 0);
swordTilt.add(pommel);

// Local anchors for trail ribbon & future slicing plane!
const bladeTipLocal = new THREE.Vector3(-0.008, 1.72, 0);
const bladeBaseLocal = new THREE.Vector3(0.0, 0.12, 0);

/* ============================================================================
   Dynamic Glowing Swing Trail Ribbon (follows actual sword tip & base in 3D!)
   ============================================================================ */
const TRAIL_SAMPLES = 26;
const trailPoints = []; // { tip: Vector3, base: Vector3, energy: number, age: number }
const trailPositions = new Float32Array((TRAIL_SAMPLES - 1) * 6 * 3);
const trailColors = new Float32Array((TRAIL_SAMPLES - 1) * 6 * 3);
const trailGeo = new THREE.BufferGeometry();
trailGeo.setAttribute('position', new THREE.BufferAttribute(trailPositions, 3));
trailGeo.setAttribute('color', new THREE.BufferAttribute(trailColors, 3));

const trailMat = new THREE.MeshBasicMaterial({
  vertexColors: true,
  transparent: true,
  opacity: 0.72,
  side: THREE.DoubleSide,
  depthWrite: false,
  blending: THREE.NormalBlending
});
const trailMesh = new THREE.Mesh(trailGeo, trailMat);
trailMesh.frustumCulled = false;
scene.add(trailMesh);

const _tipWorld = new THREE.Vector3();
const _baseWorld = new THREE.Vector3();
const _cHot = new THREE.Color(0x0284c7);
const _cCyan = new THREE.Color(0x38bdf8);
const _cGold = new THREE.Color(0xf97316);
const _cMix = new THREE.Color();

function updateSwordTrail(dt, swingIntensity) {
  swordRoot.updateMatrixWorld(true);
  swordTilt.localToWorld(_tipWorld.copy(bladeTipLocal));
  swordTilt.localToWorld(_baseWorld.copy(bladeBaseLocal));

  // Subdivide fast jumps so trail stays a silky-smooth continuous ribbon!
  if (trailPoints.length > 0) {
    const prev = trailPoints[0];
    const dist = prev.tip.distanceTo(_tipWorld);
    const steps = Math.min(4, Math.floor(dist / 0.38));
    for (let s = 1; s <= steps; s++) {
      const k = s / (steps + 1);
      trailPoints.unshift({
        tip: prev.tip.clone().lerp(_tipWorld, k),
        base: prev.base.clone().lerp(_baseWorld, k),
        energy: Math.min(1, swingIntensity)
      });
    }
  }

  trailPoints.unshift({
    tip: _tipWorld.clone(),
    base: _baseWorld.clone(),
    energy: Math.min(1, swingIntensity)
  });
  while (trailPoints.length > TRAIL_SAMPLES) trailPoints.pop();

  let ptr = 0;
  for (let i = 0; i < TRAIL_SAMPLES - 1; i++) {
    const a = trailPoints[i];
    const b = trailPoints[i + 1];
    if (!a || !b) {
      for (let k = 0; k < 18; k++) {
        trailPositions[ptr] = 0;
        trailColors[ptr] = 0;
        ptr++;
      }
      continue;
    }

    const fadeA = Math.pow(1 - i / TRAIL_SAMPLES, 1.35) * Math.max(0.14, a.energy);
    const fadeB = Math.pow(1 - (i + 1) / TRAIL_SAMPLES, 1.35) * Math.max(0.14, b.energy);
    const cA = a.energy > 0.62 ? _cMix.copy(_cGold) : _cMix.copy(_cCyan).lerp(_cHot, 0.25);
    const cB = b.energy > 0.62 ? _cGold : _cCyan;

    const verts = [a.base, a.tip, b.tip, a.base, b.tip, b.base];
    const cols = [
      [cA.r * 0.9, cA.g * 0.9, cA.b * 0.9], [cA.r, cA.g, cA.b], [cB.r, cB.g, cB.b],
      [cA.r * 0.9, cA.g * 0.9, cA.b * 0.9], [cB.r, cB.g, cB.b], [cB.r * 0.9, cB.g * 0.9, cB.b * 0.9]
    ];
    for (let v = 0; v < 6; v++) {
      const f = (v === 2 || v === 4 || v === 5) ? fadeB : fadeA;
      trailPositions[ptr] = verts[v].x;
      trailPositions[ptr + 1] = verts[v].y;
      trailPositions[ptr + 2] = verts[v].z;
      trailColors[ptr] = THREE.MathUtils.lerp(1.0, cols[v][0], f);
      trailColors[ptr + 1] = THREE.MathUtils.lerp(0.97, cols[v][1], f);
      trailColors[ptr + 2] = THREE.MathUtils.lerp(0.88, cols[v][2], f);
      ptr++;
    }
  }
  trailGeo.attributes.position.needsUpdate = true;
  trailGeo.attributes.color.needsUpdate = true;
  trailMat.opacity = Math.min(0.8, 0.08 + Math.min(1, swingIntensity) * 0.72);

  // Gleaming mirror-steel blade with subtle energy rim (never flat yellow!)
  steelMat.emissiveIntensity = 0.05 + Math.min(1, swingIntensity) * 0.28;
  steelMat.emissive.setHex(swingIntensity > 0.65 ? 0xf59e0b : 0x38bdf8);
}

/* ============================================================================
   Pure Quaternion Phone Motion & Wrist-Flick Detection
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
  yawDeg: 0,
  pitchDeg: 0,
  liveOffsetX: 0,
  liveOffsetY: 0,
  liveSwingEnergy: 0,
  swingHistory: [],
  lastSwingAt: 0,
  // Mouse test fallback
  mouseX: 0,
  mouseY: 0,
  prevMouseX: 0,
  prevMouseY: 0,
  prevMouseT: 0,
  mouseSpeed: 0
};

const _euler = new THREE.Euler();
const _q1 = new THREE.Quaternion(-Math.sqrt(0.5), 0, 0, Math.sqrt(0.5)); // -90 deg X
const _qScreen = new THREE.Quaternion();
const _zee = new THREE.Vector3(0, 0, 1);
const _yAxis = new THREE.Vector3(0, 1, 0);
const _swordFwd = new THREE.Vector3(0, 0, -1);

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

function recenterSword() {
  if (phone.hasOrientation) {
    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(phone.rawQuat);
    const yaw = Math.atan2(-forward.x, -forward.z);
    phone.yawRefInv.setFromAxisAngle(_yAxis, -yaw);
    const noYaw = phone.yawRefInv.clone().multiply(phone.rawQuat);
    phone.gripRefInv.copy(noYaw).invert();
  } else {
    phone.mouseX = 0;
    phone.mouseY = 0;
  }
  showCallout('Sword Recentered', 'Tilt smoothly & flick your wrist!', 1200);
}

let calloutTimer = null;
function showCallout(main, sub = '', ms = 1400) {
  calloutMainEl.textContent = main;
  calloutSubEl.textContent = sub;
  calloutEl.hidden = false;
  if (calloutTimer) clearTimeout(calloutTimer);
  if (ms > 0) {
    calloutTimer = setTimeout(() => { calloutEl.hidden = true; }, ms);
  }
}

let swingBadgeTimer = null;
function triggerSwingFeedback(energy) {
  swingBadgeEl.textContent = energy > 0.72 ? 'FAST SLASH!' : 'SWING!';
  swingBadgeEl.hidden = false;
  sound.whoosh(Math.min(1, energy));
  sendToPhone({ type: 'hit', intensity: Math.min(1, energy * 0.75) });
  if (swingBadgeTimer) clearTimeout(swingBadgeTimer);
  swingBadgeTimer = setTimeout(() => { swingBadgeEl.hidden = true; }, 320);
}

function processMotionSample(pkt) {
  const now = performance.now();
  phone.packetsThisSec += 1;

  if (typeof pkt.b === 'number' && typeof pkt.g === 'number') {
    deviceAnglesToQuat(pkt.a || 0, pkt.b, pkt.g, pkt.so || 0, phone.rawQuat);
    if (!phone.hasOrientation) {
      phone.hasOrientation = true;
      recenterSword();
    }
    // Pure quaternion recenter — NO Euler round-trip or gimbal flipping!
    phone.targetQuat.copy(phone.yawRefInv).multiply(phone.rawQuat).multiply(phone.gripRefInv).normalize();

    _swordFwd.set(0, 1, 0).applyQuaternion(phone.targetQuat);
    phone.yawDeg = Math.round(THREE.MathUtils.radToDeg(Math.atan2(_swordFwd.x, _swordFwd.y)));
    phone.pitchDeg = Math.round(THREE.MathUtils.radToDeg(Math.asin(THREE.MathUtils.clamp(-_swordFwd.z, -1, 1))));

    // Gentle sword lateral/vertical shift following wrist tilt so the blade sweeps across the courtyard
    const offX = THREE.MathUtils.clamp(_swordFwd.x * 2.1, -1.9, 1.9);
    const offY = THREE.MathUtils.clamp((_swordFwd.y - 0.85) * 0.75 - _swordFwd.z * 0.35, -0.55, 0.75);
    phone.liveOffsetX = THREE.MathUtils.lerp(phone.liveOffsetX, offX, 0.5);
    phone.liveOffsetY = THREE.MathUtils.lerp(phone.liveOffsetY, offY, 0.45);
  }

  // Detect fast swings & quick wrist flicks (both linear accel AND gyro rate)
  const ax = pkt.ax || 0, ay = pkt.ay || 0, az = pkt.az || 0;
  const rx = pkt.rx || 0, ry = pkt.ry || 0, rz = pkt.rz || 0;
  const linMag = Math.hypot(ax, ay, az);
  const rotMag = Math.hypot(rx, ry, rz);
  const energy = THREE.MathUtils.clamp(Math.max(linMag / 16, rotMag / 390), 0, 1.4);

  phone.swingHistory.push({ t: now, energy });
  while (phone.swingHistory.length && now - phone.swingHistory[0].t > 240) {
    phone.swingHistory.shift();
  }
  phone.liveSwingEnergy = Math.max(energy, phone.liveSwingEnergy * 0.86);

  if (energy > 0.28 && now - phone.lastSwingAt > 240) {
    phone.lastSwingAt = now;
    triggerSwingFeedback(energy);
  }
}

setInterval(() => {
  phone.hz = phone.packetsThisSec;
  phone.packetsThisSec = 0;
  sensorHzEl.textContent = `${phone.connected ? phone.hz : 0} Hz`;
}, 1000);

/* ── Mouse Fallback (for quick laptop preview) ── */
function setMouseMode(enabled) {
  phone.useMouse = enabled;
  btnMouse.classList.toggle('active', enabled);
  btnMouse.textContent = enabled ? 'Mouse On' : 'Use Mouse';
  inputModeLabel.textContent = enabled ? 'Mouse' : (phone.connected ? 'Phone Sword' : 'Phone / Mouse');
}

btnMouse.addEventListener('click', () => {
  setMouseMode(!phone.useMouse);
  if (phone.useMouse) {
    showCallout('Mouse Test Mode', 'Move fast to sweep the sword & see the glowing trail!', 1800);
  }
});

window.addEventListener('mousemove', (e) => {
  if (!phone.useMouse && phone.connected) return;
  const nx = (e.clientX / window.innerWidth) * 2 - 1;
  const ny = (e.clientY / window.innerHeight) * 2 - 1;
  const now = performance.now();
  const dt = Math.max(8, now - phone.prevMouseT) / 1000;
  const spd = Math.hypot(nx - phone.prevMouseX, ny - phone.prevMouseY) / dt;
  phone.prevMouseX = nx;
  phone.prevMouseY = ny;
  phone.prevMouseT = now;
  phone.mouseX = nx;
  phone.mouseY = ny;
  phone.mouseSpeed = THREE.MathUtils.clamp(spd * 0.34, 0, 1.3);

  if (phone.useMouse) {
    const euler = new THREE.Euler(-ny * 0.65, 0, -nx * 0.95, 'YXZ');
    phone.targetQuat.setFromEuler(euler);
    phone.liveOffsetX = nx * 1.95;
    phone.liveOffsetY = -ny * 0.95 + 0.25;
    phone.yawDeg = Math.round(nx * 55);
    phone.pitchDeg = Math.round(-ny * 35);
    phone.liveSwingEnergy = Math.max(phone.liveSwingEnergy, phone.mouseSpeed);
    if (phone.mouseSpeed > 0.55 && now - phone.lastSwingAt > 260) {
      phone.lastSwingAt = now;
      triggerSwingFeedback(phone.mouseSpeed);
    }
  }
});

/* ============================================================================
   QR Pairing — Reused Same-Origin /tt-signal + Auto HTTPS Relay + PeerJS Fallback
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

function generateRoomId() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 4; i++) out += chars[Math.floor(Math.random() * chars.length)];
  return `SW-${out}`;
}

function buildControllerUrl(roomId) {
  const path = window.location.pathname;
  let baseDir = path.endsWith('/') ? path : (path.endsWith('.html') ? path.slice(0, path.lastIndexOf('/') + 1) : `${path}/`);
  return `${window.location.origin}${baseDir}controller/?room=${encodeURIComponent(roomId)}`;
}

function renderQrCode(url) {
  qrcodeEl.innerHTML = '';
  if (typeof window.QRCode === 'function') {
    new window.QRCode(qrcodeEl, {
      text: url,
      width: 196,
      height: 196,
      colorDark: '#7c2d12',
      colorLight: '#ffffff',
      correctLevel: window.QRCode.CorrectLevel.M
    });
  }
}

function setConnUI(status, text) {
  connectionPill.dataset.state = status;
  connectionText.textContent = text;
  if (status === 'connected') {
    qrFooterStatus.classList.add('connected');
    qrFooterStatus.textContent = 'Phone sword connected! Tap Start & Recenter on your phone.';
    inputModeLabel.textContent = phone.useMouse ? 'Mouse' : 'Phone Sword';
  } else if (status === 'error') {
    qrFooterStatus.classList.remove('connected');
    qrFooterStatus.textContent = text;
  } else {
    qrFooterStatus.classList.remove('connected');
    qrFooterStatus.textContent = 'Waiting for phone sword to pair…';
    inputModeLabel.textContent = phone.useMouse ? 'Mouse' : 'Phone / Mouse';
  }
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

function handlePhoneMessage(data) {
  if (!data || typeof data !== 'object') return;
  if (data.type === 'm') processMotionSample(data);
  else if (data.type === 'recenter') recenterSword();
  else if (data.type === 'sensor_ready') showCallout('Sensors Live!', 'Tilt smoothly & flick your wrist!', 1600);
}

function onPhoneConnected(viaRelay = false) {
  phone.connected = true;
  phone.hasOrientation = false;
  relayMode = viaRelay;
  setMouseMode(false);
  setConnUI('connected', viaRelay ? `Sword Connected (${currentRoomId} · Relay)` : `Sword Connected (${currentRoomId})`);
  sendToPhone({ type: 'welcome', roomId: currentRoomId });
  showCallout(viaRelay ? 'Sword Connected (Relay)!' : 'Phone Sword Connected!', 'Tap Start & Recenter on your phone', 2000);
  setTimeout(() => { if (phone.connected) qrPanel.classList.add('hidden'); }, 800);
}

function waitForIceComplete(pc, timeoutMs = 950) {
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
    const onChange = () => { if (pc.iceGatheringState === 'complete') finish(); };
    const t = setTimeout(finish, timeoutMs);
    pc.addEventListener('icegatheringstatechange', onChange);
  });
}

function teardown() {
  if (signalPollTimer) { clearInterval(signalPollTimer); signalPollTimer = null; }
  if (relayPollTimer) { clearInterval(relayPollTimer); relayPollTimer = null; }
  relayMode = false;
  lastRelaySeq = 0;
  if (nativeDc) { try { nativeDc.close(); } catch {} nativeDc = null; }
  if (nativePc) { try { nativePc.close(); } catch {} nativePc = null; }
  if (dataConn) { try { dataConn.close(); } catch {} dataConn = null; }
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
      const r = await fetch(`/tt-signal?room=${encodeURIComponent(roomId)}&mode=relay`, { cache: 'no-store' });
      if (!r.ok) return;
      const data = await r.json();
      if (!data || !data.ok) return;
      if (data.sample && data.sample.seq !== lastRelaySeq) {
        lastRelaySeq = data.sample.seq;
        processMotionSample(data.sample);
      }
      if (Array.isArray(data.events)) data.events.forEach(handlePhoneMessage);
    } catch {} finally {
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
  setConnUI('waiting', `Creating room • ${roomId}`);
  const pc = new RTCPeerConnection(ICE_CONFIG);
  nativePc = pc;
  const dc = pc.createDataChannel('blade-sword', { ordered: true });
  nativeDc = dc;
  let answerApplied = false;
  let roomSeq = 0;

  dc.addEventListener('open', () => {
    if (nativeDc !== dc) return;
    if (signalPollTimer) { clearInterval(signalPollTimer); signalPollTimer = null; }
    onPhoneConnected(false);
  });
  dc.addEventListener('message', (ev) => {
    try { handlePhoneMessage(JSON.parse(ev.data)); } catch {}
  });
  dc.addEventListener('close', () => {
    if (nativeDc !== dc) return;
    phone.connected = false;
    setConnUI('waiting', `Sword disconnected • ${roomId}`);
    startCfSignalRoom(roomId);
  });

  try {
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    await waitForIceComplete(pc, 950);
    const res = await fetch('/tt-signal', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'host', room: roomId, offer: pc.localDescription })
    });
    const saved = await res.json();
    if (!res.ok || !saved.ok) throw new Error('signal error');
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
      if (data.relay_active) {
        startHostRelayLoop(roomId);
        return;
      }
      if (data.answer && !answerApplied) {
        answerApplied = true;
        setConnUI('waiting', `Linking phone… (${roomId})`);
        await pc.setRemoteDescription(data.answer);
      }
    } catch {}
  }, 550);
}

function startPeerJsRoom(roomId) {
  if (typeof window.Peer !== 'function') {
    setConnUI('error', 'Pairing unavailable');
    return;
  }
  const peerId = `${PEER_PREFIX}${roomId}`;
  peer = new window.Peer(peerId);
  peer.on('open', () => setConnUI('waiting', `Waiting • ${roomId}`));
  peer.on('connection', (conn) => {
    if (dataConn && dataConn !== conn) { try { dataConn.close(); } catch {} }
    dataConn = conn;
    conn.on('open', () => onPhoneConnected(false));
    conn.on('data', handlePhoneMessage);
    conn.on('close', () => {
      if (dataConn === conn) {
        dataConn = null;
        phone.connected = false;
        setConnUI('waiting', `Sword disconnected • ${roomId}`);
      }
    });
  });
  peer.on('error', (err) => {
    if (err && err.type === 'unavailable-id') initRoom(generateRoomId());
    else setConnUI('error', `WebRTC: ${err ? err.type : 'error'}`);
  });
}

async function initRoom(roomId) {
  teardown();
  phone.connected = false;
  phone.hasOrientation = false;
  currentRoomId = roomId || generateRoomId();
  const url = buildControllerUrl(currentRoomId);
  roomCodeEl.textContent = currentRoomId;
  controllerUrlInput.value = url;
  renderQrCode(url);
  setConnUI('waiting', `Room ${currentRoomId} • Ready…`);

  if (await detectCfSignal()) startCfSignalRoom(currentRoomId);
  else startPeerJsRoom(currentRoomId);
}

/* ── UI Events ── */
btnPair.addEventListener('click', () => qrPanel.classList.toggle('hidden'));
btnCloseQr.addEventListener('click', () => qrPanel.classList.add('hidden'));
btnNewRoom.addEventListener('click', () => initRoom(generateRoomId()));
btnRecenter.addEventListener('click', recenterSword);
btnCopyUrl.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(controllerUrlInput.value);
    btnCopyUrl.textContent = 'Copied!';
    setTimeout(() => { btnCopyUrl.textContent = 'Copy'; }, 1200);
  } catch {}
});
window.addEventListener('keydown', (e) => {
  if (e.code === 'KeyR') recenterSword();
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

function animate(now) {
  requestAnimationFrame(animate);
  const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
  lastTime = now;

  // Drift cherry blossom petals
  for (let i = 0; i < petals.length; i++) {
    const p = petals[i];
    p.mesh.position.y -= p.vy * dt;
    p.mesh.position.x += (p.vx + Math.sin(now * 0.0012 + i) * 0.14) * dt;
    p.mesh.rotation.z += p.spin * dt;
    p.mesh.rotation.x += p.spin * 0.6 * dt;
    if (p.mesh.position.y < -1.7) {
      p.mesh.position.y = 4.5 + Math.random() * 1.2;
      p.mesh.position.x = (Math.random() - 0.5) * 11;
    }
  }

  // Smoothly sweep sword position and adaptive-slerp pure quaternion rotation!
  swordRoot.position.x = THREE.MathUtils.lerp(swordRoot.position.x, phone.liveOffsetX, Math.min(1, dt * 16));
  swordRoot.position.y = THREE.MathUtils.lerp(swordRoot.position.y, 0.58 + phone.liveOffsetY, Math.min(1, dt * 16));

  const qAngle = swordTilt.quaternion.angleTo(phone.targetQuat);
  const slerpRate = qAngle > 0.22 ? 36 : 16;
  swordTilt.quaternion.slerp(phone.targetQuat, Math.min(1, dt * slerpRate));

  updateSwordTrail(dt, phone.liveSwingEnergy);

  // Decay telemetry
  phone.liveSwingEnergy *= Math.pow(0.06, dt);
  phone.mouseSpeed *= Math.pow(0.04, dt);
  tiltReadoutEl.textContent = `${phone.yawDeg}° / ${phone.pitchDeg}°`;
  swingBarFillEl.style.width = `${Math.round(Math.min(1, phone.liveSwingEnergy) * 100)}%`;

  renderer.render(scene, camera);
}

initRoom(generateRoomId());
requestAnimationFrame(animate);
