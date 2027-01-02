import * as THREE from 'three';

/* ============================================================================
   Grand Lawn Tennis — Pro Broadcast 3D Stadium
   - Clean foreground 3D racket mirroring your phone 1:1 (pure quaternion)
   - REAL swing-only hitting (zero auto-hit!) with forgiving timing window
   - Seated stadium spectators (2 InstancedMesh draw calls => 144 FPS!)
   - Authentic Grand Slam-style live EN/NE commentary with voice ON by default
   - Low-latency unordered zero-retransmit WebRTC + Metered TURN (/turn-creds)
   ============================================================================ */
const COURT_W = 8.23;
const COURT_HALF_W = COURT_W / 2;
const COURT_L = 18.0;
const COURT_HALF_L = COURT_L / 2;
const NET_H = 0.92;
const BALL_R = 0.14;
const GRAVITY = -16.5;
const PLAYER_Z = COURT_HALF_L + 0.55;
const CPU_Z = -(COURT_HALF_L + 0.55);
const GAMES_TO_WIN = 4;
const LANG_KEY = 'games_lang';

const DIFF = {
  easy: { speed: 5.2, returnSpd: 12.6, err: 0.16, spread: 2.3 },
  medium: { speed: 7.2, returnSpd: 15.6, err: 0.08, spread: 3.1 },
  hard: { speed: 9.4, returnSpd: 18.8, err: 0.03, spread: 3.6 }
};

