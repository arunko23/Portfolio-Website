/* ============================================================================
   Night Market Blade — Low-Latency Phone Blade Controller
   Dual DataChannels (unordered zero-retransmit motion + reliable ctrl),
   non-blocking HTTPS Relay fallback, pure iOS+Android motion permissions.
   ============================================================================ */
const PEER_PREFIX = 'arunk-nmb-';
const SEND_INTERVAL_MS = 1000 / 60; // 60 Hz newest-only over unordered WebRTC
const RELAY_PUSH_MS = 75;           // manual fallback ONLY (D1 HTTP is ~2 Hz)
const CONNECT_TIMEOUT_MS = 18000;

let activeIceConfig = {
  iceTransportPolicy: 'all', // ALWAYS try direct host/srflx BEFORE relay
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

const connPill = document.getElementById('conn-pill');
const connLabel = document.getElementById('conn-label');
const roomDisplay = document.getElementById('room-display');
const httpsWarning = document.getElementById('https-warning');
const manualJoin = document.getElementById('manual-join');
const roomInput = document.getElementById('room-input');
const btnJoin = document.getElementById('btn-join');
const retryBar = document.getElementById('retry-bar');
const btnRetry = document.getElementById('btn-retry');
const btnChangeRoom = document.getElementById('btn-change-room');

const scoreValEl = document.getElementById('score-val');
const rateHzEl = document.getElementById('rate-hz');
const sensorStateEl = document.getElementById('sensor-state');
const bladePreview = document.getElementById('blade-preview');
const bladeHint = document.getElementById('blade-hint');
const swingFill = document.getElementById('swing-fill');
const flashOverlay = document.getElementById('flash-overlay');
const statusMsg = document.getElementById('status-msg');
const btnStart = document.getElementById('btn-start');
const btnRecenter = document.getElementById('btn-recenter');
const btnServe = document.getElementById('btn-serve');
const tipEl = document.querySelector('.tip');

const urlParamsInit = new URLSearchParams(window.location.search);
const roomParamUpper = (urlParamsInit.get('room') || '').toUpperCase();
const isTennisMode = (urlParamsInit.get('mode') === 'tennis') || roomParamUpper.startsWith('LT-') || roomParamUpper.startsWith('CT-');
const isCricketMode = (urlParamsInit.get('mode') === 'cricket') || roomParamUpper.startsWith('CK-');
if (isCricketMode) {
  document.body.classList.add('mode-cricket');
  document.title = 'Phone Bat — Grand Cricket Arena';
  btnServe.hidden = false;
  btnServe.textContent = 'Next Ball';
  if (tipEl) tipEl.innerHTML = 'Hold like a cricket bat facing the pitch &amp; tap <strong>Recenter</strong>.';
  if (roomInput) roomInput.placeholder = 'CK-AB12';
} else if (isTennisMode) {
  document.body.classList.add('mode-tennis');
  document.title = 'Phone Racket — Grand Clay Tennis';
  btnServe.hidden = false;
  if (tipEl) tipEl.innerHTML = 'Hold like a tennis racket facing the court &amp; tap <strong>Recenter</strong>.';
  if (roomInput) roomInput.placeholder = 'CT-AB12';
}

const isLocal = location.hostname === 'localhost' || location.hostname === '127.0.0.1';
if (!window.isSecureContext && !isLocal) httpsWarning.hidden = false;

let peer = null, conn = null, nativePc = null, motionDc = null, ctrlDc = null;
let relayActive = false, relayTimer = null, relayBusy = false;
let relayPendingEvents = [], relayLatestSample = null;
const relayPeak = { ax: 0, ay: 0, az: 0, linMag: 0, rx: 0, ry: 0, rz: 0, rotMag: 0 };

let currentRoom = '', sensorsRunning = false, sendTimer = null, wakeLock = null;
let connectTimer = null, seq = 0, sentThisSec = 0, uiTick = 0, userInteracted = false;
window.addEventListener('pointerdown', () => { userInteracted = true; }, { once: true });

const orient = { alpha: 0, beta: 90, gamma: 0 };
const orientRef = { beta: 90, gamma: 0 };
let liveSwingDisplay = 0;
const peak = { ax: 0, ay: 0, az: 0, linMag: 0, rx: 0, ry: 0, rz: 0, rotMag: 0 };

function resetPeaks() {
  peak.ax = peak.ay = peak.az = peak.linMag = 0;
  peak.rx = peak.ry = peak.rz = peak.rotMag = 0;
}

function setConnState(state, text) {
  connPill.dataset.state = state;
  connLabel.textContent = text;
}

function vibrate(pattern) {
  if (!userInteracted) return;
  if (typeof navigator.vibrate === 'function') {
    try { navigator.vibrate(pattern); } catch {}
  }
}

function handleHostMessage(data) {
  if (!data || typeof data !== 'object') return;
  if (data.type === 'ping') {
    const reply = JSON.stringify({ type: 'pong', pt: data.pt });
    if (motionDc && motionDc.readyState === 'open') {
      try { motionDc.send(reply); return; } catch {}
    }
    sendCtrl({ type: 'pong', pt: data.pt });
    return;
  }
  if (data.type === 'hit') {
    if (typeof data.score === 'number') scoreValEl.textContent = String(data.score);
    else if (typeof data.scoreText === 'string') scoreValEl.textContent = data.scoreText;
    vibrate(Math.round(25 + Math.min(1, data.intensity || 0.6) * 40));
    flashOverlay.classList.remove('bomb');
    flashOverlay.classList.add('hit');
    bladeHint.textContent = isCricketMode ? 'CRACK!' : (isTennisMode ? 'SMASH!' : 'SLICE!');
    setTimeout(() => flashOverlay.classList.remove('hit'), 120);
    setTimeout(() => { if (sensorsRunning) bladeHint.textContent = 'READY'; }, 280);
  } else if (data.type === 'score') {
    if (typeof data.scoreText === 'string') scoreValEl.textContent = data.scoreText;
    vibrate(data.won ? [35, 35, 60] : 80);
  } else if (data.type === 'bomb') {
    vibrate([120, 40, 180]);
    flashOverlay.classList.remove('hit');
    flashOverlay.classList.add('bomb');
    bladeHint.textContent = 'BOOM!';
    setTimeout(() => flashOverlay.classList.remove('bomb'), 260);
    setTimeout(() => { if (sensorsRunning) bladeHint.textContent = 'READY'; }, 500);
  } else if (data.type === 'over') {
    if (typeof data.score === 'number') scoreValEl.textContent = String(data.score);
    statusMsg.textContent = 'Round over! Check your score on the laptop.';
  }
}

function isLinkOpen() {
  return Boolean(relayActive || (motionDc && motionDc.readyState === 'open') || (conn && conn.open));
}

function clearConnectTimer() {
  if (connectTimer) { clearTimeout(connectTimer); connectTimer = null; }
}

function sendMotion(pkt) {
  if (motionDc && motionDc.readyState === 'open') {
    // NEVER queue old motion data: drop this tick if SCTP buffer isn't empty!
    if (motionDc.bufferedAmount > 0) return false;
    try { motionDc.send(JSON.stringify(pkt)); return true; } catch {}
  }
  if (conn && conn.open) {
    if (conn.dataChannel && conn.dataChannel.bufferedAmount > 0) return false;
    try { conn.send(pkt); return true; } catch {}
  }
  if (relayActive && currentRoom) {
    relayLatestSample = pkt;
    const lm = Math.hypot(pkt.ax || 0, pkt.ay || 0, pkt.az || 0);
    if (lm >= relayPeak.linMag) { relayPeak.ax = pkt.ax; relayPeak.ay = pkt.ay; relayPeak.az = pkt.az; relayPeak.linMag = lm; }
    const rm = Math.hypot(pkt.rx || 0, pkt.ry || 0, pkt.rz || 0);
    if (rm >= relayPeak.rotMag) { relayPeak.rx = pkt.rx; relayPeak.ry = pkt.ry; relayPeak.rz = pkt.rz; relayPeak.rotMag = rm; }
    return true;
  }
  return false;
}

function sendCtrl(obj) {
  if (ctrlDc && ctrlDc.readyState === 'open') {
    try { ctrlDc.send(JSON.stringify(obj)); return true; } catch {}
  }
  if (conn && conn.open) {
    try { conn.send(obj); return true; } catch {}
  }
  if (relayActive && currentRoom) {
    relayPendingEvents.push(obj);
    return true;
  }
  return false;
}

function onHostConnected(viaRelay = false) {
  clearConnectTimer();
  retryBar.hidden = true;
  setConnState('connected', viaRelay ? 'Connected · Relay' : 'Connected · P2P');
  btnRecenter.disabled = false;
  if (isTennisMode) btnServe.disabled = false;
  statusMsg.innerHTML = sensorsRunning
    ? (isTennisMode ? 'Live! Swing like a racket — tilt for spin & aim!' : 'Live! Slice fruits, dodge the firecrackers!')
    : 'Paired! Tap <strong>Start</strong> to unlock motion sensors.';
  if (sensorsRunning) sendCtrl({ type: 'sensor_ready' });
  vibrate([20, 30, 20]);
}

function normalizeRoomCode(raw) {
  const clean = (raw || '').trim().toUpperCase().replace(/[^A-Z0-9-]/g, '');
  if (/^[A-Z0-9]{4}$/.test(clean)) return `${isTennisMode ? 'LT' : 'NM'}-${clean}`;
  return clean;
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
  relayActive = false; relayPendingEvents = []; relayLatestSample = null;
  if (relayTimer) { clearInterval(relayTimer); relayTimer = null; }
  [motionDc, ctrlDc, nativePc, conn].forEach((x) => { if (x) { try { x.close(); } catch {} } });
  motionDc = ctrlDc = nativePc = conn = null;
  if (peer) { try { peer.destroy(); } catch {} peer = null; }
}

function startRelay(roomId) {
  if (relayActive) return;
  relayActive = true;
  [motionDc, ctrlDc, nativePc].forEach((x) => { if (x) { try { x.close(); } catch {} } });
  motionDc = ctrlDc = nativePc = null;
  onHostConnected(true);
  if (relayTimer) clearInterval(relayTimer);

  const tick = async () => {
    if (!relayActive || relayBusy) return;
    relayBusy = true;
    const events = relayPendingEvents.splice(0, relayPendingEvents.length);
    let m = null;
    if (relayLatestSample) {
      m = {
        ...relayLatestSample,
        ax: relayPeak.ax, ay: relayPeak.ay, az: relayPeak.az,
        rx: relayPeak.rx, ry: relayPeak.ry, rz: relayPeak.rz
      };
      relayLatestSample = null;
      relayPeak.ax = relayPeak.ay = relayPeak.az = relayPeak.linMag = 0;
      relayPeak.rx = relayPeak.ry = relayPeak.rz = relayPeak.rotMag = 0;
    }
    try {
      const ac = new AbortController();
      const tm = setTimeout(() => ac.abort(), 900);
      const r = await fetch('/tt-signal', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'relay_push', room: roomId, m, events }),
        signal: ac.signal
      });
      clearTimeout(tm);
      if (r.ok) {
        const res = await r.json();
        if (Array.isArray(res.events)) res.events.forEach(handleHostMessage);
      }
    } catch {} finally { relayBusy = false; }
  };
  tick();
  relayTimer = setInterval(tick, RELAY_PUSH_MS);
}

