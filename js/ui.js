import {
  state,
  SCREEN_LETTERS,
  ICONS,
  $,
  clamp,
  escapeHtml,
  screenTagClass,
  formatTime,
  toast,
  clampPan,
  computeAnchoredZoom,
  createScreenState,
  getScreenIds,
  isProjectorOpen,
  resetScreenView,
  getStoredBaseUrl,
  setStoredBaseUrl,
  emit
} from './state.js';
import { handleFilesImport } from './importer.js';
import {
  getPageCacheSize,
  getRenderedPageCanvas,
  drainStudioRender,
  drainProjectorRender,
  scheduleFastRender,
  scheduleZoomCrispRender,
  clearScreenZoomTimer,
  purgeDeckResources
} from './renderer.js';
import {
  openProjectorWindow,
  closeProjector,
  closeAllProjectors,
  updateProjectorHud
} from './projector.js';
import {
  renderQr,
  copyRemoteLink,
  updatePeerStatusUI,
  broadcastStateToRemotes,
  broadcastViewToRemotes,
  broadcastNoteToRemotes,
  broadcastTimerToRemotes,
  broadcastLaserToRemotes,
  setHostLaserDot,
  disconnectAllRemotes,
  openLocalTestRemote
} from './remote.js';

const uiState = {
  openDropdownSid: '',
  thumbSig: '',
  thumbGen: 0,
  searchTimer: null,
  noteSendTimer: null,
  noteCooldown: 0,
  sidebarResizeTimer: null,
  winResizeTimer: null,
  initialized: false
};

const SVG_CHEVRON_DOWN = '<svg class="deck-dd-chevron" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>';
const SVG_CHECK = '<svg class="deck-dd-check" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>';
const SVG_UPLOAD = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" x2="12" y1="3" y2="15"/></svg>';
const SVG_DETACH = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" x2="21" y1="14" y2="3"/></svg>';
const SVG_TRASH = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/></svg>';

function deckTypeMeta(deck) {
  if (!deck) return { cls: '', label: '', meta: '' };
  if (deck.type === 'pdf') return { cls: 'pdf', label: 'PDF', meta: `${deck.numPages} หน้า` };
  if (deck.type === 'pptx') return { cls: 'pptx', label: 'PPTX', meta: `${deck.numPages} หน้า` };
  if (deck.type === 'media' && deck.mediaKind === 'video') return { cls: 'vid', label: 'VIDEO', meta: 'วิดีโอ' };
  return { cls: 'img', label: deck.isAnimatedGif ? 'GIF' : 'IMG', meta: 'รูปภาพ' };
}

function closeDeckDropdown() {
  if (!uiState.openDropdownSid) return;
  const prevSid = uiState.openDropdownSid;
  uiState.openDropdownSid = '';
  const dd = $(`deckDd${prevSid}`);
  if (dd) {
    dd.classList.remove('is-open');
    dd.querySelector('.deck-dd-menu')?.classList.add('hidden');
  }
  $(`screenCard${prevSid}`)?.classList.remove('dd-open');
}

function renderDropdownMenuHtml(sid) {
  const s = state.screens[sid];
  const decks = Array.from(state.decks.values());
  const rows = [];

  rows.push(`
    <button class="deck-dd-item ${!s?.deckId ? 'is-selected' : ''}" data-dd-select="" data-sid="${sid}" type="button">
      <span class="deck-dd-item-left">
        <span class="deck-dd-item-name is-muted">— ไม่มีสไลด์ (ว่าง) —</span>
      </span>
      ${!s?.deckId ? SVG_CHECK : ''}
    </button>
  `);

  if (decks.length) {
    rows.push('<div class="deck-dd-divider"></div>');
    decks.forEach((deck) => {
      const m = deckTypeMeta(deck);
      const selected = s?.deckId === deck.id;
      rows.push(`
        <button class="deck-dd-item ${selected ? 'is-selected' : ''}" data-dd-select="${deck.id}" data-sid="${sid}" type="button">
          <span class="deck-dd-item-left">
            <span class="deck-dd-type ${m.cls}">${m.label}</span>
            <span class="deck-dd-item-name" title="${escapeHtml(deck.name)}">${escapeHtml(deck.name)}</span>
          </span>
          <span class="deck-dd-item-meta">${escapeHtml(m.meta)}</span>
          ${selected ? SVG_CHECK : ''}
        </button>
      `);
    });
  }

  rows.push('<div class="deck-dd-divider"></div>');
  rows.push(`
    <button class="deck-dd-item deck-dd-action" data-dd-import="1" type="button">
      ${SVG_UPLOAD}
      <span>นำเข้าไฟล์ใหม่...</span>
    </button>
  `);
  return rows.join('');
}

export function syncDeckDropdownButton(sid) {
  const s = state.screens[sid];
  const dd = $(`deckDd${sid}`);
  if (!dd || !s) return;
  const deck = state.decks.get(s.deckId);
  const btnLeft = dd.querySelector('.deck-dd-btn-left');
  if (btnLeft) {
    if (deck) {
      const m = deckTypeMeta(deck);
      btnLeft.innerHTML = `<span class="deck-dd-type ${m.cls}">${m.label}</span><span class="deck-dd-label">${escapeHtml(deck.name)}</span>`;
    } else {
      btnLeft.innerHTML = '<span class="deck-dd-label is-placeholder">เลือกไฟล์สไลด์...</span>';
    }
  }
  const menu = dd.querySelector('.deck-dd-menu');
  if (menu && uiState.openDropdownSid === sid) {
    menu.innerHTML = renderDropdownMenuHtml(sid);
  }
}

// ===== Status Bar Telemetry =====
export function updateStatusBar() {
  const ids = getScreenIds();
  const openCount = ids.filter((sid) => isProjectorOpen(sid)).length;

  const stRender = $('stRenderText');
  if (stRender) stRender.textContent = `Render: ${state.lastRenderMs}ms · DPR ${Number(state.lastDpr || 1).toFixed(1)}`;

  const stCache = $('stCacheText');
  if (stCache) stCache.textContent = `Cache: ${getPageCacheSize()}`;

  const stProj = $('stProjText');
  if (stProj) stProj.textContent = `Projector: ${openCount}`;

  const stPages = $('stPagesText');
  if (stPages) {
    stPages.textContent = ids.map((sid) => {
      const s = state.screens[sid];
      const deck = state.decks.get(s?.deckId);
      return `${sid}: ${deck ? s.page : 0}/${deck ? deck.numPages : 0}`;
    }).join(' · ');
  }

  const stFiles = $('stFilesText');
  if (stFiles) stFiles.textContent = `ไฟล์: ${state.decks.size}`;
}