/* ── Professional Grand Slam Broadcast Commentary (EN + नेपाली) ── */
const COMM = {
  welcome: {
    en: [
      'A very warm welcome to Centre Court. The grass is immaculate, the stands are packed — let us play!',
      'Live from Centre Court. Swing your phone to strike the ball — only real swings count!'
    ],
    ne: [
      'सेन्टर कोर्टमा हार्दिक स्वागत छ। हरियो मैदान चम्किरहेको छ, दर्शकहरू तयार छन् — खेल सुरु गरौं!',
      'सेन्टर कोर्टबाट लाइभ। अब बल हान्न साँच्चै फोन स्विङ गर्नुपर्छ — तयार रहनुहोस्!'
    ]
  },
  serveYou: {
    en: [
      'Quiet, please. Stepping to the baseline to serve.',
      'Eyes locked on the opponent — swing forward to launch your serve.',
      'Crowd hushed on Centre Court. Ready for the serve.'
    ],
    ne: [
      'कृपया शान्त रहनुहोस्। सर्भिसको तयारी हुँदैछ।',
      'विपक्षीमा नजर राख्नुहोस् — सर्भिस गर्न फोन अगाडि स्विङ गर्नुहोस्।',
      'स्टेडियम शान्त छ — अब शानदार सर्भिस!'
    ]
  },
  serveCpu: {
    en: [
      'Opponent bounces the ball on the baseline — get ready to swing!',
      'Receiving serve now. Watch the yellow ball and swing on time!'
    ],
    ne: [
      'विपक्षी सर्भिसको तयारीमा छन् — स्विङ गर्न तयार रहनुहोस्!',
      'अब रिसिभ पालो। बल नजिक आएपछि समयमै स्विङ गर्नुहोस्!'
    ]
  },
  ace: {
    en: [
      'ACE! Painted right down the line — untouched!',
      'What a thunderbolt of a serve! Clean ace!',
      'Right past the stretching opponent — unreturnable ace!'
    ],
    ne: [
      'एस! सिधै कुनामा — विपक्षीले छुनै पाएनन्!',
      'के बिजुली जस्तो सर्भिस! शानदार एस!',
      'रोक्नै नसकिने सर्भिस — सिधै एस!'
    ]
  },
  smash: {
    en: [
      'Crushed it! A glorious forehand straight through the court!',
      'Oh, what clean timing off the sweet spot — massive pace!',
      'Driven with authority! That shot hissed across the grass!'
    ],
    ne: [
      'धमाकेदार प्रहार! बल हावा चिरिँदै गयो!',
      'गजब टाइमिंग! स्वीट स्पटमा ठोक्कियो — जबरजस्त सट!',
      'शक्तिशाली फोरह्यान्ड! दर्शकहरू उफ्रिए!'
    ]
  },
  rally: {
    en: [
      'Sensational rally! Neither player giving an inch!',
      'Look at the footwork out there — the crowd is on its feet!',
      'Shot after shot, tension building on Centre Court!'
    ],
    ne: [
      'अविश्वसनीय र्‍याली! दुवै खेलाडी शानदार फर्ममा!',
      'वाह, के शानदार प्रतिस्पर्धा! स्टेडियम तालीले गुन्जियो!',
      'लामो रमाइलो र्‍याली — रोमाञ्च उत्कर्षमा!'
    ]
  },
  missedSwing: {
    en: [
      'Whizzed right past! You have to swing when the ball arrives.',
      'No swing there — clean winner to the opponent.',
      'Caught watching! Be ready to whip that racket through.'
    ],
    ne: [
      'बल सिधै छेउबाट गयो! बल आउँदा र‍्याकेट स्विङ गर्नुहोस्।',
      'स्विङ भएन — विपक्षीलाई सजिलो पोइन्ट।',
      'तयार रहनुहोस् र बल आउनासाथ स्विङ हान्नुहोस्!'
    ]
  },
  ptYou: {
    en: [
      'Textbook winner! What a way to finish the point.',
      'Brilliant placement — clipped the corner cleanly!',
      'Beautifully constructed point. Crowd loves it!'
    ],
    ne: [
      'शानदार विनर! के गजबले पोइन्ट सक्नुभयो!',
      'सटिक प्लेसमेन्ट — सिधै कुनामा!',
      'उत्कृष्ट खेल! दर्शकहरू खुसी छन्!'
    ]
  },
  ptCpu: {
    en: [
      'Clinical return from across the net.',
      'Opponent finds the open grass — reset for the next point.',
      'Smart angle from the opponent there.'
    ],
    ne: [
      'नेटपारिबाट सटिक जवाफ आयो।',
      'विपक्षीले खाली ठाउँमा प्रहार गरे — अर्को पोइन्टमा फोकस गरौं।',
      'राम्रो कोणको सट विपक्षीबाट।'
    ]
  },
  net: {
    en: [
      'Clips the top cord and drops short — net fault.',
      'Just too flat into the tape there.'
    ],
    ne: [
      'बल नेटको डोरीमा लागेर खस्यो — नेट फल्ट।',
      'थोरैले नेटमा अड्कियो।'
    ]
  },
  deuce: {
    en: ['Deuce! Forty-all — every single point is pure drama now!', 'Forty all, deuce! Can you hold your nerve?'],
    ne: ['ड्युस! चालिस-बराबर — अब हरेक पोइन्टमा उच्च दबाब!', 'ड्युस! धैर्य र सटिकताको परीक्षा!']
  },
  gameYou: {
    en: ['Game to you! The crowd erupts around Centre Court!', 'A commanding hold — game yours!'],
    ne: ['गेम तपाईंले जित्नुभयो! स्टेडियम तालीले गुन्जियो!', 'शानदार गेम — खेल तपाईंको पक्षमा!']
  },
  gameCpu: {
    en: ['Game to the opponent. Plenty of tennis left to play!', 'Opponent takes that game — fight right back!'],
    ne: ['यो गेम विपक्षीले जिते। अझै खेल बाँकी छ — कमब्याक गरौं!']
  },
  win: {
    en: ['Game, set and match! What a champion performance on Centre Court!', 'History made today — standing ovation for the winner!'],
    ne: ['गेम, सेट र म्याच! तपाईं च्याम्पियन बन्नुभयो!', 'सेन्टर कोर्टमा भव्य विजय! दर्शकहरूको तालीको गडगडाहट!']
  },
  lose: {
    en: ['Game, set and match to the opponent. A thrilling contest!', 'Tough finish — step back onto the grass for a rematch!'],
    ne: ['म्याच विपक्षीको नाममा। निकै रोमाञ्चक खेल भयो!', 'फेरि मैदानमा उत्रन Play Again थिच्नुहोस्!']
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

/* ── Language & Live Voice Commentary (ON by default!) ── */
let lang = localStorage.getItem(LANG_KEY) === 'ne' ? 'ne' : 'en';
let voiceOn = true;
let speechUnlocked = false;
let pendingSpeechLine = null;

function speakLine(line) {
  if (!voiceOn || !('speechSynthesis' in window)) return;
  try {
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(line);
    const voices = window.speechSynthesis.getVoices();
    const match = lang === 'ne'
      ? (voices.find((v) => /^ne/i.test(v.lang)) || voices.find((v) => /^hi/i.test(v.lang)))
      : (voices.find((v) => /en-GB/i.test(v.lang)) || voices.find((v) => /^en/i.test(v.lang)));
    if (match) u.voice = match;
    u.lang = lang === 'ne' ? (match && /^hi/i.test(match.lang) ? 'hi-IN' : 'ne-NP') : 'en-GB';
    u.rate = 1.06;
    u.pitch = 1.02;
    window.speechSynthesis.speak(u);
  } catch {}
}

function unlockSpeech() {
  if (speechUnlocked) return;
  speechUnlocked = true;
  if (pendingSpeechLine) {
    speakLine(pendingSpeechLine);
    pendingSpeechLine = null;
  }
}

window.addEventListener('pointerdown', () => { sound.ensure(); unlockSpeech(); }, { once: true });
window.addEventListener('keydown', () => { sound.ensure(); unlockSpeech(); }, { once: true });

function sayRaw(line) {
  commTextEl.textContent = line;
  if (speechUnlocked) speakLine(line);
  else pendingSpeechLine = line;
}

function sayCommentary(key, suffix = '') {
  const entry = COMM[key];
  if (!entry) return;
  const line = pick(entry[lang] || entry.en) + (suffix ? ` ${suffix}` : '');
  sayRaw(line);
}

function formatSpokenScore(py, pc) {
  if (lang === 'ne') {
    const map = { '0': 'शून्य', '15': 'पन्ध्र', '30': 'तीस', '40': 'चालिस', 'AD': 'एडभान्टेज' };
    if (py === '40' && pc === '40') return 'ड्युस!';
    return `${map[py] || py}-${map[pc] || pc}।`;
  }
  const map = { '0': 'Love', '15': 'Fifteen', '30': 'Thirty', '40': 'Forty', 'AD': 'Advantage' };
  if (py === '40' && pc === '40') return 'Deuce.';
  if (py === pc) return `${map[py]}-all.`;
  return `${map[py]}-${map[pc]}.`;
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

langEnBtn.addEventListener('click', () => { applyLang('en'); unlockSpeech(); sayCommentary('welcome'); });
langNeBtn.addEventListener('click', () => { applyLang('ne'); unlockSpeech(); sayCommentary('welcome'); });
btnVoice.addEventListener('click', () => {
  voiceOn = !voiceOn;
  unlockSpeech();
  applyLang(lang);
  if (voiceOn) sayCommentary('welcome');
  else if ('speechSynthesis' in window) { try { window.speechSynthesis.cancel(); } catch {} }
});

/* ── Procedural Tennis Audio ── */
const sound = {
  ctx: null, noiseBuf: null, muted: false,
  ensure() {
    if (this.muted) return null;
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) {
        this.ctx = new AC();
        const len = Math.floor(this.ctx.sampleRate * 0.8);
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
    o.frequency.setValueAtTime(210 + power01 * 120, t);
    o.frequency.exponentialRampToValueAtTime(70, t + 0.085);
    g.gain.setValueAtTime(0.24 + power01 * 0.22, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.10);
    o.connect(g).connect(ctx.destination); o.start(t); o.stop(t + 0.11);
    if (this.noiseBuf) {
      const n = ctx.createBufferSource(); n.buffer = this.noiseBuf;
      const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.setValueAtTime(1400 + power01 * 900, t);
      const ng = ctx.createGain(); ng.gain.setValueAtTime(0.11 + power01 * 0.14, t);
      ng.gain.exponentialRampToValueAtTime(0.001, t + 0.055);
      n.connect(f).connect(ng).connect(ctx.destination); n.start(t); n.stop(t + 0.06);
    }
  },
  bounce() {
    const ctx = this.ensure(); if (!ctx) return;
    const t = ctx.currentTime;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(280, t);
    o.frequency.exponentialRampToValueAtTime(110, t + 0.055);
    g.gain.setValueAtTime(0.11, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.065);
    o.connect(g).connect(ctx.destination); o.start(t); o.stop(t + 0.07);
  },
  crowdCheer(big = false) {
    const ctx = this.ensure(); if (!ctx || !this.noiseBuf) return;
    const t = ctx.currentTime;
    const n = ctx.createBufferSource(); n.buffer = this.noiseBuf;
    const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.setValueAtTime(880, t); f.Q.setValueAtTime(0.6, t);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(big ? 0.13 : 0.07, t + 0.12);
    g.gain.exponentialRampToValueAtTime(0.001, t + (big ? 0.72 : 0.45));
    n.connect(f).connect(g).connect(ctx.destination); n.start(t); n.stop(t + 0.75);
  }
};
btnMute.addEventListener('click', () => {
  sound.muted = !sound.muted;
  iconSoundOn.hidden = sound.muted; iconSoundOff.hidden = !sound.muted;
});

/* ============================================================================
   High-FPS 3D Grand Slam Grass Stadium (Seated Crowd + Floodlights)
   ============================================================================ */
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x38bdf8);
scene.fog = new THREE.Fog(0x7dd3fc, 30, 74);

const camera = new THREE.PerspectiveCamera(46, window.innerWidth / window.innerHeight, 0.1, 100);
camera.position.set(0, 3.3, COURT_HALF_L + 5.2);
camera.lookAt(0, 1.0, -2.0);

const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
container.appendChild(renderer.domElement);

scene.add(new THREE.HemisphereLight(0xf0f9ff, 0x166534, 1.25));
const sun = new THREE.DirectionalLight(0xfffbeb, 1.6);
sun.position.set(9, 20, 14);
scene.add(sun);

// Outer Wimbledon emerald apron
const apron = new THREE.Mesh(
  new THREE.PlaneGeometry(46, 50),
  new THREE.MeshStandardMaterial({ color: 0x14532d, roughness: 0.92 })
);
apron.rotation.x = -Math.PI / 2; apron.position.y = -0.02;
scene.add(apron);

function createGrassCourtTex() {
  const c = document.createElement('canvas'); c.width = 1024; c.height = 1792;
  const ctx = c.getContext('2d');
  for (let i = 0; i < 16; i++) {
    ctx.fillStyle = i % 2 === 0 ? '#1f8a3d' : '#26a04a';
    ctx.fillRect(0, (i * 1792) / 16, 1024, 1792 / 16 + 1);
  }
  ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 18;
  ctx.strokeRect(20, 20, 984, 1752);
  ctx.lineWidth = 14;
  ctx.beginPath();
  ctx.moveTo(20, 460); ctx.lineTo(1004, 460);
  ctx.moveTo(20, 1332); ctx.lineTo(1004, 1332);
  ctx.moveTo(512, 460); ctx.lineTo(512, 1332);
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

// Net & posts
function createNetTex() {
  const c = document.createElement('canvas'); c.width = 256; c.height = 64;
  const ctx = c.getContext('2d');
  ctx.strokeStyle = 'rgba(255,255,255,0.7)'; ctx.lineWidth = 2;
  for (let x = 0; x < 256; x += 8) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, 64); ctx.stroke(); }
  for (let y = 0; y < 64; y += 8) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(256, y); ctx.stroke(); }
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, 256, 8);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = THREE.RepeatWrapping; t.repeat.set(8, 1); t.colorSpace = THREE.SRGBColorSpace;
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
  p.position.set(px, (NET_H + 0.14) / 2, 0); scene.add(p);
});

