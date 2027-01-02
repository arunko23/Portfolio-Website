import * as THREE from 'three';

/* ============================================================================
   Grand Cricket Arena — Phone Bat 3D Stadium
   - Sunny open-air stadium: green striped oval outfield, tan 22-yd pitch,
     white boundary rope, navy perimeter boards, teal bucket-seat stands,
     animated cheering spectators, skyline, floodlights, animated umpire
   - 3D Bowler with run-up + bowling arm wind-up (Easy / Normal / Hard)
   - Foreground English Willow cricket bat mirroring phone gyro 1:1
   - Real runs: 6, 4, 3, 2, 1, Dot, Bowled (flying stumps + bails!)
   - Target Chase (Solo) + Play with Friend (P2 bowling picker + 2-Innings chase)
   - Fireworks + cheering crowd + live EN / नेपाली broadcast commentary
   - Same-origin /tt-signal + /turn-creds + unordered zero-retransmit WebRTC
   ============================================================================ */
const PITCH_L = 19.5;
const BATTER_Z = 9.0;
const BOWLER_Z = -9.0;
const STUMP_Z = 9.95;
const GRAVITY = -16.8;
const BALL_R = 0.095;
const MAX_BALLS = 12; // 2 overs per innings
const MAX_WKTS = 3;
const LANG_KEY = 'games_lang';
const BEST_KEY = 'cricket_best_score';

const DIFF = {
  easy: { label: 'Easy', target: 24, spd: [14.5, 17.8], spin: 0.4, pool: ['good', 'good', 'fast', 'spin'] },
  medium: { label: 'Normal', target: 32, spd: [18.0, 22.0], spin: 1.0, pool: ['good', 'fast', 'short', 'spin', 'yorker'] },
  hard: { label: 'Hard', target: 40, spd: [22.5, 27.5], spin: 1.7, pool: ['fast', 'yorker', 'short', 'spin', 'fast'] }
};

/* ── Live Bilingual Cricket Commentary (EN + नेपाली) ── */
const COMM = {
  welcome: {
    en: [
      'Welcome live to Grand Cricket Arena! Clear skies, loud crowd — swing your phone bat to chase the target!',
      'Pitch is dry and true for big hitting today! Ready for some sixes!'
    ],
    ne: [
      'ग्रान्ड क्रिकेट एरिनामा हार्दिक स्वागत छ! स्टेडियम भरिएको छ — छक्का र चौका हान्न तयार रहनुहोस्!',
      'पिच ब्याटिङको लागि शानदार छ! फोन ब्याट स्विङ गरेर टार्गेट चेज गरौं!'
    ]
  },
  ready: {
    en: ['Bowler marks the run-up. Eyes on the red cherry!', 'Field is set. Swing cleanly as the ball bounces!'],
    ne: ['बलर तयार छन् — रातो बलमा नजर राख्नुहोस्!', 'बल पिचमा खस्नासाथ जोरले ब्याट स्विङ गर्नुहोस्!']
  },
  six: {
    en: ['HUGE SIX! Launched way into the stands — fireworks going off!', 'Out of the stadium! Pure willow perfection — six runs!', 'Dispatched with monstrous power! Maximum six!'],
    ne: ['जबरजस्त छक्का! बल सिधै स्ट्यान्डमा पुग्यो — ६ रन!', 'आतिशबाजी सुरु! कस्तो धमाकेदार छक्का!', 'मैदान बाहिर! शुद्ध टाइमिंग — ६ रन!']
  },
  four: {
    en: ['CRACKING FOUR! Raced straight across the lush outfield to the rope!', 'Shot! Pierced the gap cleanly — four runs!', 'Timed like a dream — bounces into the boundary boards for four!'],
    ne: ['शानदार चौका! बल गोली जस्तै बाउन्ड्री पार भयो — ४ रन!', 'के गजब शट! सिधै चार रन!', 'फिल्ड चिर्दै चौका — दर्शकहरू उफ्रिए!']
  },
  runs: {
    en: ['Quick running between the wickets — smart cricket!', 'Worked nicely into the outfield for runs!', 'Good placement, keeps the scoreboard ticking!'],
    ne: ['राम्रो रनिङ! रन खातामा जोडियो!', 'सटिक शट — आरामले रन बन्यो!', 'राम्रो प्लेसमेन्ट, स्कोर बोर्ड अघि बढ्दै!']
  },
  dot: {
    en: ['Good bowling! Dot ball — no run there.', 'Straight to the fielder — watch the next delivery!'],
    ne: ['राम्रो बलिङ! डट बल — रन बनेन।', 'अर्को बलमा ठूलो शटको प्रयास गरौं!']
  },
  bowled: {
    en: ['CLEAN BOWLED! Timber! Stumps shattered everywhere!', 'Oh what a delivery — crashed right into the wooden stumps!'],
    ne: ['क्लिन बोल्ड! स्टम्पहरू उडेर गए — आउट!', 'खतरनाक बल! सिधै स्टम्पमा ठोक्कियो — विकेट!']
  },
  win: {
    en: ['WHAT A CHASE! Target smashed — the stadium erupts!', 'Victory on the big stage! Fireworks lighting up the sky!'],
    ne: ['शानदार जित! टार्गेट पूरा भयो — स्टेडियम तालीले गुन्जियो!', 'अविश्वसनीय चेज! तपाईं च्याम्पियन बन्नुभयो!']
  },
  lose: {
    en: ['Innings over! So close — step back to the crease for a rematch!', 'Bowlers held their nerve today. Hit Play Again!'],
    ne: ['इनिङ समाप्त! थोरैले टार्गेट छुट्यो — फेरि खेल्न Play Again थिच्नुहोस्!']
  },
  p2Turn: {
    en: ['First innings done! Pass the phone bat to Player 2 to chase the target!', 'Target set! Now Player 2 steps up to the crease!'],
    ne: ['पहिलो इनिङ समाप्त! अब टार्गेट चेज गर्न फोन ब्याट प्लेयर २ लाई दिनुहोस्!']
  }
};
function pick(a) { return a[Math.floor(Math.random() * a.length)]; }

/* ── DOM ── */
const container = document.getElementById('scene-container');
const connPill = document.getElementById('connection-pill');
const connText = document.getElementById('connection-text');
const batterTagEl = document.getElementById('batter-tag');
const runsValEl = document.getElementById('runs-val');
const wktsValEl = document.getElementById('wkts-val');
const oversValEl = document.getElementById('overs-val');
const targetValEl = document.getElementById('target-val');
const needLblEl = document.getElementById('need-lbl');
const needValEl = document.getElementById('need-val');
const thisOverEl = document.getElementById('this-over');
const commTextEl = document.getElementById('commentary-text');
const shotFeedbackEl = document.getElementById('shot-feedback');
const tmPinEl = document.getElementById('tm-pin');
const shotMetaEl = document.getElementById('shot-meta');
const calloutEl = document.getElementById('callout');
const bowlPickerEl = document.getElementById('bowl-picker');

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
const swingFillEl = document.getElementById('swing-fill');

const modeSelect = document.getElementById('mode-select');
const diffSelect = document.getElementById('difficulty');
const btnBowl = document.getElementById('btn-bowl');
const btnRecenter = document.getElementById('btn-recenter');
const btnMouse = document.getElementById('btn-mouse');
const btnReset = document.getElementById('btn-reset');

const modalBackdrop = document.getElementById('modal-backdrop');
const modalEyebrow = document.getElementById('modal-eyebrow');
const modalTitle = document.getElementById('modal-title');
const modalScore = document.getElementById('modal-score');
const modalSub = document.getElementById('modal-sub');
const statSixes = document.getElementById('stat-sixes');
const statFours = document.getElementById('stat-fours');
const statBest = document.getElementById('stat-best');
const btnModalCta = document.getElementById('btn-modal-cta');

