import * as THREE from 'three';

/* ============================================================================
   Grand Clay Tennis — Sunny Open-Air Terracotta Clay Stadium
   - Inspired by open-air South American clay tournaments (100% original art)
   - Navy perimeter boards, teal bucket-seat stands with concrete stair aisles,
     seated spectators, distant city skyline & trees, lattice floodlights
   - Direct phone-driven foreground 3D racket (moves & tilts 1:1 with phone)
   - Whipping forehand/backhand 3D swing arc + glowing motion trail + whoosh
   - REAL swing-only hitting (zero auto-hit!) + forgiving timing window
   - Bulletproof EN / नेपाली live voice commentary (ON by default)
   - Low-latency unordered zero-retransmit WebRTC + Metered TURN (/turn-creds)
   ============================================================================ */
const COURT_W = 8.23;
const COURT_HALF_W = COURT_W / 2;
const DOUBLES_W = 10.97;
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
  easy: { speed: 5.0, returnSpd: 12.2, err: 0.16, spread: 2.3 },
  medium: { speed: 7.0, returnSpd: 15.2, err: 0.08, spread: 3.1 },
  hard: { speed: 9.2, returnSpd: 18.4, err: 0.03, spread: 3.6 }
};

/* ── Professional Clay-Court Broadcast Commentary (EN + नेपाली) ── */
const COMM = {
  welcome: {
    en: [
      'Welcome live to the Grand Clay Open! Brilliant sunshine, crisp red clay — let us play!',
      'Live from Centre Court on the red clay! Move your phone to aim the racket and swing to strike!'
    ],
    ne: [
      'ग्रान्ड क्ले ओपनमा हार्दिक स्वागत छ! घमाइलो मौसम र रातो क्ले कोर्ट — खेल सुरु गरौं!',
      'सेन्टर कोर्टबाट लाइभ। फोन हल्लाएर र‍्याकेट चलाउनुहोस् अनि बल आउँदा जोरले स्विङ गर्नुहोस्!'
    ]
  },
  serveYou: {
    en: [
      'Quiet, please. Stepping up to the baseline on the red clay.',
      'Eyes across the net — whip your phone forward to launch your serve!',
      'Crowd hushed in the sunshine. Ready for the serve.'
    ],
    ne: [
      'कृपया शान्त रहनुहोस्। रातो कोर्टमा सर्भिसको तयारी हुँदैछ।',
      'सर्भिस गर्न फोन अगाडि सट्ट स्विङ गर्नुहोस्!',
      'स्टेडियम शान्त छ — अब शानदार सर्भिस!'
    ]
  },
  serveCpu: {
    en: [
      'Opponent bounces the ball on the clay — move your racket and get ready to swing!',
      'Receiving serve now. Track the yellow ball and whip through it!'
    ],
    ne: [
      'विपक्षी सर्भिसको तयारीमा छन् — र‍्याकेट तयार राख्नुहोस्!',
      'अब रिसिभ पालो। बल आउनासाथ समयमै स्विङ हान्नुहोस्!'
    ]
  },
  ace: {
    en: [
      'ACE! Painted right on the chalk — untouched!',
      'What a thunderbolt down the clay! Clean ace!',
      'Right past the stretching opponent — unreturnable ace!'
    ],
    ne: [
      'एस! सिधै सेतो लाइनमा — विपक्षीले छुनै पाएनन्!',
      'के बिजुली जस्तो सर्भिस! शानदार एस!',
      'रोक्नै नसकिने सर्भिस — सिधै एस!'
    ]
  },
  smash: {
    en: [
      'Crushed it! Heavy topspin rocket across the red clay!',
      'Oh, what clean timing off the sweet spot — massive pace!',
      'Whipped with authority! That ball kicked up a cloud of clay!'
    ],
    ne: [
      'धमाकेदार प्रहार! बल हावा चिरिँदै गयो!',
      'गजब टाइमिंग! स्वीट स्पटमा ठोक्कियो — जबरजस्त सट!',
      'शक्तिशाली प्रहार! क्ले कोर्टको धुलो उड्यो!'
    ]
  },
  rally: {
    en: [
      'Sensational clay-court rally! Neither player giving an inch!',
      'What movement out there — the stadium is buzzing!',
      'Shot after shot, pure drama under the bright blue sky!'
    ],
    ne: [
      'अविश्वसनीय र्‍याली! दुवै खेलाडी शानदार फर्ममा!',
      'वाह, के शानदार प्रतिस्पर्धा! स्टेडियम तालीले गुन्जियो!',
      'लामो रमाइलो र्‍याली — रोमाञ्च उत्कर्षमा!'
    ]
  },
  missedSwing: {
    en: [
      'Whizzed right past! Move toward the ball and swing when it arrives.',
      'No contact there — clean winner to the opponent.',
      'Caught watching! Whip that racket through the yellow ball.'
    ],
    ne: [
      'बल सिधै छेउबाट गयो! बलतिर र‍्याकेट लगेर स्विङ गर्नुहोस्।',
      'बल लागेन — विपक्षीलाई सजिलो पोइन्ट।',
      'बल आउनासाथ फोन सट्ट स्विङ हान्नुहोस्!'
    ]
  },
  ptYou: {
    en: [
      'Textbook winner on the clay! What a finish.',
      'Brilliant placement — clipped the corner chalk cleanly!',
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
      'Opponent finds the open clay — reset for the next point.',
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
      'Clips the white cord and drops short — net fault.',
      'Just too flat into the tape there.'
    ],
    ne: [
      'बल नेटको डोरीमा लागेर खस्यो — नेट फल्ट।',
      'थोरैले नेटमा अड्कियो।'
    ]
  },
  deuce: {
    en: ['Deuce! Forty-all — every point is pure drama on the clay!', 'Forty all, deuce! Hold your nerve!'],
    ne: ['ड्युस! चालिस-बराबर — अब हरेक पोइन्टमा उच्च दबाब!', 'ड्युस! धैर्य र सटिकताको परीक्षा!']
  },
  gameYou: {
    en: ['Game to you! Applause echoing around the stadium!', 'A commanding hold — game yours!'],
    ne: ['गेम तपाईंले जित्नुभयो! स्टेडियम तालीले गुन्जियो!', 'शानदार गेम — खेल तपाईंको पक्षमा!']
  },
  gameCpu: {
    en: ['Game to the opponent. Plenty of clay tennis left!', 'Opponent takes that game — fight right back!'],
    ne: ['यो गेम विपक्षीले जिते। अझै खेल बाँकी छ — कमब्याक गरौं!']
  },
  win: {
    en: ['Game, set and match! Champion performance on the red clay!', 'Standing ovation in the sunshine — what a victory!'],
    ne: ['गेम, सेट र म्याच! तपाईं च्याम्पियन बन्नुभयो!', 'भव्य विजय! दर्शकहरूको तालीको गडगडाहट!']
  },
  lose: {
    en: ['Game, set and match to the opponent. A thrilling contest!', 'Tough finish — hit Play Again for a rematch on the clay!'],
    ne: ['म्याच विपक्षीको नाममा। निकै रोमाञ्चक खेल भयो!', 'फेरि खेल्न Play Again थिच्नुहोस्!']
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

/* ── Procedural Tennis Audio (Whoosh + String Thwack + Clay Bounce + Applause) ── */
const sound = {
  ctx: null, noiseBuf: null, muted: false,
  ensure() {
    if (this.muted) return null;
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) {
        this.ctx = new AC();
        const len = Math.floor(this.ctx.sampleRate * 1.1);
        this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
        const ch = this.noiseBuf.getChannelData(0);
        for (let i = 0; i < len; i++) ch[i] = Math.random() * 2 - 1;
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    return this.ctx;
  },
  whoosh(power01 = 0.65) {
    const ctx = this.ensure(); if (!ctx || !this.noiseBuf) return;
    const t = ctx.currentTime;
    const n = ctx.createBufferSource(); n.buffer = this.noiseBuf;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass'; f.Q.setValueAtTime(1.5, t);
    f.frequency.setValueAtTime(260, t);
    f.frequency.exponentialRampToValueAtTime(980 + power01 * 720, t + 0.08);
    f.frequency.exponentialRampToValueAtTime(280, t + 0.22);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(0.16 + power01 * 0.14, t + 0.065);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.23);
    n.connect(f).connect(g).connect(ctx.destination);
    n.start(t); n.stop(t + 0.25);
  },
  hit(power01 = 0.7) {
    const ctx = this.ensure(); if (!ctx) return;
    const t = ctx.currentTime;
    // Deep crisp string thump
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'triangle';
    o.frequency.setValueAtTime(250 + power01 * 150, t);
    o.frequency.exponentialRampToValueAtTime(68, t + 0.095);
    g.gain.setValueAtTime(0.36 + power01 * 0.26, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.115);
    o.connect(g).connect(ctx.destination); o.start(t); o.stop(t + 0.125);
    // Crisp high-mid racket snap
    const snap = ctx.createOscillator(), sg = ctx.createGain();
    snap.type = 'sine';
    snap.frequency.setValueAtTime(620 + power01 * 280, t);
    snap.frequency.exponentialRampToValueAtTime(190, t + 0.045);
    sg.gain.setValueAtTime(0.16 + power01 * 0.12, t);
    sg.gain.exponentialRampToValueAtTime(0.001, t + 0.055);
    snap.connect(sg).connect(ctx.destination); snap.start(t); snap.stop(t + 0.06);
    // Sweet-spot harmonic ring when swung hard / timed cleanly
    if (power01 >= 0.78) {
      const bell = ctx.createOscillator(), bg = ctx.createGain();
      bell.type = 'sine';
      bell.frequency.setValueAtTime(1180 + power01 * 260, t);
      bg.gain.setValueAtTime(0.09, t);
      bg.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
      bell.connect(bg).connect(ctx.destination); bell.start(t); bell.stop(t + 0.17);
    }
    // String brush noise burst
    if (this.noiseBuf) {
      const n = ctx.createBufferSource(); n.buffer = this.noiseBuf;
      const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.setValueAtTime(1650 + power01 * 900, t); f.Q.setValueAtTime(0.9, t);
      const ng = ctx.createGain(); ng.gain.setValueAtTime(0.18 + power01 * 0.16, t);
      ng.gain.exponentialRampToValueAtTime(0.001, t + 0.065);
      n.connect(f).connect(ng).connect(ctx.destination); n.start(t); n.stop(t + 0.075);
    }
  },
  bounce() {
    const ctx = this.ensure(); if (!ctx) return;
    const t = ctx.currentTime;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(215, t);
    o.frequency.exponentialRampToValueAtTime(76, t + 0.065);
    g.gain.setValueAtTime(0.16, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.08);
    o.connect(g).connect(ctx.destination); o.start(t); o.stop(t + 0.09);
    if (this.noiseBuf) {
      const n = ctx.createBufferSource(); n.buffer = this.noiseBuf;
      const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.setValueAtTime(1200, t);
      const ng = ctx.createGain(); ng.gain.setValueAtTime(0.05, t);
      ng.gain.exponentialRampToValueAtTime(0.001, t + 0.05);
      n.connect(f).connect(ng).connect(ctx.destination); n.start(t); n.stop(t + 0.06);
    }
  },
  crowdCheer(big = false) {
    const ctx = this.ensure(); if (!ctx || !this.noiseBuf) return;
    const t = ctx.currentTime;
    const n = ctx.createBufferSource(); n.buffer = this.noiseBuf;
    const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.setValueAtTime(920, t); f.Q.setValueAtTime(0.55, t);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(big ? 0.18 : 0.1, t + 0.14);
    g.gain.exponentialRampToValueAtTime(0.001, t + (big ? 0.95 : 0.55));
    n.connect(f).connect(g).connect(ctx.destination); n.start(t); n.stop(t + 1.0);
  }
};
btnMute.addEventListener('click', () => {
  sound.muted = !sound.muted;
  if (!sound.muted) sound.ensure();
  iconSoundOn.hidden = sound.muted; iconSoundOff.hidden = !sound.muted;
});

/* ── Bulletproof Live Voice Commentary (ON by default!) ── */
let lang = localStorage.getItem(LANG_KEY) === 'ne' ? 'ne' : 'en';
let voiceOn = true;
let speechUnlocked = false;
let pendingSpeechLine = null;
let cachedVoices = [];
let speakTimer = null;

function refreshVoices() {
  if (!('speechSynthesis' in window)) return;
  try { cachedVoices = window.speechSynthesis.getVoices() || []; } catch {}
}
if ('speechSynthesis' in window) {
  refreshVoices();
  if (typeof window.speechSynthesis.addEventListener === 'function') {
    window.speechSynthesis.addEventListener('voiceschanged', refreshVoices);
  } else {
    window.speechSynthesis.onvoiceschanged = refreshVoices;
  }
}

function speakLine(line) {
  if (!voiceOn || !('speechSynthesis' in window)) return;
  try {
    refreshVoices();
    const synth = window.speechSynthesis;
    if (speakTimer) { clearTimeout(speakTimer); speakTimer = null; }
    const wasBusy = synth.speaking || synth.pending;
    if (wasBusy) synth.cancel();

    const fire = () => {
      try {
        synth.resume();
        const u = new SpeechSynthesisUtterance(line);
        let pickedVoice = null;
        if (lang === 'ne') {
          pickedVoice = cachedVoices.find((v) => /^ne/i.test(v.lang))
            || cachedVoices.find((v) => /^hi-IN/i.test(v.lang))
            || cachedVoices.find((v) => /^hi/i.test(v.lang))
            || null;
          u.lang = pickedVoice ? pickedVoice.lang : 'hi-IN';
          u.rate = 0.98;
        } else {
          pickedVoice = cachedVoices.find((v) => /en-GB/i.test(v.lang))
            || cachedVoices.find((v) => /en-US/i.test(v.lang))
            || cachedVoices.find((v) => /^en/i.test(v.lang))
            || null;
          u.lang = pickedVoice ? pickedVoice.lang : 'en-GB';
          u.rate = 1.05;
        }
        if (pickedVoice) u.voice = pickedVoice;
        u.volume = 1.0;
        u.pitch = 1.03;
        u.onstart = () => btnVoice.classList.add('speaking');
        u.onend = () => btnVoice.classList.remove('speaking');
        u.onerror = () => btnVoice.classList.remove('speaking');
        synth.speak(u);
      } catch { btnVoice.classList.remove('speaking'); }
    };

    if (wasBusy) speakTimer = setTimeout(fire, 45);
    else fire();
  } catch {}
}

function unlockSpeech() {
  sound.ensure();
  if (!speechUnlocked) {
    speechUnlocked = true;
    // Warm up Chrome/Safari speech queue on first user gesture
    if (pendingSpeechLine) {
      const line = pendingSpeechLine;
      pendingSpeechLine = null;
      speakLine(line);
    }
  } else if ('speechSynthesis' in window && window.speechSynthesis.paused) {
    try { window.speechSynthesis.resume(); } catch {}
  }
}

window.addEventListener('pointerdown', unlockSpeech, { passive: true });
window.addEventListener('keydown', unlockSpeech, { passive: true });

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
  else {
    btnVoice.classList.remove('speaking');
    if ('speechSynthesis' in window) { try { window.speechSynthesis.cancel(); } catch {} }
  }
});

