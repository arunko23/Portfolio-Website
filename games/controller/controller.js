/* ============================================================================
   Phone Bat Controller — WebRTC (PeerJS) + ~60 Hz Motion Sensor Streaming
   ============================================================================ */
const PEER_PREFIX = 'arunk-tt-';
const SEND_INTERVAL_MS = 1000 / 60; // ~60 packets/sec on WebRTC
const RELAY_PUSH_MS = 95;           // ~10.5 Hz HTTPS relay fallback (with peak swing preserved!)
const WEBRTC_FAST_FALLBACK_MS = 4500;
const CONNECT_TIMEOUT_MS = 12000;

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
let seq = 0;
let sentCountThisSec = 0;
let connectTimer = null;
let retryCount = 0;
let userHasInteracted = false;

window.addEventListener('pointerdown', () => { userHasInteracted = true; }, { once: true });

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
  if (!userHasInteracted) return;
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
  if (nativeDc && nativeDc.readyState === 'open') {
    try {
      nativeDc.send(JSON.stringify(obj));
      return true;
    } catch {}
  }
  if (conn && conn.open) {
    try {
      conn.send(obj);
      return true;
    } catch {}
  }
  if (relayActive && currentRoom) {
    if (obj && obj.type === 'm') {
      relayLatestSample = obj;
      const linMag = Math.hypot(obj.ax || 0, obj.ay || 0, obj.az || 0);
      if (linMag >= relayPeak.linMag) {
        relayPeak.ax = obj.ax || 0;
        relayPeak.ay = obj.ay || 0;
        relayPeak.az = obj.az || 0;
        relayPeak.linMag = linMag;
      }
      const rotMag = Math.hypot(obj.rx || 0, obj.ry || 0, obj.rz || 0);
      if (rotMag >= relayPeak.rotMag) {
        relayPeak.rx = obj.rx || 0;
        relayPeak.ry = obj.ry || 0;
        relayPeak.rz = obj.rz || 0;
        relayPeak.rotMag = rotMag;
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
}

function onHostConnected(viaRelay = false) {
  clearConnectTimer();
  retryBar.hidden = true;
  setConnState('connected', viaRelay ? 'Connected (Relay)' : 'Connected');
  btnRecenter.disabled = false;
  btnServe.disabled = false;
  statusMsg.innerHTML = sensorsRunning
    ? 'Live! Swing fast for power, tilt for spin.'
    : 'Paired! Tap <strong>Start</strong> to enable motion sensors.';
  sendJson({ type: 'hello' });
  if (sensorsRunning) sendJson({ type: 'sensor_ready' });
  vibrate([20, 30, 20]);
}

function isLinkOpen() {
  return Boolean(relayActive || (nativeDc && nativeDc.readyState === 'open') || (conn && conn.open));
}

function startPhoneRelayMode(cleanRoom) {
  if (relayActive) return;
  relayActive = true;
  // Close stalled P2P attempt cleanly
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
        ax: relayPeak.ax,
        ay: relayPeak.ay,
        az: relayPeak.az,
        rx: relayPeak.rx,
        ry: relayPeak.ry,
        rz: relayPeak.rz
      };
      relayLatestSample = null;
      relayPeak.ax = relayPeak.ay = relayPeak.az = relayPeak.linMag = 0;
      relayPeak.rx = relayPeak.ry = relayPeak.rz = relayPeak.rotMag = 0;
    }
    try {
      const r = await fetch('/tt-signal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'relay_push',
          room: cleanRoom,
          m: mPayload,
          events: eventsToSend
        })
      });
      if (r.ok) {
        const res = await r.json();
        if (res && Array.isArray(res.events)) {
          res.events.forEach(handleHostMessage);
        }
      }
    } catch {
      // keep trying silently on next tick
    } finally {
      relayBusy = false;
    }
  };

  pushOnce();
  relayTimer = setInterval(pushOnce, RELAY_PUSH_MS);
}