/* ── Procedural Cricket Audio ── */
const sound = {
  ctx: null, noiseBuf: null, muted: false,
  ensure() {
    if (this.muted) return null;
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) {
        this.ctx = new AC();
        const len = Math.floor(this.ctx.sampleRate * 1.2);
        this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
        const d = this.noiseBuf.getChannelData(0);
        for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    return this.ctx;
  },
  whoosh(p = 0.65) {
    const ctx = this.ensure(); if (!ctx || !this.noiseBuf) return;
    const t = ctx.currentTime;
    const n = ctx.createBufferSource(); n.buffer = this.noiseBuf;
    const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.Q.setValueAtTime(1.4, t);
    f.frequency.setValueAtTime(220, t);
    f.frequency.exponentialRampToValueAtTime(840 + p * 600, t + 0.08);
    f.frequency.exponentialRampToValueAtTime(240, t + 0.22);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(0.14 + p * 0.12, t + 0.06);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.23);
    n.connect(f).connect(g).connect(ctx.destination); n.start(t); n.stop(t + 0.24);
  },
  batCrack(p = 0.8) {
    const ctx = this.ensure(); if (!ctx) return;
    const t = ctx.currentTime;
    // Crisp hollow English-willow wood knock!
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'triangle';
    o.frequency.setValueAtTime(340 + p * 210, t);
    o.frequency.exponentialRampToValueAtTime(95, t + 0.075);
    g.gain.setValueAtTime(0.36 + p * 0.28, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.095);
    o.connect(g).connect(ctx.destination); o.start(t); o.stop(t + 0.1);
    const o2 = ctx.createOscillator(), g2 = ctx.createGain();
    o2.type = 'sine';
    o2.frequency.setValueAtTime(960 + p * 420, t);
    o2.frequency.exponentialRampToValueAtTime(380, t + 0.045);
    g2.gain.setValueAtTime(0.14 + p * 0.12, t);
    g2.gain.exponentialRampToValueAtTime(0.001, t + 0.055);
    o2.connect(g2).connect(ctx.destination); o2.start(t); o2.stop(t + 0.06);
  },
  bounce() {
    const ctx = this.ensure(); if (!ctx) return;
    const t = ctx.currentTime;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'sine'; o.frequency.setValueAtTime(190, t); o.frequency.exponentialRampToValueAtTime(70, t + 0.06);
    g.gain.setValueAtTime(0.14, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.075);
    o.connect(g).connect(ctx.destination); o.start(t); o.stop(t + 0.08);
  },
  stumps() {
    const ctx = this.ensure(); if (!ctx) return;
    const t = ctx.currentTime;
    [520, 690, 440, 810].forEach((freq, i) => {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = 'square'; o.frequency.setValueAtTime(freq, t + i * 0.035);
      o.frequency.exponentialRampToValueAtTime(freq * 0.55, t + i * 0.035 + 0.09);
      g.gain.setValueAtTime(0.08, t + i * 0.035); g.gain.exponentialRampToValueAtTime(0.001, t + i * 0.035 + 0.11);
      o.connect(g).connect(ctx.destination); o.start(t + i * 0.035); o.stop(t + i * 0.035 + 0.12);
    });
  },
  crowdCheer(big = false) {
    const ctx = this.ensure(); if (!ctx || !this.noiseBuf) return;
    const t = ctx.currentTime;
    const n = ctx.createBufferSource(); n.buffer = this.noiseBuf;
    const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.setValueAtTime(920, t); f.Q.setValueAtTime(0.55, t);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(big ? 0.24 : 0.12, t + 0.12);
    g.gain.exponentialRampToValueAtTime(0.001, t + (big ? 1.15 : 0.55));
    n.connect(f).connect(g).connect(ctx.destination); n.start(t); n.stop(t + 1.2);
  }
};
btnMute.addEventListener('click', () => {
  sound.muted = !sound.muted;
  if (!sound.muted) sound.ensure();
  iconSoundOn.hidden = sound.muted; iconSoundOff.hidden = !sound.muted;
});

/* ── Live Voice Commentary (EN + नेपाली, ON by default) ── */
let lang = localStorage.getItem(LANG_KEY) === 'ne' ? 'ne' : 'en';
let voiceOn = true, speechUnlocked = false, pendingSpeechLine = null, cachedVoices = [], speakTimer = null;
function refreshVoices() { try { cachedVoices = window.speechSynthesis?.getVoices() || []; } catch {} }
if ('speechSynthesis' in window) {
  refreshVoices();
  window.speechSynthesis.addEventListener?.('voiceschanged', refreshVoices);
}
function speakLine(line) {
  if (!voiceOn || !('speechSynthesis' in window)) return;
  try {
    refreshVoices();
    const synth = window.speechSynthesis;
    if (speakTimer) { clearTimeout(speakTimer); speakTimer = null; }
    const busy = synth.speaking || synth.pending;
    if (busy) synth.cancel();
    const fire = () => {
      try {
        synth.resume();
        const u = new SpeechSynthesisUtterance(line);
        const v = lang === 'ne'
          ? (cachedVoices.find((x) => /^ne/i.test(x.lang)) || cachedVoices.find((x) => /^hi-IN/i.test(x.lang)) || cachedVoices.find((x) => /^hi/i.test(x.lang)))
          : (cachedVoices.find((x) => /en-GB/i.test(x.lang)) || cachedVoices.find((x) => /en-US/i.test(x.lang)) || cachedVoices.find((x) => /^en/i.test(x.lang)));
        if (v) { u.voice = v; u.lang = v.lang; }
        else u.lang = lang === 'ne' ? 'hi-IN' : 'en-GB';
        u.rate = lang === 'ne' ? 0.98 : 1.05;
        u.onstart = () => btnVoice.classList.add('speaking');
        u.onend = () => btnVoice.classList.remove('speaking');
        u.onerror = () => btnVoice.classList.remove('speaking');
        synth.speak(u);
      } catch { btnVoice.classList.remove('speaking'); }
    };
    if (busy) speakTimer = setTimeout(fire, 45); else fire();
  } catch {}
}
function unlockSpeech() {
  sound.ensure();
  if (!speechUnlocked) {
    speechUnlocked = true;
    if (pendingSpeechLine) { const l = pendingSpeechLine; pendingSpeechLine = null; speakLine(l); }
  } else if ('speechSynthesis' in window && window.speechSynthesis.paused) { try { window.speechSynthesis.resume(); } catch {} }
}
window.addEventListener('pointerdown', unlockSpeech, { passive: true });
window.addEventListener('keydown', unlockSpeech, { passive: true });
function sayCommentary(key, extra = '') {
  const e = COMM[key]; if (!e) return;
  const line = pick(e[lang] || e.en) + (extra ? ` ${extra}` : '');
  commTextEl.textContent = line;
  if (speechUnlocked) speakLine(line); else pendingSpeechLine = line;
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
  if (typeof updateHUD === 'function' && batterTagEl) updateHUD();
}
langEnBtn.addEventListener('click', () => { applyLang('en'); unlockSpeech(); sayCommentary('welcome'); });
langNeBtn.addEventListener('click', () => { applyLang('ne'); unlockSpeech(); sayCommentary('welcome'); });
btnVoice.addEventListener('click', () => {
  voiceOn = !voiceOn; unlockSpeech(); applyLang(lang);
  if (voiceOn) sayCommentary('welcome');
  else { btnVoice.classList.remove('speaking'); try { window.speechSynthesis?.cancel(); } catch {} }
});

/* ============================================================================
   Sunny 3D Cricket Stadium (Oval Outfield + Tan Pitch + Crowd + Fireworks)
   ============================================================================ */
const scene = new THREE.Scene();
function createSkyTex() {
  const c = document.createElement('canvas'); c.width = 64; c.height = 512;
  const ctx = c.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, 0, 512);
  g.addColorStop(0.0, '#2563eb'); g.addColorStop(0.4, '#5ba7ee'); g.addColorStop(0.7, '#b5dcfb'); g.addColorStop(1.0, '#e3f2fd');
  ctx.fillStyle = g; ctx.fillRect(0, 0, 64, 512);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
scene.background = createSkyTex();
scene.fog = new THREE.Fog(0xd8edfc, 44, 110);

const camera = new THREE.PerspectiveCamera(48, window.innerWidth / window.innerHeight, 0.1, 160);
camera.position.set(0, 3.2, BATTER_Z + 5.8);
camera.lookAt(0, 0.9, -4.5);

const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
container.appendChild(renderer.domElement);

scene.add(new THREE.HemisphereLight(0xf0f8ff, 0x166534, 1.35));
const sun = new THREE.DirectionalLight(0xfffbeb, 1.65);
sun.position.set(16, 26, 14); scene.add(sun);