// ===== Header Detach Buttons & Master Bar =====
export function renderHeaderDetachGroup() {
  const group = $('headerDetachGroup');
  if (!group) return;
  const ids = getScreenIds();
  group.innerHTML = ids.map((sid) => {
    const open = isProjectorOpen(sid);
    return `
      <button class="btn btn-sm ${open ? 'is-active' : ''}" data-hdr-detach="${sid}" type="button" title="${open ? `โฟกัสหน้าต่างจอ ${sid}` : `แยกหน้าต่าง Projector จอ ${sid}`}">
        ${SVG_DETACH}
        <span>จอ ${sid}</span>
      </button>
    `;
  }).join('');
}

function buildNavZoneHtml(sid, zoneCls = '') {
  const s = state.screens[sid];
  const deck = state.decks.get(s?.deckId);
  const pageText = deck ? `${s.page}/${deck.numPages}` : '0/0';
  return `
    <div class="nav-zone ${zoneCls}" data-nav-zone="${sid}">
      <span class="screen-tag${screenTagClass(sid)}">${sid}</span>
      <button class="btn nav-btn" data-step="-1" data-sid="${sid}" type="button" title="สไลด์ก่อนหน้า จอ ${sid}">‹</button>
      <span id="navCounter${sid}" class="page-counter tabular">${pageText}</span>
      <button class="btn btn-dark nav-btn" data-step="1" data-sid="${sid}" type="button" title="สไลด์ถัดไป จอ ${sid}">›</button>
    </div>
  `;
}

export function renderMasterBar() {
  const bar = $('masterBar');
  if (!bar) return;
  const ids = getScreenIds();
  const isMulti = ids.length >= 3;
  bar.classList.toggle('is-multi', isMulti);

  if (ids.length === 1) {
    bar.innerHTML = `
      <div></div>
      ${buildNavZoneHtml(ids[0], 'nav-zone-center')}
      <div></div>
    `;
    return;
  }

  if (ids.length === 2) {
    bar.innerHTML = `
      ${buildNavZoneHtml(ids[0], 'nav-zone-left')}
      <div class="nav-zone nav-zone-center">
        <button id="btnSyncToggle" class="btn btn-sm ${state.syncAB ? 'is-active' : ''}" data-sync-toggle="1" type="button" title="เปลี่ยนหน้าจอที่ไม่ได้ล็อกพร้อมกัน">
          ${state.syncAB ? 'ซิงค์ A+B: เปิด' : 'ซิงค์ A+B'}
        </button>
      </div>
      ${buildNavZoneHtml(ids[1], 'nav-zone-right')}
    `;
    return;
  }

  const syncLabel = `ซิงค์ทุกจอ (${ids.length})${state.syncAB ? ': เปิด' : ''}`;
  bar.innerHTML = `
    <button id="btnSyncToggle" class="btn btn-sm ${state.syncAB ? 'is-active' : ''}" data-sync-toggle="1" type="button">${syncLabel}</button>
    ${ids.map((sid) => buildNavZoneHtml(sid)).join('')}
  `;
}

export function syncScreenControlsUI(sid) {
  const s = state.screens[sid];
  if (!s) return;
  const deck = state.decks.get(s.deckId);

  const counter = $(`navCounter${sid}`);
  if (counter) counter.textContent = deck ? `${s.page}/${deck.numPages}` : '0/0';

  const lockBtn = $(`btnLock${sid}`);
  if (lockBtn) {
    lockBtn.classList.toggle('is-warn-active', !!s.pinned);
    lockBtn.innerHTML = s.pinned ? ICONS.lock : ICONS.unlock;
    lockBtn.title = s.pinned ? `ปลดล็อกจอ ${sid}` : `ล็อกจอ ${sid} (กันซิงค์)`;
  }

  const frozen = $(`frozenBadge${sid}`);
  if (frozen) frozen.classList.toggle('hidden', !s.pinned);

  const open = isProjectorOpen(sid);
  const detachBtn = $(`btnDetach${sid}`);
  if (detachBtn) {
    detachBtn.classList.toggle('is-active', open);
    detachBtn.title = open ? `ปิดหน้าต่าง Projector จอ ${sid}` : `แยกหน้าต่าง Projector จอ ${sid}`;
  }

  const zoomPct = Math.round((s.zoom || 1) * 100);
  const zoomLbl = $(`zoomLabel${sid}`);
  if (zoomLbl) zoomLbl.textContent = `${zoomPct}%`;

  const zoomSlider = $(`zoomSlider${sid}`);
  if (zoomSlider) zoomSlider.value = String(zoomPct);

  const vp = $(`viewport${sid}`);
  if (vp) {
    vp.classList.toggle('can-pan', state.tool === 'none' && (s.zoom || 1) > 1.001);
    vp.classList.toggle('is-drawing', state.tool === 'pen' || state.tool === 'laser');
  }

  syncDeckDropdownButton(sid);
  updateProjectorHud(sid);
}

// ===== Build Studio Multi-Screen Panes =====
function buildScreenCardHtml(sid) {
  const s = state.screens[sid];
  const isTarget = state.activeTarget === sid;
  const open = isProjectorOpen(sid);
  return `
    <article id="screenCard${sid}" class="screen-card ${isTarget ? 'is-target' : ''}" data-sid="${sid}">
      <div class="screen-head">
        <span class="screen-tag${screenTagClass(sid)}">จอ ${sid}</span>
        <div id="deckDd${sid}" class="deck-dd" data-sid="${sid}">
          <button class="deck-dd-btn" data-dd-toggle="${sid}" type="button" aria-haspopup="listbox">
            <span class="deck-dd-btn-left">
              <span class="deck-dd-label is-placeholder">เลือกไฟล์สไลด์...</span>
            </span>
            ${SVG_CHEVRON_DOWN}
          </button>
          <div class="deck-dd-menu hidden" role="listbox"></div>
        </div>
        <span id="frozenBadge${sid}" class="badge-frozen ${s.pinned ? '' : 'hidden'}">ล็อก</span>
        <button id="btnDetach${sid}" class="btn btn-icon-sm ${open ? 'is-active' : ''}" data-detach-btn="${sid}" type="button" title="แยกหน้าต่าง Projector จอ ${sid}">
          ${SVG_DETACH}
        </button>
      </div>

      <div id="viewport${sid}" class="screen-viewport" data-sid="${sid}">
        <canvas id="canvas${sid}"></canvas>
        <div id="mediaLayer${sid}" class="media-layer hidden"></div>
        <canvas id="overlay${sid}"></canvas>
        <div id="laser${sid}" class="laser-dot"></div>
        <div id="empty${sid}" class="screen-empty">
          <span>ยังไม่ได้เลือกไฟล์สำหรับจอ ${sid}</span>
        </div>
        <div id="blackout${sid}" class="screen-projected-blackout hidden">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="20" height="14" x="2" y="3" rx="2"/><line x1="8" x2="16" y1="21" y2="21"/><line x1="12" x2="12" y1="17" y2="21"/></svg>
          <span>กำลังแสดงผลที่ Projector จอ ${sid}</span>
        </div>
        <div id="videoCtrl${sid}" class="video-controls hidden">
          <button id="vidPlay${sid}" class="video-ctrl-btn" type="button" title="เล่น / หยุด">${ICONS.play}</button>
          <input id="vidScrub${sid}" class="video-scrubber" type="range" min="0" max="100" value="0" step="0.1" />
          <span id="vidTime${sid}" class="tabular">00:00 / 00:00</span>
          <button id="vidMute${sid}" class="video-ctrl-btn ${s.videoMuted ? 'is-on' : ''}" type="button" title="ปิด / เปิดเสียง">
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/></svg>
          </button>
          <button id="vidLoop${sid}" class="video-ctrl-btn ${s.videoLoop ? 'is-on' : ''}" type="button" title="เล่นวนซ้ำ">↻</button>
        </div>
      </div>

      <div class="screen-foot">
        <button id="btnLock${sid}" class="btn btn-icon-sm ${s.pinned ? 'is-warn-active' : ''}" data-lock-btn="${sid}" type="button" title="ล็อกจอ ${sid} (กันซิงค์)">
          ${s.pinned ? ICONS.lock : ICONS.unlock}
        </button>
        <div class="zoom-group">
          <button id="zoomOut${sid}" class="btn btn-icon-xs" data-zoom-step="-25" data-sid="${sid}" type="button" title="ย่อ">−</button>
          <input id="zoomSlider${sid}" class="zoom-slider" data-zoom-slider="${sid}" type="range" min="100" max="400" step="5" value="${Math.round((s.zoom || 1) * 100)}" />
          <span id="zoomLabel${sid}" class="zoom-label tabular" data-zoom-reset="${sid}" title="คลิกเพื่อรีเซ็ตซูม 100%">${Math.round((s.zoom || 1) * 100)}%</span>
          <button id="zoomIn${sid}" class="btn btn-icon-xs" data-zoom-step="25" data-sid="${sid}" type="button" title="ขยาย">+</button>
        </div>
      </div>
    </article>
  `;
}