/* ============================================================================
   High-FPS Sunny Open-Air Red Clay Stadium (Navy Boards + Teal Seats + Skyline)
   ============================================================================ */
const scene = new THREE.Scene();

function createSkyTex() {
  const c = document.createElement('canvas'); c.width = 64; c.height = 512;
  const ctx = c.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, 0, 512);
  g.addColorStop(0.0, '#2c82e0');
  g.addColorStop(0.38, '#5ca8ef');
  g.addColorStop(0.62, '#a3d3f9');
  g.addColorStop(0.75, '#dceffb');
  g.addColorStop(1.0, '#e8f5fd');
  ctx.fillStyle = g; ctx.fillRect(0, 0, 64, 512);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
scene.background = createSkyTex();
scene.fog = new THREE.Fog(0xd8edfc, 38, 92);

const camera = new THREE.PerspectiveCamera(46, window.innerWidth / window.innerHeight, 0.1, 140);
camera.position.set(0, 3.85, COURT_HALF_L + 6.35);
camera.lookAt(0, 0.85, -2.5);

const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
container.appendChild(renderer.domElement);

scene.add(new THREE.HemisphereLight(0xf0f8ff, 0x9b4520, 1.35));
const sun = new THREE.DirectionalLight(0xfff7e6, 1.65);
sun.position.set(14, 24, 14);
scene.add(sun);

// Textured terracotta clay run-off apron
function createClayApronTex() {
  const c = document.createElement('canvas'); c.width = 512; c.height = 512;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#bf5222';
  ctx.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 6500; i++) {
    const x = Math.random() * 512, y = Math.random() * 512;
    ctx.fillStyle = Math.random() > 0.5 ? 'rgba(225,112,56,0.16)' : 'rgba(130,45,14,0.16)';
    ctx.fillRect(x, y, 3, 2);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(6, 6);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
const apron = new THREE.Mesh(
  new THREE.PlaneGeometry(46, 52),
  new THREE.MeshStandardMaterial({ map: createClayApronTex(), roughness: 0.94 })
);
apron.rotation.x = -Math.PI / 2; apron.position.y = -0.02;
scene.add(apron);

// Brighter sunlit inner terracotta clay court with crisp chalk lines + subtle brushed grain
function createClayCourtTex() {
  const c = document.createElement('canvas'); c.width = 1024; c.height = 1792;
  const ctx = c.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, 0, 1792);
  g.addColorStop(0, '#c65a28');
  g.addColorStop(0.5, '#d56830');
  g.addColorStop(1, '#c35524');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 1024, 1792);
  // Subtle sweeping clay brush lines
  for (let y = 0; y < 1792; y += 6) {
    ctx.fillStyle = y % 12 === 0 ? 'rgba(255,190,140,0.06)' : 'rgba(120,40,12,0.05)';
    ctx.fillRect(0, y, 1024, 3);
  }
  for (let i = 0; i < 8000; i++) {
    ctx.fillStyle = Math.random() > 0.5 ? 'rgba(255,200,160,0.08)' : 'rgba(110,36,10,0.09)';
    ctx.fillRect(Math.random() * 1024, Math.random() * 1792, 3, 2);
  }
  // Crisp chalk-white singles + outer doubles court lines
  ctx.strokeStyle = 'rgba(255,255,255,0.94)';
  ctx.lineWidth = 15;
  ctx.strokeRect(20, 20, 984, 1752); // doubles outer box
  const alley = 128;
  ctx.lineWidth = 13;
  ctx.beginPath();
  ctx.moveTo(alley, 20); ctx.lineTo(alley, 1772);
  ctx.moveTo(1024 - alley, 20); ctx.lineTo(1024 - alley, 1772);
  ctx.moveTo(alley, 455); ctx.lineTo(1024 - alley, 455);
  ctx.moveTo(alley, 1337); ctx.lineTo(1024 - alley, 1337);
  ctx.moveTo(512, 455); ctx.lineTo(512, 1337);
  ctx.moveTo(512, 20); ctx.lineTo(512, 62);
  ctx.moveTo(512, 1730); ctx.lineTo(512, 1772);
  ctx.stroke();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
const courtMesh = new THREE.Mesh(
  new THREE.PlaneGeometry(DOUBLES_W, COURT_L),
  new THREE.MeshStandardMaterial({ map: createClayCourtTex(), roughness: 0.9 })
);
courtMesh.rotation.x = -Math.PI / 2;
scene.add(courtMesh);

