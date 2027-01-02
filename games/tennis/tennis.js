import * as THREE from 'three';

/* ============================================================================
   Grand Lawn Tennis — 3D Grass Stadium, 2 Human Players & Live EN/NE Commentary
   Shares the proven low-latency WebRTC + Metered TURN controller (/games/controller).
   ============================================================================ */
const COURT_W = 8.23;      // singles width (scaled cleanly)
const COURT_HALF_W = COURT_W / 2;
const COURT_L = 18.0;      // playable length (compact for crisp thrilling rallies)
const COURT_HALF_L = COURT_L / 2;
const NET_H = 0.92;
const BALL_R = 0.14;       // readable bright optic-yellow tennis ball
const GRAVITY = -16.5;
const PLAYER_Z = COURT_HALF_L + 0.55;
const CPU_Z = -(COURT_HALF_L + 0.55);
const GAMES_TO_WIN = 4;
const LANG_KEY = 'games_lang';

const DIFF = {
  easy: { speed: 5.4, returnSpd: 13.5, err: 0.16, spread: 2.3 },
  medium: { speed: 7.4, returnSpd: 16.5, err: 0.08, spread: 3.1 },
  hard: { speed: 9.6, returnSpd: 19.5, err: 0.03, spread: 3.6 }
};

/* ── Live Bilingual Commentary Bank (EN + नेपाली) ── */
const COMM = {
  welcome: {
    en: ['Welcome to Centre Court! Packed grass stadium today!', 'Good afternoon from Grand Lawn Tennis — ready for first serve!'],
    ne: ['सेन्टर कोर्टमा हार्दिक स्वागत छ! स्टेडियम दर्शकले भरिएको छ!', 'ग्रान्ड लन टेनिसमा स्वागत छ — पहिलो सर्भिसको तयारी!']
  },
  servePlayer: {
    en: ['Your turn to serve! Swing the racket or tap Serve.', 'Silence falls over the crowd — stepping up to serve.'],
    ne: ['तपाईंको सर्भिस पालो! र‍्याकेट स्विङ गर्नुहोस् वा Serve थिच्नुहोस्।', 'दर्शकहरू शान्त छन् — शानदार सर्भिसको अपेक्षा!']
  },
  serveCpu: {
    en: ['Opponent getting ready to serve…', 'Stay sharp on the baseline!'],
    ne: ['विपक्षी सर्भिसको तयारीमा छन्…', 'बेसलाइनमा तयार रहनुहोस्!']
  },
  ace: {
    en: ['Boom! Untouchable ACE!', 'Lightning serve right past the opponent!'],
    ne: ['उफ! अद्भुत एस! विपक्षीले छुनै पाएनन्!', 'बिजुली जस्तो तेज सर्भिस — सिधै एस!']
  },
  smash: {
    en: ['What a rocket forehand!', 'Thunderous strike off the strings!', 'Huge power! The crowd loves it!'],
    ne: ['के शानदार रकेट सट!', 'धमाकेदार फोरह्यान्ड प्रहार!', 'जबरदस्त पावर! दर्शकहरू उफ्रिए!']
  },
  rally: {
    en: ['Brilliant rally! Back and forth!', 'Unbelievable defense — the crowd is roaring!', 'What a thrilling exchange at Centre Court!'],
    ne: ['अविश्वसनीय र्‍याली! दुवै खेलाडी शानदार!', 'गजबको डिफेन्स — स्टेडियम गुन्जिरहेको छ!', 'अत्यन्त रोमाञ्चक खेल चलिरहेको छ!']
  },
  ptYou: {
    en: ['Brilliant winner! Point to you!', 'Clinical shot right into the corner!', 'Oh yes! The crowd erupts for that point!'],
    ne: ['शानदार विनर! पोइन्ट तपाईंलाई!', 'कुनामा सटिक प्रहार — गजब पोइन्ट!', 'वाह! दर्शकहरूले ताली बजाए!']
  },
  ptCpu: {
    en: ['Tough point — opponent takes it.', 'Sharp reply from across the net!', 'Reset and fight back on the next serve.'],
    ne: ['विपक्षीले राम्रो पोइन्ट जिते।', 'नेटपारिबाट सटिक जवाफ!', 'हिम्मत नहार्नुहोस् — अर्को पोइन्ट तपाईंको!']
  },
  net: {
    en: ['Clipped the tape — net fault!', 'Oh! Just into the net!'],
    ne: ['बल नेटमा अड्कियो — नेट फल्ट!', 'थोरैले नेटमा लाग्यो!']
  },
  deuce: {
    en: ['DEUCE! Pressure is sky-high!', 'All square at 40–40 — Deuce!'],
    ne: ['ड्युस! दबाब उच्च छ!', '४०–४० बराबर — अब ड्युस!']
  },
  gameYou: {
    en: ['GAME to YOU! Sensational tennis!', 'You take the game as the stadium cheers!'],
    ne: ['गेम तपाईंले जित्नुभयो! शानदार प्रदर्शन!', 'स्टेडियम तालीले गुन्जियो — गेम तपाईंको!']
  },
  gameCpu: {
    en: ['Game to the opponent. Keep pushing!', 'Opponent holds that game — your time next!'],
    ne: ['विपक्षीले यो गेम जिते। अर्को गेममा कमब्याक गरौं!']
  },
  win: {
    en: ['GAME, SET AND MATCH! You are the Champion!', 'Standing ovation at Centre Court — what a victory!'],
    ne: ['गेम, सेट र म्याच! तपाईं च्याम्पियन बन्नुभयो!', 'सेन्टर कोर्टमा भव्य स्वागत — शानदार जित!']
  },
  lose: {
    en: ['Match goes to the opponent. Great battle!', 'What a fight — hit Play Again for the rematch!'],
    ne: ['यो म्याच विपक्षीले जिते। शानदार प्रतिस्पर्धा!', 'फेरि खेल्न Play Again थिच्नुहोस्!']
  }
};

function pick(arr) { return arr[Math.floor(Math.random() * arr.length)]; }

/* ── DOM ── */
const container = document.getElementById('scene-container');
const connPill = document.getElementById('connection-pill');
const connText = document.getElementById('connection-text');
const gamesCpuEl = document.getElementById('games-cpu');
const gamesYouEl = document.getElementById('games-you');
const ptsCpuEl = document.getElementById('pts-cpu');
const ptsYouEl = document.getElementById('pts-you');
const srvCpuEl = document.getElementById('srv-cpu');
const srvYouEl = document.getElementById('srv-you');
const rallyValEl = document.getElementById('rally-val');
const setLblEl = document.getElementById('set-lbl');
const commTextEl = document.getElementById('commentary-text');
const calloutEl = document.getElementById('callout');

