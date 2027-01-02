/* ============================================================================
   Blade Orchard — Phone Sword Controller (Stage 1: Pairing & Motion Stream)
   Reuses same-origin /tt-signal + auto HTTPS Relay + PeerJS fallback,
   plus iOS DeviceMotionEvent/DeviceOrientationEvent permission flow.
   ============================================================================ */
const PEER_PREFIX = 'arunk-blade-';
const SEND_INTERVAL_MS = 1000 / 60; // ~60 Hz on WebRTC
const RELAY_PUSH_MS = 50;           // ~20 Hz HTTPS relay fallback (peak swing preserved)
const WEBRTC_FAST_FALLBACK_MS = 5500;
const CONNECT_TIMEOUT_MS = 14000;

const ICE_CONFIG = {
  iceCandidatePoolSize: 2,
  iceServers: [
    { urls: 'stun:stun.cloudflare.com:3478' },
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' }
  ]
};

const connPill = document.getElementById('conn-pill');
const connLabel = document.getElementById('conn-label');
const roomDisplay = document.getElementById('room-display');
const httpsWarning = document.getElementById('https-warning');
const manualJoin = document.getElementById('manual-join');
const roomInput = document.getElementById('room-input');
const btnJoin = document.getElementById('btn-join');
const retryBar = document.getElementById('retry-bar');
const retryTip = document.getElementById('retry-tip');
const btnRetry = document.getElementById('btn-retry');
const btnChangeRoom = document.getElementById('btn-change-room');

const rateHzEl = document.getElementById('rate-hz');
const sensorStateEl = document.getElementById('sensor-state');
const angleReadout = document.getElementById('angle-readout');
const swordPreview = document.getElementById('sword-preview');
const swordHint = document.getElementById('sword-hint');
const swingFill = document.getElementById('swing-fill');
const flashOverlay = document.getElementById('flash-overlay');
const statusMsg = document.getElementById('status-msg');

const btnStart = document.getElementById('btn-start');
const btnStartLabel = document.getElementById('btn-start-label');
const btnRecenter = document.getElementById('btn-recenter');

const isLocal = location.hostname === 'localhost' || location.hostname === '127.0.0.1';
if (!window.isSecureContext && !isLocal) httpsWarning.hidden = false;

let peer = null;
let conn = null;
let nativePc = null;
let nativeDc = null;
let relayActive = false;
let relayTimer = null;
let relayBusy = false;
let relayPendingEvents = [];
let relayLatestSample = null;
const relayPeak = { ax: 0, ay: 0, az: 0, linMag: 0, rx: 0, ry: 0, rz: 0, rotMag: 0 };

let currentRoom = '';
let sensorsRunning = false;
let sendTimer = null;
let wakeLock = null;
let connectTimer = null;
let retryCount = 0;
let seq = 0;
let sentThisSec = 0;
let userHasInteracted = false;

window.addEventListener('pointerdown', () => { userHasInteracted = true; }, { once: true });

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
  if (!userHasInteracted) return;
  if (typeof navigator.vibrate === 'function') {
    try { navigator.vibrate(pattern); } catch {}
  }
}

function triggerHitFeedback(intensity = 0.6) {
  vibrate(Math.round(22 + Math.min(1, intensity) * 48));
  flashOverlay.classList.add('hit');
  swordHint.textContent = intensity > 0.7 ? 'SLASH!' : 'SWING!';
  setTimeout(() => flashOverlay.classList.remove('hit'), 130);
  setTimeout(() => { if (sensorsRunning) swordHint.textContent = 'READY'; }, 340);
}

function normalizeRoomCode(raw) {
  const clean = (raw || '').trim().toUpperCase().replace(/[^A-Z0-9-]/g, '');
  if (!clean) return '';
  if (/^[A-Z0-9]{4}$/.test(clean)) return `SW-${clean}`;
  return clean;
}

function clearConnectTimer() {
  if (connectTimer) { clearTimeout(connectTimer); connectTimer = null; }
}

function isLinkOpen() {
  return Boolean(relayActive || (nativeDc && nativeDc.readyState === 'open') || (conn && conn.open));
}