// Net with dark mesh + bright white top tape + subtle center strap + original navy side skirts
function createNetTex() {
  const c = document.createElement('canvas'); c.width = 256; c.height = 64;
  const ctx = c.getContext('2d');
  ctx.fillStyle = 'rgba(15, 23, 42, 0.25)';
  ctx.fillRect(0, 8, 256, 56);
  ctx.strokeStyle = 'rgba(255,255,255,0.62)'; ctx.lineWidth = 1.6;
  for (let x = 0; x < 256; x += 8) { ctx.beginPath(); ctx.moveTo(x, 8); ctx.lineTo(x, 64); ctx.stroke(); }
  for (let y = 8; y < 64; y += 8) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(256, y); ctx.stroke(); }
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, 256, 8);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = THREE.RepeatWrapping; t.repeat.set(9, 1); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
const netMesh = new THREE.Mesh(
  new THREE.PlaneGeometry(DOUBLES_W + 1.0, NET_H),
  new THREE.MeshBasicMaterial({ map: createNetTex(), transparent: true, side: THREE.DoubleSide })
);
netMesh.position.set(0, NET_H / 2, 0);
scene.add(netMesh);
const postMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.4, metalness: 0.5 });
[-(DOUBLES_W / 2 + 0.5), DOUBLES_W / 2 + 0.5].forEach((px) => {
  const p = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, NET_H + 0.14, 10), postMat);
  p.position.set(px, (NET_H + 0.14) / 2, 0); scene.add(p);
});
// Center white net strap
const strap = new THREE.Mesh(new THREE.BoxGeometry(0.07, NET_H, 0.03), new THREE.MeshBasicMaterial({ color: 0xffffff }));
strap.position.set(0, NET_H / 2, 0); scene.add(strap);

// Subtle orange-red net side panel blocks (matching the warm accent at the net ends in photo)
const netBannerMat = new THREE.MeshBasicMaterial({ color: 0xd9381e });
[-(DOUBLES_W / 2 + 0.15), DOUBLES_W / 2 + 0.15].forEach((bx) => {
  const nb = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.85, 0.06), netBannerMat);
  nb.position.set(bx, 0.43, 0); scene.add(nb);
});

// Clean white Umpire Chair (on right side like photo!) + seated umpire + small shade arch
const umpChair = new THREE.Group();
const whiteMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.45 });
const navyMat = new THREE.MeshStandardMaterial({ color: 0x0b225f, roughness: 0.55 });
const uSeat = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.14, 0.76), whiteMat); uSeat.position.y = 2.05;
const uBack = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.72, 0.76), whiteMat); uBack.position.set(0.32, 2.4, 0);
const uSidePanel = new THREE.Mesh(new THREE.BoxGeometry(0.68, 1.5, 0.12), whiteMat); uSidePanel.position.set(0.28, 1.0, 0);
umpChair.add(uSeat, uBack, uSidePanel);
[[-0.3, -0.3], [0.3, -0.3], [-0.3, 0.3], [0.3, 0.3]].forEach(([x, z]) => {
  const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.042, 2.05, 6), whiteMat);
  leg.position.set(x, 1.02, z); umpChair.add(leg);
});
const uTorso = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.5, 0.3), new THREE.MeshStandardMaterial({ color: 0x1d4ed8 }));
uTorso.position.set(0, 2.38, 0);
const uHead = new THREE.Mesh(new THREE.SphereGeometry(0.145, 10, 10), new THREE.MeshStandardMaterial({ color: 0xe3b18d }));
uHead.position.set(0, 2.78, 0);
const uCap = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 0.07, 10), navyMat);
uCap.position.set(0, 2.88, 0);
umpChair.add(uTorso, uHead, uCap);
umpChair.position.set(DOUBLES_W / 2 + 1.9, 0, 0);
scene.add(umpChair);

// Deep Navy-Blue Perimeter Boards with original crisp white event branding
function createNavyBannerTex(items) {
  const c = document.createElement('canvas'); c.width = 1024; c.height = 140;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#0d2666'; ctx.fillRect(0, 0, 1024, 140);
  ctx.fillStyle = '#1e40af'; ctx.fillRect(0, 0, 1024, 10);
  ctx.fillStyle = 'rgba(255,255,255,0.22)'; ctx.fillRect(0, 128, 1024, 12);
  ctx.strokeStyle = 'rgba(255,255,255,0.22)'; ctx.lineWidth = 3;
  const step = 1024 / items.length;
  items.forEach((label, idx) => {
    if (idx > 0) {
      ctx.beginPath(); ctx.moveTo(idx * step, 22); ctx.lineTo(idx * step, 118); ctx.stroke();
    }
    ctx.fillStyle = '#f8fafc';
    ctx.font = idx % 2 === 0 ? '800 26px Fredoka, Arial, sans-serif' : '700 23px Fredoka, Arial, sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(label, idx * step + step / 2, 74);
  });
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
const backWallMat = new THREE.MeshBasicMaterial({ map: createNavyBannerTex(['CLAY OPEN', 'CENTRE COURT', 'LIVE ARENA', 'CHAMPIONSHIP']) });
const sideWallMat = new THREE.MeshBasicMaterial({ map: createNavyBannerTex(['GRAND CLAY', 'CITY STADIUM', 'OPEN SERIES']) });
const backWall = new THREE.Mesh(new THREE.BoxGeometry(25.2, 1.75, 0.4), [navyMat, navyMat, navyMat, navyMat, backWallMat, navyMat]);
backWall.position.set(0, 0.88, -COURT_HALF_L - 4.3); scene.add(backWall);
[-1, 1].forEach((side) => {
  const sw = new THREE.Mesh(new THREE.BoxGeometry(0.4, 1.75, 32), [side === -1 ? sideWallMat : navyMat, side === 1 ? sideWallMat : navyMat, navyMat, navyMat, navyMat, navyMat]);
  sw.position.set(side * 12.8, 0.88, -1); scene.add(sw);
});

// Green-Teal Bucket-Seat Tiered Grandstands with Concrete Stair Aisles (matching photo!)
const tealSeatTex = (() => {
  const c = document.createElement('canvas'); c.width = 512; c.height = 64;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#1f4f42'; ctx.fillRect(0, 0, 512, 64);
  for (let x = 0; x < 512; x += 24) {
    ctx.fillStyle = '#337a67';
    ctx.fillRect(x + 2, 10, 18, 42);
    ctx.fillStyle = '#479782';
    ctx.fillRect(x + 4, 12, 14, 10);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = THREE.RepeatWrapping; t.repeat.set(8, 1); t.colorSpace = THREE.SRGBColorSpace;
  return t;
})();
const standBaseMat = new THREE.MeshStandardMaterial({ map: tealSeatTex, roughness: 0.78 });
const concreteMat = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.9 });
const crowdSpots = [];

function isAisleX(x) {
  return Math.abs(x - (-4.2)) < 0.72 || Math.abs(x - 4.2) < 0.72;
}
function isAisleZ(z) {
  return Math.abs(z - (-5.0)) < 0.72 || Math.abs(z - 3.0) < 0.72;
}

for (let tier = 0; tier < 5; tier++) {
  const y = 1.9 + tier * 0.92;
  const stepZ = -COURT_HALF_L - 5.2 - tier * 1.12;
  const bBack = new THREE.Mesh(new THREE.BoxGeometry(28, 0.92, 1.12), standBaseMat);
  bBack.position.set(0, y, stepZ); scene.add(bBack);

  // Concrete vertical stair aisles dividing the back grandstand
  [-4.2, 4.2].forEach((ax) => {
    const stair = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.94, 1.18), concreteMat);
    stair.position.set(ax, y + 0.02, stepZ); scene.add(stair);
  });

  for (let x = -12.6; x <= 12.6; x += 0.9) {
    if (isAisleX(x) || Math.random() < 0.32) continue; // ~68% occupancy so green-teal seats show through!
    crowdSpots.push({ x: x + (Math.random() - 0.5) * 0.1, y: y + 0.42, z: stepZ + 0.22, ry: 0, phase: Math.random() * 6.28 });
  }

  [-1, 1].forEach((side) => {
    const sx = side * (13.8 + tier * 1.12);
    const bSide = new THREE.Mesh(new THREE.BoxGeometry(1.12, 0.92, 30), standBaseMat);
    bSide.position.set(sx, y, -1); scene.add(bSide);
    [-5.0, 3.0].forEach((az) => {
      const stair = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.94, 1.1), concreteMat);
      stair.position.set(sx, y + 0.02, az); scene.add(stair);
    });
    for (let z = -12.8; z <= 9.6; z += 1.02) {
      if (isAisleZ(z) || Math.random() < 0.34) continue;
      crowdSpots.push({ x: sx - side * 0.22, y: y + 0.42, z: z + (Math.random() - 0.5) * 0.1, ry: -side * Math.PI / 2, phase: Math.random() * 6.28 });
    }
  });
}

// Upper blue-and-white stadium header banner flags (like the sunlit photo rim!)
const flagColors = [0x1e3a8a, 0x1d4ed8, 0xf8fafc, 0x0d2666, 0x2563eb];
for (let fx = -12.5; fx <= 12.5; fx += 2.8) {
  const fl = new THREE.Mesh(
    new THREE.BoxGeometry(2.1, 0.95, 0.18),
    new THREE.MeshBasicMaterial({ color: flagColors[Math.abs(Math.round(fx)) % flagColors.length] })
  );
  fl.position.set(fx, 6.8, -COURT_HALF_L - 10.6); scene.add(fl);
  const trim = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.14, 0.22), new THREE.MeshBasicMaterial({ color: 0xffffff }));
  trim.position.set(fx, 6.8, -COURT_HALF_L - 10.6); scene.add(trim);
}