const langEnBtn = document.getElementById('lang-en');
const langNeBtn = document.getElementById('lang-ne');
const btnVoice = document.getElementById('btn-voice');
const voiceLabelEl = document.getElementById('voice-label');
const btnPair = document.getElementById('btn-pair');
const btnCloseQr = document.getElementById('btn-close-qr');
const qrPanel = document.getElementById('qr-panel');
const qrcodeEl = document.getElementById('qrcode');
const roomCodeEl = document.getElementById('room-code');
const btnNewRoom = document.getElementById('btn-new-room');
const urlInput = document.getElementById('controller-url-input');
const btnCopyUrl = document.getElementById('btn-copy-url');
const qrFooter = document.getElementById('qr-footer');

const btnMute = document.getElementById('btn-mute');
const iconSoundOn = document.getElementById('icon-sound-on');
const iconSoundOff = document.getElementById('icon-sound-off');

const fpsValEl = document.getElementById('fps-val');
const delayValEl = document.getElementById('delay-val');
const hzValEl = document.getElementById('hz-val');
const candValEl = document.getElementById('cand-val');
const swingFillEl = document.getElementById('swing-fill');

const diffSelect = document.getElementById('difficulty');
const btnServe = document.getElementById('btn-serve');
const btnRecenter = document.getElementById('btn-recenter');
const btnMouse = document.getElementById('btn-mouse');
const btnReset = document.getElementById('btn-reset');
const gameoverModal = document.getElementById('gameover-modal');
const goTitle = document.getElementById('go-title');
const goScore = document.getElementById('go-score');
const btnRematch = document.getElementById('btn-rematch');

/* ── Language & Live Voice Commentary ── */
let lang = localStorage.getItem(LANG_KEY) === 'ne' ? 'ne' : 'en';
let voiceOn = false;

function sayCommentary(key) {
  const entry = COMM[key];
  if (!entry) return;
  const line = pick(entry[lang] || entry.en);
  commTextEl.textContent = line;
  if (voiceOn && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(line);
      const voices = window.speechSynthesis.getVoices();
      const match = lang === 'ne'
        ? voices.find((v) => /ne|hi/i.test(v.lang))
        : voices.find((v) => /en-GB|en-US|en/i.test(v.lang));
      if (match) u.voice = match;
      u.lang = lang === 'ne' ? 'ne-NP' : 'en-GB';
      u.rate = 1.08;
      window.speechSynthesis.speak(u);
    } catch {}
  }
}

function applyLang(next) {
  lang = next === 'ne' ? 'ne' : 'en';
  localStorage.setItem(LANG_KEY, lang);
  document.documentElement.lang = lang;
  langEnBtn.classList.toggle('active', lang === 'en');
  langNeBtn.classList.toggle('active', lang === 'ne');
  document.querySelectorAll('[data-en]').forEach((el) => {
    el.textContent = el.getAttribute(lang === 'ne' ? 'data-ne' : 'data-en');
  });
  voiceLabelEl.textContent = voiceOn ? (lang === 'ne' ? '🎙 चालु' : '🎙 On') : (lang === 'ne' ? '🎙 बन्द' : '🎙 Off');
}

langEnBtn.addEventListener('click', () => { applyLang('en'); sayCommentary('welcome'); });
langNeBtn.addEventListener('click', () => { applyLang('ne'); sayCommentary('welcome'); });
btnVoice.addEventListener('click', () => {
  voiceOn = !voiceOn;
  applyLang(lang);
  if (voiceOn) sayCommentary('welcome');
});

/* ── Procedural Tennis Audio (Racket Thwack, Grass Bounce, Crowd Cheer) ── */
const sound = {
  ctx: null, noiseBuf: null, muted: false,
  ensure() {
    if (this.muted) return null;
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) {
        this.ctx = new AC();
        const len = Math.floor(this.ctx.sampleRate * 0.7);
        this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
        const ch = this.noiseBuf.getChannelData(0);
        for (let i = 0; i < len; i++) ch[i] = Math.random() * 2 - 1;
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    return this.ctx;
  },
  hit(power01 = 0.6) {
    const ctx = this.ensure(); if (!ctx) return;
    const t = ctx.currentTime;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'triangle';
    o.frequency.setValueAtTime(190 + power01 * 110, t);
    o.frequency.exponentialRampToValueAtTime(75, t + 0.085);
    g.gain.setValueAtTime(0.24 + power01 * 0.2, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.1);
    o.connect(g).connect(ctx.destination); o.start(t); o.stop(t + 0.11);
    if (this.noiseBuf) {
      const n = ctx.createBufferSource(); n.buffer = this.noiseBuf;
      const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.setValueAtTime(1200 + power01 * 900, t);
      const ng = ctx.createGain(); ng.gain.setValueAtTime(0.09 + power01 * 0.12, t);
      ng.gain.exponentialRampToValueAtTime(0.001, t + 0.055);
      n.connect(f).connect(ng).connect(ctx.destination); n.start(t); n.stop(t + 0.06);
    }
  },
  bounce() {
    const ctx = this.ensure(); if (!ctx) return;
    const t = ctx.currentTime;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(290, t);
    o.frequency.exponentialRampToValueAtTime(115, t + 0.06);
    g.gain.setValueAtTime(0.11, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.07);
    o.connect(g).connect(ctx.destination); o.start(t); o.stop(t + 0.075);
  },
  crowdCheer(big = false) {
    const ctx = this.ensure(); if (!ctx || !this.noiseBuf) return;
    const t = ctx.currentTime;
    const n = ctx.createBufferSource(); n.buffer = this.noiseBuf;
    const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.setValueAtTime(900, t); f.Q.setValueAtTime(0.65, t);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(big ? 0.12 : 0.065, t + 0.12);
    g.gain.exponentialRampToValueAtTime(0.001, t + (big ? 0.68 : 0.45));
    n.connect(f).connect(g).connect(ctx.destination); n.start(t); n.stop(t + 0.7);
  }
};
window.addEventListener('pointerdown', () => sound.ensure(), { once: true });
btnMute.addEventListener('click', () => {
  sound.muted = !sound.muted;
  iconSoundOn.hidden = sound.muted; iconSoundOff.hidden = !sound.muted;
});