function sendJson(obj) {
  if (nativeDc && nativeDc.readyState === 'open') {
    try { nativeDc.send(JSON.stringify(obj)); return true; } catch {}
  }
  if (conn && conn.open) {
    try { conn.send(obj); return true; } catch {}
  }
  if (relayActive && currentRoom) {
    if (obj && obj.type === 'm') {
      relayLatestSample = obj;
      const lm = Math.hypot(obj.ax || 0, obj.ay || 0, obj.az || 0);
      if (lm >= relayPeak.linMag) {
        relayPeak.ax = obj.ax || 0; relayPeak.ay = obj.ay || 0; relayPeak.az = obj.az || 0; relayPeak.linMag = lm;
      }
      const rm = Math.hypot(obj.rx || 0, obj.ry || 0, obj.rz || 0);
      if (rm >= relayPeak.rotMag) {
        relayPeak.rx = obj.rx || 0; relayPeak.ry = obj.ry || 0; relayPeak.rz = obj.rz || 0; relayPeak.rotMag = rm;
      }
      return true;
    }
    relayPendingEvents.push(obj);
    return true;
  }
  return false;
}

function handleHostMessage(data) {
  if (!data || typeof data !== 'object') return;
  if (data.type === 'hit') triggerHitFeedback(data.intensity || 0.6);
}

function onHostConnected(viaRelay = false) {
  clearConnectTimer();
  retryBar.hidden = true;
  setConnState('connected', viaRelay ? 'Connected (Relay)' : 'Connected');
  btnRecenter.disabled = false;
  statusMsg.innerHTML = sensorsRunning
    ? 'Live! Tilt smoothly and flick your wrist to swing.'
    : 'Paired! Tap <strong>Start</strong> to enable motion sensors.';
  if (sensorsRunning) sendJson({ type: 'sensor_ready' });
  vibrate([20, 30, 20]);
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

function teardownLinks() {
  relayActive = false;
  relayPendingEvents = [];
  relayLatestSample = null;
  if (relayTimer) { clearInterval(relayTimer); relayTimer = null; }
  if (nativeDc) { try { nativeDc.close(); } catch {} nativeDc = null; }
  if (nativePc) { try { nativePc.close(); } catch {} nativePc = null; }
  if (conn) { try { conn.close(); } catch {} conn = null; }
  if (peer) { try { peer.destroy(); } catch {} peer = null; }
}

function startPhoneRelayMode(cleanRoom) {
  if (relayActive) return;
  relayActive = true;
  if (nativeDc) { try { nativeDc.close(); } catch {} nativeDc = null; }
  if (nativePc) { try { nativePc.close(); } catch {} nativePc = null; }
  onHostConnected(true);
  if (relayTimer) clearInterval(relayTimer);

  const pushOnce = async () => {
    if (!relayActive || relayBusy) return;
    relayBusy = true;
    const eventsToSend = relayPendingEvents.splice(0, relayPendingEvents.length);
    let mPayload = null;
    if (relayLatestSample) {
      mPayload = {
        ...relayLatestSample,
        ax: relayPeak.ax, ay: relayPeak.ay, az: relayPeak.az,
        rx: relayPeak.rx, ry: relayPeak.ry, rz: relayPeak.rz
      };
      relayLatestSample = null;
      relayPeak.ax = relayPeak.ay = relayPeak.az = relayPeak.linMag = 0;
      relayPeak.rx = relayPeak.ry = relayPeak.rz = relayPeak.rotMag = 0;
    }
    try {
      const r = await fetch('/tt-signal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'relay_push', room: cleanRoom, m: mPayload, events: eventsToSend })
      });
      if (r.ok) {
        const res = await r.json();
        if (res && Array.isArray(res.events)) res.events.forEach(handleHostMessage);
      }
    } catch {} finally {
      relayBusy = false;
    }
  };
  pushOnce();
  relayTimer = setInterval(pushOnce, RELAY_PUSH_MS);
}

async function tryCfSignalConnect(cleanRoom) {
  setConnState('connecting', '1/3 Reaching laptop…');
  let res;
  try {
    res = await fetch(`/tt-signal?room=${encodeURIComponent(cleanRoom)}`, { cache: 'no-store' });
  } catch {
    return 'unavailable';
  }
  if (res.status === 404) {
    const body = await res.json().catch(() => null);
    return body && body.error === 'Room not found' ? 'room-not-found' : 'unavailable';
  }
  if (!res.ok) return 'unavailable';
  const data = await res.json().catch(() => null);
  if (!data || !data.ok || !data.offer) return 'room-not-found';

  setConnState('connecting', '2/3 Linking WebRTC…');
  const pc = new RTCPeerConnection(ICE_CONFIG);
  nativePc = pc;
  pc.addEventListener('datachannel', (ev) => {
    const dc = ev.channel;
    nativeDc = dc;
    dc.addEventListener('open', () => { if (nativeDc === dc) onHostConnected(false); });
    dc.addEventListener('message', (msg) => { try { handleHostMessage(JSON.parse(msg.data)); } catch {} });
    dc.addEventListener('close', () => {
      if (nativeDc !== dc) return;
      setConnState('error', 'Disconnected');
      retryBar.hidden = false;
    });
  });
  pc.addEventListener('iceconnectionstatechange', () => {
    if (nativePc !== pc || isLinkOpen()) return;
    if (pc.iceConnectionState === 'failed') startPhoneRelayMode(cleanRoom);
  });

  await pc.setRemoteDescription(data.offer);
  const answer = await pc.createAnswer();
  await pc.setLocalDescription(answer);
  await waitForIceComplete(pc, 950);

  const postRes = await fetch('/tt-signal', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'join', room: cleanRoom, answer: pc.localDescription })
  });
  if (!postRes.ok) return 'error';

  setTimeout(() => {
    if (!isLinkOpen() && nativePc === pc) startPhoneRelayMode(cleanRoom);
  }, WEBRTC_FAST_FALLBACK_MS);
  return 'connecting';
}