// Distant sunlit city skyline towers & park trees peeking over the stadium rim!
const towerMatA = new THREE.MeshLambertMaterial({ color: 0xe2e8f0 });
const towerMatB = new THREE.MeshLambertMaterial({ color: 0xcbd5e1 });
[
  [-22, 11.5, -39, 3.8, 12, 3.5],
  [-16, 8.5, -42, 4.4, 8, 3.8],
  [10, 10.0, -43, 3.6, 10, 3.6],
  [16.5, 13.5, -41, 4.0, 16, 3.8],
  [23, 15.5, -37, 3.6, 20, 3.6]
].forEach(([tx, ty, tz, w, h, d], idx) => {
  const tw = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), idx % 2 === 0 ? towerMatA : towerMatB);
  tw.position.set(tx, ty, tz); scene.add(tw);
});
const treeMat = new THREE.MeshLambertMaterial({ color: 0x3b7a38 });
[[-20, 7.2, -24, 3.2], [-17.5, 7.6, -28, 3.6], [19, 7.0, -25, 3.0], [21.5, 7.4, -29, 3.3]].forEach(([tx, ty, tz, r]) => {
  const tr = new THREE.Mesh(new THREE.SphereGeometry(r, 10, 8), treeMat);
  tr.position.set(tx, ty, tz); scene.add(tr);
});

// 4 Tall Stadium Lattice-Style Floodlight Towers
const towerPoleMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.5, metalness: 0.55 });
[[-14.5, -COURT_HALF_L - 8.5], [14.5, -COURT_HALF_L - 8.5], [-18, -4], [18, -4]].forEach(([fx, fz]) => {
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.24, 13.5, 8), towerPoleMat);
  pole.position.set(fx, 6.75, fz); scene.add(pole);
  const head = new THREE.Mesh(new THREE.BoxGeometry(2.1, 1.0, 0.35), new THREE.MeshStandardMaterial({ color: 0x1e293b }));
  head.position.set(fx, 13.5, fz + 0.15); scene.add(head);
  const lamps = new THREE.Mesh(new THREE.BoxGeometry(1.85, 0.72, 0.1), new THREE.MeshBasicMaterial({ color: 0xfefce8 }));
  lamps.position.set(fx, 13.5, fz + 0.32); scene.add(lamps);
});

// Seated Spectators — 2 InstancedMesh draw calls (colorful shirts + heads)
const torsoGeo = new THREE.BoxGeometry(0.45, 0.50, 0.28);
const headGeo = new THREE.SphereGeometry(0.165, 10, 8);
const crowdTorsoMesh = new THREE.InstancedMesh(torsoGeo, new THREE.MeshLambertMaterial({ color: 0xffffff }), crowdSpots.length);
const crowdHeadMesh = new THREE.InstancedMesh(headGeo, new THREE.MeshLambertMaterial({ color: 0xffffff }), crowdSpots.length);
const shirtColors = [0xf8fafc, 0x0ea5e9, 0xef4444, 0xfacc15, 0xec4899, 0x1e3a8a, 0x10b981, 0xf97316, 0x334155, 0xfff7ed];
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

// Clay Dust Puff Pool (reused — zero GC!)
const dustPool = [];
for (let i = 0; i < 18; i++) {
  const m = new THREE.Mesh(
    new THREE.SphereGeometry(0.11, 7, 6),
    new THREE.MeshBasicMaterial({ color: 0xe39662, transparent: true, opacity: 0, depthWrite: false })
  );
  scene.add(m);
  dustPool.push({ mesh: m, vel: new THREE.Vector3(), life: 0 });
}
let dustCursor = 0;
function spawnClayDust(x, y, z, count = 6, colorHex = 0xe39662) {
  for (let i = 0; i < count; i++) {
    const p = dustPool[dustCursor++ % dustPool.length];
    p.mesh.material.color.setHex(colorHex);
    p.mesh.position.set(x + (Math.random() - 0.5) * 0.25, Math.max(0.08, y), z + (Math.random() - 0.5) * 0.25);
    p.vel.set((Math.random() - 0.5) * 2.2, 0.8 + Math.random() * 1.4, (Math.random() - 0.5) * 2.2);
    p.life = 0.42;
    p.mesh.scale.setScalar(0.8);
  }
}

/* ── Sleek High-Detail 3D Tennis Racket ── */
function createProRacket(frameHex = 0xfacc15, isPlayer = false) {
  const g = new THREE.Group();
  const handle = new THREE.Mesh(
    new THREE.CylinderGeometry(0.056, 0.064, 0.58, 12),
    new THREE.MeshStandardMaterial({ color: isPlayer ? 0x0f172a : 0x1e293b, roughness: 0.72 })
  );
  handle.position.y = 0.29; g.add(handle);
  const band = new THREE.Mesh(
    new THREE.CylinderGeometry(0.061, 0.061, 0.085, 12),
    new THREE.MeshBasicMaterial({ color: frameHex })
  );
  band.position.y = 0.55; g.add(band);

  [-1, 1].forEach((side) => {
    const arm = new THREE.Mesh(
      new THREE.BoxGeometry(0.056, 0.34, 0.048),
      new THREE.MeshStandardMaterial({ color: frameHex, metalness: 0.55, roughness: 0.26 })
    );
    arm.position.set(side * 0.11, 0.72, 0);
    arm.rotation.z = side * -0.45;
    g.add(arm);
  });

  const rim = new THREE.Mesh(
    new THREE.TorusGeometry(0.36, 0.044, 10, 32),
    new THREE.MeshStandardMaterial({
      color: frameHex, metalness: 0.55, roughness: 0.24,
      emissive: isPlayer ? frameHex : 0x000000, emissiveIntensity: isPlayer ? 0.18 : 0
    })
  );
  rim.scale.set(0.86, 1.18, 1);
  rim.position.y = 1.26;
  g.add(rim);

  const sc = document.createElement('canvas'); sc.width = 128; sc.height = 128;
  const sctx = sc.getContext('2d');
  sctx.clearRect(0, 0, 128, 128);
  sctx.strokeStyle = 'rgba(255,255,255,0.88)'; sctx.lineWidth = 2.6;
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
  strings.position.y = 1.26;
  g.add(strings);
  return g;
}

/* ── Far Articulated 3D Human Opponent ── */
function createOpponent() {
  const root = new THREE.Group();
  const skin = new THREE.MeshStandardMaterial({ color: 0xe3b18d, roughness: 0.65 });
  const kit = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.5 });
  const acc = new THREE.MeshStandardMaterial({ color: 0x0d2666, roughness: 0.45 });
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
  const rMesh = createProRacket(0x38bdf8, false);
  rMesh.scale.setScalar(0.75); rMesh.rotation.x = -0.9;
  rHolder.add(rMesh); shoulderR.add(rHolder);
  torso.add(shoulderR);

  root.add(torso);
  return { root, torso, head, shoulderR };
}
const cpu = createOpponent();
cpu.root.position.set(0, 0, CPU_Z);
scene.add(cpu.root);

/* ── Player's Direct Phone-Driven Foreground Racket + Whip Swing Pivot + Glow Trail ── */
const playerRacketRoot = new THREE.Group();
playerRacketRoot.position.set(0, 0.35, PLAYER_Z + 0.35);
scene.add(playerRacketRoot);

const playerRacketSwingPivot = new THREE.Group();
playerRacketRoot.add(playerRacketSwingPivot);

const playerRacketTilt = createProRacket(0xfacc15, true);
playerRacketTilt.scale.setScalar(1.42);
playerRacketSwingPivot.add(playerRacketTilt);

// Glowing string-bed impact flash disc inside the racket frame (lights up on contact!)
const stringImpactFlash = new THREE.Mesh(
  new THREE.CircleGeometry(0.46, 24),
  new THREE.MeshBasicMaterial({ color: 0xfef08a, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false })
);
stringImpactFlash.scale.set(0.86, 1.18, 1);
stringImpactFlash.position.set(0, 1.26, 0.04);
playerRacketTilt.add(stringImpactFlash);

// Curved glowing swoosh trail arc shown on every racket swing!
const swingArcGeo = new THREE.RingGeometry(0.82, 1.56, 30, 1, -Math.PI * 0.56, Math.PI * 1.12);
const swingArcMat = new THREE.MeshBasicMaterial({
  color: 0xfef08a, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false
});
const swingArcMesh = new THREE.Mesh(swingArcGeo, swingArcMat);
swingArcMesh.position.set(0, 1.42, -0.32);
swingArcMesh.rotation.set(-0.32, 0, 0);
playerRacketRoot.add(swingArcMesh);

// Subtle sleek timing ring around racket when incoming ball enters the swing zone
const readyRing = new THREE.Mesh(
  new THREE.RingGeometry(0.76, 0.81, 32),
  new THREE.MeshBasicMaterial({ color: 0xa3e635, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false })
);
readyRing.position.set(0, 1.62, 0);
playerRacketRoot.add(readyRing);

// Floor position marker right beneath your racket so you see EXACTLY where your phone is aiming!
const floorMarker = new THREE.Mesh(
  new THREE.RingGeometry(0.28, 0.42, 22),
  new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.72, side: THREE.DoubleSide, depthWrite: false })
);
floorMarker.rotation.x = -Math.PI / 2;
floorMarker.position.set(0, 0.03, PLAYER_Z + 0.15);
scene.add(floorMarker);

// Incoming ball bounce ring on the clay court
const targetRing = new THREE.Mesh(
  new THREE.RingGeometry(0.38, 0.56, 24),
  new THREE.MeshBasicMaterial({ color: 0xfef08a, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false })
);
targetRing.rotation.x = -Math.PI / 2; targetRing.position.y = 0.035;
scene.add(targetRing);

