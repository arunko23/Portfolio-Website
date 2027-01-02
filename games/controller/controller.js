/* ============================================================================
   Phone Bat Controller — WebRTC (PeerJS) + ~60 Hz Motion Sensor Streaming
   ============================================================================ */
const PEER_PREFIX = 'arunk-tt-';
const SEND_INTERVAL_MS = 1000 / 60; // ~60 packets/sec

const connPill = document.getElementById('conn-pill');
const connLabel = document.getElementById('conn-label');
const roomDisplay = document.getElementById('room-display');
const httpsWarning = document.getElementById('https-warning');
const manualJoin = document.getElementById('manual-join');
const roomInput = document.getElementById('room-input');
const btnJoin = document.getElementById('btn-join');

const scoreCpuEl = document.getElementById('score-cpu');
const scorePlayerEl = document.getElementById('score-player');
const rateHzEl = document.getElementById('rate-hz');
const sensorStateEl = document.getElementById('sensor-state');
const batPreview = document.getElementById('bat-preview');
const batHint = document.getElementById('bat-hint');
const swingFill = document.getElementById('swing-fill');
const angleReadout = document.getElementById('angle-readout');
const flashOverlay = document.getElementById('flash-overlay');
const statusMsg = document.getElementById('status-msg');

const btnStart = document.getElementById('btn-start');
const btnStartLabel = document.getElementById('btn-start-label');
const btnRecenter = document.getElementById('btn-recenter');
const btnServe = document.getElementById('btn-serve');

/* ── Check secure context (HTTPS required for iOS/Android motion sensors) ── */
const isLocal = location.hostname === 'localhost' || location.hostname === '127.0.0.1';
if (!window.isSecureContext && !isLocal) {
  httpsWarning.hidden = false;
}

/* ── State ── */
let peer = null;
let conn = null;
let currentRoom = '';
let sensorsRunning = false;
let sendTimer = null;
let wakeLock = null;
let seq = 0;
let sentCountThisSec = 0;

// Latest orientation angles
const orient = { alpha: 0, beta: 90, gamma: 0 };
const orientRef = { beta: 90, gamma: 0 };
let liveSwingDisplay = 0;

// Track peak linear acceleration & rotation rate between 60 Hz ticks so fast snaps aren't missed
const peak = {
  ax: 0, ay: 0, az: 0,
  linMag: 0,
  rx: 0, ry: 0, rz: 0,
  rotMag: 0
};

function resetPeaks() {
  peak.ax = peak.ay = peak.az = peak.linMag = 0;
  peak.rx = peak.ry = peak.rz = peak.rotMag = 0;
}

/* ── Helpers ── */
function setConnState(state, text) {
  connPill.dataset.state = state;
  connLabel.textContent = text;
}

function vibrate(pattern) {
  if (typeof navigator.vibrate === 'function') {
    try { navigator.vibrate(pattern); } catch {}
  }
}

function triggerHitFeedback(intensity = 0.7) {
  const clamped = Math.max(0.2, Math.min(1, intensity));
  const ms = Math.round(25 + clamped * 55);
  vibrate(ms);
  flashOverlay.classList.add('hit');
  batHint.textContent = intensity > 0.75 ? 'SMASH!' : 'HIT!';
  setTimeout(() => {
    flashOverlay.classList.remove('hit');
  }, 140);
  setTimeout(() => {
    if (sensorsRunning) batHint.textContent = 'READY';
  }, 360);
}

function sendJson(obj) {
  if (conn && conn.open) {
    try {
      conn.send(obj);
      return true;
    } catch {}
  }
  return false;
}

async function requestWakeLock() {
  if (!('wakeLock' in navigator)) return;
  try {
    wakeLock = await navigator.wakeLock.request('screen');
  } catch {
    // non-fatal
  }
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && sensorsRunning) {
    requestWakeLock();
  }
});