async function tryCfSignal(roomId) {
  setConnState('connecting', '1/2 Reaching stall…');
  let res;
  try {
    res = await fetch(`/tt-signal?room=${encodeURIComponent(roomId)}`, { cache: 'no-store' });
  } catch { return 'unavailable'; }
  if (res.status === 404) {
    const b = await res.json().catch(() => null);
    return b && b.error === 'Room not found' ? 'room-not-found' : 'unavailable';
  }
  if (!res.ok) return 'unavailable';
  const data = await res.json().catch(() => null);
  if (!data || !data.ok || !data.offer) return 'room-not-found';

  setConnState('connecting', '2/2 Linking P2P…');
  await loadIceConfig();
  const pc = new RTCPeerConnection(activeIceConfig);
  nativePc = pc;
  pc.addEventListener('datachannel', (ev) => {
    const dc = ev.channel;
    if (dc.label === 'motion') {
      motionDc = dc;
      dc.addEventListener('message', (msg) => { try { handleHostMessage(JSON.parse(msg.data)); } catch {} });
      if (dc.readyState === 'open') onHostConnected(false);
      else dc.addEventListener('open', () => { if (motionDc === dc) onHostConnected(false); });
    } else {
      ctrlDc = dc;
      dc.addEventListener('message', (msg) => { try { handleHostMessage(JSON.parse(msg.data)); } catch {} });
      dc.addEventListener('close', () => { if (ctrlDc === dc) { setConnState('error', 'Disconnected'); retryBar.hidden = false; } });
    }
  });
  pc.addEventListener('iceconnectionstatechange', () => {
    if (nativePc !== pc || isLinkOpen()) return;
    const s = pc.iceConnectionState;
    if (s === 'checking') {
      setConnState('connecting', 'ICE checking…');
    } else if (s === 'failed') {
      clearConnectTimer();
      const lc = countSdpCandidates(pc.localDescription && pc.localDescription.sdp);
      const rc = countSdpCandidates(data.offer && data.offer.sdp);
      setConnState('error', `P2P failed (r:${lc.relay}/${rc.relay})`);
      statusMsg.textContent = `Direct WebRTC blocked (local h:${lc.host} s:${lc.srflx} r:${lc.relay}, remote h:${rc.host} s:${rc.srflx} r:${rc.relay}). Add a free TURN key in /turn-creds or disable Chrome mDNS flag on both devices.`;
      retryBar.hidden = false;
    }
  });

  await pc.setRemoteDescription(data.offer);
  const answer = await pc.createAnswer();
  await pc.setLocalDescription(answer);
  await waitForIceComplete(pc, 4000);

  const post = await fetch('/tt-signal', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'join', room: roomId, answer: pc.localDescription })
  });
  if (!post.ok) return 'error';
  // DO NOT silently hijack into slow 2 Hz D1 HTTP Relay! Keep direct WebRTC alive.
  return 'connecting';
}