// Lush striped cricket outfield
function createOutfieldTex() {
  const c = document.createElement('canvas'); c.width = 1024; c.height = 1024;
  const ctx = c.getContext('2d');
  for (let i = 0; i < 16; i++) {
    ctx.fillStyle = i % 2 === 0 ? '#2f9142' : '#39a54d';
    ctx.fillRect(0, i * 64, 1024, 65);
  }
  ctx.strokeStyle = 'rgba(255,255,255,0.42)'; ctx.lineWidth = 4;
  ctx.setLineDash([12, 12]);
  ctx.beginPath(); ctx.arc(512, 512, 265, 0, Math.PI * 2); ctx.stroke(); // 30-yard circle
  ctx.setLineDash([]);
  ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 10;
  ctx.beginPath(); ctx.arc(512, 512, 470, 0, Math.PI * 2); ctx.stroke(); // boundary rope
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
const outfield = new THREE.Mesh(
  new THREE.CircleGeometry(30, 48),
  new THREE.MeshStandardMaterial({ map: createOutfieldTex(), roughness: 0.92 })
);
outfield.rotation.x = -Math.PI / 2; outfield.position.y = -0.02;
scene.add(outfield);

// Tan 22-yard cricket pitch with crisp white popping & return creases
function createPitchTex() {
  const c = document.createElement('canvas'); c.width = 256; c.height = 1024;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#d6b27f'; ctx.fillRect(0, 0, 256, 1024);
  for (let i = 0; i < 3500; i++) {
    ctx.fillStyle = Math.random() > 0.5 ? 'rgba(255,240,210,0.16)' : 'rgba(130,90,45,0.16)';
    ctx.fillRect(Math.random() * 256, Math.random() * 1024, 3, 2);
  }
  ctx.fillStyle = '#ffffff';
  // Far bowling/popping creases
  ctx.fillRect(10, 46, 236, 8); ctx.fillRect(10, 104, 236, 8);
  // Near popping/bowling creases
  ctx.fillRect(10, 912, 236, 8); ctx.fillRect(10, 970, 236, 8);
  ctx.fillRect(28, 46, 6, 66); ctx.fillRect(222, 46, 6, 66);
  ctx.fillRect(28, 912, 6, 66); ctx.fillRect(222, 912, 6, 66);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
const pitch = new THREE.Mesh(
  new THREE.PlaneGeometry(3.4, PITCH_L + 3.0),
  new THREE.MeshStandardMaterial({ map: createPitchTex(), roughness: 0.94 })
);
pitch.rotation.x = -Math.PI / 2; scene.add(pitch);

// Navy-blue curved boundary wall + original branding
function createBannerTex() {
  const c = document.createElement('canvas'); c.width = 1024; c.height = 128;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#0d2666'; ctx.fillRect(0, 0, 1024, 128);
  ctx.fillStyle = '#f97316'; ctx.fillRect(0, 0, 1024, 10);
  const words = ['GRAND CRICKET', 'SIX ZONE', 'LIVE STADIUM', 'OPEN ARENA'];
  const step = 1024 / words.length;
  words.forEach((w, i) => {
    ctx.fillStyle = '#f8fafc'; ctx.font = '800 28px Fredoka, Arial, sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(w, i * step + step / 2, 68);
  });
  const t = new THREE.CanvasTexture(c); t.wrapS = THREE.RepeatWrapping; t.repeat.set(-5, 1); t.colorSpace = THREE.SRGBColorSpace; return t;
}
const boundWall = new THREE.Mesh(
  new THREE.CylinderGeometry(28.6, 28.6, 1.8, 48, 1, true, Math.PI * 0.45, Math.PI * 1.1),
  new THREE.MeshBasicMaterial({ map: createBannerTex(), side: THREE.BackSide })
);
boundWall.position.y = 0.9; scene.add(boundWall);

// Tiered teal bucket-seat stands wrapping behind the bowler + cheering crowd!
const tealMat = new THREE.MeshStandardMaterial({ color: 0x2a6c5a, roughness: 0.8 });
const crowdSpots = [];
for (let tier = 0; tier < 4; tier++) {
  const r = 30.2 + tier * 1.35;
  const y = 2.0 + tier * 0.95;
  const ring = new THREE.Mesh(
    new THREE.CylinderGeometry(r, r - 0.5, 0.96, 40, 1, true, Math.PI * 0.48, Math.PI * 1.04),
    new THREE.MeshStandardMaterial({ color: tier % 2 === 0 ? 0x235c4d : 0x2d7460, side: THREE.BackSide, roughness: 0.85 })
  );
  ring.position.y = y; scene.add(ring);
  const count = 42;
  for (let i = 0; i < count; i++) {
    if (i % 10 === 0 || Math.random() < 0.25) continue;
    const ang = Math.PI * 0.5 + (i / (count - 1)) * Math.PI;
    const sx = Math.sin(ang) * (r - 0.35), sz = Math.cos(ang) * (r - 0.35);
    crowdSpots.push({ x: sx, y: y + 0.15, z: -Math.abs(sz), ry: ang, phase: Math.random() * 6.28 });
  }
}
const torsoGeo = new THREE.BoxGeometry(0.46, 0.52, 0.28);
const headGeo = new THREE.SphereGeometry(0.17, 10, 8);
const crowdTorso = new THREE.InstancedMesh(torsoGeo, new THREE.MeshLambertMaterial({ color: 0xffffff }), crowdSpots.length);
const crowdHead = new THREE.InstancedMesh(headGeo, new THREE.MeshLambertMaterial({ color: 0xffffff }), crowdSpots.length);
const shirts = [0xf8fafc, 0x0ea5e9, 0xf97316, 0xef4444, 0xfacc15, 0x10b981, 0x8b5cf6, 0xfda4af];
const skins = [0xf1c27d, 0xe0ac69, 0xc68642, 0x8d5524];
const _d = new THREE.Object3D(), _c = new THREE.Color();
crowdSpots.forEach((sp, i) => {
  _c.setHex(shirts[i % shirts.length]); crowdTorso.setColorAt(i, _c);
  _c.setHex(skins[i % skins.length]); crowdHead.setColorAt(i, _c);
});
crowdTorso.instanceColor.needsUpdate = true; crowdHead.instanceColor.needsUpdate = true;
scene.add(crowdTorso, crowdHead);
let crowdCheerTimer = 0;

// Distant city skyline & floodlights
const towerMat = new THREE.MeshLambertMaterial({ color: 0xdbeafe });
[[-24, 12, -40, 4, 14], [-12, 10, -44, 5, 10], [16, 13, -42, 4.5, 16], [26, 15, -36, 4, 18]].forEach(([x, y, z, w, h]) => {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, 3.8), towerMat); m.position.set(x, y, z); scene.add(m);
});
const poleMat = new THREE.MeshStandardMaterial({ color: 0x334155, metalness: 0.5 });
[[-19, -24], [19, -24], [-25, -8], [25, -8]].forEach(([x, z]) => {
  const p = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.28, 15, 8), poleMat); p.position.set(x, 7.5, z); scene.add(p);
  const lamp = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.8, 0.25), new THREE.MeshBasicMaterial({ color: 0xfefce8 }));
  lamp.position.set(x, 15, z + 0.2); scene.add(lamp);
});

// Wooden Cricket Stumps + Bails (striker's end stumps fly apart when BOWLED!)
const woodMat = new THREE.MeshStandardMaterial({ color: 0xfde68a, roughness: 0.65 });
const strikerStumps = [];
[-0.22, 0, 0.22].forEach((ox) => {
  const st = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.78, 8), woodMat);
  st.position.set(ox, 0.39, STUMP_Z);
  scene.add(st);
  strikerStumps.push({ mesh: st, homeX: ox, vel: new THREE.Vector3(), rotVel: new THREE.Vector3(), flying: false });
});
[-0.22, 0, 0.22].forEach((ox) => {
  const st = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.78, 8), woodMat);
  st.position.set(ox, 0.39, BOWLER_Z - 0.6); scene.add(st);
});
function resetStumps() {
  strikerStumps.forEach((s) => {
    s.flying = false; s.vel.set(0, 0, 0); s.rotVel.set(0, 0, 0);
    s.mesh.position.set(s.homeX, 0.39, STUMP_Z); s.mesh.rotation.set(0, 0, 0);
  });
}
function shatterStumps() {
  strikerStumps.forEach((s, idx) => {
    s.flying = true;
    s.vel.set((idx - 1) * 2.4 + (Math.random() - 0.5) * 1.2, 4.2 + Math.random() * 2.0, 4.5 + Math.random() * 2.2);
    s.rotVel.set(8 + Math.random() * 6, (idx - 1) * 5, (Math.random() - 0.5) * 8);
  });
}

// Standing Umpire (raises arms on SIX / finger on OUT!)
const umpire = (() => {
  const g = new THREE.Group();
  const shirt = new THREE.MeshStandardMaterial({ color: 0xf8fafc });
  const pants = new THREE.MeshStandardMaterial({ color: 0x0f172a });
  const skin = new THREE.MeshStandardMaterial({ color: 0xd9a074 });
  const legs = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.9, 0.24), pants); legs.position.y = 0.45; g.add(legs);
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.62, 0.26), shirt); body.position.y = 1.2; g.add(body);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.18, 10, 8), skin); head.position.y = 1.72; g.add(head);
  const hat = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.06, 12), shirt); hat.position.y = 1.88; g.add(hat);
  const armL = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.52, 0.12), shirt); armL.position.set(-0.32, 1.25, 0); g.add(armL);
  const armR = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.52, 0.12), shirt); armR.position.set(0.32, 1.25, 0); g.add(armR);
  g.position.set(-0.95, 0, BOWLER_Z - 1.4);
  scene.add(g);
  return { root: g, armL, armR, signal: 'none', timer: 0 };
})();