function bindScreenInteractions(sid) {
  const vp = $(`viewport${sid}`);
  if (!vp) return;
  const s = state.screens[sid];

  const getNorm = (e) => {
    const rect = vp.getBoundingClientRect();
    return {
      nx: rect.width ? clamp((e.clientX - rect.left) / rect.width, 0, 1) : 0.5,
      ny: rect.height ? clamp((e.clientY - rect.top) / rect.height, 0, 1) : 0.5,
      rect
    };
  };

  let mode = 'idle'; // 'idle' | 'pan' | 'pen' | 'laser'
  let startX = 0;
  let startY = 0;
  let panStartX = 0;
  let panStartY = 0;
  let activeStroke = null;
  let strokeRaf = null;

  const scheduleOverlayRedraw = () => {
    if (strokeRaf) return;
    strokeRaf = requestAnimationFrame(() => {
      strokeRaf = null;
      drainStudioRender(sid, true);
      if (isProjectorOpen(sid)) drainProjectorRender(sid, true);
    });
  };

  vp.addEventListener('pointerdown', (e) => {
    if (e.target.closest?.('.video-controls')) return;
    setActiveTarget(sid);

    if (e.button !== 0 && e.pointerType === 'mouse') return;

    if (state.tool === 'laser') {
      mode = 'laser';
      const { nx, ny } = getNorm(e);
      setHostLaserDot(sid, nx, ny, true);
      broadcastLaserToRemotes(sid, nx, ny, true);
      try { vp.setPointerCapture(e.pointerId); } catch (_) {}
      return;
    }

    if (state.tool === 'pen') {
      if (isProjectorOpen(sid) || !state.decks.has(s.deckId)) return;
      mode = 'pen';
      const { nx, ny } = getNorm(e);
      activeStroke = [{ x: nx, y: ny }];
      s.strokes.push(activeStroke);
      try { vp.setPointerCapture(e.pointerId); } catch (_) {}
      scheduleOverlayRedraw();
      return;
    }

    if ((s.zoom || 1) > 1.001) {
      mode = 'pan';
      startX = e.clientX;
      startY = e.clientY;
      panStartX = s.panX;
      panStartY = s.panY;
      try { vp.setPointerCapture(e.pointerId); } catch (_) {}
    }
  });

  vp.addEventListener('pointermove', (e) => {
    if (state.tool === 'laser') {
      const { nx, ny } = getNorm(e);
      setHostLaserDot(sid, nx, ny, true);
      broadcastLaserToRemotes(sid, nx, ny, true);
      return;
    }

    if (mode === 'pen' && activeStroke) {
      const { nx, ny } = getNorm(e);
      activeStroke.push({ x: nx, y: ny });
      scheduleOverlayRedraw();
      return;
    }

    if (mode === 'pan') {
      const { rect } = getNorm(e);
      if (!rect.width || !rect.height) return;
      s.panX = panStartX + (e.clientX - startX) / rect.width;
      s.panY = panStartY + (e.clientY - startY) / rect.height;
      clampPan(s);
      scheduleFastRender(sid, true);
      broadcastViewToRemotes(sid, true);
    }
  });

  const endPointer = (e) => {
    if (mode === 'laser') {
      mode = 'idle';
      try { vp.releasePointerCapture(e.pointerId); } catch (_) {}
      if (e.pointerType !== 'mouse') {
        setHostLaserDot(sid, 0, 0, false);
        broadcastLaserToRemotes(sid, 0, 0, false);
      }
      return;
    }
    if (mode === 'pen') {
      mode = 'idle';
      activeStroke = null;
      try { vp.releasePointerCapture(e.pointerId); } catch (_) {}
      drainStudioRender(sid, true);
      if (isProjectorOpen(sid)) drainProjectorRender(sid, true);
      return;
    }
    if (mode === 'pan') {
      mode = 'idle';
      try { vp.releasePointerCapture(e.pointerId); } catch (_) {}
      scheduleZoomCrispRender(sid, 120);
      broadcastViewToRemotes(sid, false);
    }
  };

  vp.addEventListener('pointerup', endPointer);
  vp.addEventListener('pointercancel', endPointer);
  vp.addEventListener('pointerleave', () => {
    if (state.tool === 'laser' && mode === 'idle') {
      setHostLaserDot(sid, 0, 0, false);
      broadcastLaserToRemotes(sid, 0, 0, false);
    }
  });

  vp.addEventListener('dblclick', (e) => {
    if (e.target.closest?.('.video-controls') || state.tool !== 'none') return;
    const { nx, ny } = getNorm(e);
    setScreenZoom(sid, (s.zoom || 1) > 1.05 ? 1 : 2, nx, ny, false);
  });

  vp.addEventListener('wheel', (e) => {
    if (e.target.closest?.('.video-controls')) return;
    e.preventDefault();
    const { nx, ny } = getNorm(e);
    const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
    setScreenZoom(sid, (s.zoom || 1) * factor, nx, ny, true);
  }, { passive: false });
}