async function connectToRoom(raw) {
  const roomId = normalizeRoomCode(raw);
  if (!roomId) { manualJoin.hidden = false; setConnState('error', 'Enter room'); return; }
  clearConnectTimer(); retryBar.hidden = true; manualJoin.hidden = true;
  currentRoom = roomId; roomDisplay.textContent = roomId; roomInput.value = roomId;
  teardown();

  connectTimer = setTimeout(() => {
    if (isLinkOpen()) return;
    setConnState('error', 'Timed out');
    retryBar.hidden = false;
  }, CONNECT_TIMEOUT_MS);

  try {
    const cf = await tryCfSignal(roomId);
    if (cf === 'connecting') return;
    if (cf === 'room-not-found') {
      clearConnectTimer(); setConnState('error', 'Room missing'); manualJoin.hidden = false; return;
    }
  } catch {}

  if (typeof window.Peer !== 'function') { clearConnectTimer(); setConnState('error', 'Pairing failed'); return; }
  peer = new window.Peer();
  peer.on('open', () => {
    conn = peer.connect(`${PEER_PREFIX}${roomId}`);
    conn.on('open', () => onHostConnected(false));
    conn.on('data', handleHostMessage);
    conn.on('close', () => { setConnState('error', 'Disconnected'); retryBar.hidden = false; });
  });
  peer.on('error', () => { clearConnectTimer(); setConnState('error', 'Server error'); retryBar.hidden = false; });
}

