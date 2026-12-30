/* Route Watch: Live Aircraft Corridor Deviation & Zero-Speed Alert Monitor
 * Supports both Live Fleet (v2track helicopters) and Live ADS-B traffic.
 * Channels: in-app toast banner, Web Audio aviation caution/warning chime,
 * browser Desktop Notification, dashed deviation line on map, and event log.
 */
(function () {
  'use strict';

  const DEV_SOURCE_ID = 'route-watch-dev-source';
  const DEV_LINE_LAYER_ID = 'route-watch-dev-line';
  const REALERT_COOLDOWN_MS = 60 * 1000;

  const state = {
    active: false,
    aircraftKey: '', // e.g. "fleet:123456" or "adsb:abc123"
    aircraftLabel: '',
    radiusKm: 5.5,
    alertOnZeroSpeed: true,
    onlyAfterAirborne: false,
    soundEnabled: true,
    routePoints: null,
    routeTitle: '',
    // Dynamic tracking state
    hasBeenAirborne: false,
    isOutside: false,
    isZeroSpeed: false,
    lastOffAlertTs: 0,
    lastZeroAlertTs: 0,
    lastCheck: null,
    log: [],
    audioCtx: null,
    pollTimer: null,
  };

  const esc = (s) => {
    if (typeof escapeHtml === 'function') return escapeHtml(String(s ?? ''));
    return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  };

  function getRouteDistanceAndClosest(lat, lng, routePoints) {
    if (!Array.isArray(routePoints) || routePoints.length < 2) return { distKm: Infinity, closest: null };
    const kmPerLat = 111.32;
    const kmPerLng = Math.max(20, 111.32 * Math.cos((lat * Math.PI) / 180));
    let minD = Infinity;
    let closest = routePoints[0];
    for (let i = 0; i < routePoints.length - 1; i++) {
      const a = routePoints[i];
      const b = routePoints[i + 1];
      const ax = (a.lng - lng) * kmPerLng;
      const ay = (a.lat - lat) * kmPerLat;
      const bx = (b.lng - lng) * kmPerLng;
      const by = (b.lat - lat) * kmPerLat;
      const dx = bx - ax;
      const dy = by - ay;
      const lenSq = dx * dx + dy * dy;
      const t = lenSq < 1e-12 ? 0 : Math.max(0, Math.min(1, (-ax * dx - ay * dy) / lenSq));
      const cx = ax + t * dx;
      const cy = ay + t * dy;
      const d = Math.hypot(cx, cy);
      if (d < minD) {
        minD = d;
        closest = {
          lat: a.lat + (b.lat - a.lat) * t,
          lng: a.lng + (b.lng - a.lng) * t,
        };
      }
    }
    return { distKm: minD, closest };
  }

  function playAlertTone(kind) {
    if (!state.soundEnabled) return;
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      if (!state.audioCtx) state.audioCtx = new Ctx();
      if (state.audioCtx.state === 'suspended') state.audioCtx.resume().catch(() => {});
      const ctx = state.audioCtx;
      const now = ctx.currentTime;
      // Distinct aviation-style tones: urgent double-beep for off-corridor, descending caution for zero speed
      const seq = kind === 'off'
        ? [[880, 0, 0.14], [1100, 0.18, 0.16], [880, 0.42, 0.14], [1100, 0.60, 0.18]]
        : [[660, 0, 0.22], [495, 0.26, 0.28]];
      seq.forEach(([freq, delay, dur]) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + delay);
        gain.gain.setValueAtTime(0.001, now + delay);
        gain.gain.exponentialRampToValueAtTime(0.18, now + delay + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.001, now + delay + dur);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + delay);
        osc.stop(now + delay + dur + 0.02);
      });
    } catch {}
  }

  function requestNotifPermission() {
    if (typeof Notification === 'undefined') return;
    if (Notification.permission === 'default') {
      Notification.requestPermission().catch(() => {});
    }
  }

  function sendDesktopNotification(title, body) {
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
    try {
      const n = new Notification(title, {
        body,
        icon: '/icons/maplocate-192.png',
        tag: 'maplocate-route-watch',
        renotify: true,
      });
      n.onclick = () => {
        try { window.focus(); } catch {}
        n.close();
      };
    } catch {}
  }

  function pushToast(level, title, body, lat, lng) {
    const stack = document.getElementById('routeAlertStack');
    if (!stack) return;
    const toast = document.createElement('div');
    toast.className = `rw-toast ${level}`;
    const timeStr = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    toast.innerHTML = `
      <div class="rw-toast-hdr">
        <span class="rw-toast-title">${esc(title)}</span>
        <span class="rw-toast-time">${timeStr}</span>
        <button type="button" class="rw-toast-x" title="Dismiss">&times;</button>
      </div>
      <div class="rw-toast-body">${esc(body)}</div>
      <div class="rw-toast-actions">
        ${Number.isFinite(lat) && Number.isFinite(lng) ? `<button type="button" class="rw-toast-btn locate">Locate on map</button>` : ''}
        <button type="button" class="rw-toast-btn mute">${state.soundEnabled ? 'Mute sound' : 'Sound muted'}</button>
        <button type="button" class="rw-toast-btn dismiss">Dismiss</button>
      </div>
    `;
    const removeToast = () => {
      toast.classList.add('hiding');
      setTimeout(() => toast.remove(), 220);
    };
    toast.querySelector('.rw-toast-x')?.addEventListener('click', removeToast);
    toast.querySelector('.dismiss')?.addEventListener('click', removeToast);
    toast.querySelector('.locate')?.addEventListener('click', () => {
      if (typeof map !== 'undefined' && map && Number.isFinite(lat) && Number.isFinite(lng)) {
        map.flyTo({ center: [lng, lat], zoom: Math.max(map.getZoom(), 11), duration: 750 });
      }
    });
    const muteBtn = toast.querySelector('.mute');
    muteBtn?.addEventListener('click', () => {
      state.soundEnabled = !state.soundEnabled;
      muteBtn.textContent = state.soundEnabled ? 'Mute sound' : 'Sound muted';
      const cb = document.getElementById('rwSoundChk');
      if (cb) cb.checked = state.soundEnabled;
    });
    stack.prepend(toast);
    // Keep at most 4 stacked toasts
    while (stack.children.length > 4) {
      stack.lastElementChild.remove();
    }
    // Auto-dismiss info/recovery notices after 12s; keep high-priority alerts until dismissed
    if (level === 'ok' || level === 'info') {
      setTimeout(removeToast, 12000);
    }
  }

  function addLog(kind, text) {
    const timeStr = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    state.log.unshift({ kind, text, timeStr });
    if (state.log.length > 20) state.log.pop();
    renderLog();
  }

  function renderLog() {
    const el = document.getElementById('rwLogList');
    if (!el) return;
    if (state.log.length === 0) {
      el.innerHTML = '<div class="rw-log-empty">No alerts triggered yet.</div>';
      return;
    }
    el.innerHTML = state.log
      .map((item) => `<div class="rw-log-item ${item.kind}"><span class="rw-log-t">${item.timeStr}</span><span>${esc(item.text)}</span></div>`)
      .join('');
  }

  function ensureDevLayer() {
    if (typeof map === 'undefined' || !map || !map.isStyleLoaded()) return;
    if (!map.getSource(DEV_SOURCE_ID)) {
      map.addSource(DEV_SOURCE_ID, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    }
    if (!map.getLayer(DEV_LINE_LAYER_ID)) {
      map.addLayer({
        id: DEV_LINE_LAYER_ID,
        type: 'line',
        source: DEV_SOURCE_ID,
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': '#DC2626',
          'line-width': 3,
          'line-dasharray': [2, 2],
          'line-opacity': 0.92,
        },
      });
    }
  }

  function updateMapDeviationVisual(isOutside, acLat, acLng, closest) {
    if (typeof map === 'undefined' || !map || !map.isStyleLoaded()) return;
    ensureDevLayer();
    const src = map.getSource(DEV_SOURCE_ID);
    if (src) {
      if (isOutside && Number.isFinite(acLat) && Number.isFinite(acLng) && closest) {
        src.setData({
          type: 'FeatureCollection',
          features: [{
            type: 'Feature',
            properties: {},
            geometry: { type: 'LineString', coordinates: [[acLng, acLat], [closest.lng, closest.lat]] },
          }],
        });
      } else {
        src.setData({ type: 'FeatureCollection', features: [] });
      }
    }
    if (map.getLayer('route-corridor-outline')) {
      map.setPaintProperty('route-corridor-outline', 'line-color', isOutside ? '#DC2626' : '#1D4ED8');
      map.setPaintProperty('route-corridor-outline', 'line-width', isOutside ? 3 : 2);
    }
    if (map.getLayer('route-corridor-fill')) {
      map.setPaintProperty('route-corridor-fill', 'fill-color', isOutside ? '#DC2626' : '#1D4ED8');
    }
  }

  function getTrackedList() {
    if (typeof window.getTrackedAircraftForWatch === 'function') {
      return window.getTrackedAircraftForWatch();
    }
    return [];
  }

  function findAircraft(key) {
    if (!key) return null;
    const list = getTrackedList();
    return list.find((a) => a.key === key) || null;
  }

  function updateMiniPill() {
    const pill = document.getElementById('routeWatchMiniPill');
    const txt = document.getElementById('routeWatchMiniText');
    if (!pill || !txt) return;
    if (!state.active) {
      pill.style.display = 'none';
      return;
    }
    pill.style.display = 'inline-flex';
    pill.classList.toggle('is-alert', state.isOutside || state.isZeroSpeed);
    if (!state.lastCheck) {
      txt.textContent = `Watch: ${state.aircraftLabel} (waiting fix)`;
    } else if (state.isOutside) {
      txt.textContent = `⚠ OFF CORRIDOR: ${state.aircraftLabel} (${state.lastCheck.distKm.toFixed(1)} km)`;
    } else if (state.isZeroSpeed) {
      txt.textContent = `⚠ SPEED 0 KT: ${state.aircraftLabel}`;
    } else {
      txt.textContent = `Watch: ${state.aircraftLabel} · ${state.lastCheck.distKm.toFixed(1)} km · ${Math.round(state.lastCheck.spdKt)} kt`;
    }
  }

  function updateLiveReadout() {
    const el = document.getElementById('rwLiveReadout');
    if (!el) return;
    if (!state.active) {
      el.style.display = 'none';
      return;
    }
    el.style.display = 'flex';
    if (!state.lastCheck) {
      el.innerHTML = `<span class="rw-status-badge info">WAIT</span><span>Waiting for live position of <b>${esc(state.aircraftLabel)}</b>…</span>`;
      return;
    }
    const { distKm, spdKt, altM, statusLabel, statusCls } = state.lastCheck;
    const altTxt = altM != null ? ` · Alt ${Math.round(altM)}m` : '';
    el.innerHTML = `
      <span class="rw-status-badge ${statusCls}">${esc(statusLabel)}</span>
      <span class="rw-readout-text">
        <b>${esc(state.aircraftLabel)}</b> · Off-track <b>${distKm.toFixed(2)} km</b> / ±${state.radiusKm} km · Spd <b>${Math.round(spdKt)} kt</b>${altTxt}
      </span>
    `;
  }

  function evaluate() {
    if (!state.active || !state.aircraftKey || !Array.isArray(state.routePoints) || state.routePoints.length < 2) {
      return;
    }
    const ac = findAircraft(state.aircraftKey);
    if (!ac || !Number.isFinite(ac.lat) || !Number.isFinite(ac.lng)) {
      state.lastCheck = null;
      updateLiveReadout();
      updateMiniPill();
      return;
    }

    const { distKm, closest } = getRouteDistanceAndClosest(ac.lat, ac.lng, state.routePoints);
    const spdKt = Number.isFinite(ac.spdKt) ? Math.max(0, Number(ac.spdKt)) : 0;
    const now = Date.now();

    if (spdKt > 10) state.hasBeenAirborne = true;

    const nowOutside = distKm > state.radiusKm;
    const zeroEligible = state.alertOnZeroSpeed && (!state.onlyAfterAirborne || state.hasBeenAirborne);
    const nowZero = zeroEligible && spdKt <= 0.5;

    // Off-corridor transition or periodic re-alert
    if (nowOutside) {
      if (!state.isOutside || now - state.lastOffAlertTs >= REALERT_COOLDOWN_MS) {
        state.lastOffAlertTs = now;
        const msg = `${ac.label} is ${distKm.toFixed(2)} km off route (allowed ±${state.radiusKm} km).`;
        playAlertTone('off');
        pushToast('alert', `⚠ OFF CORRIDOR: ${ac.label}`, msg, ac.lat, ac.lng);
        sendDesktopNotification(`OFF CORRIDOR: ${ac.label}`, msg);
        addLog('alert', `Exited corridor: ${distKm.toFixed(2)} km off track (limit ±${state.radiusKm} km).`);
      }
    } else if (state.isOutside && !nowOutside) {
      pushToast('ok', `✓ Back in Corridor: ${ac.label}`, `${ac.label} returned within ±${state.radiusKm} km (${distKm.toFixed(2)} km off track).`, ac.lat, ac.lng);
      addLog('ok', `Returned inside corridor (${distKm.toFixed(2)} km off track).`);
    }

    // Zero speed transition or periodic re-alert
    if (nowZero) {
      if (!state.isZeroSpeed || now - state.lastZeroAlertTs >= REALERT_COOLDOWN_MS) {
        state.lastZeroAlertTs = now;
        const msg = `${ac.label} speed dropped to ${Math.round(spdKt)} kt (stopped / stationary) at ${ac.lat.toFixed(4)}, ${ac.lng.toFixed(4)}.`;
        playAlertTone('zero');
        pushToast('warn', `🛑 ZERO SPEED: ${ac.label}`, msg, ac.lat, ac.lng);
        sendDesktopNotification(`ZERO SPEED: ${ac.label}`, msg);
        addLog('warn', `Speed hit ${Math.round(spdKt)} kt (${distKm.toFixed(2)} km from route).`);
      }
    } else if (state.isZeroSpeed && !nowZero && spdKt > 2) {
      pushToast('ok', `▶ Speed Resumed: ${ac.label}`, `${ac.label} moving again at ${Math.round(spdKt)} kt.`, ac.lat, ac.lng);
      addLog('ok', `Speed resumed (${Math.round(spdKt)} kt).`);
    }

    state.isOutside = nowOutside;
    state.isZeroSpeed = nowZero;

    const statusLabel = nowOutside ? 'OFF CORRIDOR' : nowZero ? 'SPEED 0 KT' : 'ON ROUTE';
    const statusCls = nowOutside ? 'alert' : nowZero ? 'warn' : 'ok';
    state.lastCheck = { distKm, spdKt, altM: ac.altM, lat: ac.lat, lng: ac.lng, statusLabel, statusCls };

    updateMapDeviationVisual(nowOutside, ac.lat, ac.lng, closest);
    updateLiveReadout();
    updateMiniPill();
  }

  function startWatch(routeData) {
    const sel = document.getElementById('rwAircraftSelect');
    const key = sel ? sel.value : '';
    if (!key) {
      pushToast('info', 'Select an aircraft', 'Choose an aircraft from Live Fleet or ADS-B first.');
      return;
    }
    const ac = findAircraft(key);
    if (!ac) {
      pushToast('info', 'Aircraft unavailable', 'That aircraft is no longer active. Tap Refresh.');
      return;
    }
    const radEl = document.getElementById('rwRadiusInput');
    const rKm = Math.max(0.5, Math.min(50, Number(radEl ? radEl.value : routeData.corridorKm) || 5.5));
    const zeroChk = document.getElementById('rwZeroSpdChk');
    const airChk = document.getElementById('rwAfterAirborneChk');
    const sndChk = document.getElementById('rwSoundChk');

    state.active = true;
    state.aircraftKey = key;
    state.aircraftLabel = ac.label;
    state.radiusKm = rKm;
    state.alertOnZeroSpeed = zeroChk ? zeroChk.checked : true;
    state.onlyAfterAirborne = airChk ? airChk.checked : false;
    state.soundEnabled = sndChk ? sndChk.checked : true;
    state.routePoints = (routeData.routePoints || []).slice();
    const stops = routeData.stops || [];
    state.routeTitle = stops.length >= 2 ? `${stops[0].name || 'Start'} → ${stops[stops.length - 1].name || 'Dest'}` : 'Route';
    state.hasBeenAirborne = ac.spdKt > 10;
    state.isOutside = false;
    state.isZeroSpeed = false;
    state.lastOffAlertTs = 0;
    state.lastZeroAlertTs = 0;
    state.log = [];

    requestNotifPermission();
    addLog('info', `Monitoring ${ac.label} on ${state.routeTitle} (±${rKm} km).`);
    syncControlsUi();
    evaluate();

    if (state.pollTimer) clearInterval(state.pollTimer);
    state.pollTimer = setInterval(() => {
      if (state.active) evaluate();
    }, 5000);
  }

  function stopWatch() {
    state.active = false;
    state.isOutside = false;
    state.isZeroSpeed = false;
    state.lastCheck = null;
    if (state.pollTimer) {
      clearInterval(state.pollTimer);
      state.pollTimer = null;
    }
    updateMapDeviationVisual(false);
    updateLiveReadout();
    updateMiniPill();
    syncControlsUi();
    addLog('info', 'Monitoring stopped.');
  }

  function populateSelect(selectEl) {
    if (!selectEl) return;
    const prev = selectEl.value || state.aircraftKey;
    const list = getTrackedList();
    const fleet = list.filter((a) => a.source === 'fleet');
    const adsb = list.filter((a) => a.source === 'adsb');

    let opts = `<option value="">— Select aircraft (${list.length} live) —</option>`;
    if (fleet.length > 0) {
      opts += `<optgroup label="Live Fleet (Helicopters)">`;
      fleet.forEach((a) => {
        const meta = `${Math.round(a.spdKt)} kt${a.altM != null ? ` · ${Math.round(a.altM)}m` : ''}`;
        opts += `<option value="${esc(a.key)}">${esc(a.label)} (${esc(meta)})</option>`;
      });
      opts += `</optgroup>`;
    }
    if (adsb.length > 0) {
      opts += `<optgroup label="Live ADS-B Traffic (Nepal/Region)">`;
      adsb.slice(0, 60).forEach((a) => {
        const meta = `${Math.round(a.spdKt)} kt${a.altM != null ? ` · ${Math.round(a.altM)}m` : ''}`;
        opts += `<option value="${esc(a.key)}">${esc(a.label)} (${esc(meta)})</option>`;
      });
      opts += `</optgroup>`;
    }
    selectEl.innerHTML = opts;
    if (prev && list.some((a) => a.key === prev)) {
      selectEl.value = prev;
    }
  }

  function syncControlsUi() {
    const startBtn = document.getElementById('rwToggleWatchBtn');
    const card = document.getElementById('rwCard');
    if (card) card.classList.toggle('is-watching', state.active);
    if (startBtn) {
      startBtn.textContent = state.active ? '⏹ Stop Watch' : '▶ Start Watch';
      startBtn.classList.toggle('stop', state.active);
    }
  }

  function renderCard(container, routeData) {
    if (!container || !routeData) return;
    const defaultRad = state.active ? state.radiusKm : (Number(routeData.corridorKm) || 5.5);
    container.innerHTML = `
      <div class="rw-card ${state.active ? 'is-watching' : ''}" id="rwCard">
        <div class="rw-hdr">
          <span class="rw-title">🛡️ Route Watch · Live Alert Monitor</span>
          <button type="button" class="rw-mini-btn" id="rwRefreshListBtn" title="Refresh aircraft list">↻</button>
        </div>
        <div class="rw-sub">Get notified if selected aircraft leaves the ±radius corridor or speed hits 0 kt.</div>
        <select id="rwAircraftSelect" class="route-input rw-select" aria-label="Select aircraft to monitor"></select>
        <div class="rw-row">
          <label class="rw-radius-lbl">
            Alert radius:
            <input type="number" id="rwRadiusInput" class="route-input rw-rad-num" min="0.5" max="50" step="0.5" value="${defaultRad}" />
            <span>km</span>
          </label>
          <button type="button" class="rw-start-btn ${state.active ? 'stop' : ''}" id="rwToggleWatchBtn">${state.active ? '⏹ Stop Watch' : '▶ Start Watch'}</button>
        </div>
        <div class="rw-checks">
          <label><input type="checkbox" id="rwZeroSpdChk" ${state.alertOnZeroSpeed ? 'checked' : ''} /> Alert speed = 0 kt</label>
          <label><input type="checkbox" id="rwAfterAirborneChk" ${state.onlyAfterAirborne ? 'checked' : ''} /> Only after &gt;10 kt</label>
          <label><input type="checkbox" id="rwSoundChk" ${state.soundEnabled ? 'checked' : ''} /> Sound</label>
        </div>
        <div class="rw-actions-line">
          <button type="button" class="rw-test-btn" id="rwTestAlertBtn">🔔 Test Alert</button>
          <span class="rw-perm-hint" id="rwPermHint"></span>
        </div>
        <div class="rw-live-readout" id="rwLiveReadout" style="display:none;"></div>
        <div class="rw-log-list" id="rwLogList"></div>
      </div>
    `;

    const sel = container.querySelector('#rwAircraftSelect');
    const radInput = container.querySelector('#rwRadiusInput');
    const toggleBtn = container.querySelector('#rwToggleWatchBtn');
    const refreshBtn = container.querySelector('#rwRefreshListBtn');
    const zeroChk = container.querySelector('#rwZeroSpdChk');
    const airChk = container.querySelector('#rwAfterAirborneChk');
    const sndChk = container.querySelector('#rwSoundChk');
    const testBtn = container.querySelector('#rwTestAlertBtn');
    const permHint = container.querySelector('#rwPermHint');

    populateSelect(sel);
    renderLog();
    updateLiveReadout();

    if (permHint && typeof Notification !== 'undefined') {
      permHint.textContent = Notification.permission === 'granted' ? 'Desktop alerts ON' : Notification.permission === 'denied' ? 'Desktop alerts blocked' : 'Click Start to allow alerts';
    }

    refreshBtn?.addEventListener('click', () => {
      if (typeof loadLiveFleet === 'function' && typeof canViewFleet === 'function' && canViewFleet()) {
        loadLiveFleet(false);
      }
      populateSelect(sel);
    });

    radInput?.addEventListener('change', () => {
      const n = Math.max(0.5, Math.min(50, Number(radInput.value) || 5.5));
      radInput.value = String(n);
      state.radiusKm = n;
      // Sync visual corridor width on the route map
      if (typeof setCorridorKm === 'function' && n >= 1 && n <= 15) {
        setCorridorKm(n);
        if (window.routeLastAnalysisRef) {
          window.routeLastAnalysisRef.corridorKm = n;
          if (typeof redrawRouteOnMap === 'function') redrawRouteOnMap();
        }
      }
      if (state.active) evaluate();
    });

    zeroChk?.addEventListener('change', () => { state.alertOnZeroSpeed = zeroChk.checked; if (state.active) evaluate(); });
    airChk?.addEventListener('change', () => { state.onlyAfterAirborne = airChk.checked; if (state.active) evaluate(); });
    sndChk?.addEventListener('change', () => { state.soundEnabled = sndChk.checked; });

    toggleBtn?.addEventListener('click', () => {
      if (state.active) stopWatch();
      else startWatch(routeData);
    });

    testBtn?.addEventListener('click', () => {
      requestNotifPermission();
      playAlertTone('off');
      pushToast('warn', '🔔 Route Watch Test Alert', 'Corridor deviation & zero-speed notifications are working properly.');
      sendDesktopNotification('Route Watch Test Alert', 'Notifications are enabled for MapLocate.');
    });

    // If watch was already active on a previous route, update route points cleanly if user re-analyzes
    if (state.active) {
      state.routePoints = (routeData.routePoints || []).slice();
      evaluate();
    }
  }

  function wireMiniPill() {
    const pill = document.getElementById('routeWatchMiniPill');
    if (pill) {
      pill.addEventListener('click', () => {
        if (typeof window.openRoutePanelForWatch === 'function') window.openRoutePanelForWatch();
      });
    }
    if (typeof map !== 'undefined' && map) {
      map.on('styledata', () => {
        if (state.active && state.isOutside && !map.getSource(DEV_SOURCE_ID)) {
          setTimeout(() => evaluate(), 100);
        }
      });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', wireMiniPill);
  } else {
    wireMiniPill();
  }

  window.RouteWatch = {
    renderCard,
    evaluate,
    stop: stopWatch,
    isActive: () => state.active,
    refreshDropdown: () => {
      const sel = document.getElementById('rwAircraftSelect');
      if (sel) populateSelect(sel);
    },
  };
})();