export function buildStudioPanes() {
  const grid = $('previewGrid');
  if (!grid) return;
  closeDeckDropdown();

  const ids = getScreenIds();
  grid.className = 'preview-grid ' + (
    ids.length === 1 ? 'cols-1'
      : ids.length === 2 ? 'cols-2'
      : ids.length === 3 ? 'cols-3'
      : 'cols-many'
  );

  grid.innerHTML = ids.map((sid) => buildScreenCardHtml(sid)).join('');
  ids.forEach((sid) => {
    bindScreenInteractions(sid);
    syncScreenControlsUI(sid);
  });

  renderHeaderDetachGroup();
  renderMasterBar();
  renderLeftScreenStrip();
  updateStatusBar();

  requestAnimationFrame(() => {
    ids.forEach((sid) => {
      drainStudioRender(sid, false);
      drainProjectorRender(sid, false);
    });
  });
}

// ===== Active Target, Zoom, Navigation & Pin/Sync =====
export function setActiveTarget(sid) {
  if (!sid || !state.screens[sid] || state.activeTarget === sid) return;
  state.activeTarget = sid;

  getScreenIds().forEach((id) => {
    $(`screenCard${id}`)?.classList.toggle('is-target', id === sid);
  });
  renderLeftScreenStrip();
  if (state.leftFilter === 'slides') renderThumbnails(false);
}

export function setScreenZoom(sid, targetZoom, anchorNx = 0.5, anchorNy = 0.5, fast = false) {
  const s = state.screens[sid];
  if (!s) return;
  computeAnchoredZoom(s, targetZoom, anchorNx, anchorNy);
  syncScreenControlsUI(sid);
  if (fast) {
    scheduleFastRender(sid, true);
    scheduleZoomCrispRender(sid, 140);
  } else {
    clearScreenZoomTimer(sid);
    drainStudioRender(sid, false);
    drainProjectorRender(sid, false);
  }
  broadcastViewToRemotes(sid, fast);
}

export function assignDeckToScreen(sid, deckId) {
  const s = state.screens[sid];
  if (!s) return;
  s.deckId = deckId || '';
  s.page = 1;
  resetScreenView(s, true);
  setActiveTarget(sid);
  syncScreenControlsUI(sid);
  renderLibrary();
  renderThumbnails(true);
  drainStudioRender(sid, false);
  drainProjectorRender(sid, false);
  updateStatusBar();
  broadcastStateToRemotes({ includePreviews: true, includeNote: false });
}

export function navigate(sid, targetPage, opts = {}) {
  const s = state.screens[sid];
  if (!s) return false;
  const deck = state.decks.get(s.deckId);
  if (!deck) return false;
  const nextPage = clamp(Math.round(targetPage), 1, deck.numPages);
  if (nextPage === s.page && !opts.force) return false;

  s.page = nextPage;
  resetScreenView(s, false);
  syncScreenControlsUI(sid);
  drainStudioRender(sid, false);
  drainProjectorRender(sid, false);

  if (!opts.skipUiSync) {
    if (state.leftFilter === 'slides') updateThumbnailsActiveState();
    updateStatusBar();
    broadcastStateToRemotes({ includePreviews: false, includeNote: false });
  }
  return true;
}

export function stepScreen(sid, delta) {
  const targetId = sid && state.screens[sid] ? sid : state.activeTarget;
  const targetScreen = state.screens[targetId];
  if (!targetScreen || !delta) return;

  if (targetScreen.pinned) {
    toast(`จอ ${targetId} ถูกล็อกอยู่ — ปลดล็อกก่อนเปลี่ยนหน้า`);
    return;
  }

  let changed = false;
  if (state.syncAB) {
    getScreenIds().forEach((id) => {
      const sc = state.screens[id];
      if (!sc || sc.pinned || !state.decks.has(sc.deckId)) return;
      if (navigate(id, sc.page + delta, { skipUiSync: true })) changed = true;
    });
  } else {
    changed = navigate(targetId, targetScreen.page + delta, { skipUiSync: true });
  }

  if (changed) {
    if (state.leftFilter === 'slides') updateThumbnailsActiveState();
    updateStatusBar();
    broadcastStateToRemotes({ includePreviews: false, includeNote: false });
  }
}

export function toggleScreenPin(sid) {
  const s = state.screens[sid];
  if (!s) return;
  s.pinned = !s.pinned;
  syncScreenControlsUI(sid);
  renderMasterBar();
  broadcastStateToRemotes({ includePreviews: false, includeNote: false });
}

export function toggleSyncAB(forcedVal) {
  state.syncAB = typeof forcedVal === 'boolean' ? forcedVal : !state.syncAB;
  renderMasterBar();
  broadcastStateToRemotes({ includePreviews: false, includeNote: false });
}

// ===== Left Sidebar: Screen Strip, Thumbnails & Library =====
export function renderLeftScreenStrip() {
  const strip = $('leftScreenStrip');
  if (!strip) return;
  const ids = getScreenIds();
  strip.innerHTML = ids.map((sid) => {
    const active = state.activeTarget === sid;
    return `<button class="left-scr-btn ${active ? 'is-active' : ''}" data-left-scr="${sid}" type="button">จอ ${sid}</button>`;
  }).join('');
}

function getBadgesHtmlForPage(deckId, pageNum) {
  const badges = [];
  getScreenIds().forEach((sid) => {
    const s = state.screens[sid];
    if (s && s.deckId === deckId && s.page === pageNum) {
      badges.push(`<span class="thumb-badge${screenTagClass(sid)}">${sid}</span>`);
    }
  });
  return badges.join('');
}

export function updateThumbnailsActiveState() {
  const box = $('thumbListBox');
  if (!box) return;
  const activeScreen = state.screens[state.activeTarget];
  const deck = state.decks.get(activeScreen?.deckId);
  if (!deck) return;

  let activeCard = null;
  box.querySelectorAll('.thumb-card').forEach((card) => {
    const p = Number(card.dataset.page);
    const isCurrent = p === activeScreen.page;
    card.classList.toggle('is-current', isCurrent);
    if (isCurrent) activeCard = card;
    const badgeBox = card.querySelector('.thumb-badges');
    if (badgeBox) badgeBox.innerHTML = getBadgesHtmlForPage(deck.id, p);
  });

  if (activeCard) {
    activeCard.scrollIntoView({ block: 'nearest' });
  }
}

export function updateThumbnailTitles(deckId) {
  const activeScreen = state.screens[state.activeTarget];
  if (!activeScreen || activeScreen.deckId !== deckId) return;
  const deck = state.decks.get(deckId);
  if (!deck) return;
  const box = $('thumbListBox');
  if (!box) return;

  box.querySelectorAll('.thumb-card').forEach((card) => {
    const p = Number(card.dataset.page);
    const titleEl = card.querySelector('.thumb-title');
    if (titleEl) titleEl.textContent = deck.pageTexts.get(p) || `สไลด์หน้า ${p}`;
  });
}

