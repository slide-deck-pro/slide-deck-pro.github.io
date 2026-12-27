import {
  state,
  toast,
  clamp,
  clampPan,
  computeAnchoredZoom,
  isProjectorOpen,
  getScreenIds,
  resetProjectorCache,
  emit,
  on
} from './state.js';
import {
  drainStudioRender,
  drainProjectorRender,
  scheduleFastRender,
  scheduleZoomCrispRender,
  clearScreenZoomTimer
} from './renderer.js';

const projCleanups = new Map(); // sid -> cleanup fn
const projLaserPending = new Map(); // sid -> { x, y, visible }
const projLaserRafs = new Map(); // sid -> { win, id }
const projHudHelpers = new Map(); // sid -> { showToast, wakeHud, focusStage }

function buildProjectorHtml(sid) {
  return `<!DOCTYPE html>
<html lang="th">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>SlideDeck Pro — Projector จอ ${sid}</title>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Noto+Sans+Thai:wght@400;500;600;700&display=swap" rel="stylesheet" />
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body {
      width: 100%;
      height: 100%;
      overflow: hidden;
      background: #000000;
      color: #ffffff;
      font-family: 'Inter', 'Noto Sans Thai', -apple-system, BlinkMacSystemFont, sans-serif;
      user-select: none;
      -webkit-font-smoothing: antialiased;
    }
    #projStage {
      position: relative;
      width: 100%;
      height: 100%;
      overflow: hidden;
      background: #000000;
      outline: none;
      touch-action: none;
    }
    #projStage.can-pan { cursor: grab; }
    #projStage.can-pan:active, #projStage.is-panning { cursor: grabbing; }
    #projCanvas, #projOverlay {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      display: block;
    }
    #projOverlay { pointer-events: none; z-index: 12; }
    #projMedia {
      position: absolute;
      inset: 0;
      overflow: hidden;
      pointer-events: none;
      z-index: 10;
    }
    #projMedia.hidden { display: none; }
    #projMedia img, #projMedia video {
      position: absolute;
      object-fit: contain;
      pointer-events: none;
      transform-origin: center center;
    }
    /* Laser pointer on detached projector: fixed 9px */
    #projLaser {
      position: absolute;
      width: 9px;
      height: 9px;
      border-radius: 50%;
      background: radial-gradient(circle, #ff5555 0%, #dc2626 60%, rgba(220, 38, 38, 0) 80%);
      box-shadow: 0 0 8px 2px rgba(220, 38, 38, 0.85);
      transform: translate(-50%, -50%);
      pointer-events: none;
      display: none;
      z-index: 50;
    }
    #projToast {
      position: fixed;
      top: 18px;
      left: 50%;
      transform: translateX(-50%) translateY(-8px);
      z-index: 70;
      padding: 7px 14px;
      border-radius: 999px;
      background: rgba(17, 19, 24, 0.88);
      border: 1px solid rgba(255, 255, 255, 0.16);
      color: #ffffff;
      font-size: 12px;
      font-weight: 600;
      backdrop-filter: blur(8px);
      opacity: 0;
      pointer-events: none;
      transition: opacity .18s ease, transform .18s ease;
    }
    #projToast.is-visible {
      opacity: 1;
      transform: translateX(-50%) translateY(0);
    }
    #projHud {
      position: fixed;
      bottom: 18px;
      left: 50%;
      transform: translateX(-50%) translateY(10px);
      z-index: 60;
      display: flex;
      align-items: center;
      gap: 6px;
      padding: 6px 10px;
      border-radius: 999px;
      background: rgba(17, 19, 24, 0.86);
      border: 1px solid rgba(255, 255, 255, 0.16);
      backdrop-filter: blur(10px);
      box-shadow: 0 12px 32px rgba(0, 0, 0, 0.45);
      opacity: 0;
      pointer-events: none;
      transition: opacity .22s ease, transform .22s ease;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }
    #projHud.is-visible {
      opacity: 1;
      pointer-events: auto;
      transform: translateX(-50%) translateY(0);
    }
    .hud-badge {
      padding: 2px 8px;
      border-radius: 999px;
      background: rgba(255, 255, 255, 0.14);
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.02em;
    }
    .hud-btn {
      width: 28px;
      height: 28px;
      border-radius: 50%;
      border: 1px solid rgba(255, 255, 255, 0.14);
      background: rgba(255, 255, 255, 0.08);
      color: #ffffff;
      font-family: inherit;
      font-size: 13px;
      font-weight: 600;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      transition: background .12s ease, border-color .12s ease;
    }
    .hud-btn:hover {
      background: rgba(255, 255, 255, 0.22);
      border-color: rgba(255, 255, 255, 0.34);
    }
    .hud-btn:active { background: rgba(255, 255, 255, 0.3); }
    .hud-readout {
      min-width: 46px;
      text-align: center;
      font-size: 12px;
      font-weight: 600;
      color: #f8fafc;
      padding: 0 4px;
    }
    .hud-zoom-val {
      min-width: 44px;
      text-align: center;
      font-size: 11.5px;
      font-weight: 600;
      color: #e2e8f0;
      padding: 4px 6px;
      border-radius: 999px;
      cursor: pointer;
    }
    .hud-zoom-val:hover { background: rgba(255, 255, 255, 0.16); }
    .hud-divider {
      width: 1px;
      height: 18px;
      background: rgba(255, 255, 255, 0.16);
      margin: 0 2px;
    }
    body.hide-cursor #projStage { cursor: none; }
  </style>
</head>
<body>
  <div id="projStage" tabindex="0" aria-label="Projector จอ ${sid}">
    <canvas id="projCanvas"></canvas>
    <div id="projMedia" class="hidden"></div>
    <canvas id="projOverlay"></canvas>
    <div id="projLaser"></div>
  </div>
  <div id="projToast"></div>
  <div id="projHud" role="toolbar" aria-label="ควบคุมโปรเจกเตอร์ จอ ${sid}">
    <span class="hud-badge">จอ ${sid}</span>
    <button id="hudPrev" class="hud-btn" type="button" title="หน้าก่อนหน้า (←)">‹</button>
    <span id="hudPage" class="hud-readout">0 / 0</span>
    <button id="hudNext" class="hud-btn" type="button" title="หน้าถัดไป (→)">›</button>
    <span class="hud-divider"></span>
    <button id="hudZoomOut" class="hud-btn" type="button" title="ย่อ (−)">−</button>
    <span id="hudZoom" class="hud-zoom-val" title="คลิกเพื่อรีเซ็ตซูม 100% (0)">100%</span>
    <button id="hudZoomIn" class="hud-btn" type="button" title="ขยาย (+)">+</button>
    <span class="hud-divider"></span>
    <button id="hudFull" class="hud-btn" type="button" title="เต็มจอ (F)">
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3H5a2 2 0 0 0-2 2v3"/><path d="M21 8V5a2 2 0 0 0-2-2h-3"/><path d="M3 16v3a2 2 0 0 0 2 2h3"/><path d="M16 21h3a2 2 0 0 0 2-2v-3"/></svg>
    </button>
    <button id="hudClose" class="hud-btn" type="button" title="ปิดโปรเจกเตอร์">✕</button>
  </div>
</body>
</html>`;
}

