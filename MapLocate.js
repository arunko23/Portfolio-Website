// Style Definitions
  const satelliteStyle = {
    version: 8,
    sources: {
      'esri-satellite': {
        type: 'raster',
        tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],
        tileSize: 256,
        maxzoom: 18,
        attribution: 'Tiles &copy; Esri'
      },
      'esri-labels': {
        type: 'raster',
        tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}'],
        tileSize: 256,
        maxzoom: 18
      }
    },
    layers: [
      { id: 'esri-satellite-layer', type: 'raster', source: 'esri-satellite', minzoom: 0, maxzoom: 22 },
      { id: 'esri-labels-layer', type: 'raster', source: 'esri-labels', minzoom: 0, maxzoom: 22 }
    ]
  };

  const streetStyle = {
    version: 8,
    sources: {
      'osm-street': {
        type: 'raster',
        tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
        tileSize: 256,
        maxzoom: 19,
        attribution: '&copy; OpenStreetMap contributors'
      }
    },
    layers: [
      { id: 'osm-street-layer', type: 'raster', source: 'osm-street', minzoom: 0, maxzoom: 22 }
    ]
  };

  // Initialize MapLibre GL Map
  const map = new maplibregl.Map({
    container: 'map',
    style: satelliteStyle,
    center: [85.4298, 27.6710], // [lng, lat]
    zoom: 12,
    maxZoom: 19,
    pitch: 0, // 0deg = 2D view
    bearing: 0 // 0deg = North
  });

  // Add zoom controls cleanly in bottom-right (compass is in top-right bar, so showCompass: false avoids overlapping Locate Me)
  map.addControl(new maplibregl.NavigationControl({ visualizePitch: false, showCompass: false, showZoom: true }), 'bottom-right');

  // --- FLOATING CONTROL PANEL (responsive show/hide) ---
  const panelToggleBtn = document.getElementById('panelToggleBtn');
  const controlPanel = document.getElementById('controlPanel');
  const panelBackdrop = document.getElementById('panelBackdrop');
  const panelDragHandle = document.getElementById('panelDragHandle');
  const MOBILE_BREAKPOINT = 720;

  function setPanelOpen(open){
    controlPanel.classList.toggle('collapsed', !open);
    const isMobile = window.innerWidth <= MOBILE_BREAKPOINT;
    panelBackdrop.classList.toggle('visible', open && isMobile);
    if (typeof syncHtFloatingBar === 'function') syncHtFloatingBar();
  }
  function isPanelOpen(){
    return !controlPanel.classList.contains('collapsed');
  }
  panelToggleBtn.addEventListener('click', () => setPanelOpen(!isPanelOpen()));
  panelBackdrop.addEventListener('click', () => setPanelOpen(false));
  panelDragHandle.addEventListener('click', () => setPanelOpen(false));
  const drawerCloseBtn = document.getElementById('drawerCloseBtn');
  if (drawerCloseBtn) drawerCloseBtn.addEventListener('click', () => setPanelOpen(false));

  // Keep MapLibre's canvas correctly sized as the panel opens/closes and the window resizes.
  window.addEventListener('resize', () => map.resize());
  controlPanel.addEventListener('transitionend', (e) => {
    if (e.propertyName === 'transform') map.resize();
  });

  // --- 2D / 3D & COMPASS ORIENTATION LOGIC ---
  const mode2dBtn = document.getElementById('mode2dBtn');
  const mode3dBtn = document.getElementById('mode3dBtn');
  const compassArrow = document.getElementById('compassArrow');
  const northResetBtn = document.getElementById('northResetBtn');

  mode2dBtn.addEventListener('click', () => {
    map.easeTo({ pitch: 0, duration: 800 });
    mode2dBtn.classList.add('active');
    mode3dBtn.classList.remove('active');
  });

  mode3dBtn.addEventListener('click', () => {
    map.easeTo({ pitch: 60, duration: 800 });
    mode3dBtn.classList.add('active');
    mode2dBtn.classList.remove('active');
  });

  // Rotate Compass Arrow when map rotates
  map.on('rotate', () => {
    const bearing = map.getBearing();
    compassArrow.style.transform = `rotate(${-bearing}deg)`;
  });

  // Reset map orientation to North on compass click
  northResetBtn.addEventListener('click', () => {
    map.easeTo({ bearing: 0, duration: 600 });
  });

  // --- MAP LAYER SWITCHING (Bottom-left Map/Satellite tile above Assistant) ---
  const layerToggleBtn = document.getElementById('layerToggleBtn');
  const layerToggleLabel = document.getElementById('layerToggleLabel');
  let currentMapLayer = 'satellite';

  if (layerToggleBtn) {
    layerToggleBtn.addEventListener('click', () => {
      const nextLayer = currentMapLayer === 'satellite' ? 'street' : 'satellite';
      currentMapLayer = nextLayer;
      map.setStyle(nextLayer === 'satellite' ? satelliteStyle : streetStyle);
      layerToggleBtn.classList.toggle('is-sat', nextLayer === 'satellite');
      layerToggleBtn.classList.toggle('is-map', nextLayer === 'street');
      if (layerToggleLabel) {
        layerToggleLabel.textContent = nextLayer === 'satellite' ? 'Map' : 'Satellite';
      }
      map.once('idle', () => {
        reapplyHtLayers();
        if (typeof reapplyKmzLayers === 'function') reapplyKmzLayers();
        if (typeof reapplyAircraftLayers === 'function') reapplyAircraftLayers();
        if (typeof reapplyBirdsLayers === 'function') reapplyBirdsLayers();
      });
    });
  }


  // --- SEARCH & RECOMMENDATIONS JS ---
  const searchLatInput = document.getElementById('searchLat');
  const searchLngInput = document.getElementById('searchLng');
  const searchCoordsBtn = document.getElementById('searchCoordsBtn');
  const placeSearchInput = document.getElementById('placeSearchInput');
  const recommendationsBox = document.getElementById('recommendationsBox');

  searchCoordsBtn.addEventListener('click', function() {
    const lat = parseFloat(searchLatInput.value);
    const lng = parseFloat(searchLngInput.value);

    if (isNaN(lat) || isNaN(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      alert('Please enter valid Latitude (-90 to 90) and Longitude (-180 to 180).');
      return;
    }

    map.flyTo({ center: [lng, lat], zoom: 14 });
    placeTempMarker({ lng, lat }, `Coordinates: ${lat.toFixed(5)}, ${lng.toFixed(5)}`);
  });

  let debounceTimer = null;
  placeSearchInput.addEventListener('input', function() {
    const query = placeSearchInput.value.trim();
    clearTimeout(debounceTimer);

    if (query.length < 2) {
      recommendationsBox.style.display = 'none';
      recommendationsBox.innerHTML = '';
      return;
    }

    debounceTimer = setTimeout(() => {
      fetch(`https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(query)}&limit=5`)
        .then(res => res.json())
        .then(data => {
          recommendationsBox.innerHTML = '';
          if (data.length === 0) {
            const emptyItem = document.createElement('div');
            emptyItem.className = 'recommendation-item';
            emptyItem.style.color = 'var(--ink-soft)';
            emptyItem.textContent = 'No recommendations found';
            recommendationsBox.appendChild(emptyItem);
          } else {
            data.forEach(item => {
              const div = document.createElement('div');
              div.className = 'recommendation-item';
              div.textContent = item.display_name;
              div.addEventListener('click', () => {
                const lat = parseFloat(item.lat);
                const lon = parseFloat(item.lon);

                searchLatInput.value = lat.toFixed(5);
                searchLngInput.value = lon.toFixed(5);
                placeSearchInput.value = item.display_name;
                recommendationsBox.style.display = 'none';

                map.flyTo({ center: [lon, lat], zoom: 14 });
                placeTempMarker({ lng: lon, lat }, `Location: ${item.display_name}`);
              });
              recommendationsBox.appendChild(div);
            });
          }
          recommendationsBox.style.display = 'block';
        })
        .catch(err => {
          console.error('Error fetching recommendations:', err);
        });
    }, 300);
  });

  document.addEventListener('click', function(e) {
    if (!placeSearchInput.contains(e.target) && !recommendationsBox.contains(e.target)) {
      recommendationsBox.style.display = 'none';
    }
  });


  // --- AUTHENTICATION & APPROVER STATE ---
  let currentUser = null;
  let pendingActionAfterLogin = null;
  let editingSubmissionId = null;
  let editingLogId = null;

  const authBtn = document.getElementById('authBtn');
  const authorizerBtn = document.getElementById('authorizerBtn');
  const authorizerBadge = document.getElementById('authorizerBadge');

  const authOverlay = document.getElementById('authOverlay');
  const authNotice = document.getElementById('authNotice');
  const authError = document.getElementById('authError');
  const authSuccess = document.getElementById('authSuccess');
  const authLoginView = document.getElementById('authLoginView');
  const authRegisterView = document.getElementById('authRegisterView');
  const authForgotView = document.getElementById('authForgotView');
  const forgotInlineStatus = document.getElementById('forgotInlineStatus');

  const accountOverlay = document.getElementById('accountOverlay');
  const accountDetails = document.getElementById('accountDetails');

  function canViewFleet() {
    return Boolean(currentUser && (currentUser.role === 'authorizer' || currentUser.fleet_access));
  }

  function formatDateTime(isoStr) {
    if (!isoStr) return '—';
    const d = new Date(isoStr);
    if (isNaN(d.getTime())) return String(isoStr);
    return d.toLocaleString('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    });
  }

  function clearAuthFeedback() {
    authNotice.style.display = 'none';
    authNotice.textContent = '';
    authError.style.display = 'none';
    authError.textContent = '';
    authSuccess.style.display = 'none';
    authSuccess.textContent = '';
    if (forgotInlineStatus) {
      forgotInlineStatus.style.display = 'none';
      forgotInlineStatus.textContent = '';
      forgotInlineStatus.className = 'forgot-inline-status';
    }
  }

  function setForgotInlineStatus(msg, kind = 'info') {
    if (!forgotInlineStatus) return;
    forgotInlineStatus.textContent = msg;
    forgotInlineStatus.className = `forgot-inline-status ${kind}`;
    forgotInlineStatus.style.display = 'block';
  }

  function showAuthView(view) {
    authLoginView.style.display = view === 'login' ? 'block' : 'none';
    authRegisterView.style.display = view === 'register' ? 'block' : 'none';
    authForgotView.style.display = view === 'forgot' ? 'block' : 'none';
  }

  function openAuthModal(view = 'login', noticeMsg = '', onSuccess = null) {
    clearAuthFeedback();
    if (noticeMsg) {
      authNotice.textContent = noticeMsg;
      authNotice.style.display = 'block';
    }
    pendingActionAfterLogin = typeof onSuccess === 'function' ? onSuccess : null;
    showAuthView(view);
    authOverlay.classList.add('open');
  }

  function closeAuthModal() {
    authOverlay.classList.remove('open');
    clearAuthFeedback();
    pendingActionAfterLogin = null;
  }

  function renderAuthHeader() {
    if (currentUser) {
      const firstName = String(currentUser.name || 'User').trim().split(/\s+/)[0] || 'User';
      const initial = firstName.charAt(0).toUpperCase();
      authBtn.classList.add('is-signed-in');
      authBtn.title = `${currentUser.name} (${currentUser.email})`;
      authBtn.innerHTML = `<span class="gm-user-avatar">${escapeHtml(initial)}</span><span class="gm-user-first" id="authBtnLabel">${escapeHtml(firstName)}</span>`;
      authorizerBtn.style.display = currentUser.role === 'authorizer' ? 'inline-flex' : 'none';
    } else {
      authBtn.classList.remove('is-signed-in');
      authBtn.title = 'Account & Sign In';
      authBtn.innerHTML = `<span id="authBtnLabel">Sign in</span>`;
      authorizerBtn.style.display = 'none';
      if (authorizerBadge) authorizerBadge.style.display = 'none';
    }
  }

  async function refreshAuthorizerBadge() {
    if (!currentUser || currentUser.role !== 'authorizer') return;
    try {
      const res = await fetch('/auth/users');
      if (!res.ok) return;
      const data = await res.json();
      const pending = (data.users || []).filter(
        (u) => (u.fleet_requested === 1 && u.fleet_access !== 1) || u.reset_requested === 1
      ).length;
      if (pending > 0) {
        authorizerBadge.textContent = String(pending);
        authorizerBadge.style.display = 'inline-flex';
      } else {
        authorizerBadge.style.display = 'none';
      }
    } catch (_) {}
  }

  async function fetchAuthMe() {
    try {
      const res = await fetch('/auth/me');
      const data = await res.json();
      currentUser = data.user || null;
    } catch (e) {
      console.error('Auth status check failed:', e);
      currentUser = null;
    }
    renderAuthHeader();
    refreshAllPinPopups();
    if (typeof helipadsVisible !== 'undefined' && helipadsVisible && typeof renderHelipadList === 'function') {
      renderHelipadList();
    }
    refreshFleetAccessState();
    if (currentUser && currentUser.role === 'authorizer') {
      refreshAuthorizerBadge();
    }
  }

  function refreshAllPinPopups() {
    for (const id of Object.keys(savedMarkers)) {
      const marker = savedMarkers[id];
      if (marker && marker._pinData && marker._popup) {
        marker._popup.setHTML(popupHtml(id, marker._pinData));
      }
    }
    if (typeof birdStrikeMarkers !== 'undefined') {
      for (const id of Object.keys(birdStrikeMarkers)) {
        const bm = birdStrikeMarkers[id];
        if (bm && bm._strikeData && bm._popup) {
          bm._popup.setHTML(birdPopupHtml(bm._strikeData));
        }
      }
    }
  }

  // --- LOGGING & MARKER MANAGEMENT ---
  function riskColor(level){
    if (level === 'High') return '#B23A2E';
    if (level === 'Medium') return '#B98900';
    return '#2E7D4F';
  }
  function overallLevel(pin){
    const order = { Low:0, Medium:1, High:2 };
    let max = 'Low';
    [pin.obstacleRisk, pin.burnoutRisk, pin.animalRisk, pin.securityRisk, pin.sizeRisk].forEach(r => {
      if (order[r] > order[max]) max = r;
    });
    return max;
  }
  function overallColor(pin){
    return riskColor(overallLevel(pin));
  }
  function hazardMarkerSvg(pin){
    const lvl = overallLevel(pin);
    const fill = lvl === 'High' ? '#D93025' : lvl === 'Medium' ? '#F2B705' : '#2E7D4F';
    const glyphColor = lvl === 'Medium' ? '#1F2937' : '#FFFFFF';
    const strokeOuter = '#FFFFFF';
    return `<svg width="26" height="24" viewBox="0 0 32 30" aria-hidden="true" focusable="false">
      <path d="M16 2.2L29.6 26.2C30.2 27.3 29.4 28.6 28.2 28.6H3.8C2.6 28.6 1.8 27.3 2.4 26.2L16 2.2Z" fill="${fill}" stroke="${strokeOuter}" stroke-width="2.4" stroke-linejoin="round"/>
      <rect x="14.5" y="10.2" width="3" height="9.2" rx="1.5" fill="${glyphColor}"/>
      <circle cx="16" cy="23.2" r="1.75" fill="${glyphColor}"/>
    </svg>`;
  }
  const MAX_HAZARD_PHOTOS = 10;
  function parseImageUrls(raw){
    if (!raw) return [];
    const trimmed = String(raw).trim();
    if (!trimmed) return [];
    if (trimmed.startsWith('[')) {
      try {
        const arr = JSON.parse(trimmed);
        if (Array.isArray(arr)) {
          return arr.map(u => typeof u === 'string' ? u.trim() : '').filter(u => u && /^https?:\/\//i.test(u));
        }
      } catch (_) {}
    }
    return [trimmed];
  }

  let tempMarker = null;
  let pendingLatLng = null;
  let pendingPhotos = []; // Array of { kind: 'existing', url } | { kind: 'new', dataUrl }
  const savedMarkers = {};
  let gpsMarker = null;
  let watchId = null;

  // --- HIGH TENSION LINE STATE ---
  let htLineMode = false;
  let htPoints = [];     // Array of { lat, lng }
  let htMarkers = [];    // Array of numbered MapLibre Markers
  const savedLines = {}; // id -> { name, points, lat1, lng1, lat2, lng2, createdByName, createdAt }

  // --- RISK NAME → DB ID MAP (matches schema.sql seed: Low=1, Medium=2, High=3) ---
  const RISK_ID = { 'Low': 1, 'Medium': 2, 'High': 3 };

  // --- HT LINE STORAGE (Now API-backed) ---
  // We no longer use lineStore* methods; directly using fetch in handlers.

  const overlay = document.getElementById('overlay');
  const pinForm = document.getElementById('pinForm');
  const coordsLine = document.getElementById('coordsLine');
  const pinCountEl = document.getElementById('pinCount');
  const emptyNote = document.getElementById('emptyNote');
  const gpsStatus = document.getElementById('gpsStatus');
  const locateBtn = document.getElementById('locateBtn');
  const photoInput = document.getElementById('photo');
  const photoPreviewGrid = document.getElementById('photoPreviewGrid');
  const photoCountHint = document.getElementById('photoCountHint');

  function renderPhotoPreviews(){
    if (!photoPreviewGrid) return;
    photoPreviewGrid.innerHTML = '';
    pendingPhotos.forEach((item, idx) => {
      const wrap = document.createElement('div');
      wrap.className = 'photo-thumb-item';
      const img = document.createElement('img');
      img.src = item.kind === 'existing' ? item.url : item.dataUrl;
      img.alt = `Photo ${idx + 1}`;
      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'photo-thumb-remove';
      delBtn.title = 'Remove photo';
      delBtn.setAttribute('aria-label', `Remove photo ${idx + 1}`);
      delBtn.textContent = '×';
      delBtn.addEventListener('click', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        pendingPhotos.splice(idx, 1);
        renderPhotoPreviews();
      });
      wrap.appendChild(img);
      wrap.appendChild(delBtn);
      photoPreviewGrid.appendChild(wrap);
    });
    if (photoCountHint) {
      if (pendingPhotos.length > 0) {
        photoCountHint.textContent = `${pendingPhotos.length} photo${pendingPhotos.length === 1 ? '' : 's'} attached (max ${MAX_HAZARD_PHOTOS})`;
        photoCountHint.style.display = 'block';
      } else {
        photoCountHint.textContent = '';
        photoCountHint.style.display = 'none';
      }
    }
  }

  function updateCount(){
    const n = Object.keys(savedMarkers).length;
    pinCountEl.textContent = n + (n === 1 ? ' point logged' : ' points logged');
    emptyNote.style.display = n === 0 ? 'block' : 'none';
  }
  function escapeHtml(str){
    const d = document.createElement('div');
    d.textContent = str || '';
    return d.innerHTML;
  }

  let activePinnedPopup = null;

  function renderLogEntriesHtml(pinId, pin) {
    const logs = Array.isArray(pin.logs) ? pin.logs : [];
    if (logs.length <= 1) return '';

    const itemsHtml = logs.map((entry, idx) => {
      const isUpdate = entry.action === 'updated';
      const label = isUpdate ? `Update #${idx}` : 'Initial entry';
      const badgeCls = isUpdate ? 'updated' : 'created';
      const canManageLog = Boolean(
        isUpdate &&
        entry.id &&
        currentUser &&
        entry.logged_by_user_id &&
        Number(currentUser.id) === Number(entry.logged_by_user_id)
      );
      const riskSummary = [
        `Obs: ${entry.obstacle_risk}`,
        `Brn: ${entry.burnout_risk}`,
        `Ani: ${entry.animal_risk}`,
        `Sec: ${entry.security_risk}`,
        `Size: ${entry.size_risk}`
      ].join(' · ');
      return `
        <div class="pop-log-item">
          <div class="pop-log-head">
            <span class="pop-log-badge ${badgeCls}">${label}</span>
            <span class="pop-log-time">${escapeHtml(formatDateTime(entry.logged_at))}</span>
          </div>
          <div class="pop-log-meta">${escapeHtml(entry.sector_name)} · PIC: ${escapeHtml(entry.pic)}</div>
          <div class="pop-log-risks">${escapeHtml(riskSummary)}</div>
          ${entry.remarks ? `<div class="pop-log-remarks">${escapeHtml(entry.remarks)}</div>` : ''}
          ${(() => {
            const urls = parseImageUrls(entry.image_url);
            if (urls.length === 0) return '';
            if (urls.length === 1) {
              return `<a href="${escapeHtml(urls[0])}" target="_blank" rel="noopener" style="font-size:10.5px;color:var(--navy);font-weight:600;">View attached photo ↗</a>`;
            }
            return `<div style="font-size:10.5px;color:var(--navy);font-weight:600;">Photos (${urls.length}): ${urls.map((u, i) => `<a href="${escapeHtml(u)}" target="_blank" rel="noopener" style="color:var(--navy);">#${i + 1} ↗</a>`).join(' · ')}</div>`;
          })()}
          ${canManageLog ? `
            <div class="pop-log-actions">
              <button type="button" class="pop-log-btn edit" onclick="openEditLogEntryForm('${pinId}', '${entry.id}')">✏️ Edit</button>
              <button type="button" class="pop-log-btn del" onclick="deleteLogEntry('${pinId}', '${entry.id}')">🗑️ Delete</button>
            </div>
          ` : ''}
        </div>
      `;
    }).join('');

    return `
      <div class="pop-logs-wrap">
        <p class="pop-logs-title">Hazard Log History (${logs.length})</p>
        ${itemsHtml}
      </div>
    `;
  }

  function popupHtml(id, pin){
    const enteredText = formatDateTime(pin.createdAt);
    const updatedText = pin.updatedAt ? formatDateTime(pin.updatedAt) : null;
    const canDelete = Boolean(
      currentUser &&
      pin.createdByUserId &&
      Number(currentUser.id) === Number(pin.createdByUserId)
    );

    return `
      <div class="pop-wrap">
        <button type="button" class="pop-close" onclick="this.closest('.maplibregl-popup').remove()" title="Close">✕</button>
        <p class="pop-title">${escapeHtml(pin.sector)}</p>
        <p class="pop-pic">PIC: ${escapeHtml(pin.pic)}${pin.createdByName ? ` · Logged by ${escapeHtml(pin.createdByName)}` : ''}</p>
        <p class="pop-meta-time">
          <strong>Entered:</strong> ${escapeHtml(enteredText)}
          ${updatedText ? `<br><strong>Updated:</strong> ${escapeHtml(updatedText)}` : ''}
        </p>
        <div class="risk-row">
          <span class="risk-chip risk-${pin.obstacleRisk.toLowerCase()}">Obstacle ${pin.obstacleRisk}</span>
          <span class="risk-chip risk-${pin.burnoutRisk.toLowerCase()}">Brownout ${pin.burnoutRisk}</span>
          <span class="risk-chip risk-${pin.animalRisk.toLowerCase()}">Animal ${pin.animalRisk}</span>
          <span class="risk-chip risk-${pin.securityRisk.toLowerCase()}">Security ${pin.securityRisk}</span>
          <span class="risk-chip risk-${pin.sizeRisk.toLowerCase()}">Size ${pin.sizeRisk}</span>
        </div>
        ${pin.remarks ? `<p class="pop-notes">${escapeHtml(pin.remarks)}</p>` : ''}
        ${(() => {
          const urls = parseImageUrls(pin.photo);
          if (urls.length === 0) return '';
          if (urls.length === 1) {
            return `<a href="${escapeHtml(urls[0])}" target="_blank" rel="noopener"><img class="pop-photo" src="${escapeHtml(urls[0])}" alt="Hazard photo" /></a>`;
          }
          return `<div class="pop-photos-grid">${urls.map((u, i) => `<a href="${escapeHtml(u)}" target="_blank" rel="noopener" title="Open photo ${i + 1}"><img src="${escapeHtml(u)}" alt="Hazard photo ${i + 1}" /></a>`).join('')}</div>`;
        })()}
        <p class="pop-coords">${pin.lat.toFixed(4)}, ${pin.lng.toFixed(4)}</p>
        <div class="pop-actions">
          <button type="button" class="pop-btn pop-btn-edit" onclick="openEditPinForm('${id}')">✏️ Update</button>
          ${canDelete ? `<button type="button" class="pop-btn pop-btn-del" onclick="deletePin('${id}')">🗑️ Delete</button>` : ''}
        </div>
        ${renderLogEntriesHtml(id, pin)}
      </div>
    `;
  }

  function addSavedMarker(id, pin){
    const el = document.createElement('div');
    el.className = 'marker-pin';
    el.innerHTML = hazardMarkerSvg(pin);
    el.setAttribute('aria-label', `${pin.sector || 'Hazard'} (${overallLevel(pin)} risk)`);
    el.title = `${pin.sector || 'Hazard'} — ${overallLevel(pin)} risk`;

    const popup = new maplibregl.Popup({ offset: 15, closeButton: false, maxWidth: '300px' })
      .setLngLat([pin.lng, pin.lat])
      .setHTML(popupHtml(id, pin));

    const marker = new maplibregl.Marker({ element: el, anchor: 'center' })
      .setLngLat([pin.lng, pin.lat])
      .addTo(map);

    let isPinned = false;
    let hoverTimer = null;

    function openPopup(){
      clearTimeout(hoverTimer);
      if (!popup.isOpen()){
        popup.addTo(map);
      }
    }

    function scheduleClose(){
      clearTimeout(hoverTimer);
      hoverTimer = setTimeout(() => {
        if (!isPinned && popup.isOpen()){
          popup.remove();
        }
      }, 250);
    }

    el.addEventListener('mouseenter', openPopup);
    el.addEventListener('mouseleave', scheduleClose);

    el.addEventListener('click', (e) => {
      e.stopPropagation();
      isPinned = !isPinned;
      if (isPinned){
        if (activePinnedPopup && activePinnedPopup !== popup){
          activePinnedPopup.remove();
        }
        activePinnedPopup = popup;
        openPopup();
      } else {
        if (activePinnedPopup === popup) activePinnedPopup = null;
        popup.remove();
      }
    });

    popup.on('open', () => {
      const pEl = popup.getElement();
      if (pEl){
        pEl.addEventListener('mouseenter', () => {
          clearTimeout(hoverTimer);
        });
        pEl.addEventListener('mouseleave', scheduleClose);
      }
    });

    popup.on('close', () => {
      if (activePinnedPopup === popup) activePinnedPopup = null;
      isPinned = false;
    });

    marker._el = el;
    marker._pinData = pin;
    marker._popup = popup;
    marker._openPinned = () => {
      isPinned = true;
      if (activePinnedPopup && activePinnedPopup !== popup){
        activePinnedPopup.remove();
      }
      activePinnedPopup = popup;
      openPopup();
    };

    savedMarkers[id] = marker;
  }

  window.deletePin = async function(id){
    if (!confirm('Delete this hazard point? This cannot be undone.')) return;
    try {
      const res = await fetch('/delete-submission?id=' + encodeURIComponent(id), { method: 'DELETE' });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || ('HTTP ' + res.status));
      }
    } catch (e) {
      console.error('Delete failed', e);
      alert('Could not remove this point: ' + e.message);
      return;
    }
    if (savedMarkers[id]){
      if (savedMarkers[id]._popup) savedMarkers[id]._popup.remove();
      savedMarkers[id].remove();
      delete savedMarkers[id];
    }
    updateCount();
  };

  // ── LIVE CAMERA MARKERS ──────────────────────────────────────────────────

  function getYouTubeVideoId(rawUrl) {
    if (!rawUrl) return null;
    const str = String(rawUrl).trim();
    const regExp = /(?:youtube\.com\/(?:[^\/\n\s]+\/\S+\/|(?:v|e(?:mbed)?|live|shorts)\/|\S*?[?&]v=)|youtu\.be\/)([a-zA-Z0-9_-]{11})/;
    const match = str.match(regExp);
    if (match && match[1]) return match[1];
    if (/^[a-zA-Z0-9_-]{11}$/.test(str)) return str;
    return null;
  }

  window.openCameraPopout = function(videoId, rawUrl) {
    const targetUrl = videoId
      ? `https://www.youtube.com/watch?v=${videoId}`
      : rawUrl;
    const isMobile = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent) || window.innerWidth < 768;

    if (isMobile) {
      // Mobile browsers block popup windows with dimensions. Open cleanly in new tab / YouTube app.
      window.open(targetUrl, '_blank');
    } else {
      const w = 840;
      const h = 520;
      const left = Math.max(0, Math.round((window.screen.width - w) / 2));
      const top = Math.max(0, Math.round((window.screen.height - h) / 2));
      window.open(
        targetUrl,
        'LiveCam_' + (videoId || 'stream'),
        `width=${w},height=${h},top=${top},left=${left},status=no,menubar=no,toolbar=no,location=no,resizable=yes`
      );
    }
  };

  function cameraPopupHtml(cam) {
    const coords = `${cam.lat.toFixed(4)}°N, ${cam.lng.toFixed(4)}°E`;
    const desc = cam.description
      ? `<p class="cam-modal-desc">${escapeHtml(cam.description)}</p>`
      : '';
    const videoId = getYouTubeVideoId(cam.youtube_url);
    const thumbUrl = videoId ? `https://img.youtube.com/vi/${videoId}/hqdefault.jpg` : '';

    return `
      <div class="cam-modal-wrap">
        <div class="cam-modal-header">
          <div class="cam-live-indicator">
            <span class="cam-live-dot"></span>
            <span class="cam-live-label">LIVE FEED</span>
          </div>
          <button type="button" class="cam-modal-close" onclick="this.closest('.maplibregl-popup').remove()" title="Close">✕</button>
        </div>
        <p class="cam-modal-title">📹 ${escapeHtml(cam.name)}</p>

        <div class="cam-thumb-container" onclick="openCameraPopout('${videoId || ''}', '${escapeHtml(cam.youtube_url)}')" title="Tap to watch live stream">
          ${thumbUrl ? `
            <img src="${thumbUrl}" alt="${escapeHtml(cam.name)}" class="cam-thumb-img" />
          ` : `
            <div class="cam-thumb-placeholder">📹 Live Camera Feed</div>
          `}
          <div class="cam-thumb-overlay">
            <div class="cam-play-badge">
              <svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" fill="#fff" viewBox="0 0 16 16">
                <path d="M11.596 8.697l-6.363 3.692c-.54.313-1.233-.066-1.233-.697V4.308c0-.63.692-1.01 1.233-.696l6.363 3.692a.802.802 0 0 1 0 1.393z"/>
              </svg>
            </div>
            <span class="cam-play-text">Watch Live Stream</span>
          </div>
        </div>

        ${desc}
        <button type="button" class="cam-popout-btn" onclick="openCameraPopout('${videoId || ''}', '${escapeHtml(cam.youtube_url)}')">
          <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" fill="currentColor" viewBox="0 0 16 16">
            <path d="M11.596 8.697l-6.363 3.692c-.54.313-1.233-.066-1.233-.697V4.308c0-.63.692-1.01 1.233-.696l6.363 3.692a.802.802 0 0 1 0 1.393z"/>
          </svg>
          Watch Live Stream
        </button>

        <div class="cam-modal-footer">
          <span class="pop-coords-inline" style="margin:0;">${coords}</span>
          <a href="${escapeHtml(cam.youtube_url)}" target="_blank" rel="noopener noreferrer" class="cam-ext-link" title="Open directly on YouTube">
            YouTube ↗
          </a>
        </div>
      </div>
    `;
  }

  function addCameraMarker(cam) {
    const el = document.createElement('div');
    el.className = 'maplibregl-marker camera-pin';
    el.title = cam.name;
    el.setAttribute('role', 'button');
    el.setAttribute('aria-label', 'Live Camera: ' + cam.name);
    el.innerHTML = `
      <div class="camera-pin-inner">
        <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" fill="#ffffff" viewBox="0 0 16 16">
          <path d="M0 5a2 2 0 0 1 2-2h7.5a2 2 0 0 1 1.983 1.738l3.11-1.382A1 1 0 0 1 16 4.269v7.462a1 1 0 0 1-1.406.913l-3.111-1.382A2 2 0 0 1 9.5 13H2a2 2 0 0 1-2-2z"/>
        </svg>
        <span class="cam-badge-live">LIVE</span>
      </div>
    `;

    const popup = new maplibregl.Popup({
      className: 'cam-video-popup',
      maxWidth: '380px',
      offset: 18,
      closeButton: false
    })
      .setLngLat([cam.lng, cam.lat]);

    new maplibregl.Marker({ element: el, anchor: 'center' })
      .setLngLat([cam.lng, cam.lat])
      .addTo(map);

    let isPinned = false;
    let hoverTimer = null;

    function openPopup() {
      clearTimeout(hoverTimer);
      if (!popup.isOpen()) {
        popup.setHTML(cameraPopupHtml(cam));
        popup.addTo(map);
      }
    }

    function scheduleClose() {
      clearTimeout(hoverTimer);
      hoverTimer = setTimeout(() => {
        if (!isPinned && popup.isOpen()) popup.remove();
      }, 350);
    }

    // Hover events for desktop mouse
    el.addEventListener('mouseenter', openPopup);
    el.addEventListener('mouseleave', scheduleClose);

    function togglePin(e) {
      if (e) {
        e.stopPropagation();
      }
      clearTimeout(hoverTimer);
      isPinned = !isPinned;
      if (isPinned) {
        if (activePinnedPopup && activePinnedPopup !== popup) {
          activePinnedPopup.remove();
        }
        activePinnedPopup = popup;
        popup.setHTML(cameraPopupHtml(cam));
        popup.addTo(map);
      } else {
        if (activePinnedPopup === popup) activePinnedPopup = null;
        popup.remove();
      }
    }

    // Click handler
    el.addEventListener('click', togglePin);

    // Explicit touch handling for mobile devices to prevent map gesture cancellation
    let touchStartPos = null;
    el.addEventListener('touchstart', (e) => {
      if (e.touches && e.touches[0]) {
        touchStartPos = { x: e.touches[0].clientX, y: e.touches[0].clientY };
      }
    }, { passive: true });

    el.addEventListener('touchend', (e) => {
      if (touchStartPos && e.changedTouches && e.changedTouches[0]) {
        const dx = Math.abs(e.changedTouches[0].clientX - touchStartPos.x);
        const dy = Math.abs(e.changedTouches[0].clientY - touchStartPos.y);
        // Only trigger if user tapped rather than dragging/panning the map
        if (dx < 10 && dy < 10) {
          e.preventDefault();
          togglePin(e);
        }
      }
    }, { passive: false });

    popup.on('open', () => {
      const pEl = popup.getElement();
      if (pEl) {
        pEl.addEventListener('mouseenter', () => clearTimeout(hoverTimer));
        pEl.addEventListener('mouseleave', scheduleClose);
      }
    });

    popup.on('close', () => {
      if (activePinnedPopup === popup) activePinnedPopup = null;
      isPinned = false;
    });
  }

  // Adjust camera marker sizing dynamically based on map zoom level so it scales gracefully
  // and stays anchored to its designated position without dominating or drifting on zoom out
  function updateCameraMarkersScale() {
    const zoom = map.getZoom();
    // At zoom >= 13 (close/sector view), full scale 1.0 (28px).
    // At zoom <= 5 (country/world overview), scales down to 0.55 (~15px).
    const scale = Math.max(0.55, Math.min(1.0, 0.55 + (zoom - 5) * (0.45 / 8)));
    const showBadge = zoom >= 9;
    document.querySelectorAll('.camera-pin-inner').forEach(pin => {
      pin.style.setProperty('--cam-zoom-scale', scale.toFixed(3));
      pin.classList.toggle('hide-live-badge', !showBadge);
    });
  }
  map.on('zoom', updateCameraMarkersScale);

  async function loadCameras() {
    try {
      const res = await fetch('/cameras');
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const cameras = await res.json();
      for (const cam of cameras) {
        addCameraMarker(cam);
      }
      updateCameraMarkersScale();
    } catch (e) {
      console.error('Failed to load live cameras:', e);
    }
  }

  function placeTempMarker(lngLat, label){
    pendingLatLng = { lat: lngLat.lat, lng: lngLat.lng };
    if (tempMarker) tempMarker.remove();

    const el = document.createElement('div');
    el.className = 'temp-marker-pin';

    const popup = new maplibregl.Popup({ offset: 12, closeButton: false }).setHTML(`
      <div class="pop-wrap">
        <button type="button" class="pop-close" onclick="closeTempMarker()" title="Close">✕</button>
        <p style="margin:0 0 4px;font-size:13px;color:#5F6368;">${label}</p>
        <p class="pop-coords-inline">${lngLat.lat.toFixed(5)}, ${lngLat.lng.toFixed(5)}</p>
        <div class="pop-actions" style="margin-bottom:0;">
          <button type="button" class="pop-btn pop-btn-add" onclick="openPinForm()">Log hazard</button>
          <button type="button" class="pop-btn pop-btn-bird" onclick="openBirdStrikeForm()">🦅 Bird strike</button>
        </div>
      </div>
    `);

    tempMarker = new maplibregl.Marker({ element: el })
      .setLngLat([lngLat.lng, lngLat.lat])
      .setPopup(popup)
      .addTo(map);

    tempMarker.togglePopup();
  }

  window.closeTempMarker = function(){
    if (tempMarker) { tempMarker.remove(); tempMarker = null; }
    pendingLatLng = null;
  };

  map.on('click', function(e){
    if (typeof handleHelipadMapPick === 'function' && handleHelipadMapPick(e.lngLat)) {
      return;
    }
    if (typeof handleLiveViewsMapPick === 'function' && handleLiveViewsMapPick(e.lngLat)) {
      return;
    }
    if (typeof handleWeatherMapPick === 'function' && handleWeatherMapPick(e.lngLat)) {
      return;
    }
    if (typeof handleRouteMapPick === 'function' && handleRouteMapPick(e.lngLat)) {
      return;
    }
    if (htLineMode){
      handleHtLineClick(e.lngLat);
      return;
    }
    if (birdStrikeMode) {
      pendingLatLng = { lat: e.lngLat.lat, lng: e.lngLat.lng };
      openBirdStrikeForm();
      return;
    }
    if (trafficVisible && map.getLayer('traffic-icons-layer')) {
      const trafficHits = map.queryRenderedFeatures(e.point, { layers: ['traffic-icons-layer'] });
      if (trafficHits && trafficHits.length > 0) return;
    }
    placeTempMarker(e.lngLat, 'Log a hazard or bird strike here?');
  });

  const pinModalTitle = document.getElementById('pinModalTitle');
  const pinSubmitBtn = document.getElementById('pinSubmitBtn');

  window.openPinForm = function(){
    if (!pendingLatLng) return;
    if (!currentUser) {
      openAuthModal('login', 'Sign in to log a hazard point.', () => openPinForm());
      return;
    }
    editingSubmissionId = null;
    editingLogId = null;
    if (pinModalTitle) pinModalTitle.textContent = 'Log sector point';
    if (pinSubmitBtn) pinSubmitBtn.textContent = 'Save point';
    coordsLine.textContent = pendingLatLng.lat.toFixed(5) + ', ' + pendingLatLng.lng.toFixed(5);
    document.getElementById('sector').value = '';
    document.getElementById('pic').value = currentUser.name || '';
    document.getElementById('obstacleRisk').value = 'Low';
    document.getElementById('burnoutRisk').value = 'Low';
    document.getElementById('animalRisk').value = 'Low';
    document.getElementById('securityRisk').value = 'Low';
    document.getElementById('sizeRisk').value = 'Low';
    document.getElementById('remarks').value = '';
    photoInput.value = '';
    pendingPhotos = [];
    renderPhotoPreviews();
    overlay.classList.add('open');
  };

  window.openEditPinForm = function(id){
    const marker = savedMarkers[id];
    const pin = marker && marker._pinData;
    if (!pin) return;
    if (!currentUser) {
      openAuthModal('login', 'Sign in to update this hazard point.', () => openEditPinForm(id));
      return;
    }
    editingSubmissionId = id;
    editingLogId = null;
    pendingLatLng = { lat: pin.lat, lng: pin.lng };
    if (pinModalTitle) pinModalTitle.textContent = 'Update hazard point';
    if (pinSubmitBtn) pinSubmitBtn.textContent = 'Save update';
    coordsLine.textContent = pin.lat.toFixed(5) + ', ' + pin.lng.toFixed(5);
    document.getElementById('sector').value = pin.sector || '';
    document.getElementById('pic').value = pin.pic || '';
    document.getElementById('obstacleRisk').value = pin.obstacleRisk || 'Low';
    document.getElementById('burnoutRisk').value = pin.burnoutRisk || 'Low';
    document.getElementById('animalRisk').value = pin.animalRisk || 'Low';
    document.getElementById('securityRisk').value = pin.securityRisk || 'Low';
    document.getElementById('sizeRisk').value = pin.sizeRisk || 'Low';
    document.getElementById('remarks').value = pin.remarks || '';
    photoInput.value = '';
    pendingPhotos = parseImageUrls(pin.photo).map(url => ({ kind: 'existing', url }));
    renderPhotoPreviews();
    overlay.classList.add('open');
  };

  window.openEditLogEntryForm = function(pinId, logId) {
    const marker = savedMarkers[pinId];
    const pin = marker && marker._pinData;
    if (!pin) return;
    const entry = (pin.logs || []).find(l => String(l.id) === String(logId));
    if (!entry) return;
    if (!currentUser) {
      openAuthModal('login', 'Sign in to edit your update entry.', () => openEditLogEntryForm(pinId, logId));
      return;
    }
    editingSubmissionId = pinId;
    editingLogId = String(entry.id);
    pendingLatLng = { lat: pin.lat, lng: pin.lng };
    if (pinModalTitle) pinModalTitle.textContent = 'Edit your update entry';
    if (pinSubmitBtn) pinSubmitBtn.textContent = 'Save edit';
    coordsLine.textContent = pin.lat.toFixed(5) + ', ' + pin.lng.toFixed(5);
    document.getElementById('sector').value = entry.sector_name || pin.sector || '';
    document.getElementById('pic').value = entry.pic || '';
    document.getElementById('obstacleRisk').value = entry.obstacle_risk || 'Low';
    document.getElementById('burnoutRisk').value = entry.burnout_risk || 'Low';
    document.getElementById('animalRisk').value = entry.animal_risk || 'Low';
    document.getElementById('securityRisk').value = entry.security_risk || 'Low';
    document.getElementById('sizeRisk').value = entry.size_risk || 'Low';
    document.getElementById('remarks').value = entry.remarks || '';
    photoInput.value = '';
    pendingPhotos = parseImageUrls(entry.image_url).map(url => ({ kind: 'existing', url }));
    renderPhotoPreviews();
    overlay.classList.add('open');
  };

  window.deleteLogEntry = async function(pinId, logId) {
    if (!currentUser) {
      openAuthModal('login', 'Sign in to delete your update entry.');
      return;
    }
    if (!confirm('Delete this update entry from the hazard history?')) return;
    try {
      const res = await fetch('/delete-submission-log?id=' + encodeURIComponent(logId), { method: 'DELETE' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        throw new Error(data.error || ('HTTP ' + res.status));
      }
      await loadPins();
      if (savedMarkers[pinId] && savedMarkers[pinId]._openPinned) {
        savedMarkers[pinId]._openPinned();
      }
    } catch (err) {
      alert('Could not delete this update: ' + (err.message || 'Unknown error'));
    }
  };

  function closeForm(){
    overlay.classList.remove('open');
    if (tempMarker) { tempMarker.remove(); tempMarker = null; }
    pendingLatLng = null;
    editingSubmissionId = null;
    editingLogId = null;
  }
  document.getElementById('cancelBtn').addEventListener('click', closeForm);
  if (document.getElementById('modalCloseX')) {
    document.getElementById('modalCloseX').addEventListener('click', closeForm);
  }

  function compressImageFile(file){
    return new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = function(ev){
        const img = new Image();
        img.onload = function(){
          const maxW = 900;
          const scale = Math.min(1, maxW / img.width);
          const canvas = document.createElement('canvas');
          canvas.width = img.width * scale;
          canvas.height = img.height * scale;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          resolve(canvas.toDataURL('image/jpeg', 0.65));
        };
        img.onerror = () => resolve(null);
        img.src = ev.target.result;
      };
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(file);
    });
  }

  photoInput.addEventListener('change', async function(){
    const files = Array.from(photoInput.files || []);
    if (files.length === 0) return;
    const remaining = Math.max(0, MAX_HAZARD_PHOTOS - pendingPhotos.length);
    if (remaining === 0) {
      alert(`You can attach up to ${MAX_HAZARD_PHOTOS} photos.`);
      photoInput.value = '';
      return;
    }
    let toProcess = files;
    if (files.length > remaining) {
      alert(`Only ${remaining} more photo${remaining === 1 ? '' : 's'} can be added (max ${MAX_HAZARD_PHOTOS}).`);
      toProcess = files.slice(0, remaining);
    }
    const compressedList = await Promise.all(toProcess.map(f => compressImageFile(f)));
    for (const dataUrl of compressedList) {
      if (dataUrl) pendingPhotos.push({ kind: 'new', dataUrl });
    }
    renderPhotoPreviews();
    photoInput.value = '';
  });

  pinForm.addEventListener('submit', async function(e){
    e.preventDefault();
    if (!pendingLatLng && !editingSubmissionId) return;

    const sector       = document.getElementById('sector').value.trim() || 'Unnamed sector';
    const pic          = document.getElementById('pic').value.trim() || 'Unspecified';
    const obstacleRisk = document.getElementById('obstacleRisk').value;
    const burnoutRisk  = document.getElementById('burnoutRisk').value;
    const animalRisk   = document.getElementById('animalRisk').value;
    const securityRisk = document.getElementById('securityRisk').value;
    const sizeRisk     = document.getElementById('sizeRisk').value;
    const remarks      = document.getElementById('remarks').value.trim();

    const isLogEdit = Boolean(editingLogId);
    const isUpdate = Boolean(editingSubmissionId) && !isLogEdit;
    const saveBtn = pinForm.querySelector('.btn-primary');
    saveBtn.disabled = true;
    saveBtn.textContent = isLogEdit ? 'Saving edit…' : isUpdate ? 'Updating…' : 'Saving…';

    try {
      const fd = new FormData();
      if (isLogEdit) {
        fd.append('log_id', String(editingLogId));
      } else if (isUpdate) {
        fd.append('submission_id', String(editingSubmissionId));
      } else {
        fd.append('lat', String(pendingLatLng.lat));
        fd.append('lng', String(pendingLatLng.lng));
      }
      fd.append('sector',           sector);
      fd.append('pic',              pic);
      fd.append('obstacle_risk_id', String(RISK_ID[obstacleRisk] || 1));
      fd.append('burnout_risk_id',  String(RISK_ID[burnoutRisk]  || 1));
      fd.append('animal_risk_id',   String(RISK_ID[animalRisk]   || 1));
      fd.append('security_risk_id', String(RISK_ID[securityRisk] || 1));
      fd.append('size_risk_id',     String(RISK_ID[sizeRisk]     || 1));
      fd.append('remarks',          remarks);

      // Attach kept existing photos (for edits/updates) and all newly added photos
      if (isUpdate || isLogEdit) {
        const keptUrls = pendingPhotos
          .filter(p => p.kind === 'existing' && p.url)
          .map(p => p.url);
        fd.append('existing_photos', JSON.stringify(keptUrls));
      }
      const newPhotos = pendingPhotos.filter(p => p.kind === 'new' && p.dataUrl);
      for (let i = 0; i < newPhotos.length; i++) {
        const res = await fetch(newPhotos[i].dataUrl);
        const blob = await res.blob();
        fd.append('photos', blob, `photo-${i + 1}.jpg`);
      }

      const endpoint = isLogEdit ? '/update-submission-log' : isUpdate ? '/update-submission' : '/submit';
      const response = await fetch(endpoint, { method: 'POST', body: fd });
      const rawText = await response.text();
      console.log('Submit response status:', response.status, 'body:', rawText);

      let data;
      try { data = JSON.parse(rawText); } catch(_) { data = {}; }

      if (response.status === 401) {
        saveBtn.disabled = false;
        saveBtn.textContent = isLogEdit ? 'Save edit' : isUpdate ? 'Save update' : 'Save point';
        openAuthModal('login', data.error || 'Please sign in first.');
        return;
      }

      if (!response.ok || !data.success) {
        throw new Error(data.error || `HTTP ${response.status}: ${rawText.slice(0, 200)}`);
      }

      const updatedId = (isUpdate || isLogEdit) ? String(editingSubmissionId) : null;
      await loadPins();
      if (updatedId && savedMarkers[updatedId] && savedMarkers[updatedId]._openPinned) {
        savedMarkers[updatedId]._openPinned();
      }
    } catch (err) {
      console.error('Save failed', err);
      alert('Could not save this point: ' + err.message);
      saveBtn.disabled = false;
      saveBtn.textContent = isLogEdit ? 'Save edit' : isUpdate ? 'Save update' : 'Save point';
      return;
    }

    saveBtn.disabled = false;
    saveBtn.textContent = 'Save point';
    updateCount();
    closeForm();
  });

  async function loadPins(){
    try {
      const res = await fetch('/submissions');
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const submissions = await res.json();

      const liveIds = new Set();

      for (const s of submissions) {
        const id = String(s.id);
        liveIds.add(id);

        const pin = {
          lat:             s.lat,
          lng:             s.lng,
          sector:          s.location_name,
          pic:             s.pic,
          obstacleRisk:    s.obstacle_risk,
          burnoutRisk:     s.burnout_risk,
          animalRisk:      s.animal_risk,
          securityRisk:    s.security_risk,
          sizeRisk:        s.size_risk,
          remarks:         s.remarks || '',
          photo:           s.image_url || null,
          createdByUserId: s.created_by_user_id || null,
          createdByName:   s.created_by_name || null,
          createdAt:       s.created_at,
          updatedAt:       s.updated_at || null,
          logs:            Array.isArray(s.logs) ? s.logs : [],
          loggedAt:        new Date(s.created_at).getTime()
        };

        const existing = savedMarkers[id];
        if (existing) {
          existing._pinData = pin;
          if (existing._el) {
            existing._el.innerHTML = hazardMarkerSvg(pin);
            existing._el.setAttribute('aria-label', `${pin.sector || 'Hazard'} (${overallLevel(pin)} risk)`);
            existing._el.title = `${pin.sector || 'Hazard'} — ${overallLevel(pin)} risk`;
          }
          if (existing._popup) existing._popup.setHTML(popupHtml(id, pin));
          continue;
        }

        addSavedMarker(id, pin);
      }

      // Remove markers that are no longer in the DB
      for (const id of Object.keys(savedMarkers)) {
        if (!liveIds.has(id)) {
          if (savedMarkers[id]._popup) savedMarkers[id]._popup.remove();
          savedMarkers[id].remove();
          delete savedMarkers[id];
        }
      }

      // If URL has ?lat=&lng=, automatically open and pin the popup for the matching point
      const urlParams = new URLSearchParams(window.location.search);
      const deepLat = parseFloat(urlParams.get('lat'));
      const deepLng = parseFloat(urlParams.get('lng'));
      if (!isNaN(deepLat) && !isNaN(deepLng)) {
        for (const s of submissions) {
          if (Math.abs(s.lat - deepLat) < 0.0002 && Math.abs(s.lng - deepLng) < 0.0002) {
            const m = savedMarkers[String(s.id)];
            if (m && m._openPinned) {
              m._openPinned();
              break;
            }
          }
        }
      }
    } catch (e) {
      console.error('Load failed', e);
      gpsStatus.textContent = 'Could not load points — check your connection.';
    }
    updateCount();
  }

  setInterval(() => {
    if (!document.hidden) loadPins();
  }, 300000);

  function updateGpsMarker(lat, lng){
    if (!gpsMarker){
      const el = document.createElement('div');
      el.className = 'gps-marker-pin';

      const popup = new maplibregl.Popup({ offset: 10, closeButton: false }).setHTML(`
        <div>
          <p style="margin:0 0 8px;font-size:13px;color:#5B6068;">Your current position</p>
          <button class="pop-btn pop-btn-add" onclick="logCurrentGpsPoint()">Log this point</button>
        </div>
      `);

      gpsMarker = new maplibregl.Marker({ element: el })
        .setLngLat([lng, lat])
        .setPopup(popup)
        .addTo(map);
    } else {
      gpsMarker.setLngLat([lng, lat]);
    }
  }

  window.logCurrentGpsPoint = function(){
    if (!gpsMarker) return;
    const lngLat = gpsMarker.getLngLat();
    placeTempMarker({ lng: lngLat.lng, lat: lngLat.lat }, 'Log a hazard point at your current position?');
    openPinForm();
  };

  locateBtn.addEventListener('click', function(){
    if (!navigator.geolocation){
      gpsStatus.textContent = 'GPS not supported on this device.';
      return;
    }
    locateBtn.disabled = true;
    gpsStatus.textContent = 'Getting your position…';

    navigator.geolocation.getCurrentPosition(function(pos){
      const { latitude, longitude, accuracy } = pos.coords;
      updateGpsMarker(latitude, longitude);
      map.flyTo({ center: [longitude, latitude], zoom: 15 });
      gpsStatus.textContent = 'Live location active — accuracy ~' + Math.round(accuracy) + 'm';
      locateBtn.disabled = false;
      locateBtn.classList.add('is-active');

      if (watchId === null){
        watchId = navigator.geolocation.watchPosition(function(p){
          updateGpsMarker(p.coords.latitude, p.coords.longitude);
          gpsStatus.textContent = 'Live location active — accuracy ~' + Math.round(p.coords.accuracy) + 'm';
        }, function(err){
          gpsStatus.textContent = 'Live tracking paused: ' + err.message;
        }, { enableHighAccuracy: true, maximumAge: 2000 });
      }
    }, function(err){
      locateBtn.disabled = false;
      locateBtn.classList.remove('is-active');
      gpsStatus.textContent = 'Could not get location: ' + err.message;
    }, { enableHighAccuracy: true, timeout: 10000 });
  });

  // --- HIGH TENSION LINE LOGIC (Any Number of Points) ---
  const htLineModeBtn = document.getElementById('htLineModeBtn');
  const htLinePanel = document.getElementById('htLinePanel');
  const htHint = document.getElementById('htHint');
  const htPointCountEl = document.getElementById('htPointCount');
  const htPointsListEl = document.getElementById('htPointsList');
  const htAddPointBtn = document.getElementById('htAddPointBtn');
  const htUndoPointBtn = document.getElementById('htUndoPointBtn');
  const htLineName = document.getElementById('htLineName');
  const htDrawBtn = document.getElementById('htDrawBtn');
  const htSaveBtn = document.getElementById('htSaveBtn');
  const htCancelBtn = document.getElementById('htCancelBtn');
  const lineCountEl = document.getElementById('lineCount');

  let htDraftRows = [
    { lat: '', lng: '' },
    { lat: '', lng: '' }
  ];

  function isValidLatLng(lat, lng) {
    return (
      Number.isFinite(lat) &&
      Number.isFinite(lng) &&
      lat >= -90 &&
      lat <= 90 &&
      lng >= -180 &&
      lng <= 180
    );
  }

  function ensureHtMapLayers(){
    if (!map.getSource('ht-lines-source')){
      map.addSource('ht-lines-source', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    }
    if (!map.getLayer('ht-lines-layer')){
      map.addLayer({
        id: 'ht-lines-layer',
        type: 'line',
        source: 'ht-lines-source',
        paint: { 'line-color': '#B23A2E', 'line-width': 4 }
      });
      map.on('click', 'ht-lines-layer', function(e){
        const f = e.features[0];
        const id = f.properties.id;
        const line = savedLines[id];
        if (!line) return;
        const pts = Array.isArray(line.points) && line.points.length >= 2
          ? line.points
          : [{ lat: line.lat1, lng: line.lng1 }, { lat: line.lat2, lng: line.lng2 }];
        const ptsHtml = pts.map((p, i) =>
          `<p class="pop-coords-inline" style="margin:0 0 2px;">P${i + 1}: ${Number(p.lat).toFixed(5)}, ${Number(p.lng).toFixed(5)}</p>`
        ).join('');
        const canDelete = Boolean(
          currentUser &&
          line.createdByUserId &&
          Number(currentUser.id) === Number(line.createdByUserId)
        );
        new maplibregl.Popup({ offset: 8, closeButton: false })
          .setLngLat(e.lngLat)
          .setHTML(`
            <div class="pop-wrap">
              <button type="button" class="pop-close" onclick="this.closest('.maplibregl-popup').remove()" title="Close">✕</button>
              <p class="pop-title" style="font-size:14.5px;">${escapeHtml(line.name && line.name.trim() ? line.name : 'High tension line')}</p>
              <p class="pop-meta-time">${pts.length} points${line.createdByName ? ` · Logged by ${escapeHtml(line.createdByName)}` : ''}${line.createdAt ? `<br><strong>Entered:</strong> ${escapeHtml(formatDateTime(line.createdAt))}` : ''}</p>
              <div style="max-height:110px;overflow-y:auto;margin-bottom:4px;">${ptsHtml}</div>
              ${canDelete ? `
                <div class="pop-actions" style="margin-bottom:0;">
                  <button type="button" class="pop-btn pop-btn-del" onclick="deleteHtLine('${escapeHtml(String(id))}')">🗑️ Delete</button>
                </div>
              ` : ''}
            </div>
          `)
          .addTo(map);
      });
      map.on('mouseenter', 'ht-lines-layer', () => { map.getCanvas().style.cursor = 'pointer'; });
      map.on('mouseleave', 'ht-lines-layer', () => { map.getCanvas().style.cursor = ''; });
    }
    redrawSavedLinesOnMap();
  }

  function redrawSavedLinesOnMap(){
    const src = map.getSource('ht-lines-source');
    if (!src) return;
    const features = Object.keys(savedLines).map(id => {
      const l = savedLines[id];
      const pts = Array.isArray(l.points) && l.points.length >= 2
        ? l.points
        : [{ lat: l.lat1, lng: l.lng1 }, { lat: l.lat2, lng: l.lng2 }];
      return {
        type: 'Feature',
        properties: { id },
        geometry: {
          type: 'LineString',
          coordinates: pts.map(p => [Number(p.lng), Number(p.lat)])
        }
      };
    });
    src.setData({ type: 'FeatureCollection', features });
  }

  // Custom raster styles fully replace the style on setStyle(), so re-add our line layer/source afterwards.
  function reapplyHtLayers(){
    ensureHtMapLayers();
    if (htPoints.length >= 2){
      drawPreviewLine();
    }
  }
  map.on('styledata', function(){
    if (!map.isStyleLoaded()) return;
    if (!map.getSource('ht-lines-source')) reapplyHtLayers();
  });

  function makeHtPointMarker(label, lngLat){
    const el = document.createElement('div');
    el.className = 'ht-point-marker';
    el.textContent = label;
    return new maplibregl.Marker({ element: el }).setLngLat(lngLat).addTo(map);
  }

  function syncHtMarkersFromPoints() {
    for (const m of htMarkers) m.remove();
    htMarkers = [];
    htPoints.forEach((pt, idx) => {
      htMarkers.push(makeHtPointMarker(String(idx + 1), [pt.lng, pt.lat]));
    });
    if (htPointCountEl) {
      htPointCountEl.textContent = htPoints.length + (htPoints.length === 1 ? ' point' : ' points');
    }
    syncHtFloatingBar();
  }

  const htFloatingBar = document.getElementById('htFloatingBar');
  const htBarStatus = document.getElementById('htBarStatus');
  const htBarUndoBtn = document.getElementById('htBarUndoBtn');
  const htBarReviewBtn = document.getElementById('htBarReviewBtn');
  const htBarCancelBtn = document.getElementById('htBarCancelBtn');
  const htPickMapBtn = document.getElementById('htPickMapBtn');

  function syncHtFloatingBar() {
    const bar = document.getElementById('htFloatingBar');
    if (!bar) return;
    const showBar = Boolean(htLineMode) && !isPanelOpen();
    bar.style.display = showBar ? 'flex' : 'none';
    const statusEl = document.getElementById('htBarStatus');
    if (statusEl) {
      const n = Array.isArray(htPoints) ? htPoints.length : 0;
      statusEl.textContent = n === 0
        ? '⚡ Tap map to add points'
        : `⚡ ${n} ${n === 1 ? 'point' : 'points'} — tap map for more`;
    }
    const reviewEl = document.getElementById('htBarReviewBtn');
    if (reviewEl) {
      reviewEl.textContent = (Array.isArray(htPoints) && htPoints.length >= 2) ? 'Review & Save' : 'Open Panel';
    }
  }

  function exitHtLineMode() {
    htLineMode = false;
    if (htLineModeBtn) htLineModeBtn.classList.remove('active');
    if (htLinePanel) htLinePanel.classList.remove('open');
    clearHtDrawing();
    syncHtFloatingBar();
  }

  function syncPointsFromDraftRows() {
    const valid = [];
    for (const row of htDraftRows) {
      const lat = parseFloat(row.lat);
      const lng = parseFloat(row.lng);
      if (isValidLatLng(lat, lng)) {
        valid.push({ lat, lng });
      }
    }
    htPoints = valid;
    syncHtMarkersFromPoints();
    if (htPoints.length >= 2) {
      ensureHtMapLayers();
      drawPreviewLine();
    } else {
      const src = map.getSource('ht-preview-source');
      if (src) src.setData({ type: 'FeatureCollection', features: [] });
      htSaveBtn.style.display = 'none';
      htHint.textContent =
        htPoints.length === 1
          ? 'Point 1 set. Click more points on the map or enter coordinates below.'
          : 'Click any number of points on the map (minimum 2), or add coordinates below.';
    }
  }

  function renderHtPointsList() {
    if (!htPointsListEl) return;
    htPointsListEl.innerHTML = '';
    htDraftRows.forEach((row, idx) => {
      const div = document.createElement('div');
      div.className = 'ht-point-row';

      const numBadge = document.createElement('span');
      numBadge.className = 'ht-pt-num';
      numBadge.textContent = String(idx + 1);

      const latInput = document.createElement('input');
      latInput.type = 'number';
      latInput.step = 'any';
      latInput.placeholder = `P${idx + 1} Lat`;
      latInput.value = row.lat;
      latInput.addEventListener('input', () => {
        htDraftRows[idx].lat = latInput.value;
        syncPointsFromDraftRows();
      });

      const lngInput = document.createElement('input');
      lngInput.type = 'number';
      lngInput.step = 'any';
      lngInput.placeholder = `P${idx + 1} Lng`;
      lngInput.value = row.lng;
      lngInput.addEventListener('input', () => {
        htDraftRows[idx].lng = lngInput.value;
        syncPointsFromDraftRows();
      });

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'ht-pt-del';
      delBtn.title = 'Remove point';
      delBtn.textContent = '×';
      delBtn.disabled = htDraftRows.length <= 2;
      delBtn.addEventListener('click', () => {
        if (htDraftRows.length <= 2) return;
        htDraftRows.splice(idx, 1);
        renderHtPointsList();
        syncPointsFromDraftRows();
      });

      div.appendChild(numBadge);
      div.appendChild(latInput);
      div.appendChild(lngInput);
      div.appendChild(delBtn);
      htPointsListEl.appendChild(div);
    });
  }

  function updateLinesCount(){
    const n = Object.keys(savedLines).length;
    lineCountEl.textContent = n + (n === 1 ? ' line logged' : ' lines logged');
  }

  function clearHtDrawing(){
    for (const m of htMarkers) m.remove();
    htMarkers = [];
    htPoints = [];
    htDraftRows = [{ lat: '', lng: '' }, { lat: '', lng: '' }];
    htLineName.value = '';
    htSaveBtn.style.display = 'none';
    const src = map.getSource('ht-preview-source');
    if (src) src.setData({ type: 'FeatureCollection', features: [] });
    if (htPointCountEl) htPointCountEl.textContent = '0 points';
    htHint.textContent = 'Click any number of points on the map (minimum 2), or add coordinates below.';
    renderHtPointsList();
  }

  function drawPreviewLine(){
    if (!map.getSource('ht-preview-source')){
      map.addSource('ht-preview-source', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      map.addLayer({
        id: 'ht-preview-layer',
        type: 'line',
        source: 'ht-preview-source',
        paint: { 'line-color': '#B23A2E', 'line-width': 3, 'line-dasharray': [2, 1.5] }
      });
    }
    if (htPoints.length < 2) return;
    map.getSource('ht-preview-source').setData({
      type: 'FeatureCollection',
      features: [{
        type: 'Feature',
        properties: {},
        geometry: {
          type: 'LineString',
          coordinates: htPoints.map(p => [p.lng, p.lat])
        }
      }]
    });
    htSaveBtn.style.display = 'inline-block';
    htHint.textContent = `${htPoints.length} points connected — click map to keep adding points, or Save.`;
  }

  function handleHtLineClick(lngLat){
    const latStr = lngLat.lat.toFixed(5);
    const lngStr = lngLat.lng.toFixed(5);
    const emptyIdx = htDraftRows.findIndex(r => String(r.lat).trim() === '' && String(r.lng).trim() === '');
    if (emptyIdx !== -1) {
      htDraftRows[emptyIdx] = { lat: latStr, lng: lngStr };
    } else {
      htDraftRows.push({ lat: latStr, lng: lngStr });
    }
    renderHtPointsList();
    syncPointsFromDraftRows();
    if (htPointsListEl) {
      htPointsListEl.scrollTop = htPointsListEl.scrollHeight;
    }
  }

  renderHtPointsList();

  if (htAddPointBtn) {
    htAddPointBtn.addEventListener('click', () => {
      htDraftRows.push({ lat: '', lng: '' });
      renderHtPointsList();
      if (htPointsListEl) {
        htPointsListEl.scrollTop = htPointsListEl.scrollHeight;
      }
    });
  }

  if (htUndoPointBtn) {
    htUndoPointBtn.addEventListener('click', () => {
      // Find last non-empty row or pop if > 2 rows
      let lastFilled = -1;
      for (let i = htDraftRows.length - 1; i >= 0; i--) {
        if (String(htDraftRows[i].lat).trim() !== '' || String(htDraftRows[i].lng).trim() !== '') {
          lastFilled = i;
          break;
        }
      }
      if (htDraftRows.length > 2 && lastFilled === htDraftRows.length - 1) {
        htDraftRows.pop();
      } else if (lastFilled !== -1) {
        htDraftRows[lastFilled] = { lat: '', lng: '' };
      } else if (htDraftRows.length > 2) {
        htDraftRows.pop();
      }
      renderHtPointsList();
      syncPointsFromDraftRows();
    });
  }

  htLineModeBtn.addEventListener('click', function(){
    if (!htLineMode) {
      htLineMode = true;
      htLineModeBtn.classList.add('active');
      htLinePanel.classList.add('open');
      if (typeof birdStrikeMode !== 'undefined' && birdStrikeMode) setBirdStrikeMode(false);
      setPanelOpen(true);
      if (tempMarker) { tempMarker.remove(); tempMarker = null; }
      ensureHtMapLayers();
      renderHtPointsList();
      syncHtFloatingBar();
      return;
    }

    // Already in High Tension Line mode:
    // If the panel was minimized (e.g. on phone after tapping map points), re-open it WITHOUT clearing the drawn line!
    if (!isPanelOpen()) {
      setPanelOpen(true);
      return;
    }

    // If panel is already open and points exist, minimize so user can tap more points on map instead of losing their line
    if (htPoints.length > 0) {
      setPanelOpen(false);
    } else {
      exitHtLineMode();
    }
  });

  if (htPickMapBtn) {
    htPickMapBtn.addEventListener('click', () => {
      setPanelOpen(false);
    });
  }
  if (htBarUndoBtn && htUndoPointBtn) {
    htBarUndoBtn.addEventListener('click', () => htUndoPointBtn.click());
  }
  if (htBarReviewBtn) {
    htBarReviewBtn.addEventListener('click', () => setPanelOpen(true));
  }
  if (htBarCancelBtn) {
    htBarCancelBtn.addEventListener('click', () => exitHtLineMode());
  }

  htDrawBtn.addEventListener('click', function(){
    const parsed = [];
    for (let i = 0; i < htDraftRows.length; i++) {
      const r = htDraftRows[i];
      const latEmpty = String(r.lat).trim() === '';
      const lngEmpty = String(r.lng).trim() === '';
      if (latEmpty && lngEmpty) continue;
      const lat = parseFloat(r.lat);
      const lng = parseFloat(r.lng);
      if (!isValidLatLng(lat, lng)) {
        alert(`Please enter valid Latitude (-90 to 90) and Longitude (-180 to 180) for Point ${i + 1}.`);
        return;
      }
      parsed.push({ lat, lng });
    }
    if (parsed.length < 2) {
      alert('Please enter or click at least 2 valid points to draw a high tension line.');
      return;
    }
    htPoints = parsed;
    syncHtMarkersFromPoints();
    ensureHtMapLayers();
    drawPreviewLine();
    const bounds = new maplibregl.LngLatBounds(
      [parsed[0].lng, parsed[0].lat],
      [parsed[0].lng, parsed[0].lat]
    );
    parsed.forEach(p => bounds.extend([p.lng, p.lat]));
    map.fitBounds(bounds, { padding: 80, maxZoom: 15, duration: 600 });
  });

  htSaveBtn.addEventListener('click', async function(){
    if (htPoints.length < 2) {
      alert('Add at least 2 points before saving.');
      return;
    }
    if (!currentUser) {
      openAuthModal('login', 'Sign in to save this high tension line.', () => htSaveBtn.click());
      return;
    }

    const name = htLineName.value.trim();

    htSaveBtn.disabled = true;
    htSaveBtn.textContent = 'Saving…';

    try {
      const fd = new FormData();
      fd.append('name', name);
      fd.append('points', JSON.stringify(htPoints));
      fd.append('lat1', String(htPoints[0].lat));
      fd.append('lng1', String(htPoints[0].lng));
      fd.append('lat2', String(htPoints[htPoints.length - 1].lat));
      fd.append('lng2', String(htPoints[htPoints.length - 1].lng));

      const res = await fetch('/submit-line', { method: 'POST', body: fd });
      const data = await res.json();
      if (res.status === 401) {
        htSaveBtn.disabled = false;
        htSaveBtn.textContent = 'Save high tension line';
        openAuthModal('login', data.error || 'Please sign in first.');
        return;
      }
      if (!res.ok || !data.success) {
        throw new Error(data.error || ('HTTP ' + res.status));
      }

      await loadLines();
    } catch (err) {
      console.error('Save failed', err);
      alert('Could not save this line: ' + err.message);
      htSaveBtn.disabled = false;
      htSaveBtn.textContent = 'Save high tension line';
      return;
    }

    htSaveBtn.disabled = false;
    htSaveBtn.textContent = 'Save line';
    exitHtLineMode();
  });

  htCancelBtn.addEventListener('click', exitHtLineMode);

  window.deleteHtLine = async function(id){
    if (!confirm('Delete this high tension line? This cannot be undone.')) return;
    try {
      const res = await fetch('/delete-line?id=' + encodeURIComponent(id), { method: 'DELETE' });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || ('HTTP ' + res.status));
      }
    } catch (e) {
      console.error('Delete failed', e);
      alert('Could not remove this line: ' + e.message);
      return;
    }
    delete savedLines[id];
    redrawSavedLinesOnMap();
    updateLinesCount();
    const openPopup = document.querySelector('.maplibregl-popup');
    if (openPopup) openPopup.remove();
  };

  async function loadLines(){
    try {
      const res = await fetch('/lines');
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const lines = await res.json();

      const liveIds = new Set();
      for (const row of lines) {
        const id = String(row.id);
        liveIds.add(id);
        savedLines[id] = {
          name: row.name,
          lat1: row.lat1, lng1: row.lng1,
          lat2: row.lat2, lng2: row.lng2,
          points: Array.isArray(row.points) && row.points.length >= 2
            ? row.points
            : [{ lat: row.lat1, lng: row.lng1 }, { lat: row.lat2, lng: row.lng2 }],
          createdByUserId: row.created_by_user_id || null,
          createdByName: row.created_by_name || null,
          createdAt: row.created_at || null,
          loggedAt: new Date(row.created_at).getTime()
        };
      }

      for (const id of Object.keys(savedLines)) {
        if (!liveIds.has(id)) delete savedLines[id];
      }
      redrawSavedLinesOnMap();
    } catch (e) {
      console.error('Load lines failed', e);
    }
    updateLinesCount();
  }

  setInterval(() => {
    if (!document.hidden) loadLines();
  }, 300000);

  // --- KMZ CABLE NETWORK OVERLAY ---
  const kmzToggleBtn = document.getElementById('kmzToggleBtn');
  const CABLE_LINE_COLOR = '#8B0000';
  let kmzVisible = false;

  function makeTowerIconCanvas(){
    const ratio = 3;
    const size = 30;
    const canvas = document.createElement('canvas');
    canvas.width = size * ratio;
    canvas.height = size * ratio;
    const ctx = canvas.getContext('2d');
    ctx.scale(ratio, ratio);
    ctx.strokeStyle = '#7A4A16';
    ctx.fillStyle = '#7A4A16';
    ctx.lineWidth = 1.7;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(6, 27); ctx.lineTo(15, 5);
    ctx.moveTo(24, 27); ctx.lineTo(15, 5);
    ctx.moveTo(9, 21); ctx.lineTo(21, 21);
    ctx.moveTo(10.5, 16); ctx.lineTo(19.5, 16);
    ctx.moveTo(12, 11); ctx.lineTo(18, 11);
    ctx.moveTo(7.5, 8); ctx.lineTo(22.5, 8);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(7.5, 8, 1.5, 0, Math.PI * 2);
    ctx.arc(22.5, 8, 1.5, 0, Math.PI * 2);
    ctx.arc(15, 5, 1.3, 0, Math.PI * 2);
    ctx.fill();
    return canvas;
  }

  // --- CABLE LINES FROM DB ---
  let cablesLoaded = false;
  let cablesLoading = false;
  let cablesGeojson = null;
  let kmzEventsBound = false;

  function bindKmzLayerEvents() {
    if (kmzEventsBound) return;
    kmzEventsBound = true;
    map.on('click', 'kmz-lines-layer', function(e) {
      if (!e.features || !e.features.length) return;
      const f = e.features[0];
      const name  = (f.properties.name  || '').trim();
      const group = (f.properties.group || '').trim();
      new maplibregl.Popup({ offset: 8, closeButton: false })
        .setLngLat(e.lngLat)
        .setHTML(`
          <div class="pop-wrap">
            <button type="button" class="pop-close" onclick="this.closest('.maplibregl-popup').remove()" title="Close">&times;</button>
            <p class="pop-title" style="font-size:14px;">${escapeHtml(name || 'Cable line')}</p>
            ${group ? `<p class="pop-coords-inline">${escapeHtml(group)}</p>` : ''}
          </div>
        `)
        .addTo(map);
    });
    map.on('mouseenter', 'kmz-lines-layer', () => { map.getCanvas().style.cursor = 'pointer'; });
    map.on('mouseleave', 'kmz-lines-layer', () => { map.getCanvas().style.cursor = ''; });
  }

  function ensureKmzLayers(){
    if (!cablesLoaded || !cablesGeojson) return;
    if (!map.getSource('kmz-cables-source')) {
      map.addSource('kmz-cables-source', { type: 'geojson', data: cablesGeojson });
    }
    if (!map.getLayer('kmz-lines-layer')) {
      map.addLayer({
        id: 'kmz-lines-layer',
        type: 'line',
        source: 'kmz-cables-source',
        paint: { 'line-color': CABLE_LINE_COLOR, 'line-width': 2.2 }
      });
    } else {
      map.setPaintProperty('kmz-lines-layer', 'line-color', CABLE_LINE_COLOR);
      map.setPaintProperty('kmz-lines-layer', 'line-width', 2.2);
    }
    bindKmzLayerEvents();
    setKmzVisibility(kmzVisible);
  }

  function reapplyKmzLayers() {
    ensureKmzLayers();
  }

  async function loadCablesFromDB(){
    if (cablesLoaded || cablesLoading) return;
    cablesLoading = true;

    const kmzCountEl = document.getElementById('kmzCount');
    if (kmzCountEl) kmzCountEl.textContent = 'Loading cables…';

    try {
      const res = await fetch('/cables?v=osm1');
      if (!res.ok) throw new Error('HTTP ' + res.status);
      cablesGeojson = await res.json();
      cablesLoaded = true;

      ensureKmzLayers();

      if (kmzCountEl) {
        const count = Array.isArray(cablesGeojson?.features) ? cablesGeojson.features.length : 0;
        kmzCountEl.textContent = count.toLocaleString() + ' cable lines loaded';
      }
    } catch(err) {
      console.error('Failed to load cable lines:', err);
      if (kmzCountEl) kmzCountEl.textContent = 'Failed to load cables';
    } finally {
      cablesLoading = false;
    }

    setKmzVisibility(kmzVisible);
  }

  function setKmzVisibility(visible){
    const vis = visible ? 'visible' : 'none';
    if (map.getLayer('kmz-lines-layer')) map.setLayoutProperty('kmz-lines-layer', 'visibility', vis);
  }

  map.on('styledata', function(){
    if (!map.isStyleLoaded()) return;
    if (cablesLoaded && !map.getSource('kmz-cables-source')) {
      ensureKmzLayers();
    }
  });

  if (kmzToggleBtn) {
    kmzToggleBtn.addEventListener('click', async function(){
      kmzVisible = !kmzVisible;
      kmzToggleBtn.classList.toggle('active', kmzVisible);
      // Lazy-load cables from DB on first toggle
      if (kmzVisible && !cablesLoaded) {
        await loadCablesFromDB();
      } else {
        if (kmzVisible && cablesLoaded) ensureKmzLayers();
        setKmzVisibility(kmzVisible);
      }
    });
  }

  // ── LIVE FLEET (v2track AFF JSON) ────────────────────────────────────────
  const fleetToggleBtn = document.getElementById('fleetToggleBtn');
  const fleetCountEl = document.getElementById('fleetCount');
  const fleetPanel = document.getElementById('fleetPanel');
  const fleetListEl = document.getElementById('fleetList');
  const fleetRefreshBtn = document.getElementById('fleetRefreshBtn');

  const FLEET_POLL_INTERVAL_MS = 30000;
  const AIRCRAFT_GLIDE_MS = 1800;
  let fleetVisible = true;
  let fleetPollTimer = null;
  let latestFleetTrails = {};
  let followedEsn = null;
  const aircraftMarkers = {}; // esn -> { marker, el, svg, label, popup, data, lng, lat, heading, animFrame }

  map.on('dragstart', () => {
    if (followedEsn) {
      const prevRec = aircraftMarkers[followedEsn];
      followedEsn = null;
      if (prevRec && prevRec.popup.isOpen()) {
        prevRec.popup.setHTML(aircraftPopupHtml(prevRec.data));
      }
    }
  });

  function formatRelativeAge(isoTime) {
    if (!isoTime) return 'unknown';
    const diffMs = Date.now() - Date.parse(isoTime);
    if (isNaN(diffMs) || diffMs < 0) return 'just now';
    const sec = Math.floor(diffMs / 1000);
    if (sec < 60) return sec + 's ago';
    const min = Math.floor(sec / 60);
    if (min < 60) return min + 'm ago';
    const hr = Math.floor(min / 60);
    if (hr < 24) return hr + 'h ago';
    return Math.floor(hr / 24) + 'd ago';
  }

  function getAircraftStatus(ac) {
    if (ac.isHeartbeat) return { key: 'heartbeat', label: 'Heartbeat', cls: 'is-heartbeat' };
    const ageMs = Date.now() - Date.parse(ac.posTime || '');
    const spdKt = Number(ac.spd || 0);
    if (!isNaN(ageMs) && ageMs <= 5 * 60 * 1000 && spdKt > 5) {
      return { key: 'flying', label: 'Flying', cls: 'is-flying' };
    }
    if (!isNaN(ageMs) && ageMs <= 10 * 60 * 1000) return { key: 'live', label: 'Live', cls: 'is-live' };
    if (!isNaN(ageMs) && ageMs <= 60 * 60 * 1000) return { key: 'recent', label: 'Recent', cls: 'is-recent' };
    return { key: 'stale', label: 'Stale', cls: 'is-stale' };
  }

  function formatAircraftLabel(ac, status) {
    const name = ac.unitId || ac.esn;
    if (status.key === 'flying' && ac.spd != null) {
      return `${name} · ${Math.round(Number(ac.spd))} kt`;
    }
    return name;
  }

  function buildAircraftIconHtml(isHeartbeat) {
    if (isHeartbeat) {
      return `
        <svg class="aircraft-icon-svg" viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="2" stroke-linecap="round" aria-hidden="true">
          <circle cx="12" cy="12" r="2.2" fill="#ffffff" stroke="none"/>
          <path d="M8.5 8.5a5 5 0 0 0 0 7M15.5 8.5a5 5 0 0 1 0 7"/>
          <path d="M5.5 5.5a9.2 9.2 0 0 0 0 13M18.5 5.5a9.2 9.2 0 0 1 0 13"/>
        </svg>
      `;
    }
    // Top-down helicopter silhouette (nose up = 0 deg) with spinning main rotor group
    return `
      <svg class="aircraft-icon-svg" viewBox="0 0 32 32" aria-hidden="true">
        <circle class="heli-rotor-disc" cx="16" cy="12" r="10.5" />
        <path d="M11.2 8.5 V16.5 M20.8 8.5 V16.5" stroke="#ffffff" stroke-width="1.3" stroke-linecap="round" opacity="0.85"/>
        <path d="M16 4.2 C18.8 4.2 19.9 7.3 19.9 11.2 C19.9 14.4 18.4 16.9 17 17.9 L17 25.8 L19.8 27.3 L19.8 28.8 L16 27.9 L12.2 28.8 L12.2 27.3 L15 25.8 L15 17.9 C13.6 16.9 12.1 14.4 12.1 11.2 C12.1 7.3 13.2 4.2 16 4.2 Z" fill="#ffffff"/>
        <g class="heli-rotor">
          <line x1="16" y1="1.5" x2="16" y2="22.5" stroke="#ffffff" stroke-width="1.7" stroke-linecap="round"/>
          <line x1="5.5" y1="12" x2="26.5" y2="12" stroke="#ffffff" stroke-width="1.7" stroke-linecap="round"/>
          <circle cx="16" cy="12" r="2" fill="#064E3B" stroke="#ffffff" stroke-width="1"/>
        </g>
      </svg>
    `;
  }

  window.toggleFollowAircraft = function (esn) {
    followedEsn = (followedEsn === esn) ? null : esn;
    const rec = aircraftMarkers[esn];
    if (rec) {
      if (followedEsn === esn) {
        map.flyTo({ center: [rec.lng, rec.lat], zoom: Math.max(map.getZoom(), 12), duration: 700 });
      }
      if (rec.popup.isOpen()) {
        rec.popup.setHTML(aircraftPopupHtml(rec.data));
      }
    }
  };

  function aircraftPopupHtml(ac) {
    const status = getAircraftStatus(ac);
    const altM = ac.alt != null ? Math.round(Number(ac.alt)) : null;
    const altFt = altM != null ? Math.round(altM * 3.28084) : null;
    const spdKt = ac.spd != null ? Math.round(Number(ac.spd)) : null;
    const spdKmh = spdKt != null ? Math.round(spdKt * 1.852) : null;
    const cog = ac.cog != null ? Math.round(Number(ac.cog)) : null;
    const age = formatRelativeAge(ac.posTime);
    const localTime = ac.posTime ? new Date(ac.posTime).toLocaleString() : '—';
    const nearText = ac.v2NearName
      ? `${escapeHtml(ac.v2NearName)}${ac.v2NearDistance ? ` (${escapeHtml(ac.v2NearDistance)} km @ ${escapeHtml(ac.v2NearBearing || '—')}°)` : ''}`
      : '—';
    const isFollowing = followedEsn === ac.esn;

    return `
      <div class="pop-wrap">
        <button type="button" class="pop-close" onclick="this.closest('.maplibregl-popup').remove()" title="Close">✕</button>
        <p class="pop-title" style="font-size:15px; margin-bottom:2px;">
          ${escapeHtml(ac.unitId || ac.esn)}
          <span class="aircraft-status-badge ${status.key}">${status.label}</span>
        </p>
        <p class="pop-coords-inline">${Number(ac.lat).toFixed(5)}, ${Number(ac.lng).toFixed(5)} · ESN ${escapeHtml(ac.esn)}</p>
        <div class="pop-row"><span class="pop-label">Last fix</span><span class="pop-val">${escapeHtml(age)} (${escapeHtml(localTime)})</span></div>
        <div class="pop-row"><span class="pop-label">Altitude</span><span class="pop-val">${altM != null ? `${altM.toLocaleString()} m (${altFt.toLocaleString()} ft)` : '—'}</span></div>
        <div class="pop-row"><span class="pop-label">Speed</span><span class="pop-val">${spdKt != null ? `${spdKt} kt (${spdKmh} km/h)` : '—'}</span></div>
        <div class="pop-row"><span class="pop-label">Heading</span><span class="pop-val">${cog != null ? `${cog}°` : '—'}</span></div>
        ${ac.v2PilotName ? `<div class="pop-row"><span class="pop-label">Pilot</span><span class="pop-val">${escapeHtml(ac.v2PilotName)}</span></div>` : ''}
        <div class="pop-row"><span class="pop-label">Nearest</span><span class="pop-val">${nearText}</span></div>
        ${ac.v2TxMethod ? `<div class="pop-row"><span class="pop-label">Link</span><span class="pop-val">${escapeHtml(ac.v2TxMethod)}</span></div>` : ''}
        <button type="button" class="pop-follow-btn ${isFollowing ? 'following' : ''}" onclick="toggleFollowAircraft('${escapeHtml(ac.esn)}')">
          ${isFollowing ? 'Following live ✓ (click to stop)' : 'Follow aircraft on map'}
        </button>
      </div>
    `;
  }

  function ensureTrailArrowImage() {
    if (map.hasImage('aircraft-trail-arrow')) return;
    const size = 40;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Right-pointing (+X) chevron arrow so MapLibre symbol-placement:'line' aligns it along start -> end flight path
    ctx.clearRect(0, 0, size, size);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    ctx.beginPath();
    ctx.moveTo(12, 9);
    ctx.lineTo(28, 20);
    ctx.lineTo(12, 31);
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = 8.5;
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(12, 9);
    ctx.lineTo(28, 20);
    ctx.lineTo(12, 31);
    ctx.strokeStyle = '#0369A1';
    ctx.lineWidth = 4.5;
    ctx.stroke();

    const imgData = ctx.getImageData(0, 0, size, size);
    map.addImage('aircraft-trail-arrow', imgData, { pixelRatio: 2 });
  }

  function ensureAircraftTrailLayers() {
    ensureTrailArrowImage();
    if (!map.getSource('aircraft-trails-source')) {
      map.addSource('aircraft-trails-source', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] }
      });
    }
    if (!map.getLayer('aircraft-trails-layer')) {
      map.addLayer({
        id: 'aircraft-trails-layer',
        type: 'line',
        source: 'aircraft-trails-source',
        layout: {
          'line-join': 'round',
          'line-cap': 'round',
          'visibility': fleetVisible ? 'visible' : 'none'
        },
        paint: {
          'line-color': '#0284C7',
          'line-width': 3,
          'line-opacity': 0.85,
          'line-dasharray': [2, 1.5]
        }
      });
    }
    if (!map.getLayer('aircraft-trails-arrows-layer')) {
      map.addLayer({
        id: 'aircraft-trails-arrows-layer',
        type: 'symbol',
        source: 'aircraft-trails-source',
        layout: {
          'symbol-placement': 'line',
          'symbol-spacing': 55,
          'icon-image': 'aircraft-trail-arrow',
          'icon-size': ['interpolate', ['linear'], ['zoom'], 6, 0.72, 11, 0.92, 15, 1.1],
          'icon-rotation-alignment': 'map',
          'icon-pitch-alignment': 'map',
          'icon-keep-upright': false,
          'icon-allow-overlap': true,
          'icon-ignore-placement': true,
          'visibility': fleetVisible ? 'visible' : 'none'
        }
      });
    }
    redrawAircraftTrails();
  }

  function redrawAircraftTrails() {
    const src = map.getSource('aircraft-trails-source');
    if (!src) return;
    const features = Object.keys(latestFleetTrails)
      .filter(esn => Array.isArray(latestFleetTrails[esn]) && latestFleetTrails[esn].length >= 2)
      .map(esn => ({
        type: 'Feature',
        properties: { esn },
        geometry: { type: 'LineString', coordinates: latestFleetTrails[esn] }
      }));
    src.setData({ type: 'FeatureCollection', features });
  }

  function reapplyAircraftLayers() {
    ensureAircraftTrailLayers();
  }

  map.on('styledata', function () {
    if (!map.isStyleLoaded()) return;
    if (!map.hasImage('aircraft-trail-arrow') || !map.getSource('aircraft-trails-source') || !map.getLayer('aircraft-trails-arrows-layer')) {
      reapplyAircraftLayers();
    }
  });

  function animateAircraftTo(record, targetLng, targetLat, targetHeading) {
    if (record.animFrame) {
      cancelAnimationFrame(record.animFrame);
      record.animFrame = null;
    }

    const startLng = record.lng;
    const startLat = record.lat;
    const startHeading = record.heading;

    if (startLng === targetLng && startLat === targetLat && startHeading === targetHeading) {
      return;
    }

    // Shortest angular delta (-180..+180) so heading never spins the long way around
    let deltaHeading = ((targetHeading - startHeading + 540) % 360) - 180;
    const startTime = performance.now();

    function step(now) {
      const t = Math.min(1, (now - startTime) / AIRCRAFT_GLIDE_MS);
      const ease = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;

      const curLng = startLng + (targetLng - startLng) * ease;
      const curLat = startLat + (targetLat - startLat) * ease;
      const curHeading = startHeading + deltaHeading * ease;

      record.lng = curLng;
      record.lat = curLat;
      record.heading = curHeading;

      record.marker.setLngLat([curLng, curLat]);
      record.popup.setLngLat([curLng, curLat]);
      if (!record.data.isHeartbeat) {
        record.svg.style.transform = `rotate(${curHeading}deg)`;
      }
      if (followedEsn === record.data.esn) {
        map.setCenter([curLng, curLat]);
      }

      if (t < 1) {
        record.animFrame = requestAnimationFrame(step);
      } else {
        record.heading = targetHeading;
        record.animFrame = null;
      }
    }

    record.animFrame = requestAnimationFrame(step);
  }

  function upsertAircraftMarker(ac) {
    const status = getAircraftStatus(ac);
    const heading = ac.cog != null && !isNaN(Number(ac.cog)) ? Number(ac.cog) : 0;
    const existing = aircraftMarkers[ac.esn];

    if (existing) {
      existing.data = ac;
      existing.el.className = `maplibregl-marker aircraft-pin ${status.cls}`;
      existing.el.style.display = fleetVisible ? 'flex' : 'none';
      existing.el.title = `${ac.unitId || ac.esn} (${status.label})`;
      existing.label.textContent = formatAircraftLabel(ac, status);
      animateAircraftTo(existing, Number(ac.lng), Number(ac.lat), heading);
      if (existing.popup.isOpen()) {
        existing.popup.setHTML(aircraftPopupHtml(ac));
      }
      return;
    }

    const el = document.createElement('div');
    el.className = `maplibregl-marker aircraft-pin ${status.cls}`;
    el.style.display = fleetVisible ? 'flex' : 'none';
    el.title = `${ac.unitId || ac.esn} (${status.label})`;
    el.innerHTML = `
      <div class="aircraft-pin-inner">
        ${buildAircraftIconHtml(ac.isHeartbeat)}
      </div>
      <span class="aircraft-label">${escapeHtml(formatAircraftLabel(ac, status))}</span>
    `;

    const svg = el.querySelector('.aircraft-icon-svg');
    const label = el.querySelector('.aircraft-label');
    if (!ac.isHeartbeat) {
      svg.style.transform = `rotate(${heading}deg)`;
    }

    const popup = new maplibregl.Popup({
      offset: 22,
      closeButton: false,
      maxWidth: '300px'
    }).setLngLat([ac.lng, ac.lat]);

    const marker = new maplibregl.Marker({ element: el, anchor: 'center' })
      .setLngLat([ac.lng, ac.lat])
      .addTo(map);

    const record = {
      marker,
      el,
      svg,
      label,
      popup,
      data: ac,
      lng: Number(ac.lng),
      lat: Number(ac.lat),
      heading,
      animFrame: null
    };
    aircraftMarkers[ac.esn] = record;

    el.addEventListener('click', (e) => {
      e.stopPropagation();
      if (activePinnedPopup && activePinnedPopup !== popup) {
        activePinnedPopup.remove();
      }
      if (popup.isOpen()) {
        popup.remove();
        if (activePinnedPopup === popup) activePinnedPopup = null;
      } else {
        activePinnedPopup = popup;
        popup.setHTML(aircraftPopupHtml(record.data));
        popup.addTo(map);
      }
    });

    popup.on('close', () => {
      if (activePinnedPopup === popup) activePinnedPopup = null;
    });
  }

  function renderFleetList(payload) {
    if (!fleetListEl) return;

    if (payload && payload.configured === false) {
      fleetListEl.innerHTML = `<span class="fleet-empty">Configure <code>V2TRACK_USER</code> and <code>V2TRACK_PW</code> secrets in Cloudflare Pages to stream live helicopters.</span>`;
      if (fleetCountEl) fleetCountEl.textContent = 'Fleet not configured';
      return;
    }

    const list = (payload && Array.isArray(payload.aircraft)) ? payload.aircraft : [];
    if (fleetCountEl) {
      fleetCountEl.textContent = list.length === 1 ? '1 unit tracked' : `${list.length} units tracked`;
    }

    if (list.length === 0) {
      fleetListEl.innerHTML = '<span class="fleet-empty">No recent v2track positions yet.</span>';
      return;
    }

    fleetListEl.innerHTML = '';
    for (const ac of list) {
      const status = getAircraftStatus(ac);
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'fleet-chip';
      const spdText = ac.spd != null ? `${Math.round(Number(ac.spd))} kt` : '';
      const altText = ac.alt != null ? `${Math.round(Number(ac.alt))} m` : '';
      const metaParts = [spdText, altText, formatRelativeAge(ac.posTime)].filter(Boolean);
      chip.innerHTML = `
        <span class="fleet-chip-dot ${status.key}"></span>
        <span class="fleet-chip-name">${escapeHtml(ac.unitId || ac.esn)}</span>
        <span class="fleet-chip-meta">${escapeHtml(metaParts.join(' · '))}</span>
      `;
      chip.addEventListener('click', () => {
        if (!fleetVisible) setFleetVisibility(true);
        map.flyTo({ center: [ac.lng, ac.lat], zoom: Math.max(map.getZoom(), 12), duration: 1000 });
        const rec = aircraftMarkers[ac.esn];
        if (rec) {
          if (activePinnedPopup && activePinnedPopup !== rec.popup) {
            activePinnedPopup.remove();
          }
          activePinnedPopup = rec.popup;
          rec.popup.setHTML(aircraftPopupHtml(rec.data));
          rec.popup.addTo(map);
        }
      });
      fleetListEl.appendChild(chip);
    }
  }

  function clearFleetMarkers() {
    if (fleetPollTimer) {
      clearInterval(fleetPollTimer);
      fleetPollTimer = null;
    }
    followedEsn = null;
    latestFleetTrails = {};
    for (const esn of Object.keys(aircraftMarkers)) {
      if (aircraftMarkers[esn].animFrame) cancelAnimationFrame(aircraftMarkers[esn].animFrame);
      if (aircraftMarkers[esn].popup.isOpen()) aircraftMarkers[esn].popup.remove();
      aircraftMarkers[esn].marker.remove();
      delete aircraftMarkers[esn];
    }
    const src = map.getSource('aircraft-trails-source');
    if (src) src.setData({ type: 'FeatureCollection', features: [] });
  }

  function renderFleetLockedState() {
    if (!fleetListEl) return;
    if (fleetRefreshBtn) fleetRefreshBtn.style.display = 'none';
    if (fleetToggleBtn) fleetToggleBtn.classList.remove('active');

    if (!currentUser) {
      if (fleetCountEl) fleetCountEl.textContent = 'Fleet locked (login required)';
      fleetListEl.innerHTML = `
        <div class="fleet-lock-card">
          <span>🔒 Sign in to request or view the live aircraft fleet.</span>
          <button type="button" class="fleet-lock-btn" id="fleetSignInBtn">Sign In</button>
        </div>
      `;
      const btn = document.getElementById('fleetSignInBtn');
      if (btn) {
        btn.addEventListener('click', () => openAuthModal('login', 'Sign in to access the Live Aircraft Fleet.'));
      }
      return;
    }

    if (!canViewFleet()) {
      if (fleetCountEl) fleetCountEl.textContent = 'Fleet locked (approval required)';
      if (currentUser.fleet_requested) {
        fleetListEl.innerHTML = `
          <div class="fleet-lock-card">
            <span>⏳ Fleet access requested. Waiting for the Authorizer to approve your account.</span>
          </div>
        `;
      } else {
        fleetListEl.innerHTML = `
          <div class="fleet-lock-card">
            <span>🔒 Authorizer approval is required to view live aircraft positions.</span>
            <button type="button" class="fleet-lock-btn" id="requestFleetAccessBtn">Request Access</button>
          </div>
        `;
        const btn = document.getElementById('requestFleetAccessBtn');
        if (btn) {
          btn.addEventListener('click', requestFleetAccess);
        }
      }
    }
  }

  async function requestFleetAccess() {
    try {
      const res = await fetch('/auth/request-fleet', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Request failed');
      if (data.user) currentUser = data.user;
      renderFleetLockedState();
    } catch (err) {
      alert('Could not request access: ' + err.message);
    }
  }

  function refreshFleetAccessState() {
    if (canViewFleet()) {
      if (fleetToggleBtn) fleetToggleBtn.style.display = 'inline-flex';
      if (fleetRefreshBtn) fleetRefreshBtn.style.display = 'inline-block';
      setFleetVisibility(fleetVisible);
      startFleetPolling();
    } else {
      clearFleetMarkers();
      if (fleetToggleBtn) {
        fleetToggleBtn.style.display = 'none';
        fleetToggleBtn.classList.remove('active');
      }
      if (fleetPanel) fleetPanel.classList.remove('hidden');
      renderFleetLockedState();
    }
  }

  function setFleetVisibility(visible) {
    if (!canViewFleet()) {
      fleetVisible = false;
      if (fleetToggleBtn) fleetToggleBtn.classList.remove('active');
      if (fleetPanel) fleetPanel.classList.remove('hidden');
      renderFleetLockedState();
      return;
    }
    fleetVisible = visible;
    if (fleetToggleBtn) fleetToggleBtn.classList.toggle('active', visible);
    if (fleetPanel) fleetPanel.classList.toggle('hidden', !visible);

    for (const esn of Object.keys(aircraftMarkers)) {
      const rec = aircraftMarkers[esn];
      rec.el.style.display = visible ? 'flex' : 'none';
      if (!visible && rec.popup.isOpen()) rec.popup.remove();
    }
    const trailVis = visible ? 'visible' : 'none';
    if (map.getLayer('aircraft-trails-layer')) {
      map.setLayoutProperty('aircraft-trails-layer', 'visibility', trailVis);
    }
    if (map.getLayer('aircraft-trails-arrows-layer')) {
      map.setLayoutProperty('aircraft-trails-arrows-layer', 'visibility', trailVis);
    }
  }

  async function loadLiveFleet(force = false) {
    if (!canViewFleet()) {
      clearFleetMarkers();
      renderFleetLockedState();
      return;
    }
    try {
      const res = await fetch(force ? '/aircraft?force=1' : '/aircraft');
      if (res.status === 401 || res.status === 403) {
        clearFleetMarkers();
        await fetchAuthMe();
        return;
      }
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const payload = await res.json();

      latestFleetTrails = (payload && payload.trails) ? payload.trails : {};
      ensureAircraftTrailLayers();

      const activeEsns = new Set();
      if (payload && Array.isArray(payload.aircraft)) {
        for (const ac of payload.aircraft) {
          activeEsns.add(ac.esn);
          upsertAircraftMarker(ac);
        }
      }
      for (const esn of Object.keys(aircraftMarkers)) {
        if (!activeEsns.has(esn)) {
          if (aircraftMarkers[esn].animFrame) cancelAnimationFrame(aircraftMarkers[esn].animFrame);
          if (aircraftMarkers[esn].popup.isOpen()) aircraftMarkers[esn].popup.remove();
          aircraftMarkers[esn].marker.remove();
          delete aircraftMarkers[esn];
        }
      }

      renderFleetList(payload);
    } catch (err) {
      console.error('Failed to load live fleet:', err);
      if (fleetCountEl) fleetCountEl.textContent = 'Fleet offline';
    }
  }

  function startFleetPolling() {
    if (!canViewFleet()) return;
    loadLiveFleet();
    if (fleetPollTimer) clearInterval(fleetPollTimer);
    fleetPollTimer = setInterval(() => {
      if (fleetVisible && !document.hidden && canViewFleet()) {
        loadLiveFleet();
      }
    }, FLEET_POLL_INTERVAL_MS);
  }

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && fleetVisible && canViewFleet()) {
      loadLiveFleet();
    }
  });

  if (fleetToggleBtn) {
    fleetToggleBtn.addEventListener('click', () => {
      setPanelOpen(true);
      if (!currentUser) {
        openAuthModal('login', 'Sign in to view the Live Aircraft Fleet (Approver permission required).');
        return;
      }
      if (!canViewFleet()) {
        if (fleetPanel) fleetPanel.classList.remove('hidden');
        renderFleetLockedState();
        return;
      }
      setFleetVisibility(!fleetVisible);
      if (fleetVisible) loadLiveFleet();
    });
  }

  if (fleetRefreshBtn) {
    fleetRefreshBtn.addEventListener('click', () => {
      if (canViewFleet()) loadLiveFleet(true);
    });
  }

  // --- AUTH & FORGOT PASSWORD HANDLERS ---
  const searchFocusBtn = document.getElementById('searchFocusBtn');
  if (searchFocusBtn) {
    searchFocusBtn.addEventListener('click', () => {
      placeSearchInput.focus();
      setPanelOpen(true);
    });
  }

  if (authBtn) {
    authBtn.addEventListener('click', () => {
      if (!currentUser) {
        openAuthModal('login');
      } else {
        openAccountModal();
      }
    });
  }

  function openAccountModal() {
    if (!currentUser) return;
    const fleetStatus = currentUser.role === 'authorizer'
      ? 'Approved (Active Approver)'
      : currentUser.fleet_access
        ? 'Approved'
        : currentUser.fleet_requested
          ? 'Pending Approver permission'
          : 'Not approved';
    accountDetails.innerHTML = `
      <div class="account-row"><span class="account-row-label">Name</span><span>${escapeHtml(currentUser.name)}</span></div>
      <div class="account-row"><span class="account-row-label">Email</span><span>${escapeHtml(currentUser.email)}</span></div>
      <div class="account-row"><span class="account-row-label">Role</span><span>${currentUser.role === 'authorizer' ? 'Fleet Approver' : 'Pilot / User'}</span></div>
      <div class="account-row"><span class="account-row-label">Live Fleet</span><span>${escapeHtml(fleetStatus)}</span></div>
      ${currentUser.role === 'authorizer' ? `<a href="/fleet" class="btn btn-primary" style="text-align:center;text-decoration:none;margin-top:6px;">Open /fleet Approver Console</a>` : ''}
      ${!canViewFleet() && !currentUser.fleet_requested ? `<button type="button" class="btn btn-primary" id="acctReqFleetBtn" style="margin-top:6px;">Request Live Fleet Access</button>` : ''}
    `;
    const reqBtn = document.getElementById('acctReqFleetBtn');
    if (reqBtn) {
      reqBtn.addEventListener('click', async () => {
        await requestFleetAccess();
        openAccountModal();
      });
    }
    accountOverlay.classList.add('open');
  }

  document.getElementById('authModalCloseX').addEventListener('click', closeAuthModal);
  document.getElementById('authCancelBtn1').addEventListener('click', closeAuthModal);
  document.getElementById('authCancelBtn2').addEventListener('click', closeAuthModal);
  document.getElementById('showRegisterBtn').addEventListener('click', () => { clearAuthFeedback(); showAuthView('register'); });
  document.getElementById('showLoginBtn1').addEventListener('click', () => { clearAuthFeedback(); showAuthView('login'); });
  document.getElementById('showLoginBtn2').addEventListener('click', () => { clearAuthFeedback(); showAuthView('login'); });
  document.getElementById('showForgotBtn').addEventListener('click', () => {
    clearAuthFeedback();
    document.getElementById('forgotStep2').style.display = 'none';
    showAuthView('forgot');
  });

  document.getElementById('loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    clearAuthFeedback();
    const btn = document.getElementById('loginSubmitBtn');
    btn.disabled = true;
    btn.textContent = 'Signing in…';
    try {
      const res = await fetch('/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: document.getElementById('loginEmail').value.trim(),
          password: document.getElementById('loginPassword').value
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Sign in failed');

      const nextAction = pendingActionAfterLogin;
      closeAuthModal();
      document.getElementById('loginForm').reset();
      await fetchAuthMe();
      if (nextAction) nextAction();
    } catch (err) {
      authError.textContent = err.message;
      authError.style.display = 'block';
    } finally {
      btn.disabled = false;
      btn.textContent = 'Sign In';
    }
  });

  document.getElementById('registerForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    clearAuthFeedback();
    const btn = document.getElementById('registerSubmitBtn');
    btn.disabled = true;
    btn.textContent = 'Creating…';
    try {
      const res = await fetch('/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: document.getElementById('regName').value.trim(),
          email: document.getElementById('regEmail').value.trim(),
          password: document.getElementById('regPassword').value,
          security_question: document.getElementById('regSecQuestion').value.trim(),
          security_answer: document.getElementById('regSecAnswer').value.trim()
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Registration failed');

      const nextAction = pendingActionAfterLogin;
      closeAuthModal();
      document.getElementById('registerForm').reset();
      await fetchAuthMe();
      if (nextAction) nextAction();
    } catch (err) {
      authError.textContent = err.message;
      authError.style.display = 'block';
    } finally {
      btn.disabled = false;
      btn.textContent = 'Create Account';
    }
  });

  document.getElementById('forgotLookupBtn').addEventListener('click', async () => {
    clearAuthFeedback();
    const email = document.getElementById('forgotEmail').value.trim();
    if (!email) {
      setForgotInlineStatus('Enter your account email first.', 'err');
      return;
    }
    const lookupBtn = document.getElementById('forgotLookupBtn');
    lookupBtn.disabled = true;
    lookupBtn.textContent = 'Checking…';
    try {
      const res = await fetch('/auth/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'lookup', email })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Lookup failed');

      document.getElementById('forgotStep2').style.display = 'block';
      const qBox = document.getElementById('forgotQuestionBox');
      if (data.hasSecurityQuestion && data.securityQuestion) {
        document.getElementById('forgotQuestionText').textContent = data.securityQuestion;
        qBox.style.display = 'block';
      } else {
        qBox.style.display = 'none';
      }
      setForgotInlineStatus(
        data.canEmailReset
          ? 'Account found. Click "Send 6-digit Reset Code" to receive a code in your Gmail, or answer your security question.'
          : 'Account found. Click "Send 6-digit Reset Code" (or answer your security question if set).',
        'info'
      );
    } catch (err) {
      setForgotInlineStatus(err.message, 'err');
    } finally {
      lookupBtn.disabled = false;
      lookupBtn.textContent = 'Continue';
    }
  });

  document.getElementById('forgotResetByQuestionBtn').addEventListener('click', async () => {
    clearAuthFeedback();
    try {
      const res = await fetch('/auth/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'verify-question',
          email: document.getElementById('forgotEmail').value.trim(),
          security_answer: document.getElementById('forgotSecAnswer').value.trim(),
          new_password: document.getElementById('forgotNewPassQ').value
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Reset failed');
      authSuccess.textContent = data.message || 'Password updated!';
      authSuccess.style.display = 'block';
      showAuthView('login');
    } catch (err) {
      setForgotInlineStatus(err.message, 'err');
    }
  });

  document.getElementById('forgotRequestCodeBtn').addEventListener('click', async () => {
    clearAuthFeedback();
    const email = document.getElementById('forgotEmail').value.trim();
    if (!email) {
      setForgotInlineStatus('Enter your account email first.', 'err');
      return;
    }
    const reqBtn = document.getElementById('forgotRequestCodeBtn');
    reqBtn.disabled = true;
    reqBtn.textContent = 'Sending 6-digit code…';
    try {
      const res = await fetch('/auth/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'request-reset',
          email
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not send reset code');
      setForgotInlineStatus(
        data.message || 'Reset request submitted.',
        data.emailed ? 'ok' : 'info'
      );
    } catch (err) {
      setForgotInlineStatus(err.message, 'err');
    } finally {
      reqBtn.disabled = false;
      reqBtn.textContent = 'Send 6-digit Reset Code';
    }
  });

  document.getElementById('forgotResetByCodeBtn').addEventListener('click', async () => {
    clearAuthFeedback();
    try {
      const res = await fetch('/auth/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'reset-with-code',
          email: document.getElementById('forgotEmail').value.trim(),
          reset_code: document.getElementById('forgotResetCode').value.trim(),
          new_password: document.getElementById('forgotNewPassCode').value
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Reset failed');
      authSuccess.textContent = data.message || 'Password updated!';
      authSuccess.style.display = 'block';
      showAuthView('login');
    } catch (err) {
      setForgotInlineStatus(err.message, 'err');
    }
  });

  document.getElementById('accountCloseX').addEventListener('click', () => accountOverlay.classList.remove('open'));
  document.getElementById('accountCloseBtn').addEventListener('click', () => accountOverlay.classList.remove('open'));
  document.getElementById('logoutBtn').addEventListener('click', async () => {
    await fetch('/auth/logout', { method: 'POST' });
    accountOverlay.classList.remove('open');
    await fetchAuthMe();
  });

  // --- MAPLOCATE ASSISTANT CHAT ---
  const assistantToggleBtn = document.getElementById('assistantToggleBtn');
  const assistantDrawer = document.getElementById('assistantDrawer');
  const assistantCloseBtn = document.getElementById('assistantCloseBtn');
  const assistantMessages = document.getElementById('assistantMessages');
  const assistantForm = document.getElementById('assistantForm');
  const assistantInput = document.getElementById('assistantInput');
  let assistantInitialized = false;

  function addAssistantBubble(text, sender = 'bot', actions = []) {
    if (!assistantMessages) return;
    const div = document.createElement('div');
    div.className = `asst-msg ${sender}`;
    div.textContent = text;

    if (sender === 'bot' && Array.isArray(actions) && actions.length > 0) {
      const wrap = document.createElement('div');
      actions.forEach((act) => {
        if (act.href) {
          const a = document.createElement('a');
          a.className = 'asst-action-link';
          a.href = act.href;
          a.textContent = act.label;
          wrap.appendChild(a);
        } else if (typeof act.onClick === 'function') {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'asst-action-link';
          b.textContent = act.label;
          b.addEventListener('click', act.onClick);
          wrap.appendChild(b);
        }
      });
      div.appendChild(wrap);
    }

    assistantMessages.appendChild(div);
    assistantMessages.scrollTop = assistantMessages.scrollHeight;
  }

  // --- BIRD STRIKE LOGGING & MARKERS ---
  let birdStrikeMode = false;
  const birdStrikeMarkers = {};
  let birdStrikesList = [];

  const birdStrikeModeBtn = document.getElementById('birdStrikeModeBtn');
  const birdStrikePanel = document.getElementById('birdStrikePanel');
  const birdPanelDoneBtn = document.getElementById('birdPanelDoneBtn');
  const birdStrikeListEl = document.getElementById('birdStrikeList');
  const birdCountEl = document.getElementById('birdCount');
  const birdOverlay = document.getElementById('birdOverlay');
  const birdForm = document.getElementById('birdForm');
  const birdCoordsLine = document.getElementById('birdCoordsLine');

  function setBirdStrikeMode(active) {
    birdStrikeMode = active;
    if (birdStrikeModeBtn) birdStrikeModeBtn.classList.toggle('active', active);
    if (birdStrikePanel) birdStrikePanel.classList.toggle('open', active);
    if (active) {
      if (htLineMode) exitHtLineMode();
      setPanelOpen(true);
    }
  }

  if (birdStrikeModeBtn) {
    birdStrikeModeBtn.addEventListener('click', () => {
      setBirdStrikeMode(!birdStrikeMode);
    });
  }
  if (birdPanelDoneBtn) {
    birdPanelDoneBtn.addEventListener('click', () => setBirdStrikeMode(false));
  }

  window.openBirdStrikeForm = function() {
    if (!pendingLatLng) return;
    if (!currentUser) {
      openAuthModal('login', 'Sign in to log a bird strike.', () => openBirdStrikeForm());
      return;
    }
    birdCoordsLine.textContent = pendingLatLng.lat.toFixed(5) + ', ' + pendingLatLng.lng.toFixed(5);
    document.getElementById('birdTitle').value = '';
    document.getElementById('birdLocation').value = '';
    document.getElementById('birdAltitude').value = '';
    document.getElementById('birdCountInput').value = '';
    document.getElementById('birdType').value = '';
    document.getElementById('birdDescription').value = '';
    birdOverlay.classList.add('open');
  };

  function closeBirdForm() {
    birdOverlay.classList.remove('open');
    if (tempMarker) { tempMarker.remove(); tempMarker = null; }
    pendingLatLng = null;
  }
  document.getElementById('birdCancelBtn').addEventListener('click', closeBirdForm);
  document.getElementById('birdModalCloseX').addEventListener('click', closeBirdForm);

  function birdPopupHtml(strike) {
    const canDelete = Boolean(
      currentUser &&
      strike.created_by_user_id &&
      Number(currentUser.id) === Number(strike.created_by_user_id)
    );
    const title = strike.title || 'Bird Strike';
    return `
      <div class="pop-wrap">
        <button type="button" class="pop-close" onclick="this.closest('.maplibregl-popup').remove()" title="Close">✕</button>
        <p class="pop-title">🦅 ${escapeHtml(title)}</p>
        <p class="pop-pic">${strike.location_name ? escapeHtml(strike.location_name) + ' · ' : ''}${strike.created_by_name ? `Logged by ${escapeHtml(strike.created_by_name)}` : ''}</p>
        <p class="pop-meta-time"><strong>Entered:</strong> ${escapeHtml(formatDateTime(strike.created_at))}</p>
        ${strike.bird_type ? `<div class="pop-row"><span class="pop-label">Bird type</span><span class="pop-val">${escapeHtml(strike.bird_type)}</span></div>` : ''}
        ${strike.bird_count ? `<div class="pop-row"><span class="pop-label">Count</span><span class="pop-val">${escapeHtml(strike.bird_count)}</span></div>` : ''}
        ${strike.altitude ? `<div class="pop-row"><span class="pop-label">Altitude</span><span class="pop-val">${escapeHtml(strike.altitude)}</span></div>` : ''}
        ${strike.description ? `<p class="pop-notes" style="margin-top:6px;">${escapeHtml(strike.description)}</p>` : ''}
        <p class="pop-coords">${Number(strike.lat).toFixed(4)}, ${Number(strike.lng).toFixed(4)}</p>
        ${canDelete ? `
          <div class="pop-actions" style="margin-bottom:0;">
            <button type="button" class="pop-btn pop-btn-del" onclick="deleteBirdStrike('${strike.id}')">🗑️ Delete</button>
          </div>
        ` : ''}
      </div>
    `;
  }

  function addBirdStrikeMarker(strike) {
    const id = String(strike.id);
    const el = document.createElement('div');
    el.className = 'bird-pin';
    el.title = strike.title || 'Bird Strike';
    el.innerHTML = `
      <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d="M21 5c-1.5 1-3.4 1.3-5.2 1.1-1.3-.1-2.6.4-3.5 1.3L9.8 10 4 8.5l2.5 3.6-3 1.4 3.4 1.1L5.2 18l4.5-2.1c1.8-.8 3.8-1 5.7-.4 2.1.7 4.4-.2 5.4-2.1-.9.3-1.9.2-2.7-.3 1.6-.6 2.8-2.1 2.9-3.9-.8.4-1.7.5-2.5.3 1.3-.9 2.2-2.4 2.5-4.5z"/>
      </svg>
    `;

    const popup = new maplibregl.Popup({ offset: 14, closeButton: false, maxWidth: '300px' })
      .setLngLat([strike.lng, strike.lat])
      .setHTML(birdPopupHtml(strike));

    const marker = new maplibregl.Marker({ element: el, anchor: 'center' })
      .setLngLat([strike.lng, strike.lat])
      .addTo(map);

    el.addEventListener('click', (e) => {
      e.stopPropagation();
      if (activePinnedPopup && activePinnedPopup !== popup) {
        activePinnedPopup.remove();
      }
      if (popup.isOpen()) {
        popup.remove();
        if (activePinnedPopup === popup) activePinnedPopup = null;
      } else {
        activePinnedPopup = popup;
        popup.setHTML(birdPopupHtml(marker._strikeData));
        popup.addTo(map);
      }
    });

    popup.on('close', () => {
      if (activePinnedPopup === popup) activePinnedPopup = null;
    });

    marker._popup = popup;
    marker._strikeData = strike;
    birdStrikeMarkers[id] = marker;
  }

  function renderBirdStrikeList() {
    if (birdCountEl) {
      const n = birdStrikesList.length;
      birdCountEl.textContent = n + (n === 1 ? ' bird strike' : ' bird strikes');
    }
    if (!birdStrikeListEl) return;
    if (birdStrikesList.length === 0) {
      birdStrikeListEl.innerHTML = '<span class="fleet-empty">No bird strikes logged yet.</span>';
      return;
    }
    birdStrikeListEl.innerHTML = '';
    birdStrikesList.slice(0, 20).forEach((s) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'bird-chip-item';
      const label = s.title || s.location_name || 'Bird Strike';
      const meta = [s.bird_type, s.bird_count ? `${s.bird_count} birds` : '', s.altitude].filter(Boolean).join(' · ') || formatDateTime(s.created_at);
      btn.innerHTML = `<span class="bird-chip-title">🦅 ${escapeHtml(label)}</span><span class="bird-chip-meta">${escapeHtml(meta)}</span>`;
      btn.addEventListener('click', () => {
        if (window.innerWidth <= MOBILE_BREAKPOINT) setPanelOpen(false);
        map.flyTo({ center: [s.lng, s.lat], zoom: Math.max(map.getZoom(), 13), duration: 700 });
        const bm = birdStrikeMarkers[String(s.id)];
        if (bm) {
          if (activePinnedPopup && activePinnedPopup !== bm._popup) activePinnedPopup.remove();
          activePinnedPopup = bm._popup;
          bm._popup.setHTML(birdPopupHtml(bm._strikeData));
          bm._popup.addTo(map);
        }
      });
      birdStrikeListEl.appendChild(btn);
    });
  }

  window.deleteBirdStrike = async function(id) {
    if (!confirm('Delete this bird strike entry? This cannot be undone.')) return;
    try {
      const res = await fetch('/delete-bird-strike?id=' + encodeURIComponent(id), { method: 'DELETE' });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || ('HTTP ' + res.status));
      }
      if (birdStrikeMarkers[id]) {
        if (birdStrikeMarkers[id]._popup) birdStrikeMarkers[id]._popup.remove();
        birdStrikeMarkers[id].remove();
        delete birdStrikeMarkers[id];
      }
      birdStrikesList = birdStrikesList.filter((s) => String(s.id) !== String(id));
      renderBirdStrikeList();
    } catch (e) {
      alert('Could not delete bird strike: ' + e.message);
    }
  };

  async function loadBirdStrikes() {
    try {
      const res = await fetch('/bird-strikes');
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const rows = await res.json();
      birdStrikesList = Array.isArray(rows) ? rows : [];

      const liveIds = new Set();
      for (const s of birdStrikesList) {
        const id = String(s.id);
        liveIds.add(id);
        const existing = birdStrikeMarkers[id];
        if (existing) {
          existing._strikeData = s;
          if (existing._popup) existing._popup.setHTML(birdPopupHtml(s));
        } else {
          addBirdStrikeMarker(s);
        }
      }
      for (const id of Object.keys(birdStrikeMarkers)) {
        if (!liveIds.has(id)) {
          if (birdStrikeMarkers[id]._popup) birdStrikeMarkers[id]._popup.remove();
          birdStrikeMarkers[id].remove();
          delete birdStrikeMarkers[id];
        }
      }
      renderBirdStrikeList();
    } catch (e) {
      console.error('Failed to load bird strikes:', e);
    }
  }

  birdForm.addEventListener('submit', async function(e) {
    e.preventDefault();
    if (!pendingLatLng) return;

    const btn = document.getElementById('birdSubmitBtn');
    btn.disabled = true;
    btn.textContent = 'Saving…';

    try {
      const res = await fetch('/submit-bird-strike', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: document.getElementById('birdTitle').value.trim(),
          location_name: document.getElementById('birdLocation').value.trim(),
          lat: pendingLatLng.lat,
          lng: pendingLatLng.lng,
          altitude: document.getElementById('birdAltitude').value.trim(),
          bird_type: document.getElementById('birdType').value.trim(),
          bird_count: document.getElementById('birdCountInput').value.trim(),
          description: document.getElementById('birdDescription').value.trim()
        })
      });
      const data = await res.json();
      if (res.status === 401) {
        btn.disabled = false;
        btn.textContent = 'Save bird strike';
        openAuthModal('login', data.error || 'Please sign in first.');
        return;
      }
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Could not save bird strike');
      }
      await loadBirdStrikes();
      closeBirdForm();
    } catch (err) {
      alert('Failed to save bird strike: ' + err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Save bird strike';
    }
  });

  setInterval(() => {
    if (!document.hidden) loadBirdStrikes();
  }, 300000);

  function getAssistantReply(queryRaw) {
    const q = String(queryRaw || '').toLowerCase();

    if (q.includes('bird') || q.includes('strike') || q.includes('delete') || q.includes('remove')) {
      return {
        text:
          'Bird strikes & deleting entries:\n' +
          '1. Tap the "🦅 Bird strike" chip (or tap anywhere on the map and click "🦅 Bird strike").\n' +
          '2. Fill any optional details (title, location, altitude, bird type, count, description) and Save.\n' +
          '3. To delete a hazard or bird strike you logged, open its pin and click "🗑️ Delete".',
        actions: [{ label: 'Toggle Bird strike mode', onClick: () => setBirdStrikeMode(!birdStrikeMode) }]
      };
    }

    if (q.includes('fleet') || q.includes('aircraft') || q.includes('helicopter') || q.includes('approv')) {
      return {
        text:
          'Live Aircraft Fleet is protected:\n' +
          '1. Sign in (with Google or Email).\n' +
          '2. Open "Live fleet" and click "Request Access".\n' +
          '3. The Fleet Approver approves your account in /fleet, after which helicopters and flight trails appear live.',
        actions: [
          ...(currentUser ? [] : [{ label: 'Sign in now', onClick: () => openAuthModal('login') }]),
          { label: 'Open /fleet console', href: '/fleet' }
        ]
      };
    }

    if (q.includes('update') || q.includes('edit') || q.includes('history') || q.includes('previous')) {
      return {
        text:
          'To update an existing hazard:\n' +
          '1. Click any hazard pin on the map.\n' +
          '2. Click "✏️ Update" inside its popup (sign in if prompted).\n' +
          '3. Save your changes — both the initial entry and your new update with timestamps remain visible in the hazard popup and in View Log.',
        actions: [{ label: 'View Log Table', href: 'log.html' }]
      };
    }

    if (q.includes('hazard') || q.includes('log') || q.includes('point') || q.includes('pin') || q.includes('risk')) {
      return {
        text:
          'To log a new hazard point:\n' +
          '1. Sign in (with Google or Email).\n' +
          '2. Tap anywhere on the map (or use Search / Locate Me) and click "Log this point".\n' +
          '3. Fill Sector, PIC, the 5 risk levels, remarks, and optional photo, then Save. Entry time is logged automatically.'
      };
    }

    if (q.includes('line') || q.includes('tension') || q.includes('ht') || q.includes('wire') || q.includes('cable')) {
      return {
        text:
          'To log a High Tension Line with any number of points:\n' +
          '1. Click the "⚡ High tension line" chip below the search bar.\n' +
          '2. Click as many points on the map as you need (2, 3, 5, 10+...) or use "+ Add point" to type coordinates.\n' +
          '3. Enter a line name and click "Save line" (requires sign in).',
        actions: [{ label: 'Toggle HT line tool', onClick: () => htLineModeBtn && htLineModeBtn.click() }]
      };
    }

    if (q.includes('password') || q.includes('forgot') || q.includes('reset') || q.includes('code') || q.includes('gmail')) {
      return {
        text:
          'To reset a forgotten password:\n' +
          '1. Open Sign in → click "Forgot password?".\n' +
          '2. Enter your email and click "Continue".\n' +
          '3. Click "Send 6-digit Reset Code" to receive a code in Gmail (or answer your security question), then enter the code and your new password.',
        actions: [{ label: 'Open Forgot Password', onClick: () => { openAuthModal('forgot'); } }]
      };
    }

    if (q.includes('google') || q.includes('sign in') || q.includes('login') || q.includes('account')) {
      return {
        text:
          'Click "Sign in" at the top-right to continue with Google or sign in with your email and password. You can view hazard logs, live cameras, and cables even without signing in.',
        actions: currentUser ? [] : [{ label: 'Open Sign In', onClick: () => openAuthModal('login') }]
      };
    }

    if (q.includes('locate') || q.includes('gps') || q.includes('camera') || q.includes('youtube') || q.includes('3d') || q.includes('satellite')) {
      return {
        text:
          'Map controls:\n' +
          '• My Location (bottom-right crosshair icon): centers on your live GPS position.\n' +
          '• Red camera pins: tap to preview and open Live YouTube feeds.\n' +
          '• Top-right toggles: switch 2D/3D, Satellite/Map, or reset North.'
      };
    }

    return {
      text:
        'Here is what I can help you with:\n' +
        '• Sign in / Continue with Google / Forgot Password\n' +
        '• Requesting Live Aircraft Fleet access & /fleet approver console\n' +
        '• Logging a hazard point & updating existing hazards (keeps both logs)\n' +
        '• Drawing multi-point High Tension Lines & using Locate Me\n\n' +
        'Tap one of the quick chips below or ask a specific question!'
    };
  }

  function handleAssistantQuery(text) {
    const trimmed = String(text || '').trim();
    if (!trimmed) return;
    addAssistantBubble(trimmed, 'user');
    const reply = getAssistantReply(trimmed);
    addAssistantBubble(reply.text, 'bot', reply.actions);
  }

  if (assistantToggleBtn && assistantDrawer) {
    assistantToggleBtn.addEventListener('click', () => {
      const opening = !assistantDrawer.classList.contains('open');
      assistantDrawer.classList.toggle('open', opening);
      if (opening && !assistantInitialized) {
        assistantInitialized = true;
        addAssistantBubble(
          'Hi! I am the MapLocate Assistant. Ask me how to sign in, request live fleet access, log or update hazards, or draw multi-point high tension lines.'
        );
      }
      if (opening && assistantInput) assistantInput.focus();
    });
  }
  if (assistantCloseBtn && assistantDrawer) {
    assistantCloseBtn.addEventListener('click', () => assistantDrawer.classList.remove('open'));
  }
  if (assistantForm) {
    assistantForm.addEventListener('submit', (e) => {
      e.preventDefault();
      handleAssistantQuery(assistantInput.value);
      assistantInput.value = '';
    });
  }
  document.querySelectorAll('.asst-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      handleAssistantQuery(chip.getAttribute('data-q') || chip.textContent);
    });
  });

  // ── eBird Live Bird Hazard Heatmap ──
  const birdsHeatmapBtn = document.getElementById('birdsHeatmapBtn');
  const birdsFloatingBar = document.getElementById('birdsFloatingBar');
  const birdsBarStatus = document.getElementById('birdsBarStatus');
  const birdsBarMinBtn = document.getElementById('birdsBarMinBtn');
  const birdsBarCloseBtn = document.getElementById('birdsBarCloseBtn');
  const birdsRefreshBtn = document.getElementById('birdsRefreshBtn');
  const birdsTopSpecies = document.getElementById('birdsTopSpecies');

  let birdsVisible = false;
  let birdsMinimized = false;
  let birdsAutoMinimizedOnce = false;
  let birdsFilter = 'all'; // 'all' (every bird sighting across Nepal) | 'hazard' (vultures/eagles/raptors/large soaring)
  let birdsBackDays = 30;
  let birdsSelectedSpecies = null;
  const birdsCacheByDays = {};
  let birdsReqSeq = 0;

  function getActiveBirdsData() {
    return birdsCacheByDays[birdsBackDays] || null;
  }

  function getFilteredBirdObservations() {
    const data = getActiveBirdsData();
    if (!data || !Array.isArray(data.observations)) return [];
    let list = data.observations;
    if (birdsFilter === 'hazard') {
      list = list.filter(o => o.riskTier === 'critical' || o.riskTier === 'high');
    }
    if (birdsSelectedSpecies) {
      list = list.filter(o => o.speciesCode === birdsSelectedSpecies);
    }
    return list;
  }

  function buildBirdsGeoJson() {
    const obs = getFilteredBirdObservations();
    return {
      type: 'FeatureCollection',
      features: obs.map(o => ({
        type: 'Feature',
        properties: {
          id: o.id,
          speciesCode: o.speciesCode,
          comName: o.comName,
          sciName: o.sciName,
          locName: o.locName,
          obsDt: o.obsDt,
          howMany: o.howMany,
          subId: o.subId || '',
          riskTier: o.riskTier,
          riskCategory: o.riskCategory,
          weight: o.weight,
          lat: o.lat,
          lng: o.lng,
        },
        geometry: {
          type: 'Point',
          coordinates: [o.lng, o.lat],
        },
      })),
    };
  }

  function ensureBirdsLayers() {
    if (!map.getSource('ebird-sightings-source')) {
      map.addSource('ebird-sightings-source', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });
    }

    if (!map.getLayer('ebird-heatmap-layer')) {
      map.addLayer({
        id: 'ebird-heatmap-layer',
        type: 'heatmap',
        source: 'ebird-sightings-source',
        maxzoom: 15,
        paint: {
          'heatmap-weight': ['interpolate', ['linear'], ['get', 'weight'], 0, 0, 0.2, 0.3, 0.8, 0.75, 1.8, 1],
          'heatmap-intensity': ['interpolate', ['linear'], ['zoom'], 5, 1.15, 9, 1.5, 14, 2.0],
          'heatmap-color': [
            'interpolate',
            ['linear'],
            ['heatmap-density'],
            0, 'rgba(52,168,83,0)',
            0.18, 'rgba(52,168,83,0.48)',
            0.42, 'rgba(251,188,4,0.72)',
            0.68, 'rgba(249,115,22,0.85)',
            1, 'rgba(197,34,31,0.95)',
          ],
          'heatmap-radius': ['interpolate', ['linear'], ['zoom'], 5, 22, 8, 30, 12, 42],
          'heatmap-opacity': ['interpolate', ['linear'], ['zoom'], 10, 0.9, 14, 0.45],
        },
      });
    }

    if (!map.getLayer('ebird-points-layer')) {
      map.addLayer({
        id: 'ebird-points-layer',
        type: 'circle',
        source: 'ebird-sightings-source',
        minzoom: 6,
        paint: {
          'circle-radius': [
            'match',
            ['get', 'riskTier'],
            'critical', 7.5,
            'high', 6,
            'moderate', 4.5,
            3.5,
          ],
          'circle-color': [
            'match',
            ['get', 'riskTier'],
            'critical', '#C5221F',
            'high', '#E37400',
            'moderate', '#FBBC04',
            '#34A853',
          ],
          'circle-stroke-color': '#FFFFFF',
          'circle-stroke-width': [
            'match',
            ['get', 'riskTier'],
            'critical', 2,
            'high', 1.6,
            1,
          ],
          'circle-opacity': [
            'interpolate',
            ['linear'],
            ['zoom'],
            6, ['match', ['get', 'riskTier'], 'critical', 0.95, 'high', 0.85, 0],
            9, ['match', ['get', 'riskTier'], 'critical', 1, 'high', 0.95, 'moderate', 0.65, 0.35],
          ],
        },
      });

      map.on('click', 'ebird-points-layer', (e) => {
        if (!e.features || !e.features.length) return;
        const p = e.features[0].properties;
        const tierLabel = p.riskTier === 'critical'
          ? 'Critical · Vulture'
          : p.riskTier === 'high'
            ? 'High · Raptor / Large Bird'
            : p.riskTier === 'moderate'
              ? 'Moderate Risk'
              : 'General Sighting';
        const checklistUrl = p.subId ? `https://ebird.org/checklist/${encodeURIComponent(p.subId)}` : '';
        new maplibregl.Popup({ offset: 10, closeButton: false })
          .setLngLat(e.lngLat)
          .setHTML(`
            <div class="pop-wrap">
              <button type="button" class="pop-close" onclick="this.closest('.maplibregl-popup').remove()" title="Close">✕</button>
              <span class="birds-tier-badge ${escapeHtml(p.riskTier)}">${escapeHtml(tierLabel)}</span>
              <p class="pop-title" style="font-size:14.5px;margin-top:2px;">🦅 ${escapeHtml(p.comName)}</p>
              ${p.sciName ? `<p class="pop-pic" style="font-style:italic;margin-bottom:4px;">${escapeHtml(p.sciName)}</p>` : ''}
              <div class="pop-row"><span class="pop-label">Category</span><span class="pop-val">${escapeHtml(p.riskCategory)}</span></div>
              <div class="pop-row"><span class="pop-label">Count</span><span class="pop-val">${escapeHtml(String(p.howMany || 1))}</span></div>
              <div class="pop-row"><span class="pop-label">Location</span><span class="pop-val">${escapeHtml(p.locName)}</span></div>
              ${p.obsDt ? `<div class="pop-row"><span class="pop-label">Seen</span><span class="pop-val">${escapeHtml(p.obsDt)}</span></div>` : ''}
              <p class="pop-coords">${Number(p.lat).toFixed(4)}, ${Number(p.lng).toFixed(4)}</p>
              ${checklistUrl ? `<div class="pop-actions" style="margin-bottom:0;"><a href="${escapeHtml(checklistUrl)}" target="_blank" rel="noopener" class="pop-btn pop-btn-edit" style="text-align:center;text-decoration:none;">View on eBird ↗</a></div>` : ''}
            </div>
          `)
          .addTo(map);
      });
      map.on('mouseenter', 'ebird-points-layer', () => { map.getCanvas().style.cursor = 'pointer'; });
      map.on('mouseleave', 'ebird-points-layer', () => { map.getCanvas().style.cursor = ''; });
    }
  }

  function updateBirdsLayerData() {
    ensureBirdsLayers();
    const src = map.getSource('ebird-sightings-source');
    if (src) src.setData(buildBirdsGeoJson());
    const vis = birdsVisible ? 'visible' : 'none';
    if (map.getLayer('ebird-heatmap-layer')) {
      map.setLayoutProperty('ebird-heatmap-layer', 'visibility', vis);
    }
    if (map.getLayer('ebird-points-layer')) {
      map.setLayoutProperty('ebird-points-layer', 'visibility', vis);
    }
  }

  function reapplyBirdsLayers() {
    if (!birdsVisible && !getActiveBirdsData()) return;
    ensureBirdsLayers();
    updateBirdsLayerData();
  }

  function renderBirdsBar() {
    const data = getActiveBirdsData();
    if (!data) return;
    const s = data.summary || {};
    birdsBarStatus.classList.remove('is-error');
    if (birdsSelectedSpecies) {
      const sp = (data.topHazardSpecies || []).find(t => t.speciesCode === birdsSelectedSpecies);
      birdsBarStatus.textContent = sp
        ? `🦅 ${sp.comName}: ${sp.sightings} sighting${sp.sightings === 1 ? '' : 's'} (${sp.totalBirds} birds) · tap again to clear`
        : `🦅 Filtered species · ${data.backDays}d`;
    } else if (birdsFilter === 'hazard') {
      birdsBarStatus.textContent = `🦅 ${s.critical || 0} vulture · ${s.high || 0} eagle/raptor sightings (${data.backDays}d)`;
    } else {
      birdsBarStatus.textContent = `🦅 ${s.total || 0} total Nepal sightings (${s.critical || 0} vulture, ${s.high || 0} eagle/raptor)`;
    }

    const top = (data.topHazardSpecies || []).slice(0, 6);
    if (top.length === 0) {
      birdsTopSpecies.innerHTML = '';
      return;
    }
    birdsTopSpecies.innerHTML = top.map(sp => {
      const activeOutline = birdsSelectedSpecies === sp.speciesCode ? 'outline:2px solid #202124;' : '';
      return `<button type="button" class="birds-species-chip ${escapeHtml(sp.riskTier)}" style="${activeOutline}" data-bird-sp="${escapeHtml(sp.speciesCode)}" data-bird-lat="${sp.lat}" data-bird-lng="${sp.lng}" title="${escapeHtml(sp.riskCategory)} — click to focus">${escapeHtml(sp.comName)} (${sp.sightings})</button>`;
    }).join('');

    birdsTopSpecies.querySelectorAll('button[data-bird-sp]').forEach(chip => {
      chip.addEventListener('click', () => {
        const code = chip.getAttribute('data-bird-sp');
        if (birdsSelectedSpecies === code) {
          birdsSelectedSpecies = null;
        } else {
          birdsSelectedSpecies = code;
          const lat = Number(chip.getAttribute('data-bird-lat'));
          const lng = Number(chip.getAttribute('data-bird-lng'));
          if (Number.isFinite(lat) && Number.isFinite(lng)) {
            map.flyTo({ center: [lng, lat], zoom: Math.max(map.getZoom(), 10), essential: true });
          }
        }
        updateBirdsLayerData();
        renderBirdsBar();
      });
    });
  }

  async function loadEbirdSightings(forceRefresh) {
    if (!forceRefresh && birdsCacheByDays[birdsBackDays]) {
      updateBirdsLayerData();
      renderBirdsBar();
      return;
    }
    const reqId = ++birdsReqSeq;
    birdsBarStatus.classList.remove('is-error');
    birdsBarStatus.textContent = `🦅 Loading Nepal bird sightings (${birdsBackDays}d)…`;
    if (birdsRefreshBtn) birdsRefreshBtn.disabled = true;
    try {
      const qs = new URLSearchParams({ back: String(birdsBackDays) });
      if (forceRefresh) qs.set('refresh', '1');
      const res = await fetch('/ebird?' + qs.toString());
      const data = await res.json().catch(() => ({}));
      if (reqId !== birdsReqSeq) return;
      if (!res.ok) throw new Error(data.error || ('HTTP ' + res.status));
      birdsCacheByDays[birdsBackDays] = data;
      updateBirdsLayerData();
      renderBirdsBar();
    } catch (err) {
      if (reqId !== birdsReqSeq) return;
      birdsBarStatus.classList.add('is-error');
      birdsBarStatus.textContent = '⚠ ' + (err.message || 'Failed to load eBird data');
      birdsTopSpecies.innerHTML = '';
    } finally {
      if (reqId === birdsReqSeq && birdsRefreshBtn) {
        birdsRefreshBtn.disabled = false;
      }
    }
  }

  function setBirdsMinimized(min) {
    birdsMinimized = Boolean(min);
    if (birdsFloatingBar) birdsFloatingBar.classList.toggle('is-minimized', birdsMinimized);
    if (birdsBarMinBtn) {
      birdsBarMinBtn.textContent = birdsMinimized ? '+' : '−';
      birdsBarMinBtn.title = birdsMinimized ? 'Expand controls' : 'Minimize';
      birdsBarMinBtn.setAttribute('aria-label', birdsMinimized ? 'Expand birds panel' : 'Minimize birds panel');
    }
  }

  function setBirdsVisible(show) {
    birdsVisible = show;
    if (birdsHeatmapBtn) birdsHeatmapBtn.classList.toggle('active', show);
    if (birdsFloatingBar) birdsFloatingBar.style.display = show ? 'flex' : 'none';
    if (show) {
      if (!birdsAutoMinimizedOnce && window.innerWidth <= MOBILE_BREAKPOINT) {
        setBirdsMinimized(true);
        birdsAutoMinimizedOnce = true;
      }
      loadEbirdSightings(false);
    } else {
      updateBirdsLayerData();
    }
  }

  if (birdsHeatmapBtn) {
    birdsHeatmapBtn.addEventListener('click', () => setBirdsVisible(!birdsVisible));
  }
  if (birdsBarMinBtn) {
    birdsBarMinBtn.addEventListener('click', () => setBirdsMinimized(!birdsMinimized));
  }
  if (birdsBarStatus) {
    birdsBarStatus.addEventListener('click', () => setBirdsMinimized(!birdsMinimized));
  }
  if (birdsBarCloseBtn) {
    birdsBarCloseBtn.addEventListener('click', () => setBirdsVisible(false));
  }
  if (birdsRefreshBtn) {
    birdsRefreshBtn.addEventListener('click', () => loadEbirdSightings(true));
  }
  document.querySelectorAll('button[data-birds-filter]').forEach(btn => {
    btn.addEventListener('click', () => {
      birdsFilter = btn.getAttribute('data-birds-filter') || 'hazard';
      birdsSelectedSpecies = null;
      document.querySelectorAll('button[data-birds-filter]').forEach(b => {
        b.classList.toggle('active', b === btn);
      });
      updateBirdsLayerData();
      renderBirdsBar();
    });
  });
  document.querySelectorAll('button[data-birds-days]').forEach(btn => {
    btn.addEventListener('click', () => {
      const nextDays = Number(btn.getAttribute('data-birds-days') || '14');
      birdsBackDays = nextDays;
      birdsSelectedSpecies = null;
      document.querySelectorAll('button[data-birds-days]').forEach(b => {
        b.classList.toggle('active', b === btn);
      });
      loadEbirdSightings(false);
    });
  });

  // ── Pre-Flight Route & Corridor Hazard Briefing ──
  const routePlanBtn = document.getElementById('routePlanBtn');
  const routeFloatingBar = document.getElementById('routeFloatingBar');
  const routeBarTitleWrap = document.getElementById('routeBarTitleWrap');
  const routeBarSub = document.getElementById('routeBarSub');
  const routeBarMinBtn = document.getElementById('routeBarMinBtn');
  const routeBarCloseBtn = document.getElementById('routeBarCloseBtn');
  const routeTabSchedule = document.getElementById('routeTabSchedule');
  const routeTabManual = document.getElementById('routeTabManual');
  const routeSchedDateInput = document.getElementById('routeSchedDateInput');
  const routeSchedRefreshBtn = document.getElementById('routeSchedRefreshBtn');
  const routeSchedList = document.getElementById('routeSchedList');
  const routePlannerStopsEl = document.getElementById('routePlannerStops');
  const routeAddStopBtn = document.getElementById('routeAddStopBtn');
  const routeSwapStopsBtn = document.getElementById('routeSwapStopsBtn');
  const routeClearBtn = document.getElementById('routeClearBtn');
  const routeChooseModeBtn = document.getElementById('routeChooseModeBtn');
  const routeChooseHint = document.getElementById('routeChooseHint');
  const routeChooseFloatingBar = document.getElementById('routeChooseFloatingBar');
  const routeChooseBarStatus = document.getElementById('routeChooseBarStatus');
  const routeChooseUndoBtn = document.getElementById('routeChooseUndoBtn');
  const routeChooseDoneBtn = document.getElementById('routeChooseDoneBtn');
  const routeChooseCancelBtn = document.getElementById('routeChooseCancelBtn');
  const routeCorridorRange = document.getElementById('routeCorridorRange');
  const routeCorridorVal = document.getElementById('routeCorridorVal');
  const routeAnalyzeBtn = document.getElementById('routeAnalyzeBtn');
  const routeStatusMsg = document.getElementById('routeStatusMsg');
  const routeResultsEl = document.getElementById('routeResults');

  // Common Nepal aviation airports/helipads for fast offline coordinate resolution
  const NEPAL_HUB_COORDS = [
    { name: 'Kathmandu (TIA / VNKT)', keys: ['ktm', 'kathmandu', 'tia', 'vnkt', 'tribhuvan'], lat: 27.6966, lng: 85.3591 },
    { name: 'Lukla (VNLK)', keys: ['lukla', 'vnlk', 'lua', 'tenzing'], lat: 27.6869, lng: 86.7297 },
    { name: 'Pokhara (VNPR)', keys: ['pokhara', 'vnpr', 'pkr'], lat: 28.1897, lng: 84.0149 },
    { name: 'Namche Bazaar', keys: ['namche', 'namche bazaar'], lat: 27.8069, lng: 86.7140 },
    { name: 'Syangboche (VNSB)', keys: ['syangboche', 'vnsb'], lat: 27.8117, lng: 86.7125 },
    { name: 'Dingboche', keys: ['dingboche'], lat: 27.8924, lng: 86.8323 },
    { name: 'Pheriche', keys: ['pheriche'], lat: 27.8950, lng: 86.8190 },
    { name: 'Gorak Shep', keys: ['gorak shep', 'gorakshep'], lat: 27.9806, lng: 86.8286 },
    { name: 'Kalapatthar', keys: ['kalapatthar', 'kala patthar'], lat: 27.9959, lng: 86.8284 },
    { name: 'Everest Base Camp (EBC)', keys: ['ebc', 'everest base camp'], lat: 28.0026, lng: 86.8528 },
    { name: 'Gokyo', keys: ['gokyo'], lat: 27.9539, lng: 86.6904 },
    { name: 'Ramechhap (VNRC)', keys: ['ramechhap', 'manthali', 'vnrc'], lat: 27.3939, lng: 86.0614 },
    { name: 'Phaplu (VNPL)', keys: ['phaplu', 'vnpl'], lat: 27.5181, lng: 86.5844 },
    { name: 'Jomsom (VNJS)', keys: ['jomsom', 'vnjs'], lat: 28.7803, lng: 83.7228 },
    { name: 'Manang (VNMA)', keys: ['manang', 'vnma'], lat: 28.6394, lng: 84.0883 },
    { name: 'Annapurna Base Camp (ABC)', keys: ['abc', 'annapurna base camp'], lat: 28.5300, lng: 83.8780 },
    { name: 'Langtang', keys: ['langtang'], lat: 28.2133, lng: 85.5600 },
    { name: 'Kyanjin Gompa', keys: ['kyanjin', 'kyanjin gompa'], lat: 28.2121, lng: 85.5653 },
    { name: 'Gosainkunda', keys: ['gosainkunda', 'gosaikunda'], lat: 28.0819, lng: 85.4143 },
    { name: 'Rara (Talcha / VNRR)', keys: ['rara', 'talcha', 'vnrr'], lat: 29.5284, lng: 82.1049 },
    { name: 'Simikot (VNST)', keys: ['simikot', 'vnst'], lat: 29.9711, lng: 81.8189 },
    { name: 'Juphal / Dolpa (VNDP)', keys: ['juphal', 'dolpa', 'vndp'], lat: 28.9855, lng: 82.8190 },
    { name: 'Nepalgunj (VNNG)', keys: ['nepalgunj', 'vnng'], lat: 28.1036, lng: 81.6670 },
    { name: 'Surkhet (VNSK)', keys: ['surkhet', 'vnsk'], lat: 28.5861, lng: 81.6353 },
    { name: 'Bhairahawa / Lumbini (VNBW)', keys: ['bhairahawa', 'lumbini', 'vnbw'], lat: 27.5057, lng: 83.4163 },
    { name: 'Bharatpur / Chitwan (VNBP)', keys: ['bharatpur', 'chitwan', 'vnbp'], lat: 27.6781, lng: 84.4294 },
    { name: 'Biratnagar (VNVT)', keys: ['biratnagar', 'vnvt'], lat: 26.4815, lng: 87.2640 },
    { name: 'Tumlingtar (VNTR)', keys: ['tumlingtar', 'vntr'], lat: 27.3150, lng: 87.1933 },
    { name: 'Taplejung (VNTJ)', keys: ['taplejung', 'suketar', 'vntj'], lat: 27.3511, lng: 87.6947 },
    { name: 'Jiri', keys: ['jiri'], lat: 27.6305, lng: 86.2314 },
    { name: 'Chaurjahari', keys: ['chaurjahari'], lat: 28.6272, lng: 82.1942 },
  ];

  let routePanelOpen = false;
  let routePanelMinimized = false;
  let routeActiveTab = 'manual';
  let routePickingStopIdx = -1;
  let routeChooseMode = false;
  let routeExactManualPath = false;
  let routePreviewMarkers = [];
  let routeCorridorKm = 5.5;
  let routeSavedLocations = null;
  let routeWaypointMarkers = [];
  let routeCrossingMarkers = [];
  let routeLastAnalysis = null;
  let routeSearchTimers = {};
  let routePlannerStops = [
    { name: '', lat: null, lng: null },
    { name: '', lat: null, lng: null },
  ];

  function routeHaversineKm(a, b) {
    const rad = Math.PI / 180;
    const dLat = (b.lat - a.lat) * rad;
    const dLng = (b.lng - a.lng) * rad;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
    return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
  }

  // Generate clean rounded buffer polygon around a polyline in local equirectangular km coordinates
  function buildCorridorPolygonGeoJson(routePoints, halfWidthKm) {
    if (!Array.isArray(routePoints) || routePoints.length < 2) return null;
    const refLat = routePoints.reduce((s, p) => s + p.lat, 0) / routePoints.length;
    const refLng = routePoints.reduce((s, p) => s + p.lng, 0) / routePoints.length;
    const kmPerLat = 111.32;
    const kmPerLng = Math.max(20, 111.32 * Math.cos(refLat * Math.PI / 180));
    const toXY = (p) => [(p.lng - refLng) * kmPerLng, (p.lat - refLat) * kmPerLat];
    const toLL = (x, y) => [refLng + x / kmPerLng, refLat + y / kmPerLat];

    const xy = [];
    for (const p of routePoints) {
      const pt = toXY(p);
      if (xy.length === 0 || Math.hypot(pt[0] - xy[xy.length - 1][0], pt[1] - xy[xy.length - 1][1]) > 0.05) {
        xy.push(pt);
      }
    }
    if (xy.length < 2) return null;

    const leftPts = [];
    const rightPts = [];
    for (let i = 0; i < xy.length; i++) {
      let nx = 0, ny = 0;
      if (i > 0) {
        const dx = xy[i][0] - xy[i - 1][0];
        const dy = xy[i][1] - xy[i - 1][1];
        const len = Math.hypot(dx, dy) || 1;
        nx += -dy / len;
        ny += dx / len;
      }
      if (i < xy.length - 1) {
        const dx = xy[i + 1][0] - xy[i][0];
        const dy = xy[i + 1][1] - xy[i][1];
        const len = Math.hypot(dx, dy) || 1;
        nx += -dy / len;
        ny += dx / len;
      }
      const nLen = Math.hypot(nx, ny) || 1;
      nx /= nLen;
      ny /= nLen;
      // Clamp miter extension on very sharp bends
      let scale = halfWidthKm;
      if (i > 0 && i < xy.length - 1) {
        const dx = xy[i][0] - xy[i - 1][0];
        const dy = xy[i][1] - xy[i - 1][1];
        const len = Math.hypot(dx, dy) || 1;
        const dot = Math.max(0.45, nx * (-dy / len) + ny * (dx / len));
        scale = Math.min(halfWidthKm * 1.4, halfWidthKm / dot);
      }
      leftPts.push([xy[i][0] + nx * scale, xy[i][1] + ny * scale]);
      rightPts.push([xy[i][0] - nx * scale, xy[i][1] - ny * scale]);
    }

    // Semicircular endcaps around start & end (always sweep clockwise outward)
    const buildCap = (center, fromPt, toPt, steps = 12) => {
      const a1 = Math.atan2(fromPt[1] - center[1], fromPt[0] - center[0]);
      const a2 = Math.atan2(toPt[1] - center[1], toPt[0] - center[0]);
      let diff = a2 - a1;
      while (diff > -0.01) diff -= 2 * Math.PI;
      while (diff < -2 * Math.PI) diff += 2 * Math.PI;
      const cap = [];
      for (let k = 1; k < steps; k++) {
        const ang = a1 + (diff * k) / steps;
        cap.push([center[0] + Math.cos(ang) * halfWidthKm, center[1] + Math.sin(ang) * halfWidthKm]);
      }
      return cap;
    };

    const endCap = buildCap(xy[xy.length - 1], leftPts[leftPts.length - 1], rightPts[rightPts.length - 1], 10);
    const startCap = buildCap(xy[0], rightPts[0], leftPts[0], 10);

    const ring = [
      ...leftPts,
      ...endCap,
      ...rightPts.slice().reverse(),
      ...startCap,
    ].map(([x, y]) => toLL(x, y));
    ring.push(ring[0]);

    return {
      type: 'Feature',
      properties: {},
      geometry: {
        type: 'Polygon',
        coordinates: [ring],
      },
    };
  }

  function pointToRouteDistanceKm(lat, lng, routePoints) {
    if (!Array.isArray(routePoints) || routePoints.length < 2) return Infinity;
    const kmPerLat = 111.32;
    const kmPerLng = Math.max(20, 111.32 * Math.cos(lat * Math.PI / 180));
    let minD = Infinity;
    for (let i = 0; i < routePoints.length - 1; i++) {
      const ax = (routePoints[i].lng - lng) * kmPerLng;
      const ay = (routePoints[i].lat - lat) * kmPerLat;
      const bx = (routePoints[i + 1].lng - lng) * kmPerLng;
      const by = (routePoints[i + 1].lat - lat) * kmPerLat;
      const dx = bx - ax;
      const dy = by - ay;
      const lenSq = dx * dx + dy * dy;
      const t = lenSq < 1e-12 ? 0 : Math.max(0, Math.min(1, (-ax * dx - ay * dy) / lenSq));
      const d = Math.hypot(ax + t * dx, ay + t * dy);
      if (d < minD) minD = d;
    }
    return minD;
  }

  function setRouteStatus(text, isErr = false) {
    if (!routeStatusMsg) return;
    if (!text) {
      routeStatusMsg.style.display = 'none';
      routeStatusMsg.textContent = '';
      routeStatusMsg.classList.remove('err');
      return;
    }
    routeStatusMsg.textContent = text;
    routeStatusMsg.classList.toggle('err', isErr);
    routeStatusMsg.style.display = 'block';
  }

  function clearRouteMapMarkers() {
    for (const m of routeWaypointMarkers) m.remove();
    routeWaypointMarkers = [];
    for (const m of routeCrossingMarkers) m.remove();
    routeCrossingMarkers = [];
  }

  function clearRoutePreviewMarkers() {
    for (const m of routePreviewMarkers) m.remove();
    routePreviewMarkers = [];
  }

  function getValidRoutePlannerStops() {
    return routePlannerStops.filter(s =>
      typeof s.lat === 'number' && typeof s.lng === 'number' && Number.isFinite(s.lat) && Number.isFinite(s.lng)
    );
  }

  function ensureRoutePreviewLayers() {
    if (!map.getSource('route-preview-source')) {
      map.addSource('route-preview-source', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    }
    if (!map.getLayer('route-preview-casing')) {
      map.addLayer({
        id: 'route-preview-casing',
        type: 'line',
        source: 'route-preview-source',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: { 'line-color': '#FFFFFF', 'line-width': 6, 'line-opacity': 0.9 },
      });
    }
    if (!map.getLayer('route-preview-line')) {
      map.addLayer({
        id: 'route-preview-line',
        type: 'line',
        source: 'route-preview-source',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: { 'line-color': '#1D4ED8', 'line-width': 3.5, 'line-dasharray': [2, 1.2], 'line-opacity': 0.95 },
      });
    }
  }

  function redrawRoutePreview() {
    clearRoutePreviewMarkers();
    const validStops = getValidRoutePlannerStops();
    const showPreview = !routeLastAnalysis && (routeChooseMode || (routeExactManualPath && validStops.length >= 1));

    if (map.isStyleLoaded()) {
      ensureRoutePreviewLayers();
      const src = map.getSource('route-preview-source');
      if (src) {
        if (showPreview && validStops.length >= 2) {
          src.setData({
            type: 'FeatureCollection',
            features: [{
              type: 'Feature',
              properties: {},
              geometry: { type: 'LineString', coordinates: validStops.map(s => [s.lng, s.lat]) },
            }],
          });
        } else {
          src.setData({ type: 'FeatureCollection', features: [] });
        }
      }
    }

    if (showPreview) {
      validStops.forEach((s, idx) => {
        const isStart = idx === 0;
        const isEnd = idx === validStops.length - 1 && validStops.length > 1;
        const el = document.createElement('div');
        el.className = 'route-preview-dot' + (isStart ? ' start' : isEnd ? ' end' : '');
        el.textContent = String(idx + 1);
        el.title = `Stop ${idx + 1}: ${s.lat.toFixed(5)}, ${s.lng.toFixed(5)}`;
        const m = new maplibregl.Marker({ element: el, anchor: 'center' })
          .setLngLat([s.lng, s.lat])
          .addTo(map);
        routePreviewMarkers.push(m);
      });
    }
    updateRouteChooseUi();
  }

  function updateRouteChooseUi() {
    const count = getValidRoutePlannerStops().length;
    if (routeChooseModeBtn) {
      routeChooseModeBtn.classList.toggle('active', routeChooseMode);
      routeChooseModeBtn.textContent = routeChooseMode
        ? `● Choosing (${count}) — Done`
        : '📍 Choose';
    }
    if (routeChooseHint) {
      routeChooseHint.style.display = routeChooseMode ? 'block' : 'none';
      if (routeChooseMode) {
        routeChooseHint.textContent = count === 0
          ? 'Tap anywhere on the map to place point 1.'
          : count === 1
            ? 'Point 1 placed. Tap next point to form the route.'
            : `${count} points placed — keep tapping or tap Done to analyze.`;
      }
    }
    if (routeChooseFloatingBar) {
      routeChooseFloatingBar.style.display = routeChooseMode ? 'flex' : 'none';
    }
    if (routeChooseBarStatus) {
      routeChooseBarStatus.textContent = `📍 Tap map to place points (${count})`;
    }
    if (routeChooseUndoBtn) {
      routeChooseUndoBtn.disabled = count === 0;
    }
  }

  function setRouteChooseMode(active) {
    routeChooseMode = Boolean(active);
    if (routeChooseMode) {
      routePickingStopIdx = -1;
      if (routeLastAnalysis) {
        routeLastAnalysis = null;
        redrawRouteOnMap();
        if (routeResultsEl) {
          routeResultsEl.innerHTML = '';
          routeResultsEl.style.display = 'none';
        }
      }
      routeExactManualPath = true;
      map.getCanvas().style.cursor = 'crosshair';
      if (window.innerWidth <= MOBILE_BREAKPOINT) setRoutePanelMinimized(true);
      setRouteStatus('Tap points on the map in order to build your route.');
    } else {
      if (routePickingStopIdx < 0) map.getCanvas().style.cursor = '';
      setRouteStatus('');
    }
    redrawRoutePreview();
    renderRoutePlannerStops();
  }

  function ensureRouteMapLayers() {
    if (!map.getSource('route-corridor-source')) {
      map.addSource('route-corridor-source', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    }
    if (!map.getSource('route-alt-tracks-source')) {
      map.addSource('route-alt-tracks-source', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    }
    if (!map.getSource('route-main-source')) {
      map.addSource('route-main-source', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    }
    if (!map.getLayer('route-corridor-fill')) {
      map.addLayer({
        id: 'route-corridor-fill',
        type: 'fill',
        source: 'route-corridor-source',
        paint: { 'fill-color': '#1D4ED8', 'fill-opacity': 0.14 },
      });
    }
    if (!map.getLayer('route-corridor-outline')) {
      map.addLayer({
        id: 'route-corridor-outline',
        type: 'line',
        source: 'route-corridor-source',
        paint: { 'line-color': '#1D4ED8', 'line-width': 2, 'line-dasharray': [3, 2], 'line-opacity': 0.75 },
      });
    }
    if (!map.getLayer('route-alt-tracks-layer')) {
      map.addLayer({
        id: 'route-alt-tracks-layer',
        type: 'line',
        source: 'route-alt-tracks-source',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: { 'line-color': '#475569', 'line-width': 2, 'line-dasharray': [2, 2], 'line-opacity': 0.55 },
      });
    }
    if (!map.getLayer('route-main-casing')) {
      map.addLayer({
        id: 'route-main-casing',
        type: 'line',
        source: 'route-main-source',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: { 'line-color': '#FFFFFF', 'line-width': 6.5, 'line-opacity': 0.92 },
      });
    }
    if (!map.getLayer('route-main-line')) {
      map.addLayer({
        id: 'route-main-line',
        type: 'line',
        source: 'route-main-source',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: { 'line-color': '#1D4ED8', 'line-width': 3.5, 'line-opacity': 0.96 },
      });
    }
    if (!map.getLayer('route-main-arrows')) {
      ensureTrailArrowImage();
      map.addLayer({
        id: 'route-main-arrows',
        type: 'symbol',
        source: 'route-main-source',
        layout: {
          'symbol-placement': 'line',
          'symbol-spacing': 70,
          'icon-image': 'aircraft-trail-arrow',
          'icon-size': 0.9,
          'icon-rotation-alignment': 'map',
          'icon-pitch-alignment': 'map',
          'icon-keep-upright': false,
          'icon-allow-overlap': true,
          'icon-ignore-placement': true,
        },
      });
    }
  }

  function redrawRouteOnMap() {
    ensureRouteMapLayers();
    clearRouteMapMarkers();
    const corridorSrc = map.getSource('route-corridor-source');
    const altSrc = map.getSource('route-alt-tracks-source');
    const mainSrc = map.getSource('route-main-source');

    if (!routeLastAnalysis || !Array.isArray(routeLastAnalysis.routePoints) || routeLastAnalysis.routePoints.length < 2) {
      if (corridorSrc) corridorSrc.setData({ type: 'FeatureCollection', features: [] });
      if (altSrc) altSrc.setData({ type: 'FeatureCollection', features: [] });
      if (mainSrc) mainSrc.setData({ type: 'FeatureCollection', features: [] });
      return;
    }

    const rPts = routeLastAnalysis.routePoints;
    const poly = buildCorridorPolygonGeoJson(rPts, routeLastAnalysis.corridorKm);
    if (corridorSrc) {
      corridorSrc.setData({ type: 'FeatureCollection', features: poly ? [poly] : [] });
    }
    if (altSrc) {
      const altFeatures = (routeLastAnalysis.altTracks || [])
        .filter(t => Array.isArray(t) && t.length >= 2)
        .map(t => ({
          type: 'Feature',
          properties: {},
          geometry: { type: 'LineString', coordinates: t.map(p => [p.lng, p.lat]) },
        }));
      altSrc.setData({ type: 'FeatureCollection', features: altFeatures });
    }
    if (mainSrc) {
      mainSrc.setData({
        type: 'FeatureCollection',
        features: [{
          type: 'Feature',
          properties: {},
          geometry: { type: 'LineString', coordinates: rPts.map(p => [p.lng, p.lat]) },
        }],
      });
    }

    // Waypoint markers
    const stops = routeLastAnalysis.stops || [];
    stops.forEach((s, idx) => {
      const isStart = idx === 0;
      const isEnd = idx === stops.length - 1;
      const el = document.createElement('div');
      el.className = 'route-waypoint-marker' + (isStart ? ' start' : isEnd ? ' end' : '');
      el.textContent = `${idx + 1}. ${s.name || (isStart ? 'Start' : isEnd ? 'Dest' : 'Stop')}`;
      const m = new maplibregl.Marker({ element: el, anchor: 'bottom', offset: [0, -4] })
        .setLngLat([s.lng, s.lat])
        .addTo(map);
      routeWaypointMarkers.push(m);
    });

    // Crossing markers for HT & cable lines intersecting the route
    const crossings = [
      ...(routeLastAnalysis.htLines || []).filter(h => h.crossesRoute).map(h => ({ name: h.name, point: h.closestPoint, type: 'HT line' })),
      ...(routeLastAnalysis.cables || []).filter(c => c.crossesRoute).slice(0, 15).map(c => ({ name: c.name, point: c.closestPoint, type: 'Cable' })),
    ];
    for (const cr of crossings) {
      if (!cr.point || !Number.isFinite(cr.point.lat) || !Number.isFinite(cr.point.lng)) continue;
      const el = document.createElement('div');
      el.className = 'route-crossing-marker';
      el.title = `⚠ ${cr.type} crosses route: ${cr.name}`;
      el.textContent = '⚡';
      el.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const pop = new maplibregl.Popup({ offset: 12, maxWidth: '240px' })
          .setLngLat([cr.point.lng, cr.point.lat])
          .setHTML(`<div style="font-size:12px;"><strong>⚡ ${escapeHtml(cr.type)} crosses route</strong><br>${escapeHtml(cr.name)}<br><span style="color:#5F6368;">${cr.point.lat.toFixed(5)}, ${cr.point.lng.toFixed(5)}</span></div>`)
          .addTo(map);
        if (activePinnedPopup && activePinnedPopup !== pop) activePinnedPopup.remove();
        activePinnedPopup = pop;
      });
      const m = new maplibregl.Marker({ element: el, anchor: 'center' })
        .setLngLat([cr.point.lng, cr.point.lat])
        .addTo(map);
      routeCrossingMarkers.push(m);
    }
  }

  map.on('styledata', () => {
    if (!map.isStyleLoaded()) return;
    if (routeLastAnalysis && (!map.getSource('route-main-source') || !map.getLayer('route-corridor-fill'))) {
      redrawRouteOnMap();
    }
    if ((routeChooseMode || routeExactManualPath) && !routeLastAnalysis && (!map.getSource('route-preview-source') || !map.getLayer('route-preview-line'))) {
      redrawRoutePreview();
    }
  });

  function clearRouteAnalysis() {
    routeLastAnalysis = null;
    redrawRouteOnMap();
    redrawRoutePreview();
    if (routeResultsEl) {
      routeResultsEl.innerHTML = '';
      routeResultsEl.style.display = 'none';
    }
    if (routeBarSub) routeBarSub.textContent = 'Pick schedule or stops to analyze corridor';
    setRouteStatus('');
  }

  async function ensureRouteSavedLocations() {
    if (routeSavedLocations !== null) return routeSavedLocations;
    try {
      const res = await fetch('/locations');
      if (!res.ok) {
        routeSavedLocations = [];
        return [];
      }
      const rows = await res.json();
      routeSavedLocations = Array.isArray(rows) ? rows.filter(r => r && r.name && Number.isFinite(Number(r.lat)) && Number.isFinite(Number(r.lng))) : [];
    } catch {
      routeSavedLocations = [];
    }
    return routeSavedLocations;
  }

  // ── Nepal Helipads Directory & Map Layer (D1 /helipads) ──
  const helipadToggleBtn = document.getElementById('helipadToggleBtn');
  const helipadFloatingBar = document.getElementById('helipadFloatingBar');
  const helipadBarTitleWrap = document.getElementById('helipadBarTitleWrap');
  const helipadBarSub = document.getElementById('helipadBarSub');
  const helipadBarMinBtn = document.getElementById('helipadBarMinBtn');
  const helipadBarCloseBtn = document.getElementById('helipadBarCloseBtn');
  const helipadSearchInput = document.getElementById('helipadSearchInput');
  const helipadListEl = document.getElementById('helipadList');
  const helipadAddToggleBtn = document.getElementById('helipadAddToggleBtn');
  const helipadAddForm = document.getElementById('helipadAddForm');
  const helipadNewName = document.getElementById('helipadNewName');
  const helipadNewLat = document.getElementById('helipadNewLat');
  const helipadNewLng = document.getElementById('helipadNewLng');
  const helipadNewIcao = document.getElementById('helipadNewIcao');
  const helipadPickMapBtn = document.getElementById('helipadPickMapBtn');
  const helipadAddCancelBtn = document.getElementById('helipadAddCancelBtn');
  const helipadAddSaveBtn = document.getElementById('helipadAddSaveBtn');
  const helipadAddMsg = document.getElementById('helipadAddMsg');

  let helipadsList = null;
  let helipadsLoadingPromise = null;
  let helipadsVisible = false;
  let helipadsMinimized = false;
  let helipadsEventsBound = false;
  let helipadPickMode = false;

  function canDeleteHelipad(h) {
    return Boolean(
      currentUser &&
      h &&
      h.created_by_user_id &&
      Number(currentUser.id) === Number(h.created_by_user_id)
    );
  }

  function setHelipadAddMsg(text, isErr = false) {
    if (!helipadAddMsg) return;
    if (!text) {
      helipadAddMsg.style.display = 'none';
      helipadAddMsg.textContent = '';
      helipadAddMsg.classList.remove('err');
      return;
    }
    helipadAddMsg.textContent = text;
    helipadAddMsg.classList.toggle('err', isErr);
    helipadAddMsg.style.display = 'block';
  }

  function handleHelipadMapPick(lngLat) {
    if (!helipadPickMode) return false;
    helipadPickMode = false;
    if (helipadPickMapBtn) helipadPickMapBtn.classList.remove('picking');
    map.getCanvas().style.cursor = '';
    if (helipadNewLat) helipadNewLat.value = lngLat.lat.toFixed(6);
    if (helipadNewLng) helipadNewLng.value = lngLat.lng.toFixed(6);
    setHelipadsMinimized(false);
    setHelipadAddMsg(`Selected: ${lngLat.lat.toFixed(5)}, ${lngLat.lng.toFixed(5)}`);
    if (helipadNewName) helipadNewName.focus();
    return true;
  }

  async function deleteHelipadById(id, name, popupToClose) {
    if (!currentUser) {
      openAuthModal('login', 'Sign in to delete a helipad you added.');
      return;
    }
    if (!confirm(`Delete helipad "${name || id}"?`)) return;
    try {
      const res = await fetch('/helipads?id=' + encodeURIComponent(id), { method: 'DELETE' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        throw new Error(data.error || ('HTTP ' + res.status));
      }
      if (Array.isArray(helipadsList)) {
        helipadsList = helipadsList.filter(h => Number(h.id) !== Number(id));
      }
      if (popupToClose && popupToClose.isOpen()) popupToClose.remove();
      updateHelipadsLayerData();
      renderHelipadList();
    } catch (err) {
      alert('Could not delete helipad: ' + (err.message || 'Unknown error'));
    }
  }

  async function ensureHelipadsLoaded() {
    if (Array.isArray(helipadsList) && helipadsList.length > 0) return helipadsList;
    if (helipadsLoadingPromise) return helipadsLoadingPromise;
    helipadsLoadingPromise = (async () => {
      try {
        const res = await fetch('/helipads');
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const rows = await res.json();
        helipadsList = Array.isArray(rows)
          ? rows.filter(h => h && h.name && Number.isFinite(Number(h.lat)) && Number.isFinite(Number(h.lng)))
          : [];
      } catch (err) {
        console.error('Failed to load helipads:', err);
        helipadsList = [];
      } finally {
        helipadsLoadingPromise = null;
      }
      return helipadsList;
    })();
    return helipadsLoadingPromise;
  }

  function buildHelipadsGeoJson() {
    const list = Array.isArray(helipadsList) ? helipadsList : [];
    return {
      type: 'FeatureCollection',
      features: list.map(h => ({
        type: 'Feature',
        properties: {
          id: h.id || 0,
          name: h.name || '',
          lat: Number(h.lat),
          lng: Number(h.lng),
          lat_dms: h.lat_dms || '',
          lon_dms: h.lon_dms || '',
          icao_code: h.icao_code || '',
          iata_code: h.iata_code || '',
          created_by_user_id: h.created_by_user_id || '',
          created_by_name: h.created_by_name || '',
        },
        geometry: {
          type: 'Point',
          coordinates: [Number(h.lng), Number(h.lat)],
        },
      })),
    };
  }

  function openHelipadPopup(h) {
    if (!h || !Number.isFinite(Number(h.lat)) || !Number.isFinite(Number(h.lng))) return;
    const lat = Number(h.lat);
    const lng = Number(h.lng);
    const name = String(h.name || 'Helipad');
    const dms = [h.lat_dms, h.lon_dms].filter(Boolean).join(', ');
    const codeText = [h.icao_code, h.iata_code].filter(Boolean).join(' / ');
    const showCode = codeText && codeText.toLowerCase() !== name.toLowerCase();
    const coordsStr = `${lat.toFixed(6)}, ${lng.toFixed(6)}`;
    const gmUrl = `https://www.google.com/maps?q=${encodeURIComponent(`${lat},${lng}`)}`;
    const canDel = canDeleteHelipad(h);
    const addedBy = h.created_by_name ? String(h.created_by_name) : '';

    const html = `
      <div class="pop-wrap">
        <button type="button" class="pop-close" onclick="this.closest('.maplibregl-popup').remove()" title="Close">✕</button>
        <p class="pop-title" style="font-size:14px; margin-bottom:2px;">
          <span class="helipad-chip-dot inline"></span> ${escapeHtml(name)}
        </p>
        <p class="pop-coords-inline">${escapeHtml(coordsStr)}</p>
        ${dms ? `<div class="pop-row"><span class="pop-label">DMS</span><span class="pop-val">${escapeHtml(dms)}</span></div>` : ''}
        ${showCode ? `<div class="pop-row"><span class="pop-label">Code / Note</span><span class="pop-val">${escapeHtml(codeText)}</span></div>` : ''}
        ${addedBy ? `<div class="pop-row"><span class="pop-label">Added by</span><span class="pop-val">${escapeHtml(addedBy)}</span></div>` : ''}
        <div class="pop-actions" style="margin-top:8px; margin-bottom:0; display:flex; flex-wrap:wrap; gap:5px;">
          <button type="button" class="pop-btn" data-heli-act="from">Set From</button>
          <button type="button" class="pop-btn" data-heli-act="to">Set To</button>
          <button type="button" class="pop-btn" data-heli-act="weather">⛅ Weather</button>
          <button type="button" class="pop-btn" data-heli-act="copy">Copy</button>
          <a href="${escapeHtml(gmUrl)}" target="_blank" rel="noopener" class="pop-btn" style="text-decoration:none;">Maps ↗</a>
          ${canDel ? `<button type="button" class="pop-btn pop-btn-del" data-heli-act="delete">🗑️ Delete</button>` : ''}
        </div>
      </div>
    `;

    const pop = new maplibregl.Popup({ offset: 10, closeButton: false, maxWidth: '290px' })
      .setLngLat([lng, lat])
      .setHTML(html)
      .addTo(map);

    if (activePinnedPopup && activePinnedPopup !== pop) activePinnedPopup.remove();
    activePinnedPopup = pop;
    pop.on('close', () => {
      if (activePinnedPopup === pop) activePinnedPopup = null;
    });

    const el = pop.getElement();
    if (el) {
      el.querySelectorAll('button[data-heli-act]').forEach(btn => {
        btn.addEventListener('click', async () => {
          const act = btn.getAttribute('data-heli-act');
          if (act === 'copy') {
            try {
              await navigator.clipboard.writeText(coordsStr);
              btn.textContent = 'Copied ✓';
            } catch {
              btn.textContent = coordsStr;
            }
            return;
          }
          if (act === 'delete') {
            deleteHelipadById(h.id, name, pop);
            return;
          }
          if (act === 'weather') {
            openWeatherForPoint(lat, lng, name);
            pop.remove();
            return;
          }
          if (act === 'from' || act === 'to') {
            setRoutePanelOpen(true);
            switchRouteTab('manual');
            if (act === 'from') {
              routePlannerStops[0] = { name, lat, lng };
            } else {
              routePlannerStops[routePlannerStops.length - 1] = { name, lat, lng };
            }
            renderRoutePlannerStops();
            setRouteStatus(`Set ${act === 'from' ? 'departure' : 'destination'} to ${name}.`);
            pop.remove();
          }
        });
      });
    }
  }

  function ensureHelipadLayers() {
    if (!map.getSource('helipads-source')) {
      map.addSource('helipads-source', {
        type: 'geojson',
        data: buildHelipadsGeoJson(),
      });
    }
    if (!map.getLayer('helipads-dots-layer')) {
      map.addLayer({
        id: 'helipads-dots-layer',
        type: 'circle',
        source: 'helipads-source',
        layout: { visibility: helipadsVisible ? 'visible' : 'none' },
        paint: {
          'circle-color': '#DC2626',
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 6, 3.2, 10, 4.5, 13, 6, 16, 7.5],
          'circle-stroke-color': '#FFFFFF',
          'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 6, 0.8, 12, 1.5],
          'circle-opacity': 0.92,
        },
      });
    }
    if (!map.getLayer('helipads-labels-layer')) {
      map.addLayer({
        id: 'helipads-labels-layer',
        type: 'symbol',
        source: 'helipads-source',
        minzoom: 11,
        layout: {
          visibility: helipadsVisible ? 'visible' : 'none',
          'text-field': ['get', 'name'],
          'text-size': 11,
          'text-font': ['Open Sans Semibold', 'Arial Unicode MS Regular'],
          'text-offset': [0, 1.05],
          'text-anchor': 'top',
          'text-optional': true,
        },
        paint: {
          'text-color': '#7F1D1D',
          'text-halo-color': 'rgba(255,255,255,0.92)',
          'text-halo-width': 1.4,
        },
      });
    }
    if (!helipadsEventsBound) {
      helipadsEventsBound = true;
      map.on('click', 'helipads-dots-layer', (e) => {
        const f = e.features && e.features[0];
        if (!f || !f.properties) return;
        e.originalEvent.cancelBubble = true;
        openHelipadPopup(f.properties);
      });
      map.on('mouseenter', 'helipads-dots-layer', () => { map.getCanvas().style.cursor = 'pointer'; });
      map.on('mouseleave', 'helipads-dots-layer', () => { map.getCanvas().style.cursor = ''; });
    }
  }

  function updateHelipadsLayerData() {
    ensureHelipadLayers();
    const src = map.getSource('helipads-source');
    if (src) src.setData(buildHelipadsGeoJson());
    const vis = helipadsVisible ? 'visible' : 'none';
    if (map.getLayer('helipads-dots-layer')) map.setLayoutProperty('helipads-dots-layer', 'visibility', vis);
    if (map.getLayer('helipads-labels-layer')) map.setLayoutProperty('helipads-labels-layer', 'visibility', vis);
  }

  function renderHelipadList() {
    if (!helipadListEl) return;
    const all = Array.isArray(helipadsList) ? helipadsList : [];
    const q = (helipadSearchInput ? helipadSearchInput.value : '').trim().toLowerCase();
    const filtered = q
      ? all.filter(h =>
          String(h.name || '').toLowerCase().includes(q) ||
          String(h.icao_code || '').toLowerCase().includes(q) ||
          String(h.iata_code || '').toLowerCase().includes(q)
        )
      : all;

    if (helipadBarSub) {
      helipadBarSub.textContent = q
        ? `${filtered.length} of ${all.length} helipads matching "${q}"`
        : `${all.length} helipads across Nepal (click any dot or row)`;
    }

    if (filtered.length === 0) {
      helipadListEl.innerHTML = `<span class="route-empty-note">${all.length === 0 ? 'No helipads found.' : 'No matching helipads.'}</span>`;
      return;
    }

    helipadListEl.innerHTML = '';
    const MAX_SHOW = 200;
    filtered.slice(0, MAX_SHOW).forEach(h => {
      const wrap = document.createElement('div');
      wrap.className = 'helipad-item-wrap';
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'helipad-item';
      const code = h.icao_code || h.iata_code || '';
      const showCode = code && code.toLowerCase() !== String(h.name || '').toLowerCase();
      const dms = [h.lat_dms, h.lon_dms].filter(Boolean).join(', ');
      btn.innerHTML = `
        <div class="helipad-item-top">
          <span class="helipad-item-name"><span class="helipad-chip-dot"></span>${escapeHtml(h.name)}</span>
          ${showCode ? `<span class="helipad-item-code">${escapeHtml(code.slice(0, 18))}</span>` : ''}
        </div>
        <div class="helipad-item-sub">${Number(h.lat).toFixed(5)}, ${Number(h.lng).toFixed(5)}${dms ? ' · ' + escapeHtml(dms) : ''}${h.created_by_name ? ' · by ' + escapeHtml(h.created_by_name) : ''}</div>
      `;
      btn.addEventListener('click', () => {
        if (!helipadsVisible) setHelipadsVisible(true);
        map.flyTo({ center: [Number(h.lng), Number(h.lat)], zoom: Math.max(map.getZoom(), 14), essential: true });
        openHelipadPopup(h);
        if (window.innerWidth <= MOBILE_BREAKPOINT) setHelipadsMinimized(true);
      });
      wrap.appendChild(btn);

      if (canDeleteHelipad(h)) {
        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'helipad-del-row-btn';
        delBtn.title = 'Delete helipad you added';
        delBtn.textContent = '🗑️';
        delBtn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          deleteHelipadById(h.id, h.name, null);
        });
        wrap.appendChild(delBtn);
      }

      helipadListEl.appendChild(wrap);
    });
    if (filtered.length > MAX_SHOW) {
      const note = document.createElement('div');
      note.className = 'route-empty-note';
      note.style.padding = '5px 4px';
      note.textContent = `Showing first ${MAX_SHOW} of ${filtered.length}. Type above to filter.`;
      helipadListEl.appendChild(note);
    }
  }

  function setHelipadsMinimized(min) {
    helipadsMinimized = Boolean(min);
    if (helipadFloatingBar) helipadFloatingBar.classList.toggle('is-minimized', helipadsMinimized);
    if (helipadBarMinBtn) {
      helipadBarMinBtn.textContent = helipadsMinimized ? '+' : '−';
      helipadBarMinBtn.title = helipadsMinimized ? 'Expand' : 'Minimize';
    }
  }

  async function setHelipadsVisible(show) {
    helipadsVisible = Boolean(show);
    if (helipadToggleBtn) helipadToggleBtn.classList.toggle('active', helipadsVisible);
    if (helipadFloatingBar) helipadFloatingBar.style.display = helipadsVisible ? 'flex' : 'none';
    if (helipadsVisible) {
      setHelipadsMinimized(false);
      if (window.innerWidth <= MOBILE_BREAKPOINT) setPanelOpen(false);
      if (helipadBarSub) helipadBarSub.textContent = 'Loading helipads across Nepal…';
      await ensureHelipadsLoaded();
      updateHelipadsLayerData();
      renderHelipadList();
    } else {
      updateHelipadsLayerData();
    }
  }

  if (helipadToggleBtn) helipadToggleBtn.addEventListener('click', () => setHelipadsVisible(!helipadsVisible));
  if (helipadBarMinBtn) helipadBarMinBtn.addEventListener('click', () => setHelipadsMinimized(!helipadsMinimized));
  if (helipadBarTitleWrap) helipadBarTitleWrap.addEventListener('click', () => setHelipadsMinimized(!helipadsMinimized));
  if (helipadBarCloseBtn) helipadBarCloseBtn.addEventListener('click', () => {
    helipadPickMode = false;
    if (helipadPickMapBtn) helipadPickMapBtn.classList.remove('picking');
    map.getCanvas().style.cursor = '';
    setHelipadsVisible(false);
  });
  if (helipadSearchInput) helipadSearchInput.addEventListener('input', renderHelipadList);

  if (helipadAddToggleBtn && helipadAddForm) {
    helipadAddToggleBtn.addEventListener('click', () => {
      if (!currentUser) {
        openAuthModal('login', 'Sign in to add a new helipad.', () => {
          setHelipadsVisible(true);
          helipadAddForm.style.display = 'flex';
          setHelipadAddMsg('');
        });
        return;
      }
      const open = helipadAddForm.style.display === 'none';
      helipadAddForm.style.display = open ? 'flex' : 'none';
      setHelipadAddMsg('');
      if (open && helipadNewName) helipadNewName.focus();
      if (!open) {
        helipadPickMode = false;
        if (helipadPickMapBtn) helipadPickMapBtn.classList.remove('picking');
        map.getCanvas().style.cursor = '';
      }
    });
  }
  if (helipadAddCancelBtn && helipadAddForm) {
    helipadAddCancelBtn.addEventListener('click', () => {
      helipadAddForm.style.display = 'none';
      helipadAddForm.reset();
      helipadPickMode = false;
      if (helipadPickMapBtn) helipadPickMapBtn.classList.remove('picking');
      map.getCanvas().style.cursor = '';
      setHelipadAddMsg('');
    });
  }
  if (helipadPickMapBtn) {
    helipadPickMapBtn.addEventListener('click', () => {
      helipadPickMode = !helipadPickMode;
      helipadPickMapBtn.classList.toggle('picking', helipadPickMode);
      map.getCanvas().style.cursor = helipadPickMode ? 'crosshair' : '';
      if (helipadPickMode) {
        setHelipadAddMsg('Tap anywhere on the map to set Latitude & Longitude.');
        if (window.innerWidth <= MOBILE_BREAKPOINT) setHelipadsMinimized(true);
      } else {
        setHelipadAddMsg('');
      }
    });
  }
  if (helipadAddForm) {
    helipadAddForm.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      if (!currentUser) {
        openAuthModal('login', 'Sign in to add a helipad.');
        return;
      }
      const name = String(helipadNewName ? helipadNewName.value : '').trim();
      const lat = Number(helipadNewLat ? helipadNewLat.value : '');
      const lng = Number(helipadNewLng ? helipadNewLng.value : '');
      const icao_code = String(helipadNewIcao ? helipadNewIcao.value : '').trim();

      if (!name || !Number.isFinite(lat) || !Number.isFinite(lng)) {
        setHelipadAddMsg('Enter name and valid latitude & longitude.', true);
        return;
      }
      if (helipadAddSaveBtn) {
        helipadAddSaveBtn.disabled = true;
        helipadAddSaveBtn.textContent = 'Saving…';
      }
      setHelipadAddMsg('');
      try {
        const res = await fetch('/helipads', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name, lat, lng, icao_code }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.success || !data.helipad) {
          throw new Error(data.error || ('HTTP ' + res.status));
        }
        await ensureHelipadsLoaded();
        helipadsList.push(data.helipad);
        helipadsList.sort((a, b) => String(a.name).localeCompare(String(b.name)));
        updateHelipadsLayerData();
        renderHelipadList();
        helipadAddForm.reset();
        helipadAddForm.style.display = 'none';
        helipadPickMode = false;
        if (helipadPickMapBtn) helipadPickMapBtn.classList.remove('picking');
        map.getCanvas().style.cursor = '';
        map.flyTo({ center: [Number(data.helipad.lng), Number(data.helipad.lat)], zoom: Math.max(map.getZoom(), 14), essential: true });
        openHelipadPopup(data.helipad);
      } catch (err) {
        setHelipadAddMsg(err.message || 'Could not save helipad', true);
      } finally {
        if (helipadAddSaveBtn) {
          helipadAddSaveBtn.disabled = false;
          helipadAddSaveBtn.textContent = 'Save helipad';
        }
      }
    });
  }

  map.on('styledata', () => {
    if (!map.isStyleLoaded()) return;
    if (helipadsList && (!map.getSource('helipads-source') || !map.getLayer('helipads-dots-layer'))) {
      updateHelipadsLayerData();
    }
  });

  async function resolveStopNameToCoord(name) {
    const clean = String(name || '').trim();
    if (!clean) return null;
    const ql = clean.toLowerCase();

    // 1. Direct "lat, lng" string
    const cm = /^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/.exec(clean);
    if (cm) {
      const lat = Number(cm[1]);
      const lng = Number(cm[2]);
      if (lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) return { lat, lng };
    }

    // 2. Nepal Helipads database (/helipads)
    const helis = await ensureHelipadsLoaded();
    const heliExact =
      helis.find(h => h.name.toLowerCase() === ql) ||
      helis.find(h => String(h.icao_code || '').toLowerCase() === ql || String(h.iata_code || '').toLowerCase() === ql);
    if (heliExact) return { lat: Number(heliExact.lat), lng: Number(heliExact.lng) };
    const heliPartial = helis.find(h => h.name.toLowerCase().includes(ql) || ql.includes(h.name.toLowerCase()));
    if (heliPartial) return { lat: Number(heliPartial.lat), lng: Number(heliPartial.lng) };

    // 3. Saved DB locations
    const locs = await ensureRouteSavedLocations();
    const dbMatch = locs.find(l => l.name.toLowerCase() === ql) || locs.find(l => l.name.toLowerCase().includes(ql) || ql.includes(l.name.toLowerCase()));
    if (dbMatch) return { lat: Number(dbMatch.lat), lng: Number(dbMatch.lng) };

    // 4. Built-in Nepal aviation hubs fallback
    const hub = NEPAL_HUB_COORDS.find(h => h.keys.some(k => ql === k || ql.includes(k)));
    if (hub) return { lat: hub.lat, lng: hub.lng };

    // 5. Nominatim fallback biased to Nepal
    try {
      const url = `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(clean + ', Nepal')}&limit=1&accept-language=en`;
      const res = await fetch(url);
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data) && data[0] && Number.isFinite(Number(data[0].lat)) && Number.isFinite(Number(data[0].lon))) {
          return { lat: Number(data[0].lat), lng: Number(data[0].lon) };
        }
      }
    } catch {}
    return null;
  }

  function handleRouteMapPick(lngLat) {
    if (routeChooseMode) {
      const lat = Math.round(lngLat.lat * 1000000) / 1000000;
      const lng = Math.round(lngLat.lng * 1000000) / 1000000;
      const label = `${lat.toFixed(4)}, ${lng.toFixed(4)}`;

      const emptyIdx = routePlannerStops.findIndex(s =>
        (s.lat === null || s.lng === null || !Number.isFinite(s.lat) || !Number.isFinite(s.lng))
      );
      if (emptyIdx >= 0) {
        routePlannerStops[emptyIdx] = {
          name: routePlannerStops[emptyIdx].name.trim() || label,
          lat,
          lng,
        };
      } else {
        routePlannerStops.push({ name: label, lat, lng });
      }
      routeExactManualPath = true;
      redrawRoutePreview();
      renderRoutePlannerStops();
      const totalPts = getValidRoutePlannerStops().length;
      setRouteStatus(totalPts >= 2
        ? `${totalPts} points placed. Keep tapping or tap Done to analyze.`
        : `Point 1 set (${lat.toFixed(4)}, ${lng.toFixed(4)}). Tap next point.`);
      return true;
    }

    if (routePickingStopIdx < 0 || !routePlannerStops[routePickingStopIdx]) return false;
    const idx = routePickingStopIdx;
    routePlannerStops[idx].lat = Math.round(lngLat.lat * 1000000) / 1000000;
    routePlannerStops[idx].lng = Math.round(lngLat.lng * 1000000) / 1000000;
    if (!routePlannerStops[idx].name.trim()) {
      routePlannerStops[idx].name = `${routePlannerStops[idx].lat.toFixed(4)}, ${routePlannerStops[idx].lng.toFixed(4)}`;
    }
    routePickingStopIdx = -1;
    map.getCanvas().style.cursor = '';
    renderRoutePlannerStops();
    setRouteStatus(`Stop ${idx + 1} set to ${lngLat.lat.toFixed(5)}, ${lngLat.lng.toFixed(5)}`);
    return true;
  }

  function renderRoutePlannerStops() {
    if (!routePlannerStopsEl) return;
    routePlannerStopsEl.innerHTML = '';
    const canDel = routePlannerStops.length > 2;

    routePlannerStops.forEach((stop, idx) => {
      const isStart = idx === 0;
      const isEnd = idx === routePlannerStops.length - 1;
      const hasCoord = typeof stop.lat === 'number' && typeof stop.lng === 'number' && Number.isFinite(stop.lat) && Number.isFinite(stop.lng);
      const isPicking = routePickingStopIdx === idx;

      const wrap = document.createElement('div');
      wrap.className = 'route-stop-item';
      wrap.innerHTML = `
        <div class="route-stop-row">
          <span class="route-stop-badge ${isStart ? 'start' : isEnd ? 'end' : ''}">${idx + 1}</span>
          <input type="text" class="route-input" placeholder="${isStart ? 'From (e.g. Kathmandu or lat,lng)' : isEnd ? 'To (e.g. Lukla or lat,lng)' : 'Stop name or lat,lng'}" value="${escapeHtml(stop.name)}" data-rstop-input="${idx}" autocomplete="off" />
          <button type="button" class="route-stop-pick-btn ${isPicking ? 'picking' : ''}" data-rstop-pick="${idx}" title="${isPicking ? 'Tap map to place stop (click to cancel)' : 'Pick stop on map'}">📍</button>
          ${canDel ? `<button type="button" class="route-stop-del-btn" data-rstop-del="${idx}" title="Remove stop">×</button>` : ''}
        </div>
        <div class="route-stop-coord-hint ${hasCoord ? 'ok' : ''}">${isPicking ? 'Tap anywhere on the map to set this stop…' : hasCoord ? `✓ ${stop.lat.toFixed(5)}, ${stop.lng.toFixed(5)}` : 'Search place, paste lat,lng, or tap 📍'}</div>
        <div class="route-stop-suggest" id="routeSuggest_${idx}"></div>
      `;
      routePlannerStopsEl.appendChild(wrap);
    });

    routePlannerStopsEl.querySelectorAll('input[data-rstop-input]').forEach(inp => {
      const idx = Number(inp.getAttribute('data-rstop-input'));
      const suggestEl = document.getElementById(`routeSuggest_${idx}`);

      inp.addEventListener('input', () => {
        const val = inp.value;
        if (!routePlannerStops[idx]) return;
        routePlannerStops[idx].name = val;

        // Direct "lat, lng" paste updates coords instantly
        const cm = /^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/.exec(val.trim());
        if (cm) {
          const lat = Number(cm[1]);
          const lng = Number(cm[2]);
          if (lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
            routePlannerStops[idx].lat = lat;
            routePlannerStops[idx].lng = lng;
            const hint = inp.closest('.route-stop-item')?.querySelector('.route-stop-coord-hint');
            if (hint) {
              hint.className = 'route-stop-coord-hint ok';
              hint.textContent = `✓ ${lat.toFixed(5)}, ${lng.toFixed(5)}`;
            }
            if (suggestEl) suggestEl.classList.remove('open');
            return;
          }
        }

        // Clear stale coords when user types a new place name
        routePlannerStops[idx].lat = null;
        routePlannerStops[idx].lng = null;
        const hint = inp.closest('.route-stop-item')?.querySelector('.route-stop-coord-hint');
        if (hint) {
          hint.className = 'route-stop-coord-hint';
          hint.textContent = 'Search place, paste lat,lng, or tap 📍';
        }

        clearTimeout(routeSearchTimers[idx]);
        const q = val.trim();
        if (q.length < 2 || !suggestEl) {
          if (suggestEl) suggestEl.classList.remove('open');
          return;
        }

        routeSearchTimers[idx] = setTimeout(async () => {
          const ql = q.toLowerCase();
          const [helis, locs] = await Promise.all([
            ensureHelipadsLoaded(),
            ensureRouteSavedLocations(),
          ]);
          const items = [];
          const seenNames = new Set();

          // 1. Nepal Helipads DB matches (instant, exact coordinates)
          for (const h of helis) {
            const hay = `${h.name} ${h.icao_code || ''} ${h.iata_code || ''}`.toLowerCase();
            if (hay.includes(ql)) {
              const key = `${h.name.toLowerCase()}|${Number(h.lat).toFixed(4)}|${Number(h.lng).toFixed(4)}`;
              if (!seenNames.has(key)) {
                seenNames.add(key);
                const code = h.icao_code && h.icao_code.toLowerCase() !== h.name.toLowerCase() ? ` · ${h.icao_code}` : '';
                items.push({
                  title: h.name,
                  sub: `${Number(h.lat).toFixed(5)}, ${Number(h.lng).toFixed(5)}${code}`,
                  lat: Number(h.lat),
                  lng: Number(h.lng),
                  tag: 'heli',
                });
              }
            }
          }

          // 2. Saved DB locations
          for (const l of locs) {
            if (l.name.toLowerCase().includes(ql)) {
              items.push({
                title: l.name,
                sub: `${Number(l.lat).toFixed(5)}, ${Number(l.lng).toFixed(5)}`,
                lat: Number(l.lat),
                lng: Number(l.lng),
                tag: 'saved',
              });
            }
          }

          // 3. Fallback aviation hubs only if no helipad matches
          if (items.length === 0) {
            for (const h of NEPAL_HUB_COORDS) {
              if (h.name.toLowerCase().includes(ql) || h.keys.some(k => k.includes(ql))) {
                items.push({ title: h.name, sub: `${h.lat.toFixed(4)}, ${h.lng.toFixed(4)} · Heli/Airport`, lat: h.lat, lng: h.lng, tag: 'heli' });
              }
            }
          }

          // Show local DB matches immediately before Nominatim finishes
          const renderSuggestRows = (list) => {
            if (!suggestEl) return;
            if (list.length === 0) {
              suggestEl.classList.remove('open');
              return;
            }
            suggestEl.innerHTML = '';
            list.slice(0, 10).forEach(it => {
              const row = document.createElement('div');
              row.className = 'route-suggest-item';
              const tagHtml = it.tag === 'heli'
                ? '<span class="route-tag-heli">Helipad</span>'
                : it.tag === 'saved'
                  ? '<span class="route-tag-saved">Saved</span>'
                  : '';
              row.innerHTML = `${tagHtml}${escapeHtml(it.title)}<span class="route-suggest-sub">${escapeHtml(it.sub)}</span>`;
              row.addEventListener('click', () => {
                routePlannerStops[idx] = { name: it.title, lat: it.lat, lng: it.lng };
                suggestEl.classList.remove('open');
                renderRoutePlannerStops();
              });
              suggestEl.appendChild(row);
            });
            suggestEl.classList.add('open');
          };

          if (items.length > 0) renderSuggestRows(items);

          // 4. OpenStreetMap / Nominatim map search
          try {
            const url = `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(q)}&limit=4&accept-language=en&viewbox=80.0,30.5,88.3,26.2&bounded=0`;
            const res = await fetch(url);
            if (res.ok) {
              const data = await res.json();
              const osmItems = (Array.isArray(data) ? data : []).map(it => {
                const parts = String(it.display_name || '').split(',');
                return {
                  title: (parts[0] || q).trim(),
                  sub: parts.slice(1, 3).join(',').trim() || `${Number(it.lat).toFixed(4)}, ${Number(it.lon).toFixed(4)}`,
                  lat: Number(it.lat),
                  lng: Number(it.lon),
                  tag: 'map',
                };
              });
              renderSuggestRows([...items, ...osmItems]);
            }
          } catch {}
        }, 220);
      });
    });

    routePlannerStopsEl.querySelectorAll('button[data-rstop-pick]').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.getAttribute('data-rstop-pick'));
        if (routePickingStopIdx === idx) {
          routePickingStopIdx = -1;
          map.getCanvas().style.cursor = '';
        } else {
          routePickingStopIdx = idx;
          map.getCanvas().style.cursor = 'crosshair';
          setRouteStatus(`Tap on the map to set Stop ${idx + 1}.`);
          if (window.innerWidth <= MOBILE_BREAKPOINT) setRoutePanelMinimized(true);
        }
        renderRoutePlannerStops();
      });
    });

    routePlannerStopsEl.querySelectorAll('button[data-rstop-del]').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.getAttribute('data-rstop-del'));
        if (routePlannerStops.length > 2) {
          routePlannerStops.splice(idx, 1);
          if (routePickingStopIdx === idx) routePickingStopIdx = -1;
          renderRoutePlannerStops();
          redrawRoutePreview();
        }
      });
    });
  }

  async function fetchEbirdForCorridor(routePoints, corridorKm) {
    try {
      let data = birdsCacheByDays[14] || birdsCacheByDays[30] || birdsCacheByDays[7];
      if (!data) {
        const res = await fetch('/ebird?back=14');
        if (!res.ok) return null;
        data = await res.json();
        birdsCacheByDays[14] = data;
      }
      const obs = Array.isArray(data?.observations) ? data.observations : [];
      const inside = [];
      let totalBirds = 0;
      let criticalCount = 0;
      let highCount = 0;
      let largeFlocks = 0;

      for (const o of obs) {
        if (!Number.isFinite(Number(o.lat)) || !Number.isFinite(Number(o.lng))) continue;
        const d = pointToRouteDistanceKm(Number(o.lat), Number(o.lng), routePoints);
        if (d <= corridorKm) {
          const count = Math.max(1, Number(o.howMany) || 1);
          totalBirds += count;
          if (o.riskTier === 'critical') criticalCount++;
          else if (o.riskTier === 'high') highCount++;
          if (count >= 10) largeFlocks++;
          inside.push({
            ...o,
            howMany: count,
            distanceKm: Math.round(d * 100) / 100,
          });
        }
      }

      const tierScore = (t) => t === 'critical' ? 4 : t === 'high' ? 3 : t === 'moderate' ? 2 : 1;
      inside.sort((a, b) => tierScore(b.riskTier) - tierScore(a.riskTier) || b.howMany - a.howMany || a.distanceKm - b.distanceKm);

      return {
        windowDays: data?.windowDays || 14,
        totalSightings: inside.length,
        totalBirds,
        criticalCount,
        highCount,
        largeFlocks,
        alerts: inside.filter(o => o.riskTier === 'critical' || o.riskTier === 'high' || o.howMany >= 10).slice(0, 20),
        topAll: inside.slice(0, 20),
      };
    } catch {
      return null;
    }
  }

  function renderRouteResults(data, ebirdSummary) {
    if (!routeResultsEl) return;
    const sum = data.summary || {};
    const c = sum.counts || {};
    const ebirdCritical = ebirdSummary ? (ebirdSummary.criticalCount + ebirdSummary.highCount + ebirdSummary.largeFlocks) : 0;
    const overallLevel =
      sum.riskLevel === 'high' || (ebirdSummary && (ebirdSummary.criticalCount > 0 || ebirdSummary.totalBirds >= 80))
        ? 'high'
        : sum.riskLevel === 'caution' || ebirdCritical > 0
          ? 'caution'
          : 'clear';

    const levelLabel = overallLevel === 'high' ? '⚠ HIGH RISK CORRIDOR' : overallLevel === 'caution' ? '▲ CAUTION ADVISED' : '✓ CORRIDOR CLEAR';
    const srcLabel = sum.routeSource === 'historical'
      ? `Historical (${sum.matchedFlights} track${sum.matchedFlights === 1 ? '' : 's'})`
      : sum.routeSource === 'ai'
        ? 'AI-assisted path'
        : sum.routeSource === 'mixed'
          ? 'Mixed route'
          : data.hasFleetAccess
            ? 'Direct (no DB track)'
            : 'Direct line';

    const altLine = sum.avgAltM ? ` · Avg alt ~${sum.avgAltM.toLocaleString()} m (${Math.round(sum.avgAltM * 3.28084).toLocaleString()} ft)` : '';
    const fleetNote = !data.hasFleetAccess ? '<div style="font-size:10px;opacity:0.85;margin-top:2px;">Sign in with Fleet access to match previous aircraft tracks from DB.</div>' : '';

    const htCross = c.htCrossings || 0;
    const cableCross = c.cablesCrossing || 0;
    const totalCross = htCross + cableCross;
    const wireCount = (c.htLines || 0) + (c.cables || 0);

    let html = `
      <div class="route-brief-banner ${overallLevel}">
        <div class="route-brief-head">
          <span>${levelLabel}</span>
          <span class="route-source-pill">${escapeHtml(srcLabel)}</span>
        </div>
        <div class="route-brief-meta">
          <strong>${sum.totalDistanceKm} km</strong> (~${sum.estimatedMinutes} min est.) · ±${data.corridorKm} km corridor${escapeHtml(altLine)}
          ${fleetNote}
        </div>
      </div>
      <div class="route-stats-grid">
        <div class="route-stat-box">
          <div class="route-stat-num ${c.highHazards > 0 ? 'alert' : ''}">${c.hazards || 0}</div>
          <div class="route-stat-lbl">Hazard logs</div>
        </div>
        <div class="route-stat-box">
          <div class="route-stat-num ${totalCross > 0 ? 'alert' : wireCount > 0 ? 'warn' : ''}">${wireCount}${totalCross > 0 ? ` (${totalCross}✕)` : ''}</div>
          <div class="route-stat-lbl">HT / Cables</div>
        </div>
        <div class="route-stat-box">
          <div class="route-stat-num ${c.birdStrikes > 0 ? 'alert' : ''}">${c.birdStrikes || 0}</div>
          <div class="route-stat-lbl">Bird strikes</div>
        </div>
        <div class="route-stat-box">
          <div class="route-stat-num ${ebirdSummary && ebirdSummary.criticalCount > 0 ? 'alert' : ebirdCritical > 0 ? 'warn' : ''}">${ebirdSummary ? ebirdSummary.totalBirds : '—'}</div>
          <div class="route-stat-lbl">eBird (${ebirdSummary ? ebirdSummary.windowDays + 'd' : 'n/a'})</div>
        </div>
      </div>
      <button type="button" class="route-ai-trigger-btn" id="routeAiBriefBtn">Pre-Flight Brief</button>
      <div id="routeAiCardSlot"></div>
    `;

    // Section: High Tension & Cable Lines
    const combinedWires = [
      ...(data.htLines || []).map(h => ({ ...h, kind: 'HT Line' })),
      ...(data.cables || []).map(cb => ({ ...cb, kind: cb.group || 'Cable' })),
    ];
    html += `<div class="route-section ${combinedWires.length === 0 ? 'collapsed' : ''}">
      <div class="route-section-hdr" data-rsec-toggle="1">
        <span>⚡ High Tension &amp; Cable Lines (${wireCount})</span>
        <span>${totalCross > 0 ? `<span class="route-badge cross">${totalCross} crossing</span>` : '▾'}</span>
      </div>
      <div class="route-section-list">`;
    if (combinedWires.length === 0) {
      html += `<div class="route-empty-note" style="padding:7px 9px;">No logged HT or cable lines within ±${data.corridorKm} km.</div>`;
    } else {
      for (const w of combinedWires) {
        html += `<button type="button" class="route-alert-item" data-fly-lat="${w.closestPoint.lat}" data-fly-lng="${w.closestPoint.lng}" data-fly-zoom="14">
          <div class="route-alert-top">
            <span>${escapeHtml(w.name)}</span>
            <span class="route-badge ${w.crossesRoute ? 'cross' : 'med'}">${w.crossesRoute ? 'CROSSES ROUTE' : w.distanceKm.toFixed(2) + ' km'}</span>
          </div>
          <div class="route-alert-sub">${escapeHtml(w.kind)} · ~${w.alongKm} km along route</div>
        </button>`;
      }
      if (c.cables > (data.cables || []).length) {
        html += `<div class="route-empty-note" style="padding:6px 9px;">Showing closest ${(data.cables || []).length} of ${c.cables} cable lines.</div>`;
      }
    }
    html += `</div></div>`;

    // Section: Sector Hazard Logs
    const hazards = data.hazards || [];
    html += `<div class="route-section ${hazards.length === 0 ? 'collapsed' : ''}">
      <div class="route-section-hdr" data-rsec-toggle="1">
        <span>⚠️ Sector Hazard Logs (${hazards.length})</span>
        <span>${c.highHazards > 0 ? `<span class="route-badge high">${c.highHazards} High</span>` : '▾'}</span>
      </div>
      <div class="route-section-list">`;
    if (hazards.length === 0) {
      html += `<div class="route-empty-note" style="padding:7px 9px;">No hazard logs within ±${data.corridorKm} km.</div>`;
    } else {
      for (const h of hazards) {
        const badgeCls = h.overallRisk === 'High' ? 'high' : h.overallRisk === 'Medium' ? 'med' : 'low';
        const notes = h.remarks ? ` · ${h.remarks.slice(0, 75)}${h.remarks.length > 75 ? '…' : ''}` : '';
        html += `<button type="button" class="route-alert-item" data-fly-lat="${h.lat}" data-fly-lng="${h.lng}" data-fly-zoom="14" data-open-pin="${h.id}">
          <div class="route-alert-top">
            <span>${escapeHtml(h.location_name)}</span>
            <span class="route-badge ${badgeCls}">${escapeHtml(h.overallRisk)} · ${h.distanceKm.toFixed(1)} km</span>
          </div>
          <div class="route-alert-sub">PIC: ${escapeHtml(h.pic)} · ~${h.alongKm} km along route${escapeHtml(notes)}</div>
        </button>`;
      }
    }
    html += `</div></div>`;

    // Section: Logged Bird Strikes
    const strikes = data.birdStrikes || [];
    html += `<div class="route-section ${strikes.length === 0 ? 'collapsed' : ''}">
      <div class="route-section-hdr" data-rsec-toggle="1">
        <span>🦅 Logged Bird Strikes (${strikes.length})</span>
        <span>▾</span>
      </div>
      <div class="route-section-list">`;
    if (strikes.length === 0) {
      html += `<div class="route-empty-note" style="padding:7px 9px;">No bird strike logs within ±${data.corridorKm} km.</div>`;
    } else {
      for (const b of strikes) {
        const meta = [b.bird_type, b.bird_count ? `${b.bird_count} bird(s)` : '', b.altitude].filter(Boolean).join(' · ');
        html += `<button type="button" class="route-alert-item" data-fly-lat="${b.lat}" data-fly-lng="${b.lng}" data-fly-zoom="14">
          <div class="route-alert-top">
            <span>${escapeHtml(b.title)}</span>
            <span class="route-badge high">${b.distanceKm.toFixed(1)} km</span>
          </div>
          <div class="route-alert-sub">${escapeHtml(meta || b.location_name || 'Bird strike')}${b.description ? ' — ' + escapeHtml(b.description.slice(0, 60)) : ''}</div>
        </button>`;
      }
    }
    html += `</div></div>`;

    // Section: Live eBird Activity
    const eAlerts = ebirdSummary ? (ebirdSummary.alerts.length > 0 ? ebirdSummary.alerts : ebirdSummary.topAll) : [];
    html += `<div class="route-section ${!ebirdSummary || ebirdSummary.totalSightings === 0 ? 'collapsed' : ''}">
      <div class="route-section-hdr" data-rsec-toggle="1">
        <span>🐦 Live Bird Activity (${ebirdSummary ? `${ebirdSummary.totalBirds} birds / ${ebirdSummary.totalSightings} obs` : 'unavailable'})</span>
        <span>${ebirdSummary && ebirdSummary.criticalCount > 0 ? `<span class="route-badge high">${ebirdSummary.criticalCount} Vulture</span>` : '▾'}</span>
      </div>
      <div class="route-section-list">`;
    if (!ebirdSummary) {
      html += `<div class="route-empty-note" style="padding:7px 9px;">Could not load live eBird sightings right now.</div>`;
    } else if (eAlerts.length === 0) {
      html += `<div class="route-empty-note" style="padding:7px 9px;">No recent eBird sightings within ±${data.corridorKm} km.</div>`;
    } else {
      for (const o of eAlerts) {
        const bCls = o.riskTier === 'critical' ? 'high' : (o.riskTier === 'high' || o.howMany >= 10) ? 'med' : 'low';
        const tag = o.riskTier === 'critical' ? 'VULTURE' : o.riskTier === 'high' ? 'RAPTOR' : o.howMany >= 10 ? 'FLOCK' : 'OBS';
        html += `<button type="button" class="route-alert-item" data-fly-lat="${o.lat}" data-fly-lng="${o.lng}" data-fly-zoom="12">
          <div class="route-alert-top">
            <span>${escapeHtml(o.comName)} (×${o.howMany})</span>
            <span class="route-badge ${bCls}">${tag} · ${o.distanceKm.toFixed(1)} km</span>
          </div>
          <div class="route-alert-sub">${escapeHtml(o.locName || '')}${o.obsDt ? ' · ' + escapeHtml(o.obsDt) : ''}</div>
        </button>`;
      }
    }
    html += `</div></div>`;

    routeResultsEl.innerHTML = html;
    routeResultsEl.style.display = 'flex';

    // Wire AI Pre-Flight Brief button (Cloudflare Workers AI + live Open-Meteo weather)
    const aiBtn = document.getElementById('routeAiBriefBtn');
    const aiSlot = document.getElementById('routeAiCardSlot');
    if (aiBtn && aiSlot) {
      aiBtn.addEventListener('click', async () => {
        aiBtn.disabled = true;
        aiBtn.textContent = 'Preparing Pre-Flight Brief…';
        try {
          const res = await fetch('/route-ai-brief', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              stops: data.stops || [],
              routePoints: (data.routePoints || []).filter((_, i, a) => i === 0 || i === a.length - 1 || i === Math.floor(a.length / 2)),
              corridorKm: data.corridorKm,
              summary: data.summary,
              hazards: data.hazards || [],
              htLines: data.htLines || [],
              cables: data.cables || [],
              birdStrikes: data.birdStrikes || [],
              ebird: ebirdSummary || null,
            }),
          });
          const out = await res.json().catch(() => ({}));
          if (!res.ok || !out.success || !out.brief) {
            throw new Error(out.error || ('HTTP ' + res.status));
          }
          const b = out.brief;
          const vCls = String(b.verdict || '').includes('HIGH') ? 'high' : String(b.verdict || '').includes('CAUTION') ? 'med' : 'low';
          const wxCards = (Array.isArray(out.weather) ? out.weather : []).map(w => `
            <div class="route-ai-wx-box">
              <div class="route-ai-wx-lbl">${escapeHtml(w.label)}</div>
              <div>${w.windKt ?? '—'}/${w.gustKt ?? '—'} kt</div>
              <div>${w.tempC ?? '—'}°C · Cld ${w.cloudLowPct ?? '—'}%</div>
              <div>700h: ${w.wind700Kt ?? '—'} kt</div>
            </div>
          `).join('');
          const threatsHtml = (Array.isArray(b.topThreats) ? b.topThreats : []).map(t => `<li>${escapeHtml(t)}</li>`).join('');
          const checkHtml = (Array.isArray(b.checklist) ? b.checklist : []).map(ch => `<li>${escapeHtml(ch)}</li>`).join('');
          aiSlot.innerHTML = `
            <div class="route-ai-card">
              <div class="route-ai-hdr">
                <span class="route-ai-title">Pre-Flight Brief</span>
                <div style="display:flex;gap:4px;align-items:center;flex-wrap:wrap;">
                  <span class="route-badge ${vCls}">${escapeHtml(b.verdict || 'CAUTION')}</span>
                  <span class="route-ai-pill">${escapeHtml(out.model || 'Workers AI')}</span>
                  <button type="button" class="route-ai-max-btn" data-brief-max="1" title="Maximize Pre-Flight Brief">⤢ Maximize</button>
                </div>
              </div>
              <p class="route-ai-summary">${escapeHtml(b.summary || '')}</p>
              ${wxCards ? `<div class="route-ai-subhead">Route Weather (Dep / Mid / Dest)</div><div class="route-ai-wx-grid">${wxCards}</div>` : ''}
              ${b.weatherSummary ? `<p class="route-ai-summary">${escapeHtml(b.weatherSummary)}</p>` : ''}
              ${threatsHtml ? `<div class="route-ai-subhead">Top Threats</div><ul class="route-ai-list">${threatsHtml}</ul>` : ''}
              ${checkHtml ? `<div class="route-ai-subhead">Pre-Flight Checklist</div><ul class="route-ai-list">${checkHtml}</ul>` : ''}
              ${out.aiNote ? `<div class="route-ai-note">${escapeHtml(out.aiNote)}</div>` : ''}
              <div class="route-ai-note">${escapeHtml(out.advisoryNote || 'Advisory only — PIC retains final authority.')}</div>
            </div>
          `;
          const maxBtn = aiSlot.querySelector('[data-brief-max]');
          if (maxBtn) {
            maxBtn.addEventListener('click', () => {
              const modalOverlay = document.getElementById('briefModalOverlay');
              const modalBody = document.getElementById('briefModalBody');
              const modalTitle = document.getElementById('briefModalTitle');
              const cardEl = aiSlot.querySelector('.route-ai-card');
              if (!modalOverlay || !modalBody || !cardEl) return;
              const fromName = (data.stops && data.stops[0]?.name) || 'Start';
              const toName = (data.stops && data.stops[data.stops.length - 1]?.name) || 'Dest';
              if (modalTitle) modalTitle.textContent = `🧭 Pre-Flight Brief · ${fromName} → ${toName}`;
              modalBody.innerHTML = cardEl.outerHTML;
              modalOverlay.classList.add('open');
            });
          }
          aiBtn.textContent = 'Pre-Flight Brief';
        } catch (err) {
          aiSlot.innerHTML = `<div class="route-status-msg err">Pre-Flight Brief failed: ${escapeHtml(err.message || 'Unknown error')}</div>`;
          aiBtn.textContent = 'Pre-Flight Brief';
        } finally {
          aiBtn.disabled = false;
        }
      });
    }

    // Collapsible headers
    routeResultsEl.querySelectorAll('[data-rsec-toggle]').forEach(hdr => {
      hdr.addEventListener('click', () => {
        hdr.closest('.route-section')?.classList.toggle('collapsed');
      });
    });

    // Clickable fly-to alert rows
    routeResultsEl.querySelectorAll('button[data-fly-lat]').forEach(btn => {
      btn.addEventListener('click', () => {
        const lat = Number(btn.getAttribute('data-fly-lat'));
        const lng = Number(btn.getAttribute('data-fly-lng'));
        const z = Number(btn.getAttribute('data-fly-zoom')) || 13;
        const pinId = btn.getAttribute('data-open-pin');
        if (Number.isFinite(lat) && Number.isFinite(lng)) {
          map.flyTo({ center: [lng, lat], zoom: Math.max(map.getZoom(), z), essential: true });
          if (pinId && savedMarkers[pinId] && savedMarkers[pinId]._popup) {
            if (activePinnedPopup && activePinnedPopup !== savedMarkers[pinId]._popup) activePinnedPopup.remove();
            activePinnedPopup = savedMarkers[pinId]._popup;
            savedMarkers[pinId]._popup.addTo(map);
          }
          if (window.innerWidth <= MOBILE_BREAKPOINT) setRoutePanelMinimized(true);
        }
      });
    });

    if (routeBarSub) {
      const fromN = (data.stops && data.stops[0]?.name) || 'Start';
      const toN = (data.stops && data.stops[data.stops.length - 1]?.name) || 'Dest';
      routeBarSub.textContent = `${fromN} → ${toN} · ${sum.totalDistanceKm} km · ${overallLevel.toUpperCase()}`;
    }
  }

  async function runRouteAnalysis() {
    if (!routeAnalyzeBtn) return;
    routeAnalyzeBtn.disabled = true;
    routeAnalyzeBtn.textContent = 'Analyzing route & corridor…';
    setRouteStatus('Resolving stop coordinates…');

    try {
      const resolvedStops = [];
      for (let i = 0; i < routePlannerStops.length; i++) {
        const s = routePlannerStops[i];
        const cleanName = String(s.name || '').trim();
        if (!cleanName && (s.lat === null || s.lng === null)) continue;
        let lat = s.lat;
        let lng = s.lng;
        if (lat === null || lng === null || !Number.isFinite(lat) || !Number.isFinite(lng)) {
          const found = await resolveStopNameToCoord(cleanName);
          if (!found) {
            throw new Error(`Could not find coordinates for "${cleanName || 'Stop ' + (i + 1)}". Pick it on the map (📍) or enter lat,lng.`);
          }
          lat = found.lat;
          lng = found.lng;
          routePlannerStops[i].lat = lat;
          routePlannerStops[i].lng = lng;
        }
        resolvedStops.push({ name: cleanName || `Stop ${resolvedStops.length + 1}`, lat, lng });
      }
      renderRoutePlannerStops();

      if (resolvedStops.length < 2) {
        throw new Error('Enter at least 2 route stops (From and To).');
      }

      setRouteStatus(`Matching previous tracks & checking ±${routeCorridorKm} km corridor…`);
      const res = await fetch('/route-analysis', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          stops: resolvedStops,
          corridorKm: routeCorridorKm,
          exactPath: routeExactManualPath,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || ('HTTP ' + res.status));

      if (routeChooseMode) {
        routeChooseMode = false;
        map.getCanvas().style.cursor = '';
        updateRouteChooseUi();
      }
      routeLastAnalysis = data;
      clearRoutePreviewMarkers();
      if (map.getSource('route-preview-source')) {
        map.getSource('route-preview-source').setData({ type: 'FeatureCollection', features: [] });
      }
      redrawRouteOnMap();

      // Fit map bounds around the analyzed route + corridor padding
      if (Array.isArray(data.routePoints) && data.routePoints.length >= 2) {
        const bounds = new maplibregl.LngLatBounds();
        data.routePoints.forEach(p => bounds.extend([p.lng, p.lat]));
        map.fitBounds(bounds, {
          padding: { top: 80, bottom: 70, left: window.innerWidth > MOBILE_BREAKPOINT ? 430 : 40, right: 60 },
          maxZoom: 12,
          duration: 850,
        });
      }

      // Check live eBird sightings in the same corridor
      setRouteStatus('Checking live bird activity (eBird)…');
      const ebirdSummary = await fetchEbirdForCorridor(data.routePoints, data.corridorKm);

      setRouteStatus('');
      renderRouteResults(data, ebirdSummary);
    } catch (err) {
      setRouteStatus(err.message || 'Route analysis failed', true);
    } finally {
      routeAnalyzeBtn.disabled = false;
      routeAnalyzeBtn.textContent = 'Analyze Route & Hazards';
    }
  }

  async function loadRouteSchedules(dateOverride) {
    if (!routeSchedList) return;
    if (!canViewFleet()) {
      routeSchedList.innerHTML = `<div class="route-empty-note">${currentUser ? 'Approved Live Fleet or Approver access is required to load scheduled flights.' : 'Sign in with Live Fleet access to load flights from the Viber schedule.'}</div>`;
      return;
    }
    routeSchedList.innerHTML = '<div class="route-empty-note">Loading flight schedules…</div>';
    try {
      const qs = new URLSearchParams();
      if (dateOverride) qs.set('date', dateOverride);
      const res = await fetch('/route-analysis' + (qs.toString() ? '?' + qs.toString() : ''));
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || ('HTTP ' + res.status));
      if (routeSchedDateInput && !routeSchedDateInput.value && data.tomorrowNpt) {
        routeSchedDateInput.value = data.tomorrowNpt;
      }
      const list = Array.isArray(data.schedules) ? data.schedules : [];
      if (list.length === 0) {
        routeSchedList.innerHTML = '<div class="route-empty-note">No scheduled flights found for this date. Clear date to see recent/upcoming flights.</div>';
        return;
      }
      routeSchedList.innerHTML = '';
      list.forEach(sc => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'route-sched-card';
        const routeTxt = (sc.stops || []).map(s => s.name).join(' → ');
        const coordCount = (sc.stops || []).filter(s => typeof s.lat === 'number' && typeof s.lng === 'number').length;
        btn.innerHTML = `
          <div class="route-sched-card-top">
            <span>${escapeHtml(sc.flight_date)}${sc.flight_time ? ' · ' + escapeHtml(sc.flight_time) : ''}</span>
            <span>${escapeHtml(sc.aircraft)}</span>
          </div>
          <div class="route-sched-card-route">${escapeHtml(routeTxt)}</div>
          <div class="route-sched-card-meta">Pilot: ${escapeHtml(sc.pilot_name)}${coordCount > 0 ? ` · ${coordCount} coords saved` : ''}</div>
        `;
        btn.addEventListener('click', () => {
          routePlannerStops = (sc.stops || []).map(s => ({
            name: String(s.name || '').trim(),
            lat: typeof s.lat === 'number' && Number.isFinite(s.lat) ? s.lat : null,
            lng: typeof s.lng === 'number' && Number.isFinite(s.lng) ? s.lng : null,
          }));
          if (routePlannerStops.length < 2) {
            routePlannerStops = [
              { name: sc.from_location || '', lat: null, lng: null },
              { name: sc.to_location || '', lat: null, lng: null },
            ];
          }
          routeExactManualPath = false;
          if (routeChooseMode) setRouteChooseMode(false);
          switchRouteTab('manual');
          renderRoutePlannerStops();
          runRouteAnalysis();
        });
        routeSchedList.appendChild(btn);
      });
    } catch (err) {
      routeSchedList.innerHTML = `<div class="route-empty-note" style="color:#C5221F;">${escapeHtml(err.message || 'Could not load schedules')}</div>`;
    }
  }

  function switchRouteTab(tab) {
    routeActiveTab = tab;
    document.querySelectorAll('button[data-route-tab]').forEach(b => {
      b.classList.toggle('active', b.getAttribute('data-route-tab') === tab);
    });
    if (routeTabManual) routeTabManual.style.display = tab === 'manual' ? 'flex' : 'none';
    if (routeTabSchedule) routeTabSchedule.style.display = tab === 'schedule' ? 'flex' : 'none';
    if (tab === 'schedule') {
      if (routeChooseMode) setRouteChooseMode(false);
      loadRouteSchedules(routeSchedDateInput ? routeSchedDateInput.value : '');
    }
  }

  function setRoutePanelMinimized(min) {
    routePanelMinimized = Boolean(min);
    if (routeFloatingBar) routeFloatingBar.classList.toggle('is-minimized', routePanelMinimized);
    if (routeBarMinBtn) {
      routeBarMinBtn.textContent = routePanelMinimized ? '+' : '−';
      routeBarMinBtn.title = routePanelMinimized ? 'Expand' : 'Minimize';
    }
  }

  function setRoutePanelOpen(open) {
    routePanelOpen = Boolean(open);
    if (routePlanBtn) routePlanBtn.classList.toggle('active', routePanelOpen);
    if (routeFloatingBar) routeFloatingBar.style.display = routePanelOpen ? 'flex' : 'none';
    if (routePanelOpen) {
      setRoutePanelMinimized(false);
      // Collapse left control drawer when opening route panel so screen stays clean
      if (window.innerWidth <= MOBILE_BREAKPOINT) setPanelOpen(false);
      renderRoutePlannerStops();
    } else {
      if (routeChooseMode) setRouteChooseMode(false);
      if (routePickingStopIdx >= 0) {
        routePickingStopIdx = -1;
        map.getCanvas().style.cursor = '';
      }
    }
  }

  if (routePlanBtn) routePlanBtn.addEventListener('click', () => setRoutePanelOpen(!routePanelOpen));
  if (routeBarMinBtn) routeBarMinBtn.addEventListener('click', () => setRoutePanelMinimized(!routePanelMinimized));
  if (routeBarTitleWrap) routeBarTitleWrap.addEventListener('click', () => setRoutePanelMinimized(!routePanelMinimized));
  if (routeBarCloseBtn) routeBarCloseBtn.addEventListener('click', () => setRoutePanelOpen(false));

  document.querySelectorAll('button[data-route-tab]').forEach(btn => {
    btn.addEventListener('click', () => switchRouteTab(btn.getAttribute('data-route-tab') || 'manual'));
  });

  if (routeSchedDateInput) {
    routeSchedDateInput.addEventListener('change', () => loadRouteSchedules(routeSchedDateInput.value));
  }
  if (routeSchedRefreshBtn) {
    routeSchedRefreshBtn.addEventListener('click', () => loadRouteSchedules(routeSchedDateInput ? routeSchedDateInput.value : ''));
  }

  if (routeAddStopBtn) {
    routeAddStopBtn.addEventListener('click', () => {
      routePlannerStops.push({ name: '', lat: null, lng: null });
      renderRoutePlannerStops();
    });
  }
  if (routeSwapStopsBtn) {
    routeSwapStopsBtn.addEventListener('click', () => {
      routePlannerStops.reverse();
      renderRoutePlannerStops();
      redrawRoutePreview();
    });
  }
  if (routeClearBtn) {
    routeClearBtn.addEventListener('click', () => {
      routePlannerStops = [
        { name: '', lat: null, lng: null },
        { name: '', lat: null, lng: null },
      ];
      routePickingStopIdx = -1;
      routeChooseMode = false;
      routeExactManualPath = false;
      map.getCanvas().style.cursor = '';
      renderRoutePlannerStops();
      clearRouteAnalysis();
    });
  }
  if (routeChooseModeBtn) {
    routeChooseModeBtn.addEventListener('click', () => {
      setRouteChooseMode(!routeChooseMode);
    });
  }
  if (routeChooseUndoBtn) {
    routeChooseUndoBtn.addEventListener('click', () => {
      for (let i = routePlannerStops.length - 1; i >= 0; i--) {
        const s = routePlannerStops[i];
        if (typeof s.lat === 'number' && typeof s.lng === 'number' && Number.isFinite(s.lat) && Number.isFinite(s.lng)) {
          if (routePlannerStops.length > 2) {
            routePlannerStops.splice(i, 1);
          } else {
            routePlannerStops[i] = { name: '', lat: null, lng: null };
          }
          break;
        }
      }
      redrawRoutePreview();
      renderRoutePlannerStops();
    });
  }
  if (routeChooseDoneBtn) {
    routeChooseDoneBtn.addEventListener('click', () => {
      setRouteChooseMode(false);
      setRoutePanelMinimized(false);
    });
  }
  if (routeChooseCancelBtn) {
    routeChooseCancelBtn.addEventListener('click', () => {
      setRouteChooseMode(false);
      setRoutePanelMinimized(false);
    });
  }

  function setCorridorKm(val) {
    const n = Math.max(1, Math.min(15, Number(val) || 5.5));
    routeCorridorKm = n;
    if (routeCorridorRange) routeCorridorRange.value = String(n);
    if (routeCorridorVal) routeCorridorVal.textContent = `${n} km`;
    document.querySelectorAll('button[data-corridor]').forEach(b => {
      b.classList.toggle('active', Number(b.getAttribute('data-corridor')) === n);
    });
  }

  if (routeCorridorRange) {
    routeCorridorRange.addEventListener('input', () => setCorridorKm(routeCorridorRange.value));
  }
  document.querySelectorAll('button[data-corridor]').forEach(btn => {
    btn.addEventListener('click', () => setCorridorKm(btn.getAttribute('data-corridor')));
  });

  if (routeAnalyzeBtn) {
    routeAnalyzeBtn.addEventListener('click', runRouteAnalysis);
  }

  const briefModalOverlay = document.getElementById('briefModalOverlay');
  const briefModalCloseBtn = document.getElementById('briefModalCloseBtn');
  if (briefModalCloseBtn && briefModalOverlay) {
    briefModalCloseBtn.addEventListener('click', () => briefModalOverlay.classList.remove('open'));
  }
  if (briefModalOverlay) {
    briefModalOverlay.addEventListener('click', (e) => {
      if (e.target === briefModalOverlay) briefModalOverlay.classList.remove('open');
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && briefModalOverlay.classList.contains('open')) {
        briefModalOverlay.classList.remove('open');
      }
    });
  }

  document.addEventListener('click', (e) => {
    if (!routePlannerStopsEl || routePlannerStopsEl.contains(e.target)) return;
    routePlannerStopsEl.querySelectorAll('.route-stop-suggest.open').forEach(el => el.classList.remove('open'));
  });

  async function maybeOpenScheduleDeepLink(scheduleId) {
    if (!scheduleId || !Number.isFinite(Number(scheduleId))) return;
    setRoutePanelOpen(true);
    if (!canViewFleet()) {
      setRouteStatus('Sign in with approved Live Fleet access to load this scheduled flight.', true);
      return;
    }
    try {
      const res = await fetch('/route-analysis?scheduleId=' + encodeURIComponent(scheduleId));
      const data = await res.json().catch(() => ({}));
      const sc = data && Array.isArray(data.schedules) ? data.schedules[0] : null;
      if (!sc) {
        setRouteStatus('Scheduled flight not found.', true);
        return;
      }
      routePlannerStops = (sc.stops || []).map(s => ({
        name: String(s.name || '').trim(),
        lat: typeof s.lat === 'number' && Number.isFinite(s.lat) ? s.lat : null,
        lng: typeof s.lng === 'number' && Number.isFinite(s.lng) ? s.lng : null,
      }));
      routeExactManualPath = false;
      renderRoutePlannerStops();
      await runRouteAnalysis();
    } catch (err) {
      setRouteStatus(err.message || 'Could not load schedule.', true);
    }
  }

  // ── Aviation Weather & Winds Aloft (Windy Point Forecast API v2 / Open-Meteo fallback) ──
  const weatherToggleBtn = document.getElementById('weatherToggleBtn');
  const weatherFloatingBar = document.getElementById('weatherFloatingBar');
  const weatherBarTitleWrap = document.getElementById('weatherBarTitleWrap');
  const weatherBarSub = document.getElementById('weatherBarSub');
  const weatherRefreshBtn = document.getElementById('weatherRefreshBtn');
  const weatherBarMinBtn = document.getElementById('weatherBarMinBtn');
  const weatherBarCloseBtn = document.getElementById('weatherBarCloseBtn');
  const weatherPickMapBtn = document.getElementById('weatherPickMapBtn');
  const weatherCenterBtn = document.getElementById('weatherCenterBtn');
  const weatherWindyExtLink = document.getElementById('weatherWindyExtLink');
  const openWindyLiveBtn = document.getElementById('openWindyLiveBtn');
  const windyModalOverlay = document.getElementById('windyModalOverlay');
  const windyModalFrame = document.getElementById('windyModalFrame');
  const windyModalTitle = document.getElementById('windyModalTitle');
  const windyModalExtLink = document.getElementById('windyModalExtLink');
  const windyModalCloseBtn = document.getElementById('windyModalCloseBtn');
  const weatherSourceBadge = document.getElementById('weatherSourceBadge');
  const weatherUpdatedLbl = document.getElementById('weatherUpdatedLbl');
  const weatherPointContent = document.getElementById('weatherPointContent');
  const weatherLegendRow = document.getElementById('weatherLegendRow');
  const weatherLegendMin = document.getElementById('weatherLegendMin');
  const weatherLegendMax = document.getElementById('weatherLegendMax');
  const weatherLegendBar = document.getElementById('weatherLegendBar');
  const weatherOpacityRange = document.getElementById('weatherOpacityRange');

  let weatherVisible = false;
  let weatherMinimized = false;
  let weatherPickMode = false;
  let weatherHubMarkers = [];
  let weatherActiveTarget = { lat: 27.6966, lng: 85.3591, name: 'Kathmandu (VNKT)' };
  let weatherGridData = null;
  let weatherHeatLayerMode = 'wind'; // 'wind' | 'temp' | 'clouds' | 'rain' | 'wind700' | 'off'
  let weatherHeatOpacity = 0.58;
  let weatherLastCanvasUrl = null;
  let weatherAutoFitDone = false;

  const WEATHER_SCALES = {
    wind: {
      minLabel: '0 kt',
      maxLabel: '35+ kt',
      min: 0,
      max: 35,
      field: 'windKt',
      css: 'linear-gradient(90deg, #1D4ED8 0%, #06B6D4 25%, #22C55E 48%, #FACC15 70%, #F97316 86%, #DC2626 100%)',
      stops: [
        [0.0, [29, 78, 216, 175]],
        [0.25, [6, 182, 212, 195]],
        [0.48, [34, 197, 94, 210]],
        [0.70, [250, 204, 21, 220]],
        [0.86, [249, 115, 22, 232]],
        [1.0, [220, 38, 38, 245]],
      ],
    },
    wind700: {
      minLabel: '0 kt',
      maxLabel: '45+ kt',
      min: 0,
      max: 45,
      field: 'wind700Kt',
      css: 'linear-gradient(90deg, #312E81 0%, #2563EB 25%, #14B8A6 50%, #FACC15 74%, #F97316 88%, #B91C1C 100%)',
      stops: [
        [0.0, [49, 46, 129, 175]],
        [0.25, [37, 99, 235, 195]],
        [0.50, [20, 184, 166, 210]],
        [0.74, [250, 204, 21, 225]],
        [0.88, [249, 115, 22, 235]],
        [1.0, [185, 28, 28, 245]],
      ],
    },
    temp: {
      minLabel: '-15°C',
      maxLabel: '35°C',
      min: -15,
      max: 35,
      field: 'tempC',
      css: 'linear-gradient(90deg, #6D28D9 0%, #2563EB 25%, #06B6D4 42%, #22C55E 60%, #FACC15 78%, #F97316 90%, #DC2626 100%)',
      stops: [
        [0.0, [109, 40, 217, 210]],
        [0.25, [37, 99, 235, 205]],
        [0.42, [6, 182, 212, 195]],
        [0.60, [34, 197, 94, 195]],
        [0.78, [250, 204, 21, 210]],
        [0.90, [249, 115, 22, 225]],
        [1.0, [220, 38, 38, 240]],
      ],
    },
    clouds: {
      minLabel: '0%',
      maxLabel: '100%',
      min: 0,
      max: 100,
      field: 'cloudPct',
      css: 'linear-gradient(90deg, rgba(255,255,255,0.15) 0%, #CBD5E1 40%, #94A3B8 70%, #475569 100%)',
      stops: [
        [0.0, [255, 255, 255, 0]],
        [0.20, [226, 232, 240, 85]],
        [0.50, [203, 213, 225, 165]],
        [0.80, [148, 163, 184, 215]],
        [1.0, [71, 85, 105, 240]],
      ],
    },
    rain: {
      minLabel: '0 mm',
      maxLabel: '10+ mm',
      min: 0,
      max: 10,
      field: 'precipMm',
      css: 'linear-gradient(90deg, rgba(56,189,248,0.12) 0%, #38BDF8 25%, #2563EB 55%, #7C3AED 80%, #DB2777 100%)',
      stops: [
        [0.0, [56, 189, 248, 0]],
        [0.05, [56, 189, 248, 120]],
        [0.25, [14, 165, 233, 185]],
        [0.55, [37, 99, 235, 215]],
        [0.80, [124, 58, 237, 235]],
        [1.0, [219, 39, 119, 245]],
      ],
    },
  };

  function sampleWeatherColor(scale, val) {
    const t = Math.max(0, Math.min(1, (val - scale.min) / (scale.max - scale.min)));
    const stops = scale.stops;
    for (let i = 0; i < stops.length - 1; i++) {
      const [t0, c0] = stops[i];
      const [t1, c1] = stops[i + 1];
      if (t >= t0 && t <= t1) {
        const f = t1 === t0 ? 0 : (t - t0) / (t1 - t0);
        return [
          Math.round(c0[0] + (c1[0] - c0[0]) * f),
          Math.round(c0[1] + (c1[1] - c0[1]) * f),
          Math.round(c0[2] + (c1[2] - c0[2]) * f),
          Math.round(c0[3] + (c1[3] - c0[3]) * f),
        ];
      }
    }
    return stops[stops.length - 1][1];
  }

  function ensureWeatherWindArrowImage() {
    if (map.hasImage('weather-wind-arrow')) return;
    const size = 28;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, size, size);
    ctx.strokeStyle = 'rgba(0,0,0,0.45)';
    ctx.lineWidth = 4.2;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(14, 23);
    ctx.lineTo(14, 6);
    ctx.moveTo(9, 11);
    ctx.lineTo(14, 5);
    ctx.lineTo(19, 11);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(255,255,255,0.95)';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(14, 23);
    ctx.lineTo(14, 6);
    ctx.moveTo(9, 11);
    ctx.lineTo(14, 5);
    ctx.lineTo(19, 11);
    ctx.stroke();
    map.addImage('weather-wind-arrow', ctx.getImageData(0, 0, size, size), { pixelRatio: 2 });
  }

  function buildWeatherHeatmapDataUrl(gridData, mode) {
    const scale = WEATHER_SCALES[mode];
    if (!scale || !gridData || !gridData.bounds || !Array.isArray(gridData.points)) return null;
    const { cols, rows } = gridData.bounds;
    const pts = gridData.points;
    if (pts.length < cols * rows) return null;

    // Extract 2D array indexed [r][c] (r=0 is south, r=rows-1 is north)
    const vals = [];
    for (let r = 0; r < rows; r++) {
      const rowArr = [];
      for (let c = 0; c < cols; c++) {
        const raw = pts[r * cols + c]?.[scale.field];
        rowArr.push(raw !== null && raw !== undefined && Number.isFinite(Number(raw)) ? Number(raw) : 0);
      }
      vals.push(rowArr);
    }

    const W = 240;
    const H = 160;
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    const img = ctx.createImageData(W, H);
    const data = img.data;

    for (let y = 0; y < H; y++) {
      // Canvas y=0 is NORTH (r = rows-1)
      const fy = (1 - y / (H - 1)) * (rows - 1);
      const r0 = Math.floor(fy);
      const r1 = Math.min(rows - 1, r0 + 1);
      const ty = fy - r0;
      const edgeY = Math.min(y / 12, (H - 1 - y) / 12, 1);

      for (let x = 0; x < W; x++) {
        const fx = (x / (W - 1)) * (cols - 1);
        const c0 = Math.floor(fx);
        const c1 = Math.min(cols - 1, c0 + 1);
        const tx = fx - c0;
        const edgeX = Math.min(x / 14, (W - 1 - x) / 14, 1);

        // Smooth bilinear interpolation
        const v00 = vals[r0][c0];
        const v10 = vals[r0][c1];
        const v01 = vals[r1][c0];
        const v11 = vals[r1][c1];
        const v0 = v00 + (v10 - v00) * tx;
        const v1 = v01 + (v11 - v01) * tx;
        const v = v0 + (v1 - v0) * ty;

        const [cr, cg, cb, ca] = sampleWeatherColor(scale, v);
        // Smooth radial feather at outer edges so no hard rectangle box
        const feather = Math.max(0, Math.min(1, edgeX * edgeY));
        const idx = (y * W + x) * 4;
        data[idx] = cr;
        data[idx + 1] = cg;
        data[idx + 2] = cb;
        data[idx + 3] = Math.round(ca * feather);
      }
    }

    ctx.putImageData(img, 0, 0);
    return canvas.toDataURL('image/png');
  }

  function findWeatherInsertBeforeId() {
    const candidates = [
      'kmz-lines-layer',
      'ht-lines-layer',
      'route-corridor-fill',
      'aircraft-trails-layer',
      'helipads-dots-layer',
      'ebird-heatmap-layer',
    ];
    for (const id of candidates) {
      if (map.getLayer(id)) return id;
    }
    return undefined;
  }

  function removeWeatherHeatLayers() {
    if (map.getLayer('weather-wind-arrows-layer')) map.removeLayer('weather-wind-arrows-layer');
    if (map.getSource('weather-wind-arrows-source')) map.removeSource('weather-wind-arrows-source');
    if (map.getLayer('weather-heat-layer')) map.removeLayer('weather-heat-layer');
    if (map.getSource('weather-heat-source')) map.removeSource('weather-heat-source');
  }

  function updateWeatherLegendUi() {
    const isOff = weatherHeatLayerMode === 'off';
    if (weatherLegendRow) weatherLegendRow.style.display = isOff ? 'none' : 'flex';
    const sc = WEATHER_SCALES[weatherHeatLayerMode];
    if (sc && weatherLegendMin && weatherLegendMax && weatherLegendBar) {
      weatherLegendMin.textContent = sc.minLabel;
      weatherLegendMax.textContent = sc.maxLabel;
      weatherLegendBar.style.background = sc.css;
    }
  }

  function renderWeatherHeatmap() {
    updateWeatherLegendUi();
    if (!weatherVisible || weatherHeatLayerMode === 'off' || !weatherGridData) {
      removeWeatherHeatLayers();
      return;
    }

    const dataUrl = buildWeatherHeatmapDataUrl(weatherGridData, weatherHeatLayerMode);
    if (!dataUrl) {
      removeWeatherHeatLayers();
      return;
    }
    weatherLastCanvasUrl = dataUrl;
    const b = weatherGridData.bounds;
    const coords = [
      [b.west, b.north],
      [b.east, b.north],
      [b.east, b.south],
      [b.west, b.south],
    ];

    const src = map.getSource('weather-heat-source');
    if (src && typeof src.updateImage === 'function') {
      src.updateImage({ url: dataUrl, coordinates: coords });
    } else {
      if (map.getLayer('weather-heat-layer')) map.removeLayer('weather-heat-layer');
      if (map.getSource('weather-heat-source')) map.removeSource('weather-heat-source');
      map.addSource('weather-heat-source', {
        type: 'image',
        url: dataUrl,
        coordinates: coords,
      });
      map.addLayer(
        {
          id: 'weather-heat-layer',
          type: 'raster',
          source: 'weather-heat-source',
          paint: {
            'raster-opacity': weatherHeatOpacity,
            'raster-fade-duration': 200,
          },
        },
        findWeatherInsertBeforeId()
      );
    }
    if (map.getLayer('weather-heat-layer')) {
      map.setPaintProperty('weather-heat-layer', 'raster-opacity', weatherHeatOpacity);
    }

    // Wind direction arrows layer (shown for surface wind & 700hPa ridge wind)
    const showArrows = weatherHeatLayerMode === 'wind' || weatherHeatLayerMode === 'wind700';
    const arrowFeatures = showArrows
      ? (weatherGridData.points || [])
          .filter(p => {
            const dir = weatherHeatLayerMode === 'wind700' ? p.wind700DirDeg : p.windDirDeg;
            return Number.isFinite(Number(dir));
          })
          .map(p => {
            const dir = Number(weatherHeatLayerMode === 'wind700' ? p.wind700DirDeg : p.windDirDeg);
            const spd = Number(weatherHeatLayerMode === 'wind700' ? p.wind700Kt : p.windKt) || 0;
            return {
              type: 'Feature',
              properties: {
                bearing: (dir + 180) % 360,
                scale: Math.max(0.65, Math.min(1.15, 0.65 + spd / 40)),
              },
              geometry: { type: 'Point', coordinates: [p.lng, p.lat] },
            };
          })
      : [];

    ensureWeatherWindArrowImage();
    if (!map.getSource('weather-wind-arrows-source')) {
      map.addSource('weather-wind-arrows-source', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: arrowFeatures },
      });
    } else {
      map.getSource('weather-wind-arrows-source').setData({
        type: 'FeatureCollection',
        features: arrowFeatures,
      });
    }
    if (!map.getLayer('weather-wind-arrows-layer')) {
      map.addLayer(
        {
          id: 'weather-wind-arrows-layer',
          type: 'symbol',
          source: 'weather-wind-arrows-source',
          layout: {
            'icon-image': 'weather-wind-arrow',
            'icon-size': ['get', 'scale'],
            'icon-rotate': ['get', 'bearing'],
            'icon-rotation-alignment': 'map',
            'icon-allow-overlap': true,
            'icon-ignore-placement': true,
            'visibility': showArrows ? 'visible' : 'none',
          },
          paint: {
            'icon-opacity': Math.min(1, weatherHeatOpacity + 0.3),
          },
        },
        findWeatherInsertBeforeId()
      );
    } else {
      map.setLayoutProperty('weather-wind-arrows-layer', 'visibility', showArrows ? 'visible' : 'none');
    }
  }

  async function loadWeatherGrid(force = false) {
    try {
      const res = await fetch('/weather?grid=1' + (force ? '&refresh=1' : ''));
      if (!res.ok) return;
      const data = await res.json();
      if (data && Array.isArray(data.points) && data.points.length > 0) {
        weatherGridData = data;
        renderWeatherHeatmap();
      }
    } catch (err) {
      console.error('Weather grid load error:', err);
    }
  }

  map.on('styledata', () => {
    if (!map.isStyleLoaded()) return;
    if (weatherVisible && weatherGridData && weatherHeatLayerMode !== 'off' && !map.getSource('weather-heat-source')) {
      renderWeatherHeatmap();
    }
  });

  function windSeverityClass(kt) {
    const n = Number(kt);
    if (!Number.isFinite(n)) return '';
    if (n >= 22) return 'wind-high';
    if (n >= 12) return 'wind-mod';
    return 'wind-ok';
  }

  function windDirArrow(deg) {
    if (deg === null || deg === undefined || !Number.isFinite(Number(deg))) return '';
    // Arrow points where wind is blowing TO (deg + 180)
    const toDeg = (Number(deg) + 180) % 360;
    const dirs = ['↑', '↗', '→', '↘', '↓', '↙', '←', '↖'];
    return dirs[Math.round(toDeg / 45) % 8];
  }

  function fmtLocalShortTime(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return iso;
    return d.toLocaleString('en-GB', { weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false });
  }

  function updateWindyExtLink(lat, lng) {
    if (!weatherWindyExtLink) return;
    weatherWindyExtLink.href = `https://www.windy.com/${Number(lat).toFixed(4)}/${Number(lng).toFixed(4)}?${Number(lat).toFixed(4)},${Number(lng).toFixed(4)},9`;
  }

  function clearWeatherHubMarkers() {
    for (const m of weatherHubMarkers) m.remove();
    weatherHubMarkers = [];
  }

  function renderWeatherHubMarkers(hubs) {
    clearWeatherHubMarkers();
    if (!weatherVisible || !Array.isArray(hubs)) return;
    for (const h of hubs) {
      if (!Number.isFinite(Number(h.lat)) || !Number.isFinite(Number(h.lng))) continue;
      const cls = windSeverityClass(h.windKt);
      const el = document.createElement('button');
      el.type = 'button';
      el.className = `weather-map-badge ${cls}`;
      el.title = `${h.name}: ${h.tempC ?? '—'}°C · Wind ${h.windKt ?? '—'} kt (${h.windDirDeg ?? '—'}°) — click for full forecast`;
      const tempTxt = h.tempC !== null && h.tempC !== undefined ? `${Math.round(h.tempC)}°` : '—';
      const windTxt = h.windKt !== null && h.windKt !== undefined ? `${Math.round(h.windKt)}kt` : '';
      const arrow = windDirArrow(h.windDirDeg);
      el.innerHTML = `<span>${escapeHtml(h.code || h.name)}</span><span class="w-sub">${escapeHtml(tempTxt)} ${escapeHtml(windTxt)}${arrow}</span>`;
      el.addEventListener('click', (ev) => {
        ev.stopPropagation();
        openWeatherForPoint(Number(h.lat), Number(h.lng), `${h.name} (${h.code})`);
      });
      const marker = new maplibregl.Marker({ element: el, anchor: 'center' })
        .setLngLat([Number(h.lng), Number(h.lat)])
        .addTo(map);
      weatherHubMarkers.push(marker);
    }
  }

  async function loadWeatherHubs(force = false) {
    try {
      const res = await fetch('/weather?hubs=1' + (force ? '&refresh=1' : ''));
      if (!res.ok) return;
      const data = await res.json();
      if (data && Array.isArray(data.hubs)) {
        renderWeatherHubMarkers(data.hubs);
      }
    } catch (err) {
      console.error('Weather hubs load error:', err);
    }
  }

  function renderWeatherPointData(data) {
    if (!weatherPointContent) return;
    const cur = data.current || {};
    const timeline = Array.isArray(data.timeline) ? data.timeline : [];
    const isWindy = data.provider === 'windy';

    if (weatherSourceBadge) {
      weatherSourceBadge.textContent = isWindy ? `✓ ${data.model || 'Windy · GFS'}` : `✓ ${data.model || 'Open-Meteo (ECMWF/GFS)'}`;
      weatherSourceBadge.classList.add('windy');
    }
    if (weatherUpdatedLbl) {
      weatherUpdatedLbl.textContent = data.updatedAt ? `Updated ${fmtLocalShortTime(data.updatedAt)}` : '';
    }
    if (weatherBarSub) {
      const wTxt = cur.windKt != null ? `${cur.windKt} kt ${windDirArrow(cur.windDirDeg)}` : '—';
      const tTxt = cur.tempC != null ? `${cur.tempC}°C` : '—';
      weatherBarSub.textContent = `${data.label} · ${tTxt} · Wind ${wTxt}`;
    }
    updateWindyExtLink(data.lat, data.lng);

    const noteHtml = '';

    const wCls = windSeverityClass(cur.windKt);
    const gCls = windSeverityClass(cur.gustKt);
    const cloudTxt = `${cur.cloudLowPct ?? '—'}/${cur.cloudMidPct ?? '—'}/${cur.cloudHighPct ?? '—'}%`;

    let upperRows = '';
    for (const u of (cur.upperWinds || [])) {
      const uCls = windSeverityClass(u.windKt);
      upperRows += `<tr>
        <td><strong>${escapeHtml(u.level)}</strong> <span style="color:#5F6368;">(${escapeHtml(u.altFt)})</span></td>
        <td class="${uCls}" style="font-weight:700;">${u.windKt ?? '—'} kt ${windDirArrow(u.windDirDeg)} (${u.windDirDeg ?? '—'}°)</td>
        <td>${u.tempC != null ? u.tempC + '°C' : '—'}</td>
      </tr>`;
    }

    let forecastRows = '';
    for (const f of timeline) {
      const fcCls = windSeverityClass(f.windKt);
      forecastRows += `<tr>
        <td>${escapeHtml(fmtLocalShortTime(f.timeIso))}</td>
        <td class="${fcCls}" style="font-weight:700;">${f.windKt ?? '—'}${f.gustKt != null ? `/${Math.round(f.gustKt)}` : ''} kt ${windDirArrow(f.windDirDeg)}</td>
        <td>${f.tempC != null ? Math.round(f.tempC) + '°' : '—'}</td>
        <td>${f.cloudLowPct ?? '—'}%</td>
        <td>${f.precipMm != null ? f.precipMm + ' mm' : '—'}</td>
      </tr>`;
    }

    weatherPointContent.innerHTML = `
      ${noteHtml}
      <div class="weather-loc-hdr">
        <span class="weather-loc-name">${escapeHtml(data.label)}</span>
        <span class="weather-loc-coords">${Number(data.lat).toFixed(4)}, ${Number(data.lng).toFixed(4)}</span>
      </div>
      <div class="weather-kpi-grid">
        <div class="weather-kpi">
          <div class="weather-kpi-val ${wCls}">${cur.windKt ?? '—'} kt ${windDirArrow(cur.windDirDeg)}</div>
          <div class="weather-kpi-lbl">Wind (${cur.windDirDeg ?? '—'}°)</div>
        </div>
        <div class="weather-kpi">
          <div class="weather-kpi-val ${gCls}">${cur.gustKt ?? '—'} kt</div>
          <div class="weather-kpi-lbl">Gusts</div>
        </div>
        <div class="weather-kpi">
          <div class="weather-kpi-val">${cur.tempC ?? '—'}°C</div>
          <div class="weather-kpi-lbl">Dew ${cur.dewpointC ?? '—'}°C</div>
        </div>
        <div class="weather-kpi">
          <div class="weather-kpi-val">${cloudTxt}</div>
          <div class="weather-kpi-lbl">Cloud L/M/H</div>
        </div>
        <div class="weather-kpi">
          <div class="weather-kpi-val">${cur.precipMm ?? '—'} mm</div>
          <div class="weather-kpi-lbl">Precip</div>
        </div>
        <div class="weather-kpi">
          <div class="weather-kpi-val">${cur.pressureHpa ?? '—'}</div>
          <div class="weather-kpi-lbl">hPa</div>
        </div>
      </div>
      ${upperRows ? `
        <div class="weather-section-box">
          <div class="weather-section-title">Winds Aloft (Mountain Ops)</div>
          <table class="weather-table">
            <thead><tr><th>Level</th><th>Wind</th><th>Temp</th></tr></thead>
            <tbody>${upperRows}</tbody>
          </table>
        </div>
      ` : ''}
      ${forecastRows ? `
        <div class="weather-section-box">
          <div class="weather-section-title">3-Hour Forecast (next 48h)</div>
          <div class="weather-forecast-scroll">
            <table class="weather-table">
              <thead><tr><th>Time</th><th>Wind/Gust</th><th>Temp</th><th>Low Cld</th><th>Rain</th></tr></thead>
              <tbody>${forecastRows}</tbody>
            </table>
          </div>
        </div>
      ` : ''}
    `;
  }

  async function loadWeatherPoint(lat, lng, name, force = false) {
    weatherActiveTarget = { lat: Number(lat), lng: Number(lng), name: name || `${Number(lat).toFixed(4)}, ${Number(lng).toFixed(4)}` };
    updateWindyExtLink(lat, lng);
    if (weatherPointContent) {
      weatherPointContent.innerHTML = `<span class="route-empty-note">Loading forecast for ${escapeHtml(weatherActiveTarget.name)}…</span>`;
    }
    try {
      const qs = new URLSearchParams({
        lat: String(Number(lat).toFixed(4)),
        lng: String(Number(lng).toFixed(4)),
        name: weatherActiveTarget.name,
      });
      if (force) qs.set('refresh', '1');
      const res = await fetch('/weather?' + qs.toString());
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || ('HTTP ' + res.status));
      renderWeatherPointData(data);
    } catch (err) {
      if (weatherSourceBadge) {
        weatherSourceBadge.textContent = 'Offline';
        weatherSourceBadge.classList.remove('windy');
      }
      if (weatherPointContent) {
        weatherPointContent.innerHTML = `<div class="weather-note">Could not load weather: ${escapeHtml(err.message || 'Network error')}</div>`;
      }
    }
  }

  function openWeatherForPoint(lat, lng, name) {
    setWeatherVisible(true, false);
    setWeatherMinimized(false);
    loadWeatherPoint(lat, lng, name, false);
  }

  function handleWeatherMapPick(lngLat) {
    if (!weatherPickMode) return false;
    weatherPickMode = false;
    if (weatherPickMapBtn) weatherPickMapBtn.classList.remove('picking');
    map.getCanvas().style.cursor = '';
    setWeatherMinimized(false);
    loadWeatherPoint(lngLat.lat, lngLat.lng, `${lngLat.lat.toFixed(4)}, ${lngLat.lng.toFixed(4)}`, false);
    return true;
  }

  function setWeatherMinimized(min) {
    weatherMinimized = Boolean(min);
    if (weatherFloatingBar) weatherFloatingBar.classList.toggle('is-minimized', weatherMinimized);
    if (weatherBarMinBtn) {
      weatherBarMinBtn.textContent = weatherMinimized ? '+' : '−';
      weatherBarMinBtn.title = weatherMinimized ? 'Expand' : 'Minimize';
    }
  }

  function setWeatherVisible(show, autoFetchDefault = true) {
    weatherVisible = Boolean(show);
    if (weatherToggleBtn) weatherToggleBtn.classList.toggle('active', weatherVisible);
    if (weatherFloatingBar) weatherFloatingBar.style.display = weatherVisible ? 'flex' : 'none';
    if (weatherVisible) {
      setWeatherMinimized(false);
      if (window.innerWidth <= MOBILE_BREAKPOINT) setPanelOpen(false);
      if (!weatherAutoFitDone) {
        weatherAutoFitDone = true;
        if (map.getZoom() > 6.5) {
          map.fitBounds([[54, 8], [116, 48]], {
            padding: { top: 60, bottom: 40, left: window.innerWidth > MOBILE_BREAKPOINT ? 410 : 20, right: 20 },
            duration: 750,
          });
        }
      }
      loadWeatherGrid(false);
      loadWeatherHubs(false);
      if (autoFetchDefault) {
        loadWeatherPoint(weatherActiveTarget.lat, weatherActiveTarget.lng, weatherActiveTarget.name, false);
      }
    } else {
      weatherPickMode = false;
      if (weatherPickMapBtn) weatherPickMapBtn.classList.remove('picking');
      map.getCanvas().style.cursor = '';
      clearWeatherHubMarkers();
      removeWeatherHeatLayers();
    }
  }

  if (weatherToggleBtn) weatherToggleBtn.addEventListener('click', () => setWeatherVisible(!weatherVisible));
  if (weatherBarMinBtn) weatherBarMinBtn.addEventListener('click', () => setWeatherMinimized(!weatherMinimized));
  if (weatherBarTitleWrap) weatherBarTitleWrap.addEventListener('click', () => setWeatherMinimized(!weatherMinimized));
  if (weatherBarCloseBtn) weatherBarCloseBtn.addEventListener('click', () => setWeatherVisible(false));
  if (weatherRefreshBtn) {
    weatherRefreshBtn.addEventListener('click', () => {
      loadWeatherGrid(true);
      loadWeatherHubs(true);
      loadWeatherPoint(weatherActiveTarget.lat, weatherActiveTarget.lng, weatherActiveTarget.name, true);
    });
  }
  document.querySelectorAll('button[data-wlayer]').forEach(btn => {
    btn.addEventListener('click', () => {
      weatherHeatLayerMode = btn.getAttribute('data-wlayer') || 'wind';
      document.querySelectorAll('button[data-wlayer]').forEach(b => b.classList.toggle('active', b === btn));
      if (!weatherGridData && weatherHeatLayerMode !== 'off') {
        loadWeatherGrid(false);
      } else {
        renderWeatherHeatmap();
      }
    });
  });
  if (weatherOpacityRange) {
    weatherOpacityRange.addEventListener('input', () => {
      weatherHeatOpacity = Number(weatherOpacityRange.value) || 0.58;
      if (map.getLayer('weather-heat-layer')) {
        map.setPaintProperty('weather-heat-layer', 'raster-opacity', weatherHeatOpacity);
      }
      if (map.getLayer('weather-wind-arrows-layer')) {
        map.setPaintProperty('weather-wind-arrows-layer', 'icon-opacity', Math.min(1, weatherHeatOpacity + 0.3));
      }
    });
  }
  if (weatherPickMapBtn) {
    weatherPickMapBtn.addEventListener('click', () => {
      weatherPickMode = !weatherPickMode;
      weatherPickMapBtn.classList.toggle('picking', weatherPickMode);
      map.getCanvas().style.cursor = weatherPickMode ? 'crosshair' : '';
      if (weatherPickMode) {
        if (weatherBarSub) weatherBarSub.textContent = 'Tap anywhere on the map to check weather…';
        if (window.innerWidth <= MOBILE_BREAKPOINT) setWeatherMinimized(true);
      }
    });
  }
  if (weatherCenterBtn) {
    weatherCenterBtn.addEventListener('click', () => {
      const c = map.getCenter();
      loadWeatherPoint(c.lat, c.lng, `Map center (${c.lat.toFixed(3)}, ${c.lng.toFixed(3)})`, false);
    });
  }

  function closeWindyModal() {
    if (windyModalOverlay) windyModalOverlay.classList.remove('open');
    if (windyModalFrame) windyModalFrame.src = 'about:blank';
  }
  if (openWindyLiveBtn && windyModalOverlay && windyModalFrame) {
    openWindyLiveBtn.addEventListener('click', () => {
      const target = weatherActiveTarget || { lat: 27.9, lng: 84.8, name: 'Nepal' };
      const ovMap = { wind: 'wind', wind700: 'wind', temp: 'temp', clouds: 'clouds', rain: 'rain', off: 'wind' };
      const ov = ovMap[weatherHeatLayerMode] || 'wind';
      const qs = new URLSearchParams({
        lat: String(Number(target.lat).toFixed(4)),
        lng: String(Number(target.lng).toFixed(4)),
        zoom: '7',
        overlay: ov,
        name: target.name || '',
      });
      if (windyModalTitle) windyModalTitle.textContent = `🌪 Live Windy Map — ${target.name || 'Nepal'}`;
      if (windyModalExtLink) {
        windyModalExtLink.href = `https://www.windy.com/${Number(target.lat).toFixed(4)}/${Number(target.lng).toFixed(4)}?${Number(target.lat).toFixed(4)},${Number(target.lng).toFixed(4)},8`;
      }
      windyModalFrame.src = '/windy-map.html?' + qs.toString();
      windyModalOverlay.classList.add('open');
    });
  }
  if (windyModalCloseBtn) windyModalCloseBtn.addEventListener('click', closeWindyModal);
  if (windyModalOverlay) {
    windyModalOverlay.addEventListener('click', (e) => {
      if (e.target === windyModalOverlay) closeWindyModal();
    });
  }

  // Panel starts open on desktop/tablet, collapsed on small screens so the map is visible first.
  setPanelOpen(window.innerWidth > MOBILE_BREAKPOINT);

  map.on('load', async function(){
    // Cables are NOT auto-loaded on startup — they are lazy-loaded on first toggle click
    ensureHtMapLayers();
    ensureAircraftTrailLayers();
    ensureRouteMapLayers();
    await fetchAuthMe();
    loadPins();
    loadBirdStrikes();
    loadLines();
    loadCameras();

    const urlParams = new URLSearchParams(window.location.search);

    const scheduleIdParam = urlParams.get('scheduleId');
    if (scheduleIdParam) {
      maybeOpenScheduleDeepLink(scheduleIdParam);
    }

    // Show OAuth callback notice if redirected back with ?auth_msg=
    const authMsg = urlParams.get('auth_msg');
    if (authMsg) {
      const msgMap = {
        google_not_configured: 'Google Sign-In is not configured yet. Add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in Cloudflare Pages secrets, or sign in with email/password.',
        google_cancelled: 'Google Sign-In was cancelled.',
        google_state_invalid: 'Google Sign-In session expired. Please try again.',
        google_failed: 'Could not complete Google Sign-In. Please try again.'
      };
      openAuthModal('login', msgMap[authMsg] || 'Please sign in to continue.');
      urlParams.delete('auth_msg');
      const nextSearch = urlParams.toString();
      window.history.replaceState({}, '', window.location.pathname + (nextSearch ? '?' + nextSearch : ''));
    }

    // Deep-link: if URL has ?lat=&lng=&zoom= (from submissions list), fly to that location
    const deepLat  = parseFloat(urlParams.get('lat'));
    const deepLng  = parseFloat(urlParams.get('lng'));
    const deepZoom = parseFloat(urlParams.get('zoom')) || 14;
    if (!isNaN(deepLat) && !isNaN(deepLng)) {
      map.flyTo({ center: [deepLng, deepLat], zoom: deepZoom, duration: 1200 });
    }
  });

  // ── LIVE PUBLIC AIRCRAFT (ADS-B: Nepal + Surrounding India / N / S / E / W) ──
  const trafficToggleBtn = document.getElementById('trafficToggleBtn');
  const trafficBtnBadge = document.getElementById('trafficBtnBadge');
  const trafficCountEl = document.getElementById('trafficCount');
  const trafficFloatingBar = document.getElementById('trafficFloatingBar');
  const trafficBarStatus = document.getElementById('trafficBarStatus');
  const trafficMetaLine = document.getElementById('trafficMetaLine');
  const trafficRefreshBtn = document.getElementById('trafficRefreshBtn');
  const trafficBarMinBtn = document.getElementById('trafficBarMinBtn');
  const trafficBarCloseBtn = document.getElementById('trafficBarCloseBtn');
  const trafficFitBtn = document.getElementById('trafficFitBtn');
  const trafficLabelsBtn = document.getElementById('trafficLabelsBtn');

  const TRAFFIC_POLL_INTERVAL_MS = 10000;
  const TRAFFIC_ANIM_TICK_MS = 80; // ~12.5 FPS GeoJSON updates: silky smooth & low CPU
  const TRAFFIC_MAX_DEAD_RECKON_SEC = 45;
  const TRAFFIC_TRAIL_MAX_POINTS = 18;
  const TRAFFIC_DEFAULT_BOUNDS = {
    lamin: 23.0,
    lamax: 33.5,
    lomin: 75.5,
    lomax: 93.0,
  };

  let trafficVisible = false;
  let trafficMinimized = false;
  let trafficFilter = 'all'; // 'all' | 'nepal' | 'airborne'
  let trafficShowLabels = true;
  let trafficPollTimer = null;
  let trafficAnimRafId = null;
  let trafficLastFrameMs = 0;
  let trafficLastGeoJsonMs = 0;
  let trafficFetching = false;
  let trafficFailStreak = 0;
  let trafficAutoFitDone = false;
  let trafficData = null;
  let lastTrafficUpdatedAt = null;
  let trafficEventsBound = false;
  let activeTrafficPopup = null;
  let activeTrafficHex = null;
  const trafficMotionMap = new Map();     // hex -> smooth kinematic state & trail
  const trafficLabelMarkerMap = new Map(); // hex -> { marker, el }

  function shortestAngleDelta(fromDeg, toDeg) {
    return ((toDeg - fromDeg + 540) % 360) - 180;
  }

  function projectLatLng(lat, lng, trackDeg, distMeters) {
    const rad = (trackDeg * Math.PI) / 180;
    const cosLat = Math.max(0.2, Math.cos((lat * Math.PI) / 180));
    return {
      lat: lat + (distMeters * Math.cos(rad)) / 111320,
      lng: lng + (distMeters * Math.sin(rad)) / (111320 * cosLat),
    };
  }

  function clearTrafficLabelMarkers() {
    for (const entry of trafficLabelMarkerMap.values()) {
      try { entry.marker.remove(); } catch (_) {}
    }
    trafficLabelMarkerMap.clear();
  }

  function openTrafficPopupForAircraft(acObj) {
    if (!acObj) return;
    if (activeTrafficPopup) activeTrafficPopup.remove();
    activeTrafficHex = acObj.hex;
    const st = trafficMotionMap.get(acObj.hex);
    const lng = st ? st.curLng : acObj.lng;
    const lat = st ? st.curLat : acObj.lat;
    activeTrafficPopup = new maplibregl.Popup({ offset: 14, closeButton: false, maxWidth: '280px' })
      .setLngLat([lng, lat])
      .setHTML(trafficPopupHtml(acObj))
      .addTo(map);
    activeTrafficPopup.on('close', () => {
      if (activeTrafficHex === acObj.hex) {
        activeTrafficHex = null;
        activeTrafficPopup = null;
      }
    });
  }

  function ingestTrafficMotion(aircraftList, serverUpdatedAt) {
    const nowMs = Date.now();
    // Skip position resets completely when Cloudflare returns the exact same cached snapshot.
    const isDuplicateSnapshot = Boolean(serverUpdatedAt && serverUpdatedAt === lastTrafficUpdatedAt);
    if (serverUpdatedAt) lastTrafficUpdatedAt = serverUpdatedAt;

    const parsedServerMs = serverUpdatedAt ? Date.parse(serverUpdatedAt) : NaN;
    const baseSnapshotMs = Number.isFinite(parsedServerMs)
      ? Math.min(parsedServerMs, nowMs)
      : nowMs;
    const seenHexes = new Set();

    for (const ac of aircraftList) {
      if (!ac || !ac.hex) continue;
      seenHexes.add(ac.hex);
      const seenAgeSec = (ac.seenSec != null && ac.seenSec >= 0) ? Math.min(ac.seenSec, 25) : 0;
      const fixTimeMs = Math.max(nowMs - 25000, baseSnapshotMs - seenAgeSec * 1000);
      const rawTrack = (ac.track != null && Number.isFinite(Number(ac.track))) ? Number(ac.track) : null;
      const spdKt = (ac.speedKt != null && Number.isFinite(Number(ac.speedKt))) ? Number(ac.speedKt) : 0;
      const onGround = Boolean(ac.onGround);

      const existing = trafficMotionMap.get(ac.hex);
      if (!existing) {
        // Start slightly projected forward from fix timestamp so first frame feels live.
        let startLat = ac.lat;
        let startLng = ac.lng;
        if (!onGround && spdKt > 5 && rawTrack != null && seenAgeSec > 0) {
          const p = projectLatLng(ac.lat, ac.lng, rawTrack, spdKt * 0.514444 * Math.min(seenAgeSec, 12));
          startLat = p.lat;
          startLng = p.lng;
        }
        const trail = [[ac.lng, ac.lat]];
        if (Math.abs(startLat - ac.lat) > 0.0002 || Math.abs(startLng - ac.lng) > 0.0002) {
          trail.push([startLng, startLat]);
        }
        trafficMotionMap.set(ac.hex, {
          ac,
          curLat: startLat,
          curLng: startLng,
          curTrack: rawTrack != null ? rawTrack : 0,
          anchorLat: ac.lat,
          anchorLng: ac.lng,
          anchorTrack: rawTrack != null ? rawTrack : 0,
          anchorTimeMs: fixTimeMs,
          speedKt: spdKt,
          onGround,
          trail,
          lastSeenMs: nowMs,
        });
      } else {
        const prevLastSeenMs = existing.lastSeenMs;
        existing.ac = ac;
        existing.lastSeenMs = nowMs;
        if (rawTrack != null) existing.anchorTrack = rawTrack;
        existing.speedKt = spdKt;
        existing.onGround = onGround;

        if (isDuplicateSnapshot) continue;

        const fixMovedDeg = Math.hypot(ac.lat - existing.anchorLat, ac.lng - existing.anchorLng);
        // If an airborne aircraft reported the exact same coordinates, don't reset its clock backward.
        if (!onGround && spdKt > 20 && fixMovedDeg < 0.00015) {
          continue;
        }

        const jumpDistDeg = Math.hypot(ac.lat - existing.curLat, ac.lng - existing.curLng);
        if (jumpDistDeg > 1.5 || (nowMs - prevLastSeenMs) > 60000) {
          // Far jump / reappeared after gap: reset cleanly at new spot.
          existing.curLat = ac.lat;
          existing.curLng = ac.lng;
          existing.curTrack = rawTrack != null ? rawTrack : existing.curTrack;
          existing.trail = [[ac.lng, ac.lat]];
          existing.anchorTimeMs = fixTimeMs;
        } else {
          // Append genuine fix to trail and advance anchor time monotonically (never backward).
          const lastPt = existing.trail[existing.trail.length - 1];
          if (!lastPt || Math.hypot(ac.lat - lastPt[1], ac.lng - lastPt[0]) > 0.003) {
            existing.trail.push([ac.lng, ac.lat]);
            if (existing.trail.length > TRAFFIC_TRAIL_MAX_POINTS) {
              existing.trail.shift();
            }
          }
          existing.anchorTimeMs = Math.max(existing.anchorTimeMs, fixTimeMs);
        }
        existing.anchorLat = ac.lat;
        existing.anchorLng = ac.lng;
      }
    }

    // Remove aircraft no longer in the latest response.
    for (const hex of Array.from(trafficMotionMap.keys())) {
      if (!seenHexes.has(hex)) {
        trafficMotionMap.delete(hex);
      }
    }
  }

  function stepTrafficMotion(dtSec, nowMs) {
    for (const st of trafficMotionMap.values()) {
      const spdMps = (!st.onGround && st.speedKt > 5) ? st.speedKt * 0.514444 : 0;
      const elapsedSec = Math.min(Math.max((nowMs - st.anchorTimeMs) / 1000, 0), TRAFFIC_MAX_DEAD_RECKON_SEC);

      // 1) Dead-reckoned target moving forward along true heading at ground speed.
      let targetLat = st.anchorLat;
      let targetLng = st.anchorLng;
      if (spdMps > 0 && elapsedSec > 0) {
        const projected = projectLatLng(st.anchorLat, st.anchorLng, st.anchorTrack, spdMps * elapsedSec);
        targetLat = projected.lat;
        targetLng = projected.lng;
      }

      // 2) Smoothly turn heading across 360->0 without spinning the wrong way.
      const hdgAlpha = 1 - Math.exp(-dtSec / 1.1);
      st.curTrack = (st.curTrack + shortestAngleDelta(st.curTrack, st.anchorTrack) * hdgAlpha + 360) % 360;

      if (spdMps <= 0) {
        const groundAlpha = 1 - Math.exp(-dtSec / 1.5);
        st.curLat += (targetLat - st.curLat) * groundAlpha;
        st.curLng += (targetLng - st.curLng) * groundAlpha;
        continue;
      }

      // 3) Decompose error into along-track (forward/back) and cross-track (left/right) meters.
      //    Airborne planes NEVER fly backward: if slightly ahead of the real fix, gently slow down
      //    forward cruise speed until the server catches up!
      const rad = (st.curTrack * Math.PI) / 180;
      const cosLat = Math.max(0.2, Math.cos((st.curLat * Math.PI) / 180));
      const sinR = Math.sin(rad);
      const cosR = Math.cos(rad);
      const errNorthM = (targetLat - st.curLat) * 111320;
      const errEastM = (targetLng - st.curLng) * 111320 * cosLat;
      const alongM = errEastM * sinR + errNorthM * cosR;
      const crossM = errEastM * cosR - errNorthM * sinR;

      const baseMoveM = elapsedSec < TRAFFIC_MAX_DEAD_RECKON_SEC ? spdMps * dtSec : 0;
      let moveForwardM = baseMoveM;
      if (alongM >= 0) {
        // Behind the target: fly forward + gentle catch-up.
        moveForwardM += alongM * (1 - Math.exp(-dtSec / 1.6));
      } else if (alongM > -25000) {
        // Slightly ahead of target: slow forward speed smoothly (NEVER reverse!).
        const slowFactor = Math.max(0.35, Math.min(1, 1 + alongM / 4500));
        moveForwardM = baseMoveM * slowFactor;
      } else {
        // Extreme outlier drift (>25 km): ease back cleanly.
        moveForwardM += alongM * (1 - Math.exp(-dtSec / 2.5));
      }

      const crossCorrM = crossM * (1 - Math.exp(-dtSec / 1.6));
      const dEastM = moveForwardM * sinR + crossCorrM * cosR;
      const dNorthM = moveForwardM * cosR - crossCorrM * sinR;
      st.curLat += dNorthM / 111320;
      st.curLng += dEastM / (111320 * cosLat);
    }
  }

  function buildTrafficTrailsGeoJson() {
    const items = getFilteredTraffic();
    const features = [];
    for (const ac of items) {
      if (ac.onGround) continue;
      const st = trafficMotionMap.get(ac.hex);
      if (!st) continue;
      const coords = st.trail.length > 0 ? st.trail.slice() : [[st.anchorLng, st.anchorLat]];
      const last = coords[coords.length - 1];
      if (!last || Math.hypot(st.curLat - last[1], st.curLng - last[0]) > 0.0001) {
        coords.push([st.curLng, st.curLat]);
      }
      if (coords.length < 2) continue;
      features.push({
        type: 'Feature',
        properties: {
          hex: ac.hex,
          inNepal: ac.inNepal ? 1 : 0,
        },
        geometry: {
          type: 'LineString',
          coordinates: coords,
        },
      });
    }
    return { type: 'FeatureCollection', features };
  }

  function syncTrafficLabelMarkers(forceRebuild = false) {
    if (!trafficVisible || !trafficShowLabels || !trafficData) {
      clearTrafficLabelMarkers();
      return;
    }

    const zoom = map.getZoom();
    const maxLabels = zoom >= 9 ? 100 : zoom >= 7 ? 55 : zoom >= 5.5 ? 28 : 14;
    const mapBounds = map.getBounds();
    const candidates = getFilteredTraffic().map(ac => {
      const st = trafficMotionMap.get(ac.hex);
      return {
        ac,
        lat: st ? st.curLat : ac.lat,
        lng: st ? st.curLng : ac.lng,
      };
    }).filter(item =>
      item.lng >= mapBounds.getWest() &&
      item.lng <= mapBounds.getEast() &&
      item.lat >= mapBounds.getSouth() &&
      item.lat <= mapBounds.getNorth()
    );

    candidates.sort((a, b) => {
      if (a.ac.inNepal !== b.ac.inNepal) return a.ac.inNepal ? -1 : 1;
      if (a.ac.onGround !== b.ac.onGround) return a.ac.onGround ? 1 : -1;
      return (b.ac.altFt || 0) - (a.ac.altFt || 0);
    });

    const chosen = candidates.slice(0, maxLabels);
    const keepHexes = new Set(chosen.map(c => c.ac.hex));

    // Remove labels no longer visible or beyond cap.
    for (const [hex, entry] of Array.from(trafficLabelMarkerMap.entries())) {
      if (!keepHexes.has(hex)) {
        try { entry.marker.remove(); } catch (_) {}
        trafficLabelMarkerMap.delete(hex);
      }
    }

    for (const item of chosen) {
      const ac = item.ac;
      const fl = (!ac.onGround && ac.altFt != null && ac.altFt >= 1000 && zoom >= 7)
        ? ` · FL${String(Math.round(ac.altFt / 100)).padStart(3, '0')}`
        : '';
      const text = `${ac.callsign || ac.hex.toUpperCase()}${fl}`;
      const existing = trafficLabelMarkerMap.get(ac.hex);
      if (existing) {
        existing.marker.setLngLat([item.lng, item.lat]);
        if (forceRebuild || existing.el.textContent !== text) {
          existing.el.textContent = text;
          existing.el.classList.toggle('is-nepal', Boolean(ac.inNepal));
        }
        existing.ac = ac;
      } else {
        const el = document.createElement('div');
        el.className = 'traffic-map-label' + (ac.inNepal ? ' is-nepal' : '');
        el.textContent = text;
        const entry = { marker: null, el, ac };
        el.addEventListener('click', (ev) => {
          ev.stopPropagation();
          openTrafficPopupForAircraft(entry.ac);
        });
        entry.marker = new maplibregl.Marker({ element: el, anchor: 'top', offset: [0, 12] })
          .setLngLat([item.lng, item.lat])
          .addTo(map);
        trafficLabelMarkerMap.set(ac.hex, entry);
      }
    }
  }

  function makePlaneIconCanvas(fillHex, strokeHex) {
    const size = 64;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    ctx.translate(size / 2, size / 2);
    ctx.fillStyle = fillHex;
    ctx.strokeStyle = strokeHex;
    ctx.lineWidth = 3.2;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    // Crisp top-down airliner silhouette pointing North (0 deg)
    ctx.beginPath();
    ctx.moveTo(0, -25);          // nose
    ctx.lineTo(3.6, -15);
    ctx.lineTo(3.6, -6);
    ctx.lineTo(24, 5.5);         // right wing tip
    ctx.lineTo(24, 10.5);
    ctx.lineTo(3.6, 5.5);
    ctx.lineTo(3.2, 16.5);
    ctx.lineTo(11, 22);          // right tailplane
    ctx.lineTo(11, 25.5);
    ctx.lineTo(0, 22.5);
    ctx.lineTo(-11, 25.5);       // left tailplane
    ctx.lineTo(-11, 22);
    ctx.lineTo(-3.2, 16.5);
    ctx.lineTo(-3.6, 5.5);
    ctx.lineTo(-24, 10.5);       // left wing tip
    ctx.lineTo(-24, 5.5);
    ctx.lineTo(-3.6, -6);
    ctx.lineTo(-3.6, -15);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    return ctx.getImageData(0, 0, size, size);
  }

  function makeHeliIconCanvas(fillHex, strokeHex) {
    const size = 64;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    ctx.translate(size / 2, size / 2);

    // Body
    ctx.fillStyle = fillHex;
    ctx.strokeStyle = strokeHex;
    ctx.lineWidth = 3;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.ellipse(0, -4, 8, 12, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Tail boom + stabilizer
    ctx.beginPath();
    ctx.moveTo(0, 8);
    ctx.lineTo(0, 24);
    ctx.moveTo(-8, 22);
    ctx.lineTo(8, 22);
    ctx.strokeStyle = strokeHex;
    ctx.lineWidth = 7;
    ctx.lineCap = 'round';
    ctx.stroke();
    ctx.strokeStyle = fillHex;
    ctx.lineWidth = 3.5;
    ctx.stroke();

    // Main rotor X
    ctx.save();
    ctx.translate(0, -4);
    for (const ang of [Math.PI / 4, -Math.PI / 4]) {
      ctx.save();
      ctx.rotate(ang);
      ctx.beginPath();
      ctx.moveTo(-21, 0);
      ctx.lineTo(21, 0);
      ctx.strokeStyle = strokeHex;
      ctx.lineWidth = 6.5;
      ctx.lineCap = 'round';
      ctx.stroke();
      ctx.strokeStyle = fillHex;
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.restore();
    }
    ctx.restore();

    return ctx.getImageData(0, 0, size, size);
  }

  function ensureTrafficIcons() {
    const defs = [
      ['traffic-plane-high', () => makePlaneIconCanvas('#F5B400', '#1F2937')],
      ['traffic-plane-mid', () => makePlaneIconCanvas('#22C55E', '#14532D')],
      ['traffic-plane-low', () => makePlaneIconCanvas('#0EA5E9', '#0C4A6E')],
      ['traffic-plane-ground', () => makePlaneIconCanvas('#9AA0A6', '#374151')],
      ['traffic-heli-air', () => makeHeliIconCanvas('#F97316', '#431407')],
      ['traffic-heli-ground', () => makeHeliIconCanvas('#9AA0A6', '#374151')],
    ];
    for (const [id, factory] of defs) {
      if (!map.hasImage(id)) {
        map.addImage(id, factory(), { pixelRatio: 2 });
      }
    }
  }

  function getTrafficIconName(ac) {
    if (ac.isHelicopter) {
      return ac.onGround ? 'traffic-heli-ground' : 'traffic-heli-air';
    }
    if (ac.onGround) return 'traffic-plane-ground';
    const alt = ac.altFt != null ? ac.altFt : 0;
    if (alt >= 25000) return 'traffic-plane-high';
    if (alt >= 10000) return 'traffic-plane-mid';
    return 'traffic-plane-low';
  }

  function getTrafficBoundsGeoJson() {
    const b = (trafficData && trafficData.bounds) || TRAFFIC_DEFAULT_BOUNDS;
    return {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: {},
          geometry: {
            type: 'LineString',
            coordinates: [
              [b.lomin, b.lamin],
              [b.lomax, b.lamin],
              [b.lomax, b.lamax],
              [b.lomin, b.lamax],
              [b.lomin, b.lamin],
            ],
          },
        },
      ],
    };
  }

  function getFilteredTraffic() {
    const list = (trafficData && Array.isArray(trafficData.aircraft)) ? trafficData.aircraft : [];
    if (trafficFilter === 'nepal') return list.filter(ac => ac.inNepal);
    if (trafficFilter === 'airborne') return list.filter(ac => !ac.onGround);
    return list;
  }

  function buildTrafficGeoJson() {
    const items = getFilteredTraffic();
    return {
      type: 'FeatureCollection',
      features: items.map(ac => {
        const st = trafficMotionMap.get(ac.hex);
        const lng = st ? st.curLng : ac.lng;
        const lat = st ? st.curLat : ac.lat;
        const track = st ? st.curTrack : (ac.track != null ? ac.track : 0);
        return {
          type: 'Feature',
          geometry: {
            type: 'Point',
            coordinates: [lng, lat],
          },
          properties: {
            hex: ac.hex,
            callsign: ac.callsign || ac.hex.toUpperCase(),
            registration: ac.registration || '',
            typeCode: ac.typeCode || '',
            isHelicopter: ac.isHelicopter ? 1 : 0,
            altFt: ac.altFt != null ? ac.altFt : -1,
            onGround: ac.onGround ? 1 : 0,
            speedKt: ac.speedKt != null ? ac.speedKt : -1,
            track,
            verticalRateFpm: ac.verticalRateFpm != null ? ac.verticalRateFpm : '',
            squawk: ac.squawk || '',
            originCountry: ac.originCountry || '',
            inNepal: ac.inNepal ? 1 : 0,
            seenSec: ac.seenSec != null ? ac.seenSec : -1,
            source: ac.source || '',
            icon: getTrafficIconName(ac),
            label: `${ac.callsign || ac.hex.toUpperCase()}${!ac.onGround && ac.altFt != null ? `\n${Math.round(ac.altFt / 100) < 100 ? '0' : ''}${Math.round(ac.altFt / 100)}` : ''}`,
            sortKey: ac.onGround ? 0 : (ac.inNepal ? 200000 : 100000) + (ac.altFt || 0),
          },
        };
      }),
    };
  }

  function trafficPopupHtml(ac) {
    const altFt = ac.altFt != null && ac.altFt >= 0 ? Math.round(ac.altFt) : null;
    const altM = altFt != null ? Math.round(altFt * 0.3048) : null;
    const spdKt = ac.speedKt != null && ac.speedKt >= 0 ? Math.round(ac.speedKt) : null;
    const spdKmh = spdKt != null ? Math.round(spdKt * 1.852) : null;
    const vr = ac.verticalRateFpm !== '' && ac.verticalRateFpm != null ? Number(ac.verticalRateFpm) : null;
    let vrText = '—';
    if (vr != null && Number.isFinite(vr)) {
      if (vr > 150) vrText = `↑ +${vr.toLocaleString()} fpm`;
      else if (vr < -150) vrText = `↓ ${vr.toLocaleString()} fpm`;
      else vrText = `→ Level (${vr} fpm)`;
    }
    const seen = ac.seenSec != null && ac.seenSec >= 0 ? `${ac.seenSec}s ago` : 'Live';
    const metaParts = [ac.registration, ac.typeCode].filter(Boolean).join(' · ');

    return `
      <div class="pop-wrap">
        <button type="button" class="pop-close" onclick="this.closest('.maplibregl-popup').remove()" title="Close">✕</button>
        <p class="pop-title" style="font-size:15px; margin-bottom:2px;">
          ${ac.isHelicopter ? '🚁' : '✈️'} ${escapeHtml(ac.callsign || ac.hex.toUpperCase())}
          <span class="traffic-badge ${ac.inNepal ? 'nepal' : 'region'}">${ac.inNepal ? 'Nepal' : 'Region'}</span>
          <span class="traffic-badge ${ac.onGround ? 'ground' : 'airborne'}">${ac.onGround ? 'Ground' : 'Airborne'}</span>
        </p>
        <p class="pop-coords-inline">
          ${metaParts ? `${escapeHtml(metaParts)} · ` : ''}ICAO ${escapeHtml(String(ac.hex).toUpperCase())}
        </p>
        <div class="pop-row"><span class="pop-label">Position</span><span class="pop-val">${Number(ac.lat).toFixed(4)}, ${Number(ac.lng).toFixed(4)}</span></div>
        <div class="pop-row"><span class="pop-label">Altitude</span><span class="pop-val">${ac.onGround ? 'On ground' : (altFt != null ? `${altFt.toLocaleString()} ft (${altM.toLocaleString()} m)` : '—')}</span></div>
        <div class="pop-row"><span class="pop-label">Speed</span><span class="pop-val">${spdKt != null ? `${spdKt} kt (${spdKmh} km/h)` : '—'}</span></div>
        <div class="pop-row"><span class="pop-label">Heading</span><span class="pop-val">${ac.track != null ? `${Math.round(ac.track)}°` : '—'}</span></div>
        <div class="pop-row"><span class="pop-label">Vertical rate</span><span class="pop-val">${escapeHtml(vrText)}</span></div>
        ${ac.squawk ? `<div class="pop-row"><span class="pop-label">Squawk</span><span class="pop-val">${escapeHtml(String(ac.squawk))}</span></div>` : ''}
        ${ac.originCountry ? `<div class="pop-row"><span class="pop-label">Origin</span><span class="pop-val">${escapeHtml(String(ac.originCountry))}</span></div>` : ''}
        <div class="pop-row"><span class="pop-label">Updated</span><span class="pop-val">${escapeHtml(seen)}${ac.source ? ` · ${escapeHtml(String(ac.source))}` : ''}</span></div>
      </div>
    `;
  }

  function ensureTrafficLayers() {
    ensureTrafficIcons();

    if (!map.getSource('traffic-bounds-source')) {
      map.addSource('traffic-bounds-source', {
        type: 'geojson',
        data: getTrafficBoundsGeoJson(),
      });
    }
    if (!map.getLayer('traffic-bounds-line')) {
      map.addLayer({
        id: 'traffic-bounds-line',
        type: 'line',
        source: 'traffic-bounds-source',
        layout: {
          visibility: trafficVisible ? 'visible' : 'none',
        },
        paint: {
          'line-color': '#1A73E8',
          'line-width': 1.5,
          'line-opacity': 0.55,
          'line-dasharray': [4, 3],
        },
      });
    }

    if (!map.getSource('traffic-trails-source')) {
      map.addSource('traffic-trails-source', {
        type: 'geojson',
        data: buildTrafficTrailsGeoJson(),
      });
    }
    if (!map.getLayer('traffic-trails-layer')) {
      map.addLayer({
        id: 'traffic-trails-layer',
        type: 'line',
        source: 'traffic-trails-source',
        layout: {
          visibility: trafficVisible ? 'visible' : 'none',
          'line-cap': 'round',
          'line-join': 'round',
        },
        paint: {
          'line-color': ['case', ['==', ['get', 'inNepal'], 1], '#60A5FA', '#FCD34D'],
          'line-width': ['interpolate', ['linear'], ['zoom'], 4, 1.2, 8, 2.0, 12, 2.6],
          'line-opacity': 0.65,
        },
      });
    }

    if (!map.getSource('traffic-source')) {
      map.addSource('traffic-source', {
        type: 'geojson',
        data: buildTrafficGeoJson(),
      });
    }

    if (!map.getLayer('traffic-icons-layer')) {
      map.addLayer({
        id: 'traffic-icons-layer',
        type: 'symbol',
        source: 'traffic-source',
        layout: {
          visibility: trafficVisible ? 'visible' : 'none',
          'icon-image': ['get', 'icon'],
          'icon-size': [
            'interpolate', ['linear'], ['zoom'],
            4, 0.52,
            7, 0.72,
            10, 0.92,
            13, 1.08,
          ],
          'icon-rotate': ['get', 'track'],
          'icon-rotation-alignment': 'map',
          'icon-allow-overlap': true,
          'icon-ignore-placement': true,
          'symbol-sort-key': ['get', 'sortKey'],
        },
        paint: {
          'icon-opacity': 0.98,
        },
      });
    }

    if (!trafficEventsBound) {
      trafficEventsBound = true;
      map.on('mouseenter', 'traffic-icons-layer', () => {
        map.getCanvas().style.cursor = 'pointer';
      });
      map.on('mouseleave', 'traffic-icons-layer', () => {
        map.getCanvas().style.cursor = '';
      });
      map.on('click', 'traffic-icons-layer', (e) => {
        if (!trafficVisible) return;
        const feat = e.features && e.features[0];
        if (!feat) return;
        const p = feat.properties || {};
        const coords = feat.geometry && feat.geometry.coordinates;
        if (!coords) return;

        // Prevent the map click handler from opening the "log hazard" modal.
        if (e.originalEvent) e.originalEvent.stopPropagation();

        const liveAc = (trafficData && Array.isArray(trafficData.aircraft))
          ? trafficData.aircraft.find(item => item.hex === p.hex)
          : null;
        const acObj = liveAc || {
          hex: p.hex,
          callsign: p.callsign,
          registration: p.registration || null,
          typeCode: p.typeCode || null,
          isHelicopter: Boolean(Number(p.isHelicopter)),
          lat: coords[1],
          lng: coords[0],
          altFt: p.altFt >= 0 ? Number(p.altFt) : null,
          onGround: Boolean(Number(p.onGround)),
          speedKt: p.speedKt >= 0 ? Number(p.speedKt) : null,
          track: Number(p.track),
          verticalRateFpm: p.verticalRateFpm,
          squawk: p.squawk || null,
          originCountry: p.originCountry || null,
          inNepal: Boolean(Number(p.inNepal)),
          seenSec: p.seenSec >= 0 ? Number(p.seenSec) : null,
          source: p.source || '',
        };

        openTrafficPopupForAircraft(acObj);
      });
    }
  }

  function pushTrafficFrameToMap(forceLabelText = false) {
    const src = map.getSource('traffic-source');
    if (src) src.setData(buildTrafficGeoJson());
    const tSrc = map.getSource('traffic-trails-source');
    if (tSrc) tSrc.setData(buildTrafficTrailsGeoJson());
    syncTrafficLabelMarkers(forceLabelText);
    if (activeTrafficHex && activeTrafficPopup && activeTrafficPopup.isOpen()) {
      const st = trafficMotionMap.get(activeTrafficHex);
      if (st) {
        activeTrafficPopup.setLngLat([st.curLng, st.curLat]);
      }
    }
  }

  function updateTrafficLayerData() {
    ensureTrafficLayers();
    const bSrc = map.getSource('traffic-bounds-source');
    if (bSrc) bSrc.setData(getTrafficBoundsGeoJson());
    if (map.getLayer('traffic-icons-layer')) {
      map.setLayoutProperty('traffic-icons-layer', 'visibility', trafficVisible ? 'visible' : 'none');
    }
    if (map.getLayer('traffic-trails-layer')) {
      map.setLayoutProperty('traffic-trails-layer', 'visibility', trafficVisible ? 'visible' : 'none');
    }
    if (map.getLayer('traffic-bounds-line')) {
      map.setLayoutProperty('traffic-bounds-line', 'visibility', trafficVisible ? 'visible' : 'none');
    }
    pushTrafficFrameToMap(true);

    // Refresh popup metadata when new server data arrives (position glides automatically).
    if (activeTrafficHex && activeTrafficPopup && activeTrafficPopup.isOpen() && trafficData) {
      const updated = trafficData.aircraft.find(item => item.hex === activeTrafficHex);
      if (updated) {
        const st = trafficMotionMap.get(activeTrafficHex);
        activeTrafficPopup
          .setLngLat([st ? st.curLng : updated.lng, st ? st.curLat : updated.lat])
          .setHTML(trafficPopupHtml(updated));
      }
    }
  }

  function trafficAnimationLoop(rafTs) {
    if (!trafficVisible || document.hidden) {
      trafficAnimRafId = null;
      return;
    }
    trafficAnimRafId = requestAnimationFrame(trafficAnimationLoop);
    if (!trafficData) return;

    const nowMs = Date.now();
    if (!trafficLastFrameMs) {
      trafficLastFrameMs = rafTs;
      return;
    }
    if (rafTs - trafficLastGeoJsonMs < TRAFFIC_ANIM_TICK_MS) return;

    const dtSec = Math.min(Math.max((rafTs - trafficLastFrameMs) / 1000, 0.01), 0.5);
    trafficLastFrameMs = rafTs;
    trafficLastGeoJsonMs = rafTs;

    stepTrafficMotion(dtSec, nowMs);
    pushTrafficFrameToMap(false);
  }

  function startTrafficAnimation() {
    if (trafficAnimRafId != null) return;
    trafficLastFrameMs = 0;
    trafficLastGeoJsonMs = 0;
    trafficAnimRafId = requestAnimationFrame(trafficAnimationLoop);
  }

  function stopTrafficAnimation() {
    if (trafficAnimRafId != null) {
      cancelAnimationFrame(trafficAnimRafId);
      trafficAnimRafId = null;
    }
  }

  function renderTrafficBar() {
    if (!trafficBarStatus) return;
    if (!trafficData) {
      trafficBarStatus.textContent = '✈️ Loading live aircraft…';
      return;
    }
    const total = trafficData.totalCount || 0;
    const nepal = trafficData.nepalCount || 0;
    const shown = getFilteredTraffic().length;
    trafficBarStatus.classList.remove('is-error');
    if (trafficFilter === 'all') {
      trafficBarStatus.textContent = `✈️ ${total} aircraft (${nepal} over Nepal)`;
    } else if (trafficFilter === 'nepal') {
      trafficBarStatus.textContent = `✈️ ${shown} over Nepal (${total} in region)`;
    } else {
      trafficBarStatus.textContent = `✈️ ${shown} airborne (${nepal} over Nepal)`;
    }

    if (trafficBtnBadge) {
      trafficBtnBadge.textContent = String(total);
      trafficBtnBadge.style.display = trafficVisible || total > 0 ? 'inline-flex' : 'none';
    }
    if (trafficCountEl) {
      trafficCountEl.textContent = trafficVisible ? `${total} air traffic` : '';
    }
    if (trafficMetaLine) {
      const srcs = Array.isArray(trafficData.sources) && trafficData.sources.length
        ? trafficData.sources.join(' + ')
        : 'ADS-B';
      const timeStr = trafficData.updatedAt
        ? new Date(trafficData.updatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
        : '';
      trafficMetaLine.textContent = `Nepal + India / Tibet / Bhutan / Bangladesh · ${srcs}${timeStr ? ` · ${timeStr}` : ''} · smooth live`;
    }
  }

  function fitTrafficRegion() {
    const b = (trafficData && trafficData.bounds) || TRAFFIC_DEFAULT_BOUNDS;
    map.fitBounds(
      [[b.lomin, b.lamin], [b.lomax, b.lamax]],
      {
        padding: {
          top: 70,
          bottom: 40,
          left: window.innerWidth > MOBILE_BREAKPOINT ? 410 : 18,
          right: 18,
        },
        duration: 750,
      }
    );
  }

  async function loadLiveTraffic(forceRefresh = false, isRetry = false) {
    if (trafficFetching) return;
    trafficFetching = true;
    if (trafficRefreshBtn) trafficRefreshBtn.disabled = true;
    let shouldRetry = false;
    try {
      const url = forceRefresh ? '/traffic?refresh=1' : '/traffic';
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 9000);
      let res;
      try {
        res = await fetch(url, { cache: 'no-store', signal: controller.signal });
      } finally {
        clearTimeout(timeoutId);
      }
      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      if (!contentType.includes('application/json')) {
        if ((res.status === 502 || res.status === 503 || res.status === 504 || res.ok) && !isRetry) {
          shouldRetry = true;
          throw new Error('Traffic feed is updating — retrying…');
        }
        throw new Error(res.ok ? 'Traffic feed is updating — tap ↻ in a few seconds' : `Traffic endpoint HTTP ${res.status}`);
      }
      const data = await res.json();
      if (!res.ok) {
        if ((res.status === 502 || res.status === 503 || res.status === 504) && !isRetry) {
          shouldRetry = true;
        }
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      trafficFailStreak = 0;
      trafficData = data;
      ingestTrafficMotion(Array.isArray(data.aircraft) ? data.aircraft : [], data.updatedAt);
      updateTrafficLayerData();
      renderTrafficBar();
      if (trafficVisible && !document.hidden) startTrafficAnimation();
    } catch (err) {
      trafficFailStreak += 1;
      console.error('Live traffic fetch failed:', err);
      // If we already have live aircraft gliding on screen, swallow occasional transient blips
      // unless they fail repeatedly.
      if ((!trafficData || trafficFailStreak >= 3) && trafficBarStatus) {
        trafficBarStatus.classList.add('is-error');
        const msg = err && err.name === 'AbortError'
          ? 'Traffic request timed out — tap ↻ to retry'
          : (err.message || 'Could not load live aircraft');
        trafficBarStatus.textContent = '⚠️ ' + msg;
      }
    } finally {
      trafficFetching = false;
      if (trafficRefreshBtn) trafficRefreshBtn.disabled = false;
      if (shouldRetry && trafficVisible) {
        setTimeout(() => loadLiveTraffic(false, true), 1500);
      }
    }
  }

  function startTrafficPolling() {
    if (trafficPollTimer) return;
    trafficPollTimer = setInterval(() => {
      if (trafficVisible && !document.hidden) {
        loadLiveTraffic(false);
      }
    }, TRAFFIC_POLL_INTERVAL_MS);
  }

  function stopTrafficPolling() {
    if (trafficPollTimer) {
      clearInterval(trafficPollTimer);
      trafficPollTimer = null;
    }
  }

  function setTrafficMinimized(min) {
    trafficMinimized = Boolean(min);
    if (trafficFloatingBar) trafficFloatingBar.classList.toggle('is-minimized', trafficMinimized);
    if (trafficBarMinBtn) {
      trafficBarMinBtn.textContent = trafficMinimized ? '+' : '−';
      trafficBarMinBtn.title = trafficMinimized ? 'Expand' : 'Minimize';
    }
  }

  function setTrafficVisible(show) {
    trafficVisible = Boolean(show);
    if (trafficToggleBtn) trafficToggleBtn.classList.toggle('active', trafficVisible);
    if (trafficFloatingBar) trafficFloatingBar.style.display = trafficVisible ? 'flex' : 'none';
    if (trafficVisible) {
      setTrafficMinimized(false);
      if (window.innerWidth <= MOBILE_BREAKPOINT) setPanelOpen(false);
      ensureTrafficLayers();
      updateTrafficLayerData();
      if (!trafficAutoFitDone) {
        trafficAutoFitDone = true;
        fitTrafficRegion();
      }
      loadLiveTraffic(false);
      startTrafficPolling();
      startTrafficAnimation();
    } else {
      stopTrafficPolling();
      stopTrafficAnimation();
      clearTrafficLabelMarkers();
      if (activeTrafficPopup) {
        activeTrafficPopup.remove();
        activeTrafficPopup = null;
        activeTrafficHex = null;
      }
      if (trafficCountEl) trafficCountEl.textContent = '';
      if (map.getLayer('traffic-icons-layer')) {
        map.setLayoutProperty('traffic-icons-layer', 'visibility', 'none');
      }
      if (map.getLayer('traffic-trails-layer')) {
        map.setLayoutProperty('traffic-trails-layer', 'visibility', 'none');
      }
      if (map.getLayer('traffic-bounds-line')) {
        map.setLayoutProperty('traffic-bounds-line', 'visibility', 'none');
      }
    }
  }

  if (trafficToggleBtn) {
    trafficToggleBtn.addEventListener('click', () => setTrafficVisible(!trafficVisible));
  }
  if (trafficBarCloseBtn) {
    trafficBarCloseBtn.addEventListener('click', () => setTrafficVisible(false));
  }
  if (trafficBarMinBtn) {
    trafficBarMinBtn.addEventListener('click', () => setTrafficMinimized(!trafficMinimized));
  }
  if (trafficBarStatus) {
    trafficBarStatus.addEventListener('click', () => setTrafficMinimized(!trafficMinimized));
  }
  if (trafficRefreshBtn) {
    trafficRefreshBtn.addEventListener('click', () => loadLiveTraffic(true));
  }
  if (trafficFitBtn) {
    trafficFitBtn.addEventListener('click', () => fitTrafficRegion());
  }
  if (trafficLabelsBtn) {
    trafficLabelsBtn.addEventListener('click', () => {
      trafficShowLabels = !trafficShowLabels;
      trafficLabelsBtn.classList.toggle('active', trafficShowLabels);
      syncTrafficLabelMarkers();
    });
  }
  map.on('moveend', () => {
    if (trafficVisible) syncTrafficLabelMarkers();
  });
  document.querySelectorAll('button[data-traffic-filter]').forEach(btn => {
    btn.addEventListener('click', () => {
      trafficFilter = btn.getAttribute('data-traffic-filter') || 'all';
      document.querySelectorAll('button[data-traffic-filter]').forEach(b => b.classList.toggle('active', b === btn));
      updateTrafficLayerData();
      renderTrafficBar();
    });
  });

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && trafficVisible) {
      loadLiveTraffic(false);
      startTrafficAnimation();
    } else if (document.hidden) {
      stopTrafficAnimation();
    }
  });

  map.on('styledata', () => {
    if (trafficVisible || map.getSource('traffic-source')) {
      setTimeout(() => {
        ensureTrafficLayers();
        updateTrafficLayerData();
      }, 60);
    }
  });

  // ── Live Views & Recent Photos (Windy Webcams, YouTube Live, Flickr, Wikimedia, Himawari-9) ──
  const liveViewsToggleBtn = document.getElementById('liveViewsToggleBtn');
  const liveViewsFloatingBar = document.getElementById('liveViewsFloatingBar');
  const liveViewsBarTitleWrap = document.getElementById('liveViewsBarTitleWrap');
  const liveViewsBarSub = document.getElementById('liveViewsBarSub');
  const liveViewsRefreshBtn = document.getElementById('liveViewsRefreshBtn');
  const liveViewsBarMinBtn = document.getElementById('liveViewsBarMinBtn');
  const liveViewsBarCloseBtn = document.getElementById('liveViewsBarCloseBtn');
  const liveViewsPickMapBtn = document.getElementById('liveViewsPickMapBtn');
  const liveViewsCenterBtn = document.getElementById('liveViewsCenterBtn');
  const liveViewsRadiusSelect = document.getElementById('liveViewsRadiusSelect');
  const liveViewsAgeSelect = document.getElementById('liveViewsAgeSelect');
  const liveViewsOlderCheck = document.getElementById('liveViewsOlderCheck');
  const liveViewsSourceStatus = document.getElementById('liveViewsSourceStatus');
  const liveViewsContent = document.getElementById('liveViewsContent');
  const liveViewsSatLinks = document.getElementById('liveViewsSatLinks');

  let liveViewsVisible = false;
  let liveViewsMinimized = false;
  let liveViewsPickMode = false;
  let liveViewsCoords = null; // { lat, lng }
  let liveViewsMarker = null;

  function formatMediaAge(item) {
    if (item.isLive && item.source === 'youtube') return 'LIVE stream';
    if (item.ageHours == null) return item.timestampIso ? new Date(item.timestampIso).toLocaleDateString() : 'Unknown time';
    if (item.ageHours < 1) {
      const m = Math.max(1, Math.round(item.ageHours * 60));
      return `${m}m ago`;
    }
    if (item.ageHours < 48) return `${item.ageHours.toFixed(item.ageHours < 10 ? 1 : 0)}h ago`;
    const days = Math.round(item.ageHours / 24);
    return `${days}d ago`;
  }

  function mediaSourceBadge(item) {
    if (item.source === 'youtube') return { cls: 'live', label: 'YouTube Live' };
    if (item.source === 'windy_webcam') return { cls: 'windy', label: 'Windy Cam' };
    if (item.source === 'flickr') return { cls: 'flickr', label: 'Flickr' };
    return { cls: 'wiki', label: 'Wikimedia' };
  }

  function renderMediaCardHtml(item) {
    const badge = mediaSourceBadge(item);
    const ageText = formatMediaAge(item);
    const imgHtml = item.imageUrl
      ? `<img class="liveviews-thumb" src="${escapeHtml(item.imageUrl)}" alt="${escapeHtml(item.title)}" loading="lazy" referrerpolicy="no-referrer" />`
      : `<div class="liveviews-thumb"></div>`;
    return `
      <a class="liveviews-card" href="${escapeHtml(item.linkUrl)}" target="_blank" rel="noopener noreferrer">
        ${imgHtml}
        <div class="liveviews-card-body">
          <div class="liveviews-card-title" title="${escapeHtml(item.title)}">${escapeHtml(item.title)}</div>
          <div class="liveviews-card-meta">
            <span class="liveviews-badge ${badge.cls}">${escapeHtml(badge.label)}</span>
            <span>${escapeHtml(ageText)}</span>
            <span>· ${escapeHtml(String(item.distanceKm))} km</span>
          </div>
          ${item.attribution ? `<div class="liveviews-card-meta">${escapeHtml(item.attribution)}</div>` : ''}
        </div>
      </a>
    `;
  }

  function setLiveViewsPin(lat, lng) {
    liveViewsCoords = { lat, lng };
    if (liveViewsMarker) {
      liveViewsMarker.setLngLat([lng, lat]);
    } else {
      const el = document.createElement('div');
      el.style.cssText = 'width:16px;height:16px;border-radius:50%;background:#6366F1;border:3px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,.35);';
      liveViewsMarker = new maplibregl.Marker({ element: el }).setLngLat([lng, lat]).addTo(map);
    }
  }

  async function loadNearbyMedia(lat, lng) {
    if (!liveViewsContent) return;
    setLiveViewsPin(lat, lng);
    const radius = Number(liveViewsRadiusSelect?.value || 35);
    const maxHours = Number(liveViewsAgeSelect?.value || 7);
    const includeOlder = liveViewsOlderCheck?.checked ? '1' : '0';

    if (liveViewsBarSub) {
      liveViewsBarSub.textContent = `${lat.toFixed(4)}, ${lng.toFixed(4)} · within ${radius} km · ≤${maxHours}h`;
    }
    liveViewsContent.innerHTML = '<span class="route-empty-note">Searching live cams &amp; recent public photos…</span>';
    if (liveViewsSourceStatus) liveViewsSourceStatus.textContent = '';

    try {
      const res = await fetch(
        `/nearby-media?lat=${encodeURIComponent(lat.toFixed(5))}&lng=${encodeURIComponent(lng.toFixed(5))}&radius=${radius}&maxHours=${maxHours}&includeOlder=${includeOlder}`
      );
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }

      const notes = [];
      const windy = data.sources?.windyWebcams;
      if (windy?.status === 'ok') {
        notes.push(`Windy: ${windy.recentCount} recent${windy.olderCount ? ` (${windy.olderCount} older)` : ''}`);
      } else if (windy?.status === 'unauthorized') {
        notes.push('Windy Webcams key needed (add WINDY_WEBCAMS_API_KEY)');
      } else if (windy?.status === 'missing_key') {
        notes.push('Windy Webcams off (no key)');
      }
      notes.push(`YouTube: ${data.sources?.youtube?.count ?? 0}`);
      if (data.sources?.flickr?.status === 'ok') {
        notes.push(`Flickr: ${data.sources.flickr.count}`);
      }
      if (data.sources?.wikimedia?.status === 'ok') {
        notes.push(`Wiki ref: ${data.sources.wikimedia.referenceCount}`);
      }
      if (liveViewsSourceStatus) {
        liveViewsSourceStatus.textContent = notes.join(' · ');
      }

      const recentItems = Array.isArray(data.recentItems) ? data.recentItems : [];
      const refItems = Array.isArray(data.referenceItems) ? data.referenceItems : [];
      const parts = [];

      if (recentItems.length > 0) {
        parts.push(`<div class="liveviews-section-title">Live &amp; Recent (≤${maxHours}h)</div>`);
        for (const item of recentItems) parts.push(renderMediaCardHtml(item));
      } else {
        const refHint = data.referenceAvailableCount > 0 && !liveViewsOlderCheck?.checked
          ? ` Tick "Older ref" to view ${data.referenceAvailableCount} older reference photo(s).`
          : '';
        parts.push(
          `<span class="route-empty-note">No public ground photos or webcams updated within the last ${maxHours}h in ${radius} km.${refHint} Use Himawari-9 / Windy Satellite links below for live cloud cover.</span>`
        );
      }

      if (refItems.length > 0) {
        parts.push('<div class="liveviews-section-title">Older Reference Photos</div>');
        for (const item of refItems) parts.push(renderMediaCardHtml(item));
      }

      liveViewsContent.innerHTML = parts.join('');

      if (liveViewsSatLinks) {
        const links = Array.isArray(data.satelliteLinks) ? data.satelliteLinks : [];
        liveViewsSatLinks.innerHTML = links
          .map(l => `<a class="liveviews-sat-pill" href="${escapeHtml(l.url)}" target="_blank" rel="noopener noreferrer" title="${escapeHtml(l.note || '')}">${escapeHtml(l.label)} ↗</a>`)
          .join('');
      }
    } catch (err) {
      liveViewsContent.innerHTML = `<span class="route-empty-note">Failed to load nearby views: ${escapeHtml(err.message || String(err))}</span>`;
    }
  }

  function setLiveViewsMinimized(min) {
    liveViewsMinimized = Boolean(min);
    if (liveViewsFloatingBar) liveViewsFloatingBar.classList.toggle('is-minimized', liveViewsMinimized);
    if (liveViewsBarMinBtn) liveViewsBarMinBtn.textContent = liveViewsMinimized ? '+' : '−';
  }

  function setLiveViewsVisible(show) {
    liveViewsVisible = Boolean(show);
    if (liveViewsFloatingBar) liveViewsFloatingBar.style.display = liveViewsVisible ? 'flex' : 'none';
    if (liveViewsToggleBtn) liveViewsToggleBtn.classList.toggle('active', liveViewsVisible);
    if (!liveViewsVisible) {
      liveViewsPickMode = false;
      if (liveViewsPickMapBtn) liveViewsPickMapBtn.classList.remove('picking');
      if (liveViewsMarker) {
        liveViewsMarker.remove();
        liveViewsMarker = null;
      }
    } else if (!liveViewsCoords) {
      const c = map.getCenter();
      loadNearbyMedia(c.lat, c.lng);
    }
  }

  window.handleLiveViewsMapPick = function (lngLat) {
    if (!liveViewsVisible || !liveViewsPickMode) return false;
    liveViewsPickMode = false;
    if (liveViewsPickMapBtn) liveViewsPickMapBtn.classList.remove('picking');
    loadNearbyMedia(lngLat.lat, lngLat.lng);
    return true;
  };

  if (liveViewsToggleBtn) {
    liveViewsToggleBtn.addEventListener('click', () => {
      if (liveViewsVisible) {
        setLiveViewsVisible(false);
      } else {
        setLiveViewsMinimized(false);
        setLiveViewsVisible(true);
      }
    });
  }
  if (liveViewsBarTitleWrap) {
    liveViewsBarTitleWrap.addEventListener('click', () => setLiveViewsMinimized(!liveViewsMinimized));
  }
  if (liveViewsBarMinBtn) {
    liveViewsBarMinBtn.addEventListener('click', () => setLiveViewsMinimized(!liveViewsMinimized));
  }
  if (liveViewsBarCloseBtn) {
    liveViewsBarCloseBtn.addEventListener('click', () => setLiveViewsVisible(false));
  }
  if (liveViewsRefreshBtn) {
    liveViewsRefreshBtn.addEventListener('click', () => {
      const target = liveViewsCoords || map.getCenter();
      loadNearbyMedia(target.lat, target.lng);
    });
  }
  if (liveViewsPickMapBtn) {
    liveViewsPickMapBtn.addEventListener('click', () => {
      liveViewsPickMode = !liveViewsPickMode;
      liveViewsPickMapBtn.classList.toggle('picking', liveViewsPickMode);
    });
  }
  if (liveViewsCenterBtn) {
    liveViewsCenterBtn.addEventListener('click', () => {
      const c = map.getCenter();
      loadNearbyMedia(c.lat, c.lng);
    });
  }
  [liveViewsRadiusSelect, liveViewsAgeSelect, liveViewsOlderCheck].forEach(el => {
    if (el) {
      el.addEventListener('change', () => {
        if (liveViewsCoords) loadNearbyMedia(liveViewsCoords.lat, liveViewsCoords.lng);
      });
    }
  });