/* ============================================================================
   High-FPS 3D Grand Slam Grass Stadium (No shadowMap pass => 144 FPS!)
   ============================================================================ */
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x38bdf8);
scene.fog = new THREE.Fog(0x7dd3fc, 28, 70);

const camera = new THREE.PerspectiveCamera(48, window.innerWidth / window.innerHeight, 0.1, 100);
camera.position.set(0, 4.4, COURT_HALF_L + 6.4);
camera.lookAt(0, 0.8, -1.6);

const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
container.appendChild(renderer.domElement);

scene.add(new THREE.HemisphereLight(0xf0f9ff, 0x166534, 1.25));
const sun = new THREE.DirectionalLight(0xfffbeb, 1.55);
sun.position.set(8, 18, 12);
scene.add(sun);

// Outer emerald apron
const apron = new THREE.Mesh(
  new THREE.PlaneGeometry(42, 46),
  new THREE.MeshStandardMaterial({ color: 0x14532d, roughness: 0.92 })
);
apron.rotation.x = -Math.PI / 2;
apron.position.y = -0.02;
scene.add(apron);

// Mowed striped grass court texture with crisp white lines
function createGrassCourtTex() {
  const c = document.createElement('canvas');
  c.width = 1024; c.height = 1792;
  const ctx = c.getContext('2d');
  // Alternating Wimbledon lawn stripes
  for (let i = 0; i < 16; i++) {
    ctx.fillStyle = i % 2 === 0 ? '#1f8a3d' : '#259e48';
    ctx.fillRect(0, (i * 1792) / 16, 1024, 1792 / 16 + 1);
  }
  // Crisp white court lines
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 18;
  ctx.strokeRect(20, 20, 984, 1752); // outer doubles/play boundary
  // Service lines
  ctx.lineWidth = 14;
  ctx.beginPath();
  ctx.moveTo(20, 460); ctx.lineTo(1004, 460);
  ctx.moveTo(20, 1332); ctx.lineTo(1004, 1332);
  ctx.moveTo(512, 460); ctx.lineTo(512, 1332);
  // Center marks
  ctx.moveTo(512, 20); ctx.lineTo(512, 65);
  ctx.moveTo(512, 1727); ctx.lineTo(512, 1772);
  ctx.stroke();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const courtMesh = new THREE.Mesh(
  new THREE.PlaneGeometry(COURT_W, COURT_L),
  new THREE.MeshStandardMaterial({ map: createGrassCourtTex(), roughness: 0.85 })
);
courtMesh.rotation.x = -Math.PI / 2;
scene.add(courtMesh);

// Tennis Net & Posts
function createNetTex() {
  const c = document.createElement('canvas'); c.width = 256; c.height = 64;
  const ctx = c.getContext('2d');
  ctx.strokeStyle = 'rgba(255,255,255,0.68)'; ctx.lineWidth = 2;
  for (let x = 0; x < 256; x += 8) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, 64); ctx.stroke(); }
  for (let y = 0; y < 64; y += 8) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(256, y); ctx.stroke(); }
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, 256, 8);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = THREE.RepeatWrapping; t.repeat.set(8, 1);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
const netMesh = new THREE.Mesh(
  new THREE.PlaneGeometry(COURT_W + 1.4, NET_H),
  new THREE.MeshBasicMaterial({ map: createNetTex(), transparent: true, side: THREE.DoubleSide })
);
netMesh.position.set(0, NET_H / 2, 0);
scene.add(netMesh);
const postMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.4, metalness: 0.6 });
[-(COURT_HALF_W + 0.7), COURT_HALF_W + 0.7].forEach((px) => {
  const p = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, NET_H + 0.14, 10), postMat);
  p.position.set(px, (NET_H + 0.14) / 2, 0);
  scene.add(p);
});

// Elevated Umpire Chair (left side of net)
const umpChair = new THREE.Group();
const umpMat = new THREE.MeshStandardMaterial({ color: 0x0b3d24, roughness: 0.6 });
const uSeat = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.12, 0.7), umpMat); uSeat.position.y = 2.0;
const uBack = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.65, 0.7), umpMat); uBack.position.set(-0.3, 2.35, 0);
umpChair.add(uSeat, uBack);
[[-0.3, -0.3], [0.3, -0.3], [-0.3, 0.3], [0.3, 0.3]].forEach(([x, z]) => {
  const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 2.0, 6), postMat);
  leg.position.set(x, 1.0, z); umpChair.add(leg);
});
umpChair.position.set(-COURT_HALF_W - 1.7, 0, 0);
scene.add(umpChair);

// Stadium Walls + Tiered Grandstands
const wallMat = new THREE.MeshStandardMaterial({ color: 0x0b3d24, roughness: 0.7 });
const backWall = new THREE.Mesh(new THREE.BoxGeometry(24, 1.6, 0.4), wallMat);
backWall.position.set(0, 0.8, -COURT_HALF_L - 4.2); scene.add(backWall);
[-1, 1].forEach((side) => {
  const sw = new THREE.Mesh(new THREE.BoxGeometry(0.4, 1.6, 30), wallMat);
  sw.position.set(side * 11.8, 0.8, -1); scene.add(sw);
});

// Tiered concrete bleachers (far, left, right)
const standMat = new THREE.MeshStandardMaterial({ color: 0x164e32, roughness: 0.8 });
const crowdSpots = [];
for (let tier = 0; tier < 4; tier++) {
  const y = 1.6 + tier * 0.9;
  const stepZ = -COURT_HALF_L - 5.2 - tier * 1.1;
  const bBack = new THREE.Mesh(new THREE.BoxGeometry(26, 0.9, 1.1), standMat);
  bBack.position.set(0, y, stepZ); scene.add(bBack);
  for (let x = -11; x <= 11; x += 1.0) crowdSpots.push({ x, y: y + 0.72, z: stepZ, phase: Math.random() * 6.28 });

  [-1, 1].forEach((side) => {
    const sx = side * (12.8 + tier * 1.1);
    const bSide = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.9, 28), standMat);
    bSide.position.set(sx, y, -1); scene.add(bSide);
    for (let z = -12; z <= 9; z += 1.35) crowdSpots.push({ x: sx, y: y + 0.72, z, phase: Math.random() * 6.28 });
  });
}