async function connectToRoom(roomId) {
  const cleanRoom = normalizeRoomCode(roomId);
  if (!cleanRoom) {
    manualJoin.hidden = false;
    setConnState('error', 'No room code');
    return;
  }
  clearConnectTimer();
  retryBar.hidden = true;
  manualJoin.hidden = true;
  currentRoom = cleanRoom;
  roomDisplay.textContent = cleanRoom;
  roomInput.value = cleanRoom;
  teardownLinks();

  connectTimer = setTimeout(() => {
    if (isLinkOpen()) return;
    setConnState('error', 'Timed out');
    retryBar.hidden = false;
  }, CONNECT_TIMEOUT_MS);

  try {
    const cf = await tryCfSignalConnect(cleanRoom);
    if (cf === 'connecting') return;
    if (cf === 'room-not-found') {
      clearConnectTimer();
      setConnState('error', 'Room not found');
      statusMsg.innerHTML = `Room <strong>${cleanRoom}</strong> not found. Re-scan the latest QR on your laptop.`;
      manualJoin.hidden = false;
      return;
    }
  } catch {}

  // Static host fallback (e.g. Netlify): clean PeerJS defaults
  if (typeof window.Peer !== 'function') {
    clearConnectTimer();
    setConnState('error', 'Pairing failed');
    return;
  }
  setConnState('connecting', 'PeerJS pairing…');
  peer = new window.Peer();
  peer.on('open', () => {
    conn = peer.connect(`${PEER_PREFIX}${cleanRoom}`);
    conn.on('open', () => onHostConnected(false));
    conn.on('data', handleHostMessage);
    conn.on('close', () => { setConnState('error', 'Disconnected'); retryBar.hidden = false; });
  });
  peer.on('error', () => {
    clearConnectTimer();
    setConnState('error', 'Server error');
    retryBar.hidden = false;
  });
}

/* ── Sensor Handling (iOS Promise.all permission inside click handler!) ── */
function handleOrientation(e) {
  if (typeof e.alpha === 'number') orient.alpha = e.alpha;
  if (typeof e.beta === 'number') orient.beta = e.beta;
  if (typeof e.gamma === 'number') orient.gamma = e.gamma;
}

let gravX = 0, gravY = 0, gravZ = 0;
function handleMotion(e) {
  let ax = 0, ay = 0, az = 0;
  const lin = e.acceleration;
  const incl = e.accelerationIncludingGravity;
  if (lin && (lin.x !== null || lin.y !== null || lin.z !== null)) {
    ax = lin.x || 0; ay = lin.y || 0; az = lin.z || 0;
  } else if (incl && (incl.x !== null || incl.y !== null || incl.z !== null)) {
    gravX = 0.8 * gravX + 0.2 * (incl.x || 0);
    gravY = 0.8 * gravY + 0.2 * (incl.y || 0);
    gravZ = 0.8 * gravZ + 0.2 * (incl.z || 0);
    ax = (incl.x || 0) - gravX; ay = (incl.y || 0) - gravY; az = (incl.z || 0) - gravZ;
  }
  const linMag = Math.hypot(ax, ay, az);
  if (linMag > peak.linMag) {
    peak.ax = ax; peak.ay = ay; peak.az = az; peak.linMag = linMag;
  }
  const rr = e.rotationRate;
  if (rr) {
    const rx = rr.beta || 0, ry = rr.alpha || 0, rz = rr.gamma || 0;
    const rotMag = Math.hypot(rx, ry, rz);
    if (rotMag > peak.rotMag) {
      peak.rx = rx; peak.ry = ry; peak.rz = rz; peak.rotMag = rotMag;
    }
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
      type: 'm',
      t: Math.round(performance.now()),
      seq: ++seq,
      a: Number(orient.alpha.toFixed(2)),
      b: Number(orient.beta.toFixed(2)),
      g: Number(orient.gamma.toFixed(2)),
      ax: Number(peak.ax.toFixed(2)),
      ay: Number(peak.ay.toFixed(2)),
      az: Number(peak.az.toFixed(2)),
      rx: Number(peak.rx.toFixed(1)),
      ry: Number(peak.ry.toFixed(1)),
      rz: Number(peak.rz.toFixed(1)),
      so: getScreenAngle()
    };

    const e = Math.max(peak.linMag / 16, peak.rotMag / 390);
    liveSwingDisplay = Math.max(e, liveSwingDisplay * 0.84);
    swingFill.style.width = `${Math.round(Math.min(1, liveSwingDisplay) * 100)}%`;

    const dPitch = Math.max(-50, Math.min(50, orient.beta - orientRef.beta));
    const dRoll = Math.max(-50, Math.min(50, orient.gamma - orientRef.gamma));
    swordPreview.style.transform = `rotateX(${-dPitch}deg) rotateY(${dRoll}deg) rotateZ(${dRoll * 0.3}deg)`;
    angleReadout.textContent = `${Math.round(dRoll)}° / ${Math.round(dPitch)}°`;

    resetPeaks();
    if (sendJson(pkt)) sentThisSec += 1;
  }, SEND_INTERVAL_MS);
}