/* ── Sensors & Smooth 60 Hz Loop ── */
function handleOrientation(e) {
  if (typeof e.alpha === 'number') orient.alpha = e.alpha;
  if (typeof e.beta === 'number') orient.beta = e.beta;
  if (typeof e.gamma === 'number') orient.gamma = e.gamma;
}

let gx = 0, gy = 0, gz = 0;
function handleMotion(e) {
  let ax = 0, ay = 0, az = 0;
  const lin = e.acceleration, incl = e.accelerationIncludingGravity;
  if (lin && (lin.x !== null || lin.y !== null || lin.z !== null)) {
    ax = lin.x || 0; ay = lin.y || 0; az = lin.z || 0;
  } else if (incl && (incl.x !== null || incl.y !== null || incl.z !== null)) {
    gx = 0.8 * gx + 0.2 * (incl.x || 0); gy = 0.8 * gy + 0.2 * (incl.y || 0); gz = 0.8 * gz + 0.2 * (incl.z || 0);
    ax = (incl.x || 0) - gx; ay = (incl.y || 0) - gy; az = (incl.z || 0) - gz;
  }
  const lm = Math.hypot(ax, ay, az);
  if (lm > peak.linMag) { peak.ax = ax; peak.ay = ay; peak.az = az; peak.linMag = lm; }
  const rr = e.rotationRate;
  if (rr) {
    const rx = rr.beta || 0, ry = rr.alpha || 0, rz = rr.gamma || 0;
    const rm = Math.hypot(rx, ry, rz);
    if (rm > peak.rotMag) { peak.rx = rx; peak.ry = ry; peak.rz = rz; peak.rotMag = rm; }
  }
}

function getScreenAngle() {
  if (screen.orientation && typeof screen.orientation.angle === 'number') return screen.orientation.angle;
  return typeof window.orientation === 'number' ? window.orientation : 0;
}