// Single-draw-call InstancedMesh Animated Stadium Crowd!
const fanGeo = new THREE.CylinderGeometry(0.18, 0.24, 0.62, 7);
const fanMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
const crowdMesh = new THREE.InstancedMesh(fanGeo, fanMat, crowdSpots.length);
const palette = [0xf8fafc, 0xfacc15, 0xff4d6d, 0x38bdf8, 0xff8a3d, 0xb6f23c, 0xfda4af, 0xa78bfa];
const _dummy = new THREE.Object3D();
const _tmpCol = new THREE.Color();
crowdSpots.forEach((sp, i) => {
  _dummy.position.set(sp.x, sp.y, sp.z);
  _dummy.updateMatrix();
  crowdMesh.setMatrixAt(i, _dummy.matrix);
  _tmpCol.setHex(palette[i % palette.length]);
  crowdMesh.setColorAt(i, _tmpCol);
});
crowdMesh.instanceMatrix.needsUpdate = true;
if (crowdMesh.instanceColor) crowdMesh.instanceColor.needsUpdate = true;
scene.add(crowdMesh);
let crowdCheerTimer = 0;

/* ── Articulated 3D Tennis Racket & Human Players ── */
function createRacket(frameHex = 0xfacc15) {
  const g = new THREE.Group();
  const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.052, 0.42, 8), new THREE.MeshStandardMaterial({ color: 0x1e293b }));
  handle.position.y = 0.21; g.add(handle);
  const throat = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.26, 0.04), new THREE.MeshStandardMaterial({ color: frameHex }));
  throat.position.y = 0.50; g.add(throat);
  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.28, 0.032, 8, 22), new THREE.MeshStandardMaterial({ color: frameHex, metalness: 0.4, roughness: 0.35 }));
  rim.scale.set(0.86, 1.16, 1); rim.position.y = 0.90; g.add(rim);
  const strings = new THREE.Mesh(
    new THREE.CircleGeometry(0.26, 16),
    new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.34, side: THREE.DoubleSide })
  );
  strings.scale.set(0.86, 1.16, 1); strings.position.y = 0.90; g.add(strings);
  return g;
}

function createHumanPlayer(kitHex, accentHex, transparentTorso = false) {
  const root = new THREE.Group();
  const skin = new THREE.MeshStandardMaterial({ color: 0xe3b18d, roughness: 0.65 });
  const kit = new THREE.MeshStandardMaterial({ color: kitHex, roughness: 0.5, transparent: transparentTorso, opacity: transparentTorso ? 0.52 : 1 });
  const acc = new THREE.MeshStandardMaterial({ color: accentHex, roughness: 0.45 });
  const hair = new THREE.MeshStandardMaterial({ color: 0x1e1b24, roughness: 0.85 });

  // Legs
  const legL = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.085, 0.95, 8), skin);
  legL.position.set(-0.18, 0.48, 0);
  const legR = legL.clone(); legR.position.x = 0.18;
  root.add(legL, legR);

  const torso = new THREE.Group();
  torso.position.set(0, 1.0, 0);
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.72, 0.32), kit);
  body.position.y = 0.36; torso.add(body);
  const band = new THREE.Mesh(new THREE.BoxGeometry(0.64, 0.11, 0.34), acc);
  band.position.y = 0.56; torso.add(band);

  const head = new THREE.Group(); head.position.set(0, 0.84, 0);
  const skull = new THREE.Mesh(new THREE.SphereGeometry(0.21, 14, 12), skin); skull.position.y = 0.2; head.add(skull);
  const hairCap = new THREE.Mesh(new THREE.SphereGeometry(0.22, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.55), hair); hairCap.position.set(0, 0.22, -0.02); head.add(hairCap);
  const hb = new THREE.Mesh(new THREE.TorusGeometry(0.21, 0.026, 6, 18), acc); hb.rotation.x = Math.PI / 2 - 0.12; hb.position.y = 0.27; head.add(hb);
  torso.add(head);

  const armL = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.06, 0.65, 8), skin);
  armL.position.set(-0.42, 0.34, 0.08); torso.add(armL);

  const shoulderR = new THREE.Group();
  shoulderR.position.set(0.42, 0.62, 0);
  const armR = new THREE.Mesh(new THREE.CylinderGeometry(0.078, 0.062, 0.60, 8), skin);
  armR.position.y = -0.30; shoulderR.add(armR);
  const racketPivot = new THREE.Group();
  racketPivot.position.set(0, -0.58, 0.18);
  const racket = createRacket(accentHex);
  racket.rotation.x = -0.9;
  racketPivot.add(racket);
  shoulderR.add(racketPivot);
  torso.add(shoulderR);

  root.add(torso);
  return { root, torso, head, legL, legR, armL, shoulderR, racketPivot };
}

// Far CPU Opponent & Near Player Avatar
const cpu = createHumanPlayer(0xffffff, 0x10b981, false);
cpu.root.position.set(0, 0, CPU_Z);
scene.add(cpu.root);

const you = createHumanPlayer(0xffffff, 0xfacc15, true);
you.root.position.set(0, 0, PLAYER_Z);
you.root.rotation.y = Math.PI; // facing forward toward opponent
scene.add(you.root);

// Optic-yellow tennis ball + ground shadow disc (no expensive shadowMap!)
const ballMesh = new THREE.Mesh(
  new THREE.SphereGeometry(BALL_R, 14, 12),
  new THREE.MeshBasicMaterial({ color: 0xeaff2b })
);
scene.add(ballMesh);
const ballShadow = new THREE.Mesh(
  new THREE.CircleGeometry(0.24, 14),
  new THREE.MeshBasicMaterial({ color: 0x052e16, transparent: true, opacity: 0.45, depthWrite: false })
);
ballShadow.rotation.x = -Math.PI / 2;
ballShadow.position.y = 0.02;
scene.add(ballShadow);

/* ── Game State & Real Tennis Scoring ── */
const PTS_LABEL = ['0', '15', '30', '40'];
const ball = { pos: new THREE.Vector3(0, 1.3, PLAYER_Z - 0.6), vel: new THREE.Vector3() };
const match = {
  phase: 'serve_you', // 'serve_you' | 'serve_cpu' | 'rally' | 'pause' | 'over'
  server: 'you',
  ptsYou: 0, ptsCpu: 0,
  gamesYou: 0, gamesCpu: 0,
  rally: 0,
  lastHitter: null,
  bouncedOpp: false,
  timer: 0,
  cooldown: 0,
  youSwing: 0,
  cpuSwing: 0,
  diff: 'medium'
};