// Articulated 3D Bowler at far end
const bowler = (() => {
  const root = new THREE.Group();
  const skin = new THREE.MeshStandardMaterial({ color: 0xd99b6d });
  const kit = new THREE.MeshStandardMaterial({ color: 0x0ea5e9 });
  const trim = new THREE.MeshStandardMaterial({ color: 0x0d2666 });
  const legL = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.085, 0.92, 8), trim); legL.position.set(-0.17, 0.46, 0);
  const legR = legL.clone(); legR.position.x = 0.17; root.add(legL, legR);
  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.72, 0.3), kit); torso.position.y = 1.28; root.add(torso);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.2, 12, 10), skin); head.position.y = 1.88; root.add(head);
  const armR = new THREE.Group(); armR.position.set(0.38, 1.56, 0);
  const armM = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.06, 0.65, 8), skin); armM.position.y = -0.32; armR.add(armM);
  root.add(armR);
  root.position.set(0.45, 0, BOWLER_Z - 3.5);
  scene.add(root);
  return { root, armR, legL, legR };
})();

// Foreground English Willow Cricket Bat (mirrors phone gyro 1:1!)
function createWillowBat() {
  const g = new THREE.Group();
  // Taped handle (bottom anchored at grip!)
  const handle = new THREE.Mesh(
    new THREE.CylinderGeometry(0.052, 0.056, 0.62, 12),
    new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.7 })
  );
  handle.position.y = 0.31; g.add(handle);
  const gripRing = new THREE.Mesh(
    new THREE.CylinderGeometry(0.056, 0.056, 0.12, 12),
    new THREE.MeshBasicMaterial({ color: 0x38bdf8 })
  );
  gripRing.position.y = 0.56; g.add(gripRing);
  // Contoured willow blade
  const blade = new THREE.Mesh(
    new THREE.BoxGeometry(0.28, 1.18, 0.085),
    new THREE.MeshStandardMaterial({ color: 0xe6be83, roughness: 0.42 })
  );
  blade.position.y = 1.18; g.add(blade);
  // Sticker accent stripe
  const stripe = new THREE.Mesh(
    new THREE.BoxGeometry(0.22, 0.45, 0.092),
    new THREE.MeshBasicMaterial({ color: 0x0d2666 })
  );
  stripe.position.y = 1.38; g.add(stripe);
  const flash = new THREE.Mesh(
    new THREE.PlaneGeometry(0.38, 0.75),
    new THREE.MeshBasicMaterial({ color: 0xfef08a, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false })
  );
  flash.position.set(0, 1.18, 0.06); g.add(flash);
  return { group: g, flash };
}

const batRoot = new THREE.Group();
batRoot.position.set(0, 0.25, BATTER_Z);
scene.add(batRoot);
const batSwingPivot = new THREE.Group();
batRoot.add(batSwingPivot);
const willowBat = createWillowBat();
willowBat.group.scale.setScalar(1.18);
batSwingPivot.add(willowBat.group);

const swingArcMat = new THREE.MeshBasicMaterial({ color: 0xfef08a, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false });
const swingArc = new THREE.Mesh(new THREE.RingGeometry(0.8, 1.55, 28, 1, -Math.PI * 0.5, Math.PI), swingArcMat);
swingArc.position.set(0, 1.25, -0.2); swingArc.rotation.x = -0.35;
batRoot.add(swingArc);

// Pitch bounce target ring (shows delivery length: green=full/good, orange=short, red=yorker!)
const pitchRing = new THREE.Mesh(
  new THREE.RingGeometry(0.3, 0.48, 22),
  new THREE.MeshBasicMaterial({ color: 0xfacc15, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false })
);
pitchRing.rotation.x = -Math.PI / 2; pitchRing.position.y = 0.03;
scene.add(pitchRing);

// Red leather cricket ball + white seam + speed comet trail
const ballMesh = new THREE.Mesh(
  new THREE.SphereGeometry(BALL_R, 14, 12),
  new THREE.MeshStandardMaterial({ color: 0xb91c1c, roughness: 0.35 })
);
const seam = new THREE.Mesh(
  new THREE.TorusGeometry(BALL_R + 0.002, 0.011, 6, 18),
  new THREE.MeshBasicMaterial({ color: 0xffffff })
);
ballMesh.add(seam);
scene.add(ballMesh);

const ballShadow = new THREE.Mesh(
  new THREE.CircleGeometry(0.18, 12),
  new THREE.MeshBasicMaterial({ color: 0x3b260b, transparent: true, opacity: 0.42, depthWrite: false })
);
ballShadow.rotation.x = -Math.PI / 2; ballShadow.position.y = 0.02; scene.add(ballShadow);

const TRAIL_N = 10;
const ballTrail = Array.from({ length: TRAIL_N }, (_, i) => {
  const m = new THREE.Mesh(
    new THREE.SphereGeometry(BALL_R * (0.9 - i * 0.06), 8, 6),
    new THREE.MeshBasicMaterial({ color: 0xfef08a, transparent: true, opacity: 0, depthWrite: false })
  );
  scene.add(m); return m;
});
const trailHist = Array.from({ length: TRAIL_N }, () => new THREE.Vector3(0, -10, 0));

// Fireworks particle pool for SIXES & Target Victory!
const fwPool = Array.from({ length: 48 }, () => {
  const m = new THREE.Mesh(
    new THREE.SphereGeometry(0.24, 6, 6),
    new THREE.MeshBasicMaterial({ color: 0xfacc15, transparent: true, opacity: 0, depthWrite: false })
  );
  scene.add(m); return { m, v: new THREE.Vector3(), life: 0 };
});
let fwIdx = 0;
function launchFireworks(bursts = 2) {
  const cols = [0xfacc15, 0xf97316, 0x38bdf8, 0x4ade80, 0xf43f5e, 0xffffff];
  for (let b = 0; b < bursts; b++) {
    const cx = (Math.random() - 0.5) * 26, cy = 10 + Math.random() * 6, cz = -24 - Math.random() * 10;
    const col = cols[Math.floor(Math.random() * cols.length)];
    for (let i = 0; i < 16; i++) {
      const p = fwPool[fwIdx++ % fwPool.length];
      p.m.material.color.setHex(col);
      p.m.position.set(cx, cy, cz);
      const a = Math.random() * 6.28, e = (Math.random() - 0.2) * 1.4, sp = 4 + Math.random() * 7;
      p.v.set(Math.cos(a) * Math.cos(e) * sp, Math.sin(e) * sp + 2, Math.sin(a) * sp * 0.4);
      p.life = 1.1;
    }
  }
}

/* ── Game State ── */
const ROPE_R = 27.6; // Boundary rope radius for REAL physics 4s & 6s!
const ball = {
  pos: new THREE.Vector3(0, 1.5, BOWLER_Z),
  vel: new THREE.Vector3(),
  bounced: false, spinX: 0, tHit: 0,
  hitBounces: 0, hitResolved: false, hitStart: new THREE.Vector3()
};
const state = {
  mode: 'solo', diff: 'medium', deliveryPick: 'good',
  innings: 1, p1Runs: 0, p1Wkts: 0,
  runs: 0, wkts: 0, balls: 0, target: DIFF.medium.target,
  sixes: 0, fours: 0, best: Number(localStorage.getItem(BEST_KEY) || 0),
  recent: [],
  phase: 'idle', // idle | runup | bowled | hit | pause | handoff | over
  timer: 0, hitStop: 0,
  batSwing: 0, swingArcA: 0, impactFlash: 0, camPunch: 0,
  simTime: 0, hitMade: false, lastShotBig: false
};
let shotFbTimer = null;
function showShotFeedback(delta, label, kmh, isLoft) {
  const pct = THREE.MathUtils.clamp(50 + (delta / 0.28) * 48, 4, 96);
  tmPinEl.style.left = `${pct}%`;
  const elev = isLoft ? (lang === 'ne' ? 'हावामा' : 'LOFT') : (lang === 'ne' ? 'जमिनमा' : 'GROUND');
  shotMetaEl.textContent = `${label} · ${kmh} km/h · ${elev}`;
  shotFeedbackEl.hidden = false;
  if (shotFbTimer) clearTimeout(shotFbTimer);
  shotFbTimer = setTimeout(() => { shotFeedbackEl.hidden = true; }, 2400);
}

function updateHUD() {
  batterTagEl.textContent = state.mode === 'friend'
    ? (state.innings === 1 ? 'P1' : 'P2')
    : (lang === 'ne' ? 'तपाईं' : 'YOU');
  runsValEl.textContent = String(state.runs);
  wktsValEl.textContent = String(state.wkts);
  const ov = `${Math.floor(state.balls / 6)}.${state.balls % 6}`;
  oversValEl.textContent = `${ov} / ${MAX_BALLS / 6}.0 OV`;
  if (state.mode === 'friend' && state.innings === 1) {
    targetValEl.textContent = '1ST INNINGS';
    needLblEl.textContent = lang === 'ne' ? 'बाँकी बल' : 'BALLS LEFT';
    needValEl.textContent = `${MAX_BALLS - state.balls} left`;
  } else {
    targetValEl.textContent = `TARGET ${state.target}`;
    const needR = Math.max(0, state.target - state.runs);
    const needB = Math.max(0, MAX_BALLS - state.balls);
    needLblEl.textContent = lang === 'ne' ? 'जित्न बाँकी' : 'TO WIN';
    needValEl.textContent = needR === 0 ? (lang === 'ne' ? 'जित!' : 'WON!') : `${needR} off ${needB}`;
  }
  thisOverEl.innerHTML = state.recent.slice(-6).map((c) => {
    const cls = c === '6' ? 'six' : c === '4' ? 'four' : c === 'W' ? 'wkt' : 'dot';
    return `<span class="ball-chip ${cls}">${c}</span>`;
  }).join('');
  bowlPickerEl.hidden = state.mode !== 'friend';
  sendToPhone({ type: 'score', scoreText: `${state.runs}/${state.wkts} (${ov})` });
}