export function renderThumbnails(force = false) {
  const allPagesEl = $('allPagesCount');
  const libCountEl = $('libCount');
  const activeScreen = state.screens[state.activeTarget];
  const deck = state.decks.get(activeScreen?.deckId);

  if (allPagesEl) allPagesEl.textContent = String(deck ? deck.numPages : 0);
  if (libCountEl) libCountEl.textContent = String(state.decks.size);

  if (state.leftFilter !== 'slides') return;

  const box = $('thumbListBox');
  if (!box) return;

  const q = state.searchQuery.trim().toLowerCase();
  const nextSig = `${deck ? deck.id : 'EMPTY'}|${q}`;

  if (!force && uiState.thumbSig === nextSig) {
    updateThumbnailsActiveState();
    return;
  }
  uiState.thumbSig = nextSig;
  const gen = ++uiState.thumbGen;

  if (!deck) {
    box.innerHTML = '<div class="empty-hint">นำเข้าไฟล์ PDF, PPTX, วิดีโอ หรือรูปภาพ เพื่อเริ่มใช้งาน</div>';
    return;
  }

  const matchedPages = [];
  for (let p = 1; p <= deck.numPages; p++) {
    const title = deck.pageTexts.get(p) || `สไลด์หน้า ${p}`;
    if (!q || String(p).includes(q) || title.toLowerCase().includes(q)) {
      matchedPages.push({ p, title });
    }
  }

  if (!matchedPages.length) {
    box.innerHTML = '<div class="empty-hint">ไม่พบสไลด์ที่ตรงกับคำค้นหา</div>';
    return;
  }

  const mediaTag = deck.type === 'media'
    ? (deck.mediaKind === 'video' ? 'VIDEO' : deck.isAnimatedGif ? 'GIF' : 'IMG')
    : '';

  box.innerHTML = matchedPages.map(({ p, title }) => {
    const isCurrent = p === activeScreen.page;
    const tagHtml = mediaTag
      ? `<span class="thumb-media-tag">${mediaTag}</span>`
      : (deck.type === 'pptx' && deck.slides[p - 1]?.hasVideo
        ? '<span class="thumb-media-tag">VIDEO</span>'
        : deck.type === 'pptx' && deck.slides[p - 1]?.hasGif
        ? '<span class="thumb-media-tag">GIF</span>'
        : '');

    return `
      <div class="thumb-card ${isCurrent ? 'is-current' : ''}" data-page="${p}" data-deck-id="${deck.id}">
        <div class="thumb-top">
          <span class="thumb-num tabular">${p}</span>
          <div class="thumb-frame">
            <canvas data-thumb-canvas="${p}"></canvas>
            <div class="thumb-badges">${getBadgesHtmlForPage(deck.id, p)}</div>
            ${tagHtml}
          </div>
        </div>
        <div class="thumb-foot">
          <span class="thumb-title">${escapeHtml(title)}</span>
          <span class="thumb-page-tag tabular">${p}/${deck.numPages}</span>
        </div>
      </div>
    `;
  }).join('');

  // Render thumbnails sequentially to keep main thread snappy for large PDFs
  (async () => {
    for (const { p } of matchedPages) {
      if (gen !== uiState.thumbGen || !state.decks.has(deck.id)) return;
      const src = await getRenderedPageCanvas(deck, p, 320);
      if (gen !== uiState.thumbGen || !src) return;
      const target = box.querySelector(`canvas[data-thumb-canvas="${p}"]`);
      if (!target) continue;
      target.width = src.width;
      target.height = src.height;
      const ctx = target.getContext('2d');
      ctx.drawImage(src, 0, 0);
    }
  })();
}

export function renderLibrary() {
  const libCountEl = $('libCount');
  if (libCountEl) libCountEl.textContent = String(state.decks.size);

  const box = $('deckListBox');
  if (!box) return;
  const decks = Array.from(state.decks.values());
  if (!decks.length) {
    box.innerHTML = '<div class="empty-hint">ยังไม่มีไฟล์ในคลัง กดปุ่ม "+ นำเข้าไฟล์" ด้านบน</div>';
    return;
  }

  const ids = getScreenIds();
  box.innerHTML = decks.map((deck) => {
    const m = deckTypeMeta(deck);
    const assignBtns = ids.map((sid) => {
      const isOn = state.screens[sid]?.deckId === deck.id;
      return `<button class="deck-assign-btn ${isOn ? 'is-on' : ''}" data-lib-assign="${deck.id}" data-sid="${sid}" type="button">จอ ${sid}</button>`;
    }).join('');
    return `
      <div class="deck-item" data-deck-id="${deck.id}">
        <div class="deck-item-top">
          <div class="deck-meta">
            <div class="deck-name" title="${escapeHtml(deck.name)}">${escapeHtml(deck.name)}</div>
            <div class="deck-sub">${m.label} · ${escapeHtml(m.meta)}</div>
          </div>
          <button class="btn btn-icon-xs btn-danger-soft" data-lib-del="${deck.id}" type="button" title="ลบไฟล์ออกจากคลัง">${SVG_TRASH}</button>
        </div>
        <div class="deck-assign-row">
          ${assignBtns}
        </div>
      </div>
    `;
  }).join('');
}

function deleteDeck(deckId) {
  const deck = state.decks.get(deckId);
  if (!deck) return;
  const name = deck.name;

  purgeDeckResources(deckId);
  state.decks.delete(deckId);

  getScreenIds().forEach((sid) => {
    const s = state.screens[sid];
    if (s.deckId === deckId) {
      s.deckId = '';
      s.page = 1;
      resetScreenView(s, true);
      syncScreenControlsUI(sid);
      drainStudioRender(sid, false);
      drainProjectorRender(sid, false);
    }
  });

  renderLibrary();
  renderThumbnails(true);
  updateStatusBar();
  broadcastStateToRemotes({ includePreviews: true, includeNote: false });
  toast(`ลบ ${name} และคืนหน่วยความจำแล้ว`);
}

export function setLeftFilter(filter) {
  state.leftFilter = filter === 'library' ? 'library' : 'slides';
  document.querySelectorAll('.pill-btn').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.filter === state.leftFilter);
  });
  $('thumbListBox')?.classList.toggle('hidden', state.leftFilter !== 'slides');
  $('leftScreenStrip')?.classList.toggle('hidden', state.leftFilter !== 'slides');
  $('deckListBox')?.classList.toggle('hidden', state.leftFilter !== 'library');
  if (state.leftFilter === 'library') renderLibrary();
  else renderThumbnails(false);
}

// ===== Tools Bar (Laser / Pen / Clear) =====
export function setTool(nextTool) {
  state.tool = state.tool === nextTool ? 'none' : nextTool;
  $('btnToolLaser')?.classList.toggle('is-danger-active', state.tool === 'laser');
  $('btnToolPen')?.classList.toggle('is-active', state.tool === 'pen');

  const statusText = $('toolStatusText');
  if (statusText) {
    statusText.textContent = state.tool === 'laser'
      ? 'เลเซอร์พอยน์เตอร์'
      : state.tool === 'pen'
      ? 'ปากกาวาดบนสไลด์'
      : 'โหมดปกติ';
  }

  getScreenIds().forEach((sid) => {
    syncScreenControlsUI(sid);
    if (state.tool !== 'laser') {
      setHostLaserDot(sid, 0, 0, false);
      broadcastLaserToRemotes(sid, 0, 0, false);
    }
  });
}