// Elevated Umpire Chair + small seated umpire
const umpChair = new THREE.Group();
const umpMat = new THREE.MeshStandardMaterial({ color: 0x0b3d24, roughness: 0.6 });
const uSeat = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.12, 0.72), umpMat); uSeat.position.y = 2.0;
const uBack = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.68, 0.72), umpMat); uBack.position.set(-0.3, 2.35, 0);
umpChair.add(uSeat, uBack);
[[-0.3, -0.3], [0.3, -0.3], [-0.3, 0.3], [0.3, 0.3]].forEach(([x, z]) => {
  const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 2.0, 6), postMat);
  leg.position.set(x, 1.0, z); umpChair.add(leg);
});
const uTorso = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.5, 0.3), new THREE.MeshStandardMaterial({ color: 0x1e3a8a }));
uTorso.position.set(0, 2.32, 0);
const uHead = new THREE.Mesh(new THREE.SphereGeometry(0.14, 10, 10), new THREE.MeshStandardMaterial({ color: 0xe3b18d }));
uHead.position.set(0, 2.72, 0);
umpChair.add(uTorso, uHead);
umpChair.position.set(-COURT_HALF_W - 1.75, 0, 0);
scene.add(umpChair);

// Stadium Walls with subtle Centre Court signage
function createWallBannerTex(text) {
  const c = document.createElement('canvas'); c.width = 1024; c.height = 128;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#0b3d24'; ctx.fillRect(0, 0, 1024, 128);
  ctx.fillStyle = '#facc15'; ctx.fillRect(0, 0, 1024, 8);
  ctx.fillStyle = 'rgba(255,253,245,0.88)';
  ctx.font = '700 44px Fredoka, Arial, sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(text, 512, 68);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
const backWallMat = new THREE.MeshBasicMaterial({ map: createWallBannerTex('CENTRE COURT · GRAND LAWN TENNIS') });
const sideWallMat = new THREE.MeshBasicMaterial({ map: createWallBannerTex('GRAND LAWN ARENA · LIVE') });
const backWall = new THREE.Mesh(new THREE.BoxGeometry(24, 1.55, 0.4), [umpMat, umpMat, umpMat, umpMat, backWallMat, umpMat]);
backWall.position.set(0, 0.78, -COURT_HALF_L - 4.2); scene.add(backWall);
[-1, 1].forEach((side) => {
  const sw = new THREE.Mesh(new THREE.BoxGeometry(0.4, 1.55, 30), [side === -1 ? sideWallMat : umpMat, side === 1 ? sideWallMat : umpMat, umpMat, umpMat, umpMat, umpMat]);
  sw.position.set(side * 11.8, 0.78, -1); scene.add(sw);
});

// Tiered concrete bleachers + PROPER SEATED SPECTATORS (Torso + Shoulders + Skin Heads!)
const standMat = new THREE.MeshStandardMaterial({ color: 0x164e32, roughness: 0.85 });
const seatMat = new THREE.MeshStandardMaterial({ color: 0x0f3b24, roughness: 0.9 });
const crowdSpots = [];

for (let tier = 0; tier < 4; tier++) {
  const y = 1.65 + tier * 0.95;
  const stepZ = -COURT_HALF_L - 5.1 - tier * 1.15;
  const bBack = new THREE.Mesh(new THREE.BoxGeometry(25, 0.95, 1.15), standMat);
  bBack.position.set(0, y, stepZ); scene.add(bBack);
  const bBackSeat = new THREE.Mesh(new THREE.BoxGeometry(25, 0.14, 0.55), seatMat);
  bBackSeat.position.set(0, y + 0.52, stepZ + 0.25); scene.add(bBackSeat);

  for (let x = -11.2; x <= 11.2; x += 0.92) {
    if (Math.random() < 0.08) continue; // natural occasional empty seat
    crowdSpots.push({ x: x + (Math.random() - 0.5) * 0.1, y: y + 0.56, z: stepZ + 0.18, ry: 0, phase: Math.random() * 6.28 });
  }

  [-1, 1].forEach((side) => {
    const sx = side * (12.8 + tier * 1.15);
    const bSide = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.95, 29), standMat);
    bSide.position.set(sx, y, -1); scene.add(bSide);
    for (let z = -12.2; z <= 9.2; z += 1.05) {
      if (Math.random() < 0.1) continue;
      crowdSpots.push({ x: sx - side * 0.15, y: y + 0.56, z: z + (Math.random() - 0.5) * 0.1, ry: -side * Math.PI / 2, phase: Math.random() * 6.28 });
    }
  });
}