// Optic-yellow tennis ball + crisp dark-brown shadow + 10-node comet speed trail
const ballMesh = new THREE.Mesh(
  new THREE.SphereGeometry(BALL_R, 14, 12),
  new THREE.MeshBasicMaterial({ color: 0xeaff2b })
);
scene.add(ballMesh);
const ballShadow = new THREE.Mesh(
  new THREE.CircleGeometry(0.24, 14),
  new THREE.MeshBasicMaterial({ color: 0x451a03, transparent: true, opacity: 0.42, depthWrite: false })
);
ballShadow.rotation.x = -Math.PI / 2; ballShadow.position.y = 0.02;
scene.add(ballShadow);

const BALL_TRAIL_LEN = 10;
const ballTrail = [];
for (let i = 0; i < BALL_TRAIL_LEN; i++) {
  const m = new THREE.Mesh(
    new THREE.SphereGeometry(BALL_R * (0.9 - i * 0.065), 8, 6),
    new THREE.MeshBasicMaterial({ color: 0xfef08a, transparent: true, opacity: 0, depthWrite: false })
  );
  scene.add(m);
  ballTrail.push(m);
}
const ballTrailHist = Array.from({ length: BALL_TRAIL_LEN }, () => new THREE.Vector3(0, -10, 0));
let ballTrailPower = 0; // brighter comet trail for fast sweet-spot hits!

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
  simTime: 0,
  hitStop: 0,
  impactFlash: 0,
  ballSquash: 0,
  playerPlan: null, // exact predicted contact { x, y, z, tHit }
  lastShotKmh: 0,
  youSwing: 0,
  swingDir: 1, // +1 forehand whip, -1 backhand whip
  swingStyle: 'forehand', // 'forehand' | 'backhand' | 'underhand'
  swingArcAlpha: 0,
  cpuSwing: 0,
  camPunch: 0,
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
  match.playerPlan = null;
  match.timer = server === 'cpu' ? 1.15 : 0;
  ball.vel.set(0, 0, 0);
  sayCommentary(server === 'you' ? 'serveYou' : 'serveCpu');
  updateScoreUI();
}