function startStreamLoop() {
  if (sendTimer) clearInterval(sendTimer);
  sendTimer = setInterval(() => {
    const pkt = {
      type: 'm', seq: ++seq,
      a: Number(orient.alpha.toFixed(1)),
      b: Number(orient.beta.toFixed(1)),
      g: Number(orient.gamma.toFixed(1)),
      ax: Number(peak.ax.toFixed(2)),
      ay: Number(peak.ay.toFixed(2)),
      az: Number(peak.az.toFixed(2)),
      rx: Number(peak.rx.toFixed(0)),
      ry: Number(peak.ry.toFixed(0)),
      rz: Number(peak.rz.toFixed(0)),
      so: getScreenAngle()
    };
    const e = Math.max(peak.linMag / 15, peak.rotMag / 360);
    liveSwingDisplay = Math.max(e, liveSwingDisplay * 0.82);
    resetPeaks();
    if (sendMotion(pkt)) sentThisSec += 1;

    // Throttle DOM preview updates (~15 Hz) so phone CPU stays cool & responsive!
    if (++uiTick >= 4) {
      uiTick = 0;
      swingFill.style.width = `${Math.round(Math.min(1, liveSwingDisplay) * 100)}%`;
      const dP = Math.max(-45, Math.min(45, orient.beta - orientRef.beta));
      const dR = Math.max(-45, Math.min(45, orient.gamma - orientRef.gamma));
      bladePreview.style.transform = `rotateX(${-dP}deg) rotateY(${dR}deg) rotateZ(${dR * 0.3}deg)`;
    }
  }, SEND_INTERVAL_MS);
}

setInterval(() => { rateHzEl.textContent = `${sensorsRunning ? sentThisSec : 0} Hz`; sentThisSec = 0; }, 1000);

async function requestPermissions() {
  const tasks = [];
  if (typeof DeviceMotionEvent !== 'undefined' && typeof DeviceMotionEvent.requestPermission === 'function') tasks.push(DeviceMotionEvent.requestPermission());
  if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') tasks.push(DeviceOrientationEvent.requestPermission());
  if (tasks.length === 0) return true;
  return (await Promise.all(tasks)).every((r) => r === 'granted');
}

async function requestWakeLock() {
  if (!('wakeLock' in navigator)) return;
  try { wakeLock = await navigator.wakeLock.request('screen'); } catch {}
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && sensorsRunning) requestWakeLock();
});

function doRecenter() {
  orientRef.beta = orient.beta; orientRef.gamma = orient.gamma;
  sendCtrl({ type: 'recenter' });
  vibrate(22);
  bladeHint.textContent = 'CENTERED';
  setTimeout(() => { if (sensorsRunning) bladeHint.textContent = 'READY'; }, 400);
}

btnStart.addEventListener('click', async () => {
  if (sensorsRunning) { doRecenter(); return; }
  try {
    if (!(await requestPermissions())) {
      statusMsg.textContent = 'Motion permission denied. Allow Motion & Orientation and try again.';
      return;
    }
  } catch { statusMsg.textContent = 'Could not request motion permission.'; return; }
  window.addEventListener('deviceorientation', handleOrientation, true);
  window.addEventListener('devicemotion', handleMotion, true);
  sensorsRunning = true;
  sensorStateEl.textContent = 'Live';
  btnStart.classList.add('active');
  btnStart.textContent = 'Active';
  btnRecenter.disabled = false;
  requestWakeLock();
  startStreamLoop();
  sendCtrl({ type: 'sensor_ready' });
  vibrate(28);
  setTimeout(doRecenter, 200);
  statusMsg.textContent = 'Hold like a knife pointing at the stall, then tap Recenter.';
});

btnRecenter.addEventListener('click', doRecenter);
btnServe.addEventListener('click', () => { sendCtrl({ type: 'serve' }); vibrate(25); });
btnRetry.addEventListener('click', () => currentRoom ? connectToRoom(currentRoom) : (manualJoin.hidden = false));
btnChangeRoom.addEventListener('click', () => { clearConnectTimer(); manualJoin.hidden = false; retryBar.hidden = true; roomInput.focus(); });
btnJoin.addEventListener('click', () => connectToRoom(roomInput.value));
roomInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') connectToRoom(roomInput.value); });

const p = new URLSearchParams(window.location.search);
const h = new URLSearchParams(window.location.hash.replace(/^#/, ''));
const room = p.get('room') || h.get('room');
if (room) connectToRoom(room);
else { manualJoin.hidden = false; setConnState('connecting', 'Enter Room'); }