function formatPts(a, b) {
  if (a >= 3 && b >= 3) {
    if (a === b) return ['40', '40'];
    return a > b ? ['AD', '40'] : ['40', 'AD'];
  }
  return [PTS_LABEL[Math.min(3, a)], PTS_LABEL[Math.min(3, b)]];
}

function updateScoreUI() {
  const [py, pc] = formatPts(match.ptsYou, match.ptsCpu);
  ptsYouEl.textContent = py; ptsCpuEl.textContent = pc;
  gamesYouEl.textContent = String(match.gamesYou); gamesCpuEl.textContent = String(match.gamesCpu);
  rallyValEl.textContent = `RALLY ${match.rally}`;
  srvYouEl.classList.toggle('active', match.server === 'you');
  srvCpuEl.classList.toggle('active', match.server === 'cpu');
  sendToPhone({ type: 'score', scoreText: `${match.gamesYou}-${match.gamesCpu} (${py}-${pc})` });
}

let calloutTimer = null;
function showCallout(txt, ms = 1100) {
  calloutEl.textContent = txt; calloutEl.hidden = false;
  if (calloutTimer) clearTimeout(calloutTimer);
  calloutTimer = setTimeout(() => { calloutEl.hidden = true; }, ms);
}

function prepareServe(server) {
  match.server = server;
  match.phase = server === 'you' ? 'serve_you' : 'serve_cpu';
  match.rally = 0; match.bouncedOpp = false; match.lastHitter = null;
  match.timer = server === 'cpu' ? 1.1 : 0;
  ball.vel.set(0, 0, 0);
  sayCommentary(server === 'you' ? 'servePlayer' : 'serveCpu');
  updateScoreUI();
}

function awardPoint(winner, reasonKey = '') {
  if (match.phase === 'pause' || match.phase === 'over') return;
  if (winner === 'you') { match.ptsYou++; sound.crowdCheer(match.rally >= 4); }
  else match.ptsCpu++;
  crowdCheerTimer = winner === 'you' ? 1.4 : 0.6;

  // Check game win
  if (match.ptsYou >= 4 && match.ptsYou - match.ptsCpu >= 2) {
    match.gamesYou++; match.ptsYou = 0; match.ptsCpu = 0;
    sound.crowdCheer(true);
    sayCommentary(match.gamesYou >= GAMES_TO_WIN ? 'win' : 'gameYou');
    showCallout(lang === 'ne' ? 'गेम तपाईंको!' : 'GAME YOU!', 1300);
    if (match.gamesYou >= GAMES_TO_WIN) {
      match.phase = 'over';
      goTitle.textContent = lang === 'ne' ? 'तपाईं च्याम्पियन!' : 'Game, Set & Match!';
      goScore.textContent = `${match.gamesYou} — ${match.gamesCpu}`;
      gameoverModal.hidden = false;
      updateScoreUI();
      return;
    }
    match.server = match.server === 'you' ? 'cpu' : 'you';
  } else if (match.ptsCpu >= 4 && match.ptsCpu - match.ptsYou >= 2) {
    match.gamesCpu++; match.ptsYou = 0; match.ptsCpu = 0;
    sayCommentary(match.gamesCpu >= GAMES_TO_WIN ? 'lose' : 'gameCpu');
    showCallout(lang === 'ne' ? 'गेम विपक्षीलाई' : 'GAME CPU', 1300);
    if (match.gamesCpu >= GAMES_TO_WIN) {
      match.phase = 'over';
      goTitle.textContent = lang === 'ne' ? 'विपक्षीले जिते' : 'Match to CPU';
      goScore.textContent = `${match.gamesYou} — ${match.gamesCpu}`;
      gameoverModal.hidden = false;
      updateScoreUI();
      return;
    }
    match.server = match.server === 'you' ? 'cpu' : 'you';
  } else if (match.ptsYou >= 3 && match.ptsCpu >= 3 && match.ptsYou === match.ptsCpu) {
    sayCommentary('deuce');
    showCallout(lang === 'ne' ? 'ड्युस!' : 'DEUCE!', 1000);
  } else {
    sayCommentary(reasonKey || (winner === 'you' ? 'ptYou' : 'ptCpu'));
    showCallout(winner === 'you' ? (lang === 'ne' ? 'पोइन्ट तपाईंलाई!' : 'POINT YOU!') : (lang === 'ne' ? 'पोइन्ट विपक्षी' : 'POINT CPU'), 900);
  }

  match.phase = 'pause';
  match.timer = 1.35;
  updateScoreUI();
}

function resetMatch() {
  match.ptsYou = 0; match.ptsCpu = 0; match.gamesYou = 0; match.gamesCpu = 0;
  gameoverModal.hidden = true;
  prepareServe('you');
}

function launchShot(fromZ, toX, toZ, speedZ, fromY = 1.3) {
  const distZ = Math.abs(toZ - fromZ);
  const tF = distZ / speedZ;
  let vy = (BALL_R - fromY - 0.5 * GRAVITY * tF * tF) / tF;
  const tNet = Math.abs(fromZ) / speedZ;
  const yNet = fromY + vy * tNet + 0.5 * GRAVITY * tNet * tNet;
  const minNet = NET_H + BALL_R + 0.35;
  if (yNet < minNet) vy += (minNet - yNet) / Math.max(0.15, tNet);
  const vx = (toX - ball.pos.x) / tF;
  ball.vel.set(vx, vy, fromZ > 0 ? -speedZ : speedZ);
}

function triggerPlayerServe(energy = 0.65) {
  if (match.phase !== 'serve_you') return;
  const p01 = THREE.MathUtils.clamp(energy, 0.35, 1.0);
  const aimX = THREE.MathUtils.clamp(-phone.aimX * 4.2, -3.4, 3.4);
  const spd = THREE.MathUtils.lerp(15.5, 22.0, p01);
  ball.pos.set(you.root.position.x + 0.45, 2.2, PLAYER_Z - 0.4);
  launchShot(ball.pos.z, aimX, -4.5 - p01 * 2.2, spd, 2.2);
  match.phase = 'rally'; match.lastHitter = 'you'; match.bouncedOpp = false;
  match.cooldown = 0.25; match.rally = 1; match.youSwing = 1;
  sound.hit(p01);
  sendToPhone({ type: 'hit', intensity: p01 });
  if (p01 > 0.78) sayCommentary('smash');
  updateScoreUI();
}