function awardPoint(winner, reasonKey = '') {
  if (match.phase === 'pause' || match.phase === 'over') return;
  if (winner === 'you') { match.ptsYou++; sound.crowdCheer(match.rally >= 4); }
  else match.ptsCpu++;
  crowdCheerTimer = winner === 'you' ? 1.7 : 0.7;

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

function launchShot(fromZ, toX, toZ, speedZ, fromY = 1.35, clearance = 0.36) {
  const distZ = Math.abs(toZ - fromZ);
  const tF = distZ / speedZ;
  let vy = (BALL_R - fromY - 0.5 * GRAVITY * tF * tF) / tF;
  const tNet = Math.abs(fromZ) / speedZ;
  const yNet = fromY + vy * tNet + 0.5 * GRAVITY * tNet * tNet;
  const minNet = NET_H + BALL_R + clearance;
  if (yNet < minNet) vy += (minNet - yNet) / Math.max(0.14, tNet);
  const vx = (toX - ball.pos.x) / tF;
  ball.vel.set(vx, vy, fromZ > 0 ? -speedZ : speedZ);
  match.lastShotKmh = Math.round(Math.hypot(vx, vy, ball.vel.z) * 3.6);
}

/* ── Forward Ball Contact Prediction (original impl inspired by doncebay/tennis-training, MIT) ── */
function predictPlayerHit() {
  const dtStep = 1 / 120;
  let x = ball.pos.x, y = ball.pos.y, z = ball.pos.z;
  let vx = ball.vel.x, vy = ball.vel.y, vz = ball.vel.z;
  let bounced = match.bouncedOpp;
  for (let i = 1; i <= 120 * 3; i++) {
    const prevY = y;
    vy += GRAVITY * dtStep;
    x += vx * dtStep; y += vy * dtStep; z += vz * dtStep;
    if (prevY >= BALL_R && y <= BALL_R && vy < 0) {
      y = BALL_R; vy = Math.abs(vy) * 0.80;
      if (z > 0) bounced = true;
    }
    if (bounced && vz > 0 && ((z >= PLAYER_Z - 0.2 && y >= 0.55 && y <= 1.75) || z >= PLAYER_Z + 0.9)) {
      return { x, y, z, tHit: match.simTime + i * dtStep };
    }
    if (z > COURT_HALF_L + 4.5) return null;
  }
  return null;
}

function triggerPlayerServe(energy = 0.72, dir = 1) {
  unlockSpeech();
  if (match.phase !== 'serve_you') return;
  const p01 = THREE.MathUtils.clamp(energy, 0.25, 1.0);
  const sweetCurve = Math.pow(p01, 0.85);
  const aimX = THREE.MathUtils.clamp(phone.aimX * 4.5, -3.5, 3.5);
  const spd = THREE.MathUtils.lerp(17.0, 31.5, sweetCurve);
  // Snap serve ball right onto the racket's face for crisp visual contact!
  ball.pos.set(playerRacketRoot.position.x, 1.95, PLAYER_Z - 0.15);
  launchShot(ball.pos.z, aimX, -4.6 - p01 * 2.4, spd, 1.95, THREE.MathUtils.lerp(0.36, 0.22, sweetCurve));
  match.phase = 'rally'; match.lastHitter = 'you'; match.bouncedOpp = false;
  match.playerPlan = null;
  match.cooldown = 0.26; match.rally = 1;
  // Jump straight to contact -> full sweeping follow-through!
  match.youSwing = 0.72; match.swingArcAlpha = 1.0; match.swingDir = dir;
  match.hitStop = 0.030; match.impactFlash = 1.0; match.ballSquash = 1.0;
  ballTrailPower = p01;
  ballTrailHist.forEach((v) => v.copy(ball.pos));
  match.camPunch = 0.28 * p01;
  sound.hit(p01); sendToPhone({ type: 'hit', intensity: p01 });
  spawnClayDust(ball.pos.x, ball.pos.y, ball.pos.z, 8, p01 > 0.75 ? 0xfef08a : 0xffffff);
  showCallout(`${lang === 'ne' ? 'सर्भिस' : 'SERVE'} · ${Math.round(p01 * 100)}% · ${match.lastShotKmh} km/h`, 950);
  if (p01 > 0.78) sayCommentary('smash');
  updateScoreUI();
}

function triggerCpuServe() {
  const d = DIFF[match.diff];
  ball.pos.set(cpu.root.position.x - 0.35, 2.1, CPU_Z + 0.4);
  launchShot(ball.pos.z, (Math.random() - 0.5) * 4.2, 5.2, d.returnSpd, 2.1);
  match.phase = 'rally'; match.lastHitter = 'cpu'; match.bouncedOpp = false;
  match.cooldown = 0.25; match.rally = 1; match.cpuSwing = 1;
  match.playerPlan = predictPlayerHit();
  sound.hit(0.6); updateScoreUI();
}

/* ── Phone Motion: Direct 1:1 Gyro + Natural Forehand / Backhand / Underhand ── */
const SWING_THRESHOLD_DEG = 185; // lower so left-side backhands & smooth underhands register naturally!
const gyroSwing = {
  active: false, peakW: 0, peakLin: 0, peakUpLin: 0, startAt: 0, lastFireAt: 0,
  preSwingX: 0, // remembers where you lined up right BEFORE wrist whip rotated phone!
  rate: { x: 0, y: 0, z: 0 }
};
const phone = {
  connected: false, useMouse: false, hasOrient: false,
  packetsThisSec: 0, lastPacketAt: 0, lastSeq: -1,
  oneWayMs: null, rttMs: null,
  rawQ: new THREE.Quaternion(), yawInv: new THREE.Quaternion(), gripInv: new THREE.Quaternion(),
  targetQ: new THREE.Quaternion(), aimX: 0, aimY: 0, prevAimX: 0, swing: 0,
  lastSwingAt: 0, lastSwingPower: 0.65, lastSwingDir: 1, lastSwingStyle: 'forehand', lastSwingSrc: 'phone',
  mouseX: 0, mouseY: 0, mouseSpeed: 0, prevMX: 0, prevMT: 0
};
const _euler = new THREE.Euler();
const _q1 = new THREE.Quaternion(-Math.sqrt(0.5), 0, 0, Math.sqrt(0.5));
const _qS = new THREE.Quaternion();
const _zVec = new THREE.Vector3(0, 0, 1);
const _yVec = new THREE.Vector3(0, 1, 0);
const _fwd = new THREE.Vector3(0, 0, -1);
const _wVec = new THREE.Vector3();

function recenter() {
  unlockSpeech();
  if (phone.hasOrient) {
    // Gravity-aligned yaw-only calibration: keeps phone left/right & tilt strictly 1:1!
    _fwd.set(0, 0, -1).applyQuaternion(phone.rawQ);
    if (Math.hypot(_fwd.x, _fwd.z) < 0.45) _fwd.set(0, -1, 0).applyQuaternion(phone.rawQ);
    phone.yawInv.setFromAxisAngle(_yVec, -Math.atan2(-_fwd.x, -_fwd.z));
    phone.gripInv.identity();
  }
  showCallout(lang === 'ne' ? 'र‍्याकेट रिसेन्टर!' : 'Racket Recentered!', 800);
}

const RACKET_REACH_X = 2.15; // Natural arm reach — fair on left-side backhands & underhands, still rejects far swings!

/* Executes a timed player return ONLY when lined up with the ball AND inside the swing window */
function executeTimedReturn(power, dir, source = 'phone', style = 'forehand') {
  const plan = match.playerPlan;
  if (!plan || match.phase !== 'rally' || match.lastHitter !== 'cpu' || match.cooldown > 0) return false;
  const lag = source === 'phone' ? 0.04 : 0; // wireless phone lag compensation
  const delta = (match.simTime - plan.tHit) - lag;

  // Check BOTH current racket X AND pre-swing X so a natural backhand/underhand wrist turn never causes a false miss!
  const ballNowOrPlanX = Math.abs(delta) < 0.25 ? ball.pos.x : plan.x;
  const curDistX = Math.abs(ballNowOrPlanX - playerRacketRoot.position.x);
  const preDistX = source === 'phone' ? Math.abs(ballNowOrPlanX - gyroSwing.preSwingX) : curDistX;
  const distX = Math.min(curDistX, preDistX);
  if (distX > RACKET_REACH_X) {
    if (delta > -0.45 && delta < 0.24) {
      const sideHint = ballNowOrPlanX > playerRacketRoot.position.x
        ? (lang === 'ne' ? 'दायाँ सर्नुहोस्!' : 'MOVE RIGHT!')
        : (lang === 'ne' ? 'बायाँ सर्नुहोस्!' : 'MOVE LEFT!');
      showCallout(sideHint, 650);
    }
    return false;
  }

  // Outside timing window -> clear timing feedback (never teleports random swings!)
  const earlyLimit = style === 'underhand' ? -0.38 : -0.34;
  if (delta < earlyLimit) {
    if (delta > -0.78) showCallout(lang === 'ne' ? 'धेरै छिटो!' : 'TOO EARLY', 600);
    return false;
  }
  if (delta > 0.22) {
    showCallout(lang === 'ne' ? 'धेरै ढिलो!' : 'TOO LATE', 600);
    return false;
  }

  // Timing grade & Wii-Sports cross-court/down-the-line aiming
  const perfect = Math.abs(delta + 0.02) < 0.095;
  const timingAim = THREE.MathUtils.clamp(delta / 0.24, -1, 1); // <0 early, >0 late
  const baseAim = phone.aimX * 2.8 + dir * timingAim * 2.2;
  const targetX = THREE.MathUtils.clamp(baseAim, -3.85, 3.85);
  const p01 = THREE.MathUtils.clamp(power, 0.22, 1.0);
  const sweetPower = Math.pow(p01, 0.82);

  // Underhand scoops naturally loft smoothly over the net with cozy topspin arc; FH/BH drive hard & low!
  const isUnder = style === 'underhand';
  const speedZ = isUnder
    ? THREE.MathUtils.lerp(13.8, 22.0, sweetPower) + (perfect ? 2.4 : 0)
    : THREE.MathUtils.lerp(15.6, 30.2, sweetPower) + (perfect ? 4.0 : 0);
  const netClearance = isUnder
    ? THREE.MathUtils.lerp(0.95, 0.58, sweetPower)
    : THREE.MathUtils.lerp(0.44, 0.20, sweetPower);
  const targetZ = isUnder ? -(3.8 + p01 * 3.2) : -(5.2 + p01 * 3.4);

  // Subtle contact snap within your actual racket reach so ball visually hits the strings cleanly!
  const contactX = THREE.MathUtils.lerp(playerRacketRoot.position.x, ball.pos.x, 0.65);
  const contactY = THREE.MathUtils.clamp(ball.pos.y, 0.90, 2.35);
  const contactZ = PLAYER_Z - 0.15;
  playerRacketRoot.position.set(contactX, contactY - 1.38, PLAYER_Z + 0.15);
  ball.pos.set(contactX, contactY, contactZ);

  launchShot(ball.pos.z, targetX, targetZ, speedZ, contactY, netClearance);
  match.lastHitter = 'you'; match.bouncedOpp = false; match.cooldown = 0.28; match.rally++;
  match.playerPlan = null;
  // Jump straight to CONTACT frame (tSw=0.28) so the racket visibly SLAPS & FOLLOWS THROUGH!
  match.youSwing = 0.72; match.swingArcAlpha = 1.0; match.swingDir = dir; match.swingStyle = style;
  match.hitStop = perfect ? 0.036 : 0.024;
  match.impactFlash = 1.0; match.ballSquash = 1.0;
  ballTrailPower = Math.min(1, p01 + (perfect ? 0.25 : 0));
  ballTrailHist.forEach((v) => v.copy(ball.pos));
  match.camPunch = (perfect ? 0.36 : 0.22) * p01;
  sound.hit(perfect ? Math.min(1, p01 + 0.18) : p01);
  sendToPhone({ type: 'hit', intensity: p01 });
  spawnClayDust(contactX, contactY, contactZ, perfect ? 12 : 8, isUnder ? 0x38bdf8 : (perfect ? 0x4ade80 : 0xfef08a));

  const shotKind = isUnder
    ? (lang === 'ne' ? 'अन्डरह्यान्ड' : 'UNDERHAND')
    : style === 'backhand'
      ? (lang === 'ne' ? 'ब्याकह्यान्ड' : 'BACKHAND')
      : (lang === 'ne' ? 'फोरह्यान्ड' : 'FOREHAND');
  const grade = perfect
    ? (lang === 'ne' ? 'स्वीट हिट!' : 'SWEET HIT!')
    : delta < -0.095 ? (lang === 'ne' ? 'छिटो' : 'EARLY') : (lang === 'ne' ? 'ढिलो' : 'LATE');
  showCallout(`${grade} · ${shotKind} ${Math.round(p01 * 100)}% · ${match.lastShotKmh} km/h`, 950);

  if (perfect || p01 > 0.78) sayCommentary('smash');
  else if (match.rally >= 4 && match.rally % 2 === 0) sayCommentary('rally');
  updateScoreUI();
  return true;
}

function registerSwing(energy, dir = null, source = 'phone', style = null) {
  const now = performance.now();
  const p01 = THREE.MathUtils.clamp(energy, 0.22, 1.0);
  const swingDir = dir !== null ? dir : (playerRacketRoot.position.x >= 0 ? 1 : -1);
  const swingStyle = style || (swingDir >= 0 ? 'forehand' : 'backhand');
  phone.lastSwingAt = now;
  phone.lastSwingPower = p01;
  phone.lastSwingDir = swingDir;
  phone.lastSwingStyle = swingStyle;
  phone.lastSwingSrc = source;
  phone.swing = Math.max(phone.swing, p01);
  match.youSwing = 1.0;
  match.swingArcAlpha = 0.95;
  match.swingDir = swingDir;
  match.swingStyle = swingStyle;
  sound.whoosh(p01);
  if (match.phase === 'serve_you') {
    triggerPlayerServe(p01, swingDir);
  } else if (match.phase === 'rally' && match.lastHitter === 'cpu') {
    executeTimedReturn(p01, swingDir, source, swingStyle);
  }
}

function processMotion(pkt) {
  if (typeof pkt.seq === 'number') {
    if (pkt.seq <= phone.lastSeq && phone.lastSeq - pkt.seq < 1000) return;
    phone.lastSeq = pkt.seq;
  }
  const now = performance.now();
  phone.lastPacketAt = now;
  phone.packetsThisSec += 1;

  if (typeof pkt.b === 'number' && typeof pkt.g === 'number') {
    _euler.set(THREE.MathUtils.degToRad(pkt.b), THREE.MathUtils.degToRad(pkt.a || 0), -THREE.MathUtils.degToRad(pkt.g), 'YXZ');
    phone.rawQ.setFromEuler(_euler).multiply(_q1);
    if (pkt.so) { _qS.setFromAxisAngle(_zVec, -THREE.MathUtils.degToRad(pkt.so)); phone.rawQ.multiply(_qS); }
    if (!phone.hasOrient) { phone.hasOrient = true; recenter(); }
    phone.targetQ.copy(phone.yawInv).multiply(phone.rawQ).normalize();
    _fwd.set(0, 0, -1).applyQuaternion(phone.targetQ);
    phone.prevAimX = phone.aimX;
    // POSITIVE sign proven mathematically: turning phone RIGHT (+fwd.x) -> racket moves RIGHT (+X)!
    phone.aimX = THREE.MathUtils.clamp(_fwd.x * 1.35, -1.0, 1.0);
    phone.aimY = THREE.MathUtils.clamp(_fwd.y, -0.45, 0.65);
  }

  // Peak-tracking gyro + accel swing detector (handles FOREHAND, BACKHAND & UNDERHAND scoops!)
  const rx = pkt.rx || 0, ry = pkt.ry || 0, rz = pkt.rz || 0;
  const w = Math.hypot(rx, ry, rz); // deg/s
  const lin = Math.hypot(pkt.ax || 0, pkt.ay || 0, pkt.az || 0); // m/s^2
  const upLin = Math.max(0, (pkt.ay || 0), (pkt.az || 0) * 0.8);
  const instMeter = THREE.MathUtils.clamp(Math.max(w / 1000, lin / 15), 0, 1.0);
  phone.swing = Math.max(instMeter, phone.swing * 0.86);

  if (!gyroSwing.active) {
    if ((w > SWING_THRESHOLD_DEG || lin > 9.0) && now - gyroSwing.lastFireAt > 220) {
      gyroSwing.active = true;
      gyroSwing.peakW = w;
      gyroSwing.peakLin = lin;
      gyroSwing.peakUpLin = upLin;
      gyroSwing.startAt = now;
      gyroSwing.preSwingX = playerRacketRoot.position.x;
      gyroSwing.rate.x = rx; gyroSwing.rate.y = ry; gyroSwing.rate.z = -rz;
    }
    return;
  }
  if (w > gyroSwing.peakW) {
    gyroSwing.peakW = w;
    gyroSwing.rate.x = rx; gyroSwing.rate.y = ry; gyroSwing.rate.z = -rz;
  }
  if (lin > gyroSwing.peakLin) gyroSwing.peakLin = lin;
  if (upLin > gyroSwing.peakUpLin) gyroSwing.peakUpLin = upLin;

  // Allow up to 180 ms so smooth underhand scoops & left-side backhands reach full peak power!
  if (w < gyroSwing.peakW * 0.76 || now - gyroSwing.startAt > 180) {
    const pGyro = (gyroSwing.peakW - 150) / 860;
    const pAcc = (gyroSwing.peakLin - 6.0) / 14;
    const power = THREE.MathUtils.clamp(Math.max(pGyro, pAcc), 0.22, 1.0);

    // Transform peak gyro rate into world frame (X=pitch up, Y=yaw across body)
    _wVec.set(gyroSwing.rate.x, gyroSwing.rate.y, gyroSwing.rate.z).applyQuaternion(phone.rawQ);
    const isUnderhand = (_wVec.x > 65 && Math.abs(_wVec.x) > Math.abs(_wVec.y) * 0.72)
      || (gyroSwing.peakUpLin > 8.5 && Math.abs(_wVec.y) < 160);
    let dir = Math.abs(_wVec.y) > 22 ? Math.sign(_wVec.y) : (gyroSwing.preSwingX >= 0 ? 1 : -1);
    let style = 'forehand';
    if (isUnderhand) {
      style = 'underhand';
      dir = gyroSwing.preSwingX >= 0 ? 1 : -1;
    } else if (dir < 0 || (gyroSwing.preSwingX < -0.55 && _wVec.y < 140)) {
      style = 'backhand';
      dir = -1;
    }

    gyroSwing.active = false;
    gyroSwing.lastFireAt = now;
    registerSwing(power, dir, 'phone', style);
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
  return 'CT-' + Array.from({ length: 4 }, () => ch[Math.floor(Math.random() * ch.length)]).join('');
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
      else if (d.type === 'serve') { registerSwing(0.8); }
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
btnMouse.addEventListener('click', () => { unlockSpeech(); setMouseMode(!phone.useMouse); });
window.addEventListener('mousemove', (e) => {
  if (!phone.useMouse && phone.connected) return;
  const nx = (e.clientX / window.innerWidth) * 2 - 1;
  const ny = -((e.clientY / window.innerHeight) * 2 - 1);
  const now = performance.now();
  const spd = Math.abs(nx - phone.prevMX) / Math.max(0.01, (now - phone.prevMT) / 1000);
  phone.prevMX = nx; phone.prevMT = now; phone.mouseX = nx; phone.mouseY = ny; phone.mouseSpeed = Math.min(1.2, spd * 0.35);
  if (phone.useMouse) {
    // Moving mouse RIGHT (+nx) -> positive aimX -> racket moves RIGHT (+X)
    phone.aimX = nx * 0.95;
    phone.aimY = THREE.MathUtils.clamp(ny * 0.45, -0.35, 0.6);
    phone.targetQ.setFromEuler(new THREE.Euler(-0.16 + ny * 0.25, -nx * 0.52, -nx * 0.48, 'YXZ'));
    phone.swing = Math.max(phone.swing, phone.mouseSpeed);
    if (phone.mouseSpeed > 0.42 && now - phone.lastSwingAt > 240) {
      registerSwing(phone.mouseSpeed);
    }
  }
});
renderer.domElement.addEventListener('pointerdown', () => {
  unlockSpeech();
  if (!phone.useMouse && phone.connected) return;
  phone.swing = 0.85; registerSwing(0.85);
});
btnServe.addEventListener('click', () => { unlockSpeech(); registerSwing(0.8); });
btnRecenter.addEventListener('click', recenter);
btnReset.addEventListener('click', () => { unlockSpeech(); resetMatch(); });
btnRematch.addEventListener('click', () => { unlockSpeech(); resetMatch(); });
diffSelect.addEventListener('change', () => { match.diff = diffSelect.value; });
btnPair.addEventListener('click', () => qrPanel.classList.toggle('hidden'));
btnCloseQr.addEventListener('click', () => qrPanel.classList.add('hidden'));
btnNewRoom.addEventListener('click', () => initRoom(makeRoom()));
btnCopyUrl.addEventListener('click', async () => { try { await navigator.clipboard.writeText(urlInput.value); } catch {} });
window.addEventListener('keydown', (e) => {
  if (e.code === 'Space') { e.preventDefault(); unlockSpeech(); phone.swing = 0.85; registerSwing(0.85); }
  if (e.code === 'KeyR') recenter();
});
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

/* ── Main Render & Physics Loop ── */
let lastT = performance.now();
function animate(now) {
  requestAnimationFrame(animate);
  fpsFrames += 1;
  const dt = Math.min(0.05, Math.max(0.001, (now - lastT) / 1000));
  lastT = now;

  if (match.cooldown > 0) match.cooldown -= dt;
  if (match.camPunch > 0) match.camPunch = Math.max(0, match.camPunch - dt * 2.2);
  if (match.impactFlash > 0) match.impactFlash = Math.max(0, match.impactFlash - dt * 7.5);
  if (match.ballSquash > 0) match.ballSquash = Math.max(0, match.ballSquash - dt * 9.0);

  // Crisp 24-36 ms hit-stop right at string contact so you visibly SEE the ball slap the racket!
  const inHitStop = match.hitStop > 0;
  if (inHitStop) match.hitStop = Math.max(0, match.hitStop - dt);
  const physDt = inHitStop ? 0 : dt;
  match.simTime += physDt;

  let ballInSwingZone = false;
  let inPerfectWindow = false;

  if (match.phase === 'serve_you') {
    ball.pos.set(playerRacketRoot.position.x + 0.35, 1.85 + Math.sin(now * 0.005) * 0.14, PLAYER_Z - 0.65);
    targetRing.material.opacity = 0;
  } else if (match.phase === 'serve_cpu') {
    ball.pos.set(cpu.root.position.x - 0.35, 1.85 + Math.sin(now * 0.005) * 0.14, CPU_Z + 0.5);
    targetRing.material.opacity = 0;
    match.timer -= physDt; if (match.timer <= 0) triggerCpuServe();
  } else if (match.phase === 'pause') {
    targetRing.material.opacity = 0;
    match.timer -= physDt; if (match.timer <= 0) prepareServe(match.server);
  } else if (match.phase === 'rally') {
    const prevZ = ball.pos.z, prevY = ball.pos.y;
    ball.vel.y += GRAVITY * physDt;
    ball.pos.addScaledVector(ball.vel, physDt);

    // Show landing ring on player's side so timing & moving your racket feel super clear!
    if (ball.vel.z > 0 && !match.bouncedOpp) {
      const a = 0.5 * GRAVITY, b = ball.vel.y, c = ball.pos.y - BALL_R;
      const disc = b * b - 4 * a * c;
      if (disc >= 0) {
        const tB = (-b - Math.sqrt(disc)) / (2 * a);
        if (tB > 0 && tB < 1.5) {
          targetRing.position.set(ball.pos.x + ball.vel.x * tB, 0.035, ball.pos.z + ball.vel.z * tB);
          targetRing.material.opacity = 0.72;
        }
      }
    } else {
      targetRing.material.opacity = 0;
    }

    // Net check
    if ((prevZ > 0 && ball.pos.z <= 0) || (prevZ < 0 && ball.pos.z >= 0)) {
      if (ball.pos.y < NET_H + BALL_R * 0.5) awardPoint(match.lastHitter === 'you' ? 'cpu' : 'you', 'net');
    }

    // Clay bounce + puff of terracotta dust!
    if (prevY >= BALL_R && ball.pos.y <= BALL_R && ball.vel.y < 0) {
      ball.pos.y = BALL_R; ball.vel.y = Math.abs(ball.vel.y) * 0.80;
      sound.bounce();
      spawnClayDust(ball.pos.x, 0.1, ball.pos.z, 7, 0xe39662);
      const inCourt = Math.abs(ball.pos.x) <= COURT_HALF_W + 0.5 && Math.abs(ball.pos.z) <= COURT_HALF_L + 0.45;
      if (!inCourt) {
        awardPoint(match.lastHitter === 'you' ? 'cpu' : 'you');
      } else if ((match.lastHitter === 'you' && ball.pos.z < 0) || (match.lastHitter === 'cpu' && ball.pos.z > 0)) {
        if (match.bouncedOpp) awardPoint(match.lastHitter, match.rally === 1 && match.lastHitter === 'you' ? 'ace' : '');
        else match.bouncedOpp = true;
      }
    }

    // STRICT REAL SWING-ONLY HIT CHECK: must be lined up laterally AND inside the timing window!
    if (match.lastHitter === 'cpu' && ball.vel.z > 0 && match.cooldown <= 0) {
      if (!match.playerPlan) match.playerPlan = predictPlayerHit();
      const targetCheckX = match.playerPlan ? match.playerPlan.x : ball.pos.x;
      const linedUp = Math.abs(targetCheckX - playerRacketRoot.position.x) <= RACKET_REACH_X;
      if (match.playerPlan) {
        const dtHit = match.simTime - match.playerPlan.tHit;
        ballInSwingZone = linedUp && dtHit >= -0.30 && dtHit <= 0.16;
        inPerfectWindow = linedUp && Math.abs(dtHit + 0.02) < 0.085;
      } else {
        ballInSwingZone = linedUp && ball.pos.z >= PLAYER_Z - 2.6 && ball.pos.z <= PLAYER_Z + 1.2;
      }
      // Tight 85 ms buffer only — random early air swings do NOT magically hit the ball later!
      const recentlySwung = (now - phone.lastSwingAt) <= 85;
      if (ballInSwingZone && recentlySwung) {
        executeTimedReturn(phone.lastSwingPower, phone.lastSwingDir, phone.lastSwingSrc, phone.lastSwingStyle);
      }
    }

    // CPU hit
    if (match.lastHitter === 'you' && ball.vel.z < 0 && match.cooldown <= 0 && ball.pos.z <= CPU_Z + 1.2 && ball.pos.z >= CPU_Z - 1.3) {
      const d = DIFF[match.diff];
      if (Math.abs(ball.pos.x - cpu.root.position.x) < 2.25) {
        const miss = Math.random() < d.err && match.rally > 2;
        const tx = miss ? (Math.random() < 0.5 ? -5.2 : 5.2) : (Math.random() * 2 - 1) * d.spread;
        launchShot(ball.pos.z, tx, 4.8 + Math.random() * 2.2, d.returnSpd, Math.max(1.0, ball.pos.y));
        match.lastHitter = 'cpu'; match.bouncedOpp = false; match.cooldown = 0.32; match.rally++; match.cpuSwing = 1;
        match.playerPlan = predictPlayerHit();
        sound.hit(0.6); updateScoreUI();
      }
    }

    if (Math.abs(ball.pos.z) > COURT_HALF_L + 3.8) {
      const key = match.lastHitter === 'cpu' && match.bouncedOpp ? 'missedSwing' : (match.rally === 1 && match.lastHitter === 'you' && match.bouncedOpp ? 'ace' : '');
      awardPoint(match.bouncedOpp ? match.lastHitter : (match.lastHitter === 'you' ? 'cpu' : 'you'), key);
    }
  }

  // Player's racket moves STRICTLY left/right with YOUR phone (zero auto-steering hijack!)
  const racketTargetX = THREE.MathUtils.clamp(phone.useMouse ? phone.mouseX * 4.4 : phone.aimX * 4.4, -4.4, 4.4);
  const racketTargetY = THREE.MathUtils.clamp(0.28 + phone.aimY * 0.80, 0.05, 0.95);
  if (!inHitStop) {
    playerRacketRoot.position.x = THREE.MathUtils.lerp(playerRacketRoot.position.x, racketTargetX, Math.min(1, dt * 24));
    playerRacketRoot.position.y = THREE.MathUtils.lerp(playerRacketRoot.position.y, racketTargetY, Math.min(1, dt * 20));
  }
  floorMarker.position.x = playerRacketRoot.position.x;
  floorMarker.material.color.setHex(inPerfectWindow ? 0x4ade80 : (ballInSwingZone ? 0xfacc15 : 0x38bdf8));

  // Smooth natural swing animation tailored per shot (FOREHAND / BACKHAND / UNDERHAND scoop!)
  if (match.youSwing > 0 && !inHitStop) match.youSwing = Math.max(0, match.youSwing - dt * 2.1);
  const tSw = 1 - match.youSwing; // 0 (windup) -> 0.28 (CONTACT) -> 1.0 (end follow-through)
  let swingRotY = 0, swingRotZ = 0, swingRotX = 0, swingLungeZ = 0, swingLiftY = 0;
  if (match.youSwing > 0) {
    if (match.swingStyle === 'underhand') {
      // Smooth low-to-high upward underhand scoop (zero awkward sideways twist!)
      if (tSw < 0.22) {
        const k = tSw / 0.22;
        swingRotX = 0.55 * k;
        swingLiftY = -0.35 * k;
        swingLungeZ = 0.18 * k;
      } else if (tSw < 0.52) {
        const k = (tSw - 0.22) / 0.30;
        const s = Math.sin(k * Math.PI * 0.5);
        swingRotX = 0.55 - 1.75 * s;
        swingLiftY = -0.35 + 1.05 * s;
        swingLungeZ = 0.18 - 1.15 * s;
      } else {
        const ease = Math.pow(1 - (tSw - 0.52) / 0.48, 1.35);
        swingRotX = -1.20 * ease;
        swingLiftY = 0.70 * ease;
        swingLungeZ = -0.97 * ease;
      }
    } else {
      const dir = match.swingDir;
      if (tSw < 0.22) {
        const k = tSw / 0.22;
        swingRotY = dir * -0.68 * k;
        swingRotZ = dir * -0.26 * k;
        swingLungeZ = 0.24 * k;
      } else if (tSw < 0.48) {
        const k = (tSw - 0.22) / 0.26;
        const s = Math.sin(k * Math.PI * 0.5);
        swingRotY = dir * (-0.68 + 2.18 * s);
        swingRotZ = dir * (-0.26 + 1.26 * s);
        swingRotX = -0.45 * Math.sin(k * Math.PI);
        swingLungeZ = 0.24 - 1.42 * s;
      } else {
        const ease = Math.pow(1 - (tSw - 0.48) / 0.52, 1.35);
        swingRotY = dir * 1.50 * ease;
        swingRotZ = dir * 1.00 * ease;
        swingRotX = -0.18 * ease;
        swingLungeZ = -1.18 * ease;
      }
    }
  }
  playerRacketSwingPivot.rotation.set(swingRotX, swingRotY, swingRotZ);
  playerRacketSwingPivot.position.y = swingLiftY;
  playerRacketRoot.position.z = PLAYER_Z + 0.35 + swingLungeZ;
  // Blend raw phone rotation softly during the swing so wrist whip never double-twists the racket!
  const tiltRate = match.youSwing > 0 ? 6 : 28;
  playerRacketTilt.quaternion.slerp(phone.targetQ, Math.min(1, dt * tiltRate));
  stringImpactFlash.material.opacity = match.impactFlash * 0.85;
  stringImpactFlash.scale.set(0.86 * (1 + (1 - match.impactFlash) * 0.45), 1.18 * (1 + (1 - match.impactFlash) * 0.45), 1);

  if (match.swingArcAlpha > 0) {
    match.swingArcAlpha = Math.max(0, match.swingArcAlpha - dt * 2.5);
    swingArcMat.color.setHex(match.swingStyle === 'underhand' ? 0x38bdf8 : (ballTrailPower > 0.72 ? 0x4ade80 : 0xfef08a));
    swingArcMat.opacity = match.swingArcAlpha * 0.90;
    swingArcMesh.rotation.z = match.swingStyle === 'underhand' ? (-0.2 + tSw * 0.8) : (match.swingDir * (tSw * 2.2 - 0.85));
    swingArcMesh.scale.setScalar(0.92 + tSw * 0.42);
  } else {
    swingArcMat.opacity = 0;
  }

  readyRing.material.color.setHex(inPerfectWindow ? 0x4ade80 : 0xfacc15);
  readyRing.material.opacity = ballInSwingZone ? (inPerfectWindow ? 0.55 : 0.26) : 0;

  // CPU articulated human movement & swing
  const cpuTargetX = match.phase === 'rally' && ball.vel.z < 0
    ? THREE.MathUtils.clamp(ball.pos.x, -COURT_HALF_W, COURT_HALF_W)
    : playerRacketRoot.position.x * 0.5;
  const step = DIFF[match.diff].speed * dt;
  cpu.root.position.x += THREE.MathUtils.clamp(cpuTargetX - cpu.root.position.x, -step, step);
  match.cpuSwing = Math.max(0, match.cpuSwing - dt * 5.0);
  cpu.shoulderR.rotation.x = -0.3 - Math.sin(match.cpuSwing * Math.PI) * 1.4;
  cpu.head.rotation.y = THREE.MathUtils.clamp((ball.pos.x - cpu.root.position.x) * 0.14, -0.5, 0.5);
  cpu.root.position.y = Math.abs(Math.sin(now * 0.008)) * 0.04;

  // Animated seated stadium crowd
  if (crowdCheerTimer > 0) crowdCheerTimer = Math.max(0, crowdCheerTimer - dt);
  const amp = crowdCheerTimer > 0 ? 0.24 : 0.032;
  const spd = crowdCheerTimer > 0 ? 0.015 : 0.0024;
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

  // Clay dust puffs
  for (let i = 0; i < dustPool.length; i++) {
    const p = dustPool[i];
    if (p.life <= 0) { p.mesh.material.opacity = 0; continue; }
    p.life -= dt;
    p.vel.y -= 5.0 * dt;
    p.mesh.position.addScaledVector(p.vel, dt);
    if (p.mesh.position.y < 0.05) p.mesh.position.y = 0.05;
    p.mesh.scale.addScalar(dt * 1.8);
    p.mesh.material.opacity = Math.max(0, p.life / 0.42) * 0.58;
  }

  // Ball, squash-on-impact, shadow & glowing speed comet trail!
  ballMesh.position.copy(ball.pos);
  const sq = match.ballSquash * 0.42;
  ballMesh.scale.set(1 + sq, 1 + sq, 1 - sq * 0.8);
  ballShadow.position.set(ball.pos.x, 0.02, ball.pos.z);
  ballShadow.scale.setScalar(THREE.MathUtils.clamp(1.25 - ball.pos.y * 0.12, 0.45, 1.35));

  if (match.phase === 'rally' && !inHitStop) {
    for (let i = BALL_TRAIL_LEN - 1; i > 0; i--) ballTrailHist[i].copy(ballTrailHist[i - 1]);
    ballTrailHist[0].copy(ball.pos);
    ballTrailPower = Math.max(0, ballTrailPower - dt * 0.55);
  }
  const showTrail = match.phase === 'rally' && match.lastHitter === 'you' && ballTrailPower > 0.1;
  for (let i = 0; i < BALL_TRAIL_LEN; i++) {
    ballTrail[i].position.copy(ballTrailHist[i]);
    ballTrail[i].material.color.setHex(ballTrailPower > 0.72 ? 0xfde047 : 0xffffff);
    ballTrail[i].material.opacity = showTrail ? (1 - i / BALL_TRAIL_LEN) * 0.55 * ballTrailPower : 0;
  }

  // Subtle responsive camera pan + impact punch
  camera.position.x = THREE.MathUtils.lerp(camera.position.x, playerRacketRoot.position.x * 0.18 + ball.pos.x * 0.14, Math.min(1, dt * 3.5));
  camera.position.z = COURT_HALF_L + 6.35 - match.camPunch * 0.55;
  camera.lookAt(camera.position.x * 0.35, 0.85, -2.5);

  phone.swing *= Math.pow(0.08, dt);
  swingFillEl.style.width = `${Math.round(Math.min(1, phone.swing) * 100)}%`;
  renderer.render(scene, camera);
}

applyLang(lang);
resetMatch();
initRoom(makeRoom());
requestAnimationFrame(animate);