export function initProjector() {
  on('projector:hudUpdate', (sid) => updateProjectorHud(sid));
}

export function updateProjectorHud(sid) {
  const s = state.screens[sid];
  if (!isProjectorOpen(sid)) return;
  const doc = s.projWin.document;
  const deck = state.decks.get(s.deckId);
  const pageEl = doc.getElementById('hudPage');
  const zoomEl = doc.getElementById('hudZoom');
  const stage = doc.getElementById('projStage');
  const fullBtn = doc.getElementById('hudFull');

  if (pageEl) {
    pageEl.textContent = deck ? `${s.page} / ${deck.numPages}` : '0 / 0';
  }
  if (zoomEl) {
    zoomEl.textContent = `${Math.round((s.zoom || 1) * 100)}%`;
  }
  if (stage) {
    stage.classList.toggle('can-pan', (s.zoom || 1) > 1.001);
  }
  if (fullBtn) {
    const isFull = !!doc.fullscreenElement;
    fullBtn.title = isFull ? 'ออกจากเต็มจอ (F / Esc)' : 'เต็มจอ (F)';
    fullBtn.innerHTML = isFull
      ? '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3v3a2 2 0 0 1-2 2H3"/><path d="M21 8h-3a2 2 0 0 1-2-2V3"/><path d="M3 16h3a2 2 0 0 1 2 2v3"/><path d="M16 21v-3a2 2 0 0 1 2-2h3"/></svg>'
      : '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3H5a2 2 0 0 0-2 2v3"/><path d="M21 8V5a2 2 0 0 0-2-2h-3"/><path d="M3 16v3a2 2 0 0 0 2 2h3"/><path d="M16 21h3a2 2 0 0 0 2-2v-3"/></svg>';
  }
}