// Stadium back roof overhang & floodlight poles for true Grand Slam vibe
const roof = new THREE.Mesh(new THREE.BoxGeometry(27, 0.45, 5.2), new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.4 }));
roof.position.set(0, 6.2, -COURT_HALF_L - 7.8); scene.add(roof);
[[-12.5, -COURT_HALF_L - 5], [12.5, -COURT_HALF_L - 5]].forEach(([fx, fz]) => {
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.18, 9.5, 8), postMat);
  pole.position.set(fx, 4.75, fz); scene.add(pole);
  const lamp = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.65, 0.25), new THREE.MeshBasicMaterial({ color: 0xfefce8 }));
  lamp.position.set(fx, 9.4, fz + 0.15); scene.add(lamp);
});

// Seated Spectators — 2 InstancedMesh draw calls (colorful shirts + skin heads + arms!)
const torsoGeo = new THREE.BoxGeometry(0.46, 0.52, 0.28);
const headGeo = new THREE.SphereGeometry(0.165, 10, 8);
const crowdTorsoMesh = new THREE.InstancedMesh(torsoGeo, new THREE.MeshLambertMaterial({ color: 0xffffff }), crowdSpots.length);
const crowdHeadMesh = new THREE.InstancedMesh(headGeo, new THREE.MeshLambertMaterial({ color: 0xffffff }), crowdSpots.length);

const shirtColors = [0xf8fafc, 0x0ea5e9, 0xfacc15, 0xef4444, 0x10b981, 0xf97316, 0x8b5cf6, 0xfda4af, 0x1e3a8a, 0xfff1d6];
const skinColors = [0xf1c27d, 0xe0ac69, 0xc68642, 0x8d5524, 0xffdbac];
const _dummy = new THREE.Object3D();
const _col = new THREE.Color();

crowdSpots.forEach((sp, i) => {
  _col.setHex(shirtColors[i % shirtColors.length]);
  crowdTorsoMesh.setColorAt(i, _col);
  _col.setHex(skinColors[i % skinColors.length]);
  crowdHeadMesh.setColorAt(i, _col);
});
crowdTorsoMesh.instanceColor.needsUpdate = true;
crowdHeadMesh.instanceColor.needsUpdate = true;
scene.add(crowdTorsoMesh, crowdHeadMesh);
let crowdCheerTimer = 0;

/* ── Sleek High-Detail 3D Tennis Racket (Player's Phone = Pure Bat!) ── */
function createProRacket(frameHex = 0xfacc15, isPlayer = false) {
  const g = new THREE.Group();

  // Contoured grip handle
  const handle = new THREE.Mesh(
    new THREE.CylinderGeometry(0.056, 0.064, 0.56, 12),
    new THREE.MeshStandardMaterial({ color: isPlayer ? 0x111827 : 0x1e293b, roughness: 0.72 })
  );
  handle.position.y = 0.28; g.add(handle);
  // Gold grip band
  const band = new THREE.Mesh(
    new THREE.CylinderGeometry(0.060, 0.060, 0.08, 12),
    new THREE.MeshBasicMaterial({ color: frameHex })
  );
  band.position.y = 0.53; g.add(band);

  // V-throat yoke
  [-1, 1].forEach((side) => {
    const arm = new THREE.Mesh(
      new THREE.BoxGeometry(0.055, 0.34, 0.048),
      new THREE.MeshStandardMaterial({ color: frameHex, metalness: 0.5, roughness: 0.28 })
    );
    arm.position.set(side * 0.11, 0.70, 0);
    arm.rotation.z = side * -0.45;
    g.add(arm);
  });

  // Oval graphite/gold frame
  const rim = new THREE.Mesh(
    new THREE.TorusGeometry(0.36, 0.042, 10, 32),
    new THREE.MeshStandardMaterial({ color: frameHex, metalness: 0.55, roughness: 0.26, emissive: isPlayer ? frameHex : 0x000000, emissiveIntensity: isPlayer ? 0.15 : 0 })
  );
  rim.scale.set(0.86, 1.18, 1);
  rim.position.y = 1.24;
  g.add(rim);

  // Crisp cross-hatch string bed canvas texture
  const sc = document.createElement('canvas'); sc.width = 128; sc.height = 128;
  const sctx = sc.getContext('2d');
  sctx.clearRect(0, 0, 128, 128);
  sctx.strokeStyle = 'rgba(255,255,255,0.85)'; sctx.lineWidth = 2.5;
  for (let p = 8; p < 128; p += 10) {
    sctx.beginPath(); sctx.moveTo(p, 0); sctx.lineTo(p, 128); sctx.stroke();
    sctx.beginPath(); sctx.moveTo(0, p); sctx.lineTo(128, p); sctx.stroke();
  }
  const sTex = new THREE.CanvasTexture(sc);
  const strings = new THREE.Mesh(
    new THREE.CircleGeometry(0.34, 24),
    new THREE.MeshBasicMaterial({ map: sTex, transparent: true, side: THREE.DoubleSide })
  );
  strings.scale.set(0.86, 1.18, 1);
  strings.position.y = 1.24;
  g.add(strings);

  return g;
}