function waitForIceComplete(pc, timeoutMs = 1800) {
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

function teardownLinks() {
  relayActive = false;
  relayPendingEvents = [];
  relayLatestSample = null;
  if (relayTimer) {
    clearInterval(relayTimer);
    relayTimer = null;
  }
  if (nativeDc) {
    try { nativeDc.close(); } catch {}
    nativeDc = null;
  }
  if (nativePc) {
    try { nativePc.close(); } catch {}
    nativePc = null;
  }
  if (conn) {
    try { conn.close(); } catch {}
    conn = null;
  }
  if (peer) {
    try { peer.destroy(); } catch {}
    peer = null;
  }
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

function normalizeRoomCode(raw) {
  const clean = (raw || '').trim().toUpperCase().replace(/[^A-Z0-9-]/g, '');
  if (!clean) return '';
  if (/^[A-Z0-9]{4}$/.test(clean)) return `TT-${clean}`;
  return clean;
}

function clearConnectTimer() {
  if (connectTimer) {
    clearTimeout(connectTimer);
    connectTimer = null;
  }
}

function showTroubleshoot(message) {
  retryTip.textContent = message;
  retryBar.hidden = false;
}

async function tryCfSignalConnect(cleanRoom, isAutoRetry) {
  setConnState('connecting', isAutoRetry ? 'Retrying…' : '1/3 Reaching laptop…');
  statusMsg.innerHTML = `Fetching room <strong>${cleanRoom}</strong> from your site…`;

  let res;
  try {
    res = await fetch(`/tt-signal?room=${encodeURIComponent(cleanRoom)}`, { cache: 'no-store' });
  } catch {
    return 'unavailable';
  }

  if (res.status === 404) {
    const body = await res.json().catch(() => null);
    if (body && body.error === 'Room not found') {
      return 'room-not-found';
    }
    return 'unavailable'; // pure static host (e.g. Netlify) -> fall back to PeerJS
  }

  if (!res.ok) return 'unavailable';
  const roomData = await res.json().catch(() => null);
  if (!roomData || !roomData.ok || !roomData.offer) return 'room-not-found';

  setConnState('connecting', '2/3 Linking WebRTC…');
  statusMsg.innerHTML = 'Negotiating direct phone-to-laptop link…';

  const pc = new RTCPeerConnection(ICE_CONFIG);
  nativePc = pc;

  pc.addEventListener('datachannel', (ev) => {
    const dc = ev.channel;
    nativeDc = dc;
    dc.addEventListener('open', () => {
      if (nativeDc !== dc) return;
      onHostConnected();
    });
    dc.addEventListener('message', (msg) => {
      try { handleHostMessage(JSON.parse(msg.data)); } catch {}
    });
    dc.addEventListener('close', () => {
      if (nativeDc !== dc) return;
      clearConnectTimer();
      setConnState('error', 'Disconnected');
      statusMsg.innerHTML = 'Connection closed. Tap Retry to reconnect.';
      btnRecenter.disabled = !sensorsRunning;
      btnServe.disabled = true;
      showTroubleshoot('Disconnected from laptop. Keep the laptop tab open and tap Retry.');
    });
  });

  pc.addEventListener('iceconnectionstatechange', () => {
    if (nativePc !== pc || isLinkOpen()) return;
    const s = pc.iceConnectionState;
    if (s === 'checking') {
      setConnState('connecting', '3/3 Checking network…');
      statusMsg.innerHTML = 'Trying direct link (auto-switches to HTTPS Relay if blocked)…';
    } else if (s === 'failed') {
      // Immediately switch to guaranteed HTTPS relay through your domain!
      startPhoneRelayMode(cleanRoom);
    }
  });

  await pc.setRemoteDescription(roomData.offer);
  const answer = await pc.createAnswer();
  await pc.setLocalDescription(answer);
  await waitForIceComplete(pc, 2200);

  const postRes = await fetch('/tt-signal', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'join',
      room: cleanRoom,
      answer: pc.localDescription
    })
  });
  if (!postRes.ok) return 'error';

  // If direct WebRTC doesn't open within 4.5s (firewall / AP isolation / mobile NAT),
  // automatically switch seamlessly to HTTPS relay right through /tt-signal!
  setTimeout(() => {
    if (!isLinkOpen() && nativePc === pc) {
      startPhoneRelayMode(cleanRoom);
    }
  }, WEBRTC_FAST_FALLBACK_MS);

  return 'connecting';
}