function triggerCpuServe() {
  const d = DIFF[match.diff];
  ball.pos.set(cpu.root.position.x - 0.35, 2.1, CPU_Z + 0.4);
  launchShot(ball.pos.z, (Math.random() - 0.5) * 4.5, 5.2, d.returnSpd, 2.1);
  match.phase = 'rally'; match.lastHitter = 'cpu'; match.bouncedOpp = false;
  match.cooldown = 0.25; match.rally = 1; match.cpuSwing = 1;
  sound.hit(0.6);
  updateScoreUI();
}

/* ── Phone Motion (Pure Quaternion — Zero Gimbal Flip) ── */
const phone = {
  connected: false, useMouse: false, hasOrient: false,
  packetsThisSec: 0, lastPacketAt: 0, lastSeq: -1,
  oneWayMs: null, rttMs: null, icePath: '',
  rawQ: new THREE.Quaternion(), yawInv: new THREE.Quaternion(), gripInv: new THREE.Quaternion(),
  targetQ: new THREE.Quaternion(), aimX: 0, swing: 0, lastSwingAt: 0,
  mouseX: 0, mouseSpeed: 0, prevMX: 0, prevMT: 0
};
const _euler = new THREE.Euler();
const _q1 = new THREE.Quaternion(-Math.sqrt(0.5), 0, 0, Math.sqrt(0.5));
const _qS = new THREE.Quaternion();
const _zVec = new THREE.Vector3(0, 0, 1);
const _yVec = new THREE.Vector3(0, 1, 0);
const _fwd = new THREE.Vector3(0, 0, -1);

function recenter() {
  if (phone.hasOrient) {
    _fwd.set(0, 0, -1).applyQuaternion(phone.rawQ);
    phone.yawInv.setFromAxisAngle(_yVec, -Math.atan2(-_fwd.x, -_fwd.z));
    phone.gripInv.copy(phone.yawInv).multiply(phone.rawQ).invert();
  }
  showCallout(lang === 'ne' ? 'र‍्याकेट रिसेन्टर!' : 'Racket Recentered!', 800);
}

function processMotion(pkt) {
  if (typeof pkt.seq === 'number') {
    if (pkt.seq <= phone.lastSeq && phone.lastSeq - pkt.seq < 1000) return;
    phone.lastSeq = pkt.seq;
  }
  phone.lastPacketAt = performance.now();
  phone.packetsThisSec += 1;

  if (typeof pkt.b === 'number' && typeof pkt.g === 'number') {
    _euler.set(THREE.MathUtils.degToRad(pkt.b), THREE.MathUtils.degToRad(pkt.a || 0), -THREE.MathUtils.degToRad(pkt.g), 'YXZ');
    phone.rawQ.setFromEuler(_euler).multiply(_q1);
    if (pkt.so) { _qS.setFromAxisAngle(_zVec, -THREE.MathUtils.degToRad(pkt.so)); phone.rawQ.multiply(_qS); }
    if (!phone.hasOrient) { phone.hasOrient = true; recenter(); }
    phone.targetQ.copy(phone.yawInv).multiply(phone.rawQ).multiply(phone.gripInv).normalize();
    _fwd.set(0, 0, -1).applyQuaternion(phone.targetQ);
    phone.aimX = THREE.MathUtils.clamp(_fwd.x, -0.85, 0.85);
  }
  const lin = Math.hypot(pkt.ax || 0, pkt.ay || 0, pkt.az || 0);
  const rot = Math.hypot(pkt.rx || 0, pkt.ry || 0, pkt.rz || 0);
  const e = THREE.MathUtils.clamp(Math.max(lin / 16, rot / 380), 0, 1.3);
  phone.swing = Math.max(e, phone.swing * 0.86);
  if (e > 0.34 && performance.now() - phone.lastSwingAt > 360) {
    phone.lastSwingAt = performance.now();
    match.youSwing = 1;
    if (match.phase === 'serve_you') triggerPlayerServe(e);
  }
}

/* ── Networking: Same-Origin /tt-signal + /turn-creds + Unordered Zero-Queue WebRTC ── */
let activeIce = { iceTransportPolicy: 'all', iceCandidatePoolSize: 2, iceServers: [{ urls: 'stun:stun.cloudflare.com:3478' }, { urls: 'stun:stun.l.google.com:19302' }] };
async function loadIce() {
  try {
    const r = await fetch('/turn-creds', { cache: 'no-store' });
    const d = await r.json();
    if (r.ok && d.iceServers && d.iceServers.length) activeIce = { iceTransportPolicy: 'all', iceCandidatePoolSize: 2, iceServers: d.iceServers };
  } catch {}
}

let pc = null, mDc = null, cDc = null, pollTimer = null, statsTimer = null, roomId = '';
function sendToPhone(obj) {
  if (cDc && cDc.readyState === 'open') { try { cDc.send(JSON.stringify(obj)); } catch {} }
}

function makeRoom() {
  const ch = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return 'LT-' + Array.from({ length: 4 }, () => ch[Math.floor(Math.random() * ch.length)]).join('');
}

function buildCtrlUrl(id) {
  const root = window.location.pathname.replace(/\/tennis(\/index\.html|\/)?$/, '/');
  return `${window.location.origin}${root.endsWith('/') ? root : root + '/'}controller/?room=${encodeURIComponent(id)}&mode=tennis`;
}