/* ── Far Articulated 3D Human Opponent ── */
function createOpponent() {
  const root = new THREE.Group();
  const skin = new THREE.MeshStandardMaterial({ color: 0xe3b18d, roughness: 0.65 });
  const kit = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5 });
  const acc = new THREE.MeshStandardMaterial({ color: 0x10b981, roughness: 0.45 });
  const hair = new THREE.MeshStandardMaterial({ color: 0x1e1b24, roughness: 0.85 });

  const legL = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.085, 0.95, 8), skin);
  legL.position.set(-0.18, 0.48, 0);
  const legR = legL.clone(); legR.position.x = 0.18;
  root.add(legL, legR);

  const torso = new THREE.Group(); torso.position.set(0, 1.0, 0);
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.72, 0.32), kit); body.position.y = 0.36; torso.add(body);
  const band = new THREE.Mesh(new THREE.BoxGeometry(0.64, 0.11, 0.34), acc); band.position.y = 0.56; torso.add(band);

  const head = new THREE.Group(); head.position.set(0, 0.84, 0);
  const skull = new THREE.Mesh(new THREE.SphereGeometry(0.21, 14, 12), skin); skull.position.y = 0.2; head.add(skull);
  const hairCap = new THREE.Mesh(new THREE.SphereGeometry(0.22, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.55), hair); hairCap.position.set(0, 0.22, -0.02); head.add(hairCap);
  const hb = new THREE.Mesh(new THREE.TorusGeometry(0.21, 0.026, 6, 18), acc); hb.rotation.x = Math.PI / 2 - 0.12; hb.position.y = 0.27; head.add(hb);
  torso.add(head);

  const armL = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.06, 0.65, 8), skin);
  armL.position.set(-0.42, 0.34, 0.08); torso.add(armL);

  const shoulderR = new THREE.Group(); shoulderR.position.set(0.42, 0.62, 0);
  const armR = new THREE.Mesh(new THREE.CylinderGeometry(0.078, 0.062, 0.60, 8), skin);
  armR.position.y = -0.30; shoulderR.add(armR);
  const rHolder = new THREE.Group(); rHolder.position.set(0, -0.58, 0.18);
  const rMesh = createProRacket(0x10b981, false);
  rMesh.scale.setScalar(0.75);
  rMesh.rotation.x = -0.9;
  rHolder.add(rMesh); shoulderR.add(rHolder);
  torso.add(shoulderR);

  root.add(torso);
  return { root, torso, head, shoulderR };
}

const cpu = createOpponent();
cpu.root.position.set(0, 0, CPU_Z);
scene.add(cpu.root);

/* ── Player's Clean Foreground 3D Racket (NO blocky torso — mirrors phone 1:1!) ── */
const playerRacketRoot = new THREE.Group();
playerRacketRoot.position.set(0, 0.35, PLAYER_Z + 0.35);
scene.add(playerRacketRoot);

const playerRacketTilt = createProRacket(0xfacc15, true);
playerRacketTilt.scale.setScalar(1.38);
playerRacketRoot.add(playerRacketTilt);

// Golden timing ring around the player racket when ball enters the swing zone!
const readyRing = new THREE.Mesh(
  new THREE.RingGeometry(0.62, 0.72, 28),
  new THREE.MeshBasicMaterial({ color: 0xb6f23c, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false })
);
readyRing.position.set(0, 1.55, 0);
playerRacketRoot.add(readyRing);

// Incoming ball bounce ring on the grass court so timing your swing feels effortless!
const targetRing = new THREE.Mesh(
  new THREE.RingGeometry(0.38, 0.54, 24),
  new THREE.MeshBasicMaterial({ color: 0xfacc15, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false })
);
targetRing.rotation.x = -Math.PI / 2;
targetRing.position.y = 0.03;
scene.add(targetRing);

// Optic-yellow tennis ball + ground shadow disc
const ballMesh = new THREE.Mesh(
  new THREE.SphereGeometry(BALL_R, 14, 12),
  new THREE.MeshBasicMaterial({ color: 0xeaff2b })
);
scene.add(ballMesh);
const ballShadow = new THREE.Mesh(
  new THREE.CircleGeometry(0.24, 14),
  new THREE.MeshBasicMaterial({ color: 0x052e16, transparent: true, opacity: 0.45, depthWrite: false })
);
ballShadow.rotation.x = -Math.PI / 2; ballShadow.position.y = 0.02;
scene.add(ballShadow);

/* ── Game State & Real Tennis Scoring ── */
const PTS_LABEL = ['0', '15', '30', '40'];
const ball = { pos: new THREE.Vector3(0, 1.5, PLAYER_Z - 0.6), vel: new THREE.Vector3() };
const match = {
  phase: 'serve_you',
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
  match.timer = server === 'cpu' ? 1.15 : 0;
  ball.vel.set(0, 0, 0);
  sayCommentary(server === 'you' ? 'servePlayer' : 'serveCpu');
  updateScoreUI();
}