/* ── WebRTC Pairing (PeerJS) ── */
function connectToRoom(roomId) {
  const cleanRoom = (roomId || '').trim().toUpperCase();
  if (!cleanRoom) {
    manualJoin.hidden = false;
    setConnState('error', 'No room code');
    return;
  }

  currentRoom = cleanRoom;
  roomDisplay.textContent = cleanRoom;
  manualJoin.hidden = true;
  setConnState('connecting', 'Connecting…');

  if (conn) {
    try { conn.close(); } catch {}
    conn = null;
  }
  if (peer) {
    try { peer.destroy(); } catch {}
    peer = null;
  }

  if (typeof window.Peer !== 'function') {
    setConnState('error', 'PeerJS failed');
    statusMsg.textContent = 'Could not load PeerJS library. Check your connection.';
    return;
  }

  peer = new window.Peer(undefined, {
    debug: 0,
    config: {
      iceServers: [
        { urls: 'stun:stun.l.google.com:19302' },
        { urls: 'stun:stun1.l.google.com:19302' },
        { urls: 'stun:global.stun.twilio.com:3478' }
      ]
    }
  });

  peer.on('open', () => {
    const hostId = `${PEER_PREFIX}${cleanRoom}`;
    conn = peer.connect(hostId, { reliable: true, serialization: 'json' });

    conn.on('open', () => {
      setConnState('connected', 'Connected');
      btnRecenter.disabled = false;
      btnServe.disabled = false;
      statusMsg.innerHTML = sensorsRunning
        ? 'Live! Swing fast for power, tilt for spin.'
        : 'Paired! Tap <strong>Start</strong> to enable motion sensors.';
      sendJson({ type: 'hello' });
      if (sensorsRunning) sendJson({ type: 'sensor_ready' });
      vibrate([20, 30, 20]);
    });

    conn.on('data', (data) => {
      if (!data || typeof data !== 'object') return;
      if (data.type === 'hit') {
        triggerHitFeedback(data.intensity || 0.6);
      } else if (data.type === 'point') {
        scorePlayerEl.textContent = data.playerScore;
        scoreCpuEl.textContent = data.cpuScore;
        if (data.winner === 'player') {
          vibrate([40, 40, 70]);
          statusMsg.innerHTML = '<strong>Point!</strong> Nice shot!';
        } else {
          vibrate(85);
          statusMsg.innerHTML = 'CPU scored — get ready!';
        }
      } else if (data.type === 'serve') {
        if (data.server === 'player') {
          statusMsg.innerHTML = '<strong>Your serve!</strong> Swing or tap Serve.';
        } else {
          statusMsg.innerHTML = 'CPU serving — get ready!';
        }
      }
    });

    conn.on('close', () => {
      setConnState('error', 'Disconnected');
      statusMsg.innerHTML = 'Connection closed. Re-scan QR on laptop or reload.';
      btnRecenter.disabled = true;
      btnServe.disabled = true;
    });

    conn.on('error', () => {
      setConnState('error', 'Connection error');
    });
  });

  peer.on('error', (err) => {
    if (err && err.type === 'peer-unavailable') {
      setConnState('error', 'Room not found');
      statusMsg.innerHTML = `Room <strong>${cleanRoom}</strong> not found. Check the laptop QR code.`;
      manualJoin.hidden = false;
    } else {
      setConnState('error', `WebRTC: ${err ? err.type : 'error'}`);
    }
  });
}

/* ── Sensor Handlers ── */
function handleOrientation(e) {
  if (typeof e.alpha === 'number') orient.alpha = e.alpha;
  if (typeof e.beta === 'number') orient.beta = e.beta;
  if (typeof e.gamma === 'number') orient.gamma = e.gamma;
}

// Simple low-pass gravity filter fallback if acceleration (without gravity) is null
let gravX = 0;
let gravY = 0;
let gravZ = 0;

function handleMotion(e) {
  let ax = 0, ay = 0, az = 0;
  const lin = e.acceleration;
  const incl = e.accelerationIncludingGravity;

  if (lin && (lin.x !== null || lin.y !== null || lin.z !== null)) {
    ax = lin.x || 0;
    ay = lin.y || 0;
    az = lin.z || 0;
  } else if (incl && (incl.x !== null || incl.y !== null || incl.z !== null)) {
    const k = 0.8;
    gravX = k * gravX + (1 - k) * (incl.x || 0);
    gravY = k * gravY + (1 - k) * (incl.y || 0);
    gravZ = k * gravZ + (1 - k) * (incl.z || 0);
    ax = (incl.x || 0) - gravX;
    ay = (incl.y || 0) - gravY;
    az = (incl.z || 0) - gravZ;
  }

  const linMag = Math.hypot(ax, ay, az);
  if (linMag > peak.linMag) {
    peak.ax = ax;
    peak.ay = ay;
    peak.az = az;
    peak.linMag = linMag;
  }

  const rr = e.rotationRate;
  if (rr) {
    const rx = rr.beta || 0;   // deg/s around X
    const ry = rr.alpha || 0;  // deg/s around Z/heading depending on browser
    const rz = rr.gamma || 0;  // deg/s around Y
    const rotMag = Math.hypot(rx, ry, rz);
    if (rotMag > peak.rotMag) {
      peak.rx = rx;
      peak.ry = ry;
      peak.rz = rz;
      peak.rotMag = rotMag;
    }
  }
}