setInterval(() => {
  rateHzEl.textContent = `${sensorsRunning ? sentThisSec : 0} Hz`;
  sentThisSec = 0;
}, 1000);

async function requestMotionPermissions() {
  const tasks = [];
  if (typeof DeviceMotionEvent !== 'undefined' && typeof DeviceMotionEvent.requestPermission === 'function') {
    tasks.push(DeviceMotionEvent.requestPermission());
  }
  if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
    tasks.push(DeviceOrientationEvent.requestPermission());
  }
  if (tasks.length === 0) return true;
  const results = await Promise.all(tasks);
  return results.every((r) => r === 'granted');
}

async function requestWakeLock() {
  if (!('wakeLock' in navigator)) return;
  try { wakeLock = await navigator.wakeLock.request('screen'); } catch {}
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && sensorsRunning) requestWakeLock();
});

btnStart.addEventListener('click', async () => {
  if (sensorsRunning) { doRecenter(); return; }
  try {
    const ok = await requestMotionPermissions();
    if (!ok) {
      statusMsg.innerHTML = 'Motion permission denied. Allow Motion &amp; Orientation Access and try again.';
      return;
    }
  } catch (err) {
    statusMsg.innerHTML = `Permission error: ${err && err.message ? err.message : 'blocked'}`;
    return;
  }
  window.addEventListener('deviceorientation', handleOrientation, true);
  window.addEventListener('devicemotion', handleMotion, true);
  sensorsRunning = true;
  sensorStateEl.textContent = 'Live';
  btnStart.classList.add('active');
  btnStartLabel.textContent = 'Active';
  btnRecenter.disabled = false;
  requestWakeLock();
  startStreamLoop();
  sendJson({ type: 'sensor_ready' });
  vibrate(30);
  setTimeout(() => {
    orientRef.beta = orient.beta;
    orientRef.gamma = orient.gamma;
    sendJson({ type: 'recenter' });
  }, 220);
  statusMsg.innerHTML = 'Hold like a sword pointing at the screen, then tap <strong>Recenter</strong>.';
});

function doRecenter() {
  orientRef.beta = orient.beta;
  orientRef.gamma = orient.gamma;
  sendJson({ type: 'recenter' });
  vibrate(22);
  swordHint.textContent = 'CENTERED';
  setTimeout(() => { if (sensorsRunning) swordHint.textContent = 'READY'; }, 420);
  statusMsg.innerHTML = 'Sword recentered! Tilt smoothly &amp; flick your wrist.';
}

btnRecenter.addEventListener('click', doRecenter);
btnRetry.addEventListener('click', () => currentRoom ? connectToRoom(currentRoom) : (manualJoin.hidden = false));
btnChangeRoom.addEventListener('click', () => { clearConnectTimer(); manualJoin.hidden = false; retryBar.hidden = true; roomInput.focus(); });
btnJoin.addEventListener('click', () => connectToRoom(roomInput.value));
roomInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') connectToRoom(roomInput.value); });

const params = new URLSearchParams(window.location.search);
const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));
const initialRoom = params.get('room') || hashParams.get('room');
if (initialRoom) connectToRoom(initialRoom);
else {
  manualJoin.hidden = false;
  setConnState('connecting', 'Enter Room');
  statusMsg.textContent = 'Scan the QR code on the laptop or enter the room code above.';
}