function awardPoint(winner, reasonKey = '') {
  if (match.phase === 'pause' || match.phase === 'over') return;
  if (winner === 'you') { match.ptsYou++; sound.crowdCheer(match.rally >= 4); }
  else match.ptsCpu++;
  crowdCheerTimer = winner === 'you' ? 1.6 : 0.7;

  if (match.ptsYou >= 4 && match.ptsYou - match.ptsCpu >= 2) {
    match.gamesYou++; match.ptsYou = 0; match.ptsCpu = 0;
    sound.crowdCheer(true);
    sayCommentary(match.gamesYou >= GAMES_TO_WIN ? 'win' : 'gameYou', `${match.gamesYou}-${match.gamesCpu}.`);
    showCallout(lang === 'ne' ? 'गेम तपाईंको!' : 'GAME YOU!', 1300);
    if (match.gamesYou >= GAMES_TO_WIN) {
      match.phase = 'over';
      goTitle.textContent = lang === 'ne' ? 'तपाईं च्याम्पियन!' : 'Game, Set & Match!';
      goScore.textContent = `${match.gamesYou} — ${match.gamesCpu}`;
      gameoverModal.hidden = false; updateScoreUI(); return;
    }
    match.server = match.server === 'you' ? 'cpu' : 'you';
  } else if (match.ptsCpu >= 4 && match.ptsCpu - match.ptsYou >= 2) {
    match.gamesCpu++; match.ptsYou = 0; match.ptsCpu = 0;
    sayCommentary(match.gamesCpu >= GAMES_TO_WIN ? 'lose' : 'gameCpu', `${match.gamesYou}-${match.gamesCpu}.`);
    showCallout(lang === 'ne' ? 'गेम विपक्षीलाई' : 'GAME CPU', 1300);
    if (match.gamesCpu >= GAMES_TO_WIN) {
      match.phase = 'over';
      goTitle.textContent = lang === 'ne' ? 'विपक्षीले जिते' : 'Match to CPU';
      goScore.textContent = `${match.gamesYou} — ${match.gamesCpu}`;
      gameoverModal.hidden = false; updateScoreUI(); return;
    }
    match.server = match.server === 'you' ? 'cpu' : 'you';
  } else {
    const [py, pc] = formatPts(match.ptsYou, match.ptsCpu);
    const spoken = formatSpokenScore(py, pc);
    if (py === '40' && pc === '40') {
      sayCommentary('deuce');
      showCallout(lang === 'ne' ? 'ड्युस!' : 'DEUCE!', 1000);
    } else {
      sayCommentary(reasonKey || (winner === 'you' ? 'ptYou' : 'ptCpu'), spoken);
      showCallout(winner === 'you' ? (lang === 'ne' ? 'पोइन्ट तपाईंलाई!' : 'POINT YOU!') : (lang === 'ne' ? 'पोइन्ट विपक्षी' : 'POINT CPU'), 900);
    }
  }

  match.phase = 'pause'; match.timer = 1.45;
  updateScoreUI();
}

function resetMatch() {
  match.ptsYou = 0; match.ptsCpu = 0; match.gamesYou = 0; match.gamesCpu = 0;
  gameoverModal.hidden = true;
  prepareServe('you');
}

function launchShot(fromZ, toX, toZ, speedZ, fromY = 1.35) {
  const distZ = Math.abs(toZ - fromZ);
  const tF = distZ / speedZ;
  let vy = (BALL_R - fromY - 0.5 * GRAVITY * tF * tF) / tF;
  const tNet = Math.abs(fromZ) / speedZ;
  const yNet = fromY + vy * tNet + 0.5 * GRAVITY * tNet * tNet;
  const minNet = NET_H + BALL_R + 0.38;
  if (yNet < minNet) vy += (minNet - yNet) / Math.max(0.15, tNet);
  const vx = (toX - ball.pos.x) / tF;
  ball.vel.set(vx, vy, fromZ > 0 ? -speedZ : speedZ);
}

function triggerPlayerServe(energy = 0.68) {
  if (match.phase !== 'serve_you') return;
  const p01 = THREE.MathUtils.clamp(energy, 0.38, 1.0);
  const aimX = THREE.MathUtils.clamp(-phone.aimX * 4.4, -3.5, 3.5);
  const spd = THREE.MathUtils.lerp(15.2, 22.0, p01);
  ball.pos.set(playerRacketRoot.position.x, 2.25, PLAYER_Z - 0.4);
  launchShot(ball.pos.z, aimX, -4.6 - p01 * 2.2, spd, 2.25);
  match.phase = 'rally'; match.lastHitter = 'you'; match.bouncedOpp = false;
  match.cooldown = 0.25; match.rally = 1; match.youSwing = 1;
  sound.hit(p01); sendToPhone({ type: 'hit', intensity: p01 });
  if (p01 > 0.78) sayCommentary('smash');
  updateScoreUI();
}

function triggerCpuServe() {
  const d = DIFF[match.diff];
  ball.pos.set(cpu.root.position.x - 0.35, 2.1, CPU_Z + 0.4);
  launchShot(ball.pos.z, (Math.random() - 0.5) * 4.2, 5.2, d.returnSpd, 2.1);
  match.phase = 'rally'; match.lastHitter = 'cpu'; match.bouncedOpp = false;
  match.cooldown = 0.25; match.rally = 1; match.cpuSwing = 1;
  sound.hit(0.6); updateScoreUI();
}