/* ── WebRTC Pairing (Same-Origin /tt-signal first, PeerJS fallback) ── */
async function connectToRoom(roomId, isAutoRetry = false) {
  const cleanRoom = normalizeRoomCode(roomId);
  if (!cleanRoom) {
    manualJoin.hidden = false;
    setConnState('error', 'No room code');
    return;
  }

  if (!isAutoRetry) retryCount = 0;
  clearConnectTimer();
  retryBar.hidden = true;

  currentRoom = cleanRoom;
  roomDisplay.textContent = cleanRoom;
  roomInput.value = cleanRoom;
  manualJoin.hidden = true;

  teardownLinks();

  // Watchdog timeout so pairing never hangs silently on "Connecting…"
  connectTimer = setTimeout(() => {
    if (isLinkOpen()) return;
    if (retryCount < 1) {
      retryCount += 1;
      connectToRoom(cleanRoom, true);
    } else {
      setConnState('error', 'Timed out');
      statusMsg.innerHTML = 'Could not finish WebRTC connection to laptop.';
      showTroubleshoot('Laptop not reachable. Keep the laptop tab open, try the same Wi-Fi, or tap Retry.');
    }
  }, CONNECT_TIMEOUT_MS);

  // 1) Try same-origin Cloudflare Pages signaling first (no 0.peerjs.com needed!)
  try {
    const cfState = await tryCfSignalConnect(cleanRoom, isAutoRetry);
    if (cfState === 'connecting') return;
    if (cfState === 'room-not-found') {
      clearConnectTimer();
      setConnState('error', 'Room not found');
      statusMsg.innerHTML = `Room <strong>${cleanRoom}</strong> not found. Re-scan the latest QR on your laptop.`;
      manualJoin.hidden = false;
      showTroubleshoot('Refresh the laptop page if needed, then scan its new QR or enter the code.');
      return;
    }
  } catch (err) {
    console.warn('cf-signal failed, falling back to PeerJS:', err);
  }

  // 2) Fallback: PeerJS (for pure static hosting like Netlify)
  setConnState('connecting', isAutoRetry ? 'Retrying…' : '1/3 Signaling…');
  statusMsg.innerHTML = isAutoRetry
    ? 'Trying alternate WebRTC relay connection…'
    : 'Connecting to signaling server…';

  if (typeof window.Peer !== 'function') {
    clearConnectTimer();
    setConnState('error', 'PeerJS failed');
    statusMsg.textContent = 'Could not load PeerJS library. Check your connection.';
    showTroubleshoot('Check internet connection and tap Retry.');
    return;
  }

  peer = new window.Peer(undefined, {
    debug: 0,
    config: ICE_CONFIG
  });

  peer.on('open', () => {
    const hostId = `${PEER_PREFIX}${cleanRoom}`;
    setConnState('connecting', '2/3 Reaching laptop…');
    statusMsg.innerHTML = `Found signaling server — reaching room <strong>${cleanRoom}</strong>…`;

    const opts = isAutoRetry ? { reliable: true } : { reliable: true, serialization: 'json' };
    conn = peer.connect(hostId, opts);

    const monitorIce = () => {
      const pc = conn && conn.peerConnection;
      if (!pc) return;
      pc.addEventListener('iceconnectionstatechange', () => {
        if (!conn || conn.open) return;
        const s = pc.iceConnectionState;
        if (s === 'checking') {
          setConnState('connecting', '3/3 Linking WebRTC…');
          statusMsg.innerHTML = 'Negotiating peer-to-peer / relay link…';
        } else if (s === 'failed') {
          clearConnectTimer();
          if (retryCount < 1) {
            retryCount += 1;
            connectToRoom(cleanRoom, true);
          } else {
            setConnState('error', 'Network blocked');
            showTroubleshoot('Direct & relay path blocked. Try same Wi-Fi or turn off VPN/Private Relay.');
          }
        }
      });
    };
    monitorIce();
    setTimeout(monitorIce, 350);

    conn.on('open', onHostConnected);
    conn.on('data', handleHostMessage);

    conn.on('close', () => {
      clearConnectTimer();
      setConnState('error', 'Disconnected');
      statusMsg.innerHTML = 'Connection closed. Tap Retry or re-scan QR on laptop.';
      btnRecenter.disabled = !sensorsRunning;
      btnServe.disabled = true;
      showTroubleshoot('Disconnected from laptop. Make sure the laptop tab is still open and tap Retry.');
    });

    conn.on('error', () => {
      clearConnectTimer();
      setConnState('error', 'Connection error');
      showTroubleshoot('WebRTC data channel error. Tap Retry to reconnect.');
    });
  });

  peer.on('error', (err) => {
    clearConnectTimer();
    if (err && err.type === 'peer-unavailable') {
      setConnState('error', 'Room not found');
      statusMsg.innerHTML = `Room <strong>${cleanRoom}</strong> not found. Check the laptop QR code.`;
      manualJoin.hidden = false;
      showTroubleshoot('The laptop room may have refreshed. Re-scan the latest QR or enter the code shown on the laptop.');
    } else if (err && (err.type === 'network' || err.type === 'server-error' || err.type === 'socket-error')) {
      setConnState('error', 'Server unreachable');
      showTroubleshoot('Could not reach signaling server. Check internet connection and tap Retry.');
    } else {
      setConnState('error', `WebRTC: ${err ? err.type : 'error'}`);
      showTroubleshoot('Pairing error. Tap Retry or open this page in Safari/Chrome.');
    }
  });

  peer.on('disconnected', () => {
    if (isLinkOpen()) return;
    if (peer && !peer.destroyed) {
      try { peer.reconnect(); } catch {}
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

btnRetry.addEventListener('click', () => {
  if (currentRoom) connectToRoom(currentRoom, false);
  else manualJoin.hidden = false;
});

btnChangeRoom.addEventListener('click', () => {
  clearConnectTimer();
  manualJoin.hidden = false;
  retryBar.hidden = true;
  roomInput.focus();
});

btnJoin.addEventListener('click', () => {
  connectToRoom(roomInput.value);
});

roomInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') connectToRoom(roomInput.value);
});

/* ── Boot from URL query param ?room=TT-XXXX (or #room=TT-XXXX fallback) ── */
const params = new URLSearchParams(window.location.search);
const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));
const initialRoom = params.get('room') || hashParams.get('room');
if (initialRoom) {
  connectToRoom(initialRoom);
} else {
  manualJoin.hidden = false;
  setConnState('connecting', 'Enter Room');
  statusMsg.textContent = 'Scan the QR code on the laptop or enter the room code above.';
}