let calloutT = null;
function showCallout(txt, cls = '', ms = 1100) {
  calloutEl.textContent = txt; calloutEl.className = `callout ${cls}`.trim(); calloutEl.hidden = false;
  if (calloutT) clearTimeout(calloutT);
  calloutT = setTimeout(() => { calloutEl.hidden = true; }, ms);
}

function resetMatch(full = true) {
  if (full) {
    state.innings = 1; state.p1Runs = 0; state.p1Wkts = 0;
    state.target = state.mode === 'solo' ? DIFF[state.diff].target : 999;
  }
  state.runs = 0; state.wkts = 0; state.balls = 0;
  state.sixes = 0; state.fours = 0; state.recent = [];
  state.phase = 'idle'; state.timer = 0; state.hitMade = false;
  resetStumps(); modalBackdrop.hidden = true;
  ball.pos.set(0.45, 1.5, BOWLER_Z); ball.vel.set(0, 0, 0);
  updateHUD();
  sayCommentary(state.mode === 'friend' && state.innings === 2 ? 'ready' : 'welcome');
}

function endInningsOrMatch() {
  if (state.mode === 'friend' && state.innings === 1) {
    state.p1Runs = state.runs; state.p1Wkts = state.wkts;
    state.target = state.p1Runs + 1;
    state.phase = 'handoff';
    modalEyebrow.textContent = lang === 'ne' ? 'पहिलो इनिङ समाप्त' : 'INNINGS 1 COMPLETE';
    modalTitle.textContent = lang === 'ne' ? `प्लेयर २ को पालो!` : `Player 2's Turn!`;
    modalScore.textContent = `${state.p1Runs}/${state.p1Wkts}`;
    modalSub.textContent = lang === 'ne' ? `जित्नको लागि टार्गेट: ${state.target} रन (${MAX_BALLS} बल)` : `Pass phone bat to Player 2 — Target: ${state.target} runs in ${MAX_BALLS} balls`;
    statSixes.textContent = String(state.sixes); statFours.textContent = String(state.fours); statBest.textContent = String(state.best);
    btnModalCta.textContent = lang === 'ne' ? 'प्लेयर २ सुरु गर्नुहोस्' : 'Start Player 2 Chase';
    modalBackdrop.hidden = false;
    sayCommentary('p2Turn');
    return;
  }

  state.phase = 'over';
  if (state.runs > state.best) { state.best = state.runs; localStorage.setItem(BEST_KEY, String(state.best)); }
  const chased = state.runs >= state.target;
  const tied = state.mode === 'friend' && state.runs === state.p1Runs;
  if (chased) { sound.crowdCheer(true); launchFireworks(4); crowdCheerTimer = 3.0; }
  modalEyebrow.textContent = lang === 'ne' ? 'खेल समाप्त' : 'MATCH COMPLETE';
  modalTitle.textContent = state.mode === 'friend'
    ? (tied ? (lang === 'ne' ? 'म्याच बराबर!' : 'Match Tied!') : (chased ? (lang === 'ne' ? 'प्लेयर २ विजयी!' : 'Player 2 Wins!') : (lang === 'ne' ? 'प्लेयर १ विजयी!' : 'Player 1 Wins!')))
    : (chased ? (lang === 'ne' ? 'टार्गेट पूरा — तपाईं विजयी!' : 'You Chased It!') : (lang === 'ne' ? 'टार्गेट छुट्यो!' : 'Target Missed'));
  modalScore.textContent = `${state.runs}/${state.wkts}`;
  modalSub.textContent = chased ? (lang === 'ne' ? `${MAX_BALLS - state.balls} बल बाँकी छँदै जित्नुभयो!` : `Won with ${MAX_BALLS - state.balls} balls remaining!`) : (lang === 'ne' ? `टार्गेट: ${state.target} रन` : `Target was ${state.target} runs`);
  statSixes.textContent = String(state.sixes); statFours.textContent = String(state.fours); statBest.textContent = String(state.best);
  btnModalCta.textContent = lang === 'ne' ? 'फेरि खेल्नुहोस्' : 'Play Again';
  modalBackdrop.hidden = false;
  sayCommentary(chased ? 'win' : 'lose');
}

function startNextBall() {
  unlockSpeech();
  if (state.phase === 'over' || state.phase === 'handoff') return;
  if (state.phase !== 'idle' && state.phase !== 'pause') return;
  if (state.balls >= MAX_BALLS || state.wkts >= MAX_WKTS || (state.runs >= state.target && !(state.mode === 'friend' && state.innings === 1))) {
    endInningsOrMatch(); return;
  }
  resetStumps();
  state.phase = 'runup'; state.timer = 0.72; state.hitMade = false; state.lastShotBig = false;
  bowler.root.position.set(0.45, 0, BOWLER_Z - 4.2);
  pitchRing.material.opacity = 0;
  sayCommentary('ready');
}

function releaseDelivery() {
  const d = DIFF[state.diff];
  const type = state.mode === 'friend' ? state.deliveryPick : pick(d.pool);
  const spd = d.spd[0] + Math.random() * (d.spd[1] - d.spd[0]);
  let bounceZ = 5.4, ringCol = 0xfacc15, spinX = 0;
  if (type === 'yorker') { bounceZ = 8.4; ringCol = 0xef4444; }
  else if (type === 'short') { bounceZ = 1.6; ringCol = 0xf97316; }
  else if (type === 'fast') { bounceZ = 6.2; ringCol = 0x38bdf8; }
  else if (type === 'spin') { bounceZ = 4.6; ringCol = 0xa3e635; spinX = (Math.random() < 0.5 ? -1 : 1) * (1.8 + d.spin * 1.4); }
  const targetX = (Math.random() - 0.5) * (type === 'good' ? 0.35 : 0.75);
  const startPos = new THREE.Vector3(0.45, 2.05, BOWLER_Z + 0.4);
  const finalSpd = type === 'fast' ? spd + 2.8 : (type === 'spin' ? spd - 3.2 : spd);
  const tB = Math.abs(bounceZ - startPos.z) / finalSpd;
  const vy = (BALL_R - startPos.y - 0.5 * GRAVITY * tB * tB) / tB;
  const vx = (targetX - startPos.x) / tB;
  ball.pos.copy(startPos);
  ball.vel.set(vx, vy, finalSpd);
  ball.bounced = false; ball.spinX = spinX;
  ball.tHit = state.simTime + (Math.abs(BATTER_Z - startPos.z) / finalSpd);
  pitchRing.position.set(targetX, 0.03, bounceZ);
  pitchRing.material.color.setHex(ringCol); pitchRing.material.opacity = 0.78;
  state.phase = 'bowled';
  sound.whoosh(0.5);
}

function recordOutcome(runs, label, isWkt = false, keepFlight = false) {
  state.balls++;
  if (isWkt) {
    state.wkts++; state.recent.push('W');
    sound.stumps(); sound.crowdCheer(true); crowdCheerTimer = 2.0;
    umpire.signal = 'out'; umpire.timer = 2.0;
    showCallout(lang === 'ne' ? 'बोल्ड आउट!' : 'BOWLED OUT!', 'out', 1350);
    sayCommentary('bowled');
    sendToPhone({ type: 'bomb' });
  } else {
    state.runs += runs;
    state.recent.push(String(runs));
    if (runs === 6) {
      state.sixes++; sound.crowdCheer(true); launchFireworks(2); crowdCheerTimer = 2.4;
      umpire.signal = 'six'; umpire.timer = 2.1;
      showCallout(lang === 'ne' ? 'छक्का! ६ रन!' : 'MASSIVE SIX!', 'six', 1300);
      sayCommentary('six');
    } else if (runs === 4) {
      state.fours++; sound.crowdCheer(true); crowdCheerTimer = 1.8;
      umpire.signal = 'four'; umpire.timer = 1.8;
      showCallout(lang === 'ne' ? 'चौका! ४ रन!' : 'CRACKING FOUR!', 'four', 1150);
      sayCommentary('four');
    } else if (runs > 0) {
      showCallout(`${runs} ${lang === 'ne' ? 'रन!' : (runs === 1 ? 'RUN' : 'RUNS')}`, '', 900);
      sayCommentary('runs', `${runs}.`);
    } else {
      showCallout(lang === 'ne' ? 'डट बल' : 'DOT BALL', '', 800);
      sayCommentary('dot');
    }
  }
  updateHUD();
  state.phase = keepFlight ? 'hit' : 'pause';
  state.timer = keepFlight ? (runs >= 6 ? 1.85 : (runs === 4 ? 1.45 : 1.05)) : (isWkt ? 1.75 : 1.0);
}