async function initRoom(id) {
  if (pollTimer) clearInterval(pollTimer);
  if (statsTimer) clearInterval(statsTimer);
  [mDc, cDc, pc].forEach((x) => { if (x) try { x.close(); } catch {} });
  roomId = id || makeRoom();
  const url = buildCtrlUrl(roomId);
  roomCodeEl.textContent = roomId; urlInput.value = url;
  qrcodeEl.innerHTML = '';
  if (window.QRCode) new window.QRCode(qrcodeEl, { text: url, width: 178, height: 178, colorDark: '#072917', colorLight: '#ffffff' });
  connPill.dataset.state = 'waiting'; connText.textContent = `Waiting • ${roomId}`;

  await loadIce();
  pc = new RTCPeerConnection(activeIce);
  mDc = pc.createDataChannel('motion', { ordered: false, maxRetransmits: 0 });
  cDc = pc.createDataChannel('ctrl', { ordered: true });
  let ansSet = false, seq = 0;

  const onMsg = (ev) => {
    try {
      const d = JSON.parse(ev.data);
      if (d.type === 'm') processMotion(d);
      else if (d.type === 'pong') { const rtt = Math.max(0, performance.now() - d.pt); phone.rttMs = phone.rttMs === null ? rtt : phone.rttMs * 0.65 + rtt * 0.35; phone.oneWayMs = phone.rttMs / 2; }
      else if (d.type === 'recenter') recenter();
      else if (d.type === 'serve') triggerPlayerServe(0.72);
    } catch {}
  };
  mDc.addEventListener('message', onMsg); cDc.addEventListener('message', onMsg);
  mDc.addEventListener('open', () => {
    if (pollTimer) clearInterval(pollTimer);
    phone.connected = true; setMouseMode(false);
    connPill.dataset.state = 'connected'; connText.textContent = `${roomId} · P2P`;
    qrFooter.classList.add('connected');
    setTimeout(() => qrPanel.classList.add('hidden'), 650);
    statsTimer = setInterval(async () => {
      try {
        const st = await pc.getStats();
        let pair = null;
        st.forEach((r) => { if (r.type === 'candidate-pair' && r.state === 'succeeded' && (r.nominated || r.selected)) pair = r; });
        if (pair) {
          const loc = st.get(pair.localCandidateId), rem = st.get(pair.remoteCandidateId);
          candValEl.textContent = `${loc?.candidateType || '?'}->${rem?.candidateType || '?'} ${loc?.protocol || ''}`.trim();
        }
      } catch {}
    }, 2000);
  });

  const offer = await pc.createOffer();
  await pc.setLocalDescription(offer);
  await new Promise((res) => {
    if (pc.iceGatheringState === 'complete') return res();
    const t = setTimeout(res, 3800);
    pc.addEventListener('icegatheringstatechange', () => { if (pc.iceGatheringState === 'complete') { clearTimeout(t); res(); } });
  });

  const pr = await fetch('/tt-signal', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'host', room: roomId, offer: pc.localDescription }) });
  const sd = await pr.json(); seq = sd.seq || 0;
  pollTimer = setInterval(async () => {
    if (phone.connected) return;
    try {
      const r = await fetch(`/tt-signal?room=${encodeURIComponent(roomId)}`, { cache: 'no-store' });
      const d = await r.json();
      if (d.ok && d.seq === seq && d.answer && !ansSet) { ansSet = true; await pc.setRemoteDescription(d.answer); }
    } catch {}
  }, 550);
}

setInterval(() => {
  if (!phone.connected || !mDc || mDc.readyState !== 'open') return;
  try { mDc.send(JSON.stringify({ type: 'ping', pt: performance.now() })); } catch {}
}, 500);

let fpsFrames = 0, lastFpsT = performance.now();
setInterval(() => {
  const now = performance.now();
  const fps = Math.round((fpsFrames * 1000) / Math.max(1, now - lastFpsT));
  fpsFrames = 0; lastFpsT = now;
  fpsValEl.textContent = String(fps);
  hzValEl.textContent = `${phone.connected ? phone.packetsThisSec : 0} Hz`;
  phone.packetsThisSec = 0;
  delayValEl.textContent = phone.oneWayMs !== null && phone.connected ? `${Math.round(phone.oneWayMs)} ms` : '-- ms';
}, 1000);

/* ── Mouse Fallback & UI Controls ── */
function setMouseMode(on) { phone.useMouse = on; btnMouse.classList.toggle('active', on); }
btnMouse.addEventListener('click', () => setMouseMode(!phone.useMouse));
window.addEventListener('mousemove', (e) => {
  if (!phone.useMouse && phone.connected) return;
  const nx = (e.clientX / window.innerWidth) * 2 - 1;
  const now = performance.now();
  const spd = Math.abs(nx - phone.prevMX) / Math.max(0.01, (now - phone.prevMT) / 1000);
  phone.prevMX = nx; phone.prevMT = now; phone.mouseX = nx; phone.mouseSpeed = Math.min(1.2, spd * 0.35);
  if (phone.useMouse) { phone.aimX = -nx * 0.7; phone.swing = Math.max(phone.swing, phone.mouseSpeed); }
});
renderer.domElement.addEventListener('pointerdown', () => {
  if (!phone.useMouse && phone.connected) return;
  match.youSwing = 1; phone.swing = 0.75;
  if (match.phase === 'serve_you') triggerPlayerServe(0.75);
});
btnServe.addEventListener('click', () => triggerPlayerServe(0.72));
btnRecenter.addEventListener('click', recenter);
btnReset.addEventListener('click', resetMatch);
btnRematch.addEventListener('click', resetMatch);
diffSelect.addEventListener('change', () => { match.diff = diffSelect.value; });
btnPair.addEventListener('click', () => qrPanel.classList.toggle('hidden'));
btnCloseQr.addEventListener('click', () => qrPanel.classList.add('hidden'));
btnNewRoom.addEventListener('click', () => initRoom(makeRoom()));
btnCopyUrl.addEventListener('click', async () => { try { await navigator.clipboard.writeText(urlInput.value); } catch {} });
window.addEventListener('keydown', (e) => {
  if (e.code === 'Space') { e.preventDefault(); if (match.phase === 'serve_you') triggerPlayerServe(0.72); else match.youSwing = 1; }
  if (e.code === 'KeyR') recenter();
});
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