function getScreenOrientationAngle() {
  if (screen.orientation && typeof screen.orientation.angle === 'number') {
    return screen.orientation.angle;
  }
  if (typeof window.orientation === 'number') {
    return window.orientation;
  }
  return 0;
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
      so: getScreenOrientationAngle()
    };

    const swingEnergy = Math.max(peak.linMag / 22, peak.rotMag / 520);
    liveSwingDisplay = Math.max(swingEnergy, liveSwingDisplay * 0.84);
    swingFill.style.width = `${Math.round(Math.min(1, liveSwingDisplay) * 100)}%`;

    // Live visual bat tilt preview
    const dPitch = Math.max(-45, Math.min(45, orient.beta - orientRef.beta));
    const dRoll = Math.max(-45, Math.min(45, orient.gamma - orientRef.gamma));
    batPreview.style.transform = `rotateX(${-dPitch}deg) rotateY(${dRoll}deg) rotateZ(${dRoll * 0.25}deg)`;
    angleReadout.textContent = `${Math.round(dRoll)}° / ${Math.round(dPitch)}°`;

    resetPeaks();

    if (sendJson(pkt)) {
      sentCountThisSec += 1;
    }
  }, SEND_INTERVAL_MS);
}

// Update sent Hz counter every second
setInterval(() => {
  rateHzEl.textContent = `${sensorsRunning ? sentCountThisSec : 0} Hz`;
  sentCountThisSec = 0;
}, 1000);

/* ── Start Button: MUST request iOS motion permissions directly in click handler ── */
async function requestMotionPermissions() {
  const tasks = [];
  if (typeof DeviceMotionEvent !== 'undefined' && typeof DeviceMotionEvent.requestPermission === 'function') {
    tasks.push(DeviceMotionEvent.requestPermission());
  }
  if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
    tasks.push(DeviceOrientationEvent.requestPermission());
  }
  if (tasks.length === 0) return true; // Android / non-iOS browsers
  const results = await Promise.all(tasks);
  return results.every((res) => res === 'granted');
}

btnStart.addEventListener('click', async () => {
  if (sensorsRunning) {
    // Re-trigger recenter if user taps active button
    doRecenter();
    return;
  }

  try {
    const granted = await requestMotionPermissions();
    if (!granted) {
      statusMsg.innerHTML = 'Motion permission denied. Enable Motion & Orientation Access in Settings and try again.';
      return;
    }
  } catch (err) {
    statusMsg.innerHTML = `Sensor permission error: ${err && err.message ? err.message : 'blocked'}`;
    return;
  }

  window.addEventListener('deviceorientation', handleOrientation, true);
  window.addEventListener('devicemotion', handleMotion, true);
  sensorsRunning = true;
  sensorStateEl.textContent = 'Sensors On';
  btnStart.classList.add('active');
  btnStartLabel.textContent = 'Active (Tap to Recenter)';
  batHint.textContent = 'READY';
  btnRecenter.disabled = false;
  requestWakeLock();
  startStreamLoop();
  sendJson({ type: 'sensor_ready' });
  vibrate(30);

  // Auto-recenter shortly after first samples arrive
  setTimeout(() => {
    orientRef.beta = orient.beta;
    orientRef.gamma = orient.gamma;
    sendJson({ type: 'recenter' });
  }, 220);

  statusMsg.innerHTML = 'Hold like a bat facing the screen, then tap <strong>Recenter</strong>.';
});

function doRecenter() {
  orientRef.beta = orient.beta;
  orientRef.gamma = orient.gamma;
  sendJson({ type: 'recenter' });
  vibrate(22);
  batHint.textContent = 'CENTERED';
  setTimeout(() => {
    if (sensorsRunning) batHint.textContent = 'READY';
  }, 450);
  statusMsg.innerHTML = 'Bat recentered! Swing faster for power, tilt for spin.';
}

btnRecenter.addEventListener('click', doRecenter);

btnServe.addEventListener('click', () => {
  sendJson({ type: 'serve' });
  vibrate(28);
});

btnJoin.addEventListener('click', () => {
  connectToRoom(roomInput.value);
});

roomInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') connectToRoom(roomInput.value);
});

/* ── Boot from URL query param ?room=TT-XXXX ── */
const params = new URLSearchParams(window.location.search);
const initialRoom = params.get('room');
if (initialRoom) {
  connectToRoom(initialRoom);
} else {
  manualJoin.hidden = false;
  setConnState('connecting', 'Enter Room');
  statusMsg.textContent = 'Scan the QR code on the laptop or enter the room code above.';
}