export function showProjectorToast(sid, msg) {
  projHudHelpers.get(sid)?.showToast(msg);
}

export function syncProjectorLaser(sid, normX, normY, visible) {
  const s = state.screens[sid];
  if (!isProjectorOpen(sid)) return;
  projLaserPending.set(sid, { x: clamp(normX, 0, 1), y: clamp(normY, 0, 1), visible: !!visible });
  if (projLaserRafs.has(sid)) return;

  const win = s.projWin;
  const id = win.requestAnimationFrame(() => {
    projLaserRafs.delete(sid);
    const pending = projLaserPending.get(sid);
    if (!pending || !isProjectorOpen(sid)) return;
    const dot = win.document.getElementById('projLaser');
    if (!dot) return;
    if (!pending.visible) {
      dot.style.display = 'none';
      return;
    }
    dot.style.display = 'block';
    dot.style.left = `${(pending.x * 100).toFixed(2)}%`;
    dot.style.top = `${(pending.y * 100).toFixed(2)}%`;
  });
  projLaserRafs.set(sid, { win, id });
}

export function closeProjector(sid, opts = {}) {
  const cleanup = projCleanups.get(sid);
  if (cleanup) {
    cleanup(opts);
    return;
  }
  const s = state.screens[sid];
  if (!s) return;
  const win = s.projWin;
  s.detached = false;
  s.projWin = null;
  clearScreenZoomTimer(sid);
  resetProjectorCache(s, true);
  if (win && !win.closed) {
    try { win.close(); } catch (_) {}
  }
  if (!opts.skipStudioRestore) drainStudioRender(sid, false);
  emit('projector:stateChanged', { sid, open: false });
  emit('status:update');
}

export function closeAllProjectors(opts = {}) {
  for (const sid of [...getScreenIds(), ...projCleanups.keys()]) {
    const s = state.screens[sid];
    if (projCleanups.has(sid) || s?.detached || s?.projWin) {
      closeProjector(sid, opts);
    }
  }
}