/* ── Main Loop ── */
let lastT = performance.now();
function animate(now) {
  requestAnimationFrame(animate);
  fpsFrames += 1;
  const dt = Math.min(0.05, Math.max(0.001, (now - lastT) / 1000));
  lastT = now;

  if (match.cooldown > 0) match.cooldown -= dt;

  // Physics
  if (match.phase === 'serve_you') {
    ball.pos.set(you.root.position.x + 0.45, 1.85 + Math.sin(now * 0.005) * 0.14, PLAYER_Z - 0.5);
  } else if (match.phase === 'serve_cpu') {
    ball.pos.set(cpu.root.position.x - 0.35, 1.85 + Math.sin(now * 0.005) * 0.14, CPU_Z + 0.5);
    match.timer -= dt; if (match.timer <= 0) triggerCpuServe();
  } else if (match.phase === 'pause') {
    match.timer -= dt; if (match.timer <= 0) prepareServe(match.server);
  } else if (match.phase === 'rally') {
    const prevZ = ball.pos.z, prevY = ball.pos.y;
    ball.vel.y += GRAVITY * dt;
    ball.pos.addScaledVector(ball.vel, dt);

    // Net check
    if ((prevZ > 0 && ball.pos.z <= 0) || (prevZ < 0 && ball.pos.z >= 0)) {
      if (ball.pos.y < NET_H + BALL_R * 0.5) {
        awardPoint(match.lastHitter === 'you' ? 'cpu' : 'you', 'net');
      }
    }
    // Grass bounce
    if (prevY >= BALL_R && ball.pos.y <= BALL_R && ball.vel.y < 0) {
      ball.pos.y = BALL_R;
      ball.vel.y = Math.abs(ball.vel.y) * 0.78;
      sound.bounce();
      const inCourt = Math.abs(ball.pos.x) <= COURT_HALF_W + 0.3 && Math.abs(ball.pos.z) <= COURT_HALF_L + 0.3;
      if (!inCourt) {
        awardPoint(match.lastHitter === 'you' ? 'cpu' : 'you');
      } else if ((match.lastHitter === 'you' && ball.pos.z < 0) || (match.lastHitter === 'cpu' && ball.pos.z > 0)) {
        if (match.bouncedOpp) awardPoint(match.lastHitter, match.rally === 1 && match.lastHitter === 'you' ? 'ace' : '');
        else match.bouncedOpp = true;
      }
    }
    // Player hit (generous forgiving window + auto lane tracking)
    if (match.lastHitter === 'cpu' && ball.vel.z > 0 && match.cooldown <= 0 && ball.pos.z >= PLAYER_Z - 1.6 && ball.pos.z <= PLAYER_Z + 0.9) {
      const p01 = THREE.MathUtils.clamp(Math.max(phone.swing, 0.38), 0.35, 1.0);
      const aimX = THREE.MathUtils.clamp(-phone.aimX * 4.5 + ball.pos.x * 0.25, -3.7, 3.7);
      launchShot(ball.pos.z, aimX, -4.6 - p01 * 2.8, THREE.MathUtils.lerp(13.5, 20.5, p01), Math.max(1.0, ball.pos.y));
      match.lastHitter = 'you'; match.bouncedOpp = false; match.cooldown = 0.3; match.rally++; match.youSwing = 1;
      sound.hit(p01); sendToPhone({ type: 'hit', intensity: p01 });
      if (p01 > 0.78) sayCommentary('smash');
      else if (match.rally >= 4 && match.rally % 2 === 0) sayCommentary('rally');
      updateScoreUI();
    }
    // CPU hit
    if (match.lastHitter === 'you' && ball.vel.z < 0 && match.cooldown <= 0 && ball.pos.z <= CPU_Z + 1.1 && ball.pos.z >= CPU_Z - 1.2) {
      const d = DIFF[match.diff];
      if (Math.abs(ball.pos.x - cpu.root.position.x) < 2.2) {
        const miss = Math.random() < d.err && match.rally > 2;
        const tx = miss ? (Math.random() < 0.5 ? -5.0 : 5.0) : (Math.random() * 2 - 1) * d.spread;
        launchShot(ball.pos.z, tx, 5.0 + Math.random() * 2.2, d.returnSpd, Math.max(1.0, ball.pos.y));
        match.lastHitter = 'cpu'; match.bouncedOpp = false; match.cooldown = 0.3; match.rally++; match.cpuSwing = 1;
        sound.hit(0.6); updateScoreUI();
      }
    }
    if (Math.abs(ball.pos.z) > COURT_HALF_L + 4.5) awardPoint(match.bouncedOpp ? match.lastHitter : (match.lastHitter === 'you' ? 'cpu' : 'you'));
  }

  // Update player & CPU articulated human animations
  const youTargetX = match.phase === 'rally' && ball.vel.z > 0
    ? THREE.MathUtils.clamp(ball.pos.x, -COURT_HALF_W, COURT_HALF_W)
    : THREE.MathUtils.clamp(phone.useMouse ? phone.mouseX * 3.5 : -phone.aimX * 3.5, -3.5, 3.5);
  you.root.position.x = THREE.MathUtils.lerp(you.root.position.x, youTargetX, Math.min(1, dt * 10));
  match.youSwing = Math.max(0, match.youSwing - dt * 5.0);
  you.shoulderR.rotation.x = -0.3 - Math.sin(match.youSwing * Math.PI) * 1.4;
  you.racketPivot.quaternion.slerp(phone.targetQ, Math.min(1, dt * 28));

  const cpuTargetX = match.phase === 'rally' && ball.vel.z < 0
    ? THREE.MathUtils.clamp(ball.pos.x, -COURT_HALF_W, COURT_HALF_W)
    : you.root.position.x * 0.5;
  const step = DIFF[match.diff].speed * dt;
  cpu.root.position.x += THREE.MathUtils.clamp(cpuTargetX - cpu.root.position.x, -step, step);
  match.cpuSwing = Math.max(0, match.cpuSwing - dt * 5.0);
  cpu.shoulderR.rotation.x = -0.3 - Math.sin(match.cpuSwing * Math.PI) * 1.4;
  cpu.head.rotation.y = THREE.MathUtils.clamp((ball.pos.x - cpu.root.position.x) * 0.14, -0.5, 0.5);
  cpu.root.position.y = Math.abs(Math.sin(now * 0.008)) * 0.04;

  // Animated cheering stadium crowd!
  if (crowdCheerTimer > 0) crowdCheerTimer = Math.max(0, crowdCheerTimer - dt);
  const amp = crowdCheerTimer > 0 ? 0.24 : 0.05;
  const spd = crowdCheerTimer > 0 ? 0.014 : 0.003;
  for (let i = 0; i < crowdSpots.length; i++) {
    const sp = crowdSpots[i];
    _dummy.position.set(sp.x, sp.y + Math.abs(Math.sin(now * spd + sp.phase)) * amp, sp.z);
    _dummy.updateMatrix();
    crowdMesh.setMatrixAt(i, _dummy.matrix);
  }
  crowdMesh.instanceMatrix.needsUpdate = true;

  // Ball & grounded shadow
  ballMesh.position.copy(ball.pos);
  ballShadow.position.set(ball.pos.x, 0.02, ball.pos.z);
  ballShadow.scale.setScalar(THREE.MathUtils.clamp(1.2 - ball.pos.y * 0.12, 0.45, 1.3));

  // Camera subtle follow
  camera.position.x = THREE.MathUtils.lerp(camera.position.x, ball.pos.x * 0.26, Math.min(1, dt * 3));
  camera.lookAt(camera.position.x * 0.35, 0.85, -1.8);

  phone.swing *= Math.pow(0.08, dt);
  swingFillEl.style.width = `${Math.round(Math.min(1, phone.swing) * 100)}%`;
  renderer.render(scene, camera);
}

applyLang(lang);
resetMatch();
initRoom(makeRoom());
requestAnimationFrame(animate);