/* ── Phone Motion: 1:1 Gyro Bat + Timing, Speed & Bat-Angle Shot Control ── */
const phone = {
  connected: false, useMouse: false, hasOrient: false,
  packetsThisSec: 0, lastPacketAt: 0, lastSeq: -1, oneWayMs: null, rttMs: null,
  rawQ: new THREE.Quaternion(), yawInv: new THREE.Quaternion(), targetQ: new THREE.Quaternion(),
  aimX: 0, aimY: 0.15, swing: 0, lastSwingAt: 0,
  mouseX: 0, mouseY: 0.1, loftKey: 0
};
const gyroSwing = { active: false, peakW: 0, peakLin: 0, startAt: 0, lastFireAt: 0 };
const _euler = new THREE.Euler();
const _q1 = new THREE.Quaternion(-Math.sqrt(0.5), 0, 0, Math.sqrt(0.5));
const _qS = new THREE.Quaternion();
const _zVec = new THREE.Vector3(0, 0, 1), _yVec = new THREE.Vector3(0, 1, 0), _fwd = new THREE.Vector3(0, 0, -1);

function recenter() {
  unlockSpeech();
  if (phone.hasOrient) {
    _fwd.set(0, 0, -1).applyQuaternion(phone.rawQ);
    if (Math.hypot(_fwd.x, _fwd.z) < 0.45) _fwd.set(0, -1, 0).applyQuaternion(phone.rawQ);
    phone.yawInv.setFromAxisAngle(_yVec, -Math.atan2(-_fwd.x, -_fwd.z));
  }
  showCallout(lang === 'ne' ? 'ब्याट रिसेन्टर!' : 'Bat Recentered!', '', 750);
}

function classifyShot(dirX, isLoft, isEdge) {
  if (isEdge) return lang === 'ne' ? 'एज!' : 'EDGE';
  if (dirX < -6.5) return isLoft ? (lang === 'ne' ? 'पुल सिक्स शट' : 'LOFTED PULL') : (lang === 'ne' ? 'पुल सट' : 'PULL SHOT');
  if (dirX > 6.5) return isLoft ? (lang === 'ne' ? 'इनसाइड-आउट' : 'LOFTED COVER') : (lang === 'ne' ? 'कभर ड्राइभ' : 'COVER DRIVE');
  if (dirX < -2.2) return isLoft ? (lang === 'ne' ? 'मिड-विकेट लफ्ट' : 'MID-WICKET') : (lang === 'ne' ? 'अन ड्राइभ' : 'ON DRIVE');
  if (dirX > 2.2) return isLoft ? (lang === 'ne' ? 'लङ-अफ लफ्ट' : 'LONG-OFF') : (lang === 'ne' ? 'अफ ड्राइभ' : 'OFF DRIVE');
  return isLoft ? (lang === 'ne' ? 'स्ट्रेट लफ्ट' : 'STRAIGHT LOFT') : (lang === 'ne' ? 'स्ट्रेट ड्राइभ' : 'STRAIGHT DRIVE');
}

function registerBatSwing(power, source = 'phone') {
  const now = performance.now();
  const p01 = THREE.MathUtils.clamp(power, 0.2, 1.0);
  phone.lastSwingAt = now; phone.swing = Math.max(phone.swing, p01);
  state.batSwing = 1.0; state.swingArcA = 1.0;
  sound.whoosh(p01);

  if (state.phase === 'idle') { startNextBall(); return; }
  if (state.phase !== 'bowled' || state.hitMade) return;

  const lag = source === 'phone' ? 0.04 : 0;
  const delta = (state.simTime - ball.tHit) - lag;
  if (Math.abs(delta) > 0.30) {
    if (delta < -0.30 && delta > -0.8) {
      showCallout(lang === 'ne' ? 'धेरै छिटो!' : 'TOO EARLY', '', 600);
      showShotFeedback(-0.28, lang === 'ne' ? 'धेरै छिटो' : 'TOO EARLY', 0, false);
    }
    return;
  }

  // Real Batting Physics: Timing + Swing Speed + Bat Angle (Yaw = Direction, Pitch = Loft!)
  state.hitMade = true;
  const absD = Math.abs(delta);
  const isEdge = absD > 0.195;
  const isSweet = absD < 0.068;
  const timingQuality = isSweet ? 1.0 : Math.max(0.22, 1 - absD / 0.28);

  const yawAim = phone.useMouse ? phone.mouseX : phone.aimX;
  const pitchAim = phone.useMouse ? (phone.loftKey !== 0 ? phone.loftKey : phone.mouseY) : phone.aimY;
  // Early steers leg-side (left, -X); late opens face off-side (right, +X)
  const dirAngle = THREE.MathUtils.clamp(yawAim * 0.68 + delta * 2.1, -1.05, 1.05);
  const isLoft = !isEdge && (pitchAim >= 0.14 || p01 >= 0.84);

  const exitSpeed = isEdge
    ? 8.5 + p01 * 5.0
    : THREE.MathUtils.lerp(16.0, 35.5, timingQuality * 0.56 + p01 * 0.44);
  const vy = isEdge
    ? 5.2 + Math.random() * 2.4
    : (isLoft ? THREE.MathUtils.lerp(9.5, 16.5, p01 * 0.6 + timingQuality * 0.4) : THREE.MathUtils.lerp(1.4, 3.6, p01));
  const horizSpd = Math.sqrt(Math.max(25, exitSpeed * exitSpeed - vy * vy * 0.45));
  const vx = Math.sin(dirAngle) * horizSpd;
  const vz = -Math.cos(dirAngle) * horizSpd;

  ball.vel.set(vx, vy, vz);
  ball.hitStart.copy(ball.pos);
  ball.hitBounces = 0;
  ball.hitResolved = false;

  const kmh = Math.round(Math.hypot(vx, vy, vz) * 3.6);
  const shotName = classifyShot(vx, isLoft, isEdge);
  const timingLbl = isEdge ? (lang === 'ne' ? 'एज' : 'EDGE') : (isSweet ? (lang === 'ne' ? 'स्वीट!' : 'SWEET!') : (delta < 0 ? (lang === 'ne' ? 'छिटो' : 'EARLY') : (lang === 'ne' ? 'ढिलो' : 'LATE')));
  showShotFeedback(delta, `${shotName} · ${timingLbl}`, kmh, isLoft);

  state.phase = 'hit'; state.hitStop = isSweet ? 0.036 : 0.022;
  state.impactFlash = 1.0; state.camPunch = isSweet ? 0.34 : 0.20;
  state.lastShotBig = !isEdge && exitSpeed > 25;
  pitchRing.material.opacity = 0;
  sound.batCrack(isSweet ? Math.min(1, p01 + 0.15) : p01 * 0.75);
  sendToPhone({ type: 'hit', intensity: isEdge ? 0.3 : p01 });
  state.batSwing = 0.72; // jump straight to contact -> sweeping follow-through!
  trailHist.forEach((v) => v.copy(ball.pos));
  state.timer = 2.6; // safety cap before resolving distance-based runs
}

function processMotion(pkt) {
  if (typeof pkt.seq === 'number') {
    if (pkt.seq <= phone.lastSeq && phone.lastSeq - pkt.seq < 1000) return;
    phone.lastSeq = pkt.seq;
  }
  const now = performance.now();
  phone.lastPacketAt = now; phone.packetsThisSec += 1;
  if (typeof pkt.b === 'number' && typeof pkt.g === 'number') {
    _euler.set(THREE.MathUtils.degToRad(pkt.b), THREE.MathUtils.degToRad(pkt.a || 0), -THREE.MathUtils.degToRad(pkt.g), 'YXZ');
    phone.rawQ.setFromEuler(_euler).multiply(_q1);
    if (pkt.so) { _qS.setFromAxisAngle(_zVec, -THREE.MathUtils.degToRad(pkt.so)); phone.rawQ.multiply(_qS); }
    if (!phone.hasOrient) { phone.hasOrient = true; recenter(); }
    phone.targetQ.copy(phone.yawInv).multiply(phone.rawQ).normalize();
    _fwd.set(0, 0, -1).applyQuaternion(phone.targetQ);
    phone.aimX = THREE.MathUtils.clamp(_fwd.x * 1.25, -1.0, 1.0);
    phone.aimY = THREE.MathUtils.clamp(_fwd.y, -0.4, 0.75);
  }
  const w = Math.hypot(pkt.rx || 0, pkt.ry || 0, pkt.rz || 0);
  const lin = Math.hypot(pkt.ax || 0, pkt.ay || 0, pkt.az || 0);
  phone.swing = Math.max(THREE.MathUtils.clamp(Math.max(w / 1000, lin / 15), 0, 1), phone.swing * 0.86);
  if (!gyroSwing.active) {
    if ((w > 200 || lin > 9.5) && now - gyroSwing.lastFireAt > 260) {
      gyroSwing.active = true; gyroSwing.peakW = w; gyroSwing.peakLin = lin; gyroSwing.startAt = now;
    }
    return;
  }
  if (w > gyroSwing.peakW) gyroSwing.peakW = w;
  if (lin > gyroSwing.peakLin) gyroSwing.peakLin = lin;
  if (w < gyroSwing.peakW * 0.78 || now - gyroSwing.startAt > 165) {
    const p = THREE.MathUtils.clamp(Math.max((gyroSwing.peakW - 160) / 860, (gyroSwing.peakLin - 6.5) / 14), 0.22, 1.0);
    gyroSwing.active = false; gyroSwing.lastFireAt = now;
    registerBatSwing(p, 'phone');
  }
}