// ===== Shared Speaker Notes (Studio + Thai IME Guard) =====
export function applyHostNoteFontSize(px) {
  const size = clamp(Math.round(px || 15), 11, 28);
  state.noteFontSize = size;
  const ta = $('notesTextarea');
  const lbl = $('noteFontLabel');
  if (ta) ta.style.fontSize = `${size}px`;
  if (lbl) lbl.textContent = `${size}px`;
}

export function syncHostNoteTextarea(text) {
  const ta = $('notesTextarea');
  if (!ta) return;
  if (state.hostNoteFocused || state.hostNoteComposing || Date.now() < uiState.noteCooldown) return;
  const next = String(text ?? '');
  if (ta.value !== next) ta.value = next;
}

// ===== Timer Controls =====
export function renderTimerUI() {
  const disp = $('timerDisplay');
  const btn = $('btnTimerToggle');
  if (disp) disp.textContent = formatTime(state.timerSec);
  if (btn) {
    btn.textContent = state.timerRunning ? '⏸' : '▶';
    btn.classList.toggle('is-active', !!state.timerRunning);
  }
}

export function toggleTimer() {
  if (state.timerRunning) {
    state.timerRunning = false;
    if (state.timerInterval) {
      clearInterval(state.timerInterval);
      state.timerInterval = null;
    }
  } else {
    state.timerRunning = true;
    state.timerInterval = setInterval(() => {
      state.timerSec += 1;
      renderTimerUI();
      broadcastTimerToRemotes();
    }, 1000);
  }
  renderTimerUI();
  broadcastTimerToRemotes();
}

export function resetTimer() {
  state.timerSec = 0;
  state.timerRunning = false;
  if (state.timerInterval) {
    clearInterval(state.timerInterval);
    state.timerInterval = null;
  }
  renderTimerUI();
  broadcastTimerToRemotes();
}

// ===== Display Settings Modal (Screens A–F) =====
export function renderScreenManager() {
  const list = $('screenMgrList');
  if (!list) return;
  const ids = getScreenIds();
  const canDelete = ids.length > 1;
  const addBtn = $('btnAddScreen');
  if (addBtn) addBtn.disabled = ids.length >= SCREEN_LETTERS.length;

  list.innerHTML = ids.map((sid) => {
    const s = state.screens[sid];
    const deck = state.decks.get(s?.deckId);
    const open = isProjectorOpen(sid);
    const desc = deck ? `${deck.name} (${s.page}/${deck.numPages})` : 'ยังไม่ได้เลือกไฟล์';
    return `
      <div class="screen-mgr-item">
        <div class="screen-mgr-left">
          <span class="screen-tag${screenTagClass(sid)}">${sid}</span>
          <div class="screen-mgr-meta">
            <div class="screen-mgr-name">จอ ${sid} ${open ? '· Projector เปิดอยู่' : ''}</div>
            <div class="screen-mgr-desc">${escapeHtml(desc)}</div>
          </div>
        </div>
        <div class="screen-mgr-actions">
          <button class="btn btn-sm ${open ? 'is-active' : ''}" data-mgr-proj="${sid}" type="button">${open ? 'โฟกัส' : 'แยกจอ'}</button>
          <button class="btn btn-icon-xs btn-danger-soft btn-mgr-del" data-mgr-del="${sid}" type="button" ${canDelete ? '' : 'disabled'} title="ลบจอ ${sid}">✕</button>
        </div>
      </div>
    `;
  }).join('');
}

function applyScreenCount(targetCount) {
  const count = clamp(targetCount, 1, SCREEN_LETTERS.length);
  const desiredIds = SCREEN_LETTERS.slice(0, count);

  // Close & delete screens being removed
  for (const sid of [...state.screenIds]) {
    if (!desiredIds.includes(sid)) {
      closeProjector(sid, { skipStudioRestore: true, silent: true });
      clearScreenZoomTimer(sid);
      delete state.screens[sid];
    }
  }

  // Create any newly added screens
  for (const sid of desiredIds) {
    if (!state.screens[sid]) {
      state.screens[sid] = createScreenState(sid);
    }
  }

  state.screenIds = desiredIds;
  if (!state.screenIds.includes(state.activeTarget)) {
    state.activeTarget = state.screenIds[0] || 'A';
  }

  buildStudioPanes();
  renderScreenManager();
  renderLibrary();
  renderThumbnails(true);
  broadcastStateToRemotes({ includePreviews: true, includeNote: false });
}

function addScreen() {
  const nextSid = SCREEN_LETTERS.find((id) => !state.screenIds.includes(id));
  if (!nextSid) {
    toast('เพิ่มหน้าจอได้สูงสุด 6 จอ (A–F)');
    return;
  }
  state.screenIds.push(nextSid);
  state.screenIds.sort((a, b) => SCREEN_LETTERS.indexOf(a) - SCREEN_LETTERS.indexOf(b));
  state.screens[nextSid] = createScreenState(nextSid);
  buildStudioPanes();
  renderScreenManager();
  renderLibrary();
  renderThumbnails(false);
  broadcastStateToRemotes({ includePreviews: true, includeNote: false });
  toast(`เพิ่มจอ ${nextSid} แล้ว`);
}

function removeScreen(sid) {
  if (state.screenIds.length <= 1) {
    toast('ต้องมีหน้าจอแสดงผลอย่างน้อย 1 จอ');
    return;
  }
  closeProjector(sid, { skipStudioRestore: true, silent: true });
  clearScreenZoomTimer(sid);
  state.screenIds = state.screenIds.filter((id) => id !== sid);
  delete state.screens[sid];
  if (!state.screenIds.includes(state.activeTarget)) {
    state.activeTarget = state.screenIds[0];
  }
  buildStudioPanes();
  renderScreenManager();
  renderLibrary();
  renderThumbnails(true);
  broadcastStateToRemotes({ includePreviews: true, includeNote: false });
  toast(`ลบจอ ${sid} แล้ว`);
}

function openSettingsModal() {
  renderScreenManager();
  $('settingsModal')?.classList.remove('hidden');
}

function closeSettingsModal() {
  $('settingsModal')?.classList.add('hidden');
}

function scheduleSidebarResizeRender() {
  if (uiState.sidebarResizeTimer) clearTimeout(uiState.sidebarResizeTimer);
  uiState.sidebarResizeTimer = setTimeout(() => {
    uiState.sidebarResizeTimer = null;
    getScreenIds().forEach((sid) => {
      if (!isProjectorOpen(sid)) drainStudioRender(sid, false);
    });
  }, 270);
}