/* ── Phone Motion (Pure Quaternion — 1:1 with your phone!) ── */
const phone = {
  connected: false, useMouse: false, hasOrient: false,
  packetsThisSec: 0, lastPacketAt: 0, lastSeq: -1,
  oneWayMs: null, rttMs: null,
  rawQ: new THREE.Quaternion(), yawInv: new THREE.Quaternion(), gripInv: new THREE.Quaternion(),
  targetQ: new THREE.Quaternion(), aimX: 0, swing: 0,
  lastSwingAt: 0, // timestamps REAL active swings (zero auto-hit!)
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

function registerSwing(energy) {
  const now = performance.now();
  phone.lastSwingAt = now;
  match.youSwing = 1;
  if (match.phase === 'serve_you' && now - phone.lastSwingAt < 50) {
    triggerPlayerServe(energy);
  }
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
  const e = THREE.MathUtils.clamp(Math.max(lin / 14, rot / 340), 0, 1.35);
  phone.swing = Math.max(e, phone.swing * 0.84);
  // Real active swing detection (forgiving threshold so crisp wrist flicks always register!)
  if (e > 0.25 && performance.now() - phone.lastSwingAt > 200) {
    registerSwing(e);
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
      else if (d.type === 'serve') triggerPlayerServe(0.75);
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
  fpsValEl.textContent = String(Math.round((fpsFrames * 1000) / Math.max(1, now - lastFpsT)));
  fpsFrames = 0; lastFpsT = now;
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
  if (phone.useMouse) {
    phone.aimX = -nx * 0.7;
    phone.targetQ.setFromEuler(new THREE.Euler(-0.18, -nx * 0.55, -nx * 0.55, 'YXZ'));
    phone.swing = Math.max(phone.swing, phone.mouseSpeed);
    if (phone.mouseSpeed > 0.42 && now - phone.lastSwingAt > 260) {
      phone.lastSwingAt = now; match.youSwing = 1;
    }
  }
});
renderer.domElement.addEventListener('pointerdown', () => {
  if (!phone.useMouse && phone.connected) return;
  phone.swing = 0.85; registerSwing(0.85);
});
btnServe.addEventListener('click', () => triggerPlayerServe(0.76));
btnRecenter.addEventListener('click', recenter);
btnReset.addEventListener('click', resetMatch);
btnRematch.addEventListener('click', resetMatch);
diffSelect.addEventListener('change', () => { match.diff = diffSelect.value; });
btnPair.addEventListener('click', () => qrPanel.classList.toggle('hidden'));
btnCloseQr.addEventListener('click', () => qrPanel.classList.add('hidden'));
btnNewRoom.addEventListener('click', () => initRoom(makeRoom()));
btnCopyUrl.addEventListener('click', async () => { try { await navigator.clipboard.writeText(urlInput.value); } catch {} });
window.addEventListener('keydown', (e) => {
  if (e.code === 'Space') { e.preventDefault(); phone.swing = 0.8; registerSwing(0.8); }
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

  let ballInSwingZone = false;

  if (match.phase === 'serve_you') {
    ball.pos.set(playerRacketRoot.position.x + 0.35, 1.85 + Math.sin(now * 0.005) * 0.14, PLAYER_Z - 0.65);
    targetRing.material.opacity = 0;
  } else if (match.phase === 'serve_cpu') {
    ball.pos.set(cpu.root.position.x - 0.35, 1.85 + Math.sin(now * 0.005) * 0.14, CPU_Z + 0.5);
    targetRing.material.opacity = 0;
    match.timer -= dt; if (match.timer <= 0) triggerCpuServe();
  } else if (match.phase === 'pause') {
    targetRing.material.opacity = 0;
    match.timer -= dt; if (match.timer <= 0) prepareServe(match.server);
  } else if (match.phase === 'rally') {
    const prevZ = ball.pos.z, prevY = ball.pos.y;
    ball.vel.y += GRAVITY * dt;
    ball.pos.addScaledVector(ball.vel, dt);

    // Show landing ring on player's side so timing is visual & thrilling!
    if (ball.vel.z > 0 && !match.bouncedOpp) {
      const a = 0.5 * GRAVITY, b = ball.vel.y, c = ball.pos.y - BALL_R;
      const disc = b * b - 4 * a * c;
      if (disc >= 0) {
        const tB = (-b - Math.sqrt(disc)) / (2 * a);
        if (tB > 0 && tB < 1.5) {
          targetRing.position.set(ball.pos.x + ball.vel.x * tB, 0.03, ball.pos.z + ball.vel.z * tB);
          targetRing.material.opacity = 0.65;
        }
      }
    } else {
      targetRing.material.opacity = 0;
    }

    // Net check
    if ((prevZ > 0 && ball.pos.z <= 0) || (prevZ < 0 && ball.pos.z >= 0)) {
      if (ball.pos.y < NET_H + BALL_R * 0.5) awardPoint(match.lastHitter === 'you' ? 'cpu' : 'you', 'net');
    }

    // Grass bounce
    if (prevY >= BALL_R && ball.pos.y <= BALL_R && ball.vel.y < 0) {
      ball.pos.y = BALL_R; ball.vel.y = Math.abs(ball.vel.y) * 0.78;
      sound.bounce();
      const inCourt = Math.abs(ball.pos.x) <= COURT_HALF_W + 0.35 && Math.abs(ball.pos.z) <= COURT_HALF_L + 0.35;
      if (!inCourt) {
        awardPoint(match.lastHitter === 'you' ? 'cpu' : 'you');
      } else if ((match.lastHitter === 'you' && ball.pos.z < 0) || (match.lastHitter === 'cpu' && ball.pos.z > 0)) {
        if (match.bouncedOpp) awardPoint(match.lastHitter, match.rally === 1 && match.lastHitter === 'you' ? 'ace' : '');
        else match.bouncedOpp = true;
      }
    }

    // REAL SWING-ONLY Player Hit Detection (NO auto-hit when you don't swing!)
    if (match.lastHitter === 'cpu' && ball.vel.z > 0 && match.cooldown <= 0) {
      ballInSwingZone = ball.pos.z >= PLAYER_Z - 2.6 && ball.pos.z <= PLAYER_Z + 1.3;
      const recentlySwung = (now - phone.lastSwingAt) <= 340;
      if (ballInSwingZone && recentlySwung) {
        const p01 = THREE.MathUtils.clamp(Math.max(phone.swing, 0.45), 0.42, 1.0);
        const aimX = THREE.MathUtils.clamp(-phone.aimX * 4.8 + ball.pos.x * 0.22, -3.7, 3.7);
        launchShot(ball.pos.z, aimX, -4.6 - p01 * 2.8, THREE.MathUtils.lerp(13.8, 21.0, p01), Math.max(1.0, ball.pos.y));
        match.lastHitter = 'you'; match.bouncedOpp = false; match.cooldown = 0.32; match.rally++; match.youSwing = 1;
        sound.hit(p01); sendToPhone({ type: 'hit', intensity: p01 });
        if (p01 > 0.76) sayCommentary('smash');
        else if (match.rally >= 4 && match.rally % 2 === 0) sayCommentary('rally');
        updateScoreUI();
      }
    }

    // CPU hit
    if (match.lastHitter === 'you' && ball.vel.z < 0 && match.cooldown <= 0 && ball.pos.z <= CPU_Z + 1.2 && ball.pos.z >= CPU_Z - 1.3) {
      const d = DIFF[match.diff];
      if (Math.abs(ball.pos.x - cpu.root.position.x) < 2.2) {
        const miss = Math.random() < d.err && match.rally > 2;
        const tx = miss ? (Math.random() < 0.5 ? -5.0 : 5.0) : (Math.random() * 2 - 1) * d.spread;
        launchShot(ball.pos.z, tx, 4.8 + Math.random() * 2.2, d.returnSpd, Math.max(1.0, ball.pos.y));
        match.lastHitter = 'cpu'; match.bouncedOpp = false; match.cooldown = 0.32; match.rally++; match.cpuSwing = 1;
        sound.hit(0.6); updateScoreUI();
      }
    }

    if (Math.abs(ball.pos.z) > COURT_HALF_L + 3.8) {
      const key = match.lastHitter === 'cpu' && match.bouncedOpp ? 'missedSwing' : (match.rally === 1 && match.lastHitter === 'you' && match.bouncedOpp ? 'ace' : '');
      awardPoint(match.bouncedOpp ? match.lastHitter : (match.lastHitter === 'you' ? 'cpu' : 'you'), key);
    }
  }

  // Player's clean foreground 3D racket tracks phone 1:1 (pure quaternion + snappy lateral slide)
  const racketTargetX = match.phase === 'rally' && ball.vel.z > 0
    ? THREE.MathUtils.clamp(ball.pos.x * 0.78 - phone.aimX * 1.4, -3.9, 3.9)
    : THREE.MathUtils.clamp(phone.useMouse ? phone.mouseX * 3.8 : -phone.aimX * 3.8, -3.8, 3.8);
  playerRacketRoot.position.x = THREE.MathUtils.lerp(playerRacketRoot.position.x, racketTargetX, Math.min(1, dt * 20));
  match.youSwing = Math.max(0, match.youSwing - dt * 5.2);
  playerRacketRoot.position.z = PLAYER_Z + 0.35 - Math.sin(match.youSwing * Math.PI) * 0.75;
  playerRacketTilt.quaternion.slerp(phone.targetQ, Math.min(1, dt * 36));
  readyRing.material.opacity = ballInSwingZone ? (0.55 + Math.sin(now * 0.025) * 0.28) : 0;

  // CPU articulated human movement & swing
  const cpuTargetX = match.phase === 'rally' && ball.vel.z < 0
    ? THREE.MathUtils.clamp(ball.pos.x, -COURT_HALF_W, COURT_HALF_W)
    : playerRacketRoot.position.x * 0.55;
  const step = DIFF[match.diff].speed * dt;
  cpu.root.position.x += THREE.MathUtils.clamp(cpuTargetX - cpu.root.position.x, -step, step);
  match.cpuSwing = Math.max(0, match.cpuSwing - dt * 5.0);
  cpu.shoulderR.rotation.x = -0.3 - Math.sin(match.cpuSwing * Math.PI) * 1.4;
  cpu.head.rotation.y = THREE.MathUtils.clamp((ball.pos.x - cpu.root.position.x) * 0.14, -0.5, 0.5);
  cpu.root.position.y = Math.abs(Math.sin(now * 0.008)) * 0.04;

  // Animated seated stadium crowd (shirts + heads bob gently, cheer high on points!)
  if (crowdCheerTimer > 0) crowdCheerTimer = Math.max(0, crowdCheerTimer - dt);
  const amp = crowdCheerTimer > 0 ? 0.24 : 0.035;
  const spd = crowdCheerTimer > 0 ? 0.015 : 0.0025;
  for (let i = 0; i < crowdSpots.length; i++) {
    const sp = crowdSpots[i];
    const bounce = Math.abs(Math.sin(now * spd + sp.phase)) * amp;
    _dummy.rotation.set(0, sp.ry, 0);
    _dummy.position.set(sp.x, sp.y + 0.25 + bounce, sp.z);
    _dummy.updateMatrix();
    crowdTorsoMesh.setMatrixAt(i, _dummy.matrix);
    _dummy.position.set(sp.x, sp.y + 0.69 + bounce, sp.z);
    _dummy.updateMatrix();
    crowdHeadMesh.setMatrixAt(i, _dummy.matrix);
  }
  crowdTorsoMesh.instanceMatrix.needsUpdate = true;
  crowdHeadMesh.instanceMatrix.needsUpdate = true;

  // Ball & shadow
  ballMesh.position.copy(ball.pos);
  ballShadow.position.set(ball.pos.x, 0.02, ball.pos.z);
  ballShadow.scale.setScalar(THREE.MathUtils.clamp(1.2 - ball.pos.y * 0.12, 0.45, 1.3));

  camera.position.x = THREE.MathUtils.lerp(camera.position.x, ball.pos.x * 0.22, Math.min(1, dt * 3));
  camera.lookAt(camera.position.x * 0.35, 1.0, -2.0);

  phone.swing *= Math.pow(0.08, dt);
  swingFillEl.style.width = `${Math.round(Math.min(1, phone.swing) * 100)}%`;
  renderer.render(scene, camera);
}

applyLang(lang);
resetMatch();
initRoom(makeRoom());
requestAnimationFrame(animate);