/* ── Networking: Same-Origin /tt-signal + /turn-creds + Unordered Zero-Queue WebRTC ── */
let activeIce = { iceTransportPolicy: 'all', iceCandidatePoolSize: 2, iceServers: [{ urls: 'stun:stun.cloudflare.com:3478' }, { urls: 'stun:stun.l.google.com:19302' }] };
async function loadIce() {
  try {
    const r = await fetch('/turn-creds', { cache: 'no-store' });
    const d = await r.json();
    if (r.ok && d.iceServers?.length) activeIce = { iceTransportPolicy: 'all', iceCandidatePoolSize: 2, iceServers: d.iceServers };
  } catch {}
}
let pc = null, mDc = null, cDc = null, pollTimer = null, roomId = '';
function sendToPhone(obj) { if (cDc?.readyState === 'open') try { cDc.send(JSON.stringify(obj)); } catch {} }
function makeRoom() {
  const ch = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return 'CK-' + Array.from({ length: 4 }, () => ch[Math.floor(Math.random() * ch.length)]).join('');
}
function buildCtrlUrl(id) {
  const root = window.location.pathname.replace(/\/cricket(\/index\.html|\/)?$/, '/');
  return `${window.location.origin}${root.endsWith('/') ? root : root + '/'}controller/?room=${encodeURIComponent(id)}&mode=cricket`;
}
async function initRoom(id) {
  if (pollTimer) clearInterval(pollTimer);
  [mDc, cDc, pc].forEach((x) => { if (x) try { x.close(); } catch {} });
  roomId = id || makeRoom();
  const url = buildCtrlUrl(roomId);
  roomCodeEl.textContent = roomId; urlInput.value = url; qrcodeEl.innerHTML = '';
  if (window.QRCode) new window.QRCode(qrcodeEl, { text: url, width: 178, height: 178, colorDark: '#0d2666', colorLight: '#ffffff' });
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
      else if (d.type === 'serve') startNextBall();
    } catch {}
  };
  mDc.addEventListener('message', onMsg); cDc.addEventListener('message', onMsg);
  mDc.addEventListener('open', () => {
    if (pollTimer) clearInterval(pollTimer);
    phone.connected = true; setMouseMode(false);
    connPill.dataset.state = 'connected'; connText.textContent = `${roomId} · P2P`;
    qrFooter.classList.add('connected'); setTimeout(() => qrPanel.classList.add('hidden'), 650);
  });
  const offer = await pc.createOffer(); await pc.setLocalDescription(offer);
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
setInterval(() => { if (phone.connected && mDc?.readyState === 'open') try { mDc.send(JSON.stringify({ type: 'ping', pt: performance.now() })); } catch {} }, 500);

let fpsFrames = 0, lastFpsT = performance.now();
setInterval(() => {
  const now = performance.now();
  fpsValEl.textContent = String(Math.round((fpsFrames * 1000) / Math.max(1, now - lastFpsT)));
  fpsFrames = 0; lastFpsT = now;
  hzValEl.textContent = `${phone.connected ? phone.packetsThisSec : 0} Hz`;
  phone.packetsThisSec = 0;
  delayValEl.textContent = phone.oneWayMs !== null && phone.connected ? `${Math.round(phone.oneWayMs)} ms` : '-- ms';
}, 1000);

/* ── Controls & UI ── */
function setMouseMode(on) { phone.useMouse = on; btnMouse.classList.toggle('active', on); }
btnMouse.addEventListener('click', () => { unlockSpeech(); setMouseMode(!phone.useMouse); });
window.addEventListener('mousemove', (e) => {
  if (!phone.useMouse && phone.connected) return;
  const nx = (e.clientX / window.innerWidth) * 2 - 1;
  const ny = -((e.clientY / window.innerHeight) * 2 - 1);
  phone.mouseX = nx; phone.mouseY = ny * 0.6;
  phone.aimX = nx * 0.9; phone.aimY = ny * 0.5;
  phone.targetQ.setFromEuler(new THREE.Euler(-0.18 + ny * 0.22, -nx * 0.45, -nx * 0.35, 'YXZ'));
});
renderer.domElement.addEventListener('pointerdown', () => {
  unlockSpeech();
  if (!phone.useMouse && phone.connected) return;
  registerBatSwing(0.84, 'mouse');
});
modeSelect.addEventListener('change', () => { state.mode = modeSelect.value; resetMatch(true); });
diffSelect.addEventListener('change', () => { state.diff = diffSelect.value; resetMatch(true); });
document.querySelectorAll('.bp-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.bp-btn').forEach((b) => b.classList.toggle('active', b === btn));
    state.deliveryPick = btn.dataset.ball;
    unlockSpeech();
    if (state.phase === 'idle') startNextBall();
  });
});
btnBowl.addEventListener('click', startNextBall);
btnRecenter.addEventListener('click', recenter);
btnReset.addEventListener('click', () => resetMatch(true));
btnModalCta.addEventListener('click', () => {
  unlockSpeech();
  if (state.phase === 'handoff') { state.innings = 2; resetMatch(false); }
  else resetMatch(true);
});
btnPair.addEventListener('click', () => qrPanel.classList.toggle('hidden'));
btnCloseQr.addEventListener('click', () => qrPanel.classList.add('hidden'));
btnNewRoom.addEventListener('click', () => initRoom(makeRoom()));
btnCopyUrl.addEventListener('click', async () => { try { await navigator.clipboard.writeText(urlInput.value); } catch {} });
window.addEventListener('keydown', (e) => {
  if (e.code === 'Space') { e.preventDefault(); unlockSpeech(); registerBatSwing(0.86, 'mouse'); }
  if (e.code === 'KeyR') recenter();
  if (e.code === 'ArrowLeft' || e.code === 'KeyA') phone.mouseX = THREE.MathUtils.clamp(phone.mouseX - 0.18, -1, 1);
  if (e.code === 'ArrowRight' || e.code === 'KeyD') phone.mouseX = THREE.MathUtils.clamp(phone.mouseX + 0.18, -1, 1);
  if (e.code === 'ArrowUp' || e.code === 'KeyW') phone.loftKey = 0.45;
  if (e.code === 'ArrowDown' || e.code === 'KeyS') phone.loftKey = -0.25;
});
window.addEventListener('keyup', (e) => {
  if (e.code === 'ArrowUp' || e.code === 'KeyW' || e.code === 'ArrowDown' || e.code === 'KeyS') phone.loftKey = 0;
});
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight; camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