export function openProjectorWindow(sid) {
  const s = state.screens[sid];
  if (!s) return false;

  if (isProjectorOpen(sid)) {
    try { s.projWin.focus(); } catch (_) {}
    projHudHelpers.get(sid)?.focusStage();
    updateProjectorHud(sid);
    drainProjectorRender(sid, false);
    return true;
  }

  // Ensure any stale state from a previously closed window is cleaned up
  if (projCleanups.has(sid)) {
    projCleanups.get(sid)({ skipStudioRestore: true, silent: true });
  }

  const winW = Math.min(1280, Math.max(800, window.screen?.availWidth ? Math.round(window.screen.availWidth * 0.72) : 1120));
  const winH = Math.round((winW * 9) / 16);
  const features = `popup=yes,width=${winW},height=${winH},menubar=no,toolbar=no,location=no,status=no,resizable=yes`;
  const projWin = window.open('', `slidedeck_proj_${sid}`, features);

  if (!projWin) {
    toast('เบราว์เซอร์บล็อกหน้าต่างป๊อปอัป กรุณาอนุญาตป๊อปอัปสำหรับเว็บนี้');
    return false;
  }

  try {
    projWin.document.open();
    projWin.document.write(buildProjectorHtml(sid));
    projWin.document.close();
  } catch (err) {
    console.error('Projector window write failed:', err);
    toast(`เปิดหน้าต่าง Projector จอ ${sid} ไม่สำเร็จ`);
    try { projWin.close(); } catch (_) {}
    return false;
  }

  s.projWin = projWin;
  s.detached = true;
  resetProjectorCache(s, true);

  const doc = projWin.document;
  const stage = doc.getElementById('projStage');
  const hud = doc.getElementById('projHud');
  const toastEl = doc.getElementById('projToast');
  const fullBtn = doc.getElementById('hudFull');
  const closeBtn = doc.getElementById('hudClose');
  const prevBtn = doc.getElementById('hudPrev');
  const nextBtn = doc.getElementById('hudNext');
  const zoomInBtn = doc.getElementById('hudZoomIn');
  const zoomOutBtn = doc.getElementById('hudZoomOut');
  const zoomValEl = doc.getElementById('hudZoom');

  let cleaned = false;
  let hudHover = false;
  let hudTimer = null;
  let toastTimer = null;
  let resizeTimer = null;
  let settleTimer = null;
  let closeWatch = null;
  let resizeObserver = null;

  const focusStage = () => {
    try {
      stage?.focus({ preventScroll: true });
      projWin.focus();
    } catch (_) {}
  };

  const showToast = (msg) => {
    if (cleaned || !toastEl) return;
    toastEl.textContent = msg;
    toastEl.classList.add('is-visible');
    if (toastTimer) projWin.clearTimeout(toastTimer);
    toastTimer = projWin.setTimeout(() => {
      toastEl.classList.remove('is-visible');
      toastTimer = null;
    }, 2000);
  };

  const wakeHud = () => {
    if (cleaned || !hud) return;
    hud.classList.add('is-visible');
    doc.body.classList.remove('hide-cursor');
    if (hudTimer) projWin.clearTimeout(hudTimer);
    hudTimer = projWin.setTimeout(() => {
      hudTimer = null;
      if (cleaned || hudHover) return;
      hud.classList.remove('is-visible');
      if (doc.fullscreenElement) doc.body.classList.add('hide-cursor');
    }, 2200);
  };

  const scheduleProjResizeRender = (extraSettle = false) => {
    if (cleaned) return;
    if (resizeTimer) projWin.clearTimeout(resizeTimer);
    if (settleTimer) projWin.clearTimeout(settleTimer);
    drainProjectorRender(sid, true);
    resizeTimer = projWin.setTimeout(() => {
      resizeTimer = null;
      if (!cleaned) drainProjectorRender(sid, false);
    }, 100);
    if (extraSettle) {
      settleTimer = projWin.setTimeout(() => {
        settleTimer = null;
        if (!cleaned) {
          s.projLastKey = '';
          drainProjectorRender(sid, false);
        }
      }, 360);
    }
  };

  const applyZoom = (targetZoom, anchorNx = 0.5, anchorNy = 0.5, fast = false) => {
    computeAnchoredZoom(s, targetZoom, anchorNx, anchorNy);
    updateProjectorHud(sid);
    if (fast) {
      scheduleFastRender(sid, true);
      scheduleZoomCrispRender(sid, 120);
    } else {
      clearScreenZoomTimer(sid);
      drainProjectorRender(sid, false);
    }
    emit('projector:viewChanged', { sid, fast });
  };

  const toggleFullscreen = async () => {
    try {
      if (doc.fullscreenElement) {
        await doc.exitFullscreen();
      } else {
        await (doc.documentElement.requestFullscreen?.() || stage?.requestFullscreen?.());
      }
    } catch (_) {
      showToast('ไม่สามารถสลับโหมดเต็มจอได้');
    } finally {
      focusStage();
    }
  };

  const cleanupProjector = (opts = {}) => {
    if (cleaned) return;
    cleaned = true;
    projCleanups.delete(sid);
    projHudHelpers.delete(sid);
    projLaserPending.delete(sid);

    const rafEntry = projLaserRafs.get(sid);
    if (rafEntry) {
      try { (rafEntry.win || window).cancelAnimationFrame(rafEntry.id); } catch (_) {}
      projLaserRafs.delete(sid);
    }

    if (closeWatch) {
      window.clearInterval(closeWatch);
      closeWatch = null;
    }
    if (resizeTimer) {
      try { projWin.clearTimeout(resizeTimer); } catch (_) {}
      resizeTimer = null;
    }
    if (settleTimer) {
      try { projWin.clearTimeout(settleTimer); } catch (_) {}
      settleTimer = null;
    }
    if (hudTimer) {
      try { projWin.clearTimeout(hudTimer); } catch (_) {}
      hudTimer = null;
    }
    if (toastTimer) {
      try { projWin.clearTimeout(toastTimer); } catch (_) {}
      toastTimer = null;
    }
    if (resizeObserver) {
      try { resizeObserver.disconnect(); } catch (_) {}
      resizeObserver = null;
    }

    clearScreenZoomTimer(sid);
    resetProjectorCache(s, true);

    s.detached = false;
    s.projWin = null;

    if (!projWin.closed) {
      try { projWin.close(); } catch (_) {}
    }

    if (!opts.skipStudioRestore) {
      drainStudioRender(sid, false);
    }
    if (!opts.silent) {
      emit('projector:stateChanged', { sid, open: false });
      emit('status:update');
    }
  };

  projCleanups.set(sid, cleanupProjector);
  projHudHelpers.set(sid, { showToast, wakeHud, focusStage });

  // Capture-phase keydown so navigation always works in Fullscreen
  const onKeyDown = (e) => {
    if (cleaned) return;
    const tag = e.target?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;

    if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ' || e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      emit('projector:step', { sid, delta: 1 });
      wakeHud();
    } else if (e.key === 'ArrowLeft' || e.key === 'PageUp' || e.key === 'Backspace') {
      e.preventDefault();
      e.stopPropagation();
      emit('projector:step', { sid, delta: -1 });
      wakeHud();
    } else if (e.key === 'Home') {
      e.preventDefault();
      e.stopPropagation();
      emit('projector:goPage', { sid, page: 1 });
      wakeHud();
    } else if (e.key === 'End') {
      e.preventDefault();
      e.stopPropagation();
      const deck = state.decks.get(s.deckId);
      if (deck) emit('projector:goPage', { sid, page: deck.numPages });
      wakeHud();
    } else if (e.key === '+' || e.key === '=') {
      e.preventDefault();
      e.stopPropagation();
      applyZoom((s.zoom || 1) + 0.25, 0.5, 0.5, false);
      wakeHud();
    } else if (e.key === '-' || e.key === '_') {
      e.preventDefault();
      e.stopPropagation();
      applyZoom((s.zoom || 1) - 0.25, 0.5, 0.5, false);
      wakeHud();
    } else if (e.key === '0') {
      e.preventDefault();
      e.stopPropagation();
      applyZoom(1, 0.5, 0.5, false);
      wakeHud();
    } else if (e.key === 'f' || e.key === 'F') {
      e.preventDefault();
      e.stopPropagation();
      toggleFullscreen();
    }
  };
  projWin.addEventListener('keydown', onKeyDown, true);

  // HUD Hover & Auto-hide
  projWin.addEventListener('mousemove', wakeHud, { passive: true });
  projWin.addEventListener('pointerdown', wakeHud, { passive: true });
  hud?.addEventListener('mouseenter', () => {
    hudHover = true;
    wakeHud();
  });
  hud?.addEventListener('mouseleave', () => {
    hudHover = false;
    wakeHud();
  });

  // HUD Button Handlers (always return focus to stage for Fullscreen keyboard nav)
  prevBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    emit('projector:step', { sid, delta: -1 });
    focusStage();
    wakeHud();
  });
  nextBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    emit('projector:step', { sid, delta: 1 });
    focusStage();
    wakeHud();
  });
  zoomOutBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    applyZoom((s.zoom || 1) - 0.25, 0.5, 0.5, false);
    focusStage();
    wakeHud();
  });
  zoomInBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    applyZoom((s.zoom || 1) + 0.25, 0.5, 0.5, false);
    focusStage();
    wakeHud();
  });
  zoomValEl?.addEventListener('click', (e) => {
    e.stopPropagation();
    applyZoom(1, 0.5, 0.5, false);
    focusStage();
    wakeHud();
  });
  fullBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    toggleFullscreen();
  });
  closeBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    cleanupProjector();
  });

  // Stage Pan, Wheel Zoom & Double-Click Zoom
  let dragging = false;
  let dragStartX = 0;
  let dragStartY = 0;
  let panStartX = 0;
  let panStartY = 0;

  stage?.addEventListener('dblclick', (e) => {
    if (e.target.closest?.('#projHud')) return;
    const rect = stage.getBoundingClientRect();
    const nx = rect.width ? (e.clientX - rect.left) / rect.width : 0.5;
    const ny = rect.height ? (e.clientY - rect.top) / rect.height : 0.5;
    applyZoom((s.zoom || 1) > 1.05 ? 1 : 2, nx, ny, false);
    focusStage();
  });

  stage?.addEventListener('wheel', (e) => {
    e.preventDefault();
    const rect = stage.getBoundingClientRect();
    const nx = rect.width ? (e.clientX - rect.left) / rect.width : 0.5;
    const ny = rect.height ? (e.clientY - rect.top) / rect.height : 0.5;
    const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
    applyZoom((s.zoom || 1) * factor, nx, ny, true);
  }, { passive: false });

  stage?.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || (s.zoom || 1) <= 1.001) {
      focusStage();
      return;
    }
    dragging = true;
    dragStartX = e.clientX;
    dragStartY = e.clientY;
    panStartX = s.panX;
    panStartY = s.panY;
    stage.classList.add('is-panning');
    try { stage.setPointerCapture(e.pointerId); } catch (_) {}
  });

  stage?.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    const rect = stage.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    s.panX = panStartX + (e.clientX - dragStartX) / rect.width;
    s.panY = panStartY + (e.clientY - dragStartY) / rect.height;
    clampPan(s);
    scheduleFastRender(sid, true);
    emit('projector:viewChanged', { sid, fast: true });
  });

  const endDrag = (e) => {
    if (!dragging) return;
    dragging = false;
    stage?.classList.remove('is-panning');
    try { stage?.releasePointerCapture(e.pointerId); } catch (_) {}
    scheduleZoomCrispRender(sid, 120);
    emit('projector:viewChanged', { sid, fast: false });
    focusStage();
  };
  stage?.addEventListener('pointerup', endDrag);
  stage?.addEventListener('pointercancel', endDrag);

  // Fullscreen & Resize observers
  const onFullscreenChange = () => {
    updateProjectorHud(sid);
    focusStage();
    scheduleProjResizeRender(true);
    if (!doc.fullscreenElement) doc.body.classList.remove('hide-cursor');
  };
  doc.addEventListener('fullscreenchange', onFullscreenChange);
  projWin.addEventListener('resize', () => scheduleProjResizeRender(true));
  projWin.addEventListener('beforeunload', () => cleanupProjector());
  projWin.addEventListener('pagehide', () => cleanupProjector());

  if (projWin.ResizeObserver && stage) {
    resizeObserver = new projWin.ResizeObserver(() => scheduleProjResizeRender(false));
    resizeObserver.observe(stage);
  }

  // Fallback watcher in case a browser skips beforeunload on popup close
  closeWatch = window.setInterval(() => {
    if (projWin.closed) cleanupProjector();
  }, 500);

  // Re-render once Google Fonts finish loading inside the projector window
  if (doc.fonts?.ready) {
    doc.fonts.ready.then(() => {
      if (!cleaned) {
        s.projLastKey = '';
        drainProjectorRender(sid, false);
      }
    }).catch(() => {});
  }

  // Immediate Studio blackout & projector initial vector draw
  updateProjectorHud(sid);
  wakeHud();
  showToast(`กด F เพื่อเปิดเต็มจอ · ลูกศร ← → เปลี่ยนสไลด์`);
  focusStage();
  drainStudioRender(sid, false);
  drainProjectorRender(sid, false);
  emit('projector:stateChanged', { sid, open: true });
  emit('status:update');
  return true;
}