// ===== Bind All Studio DOM Events (Once) =====
export function initStudioUI() {
  if (uiState.initialized) return;
  uiState.initialized = true;

  // Header & Timer
  $('btnTimerToggle')?.addEventListener('click', toggleTimer);
  $('btnTimerReset')?.addEventListener('click', resetTimer);
  $('btnAttachAll')?.addEventListener('click', () => {
    closeAllProjectors();
    toast('ปิดหน้าต่าง Projector ทั้งหมดแล้ว');
  });
  $('btnSettings')?.addEventListener('click', openSettingsModal);

  $('headerDetachGroup')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-hdr-detach]');
    if (!btn) return;
    openProjectorWindow(btn.dataset.hdrDetach);
  });

  // Sidebars Collapse / Expand
  const studioBody = $('studioBody');
  const toggleLeft = (hide) => {
    studioBody?.classList.toggle('hide-left', hide);
    scheduleSidebarResizeRender();
  };
  const toggleRight = (hide) => {
    studioBody?.classList.toggle('hide-right', hide);
    scheduleSidebarResizeRender();
  };
  $('btnToggleLeft')?.addEventListener('click', () => toggleLeft(true));
  $('railOpenLeft')?.addEventListener('click', () => toggleLeft(false));
  $('railLeftLabel')?.addEventListener('click', () => toggleLeft(false));
  $('btnToggleRight')?.addEventListener('click', () => toggleRight(true));
  $('railOpenRight')?.addEventListener('click', () => toggleRight(false));
  $('railRightLabel')?.addEventListener('click', () => toggleRight(false));

  // File Import
  const fileInput = $('fileInput');
  const triggerImport = () => fileInput?.click();
  $('btnImport')?.addEventListener('click', triggerImport);
  $('railImportBtn')?.addEventListener('click', triggerImport);
  fileInput?.addEventListener('change', (e) => {
    handleFilesImport(e.target.files);
    e.target.value = '';
  });

  // Search Input (Debounced 100ms for Thai typing smoothness)
  const searchInput = $('searchSlideInput');
  const clearBtn = $('btnClearSearch');
  const applySearch = (val) => {
    state.searchQuery = val;
    clearBtn?.classList.toggle('hidden', !val);
    if (uiState.searchTimer) clearTimeout(uiState.searchTimer);
    uiState.searchTimer = setTimeout(() => {
      uiState.searchTimer = null;
      renderThumbnails(true);
    }, 100);
  };
  searchInput?.addEventListener('input', (e) => applySearch(e.target.value));
  clearBtn?.addEventListener('click', () => {
    if (searchInput) searchInput.value = '';
    applySearch('');
    searchInput?.focus();
  });

  // Filter Pills
  document.querySelectorAll('.pill-btn').forEach((btn) => {
    btn.addEventListener('click', () => setLeftFilter(btn.dataset.filter));
  });

  // Left Screen Strip (Delegated)
  $('leftScreenStrip')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-left-scr]');
    if (!btn) return;
    setActiveTarget(btn.dataset.leftScr);
  });

  // Thumbnails (Delegated)
  $('thumbListBox')?.addEventListener('click', (e) => {
    const card = e.target.closest('.thumb-card');
    if (!card) return;
    const pageNum = Number(card.dataset.page);
    if (pageNum) navigate(state.activeTarget, pageNum);
  });

  // Library (Delegated)
  $('deckListBox')?.addEventListener('click', (e) => {
    const assignBtn = e.target.closest('[data-lib-assign]');
    if (assignBtn) {
      assignDeckToScreen(assignBtn.dataset.sid, assignBtn.dataset.libAssign);
      return;
    }
    const delBtn = e.target.closest('[data-lib-del]');
    if (delBtn) {
      deleteDeck(delBtn.dataset.libDel);
    }
  });

  // Tools Bar
  $('btnToolLaser')?.addEventListener('click', () => setTool('laser'));
  $('btnToolPen')?.addEventListener('click', () => setTool('pen'));
  $('btnClearStrokes')?.addEventListener('click', () => {
    const s = state.screens[state.activeTarget];
    if (!s) return;
    s.strokes = [];
    drainStudioRender(s.id, true);
    if (isProjectorOpen(s.id)) drainProjectorRender(s.id, true);
    toast(`ล้างเส้นปากกาบนจอ ${s.id} แล้ว`);
  });

  // Preview Grid (Delegated: Custom Dropdown, Detach, Lock, Zoom, Target Focus)
  const grid = $('previewGrid');
  grid?.addEventListener('click', (e) => {
    const ddImport = e.target.closest('[data-dd-import]');
    if (ddImport) {
      closeDeckDropdown();
      triggerImport();
      return;
    }
    const ddSelect = e.target.closest('[data-dd-select]');
    if (ddSelect) {
      const sid = ddSelect.dataset.sid;
      const deckId = ddSelect.dataset.ddSelect;
      closeDeckDropdown();
      assignDeckToScreen(sid, deckId);
      return;
    }
    const ddToggle = e.target.closest('[data-dd-toggle]');
    if (ddToggle) {
      e.stopPropagation();
      const sid = ddToggle.dataset.ddToggle;
      if (uiState.openDropdownSid === sid) {
        closeDeckDropdown();
      } else {
        closeDeckDropdown();
        uiState.openDropdownSid = sid;
        const dd = $(`deckDd${sid}`);
        if (dd) {
          dd.classList.add('is-open');
          const menu = dd.querySelector('.deck-dd-menu');
          if (menu) {
            menu.innerHTML = renderDropdownMenuHtml(sid);
            menu.classList.remove('hidden');
          }
        }
        $(`screenCard${sid}`)?.classList.add('dd-open');
      }
      return;
    }
    const detachBtn = e.target.closest('[data-detach-btn]');
    if (detachBtn) {
      const sid = detachBtn.dataset.detachBtn;
      if (isProjectorOpen(sid)) closeProjector(sid);
      else openProjectorWindow(sid);
      return;
    }
    const lockBtn = e.target.closest('[data-lock-btn]');
    if (lockBtn) {
      toggleScreenPin(lockBtn.dataset.lockBtn);
      return;
    }
    const zoomStepBtn = e.target.closest('[data-zoom-step]');
    if (zoomStepBtn) {
      const sid = zoomStepBtn.dataset.sid;
      const delta = Number(zoomStepBtn.dataset.zoomStep) / 100;
      const s = state.screens[sid];
      if (s) setScreenZoom(sid, (s.zoom || 1) + delta, 0.5, 0.5, false);
      return;
    }
    const zoomReset = e.target.closest('[data-zoom-reset]');
    if (zoomReset) {
      setScreenZoom(zoomReset.dataset.zoomReset, 1, 0.5, 0.5, false);
      return;
    }
    const card = e.target.closest('.screen-card');
    if (card?.dataset.sid) {
      setActiveTarget(card.dataset.sid);
    }
  });

  grid?.addEventListener('input', (e) => {
    const slider = e.target.closest('[data-zoom-slider]');
    if (!slider) return;
    const sid = slider.dataset.zoomSlider;
    setScreenZoom(sid, Number(slider.value) / 100, 0.5, 0.5, true);
  });

  grid?.addEventListener('change', (e) => {
    const slider = e.target.closest('[data-zoom-slider]');
    if (!slider) return;
    const sid = slider.dataset.zoomSlider;
    setScreenZoom(sid, Number(slider.value) / 100, 0.5, 0.5, false);
  });

  // Master Control Bar (Delegated)
  $('masterBar')?.addEventListener('click', (e) => {
    if (e.target.closest('[data-sync-toggle]')) {
      toggleSyncAB();
      return;
    }
    const stepBtn = e.target.closest('[data-step]');
    if (stepBtn) {
      const sid = stepBtn.dataset.sid;
      setActiveTarget(sid);
      stepScreen(sid, Number(stepBtn.dataset.step) || 0);
    }
  });

  // Shared Speaker Notes (Studio + Thai IME Guard)
  $('btnNoteDec')?.addEventListener('click', () => applyHostNoteFontSize(state.noteFontSize - 1));
  $('btnNoteInc')?.addEventListener('click', () => applyHostNoteFontSize(state.noteFontSize + 1));
  $('noteFontLabel')?.addEventListener('click', () => applyHostNoteFontSize(15));

  const notesTa = $('notesTextarea');
  if (notesTa) {
    const flushHostNote = () => {
      if (uiState.noteSendTimer) {
        clearTimeout(uiState.noteSendTimer);
        uiState.noteSendTimer = null;
      }
      state.sharedNote = notesTa.value;
      broadcastNoteToRemotes(state.sharedNote);
    };
    const scheduleHostNote = () => {
      if (uiState.noteSendTimer) clearTimeout(uiState.noteSendTimer);
      uiState.noteSendTimer = setTimeout(flushHostNote, 80);
    };
    notesTa.addEventListener('focus', () => {
      state.hostNoteFocused = true;
    });
    notesTa.addEventListener('compositionstart', () => {
      state.hostNoteComposing = true;
    });
    notesTa.addEventListener('compositionend', () => {
      state.hostNoteComposing = false;
      uiState.noteCooldown = Date.now() + 850;
      flushHostNote();
    });
    notesTa.addEventListener('input', () => {
      uiState.noteCooldown = Date.now() + 850;
      if (!state.hostNoteComposing) scheduleHostNote();
    });
    notesTa.addEventListener('blur', () => {
      state.hostNoteFocused = false;
      state.hostNoteComposing = false;
      uiState.noteCooldown = Date.now() + 850;
      flushHostNote();
    });
  }

  // Right Panel (Remote & QR)
  $('btnCopyLink')?.addEventListener('click', copyRemoteLink);
  $('railRemoteBtn')?.addEventListener('click', openLocalTestRemote);
  $('btnDisconnectRemotes')?.addEventListener('click', () => disconnectAllRemotes(false));

  const baseUrlBox = $('baseUrlBox');
  const baseUrlInput = $('baseUrlInput');
  if (baseUrlInput) baseUrlInput.value = getStoredBaseUrl();

  $('btnToggleBaseUrl')?.addEventListener('click', () => {
    baseUrlBox?.classList.toggle('hidden');
    if (baseUrlInput && !baseUrlBox?.classList.contains('hidden')) {
      baseUrlInput.focus();
    }
  });
  $('btnSaveBaseUrl')?.addEventListener('click', () => {
    setStoredBaseUrl(baseUrlInput?.value || '');
    renderQr();
    toast('อัปเดต QR Code แล้ว');
  });

  // Display Settings Modal
  $('btnCloseSettings')?.addEventListener('click', closeSettingsModal);
  $('btnDoneSettings')?.addEventListener('click', closeSettingsModal);
  $('settingsModal')?.addEventListener('click', (e) => {
    if (e.target === $('settingsModal')) closeSettingsModal();
  });
  document.querySelectorAll('.preset-btn').forEach((btn) => {
    btn.addEventListener('click', () => applyScreenCount(Number(btn.dataset.preset) || 2));
  });
  $('btnAddScreen')?.addEventListener('click', addScreen);
  $('btnTestRemote')?.addEventListener('click', () => {
    closeSettingsModal();
    openLocalTestRemote();
  });
  $('screenMgrList')?.addEventListener('click', (e) => {
    const projBtn = e.target.closest('[data-mgr-proj]');
    if (projBtn) {
      openProjectorWindow(projBtn.dataset.mgrProj);
      renderScreenManager();
      return;
    }
    const delBtn = e.target.closest('[data-mgr-del]');
    if (delBtn && !delBtn.disabled) {
      removeScreen(delBtn.dataset.mgrDel);
    }
  });

  // Outside click closes custom deck dropdown
  document.addEventListener('click', (e) => {
    if (uiState.openDropdownSid && !e.target.closest('.deck-dd')) {
      closeDeckDropdown();
    }
  });

  // Studio Keyboard Shortcuts
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (uiState.openDropdownSid) {
        closeDeckDropdown();
        return;
      }
      if (!$('settingsModal')?.classList.contains('hidden')) {
        closeSettingsModal();
        return;
      }
    }

    if (state.remoteMode) return;
    const tag = e.target?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target?.isContentEditable) return;

    if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ') {
      e.preventDefault();
      stepScreen(state.activeTarget, 1);
    } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
      e.preventDefault();
      stepScreen(state.activeTarget, -1);
    } else if (e.key === '+' || e.key === '=') {
      e.preventDefault();
      const s = state.screens[state.activeTarget];
      if (s) setScreenZoom(s.id, (s.zoom || 1) + 0.25, 0.5, 0.5, false);
    } else if (e.key === '-' || e.key === '_') {
      e.preventDefault();
      const s = state.screens[state.activeTarget];
      if (s) setScreenZoom(s.id, (s.zoom || 1) - 0.25, 0.5, 0.5, false);
    } else if (e.key === '0') {
      e.preventDefault();
      setScreenZoom(state.activeTarget, 1, 0.5, 0.5, false);
    }
  });

  // Debounced Window Resize -> Re-render crisp Studio previews
  window.addEventListener('resize', () => {
    if (state.remoteMode && !state.remoteTestLocal) return;
    if (uiState.winResizeTimer) clearTimeout(uiState.winResizeTimer);
    uiState.winResizeTimer = setTimeout(() => {
      uiState.winResizeTimer = null;
      getScreenIds().forEach((sid) => {
        if (!isProjectorOpen(sid)) drainStudioRender(sid, false);
      });
    }, 120);
  });

  // Initial Paint
  applyHostNoteFontSize(state.noteFontSize);
  renderTimerUI();
  updatePeerStatusUI();
  buildStudioPanes();
  renderLibrary();
  renderThumbnails(true);
}