/* ── Main Loop ── */
let lastT = performance.now();
function animate(now) {
  requestAnimationFrame(animate);
  fpsFrames += 1;
  const dt = Math.min(0.05, Math.max(0.001, (now - lastT) / 1000)); lastT = now;
  const inStop = state.hitStop > 0;
  if (inStop) state.hitStop = Math.max(0, state.hitStop - dt);
  const pDt = inStop ? 0 : dt;
  state.simTime += pDt;
  if (state.impactFlash > 0) state.impactFlash = Math.max(0, state.impactFlash - dt * 7);
  if (state.camPunch > 0) state.camPunch = Math.max(0, state.camPunch - dt * 2.2);

  if (state.phase === 'runup') {
    state.timer -= pDt;
    const p = 1 - Math.max(0, state.timer / 0.72);
    bowler.root.position.z = BOWLER_Z - 4.2 + p * 4.4;
    bowler.armR.rotation.x = -p * Math.PI * 2.1;
    bowler.legL.rotation.x = Math.sin(p * 14) * 0.65;
    bowler.legR.rotation.x = -Math.sin(p * 14) * 0.65;
    if (state.timer <= 0) releaseDelivery();
  } else if (state.phase === 'bowled') {
    const prevY = ball.pos.y;
    ball.vel.y += GRAVITY * pDt;
    if (ball.bounced) ball.vel.x += ball.spinX * pDt * 4;
    ball.pos.addScaledVector(ball.vel, pDt);
    ball.rotationX = (ball.rotationX || 0) + 18 * pDt; ballMesh.rotation.x = ball.rotationX;
    if (prevY >= BALL_R && ball.pos.y <= BALL_R && ball.vel.y < 0) {
      ball.pos.y = BALL_R; ball.vel.y = Math.abs(ball.vel.y) * 0.76; ball.bounced = true;
      sound.bounce();
    }
    if (ball.pos.z >= STUMP_Z) {
      if (Math.abs(ball.pos.x) < 0.38 && ball.pos.y < 0.95) { shatterStumps(); recordOutcome(0, '', true); }
      else if (ball.pos.z > STUMP_Z + 1.4) recordOutcome(0, '', false);
    }
  } else if (state.phase === 'hit') {
    const prevY = ball.pos.y;
    ball.vel.y += GRAVITY * pDt;
    ball.pos.addScaledVector(ball.vel, pDt);
    // Realistic outfield grass bounce + rolling friction
    if (prevY >= BALL_R && ball.pos.y <= BALL_R && ball.vel.y < 0) {
      ball.pos.y = BALL_R;
      ball.hitBounces += 1;
      if (Math.abs(ball.vel.y) > 1.2) {
        ball.vel.y = Math.abs(ball.vel.y) * 0.50;
        ball.vel.x *= 0.84; ball.vel.z *= 0.84;
        sound.bounce();
      } else {
        ball.vel.y = 0;
      }
    }
    if (ball.pos.y <= BALL_R + 0.01) {
      const drag = Math.pow(0.45, pDt);
      ball.vel.x *= drag; ball.vel.z *= drag;
    }

    // Real boundary rope check: 0 bounces over rope = SIX, bounced first = FOUR!
    const distFromCenter = Math.hypot(ball.pos.x, ball.pos.z);
    if (!ball.hitResolved && distFromCenter >= ROPE_R) {
      ball.hitResolved = true;
      recordOutcome(ball.hitBounces === 0 ? 6 : 4, '', false, false);
      state.timer = 1.65;
    } else if (!ball.hitResolved) {
      const horizSpd = Math.hypot(ball.vel.x, ball.vel.z);
      state.timer -= pDt;
      if (state.timer <= 0 || (ball.hitBounces > 0 && ball.pos.y <= BALL_R + 0.02 && horizSpd < 2.2)) {
        const travel = ball.pos.distanceTo(ball.hitStart);
        const runs = travel > 26 ? 3 : (travel > 16 ? 2 : (travel > 7.5 ? 1 : 0));
        ball.hitResolved = true;
        recordOutcome(runs, '', false, false);
        state.timer = runs > 0 ? 1.05 : 0.95;
      }
    }
  } else if (state.phase === 'pause') {
    state.timer -= pDt;
    if (state.timer <= 0) {
      if (state.balls >= MAX_BALLS || state.wkts >= MAX_WKTS || (state.runs >= state.target && !(state.mode === 'friend' && state.innings === 1))) {
        endInningsOrMatch();
      } else {
        state.phase = 'idle'; resetStumps();
      }
    }
  }

  // Bat follows phone left/right + smooth sweeping cricket swing!
  const targetBatX = THREE.MathUtils.clamp((phone.useMouse ? phone.mouseX : phone.aimX) * 1.45, -1.4, 1.4);
  batRoot.position.x = THREE.MathUtils.lerp(batRoot.position.x, targetBatX, Math.min(1, dt * 18));
  if (state.batSwing > 0 && !inStop) state.batSwing = Math.max(0, state.batSwing - dt * 2.2);
  const tSw = 1 - state.batSwing;
  let rX = 0, rY = 0, rZ = 0, lZ = 0;
  if (state.batSwing > 0) {
    if (tSw < 0.22) { const k = tSw / 0.22; rX = 0.45 * k; rY = -0.35 * k; lZ = 0.18 * k; }
    else if (tSw < 0.50) { const s = Math.sin(((tSw - 0.22) / 0.28) * Math.PI * 0.5); rX = 0.45 - 1.65 * s; rY = -0.35 + 1.25 * s; rZ = 0.45 * s; lZ = 0.18 - 0.9 * s; }
    else { const e = Math.pow(1 - (tSw - 0.50) / 0.50, 1.3); rX = -1.2 * e; rY = 0.9 * e; rZ = 0.45 * e; lZ = -0.72 * e; }
  }
  batSwingPivot.rotation.set(rX, rY, rZ); batRoot.position.z = BATTER_Z + lZ;
  willowBat.group.quaternion.slerp(phone.targetQ, Math.min(1, dt * (state.batSwing > 0 ? 6 : 24)));
  willowBat.flash.material.opacity = state.impactFlash * 0.9;
  if (state.swingArcA > 0) { state.swingArcA = Math.max(0, state.swingArcA - dt * 2.6); swingArcMat.opacity = state.swingArcA * 0.85; swingArc.rotation.z = tSw * 1.6 - 0.5; }
  else swingArcMat.opacity = 0;

  // Flying stumps when bowled!
  strikerStumps.forEach((s) => {
    if (!s.flying) return;
    s.vel.y += GRAVITY * dt;
    s.mesh.position.addScaledVector(s.vel, dt);
    if (s.mesh.position.y < 0.1) { s.mesh.position.y = 0.1; s.vel.multiplyScalar(0.4); }
    s.mesh.rotation.x += s.rotVel.x * dt; s.mesh.rotation.z += s.rotVel.z * dt;
  });

  // Umpire signals (SIX = both arms up, FOUR = wave, OUT = right arm raised!)
  if (umpire.timer > 0) {
    umpire.timer -= dt;
    if (umpire.signal === 'six') { umpire.armL.rotation.z = 2.8; umpire.armR.rotation.z = -2.8; }
    else if (umpire.signal === 'out') { umpire.armL.rotation.z = 0; umpire.armR.rotation.z = -2.9; }
    else if (umpire.signal === 'four') { umpire.armL.rotation.z = 0; umpire.armR.rotation.z = -1.5 + Math.sin(now * 0.02) * 0.6; }
  } else { umpire.armL.rotation.z = 0; umpire.armR.rotation.z = 0; }

  // Cheering seated crowd
  if (crowdCheerTimer > 0) crowdCheerTimer = Math.max(0, crowdCheerTimer - dt);
  const amp = crowdCheerTimer > 0 ? 0.34 : 0.035, spd = crowdCheerTimer > 0 ? 0.017 : 0.0025;
  for (let i = 0; i < crowdSpots.length; i++) {
    const sp = crowdSpots[i], b = Math.abs(Math.sin(now * spd + sp.phase)) * amp;
    _d.rotation.set(0, sp.ry, 0);
    _d.position.set(sp.x, sp.y + 0.25 + b, sp.z); _d.updateMatrix(); crowdTorso.setMatrixAt(i, _d.matrix);
    _d.position.set(sp.x, sp.y + 0.70 + b, sp.z); _d.updateMatrix(); crowdHead.setMatrixAt(i, _d.matrix);
  }
  crowdTorso.instanceMatrix.needsUpdate = true; crowdHead.instanceMatrix.needsUpdate = true;

  // Fireworks update
  fwPool.forEach((p) => {
    if (p.life <= 0) { p.m.material.opacity = 0; return; }
    p.life -= dt; p.v.y -= 4.2 * dt; p.m.position.addScaledVector(p.v, dt);
    p.m.material.opacity = Math.max(0, p.life / 1.1);
  });

  // Ball, shadow & speed trail
  ballMesh.position.copy(ball.pos);
  ballShadow.position.set(ball.pos.x, 0.02, ball.pos.z);
  ballShadow.scale.setScalar(THREE.MathUtils.clamp(1.25 - ball.pos.y * 0.1, 0.35, 1.3));
  if ((state.phase === 'bowled' || state.phase === 'hit') && !inStop) {
    for (let i = TRAIL_N - 1; i > 0; i--) trailHist[i].copy(trailHist[i - 1]);
    trailHist[0].copy(ball.pos);
  }
  const showTr = state.phase === 'hit' || state.phase === 'bowled';
  for (let i = 0; i < TRAIL_N; i++) {
    ballTrail[i].position.copy(trailHist[i]);
    ballTrail[i].material.color.setHex(state.phase === 'hit' && state.lastShotBig ? 0xfacc15 : 0xffffff);
    ballTrail[i].material.opacity = showTr ? (1 - i / TRAIL_N) * (state.phase === 'hit' ? 0.65 : 0.25) : 0;
  }

  camera.position.z = BATTER_Z + 5.8 - state.camPunch * 0.5;
  phone.swing *= Math.pow(0.08, dt);
  swingFillEl.style.width = `${Math.round(Math.min(1, phone.swing) * 100)}%`;
  renderer.render(scene, camera);
}

applyLang(lang);
resetMatch(true);
initRoom(makeRoom());
requestAnimationFrame(animate);
