(() => {
  'use strict';

  const PDF_CDN = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/';
  const DB_NAME = 'SlideDeckProDB';
  const DB_STORE = 'decks';
  const CHANNEL_NAME = 'slidedeck_pro_v1';
  const NOTES_KEY = 'slidedeck_notes_v1';
  const NOTE_FONT_KEY = 'slidedeck_note_font_v1';
  const RM_NOTE_FONT_KEY = 'slidedeck_rm_note_font_v1';
  const BASE_URL_KEY = 'slidedeck_qr_base_v1';
  const STAGE_SURROUND = '#d9dde2';
  const FS_SURROUND = '#141619';
  const MAX_PDF_VP_DIM = 4096; // 4K crisp cap, prevents GPU/RAM freeze on heavy PDFs
  const MAX_REMOTE_DATA_URL = 90000;
  const MAX_REMOTE_CACHE = 30;
  const REMOTE_RETRY_DELAYS = [1500, 3000, 5000, 8000, 12000];

  const $ = (id) => document.getElementById(id);
  const on = (el, ev, fn, opts) => { if (el) el.addEventListener(ev, fn, opts); };
  const bc = ('BroadcastChannel' in window) ? new BroadcastChannel(CHANNEL_NAME) : null;

  const dom = {
    desktopApp: $('desktopApp'),
    remoteApp: $('remoteApp'),
    fileInput: $('fileInput'),
    btnAddFiles: $('btnAddFiles'),
    btnDetectScreens: $('btnDetectScreens'),
    btnWakeLock: $('btnWakeLock'),
    btnSlideSorter: $('btnSlideSorter'),
    btnMobileModal: $('btnMobileModal'),
    btnEnterRemote: $('btnEnterRemote'),
    deckCount: $('deckCount'),
    deckList: $('deckList'),
    slideListTitle: $('slideListTitle'),
    slideList: $('slideList'),
    stageDisplayLabel: $('stageDisplayLabel'),
    stageDeckLabel: $('stageDeckLabel'),
    stageMediaBadge: $('stageMediaBadge'),
    stageLockBadge: $('stageLockBadge'),
    stageBlackBadge: $('stageBlackBadge'),
    stageWhiteBadge: $('stageWhiteBadge'),
    stageWrap: $('stageWrap'),
    baseCanvas: $('baseCanvas'),
    pptxLayer: $('pptxLayer'),
    overlayCanvas: $('overlayCanvas'),
    emptyStage: $('emptyStage'),
    dropHint: $('dropHint'),
    btnPrev: $('btnPrev'),
    pageCounter: $('pageCounter'),
    btnNext: $('btnNext'),
    pptxMediaBar: $('pptxMediaBar'),
    btnReplayAnim: $('btnReplayAnim'),
    btnMediaToggle: $('btnMediaToggle'),
    btnMediaMute: $('btnMediaMute'),
    btnZoomOut: $('btnZoomOut'),
    btnZoomReset: $('btnZoomReset'),
    btnZoomIn: $('btnZoomIn'),
    btnLaser: $('btnLaser'),
    btnPen: $('btnPen'),
    btnUndo: $('btnUndo'),
    btnClearDraw: $('btnClearDraw'),
    btnLock: $('btnLock'),
    btnBlack: $('btnBlack'),
    btnWhite: $('btnWhite'),
    btnFullModal: $('btnFullModal'),
    displayCards: $('displayCards'),
    btnAddDisplay: $('btnAddDisplay'),
    nextPreviewCanvas: $('nextPreviewCanvas'),
    nextPreviewLabel: $('nextPreviewLabel'),
    timerText: $('timerText'),
    btnTimerToggle: $('btnTimerToggle'),
    btnTimerReset: $('btnTimerReset'),
    noteInput: $('noteInput'),
    noteTargetLabel: $('noteTargetLabel'),
    noteSaveHint: $('noteSaveHint'),
    btnNoteFontDec: $('btnNoteFontDec'),
    btnNoteFontInc: $('btnNoteFontInc'),
    fsModal: $('fsModal'),
    fsWrap: $('fsWrap'),
    fsBaseCanvas: $('fsBaseCanvas'),
    fsPptxLayer: $('fsPptxLayer'),
    fsOverlayCanvas: $('fsOverlayCanvas'),
    fsVeil: $('fsVeil'),
    fsPageInfo: $('fsPageInfo'),
    fsPrev: $('fsPrev'),
    fsNext: $('fsNext'),
    fsMediaGroup: $('fsMediaGroup'),
    fsReplayAnim: $('fsReplayAnim'),
    fsMediaToggle: $('fsMediaToggle'),
    fsMediaMute: $('fsMediaMute'),
    fsZoomOut: $('fsZoomOut'),
    fsZoomReset: $('fsZoomReset'),
    fsZoomIn: $('fsZoomIn'),
    fsLock: $('fsLock'),
    fsBlack: $('fsBlack'),
    fsWhite: $('fsWhite'),
    fsClose: $('fsClose'),
    sorterModal: $('sorterModal'),
    sorterTitle: $('sorterTitle'),
    sorterGrid: $('sorterGrid'),
    sorterClose: $('sorterClose'),
    mobileModal: $('mobileModal'),
    mobileClose: $('mobileClose'),
    qrBox: $('qrBox'),
    roomCodeText: $('roomCodeText'),
    peerStatusText: $('peerStatusText'),
    customBaseUrl: $('customBaseUrl'),
    btnApplyUrl: $('btnApplyUrl'),
    remoteUrlPreview: $('remoteUrlPreview'),
    btnCopyUrl: $('btnCopyUrl'),
    toast: $('toast'),
    // Remote (Split A/B + Sync All + Integrated Bottom Notes)
    rmRoomStatus: $('rmRoomStatus'),
    rmBackToHost: $('rmBackToHost'),
    rmModeAllToggle: $('rmModeAllToggle'),
    rmLaserToggle: $('rmLaserToggle'),
    rmActionBlack: $('rmActionBlack'),
    rmActionBlackScope: $('rmActionBlackScope'),
    rmActionLock: $('rmActionLock'),
    rmActionLockScope: $('rmActionLockScope'),
    rmJoinBox: $('rmJoinBox'),
    rmJoinInput: $('rmJoinInput'),
    rmJoinBtn: $('rmJoinBtn'),
    rmJoinError: $('rmJoinError'),
    rmSplitView: $('rmSplitView'),
    rmNotesDock: $('rmNotesDock'),
    rmNoteLabel: $('rmNoteLabel'),
    rmNoteTabs: $('rmNoteTabs'),
    rmNoteInput: $('rmNoteInput'),
    rmNoteFontDec: $('rmNoteFontDec'),
    rmNoteFontInc: $('rmNoteFontInc'),
    rmNoteSyncStatus: $('rmNoteSyncStatus'),
    rmMediaToggle: $('rmMediaToggle'),
    rmMediaReplay: $('rmMediaReplay')
  };

  // ================= STATE =================
  const state = {
    decks: [],
    displays: [makeDisplay('A'), makeDisplay('B')],
    activeDisplayId: 'A',
    tool: 'none',
    screens: [],
    notes: loadNotes(),
    noteFontPx: loadFontPref(NOTE_FONT_KEY, 15),
    rmNoteFontPx: loadFontPref(RM_NOTE_FONT_KEY, 15),
    strokes: {},
    laser: {},
    timer: { running: false, sec: 0, iv: null },
    wakeLock: null,
    roomCode: genRoomCode(),
    peerHost: null,
    remoteConns: new Set(),
    remoteMode: 'SPLIT',
    remoteActive: false,
    remoteClient: {
      peer: null,
      conn: null,
      displays: ['A', 'B'],
      activeNoteDisplay: 'A',
      panes: {}
    }
  };

  const pdfDocs = new Map();
  const pptxDocs = new Map();
  const memBuffers = new Map(); // deckId -> { type, buffer }
  const popWins = new Map();
  const onlineProjectors = new Set();
  const displayCardEls = new Map();
  const deckItemEls = new Map();
  const splitPaneEls = new Map();
  const remotePreviewCache = new Map();
  const remoteFallbackTimers = new Map();
  const remoteRetryTimers = new Map();
  const remoteRenderQueue = new Map();
  const remotePrefetchQueue = new Map();

  // Reused scratch canvases (prevents GPU texture allocation spikes)
  const stageScratchCanvas = document.createElement('canvas');
  const fsScratchCanvas = document.createElement('canvas');
  const remoteEncCanvas = document.createElement('canvas');
  const remoteOutCanvas = document.createElement('canvas');

  let stagePptxMedia = { videos: [], audios: [], mediaEls: [] };
  let fsPptxMedia = { videos: [], audios: [], mediaEls: [] };
  let lastStagePptxKey = '';
  let lastFsPptxKey = '';
  let rmNoteSyncTimer = null;

  let stageRect = null;
  let stageOrig = { w: 1920, h: 1080 };
  let stageTask = null;
  let stageGen = 0;
  let lastStageSize = { w: 0, h: 0 };

  let fsRect = null;
  let fsOrig = { w: 1920, h: 1080 };
  let fsTask = null;
  let fsGen = 0;
  let lastFsSize = { w: 0, h: 0 };

  let nextTask = null;
  let nextGen = 0;
  let nextPreviewTimer = null;
  let noteSyncTimer = null;
  let prefetchScheduleTimer = null;
  let wheelTimer = null;
  let stageResizeTimer = null;
  let fsResizeTimer = null;
  let toastTimer = null;

  let thumbQueue = [];
  let thumbRunning = false;
  let slideThumbObserver = null;
  let sorterThumbObserver = null;

  let remotePreviewSeq = 0;
  let remoteRenderBusy = false;
  let remoteRenderTask = null;
  let remoteRenderJob = null;

  let cardsDeckSignature = '';
  let cardsScreenSignature = '';

  // ================= HELPERS =================
  function makeDisplay(id) {
    return {
      id,
      label: `จอ ${id}`,
      deckId: null,
      page: 1,
      total: 0,
      zoom: 1,
      panX: 0,
      panY: 0,
      locked: false,
      black: false,
      white: false,
      screenIndex: ''
    };
  }

  function genRoomCode() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let s = '';
    for (let i = 0; i < 6; i++) s += chars[Math.floor(Math.random() * chars.length)];
    return s;
  }

  function clamp(v, min, max) { return Math.max(min, Math.min(max, v)); }

  function escapeHtml(s) {
    return String(s || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function showToast(msg) {
    if (!dom.toast) return;
    dom.toast.textContent = msg;
    dom.toast.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => dom.toast.classList.add('hidden'), 2200);
  }

  function getActiveDisplay() { return state.displays.find((d) => d.id === state.activeDisplayId) || state.displays[0]; }
  function getDisplayById(id) { return state.displays.find((d) => d.id === id) || null; }
  function getDeckById(id) { return state.decks.find((d) => d.id === id) || null; }
  function strokeKey(d) { return d && d.deckId ? `${d.deckId}:${d.page}` : ''; }
  function isHostRenderActive() { return Boolean(stageTask || fsTask); }
  function isHighPriorityBusy() { return Boolean(stageTask || fsTask || remoteRenderQueue.size > 0 || (remoteRenderJob && remoteRenderJob.kind === 'live')); }
  function loadNotes() { try { return JSON.parse(localStorage.getItem(NOTES_KEY) || '{}'); } catch (_) { return {}; } }
  function saveNotes() { try { localStorage.setItem(NOTES_KEY, JSON.stringify(state.notes)); } catch (_) {} }
  function loadFontPref(key, fallback) {
    const n = Number(localStorage.getItem(key));
    return Number.isFinite(n) && n >= 12 && n <= 30 ? n : fallback;
  }
  function applyNoteFontSizes() {
    document.documentElement.style.setProperty('--note-font-size', `${state.noteFontPx}px`);
    document.documentElement.style.setProperty('--rm-note-font-size', `${state.rmNoteFontPx}px`);
  }
  function changeNoteFont(isRemote, delta) {
    if (isRemote) {
      state.rmNoteFontPx = clamp(state.rmNoteFontPx + delta, 12, 28);
      try { localStorage.setItem(RM_NOTE_FONT_KEY, String(state.rmNoteFontPx)); } catch (_) {}
    } else {
      state.noteFontPx = clamp(state.noteFontPx + delta, 12, 28);
      try { localStorage.setItem(NOTE_FONT_KEY, String(state.noteFontPx)); } catch (_) {}
    }
    applyNoteFontSizes();
  }

  function safeBoxSize(wrap) {
    if (!wrap) return { w: 0, h: 0 };
    const w = Math.min(wrap.clientWidth || 0, window.innerWidth || 1920);
    const h = Math.min(wrap.clientHeight || 0, window.innerHeight || 1080);
    return { w: Math.max(0, Math.round(w)), h: Math.max(0, Math.round(h)) };
  }

  function computeRect(stageW, stageH, origW, origH, zoom, panX, panY) {
    const fitScale = Math.min(stageW / origW, stageH / origH);
    const fitW = origW * fitScale;
    const fitH = origH * fitScale;
    const maxPan = Math.max(0, (zoom - 1) / 2);
    const cx = clamp(panX || 0, -maxPan, maxPan);
    const cy = clamp(panY || 0, -maxPan, maxPan);
    const drawW = fitW * zoom;
    const drawH = fitH * zoom;
    const left = (stageW - drawW) / 2 + cx * fitW;
    const top = (stageH - drawH) / 2 + cy * fitH;
    return { fitScale, fitW, fitH, drawW, drawH, left, top, panX: cx, panY: cy };
  }

  function computeEffDpr(stageW, stageH, isFullscreen) {
    const dpr = window.devicePixelRatio || 1;
    const maxW = isFullscreen ? 3840 : 2560;
    const maxH = isFullscreen ? 2160 : 1440;
    const target = isFullscreen ? Math.min(Math.max(dpr, 1.5), 2) : Math.min(Math.max(dpr, 1.25), 2);
    const cap = Math.min(maxW / Math.max(1, stageW), maxH / Math.max(1, stageH));
    return Math.max(1, Math.min(target, cap));
  }

  function waitForGlobal(name, timeout = 14000) {
    if (window[name]) return Promise.resolve(window[name]);
    return new Promise((resolve, reject) => {
      const t0 = Date.now();
      const iv = setInterval(() => {
        if (window[name]) { clearInterval(iv); resolve(window[name]); }
        else if (Date.now() - t0 > timeout) { clearInterval(iv); reject(new Error(`โหลด ${name} ไม่สำเร็จ`)); }
      }, 80);
    });
  }

  async function ensurePdfLib() {
    const lib = await waitForGlobal('pdfjsLib');
    lib.GlobalWorkerOptions.workerSrc = `${PDF_CDN}build/pdf.worker.min.js`;
    return lib;
  }

  async function ensurePptxLibs() {
    const [JSZipLib, engine] = await Promise.all([
      waitForGlobal('JSZip'),
      waitForGlobal('SlideDeckPptx')
    ]);
    return { JSZipLib, engine };
  }

  function safeSendConn(conn, msg) {
    if (!conn || !conn.open) return false;
    try { conn.send(msg); return true; } catch (_) { return false; }
  }

  async function sendImageConnSafe(conn, msg) {
    if (!conn || !conn.open) return false;
    const dc = conn.dataChannel;
    const t0 = Date.now();
    while (dc && dc.readyState === 'open' && dc.bufferedAmount > 262144 && (Date.now() - t0) < 1200) {
      await new Promise((r) => setTimeout(r, 60));
    }
    return safeSendConn(conn, msg);
  }

  function broadcastToRemotes(msg, targetConn) {
    if (targetConn) { safeSendConn(targetConn, msg); return; }
    for (const c of Array.from(state.remoteConns)) {
      if (!c.open) { state.remoteConns.delete(c); continue; }
      safeSendConn(c, msg);
    }
  }

  function broadcastImageToRemotes(msg, targetConn) {
    if (targetConn) { sendImageConnSafe(targetConn, msg); return; }
    for (const c of Array.from(state.remoteConns)) {
      if (!c.open) { state.remoteConns.delete(c); continue; }
      sendImageConnSafe(c, msg);
    }
  }

  function setRemotePreviewCache(key, dataUrl) {
    if (!key || !dataUrl) return;
    if (remotePreviewCache.has(key)) remotePreviewCache.delete(key);
    remotePreviewCache.set(key, dataUrl);
    while (remotePreviewCache.size > MAX_REMOTE_CACHE) {
      remotePreviewCache.delete(remotePreviewCache.keys().next().value);
    }
  }

  function clearRemoteCacheForDeck(deckId) {
    for (const k of Array.from(remotePreviewCache.keys())) {
      if (k.startsWith(`${deckId}:`)) remotePreviewCache.delete(k);
    }
    for (const k of Array.from(remotePrefetchQueue.keys())) {
      if (k.startsWith(`${deckId}:`)) remotePrefetchQueue.delete(k);
    }
  }

  function encodeCanvasToSafeJpeg(srcCanvas, sx, sy, sw, sh) {
    if (!srcCanvas || sw < 2 || sh < 2) return null;
    const profiles = [
      { maxDim: 760, quality: 0.74 },
      { maxDim: 620, quality: 0.64 },
      { maxDim: 480, quality: 0.54 },
      { maxDim: 380, quality: 0.44 }
    ];
    let last = null;
    for (const prof of profiles) {
      const scale = Math.min(1, prof.maxDim / Math.max(sw, sh));
      const tw = Math.max(1, Math.round(sw * scale));
      const th = Math.max(1, Math.round(sh * scale));
      if (remoteOutCanvas.width !== tw || remoteOutCanvas.height !== th) {
        remoteOutCanvas.width = tw;
        remoteOutCanvas.height = th;
      }
      const octx = remoteOutCanvas.getContext('2d', { alpha: false });
      octx.setTransform(1, 0, 0, 1, 0, 0);
      octx.fillStyle = '#ffffff';
      octx.fillRect(0, 0, tw, th);
      octx.imageSmoothingEnabled = true;
      octx.imageSmoothingQuality = 'high';
      octx.drawImage(srcCanvas, sx, sy, sw, sh, 0, 0, tw, th);
      last = remoteOutCanvas.toDataURL('image/jpeg', prof.quality);
      if (last.length <= MAX_REMOTE_DATA_URL) return last;
    }
    return last;
  }

  // ================= INDEXEDDB =================
  function openDb() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(DB_STORE)) {
          req.result.createObjectStore(DB_STORE, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function dbPutDeck(rec) {
    memBuffers.set(rec.id, { type: rec.type || 'pdf', buffer: rec.buffer.slice(0) });
    let db = null;
    try {
      db = await openDb();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(DB_STORE, 'readwrite');
        tx.objectStore(DB_STORE).put(rec);
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
      });
    } catch (_) {
      // Fallback already cached in memBuffers
    } finally {
      if (db) { try { db.close(); } catch (_) {} }
    }
  }

  async function dbDeleteDeck(deckId) {
    memBuffers.delete(deckId);
    let db = null;
    try {
      db = await openDb();
      await new Promise((resolve) => {
        const tx = db.transaction(DB_STORE, 'readwrite');
        tx.objectStore(DB_STORE).delete(deckId);
        tx.oncomplete = resolve;
        tx.onerror = resolve;
      });
    } catch (_) {} finally {
      if (db) { try { db.close(); } catch (_) {} }
    }
  }

  // ================= BROADCAST SYNC =================
  function serializeDisplay(d) {
    const deck = getDeckById(d.deckId);
    return {
      id: d.id,
      label: d.label,
      deckId: d.deckId,
      deckType: deck ? (deck.type || 'pdf') : 'pdf',
      deckName: deck ? deck.name : '',
      page: d.page,
      total: deck ? deck.pageCount : 0,
      zoom: d.zoom,
      panX: d.panX,
      panY: d.panY,
      locked: d.locked,
      black: d.black,
      white: d.white,
      strokes: d.deckId ? (state.strokes[strokeKey(d)] || []) : [],
      laser: state.laser[d.id] || null
    };
  }

  function syncProjector(d) {
    if (!bc || !d) return;
    bc.postMessage({ type: 'STATE_SYNC', displayId: d.id, state: serializeDisplay(d) });
  }

  function syncLaserToProjector(displayId) {
    if (!bc) return;
    bc.postMessage({ type: 'LASER_UPDATE', displayId, laser: state.laser[displayId] || null });
  }

  function sendMediaCmdToProjector(displayId, action, extra = {}) {
    if (!bc) return;
    bc.postMessage({ type: 'MEDIA_CMD', displayId, action, ...extra });
  }

  function setupBroadcast() {
    if (!bc) return;
    bc.onmessage = (ev) => {
      const msg = ev.data || {};
      if (msg.type === 'PROJECTOR_READY') {
        onlineProjectors.add(msg.displayId);
        const d = getDisplayById(msg.displayId);
        if (d) syncProjector(d);
        renderDisplayCards(false);
      } else if (msg.type === 'PROJECTOR_CLOSED') {
        onlineProjectors.delete(msg.displayId);
        renderDisplayCards(false);
      } else if (msg.type === 'REQUEST_DECK_BUFFER') {
        const entry = memBuffers.get(msg.deckId);
        if (entry) bc.postMessage({ type: 'DECK_BUFFER', deckId: msg.deckId, deckType: entry.type, buffer: entry.buffer });
      } else if (msg.type === 'PROJECTOR_ACTION') {
        const d = getDisplayById(msg.displayId);
        if (!d) return;
        const p = msg.payload || {};
        switch (msg.action) {
          case 'STEP': stepDisplay(d, p.delta || 1); break;
          case 'SET_ZOOM':
            if (p.deckId && p.deckId !== d.deckId) break;
            if (typeof p.page === 'number' && p.page !== d.page) break;
            d.zoom = clamp(p.zoom || 1, 1, 4);
            d.panX = d.zoom <= 1.005 ? 0 : (p.panX || 0);
            d.panY = d.zoom <= 1.005 ? 0 : (p.panY || 0);
            onDisplayChanged(d, { reRender: true, pushRemote: true, slideListChanged: false });
            break;
          case 'SET_PAN':
            if (p.deckId && p.deckId !== d.deckId) break;
            if (typeof p.page === 'number' && p.page !== d.page) break;
            d.panX = p.panX || 0;
            d.panY = p.panY || 0;
            onDisplayChanged(d, { reRender: true, pushRemote: true, slideListChanged: false });
            break;
          case 'TOGGLE_LOCK':
            d.locked = !d.locked;
            onDisplayChanged(d, { reRender: false, pushRemote: true, slideListChanged: false });
            break;
          case 'TOGGLE_BLACK':
            d.black = !d.black;
            if (d.black) d.white = false;
            onDisplayChanged(d, { reRender: false, pushRemote: true, slideListChanged: false });
            break;
          case 'TOGGLE_WHITE':
            d.white = !d.white;
            if (d.white) d.black = false;
            onDisplayChanged(d, { reRender: false, pushRemote: true, slideListChanged: false });
            break;
        }
      }
    };
  }

  // ================= DECK MANAGEMENT (PDF + PPTX) =================
  function assignNewDeckIfEmpty(deck, isSingleFile) {
    let assignedActive = false;
    for (const d of state.displays) {
      if (!d.deckId) {
        d.deckId = deck.id;
        d.page = 1;
        d.total = deck.pageCount;
        d.zoom = 1;
        d.panX = 0;
        d.panY = 0;
        if (d.id === state.activeDisplayId) assignedActive = true;
        syncProjector(d);
      }
    }
    if (!assignedActive && isSingleFile) {
      const ad = getActiveDisplay();
      ad.deckId = deck.id;
      ad.page = 1;
      ad.total = deck.pageCount;
      ad.zoom = 1;
      ad.panX = 0;
      ad.panY = 0;
      syncProjector(ad);
    }
  }

  async function addPresentationFiles(fileList) {
    const all = Array.from(fileList || []);
    const files = all.filter((f) =>
      f.type === 'application/pdf' || /\.pdf$/i.test(f.name) ||
      /\.pptx$/i.test(f.name) || f.type === 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
    );
    if (!files.length) { showToast('กรุณาเลือกไฟล์ PDF หรือ PPTX เท่านั้น'); return; }

    for (const file of files) {
      const isPptx = /\.pptx$/i.test(file.name) || file.type === 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
      try {
        const raw = await file.arrayBuffer();
        const id = `deck_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

        if (isPptx) {
          showToast(`กำลังอ่านไฟล์ ${file.name}...`);
          const { JSZipLib, engine } = await ensurePptxLibs();
          const pptxDoc = await engine.loadPptx(raw.slice(0), JSZipLib);
          if (!pptxDoc.numPages) throw new Error('ไม่พบสไลด์ในไฟล์ PPTX');

          await dbPutDeck({ id, name: file.name, size: file.size, type: 'pptx', pageCount: pptxDoc.numPages, buffer: raw });
          pptxDocs.set(id, pptxDoc);

          // Auto-import embedded PowerPoint speaker notes into the bottom script panel
          let importedNotes = 0;
          pptxDoc.slides.forEach((sl) => {
            if (sl.notes && sl.notes.trim()) {
              const nk = `${id}:${sl.num}`;
              if (!state.notes[nk]) {
                state.notes[nk] = sl.notes.trim();
                importedNotes++;
              }
            }
          });
          if (importedNotes > 0) saveNotes();

          const deck = { id, name: file.name, size: file.size, type: 'pptx', pageCount: pptxDoc.numPages };
          state.decks.push(deck);
          assignNewDeckIfEmpty(deck, files.length === 1);
          const noteSuffix = importedNotes > 0 ? ` · นำเข้าโน้ต ${importedNotes} หน้า` : '';
          showToast(`เพิ่ม PPTX ${file.name} (${pptxDoc.numPages} สไลด์${noteSuffix})`);
        } else {
          const lib = await ensurePdfLib();
          const doc = await lib.getDocument({
            data: new Uint8Array(raw.slice(0)),
            cMapUrl: `${PDF_CDN}cmaps/`,
            cMapPacked: true,
            standardFontDataUrl: `${PDF_CDN}standard_fonts/`,
            useSystemFonts: true
          }).promise;
          await dbPutDeck({ id, name: file.name, size: file.size, type: 'pdf', pageCount: doc.numPages, buffer: raw });
          pdfDocs.set(id, doc);
          const deck = { id, name: file.name, size: file.size, type: 'pdf', pageCount: doc.numPages };
          state.decks.push(deck);
          assignNewDeckIfEmpty(deck, files.length === 1);
          showToast(`เพิ่ม PDF ${file.name} (${doc.numPages} หน้า)`);
        }
      } catch (err) {
        console.error(err);
        dom.rmJoinError.textContent = 'ไม่สามารถเปิดไฟล์นี้ได้: ' + err.message;
        showToast(`เกิดข้อผิดพลาดขณะเปิด ${file.name}`);
      }
    }

    renderDeckList(true);
    renderDisplayCards(true);
    renderSlidePlaylist();
    refreshActiveViews();
  }

  async function deleteDeck(deckId) {
    const idx = state.decks.findIndex((d) => d.id === deckId);
    if (idx === -1) return;
    const removed = state.decks.splice(idx, 1)[0];

    const pdfDoc = pdfDocs.get(deckId);
    if (pdfDoc) { try { pdfDoc.destroy(); } catch (_) {} pdfDocs.delete(deckId); }
    const pptxDoc = pptxDocs.get(deckId);
    if (pptxDoc) { try { pptxDoc.destroy(); } catch (_) {} pptxDocs.delete(deckId); }
    clearRemoteCacheForDeck(deckId);
    await dbDeleteDeck(deckId);

    for (const key of Object.keys(state.strokes)) {
      if (key.startsWith(`${deckId}:`)) delete state.strokes[key];
    }
    for (const d of state.displays) {
      if (d.deckId === deckId) {
        d.deckId = null;
        d.page = 1;
        d.total = 0;
        d.zoom = 1;
        d.panX = 0;
        d.panY = 0;
        syncProjector(d);
      }
    }
    if (bc) bc.postMessage({ type: 'DECK_REMOVED', deckId });

    renderDeckList(true);
    renderDisplayCards(true);
    renderSlidePlaylist();
    refreshActiveViews();
    showToast(`ลบไฟล์ ${removed.name} แล้ว`);
  }

  function assignDeckToDisplay(display, deckId) {
    clearTimeout(wheelTimer);
    const deck = getDeckById(deckId);
    display.deckId = deck ? deck.id : null;
    display.page = 1;
    display.total = deck ? deck.pageCount : 0;
    display.zoom = 1;
    display.panX = 0;
    display.panY = 0;
    onDisplayChanged(display, { reRender: true, pushRemote: true, slideListChanged: true });
    renderDeckList(false);
    renderDisplayCards(false);
  }

  // ================= CRISP VECTOR RENDERING (MEMORY-SAFE) =================
  function cancelNextPreview() {
    clearTimeout(nextPreviewTimer);
    if (nextTask) { try { nextTask.cancel(); } catch (_) {} nextTask = null; }
  }

  async function renderPdfToCanvas({ doc, deckId, pageNum, canvas, overlayCanvas, scratchCanvas, wrap, zoom, panX, panY, surround, isFullscreen, genRef, taskRef, setRect, setOrig, drawOverlayFn, onDone }) {
    if (!doc || !wrap) {
      genRef.next();
      taskRef.cancel();
      const ctx = canvas.getContext('2d');
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      canvas.style.transform = '';
      canvas.style.transformOrigin = '';
      if (overlayCanvas) { overlayCanvas.style.transform = ''; overlayCanvas.style.transformOrigin = ''; }
      setRect(null);
      if (drawOverlayFn) drawOverlayFn();
      return;
    }

    const { w: stageW, h: stageH } = safeBoxSize(wrap);
    if (stageW < 10 || stageH < 10) return;

    const myGen = genRef.next();
    taskRef.cancel();

    try {
      const page = await doc.getPage(clamp(pageNum, 1, doc.numPages));
      if (myGen !== genRef.current()) return;

      const baseVp = page.getViewport({ scale: 1 });
      setOrig({ w: baseVp.width, h: baseVp.height });
      const rect = computeRect(stageW, stageH, baseVp.width, baseVp.height, zoom, panX, panY);
      const effDpr = computeEffDpr(stageW, stageH, isFullscreen);
      const bw = Math.max(1, Math.round(stageW * effDpr));
      const bh = Math.max(1, Math.round(stageH * effDpr));

      // Keep PDF.js internal rasterization <= 4096px (4K sharp, never freezes RAM/GPU)
      const rawScale = rect.fitScale * zoom * effDpr;
      const maxDim = Math.max(baseVp.width * rawScale, baseVp.height * rawScale);
      const safeScale = maxDim > MAX_PDF_VP_DIM ? rawScale * (MAX_PDF_VP_DIM / maxDim) : rawScale;
      const ratio = safeScale / rawScale;
      const invRatio = ratio < 0.999 ? (1 / ratio) : 1;
      const vp = page.getViewport({ scale: safeScale });

      if (scratchCanvas.width !== bw || scratchCanvas.height !== bh) {
        scratchCanvas.width = bw;
        scratchCanvas.height = bh;
      }
      const tctx = scratchCanvas.getContext('2d', { alpha: false });
      tctx.setTransform(1, 0, 0, 1, 0, 0);
      tctx.fillStyle = surround;
      tctx.fillRect(0, 0, bw, bh);

      const rx = Math.round(rect.left * effDpr);
      const ry = Math.round(rect.top * effDpr);
      const rw = Math.round(rect.drawW * effDpr);
      const rh = Math.round(rect.drawH * effDpr);
      tctx.fillStyle = '#ffffff';
      tctx.fillRect(rx, ry, rw, rh);

      tctx.save();
      tctx.beginPath();
      tctx.rect(rx, ry, rw, rh);
      tctx.clip();
      const task = page.render({
        canvasContext: tctx,
        viewport: vp,
        transform: [invRatio, 0, 0, invRatio, rx, ry]
      });
      taskRef.set(task);
      await task.promise;
      tctx.restore();

      if (myGen === genRef.current()) {
        if (canvas.width !== bw || canvas.height !== bh) {
          canvas.width = bw;
          canvas.height = bh;
        }
        const bctx = canvas.getContext('2d', { alpha: false });
        bctx.imageSmoothingEnabled = false;
        bctx.drawImage(scratchCanvas, 0, 0);
        canvas.style.transform = '';
        canvas.style.transformOrigin = '';
        if (overlayCanvas) {
          overlayCanvas.style.transform = '';
          overlayCanvas.style.transformOrigin = '';
        }
        setRect(rect);
        if (drawOverlayFn) drawOverlayFn();
        if (typeof onDone === 'function') onDone({ canvas, deckId, pageNum, zoom, rx, ry, rw, rh });
      }
    } catch (err) {
      if (err && err.name === 'RenderingCancelledException') return;
      console.error('[Render]', err);
    } finally {
      if (myGen === genRef.current()) taskRef.clear();
    }
  }

  function handleHostRenderedForRemote(info) {
    if (!info || Math.abs(info.zoom - 1) >= 0.01 || !state.remoteConns.size) return;
    const key = `${info.deckId}:${info.pageNum}`;
    let dataUrl = remotePreviewCache.get(key) || null;
    if (!dataUrl) {
      dataUrl = encodeCanvasToSafeJpeg(info.canvas, info.rx, info.ry, info.rw, info.rh);
      if (dataUrl) setRemotePreviewCache(key, dataUrl);
    }
    if (!dataUrl) return;

    for (const d of state.displays) {
      if (d.deckId === info.deckId && d.page === info.pageNum) {
        const fb = remoteFallbackTimers.get(d.id);
        if (fb) { clearTimeout(fb); remoteFallbackTimers.delete(d.id); }
        remoteRenderQueue.delete(d.id);
        sendRemotePayload(d, dataUrl, ++remotePreviewSeq, null);
      }
    }
    scheduleIdleRemotePrefetch();
  }

  function drawOverlayLayer(canvas, wrap, rect, display) {
    const { w: stageW, h: stageH } = safeBoxSize(wrap);
    if (stageW < 1 || stageH < 1) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const ow = Math.round(stageW * dpr);
    const oh = Math.round(stageH * dpr);
    if (canvas.width !== ow || canvas.height !== oh) { canvas.width = ow; canvas.height = oh; }

    const ctx = canvas.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, ow, oh);
    if (!display || !display.deckId || !rect) return;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.save();
    ctx.beginPath();
    ctx.rect(rect.left, rect.top, rect.drawW, rect.drawH);
    ctx.clip();

    const list = state.strokes[strokeKey(display)] || [];
    for (const st of list) {
      if (!st.points || st.points.length < 2) continue;
      ctx.beginPath();
      ctx.strokeStyle = st.color || '#ef4444';
      ctx.lineWidth = Math.max(1.5, (st.width || 0.004) * rect.drawW);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      st.points.forEach((pt, idx) => {
        const x = rect.left + pt.x * rect.drawW;
        const y = rect.top + pt.y * rect.drawH;
        if (idx === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      });
      ctx.stroke();
    }
    ctx.restore();

    const laser = state.laser[display.id];
    if (laser && laser.active) {
      const lx = rect.left + laser.x * rect.drawW;
      const ly = rect.top + laser.y * rect.drawH;
      const grad = ctx.createRadialGradient(lx, ly, 1, lx, ly, 12);
      grad.addColorStop(0, 'rgba(255,255,255,0.96)');
      grad.addColorStop(0.28, 'rgba(239,68,68,0.95)');
      grad.addColorStop(0.6, 'rgba(239,68,68,0.35)');
      grad.addColorStop(1, 'rgba(239,68,68,0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(lx, ly, 12, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function positionPptxLayer(layerEl, rect) {
    if (!layerEl || !rect) return;
    layerEl.style.left = `${rect.left}px`;
    layerEl.style.top = `${rect.top}px`;
    layerEl.style.width = `${rect.drawW}px`;
    layerEl.style.height = `${rect.drawH}px`;
    layerEl.style.transformOrigin = '';
    layerEl.style.transform = '';
  }

  function clearPptxLayer(layerEl, isFs) {
    if (!layerEl) return;
    layerEl.classList.add('hidden');
    layerEl.innerHTML = '';
    if (isFs) { fsPptxMedia = { videos: [], audios: [], mediaEls: [] }; lastFsPptxKey = ''; }
    else { stagePptxMedia = { videos: [], audios: [], mediaEls: [] }; lastStagePptxKey = ''; }
  }

  function getActivePptxMedia() {
    return !dom.fsModal.classList.contains('hidden') ? fsPptxMedia : stagePptxMedia;
  }

  function getActivePptxSlideInfo(d) {
    if (!d || !d.deckId) return null;
    const deck = getDeckById(d.deckId);
    if (!deck || deck.type !== 'pptx') return null;
    const doc = pptxDocs.get(deck.id);
    if (!doc) return null;
    return doc.getSlide(d.page);
  }

  function updateMediaBarUi(d) {
    const slide = getActivePptxSlideInfo(d);
    const media = getActivePptxMedia();
    const hasMedia = Boolean(media.mediaEls && media.mediaEls.length > 0);
    const hasAnim = Boolean(slide && (slide.hasAnim || slide.hasGif));
    const showBar = Boolean(slide && (hasMedia || hasAnim));

    dom.pptxMediaBar.classList.toggle('hidden', !showBar);
    dom.btnReplayAnim.classList.toggle('hidden', !hasAnim);
    dom.btnMediaToggle.classList.toggle('hidden', !hasMedia);
    dom.btnMediaMute.classList.toggle('hidden', !hasMedia);

    dom.fsMediaGroup.classList.toggle('hidden', !showBar);
    dom.fsReplayAnim.classList.toggle('hidden', !hasAnim);
    dom.fsMediaToggle.classList.toggle('hidden', !hasMedia);
    dom.fsMediaMute.classList.toggle('hidden', !hasMedia);

    if (dom.stageMediaBadge) {
      if (!slide) {
        dom.stageMediaBadge.classList.add('hidden');
      } else if (slide.hasVideo) {
        dom.stageMediaBadge.textContent = 'วิดีโอ';
        dom.stageMediaBadge.classList.remove('hidden');
      } else if (slide.hasGif) {
        dom.stageMediaBadge.textContent = 'GIF';
        dom.stageMediaBadge.classList.remove('hidden');
      } else if (slide.hasAnim) {
        dom.stageMediaBadge.textContent = 'แอนิเมชัน';
        dom.stageMediaBadge.classList.remove('hidden');
      } else {
        dom.stageMediaBadge.classList.add('hidden');
      }
    }

    if (hasMedia) {
      const playing = media.mediaEls.some((m) => !m.paused && !m.ended);
      const muted = media.mediaEls.every((m) => m.muted);
      const toggleLabel = playing ? '⏸ หยุด' : '▶ วิดีโอ';
      const muteLabel = muted ? 'ปิดเสียง' : 'เสียงเปิด';
      dom.btnMediaToggle.textContent = toggleLabel;
      dom.btnMediaMute.textContent = muteLabel;
      dom.fsMediaToggle.textContent = toggleLabel;
      dom.fsMediaMute.textContent = muteLabel;
    }
  }

  function executeMediaAction(display, action, extra = {}) {
    if (!display) return;
    if (action === 'REPLAY') {
      if (display.id === state.activeDisplayId && !state.remoteActive) {
        if (!dom.fsModal.classList.contains('hidden')) { lastFsPptxKey = ''; renderFullscreenStage(true); }
        else { lastStagePptxKey = ''; renderMainStage(true); }
      }
      sendMediaCmdToProjector(display.id, 'REPLAY');
      return;
    }
    const isActiveLocal = display.id === state.activeDisplayId && !state.remoteActive;
    if (isActiveLocal) {
      const els = getActivePptxMedia().mediaEls || [];
      if (action === 'PLAY') els.forEach((m) => m.play?.().catch(() => {}));
      else if (action === 'PAUSE') els.forEach((m) => m.pause?.());
      else if (action === 'TOGGLE') {
        const anyPlaying = els.some((m) => !m.paused && !m.ended);
        els.forEach((m) => { if (anyPlaying) m.pause?.(); else m.play?.().catch(() => {}); });
      } else if (action === 'MUTE') {
        const nextMute = typeof extra.muted === 'boolean' ? extra.muted : !els.every((m) => m.muted);
        els.forEach((m) => { m.muted = nextMute; });
      }
      updateMediaBarUi(display);
    }
    sendMediaCmdToProjector(display.id, action, extra);
  }

  function getDeckDocEntry(deck) {
    if (!deck) return null;
    if (deck.type === 'pptx') {
      const doc = pptxDocs.get(deck.id);
      return doc ? { kind: 'pptx', doc } : null;
    }
    const doc = pdfDocs.get(deck.id);
    return doc ? { kind: 'pdf', doc } : null;
  }

  function scheduleNextPreview(d, entry) {
    cancelNextPreview();
    const total = entry ? entry.doc.numPages : 0;
    if (!entry || d.page >= total) {
      dom.nextPreviewLabel.textContent = entry ? 'หน้าสุดท้าย' : '—';
      const ctx = dom.nextPreviewCanvas.getContext('2d');
      ctx.clearRect(0, 0, dom.nextPreviewCanvas.width, dom.nextPreviewCanvas.height);
      return;
    }
    dom.nextPreviewLabel.textContent = `หน้า ${d.page + 1}`;
    const targetDeckId = d.deckId;
    const targetPage = d.page;
    nextPreviewTimer = setTimeout(() => {
      const cur = getActiveDisplay();
      if (!cur || cur.deckId !== targetDeckId || cur.page !== targetPage) return;
      if (isHighPriorityBusy()) {
        nextPreviewTimer = setTimeout(() => {
          const latest = getActiveDisplay();
          if (!latest || latest.deckId !== targetDeckId || latest.page !== targetPage) return;
          renderNextPreview(latest, entry);
        }, 320);
        return;
      }
      renderNextPreview(cur, entry);
    }, 260);
  }

  function updateStageHeaderAndButtons(d) {
    const deck = getDeckById(d.deckId);
    dom.stageDisplayLabel.textContent = d.label;
    dom.stageDeckLabel.textContent = deck ? deck.name : 'ยังไม่ได้เลือกไฟล์';
    dom.stageLockBadge.classList.toggle('hidden', !d.locked);
    dom.stageBlackBadge.classList.toggle('hidden', !d.black);
    dom.stageWhiteBadge.classList.toggle('hidden', !d.white);
    dom.emptyStage.classList.toggle('hidden', !!deck);
    dom.pageCounter.textContent = deck ? `${d.page} / ${deck.pageCount}` : '0 / 0';
    dom.btnZoomReset.textContent = `${Math.round(d.zoom * 100)}%`;
    dom.btnLock.classList.toggle('is-active', d.locked);
    dom.btnBlack.classList.toggle('is-active', d.black);
    dom.btnWhite.classList.toggle('is-active', d.white);
    dom.btnLaser.classList.toggle('is-active', state.tool === 'laser');
    dom.btnPen.classList.toggle('is-active', state.tool === 'pen');
    dom.stageWrap.classList.toggle('can-pan', state.tool === 'none' && d.zoom > 1.001);
    dom.stageWrap.classList.toggle('tool-pen', state.tool === 'pen');
    dom.stageWrap.classList.toggle('tool-laser', state.tool === 'laser');
    dom.fsWrap.classList.toggle('can-pan', state.tool !== 'laser' && d.zoom > 1.001);
    dom.fsWrap.classList.toggle('tool-laser', state.tool === 'laser');
    dom.noteInput.value = deck ? (state.notes[strokeKey(d)] || '') : '';
    if (dom.noteTargetLabel) {
      dom.noteTargetLabel.textContent = deck ? `${d.label} · หน้า ${d.page}/${deck.pageCount}` : d.label;
    }
    updateMediaBarUi(d);
  }

  function renderPptxStage({ d, deck, pptxDoc, canvas, layerEl, overlayCanvas, wrap, surround, isFullscreen, setRect, setOrig, drawOverlayFn, forceReplay }) {
    const { w: stageW, h: stageH } = safeBoxSize(wrap);
    if (stageW < 10 || stageH < 10) return;

    const slide = pptxDoc.getSlide(d.page);
    if (!slide) return;

    // Clear PDF canvas softly with surround background
    const ctx = canvas.getContext('2d');
    if (canvas.width !== 2 || canvas.height !== 2) { canvas.width = 2; canvas.height = 2; }
    ctx.fillStyle = surround;
    ctx.fillRect(0, 0, 2, 2);
    canvas.style.transform = '';

    setOrig({ w: slide.width, h: slide.height });
    const rect = computeRect(stageW, stageH, slide.width, slide.height, d.zoom, d.panX, d.panY);
    positionPptxLayer(layerEl, rect);
    layerEl.classList.remove('hidden');
    if (overlayCanvas) { overlayCanvas.style.transform = ''; overlayCanvas.style.transformOrigin = ''; }

    const prevKey = isFullscreen ? lastFsPptxKey : lastStagePptxKey;
    const sizeKey = `${d.deckId}:${slide.num}:${Math.round(rect.drawW)}x${Math.round(rect.drawH)}`;
    const isNewSlide = Boolean(forceReplay || !prevKey.startsWith(`${d.deckId}:${slide.num}:`));
    if (forceReplay || sizeKey !== prevKey) {
      const media = window.SlideDeckPptx.renderSlideDom(slide, layerEl, {
        playAnimations: isNewSlide,
        playTransition: isNewSlide,
        interactiveMedia: true,
        mutedDefault: false,
        onMediaEvent: () => updateMediaBarUi(d)
      });
      if (isFullscreen) { fsPptxMedia = media; lastFsPptxKey = sizeKey; }
      else { stagePptxMedia = media; lastStagePptxKey = sizeKey; }
    }

    setRect(rect);
    if (drawOverlayFn) drawOverlayFn();
    updateMediaBarUi(d);

    // Push snapshot preview to connected remotes cleanly
    if (Math.abs(d.zoom - 1) < 0.01 && state.remoteConns.size > 0) {
      const key = `${d.deckId}:${d.page}`;
      let dataUrl = remotePreviewCache.get(key) || null;
      if (!dataUrl && !remoteRenderBusy) {
        window.SlideDeckPptx.renderSlideToCanvas(slide, remoteEncCanvas, 680, Math.round(680 * (slide.height / slide.width)), STAGE_SURROUND);
        dataUrl = encodeCanvasToSafeJpeg(remoteEncCanvas, 0, 0, remoteEncCanvas.width, remoteEncCanvas.height);
        if (dataUrl) setRemotePreviewCache(key, dataUrl);
      }
      if (dataUrl) {
        for (const disp of state.displays) {
          if (disp.deckId === d.deckId && disp.page === d.page) {
            const fb = remoteFallbackTimers.get(disp.id);
            if (fb) { clearTimeout(fb); remoteFallbackTimers.delete(disp.id); }
            remoteRenderQueue.delete(disp.id);
            sendRemotePayload(disp, dataUrl, ++remotePreviewSeq, null);
          }
        }
        scheduleIdleRemotePrefetch();
      } else {
        queueRemoteRender(d.id, ++remotePreviewSeq, null);
      }
    }
  }

  function renderMainStage(forceReplay = false) {
    if (state.remoteActive) return;
    cancelNextPreview();
    const d = getActiveDisplay();
    const deck = getDeckById(d.deckId);
    const entry = getDeckDocEntry(deck);
    updateStageHeaderAndButtons(d);

    if (!dom.fsModal.classList.contains('hidden')) {
      renderFullscreenStage(forceReplay);
      scheduleNextPreview(d, entry);
      return;
    }

    lastStageSize = safeBoxSize(dom.stageWrap);

    if (entry && entry.kind === 'pptx') {
      if (stageTask) { try { stageTask.cancel(); } catch (_) {} stageTask = null; }
      renderPptxStage({
        d, deck, pptxDoc: entry.doc,
        canvas: dom.baseCanvas, layerEl: dom.pptxLayer, overlayCanvas: dom.overlayCanvas,
        wrap: dom.stageWrap, surround: STAGE_SURROUND, isFullscreen: false,
        setRect: (r) => { stageRect = r; if (r) { d.panX = r.panX; d.panY = r.panY; } },
        setOrig: (o) => { stageOrig = o; },
        drawOverlayFn: () => drawOverlayLayer(dom.overlayCanvas, dom.stageWrap, stageRect, d),
        forceReplay
      });
      scheduleNextPreview(d, entry);
      return;
    }

    clearPptxLayer(dom.pptxLayer, false);
    renderPdfToCanvas({
      doc: entry ? entry.doc : null,
      deckId: d.deckId,
      pageNum: d.page,
      canvas: dom.baseCanvas,
      overlayCanvas: dom.overlayCanvas,
      scratchCanvas: stageScratchCanvas,
      wrap: dom.stageWrap,
      zoom: d.zoom,
      panX: d.panX,
      panY: d.panY,
      surround: STAGE_SURROUND,
      isFullscreen: false,
      genRef: { next: () => ++stageGen, current: () => stageGen },
      taskRef: {
        cancel: () => { if (stageTask) { try { stageTask.cancel(); } catch (_) {} stageTask = null; } },
        set: (t) => { stageTask = t; },
        clear: () => { stageTask = null; }
      },
      setRect: (r) => {
        stageRect = r;
        if (r) { d.panX = r.panX; d.panY = r.panY; }
      },
      setOrig: (o) => { stageOrig = o; },
      drawOverlayFn: () => drawOverlayLayer(dom.overlayCanvas, dom.stageWrap, stageRect, d),
      onDone: handleHostRenderedForRemote
    });

    scheduleNextPreview(d, entry);
  }

  function renderFullscreenStage(forceReplay = false) {
    if (state.remoteActive) return;
    cancelNextPreview();
    const d = getActiveDisplay();
    const deck = getDeckById(d.deckId);
    const entry = getDeckDocEntry(deck);
    dom.fsPageInfo.textContent = deck ? `${d.page} / ${deck.pageCount}` : '0 / 0';
    dom.fsZoomReset.textContent = `${Math.round(d.zoom * 100)}%`;
    dom.fsLock.classList.toggle('is-active', d.locked);
    dom.fsBlack.classList.toggle('is-active', d.black);
    dom.fsWhite.classList.toggle('is-active', d.white);
    dom.fsVeil.classList.toggle('hidden', !d.black && !d.white);
    dom.fsVeil.classList.toggle('veil-black', d.black);
    dom.fsVeil.classList.toggle('veil-white', d.white && !d.black);

    lastFsSize = safeBoxSize(dom.fsWrap);

    if (entry && entry.kind === 'pptx') {
      if (fsTask) { try { fsTask.cancel(); } catch (_) {} fsTask = null; }
      renderPptxStage({
        d, deck, pptxDoc: entry.doc,
        canvas: dom.fsBaseCanvas, layerEl: dom.fsPptxLayer, overlayCanvas: dom.fsOverlayCanvas,
        wrap: dom.fsWrap, surround: FS_SURROUND, isFullscreen: true,
        setRect: (r) => { fsRect = r; if (r) { d.panX = r.panX; d.panY = r.panY; } },
        setOrig: (o) => { fsOrig = o; },
        drawOverlayFn: () => drawOverlayLayer(dom.fsOverlayCanvas, dom.fsWrap, fsRect, d),
        forceReplay
      });
      return;
    }

    clearPptxLayer(dom.fsPptxLayer, true);
    renderPdfToCanvas({
      doc: entry ? entry.doc : null,
      deckId: d.deckId,
      pageNum: d.page,
      canvas: dom.fsBaseCanvas,
      overlayCanvas: dom.fsOverlayCanvas,
      scratchCanvas: fsScratchCanvas,
      wrap: dom.fsWrap,
      zoom: d.zoom,
      panX: d.panX,
      panY: d.panY,
      surround: FS_SURROUND,
      isFullscreen: true,
      genRef: { next: () => ++fsGen, current: () => fsGen },
      taskRef: {
        cancel: () => { if (fsTask) { try { fsTask.cancel(); } catch (_) {} fsTask = null; } },
        set: (t) => { fsTask = t; },
        clear: () => { fsTask = null; }
      },
      setRect: (r) => {
        fsRect = r;
        if (r) { d.panX = r.panX; d.panY = r.panY; }
      },
      setOrig: (o) => { fsOrig = o; },
      drawOverlayFn: () => drawOverlayLayer(dom.fsOverlayCanvas, dom.fsWrap, fsRect, d),
      onDone: handleHostRenderedForRemote
    });
  }

  async function renderNextPreview(d, entry) {
    const canvas = dom.nextPreviewCanvas;
    const ctx = canvas.getContext('2d');
    const nextGenId = ++nextGen;
    if (nextTask) { try { nextTask.cancel(); } catch (_) {} nextTask = null; }
    if (!entry || d.page >= entry.doc.numPages) {
      dom.nextPreviewLabel.textContent = entry ? 'หน้าสุดท้าย' : '—';
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      return;
    }
    dom.nextPreviewLabel.textContent = `หน้า ${d.page + 1}`;
    const w = 320;
    const h = 180;
    if (entry.kind === 'pptx') {
      const slide = entry.doc.getSlide(d.page + 1);
      window.SlideDeckPptx.renderSlideToCanvas(slide, canvas, w, h, STAGE_SURROUND);
      return;
    }
    try {
      const page = await entry.doc.getPage(d.page + 1);
      if (nextGenId !== nextGen) return;
      const vp0 = page.getViewport({ scale: 1 });
      const scale = Math.min(w / vp0.width, h / vp0.height);
      const vp = page.getViewport({ scale });
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
      ctx.fillStyle = STAGE_SURROUND;
      ctx.fillRect(0, 0, w, h);
      const tx = Math.round((w - vp.width) / 2);
      const ty = Math.round((h - vp.height) / 2);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(tx, ty, Math.round(vp.width), Math.round(vp.height));
      const task = page.render({ canvasContext: ctx, viewport: vp, transform: [1, 0, 0, 1, tx, ty] });
      nextTask = task;
      await task.promise;
    } catch (_) {} finally {
      if (nextGenId === nextGen) nextTask = null;
    }
  }

  function enqueueThumb(canvas, entry, pageNum, maxWidth = 110) {
    thumbQueue.push({ canvas, entry, pageNum, maxWidth });
    if (!thumbRunning) pumpThumbs();
  }

  async function pumpThumbs() {
    thumbRunning = true;
    while (thumbQueue.length > 0) {
      if (isHighPriorityBusy()) {
        await new Promise((r) => setTimeout(r, 180));
        continue;
      }
      const job = thumbQueue.shift();
      if (!job.canvas.isConnected || !job.entry) continue;
      try {
        if (job.entry.kind === 'pptx') {
          const slide = job.entry.doc.getSlide(job.pageNum);
          if (slide) {
            const th = Math.max(1, Math.round(job.maxWidth * (slide.height / slide.width)));
            window.SlideDeckPptx.renderSlideToCanvas(slide, job.canvas, job.maxWidth, th, '#ffffff');
          }
        } else {
          const page = await job.entry.doc.getPage(job.pageNum);
          if (!job.canvas.isConnected) continue;
          const vp0 = page.getViewport({ scale: 1 });
          const scale = job.maxWidth / Math.max(1, vp0.width);
          const vp = page.getViewport({ scale });
          job.canvas.width = Math.max(1, Math.round(vp.width));
          job.canvas.height = Math.max(1, Math.round(vp.height));
          const ctx = job.canvas.getContext('2d', { alpha: false });
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, job.canvas.width, job.canvas.height);
          await page.render({ canvasContext: ctx, viewport: vp }).promise;
        }
      } catch (_) {}
      await new Promise((r) => setTimeout(r, 35));
    }
    thumbRunning = false;
  }

  // ================= IN-PLACE UI LISTS =================
  function renderDeckList(forceRebuild = false) {
    dom.deckCount.textContent = String(state.decks.length);
    const ad = getActiveDisplay();

    if (!state.decks.length) {
      deckItemEls.clear();
      dom.deckList.innerHTML = '<div class="muted-empty">ยังไม่มีไฟล์ — กด “+ เพิ่มไฟล์ PDF / PPTX” หรือลากไฟล์มาวาง</div>';
      return;
    }

    if (!forceRebuild && deckItemEls.size === state.decks.length) {
      for (const deck of state.decks) {
        const el = deckItemEls.get(deck.id);
        if (el) el.classList.toggle('active', ad.deckId === deck.id);
      }
      return;
    }

    deckItemEls.clear();
    dom.deckList.innerHTML = '';
    state.decks.forEach((deck) => {
      const isPptx = deck.type === 'pptx';
      const item = document.createElement('div');
      item.className = `deck-item${ad.deckId === deck.id ? ' active' : ''}`;
      item.innerHTML = `
        <div class="deck-item-info">
          <div class="deck-item-name" title="${escapeHtml(deck.name)}">${escapeHtml(deck.name)}</div>
          <div class="deck-item-meta">
            <span class="type-tag${isPptx ? ' pptx' : ''}">${isPptx ? 'PPTX' : 'PDF'}</span>
            <span>${deck.pageCount} ${isPptx ? 'สไลด์' : 'หน้า'}</span>
          </div>
        </div>
        <button class="btn-danger-icon" type="button" title="ลบไฟล์นี้">✕</button>
      `;
      item.addEventListener('click', (e) => {
        if (e.target.closest('.btn-danger-icon')) { deleteDeck(deck.id); return; }
        assignDeckToDisplay(getActiveDisplay(), deck.id);
      });
      deckItemEls.set(deck.id, item);
      dom.deckList.appendChild(item);
    });
  }

  function renderSlidePlaylist() {
    const d = getActiveDisplay();
    const deck = getDeckById(d.deckId);
    dom.slideListTitle.textContent = deck ? `สไลด์ (${deck.pageCount} หน้า)` : 'รายการสไลด์';

    if (!deck) {
      if (slideThumbObserver) { slideThumbObserver.disconnect(); slideThumbObserver = null; }
      dom.slideList.dataset.deckId = '';
      dom.slideList.innerHTML = '<div class="muted-empty">เลือกไฟล์ PDF / PPTX เพื่อดูรายการหน้า</div>';
      return;
    }
    const entry = getDeckDocEntry(deck);
    if (!entry) return;

    if (dom.slideList.dataset.deckId === deck.id && dom.slideList.children.length === deck.pageCount) {
      Array.from(dom.slideList.children).forEach((el, idx) => {
        el.classList.toggle('active', idx + 1 === d.page);
      });
      return;
    }

    thumbQueue = [];
    if (slideThumbObserver) { slideThumbObserver.disconnect(); slideThumbObserver = null; }
    dom.slideList.dataset.deckId = deck.id;
    dom.slideList.innerHTML = '';

    if ('IntersectionObserver' in window) {
      slideThumbObserver = new IntersectionObserver((entries) => {
        entries.forEach((ent) => {
          if (!ent.isIntersecting) return;
          const row = ent.target;
          if (row.dataset.thumbQueued === '1') return;
          row.dataset.thumbQueued = '1';
          slideThumbObserver.unobserve(row);
          const canvas = row.querySelector('canvas');
          const pNum = Number(row.dataset.page);
          if (canvas && pNum >= 1) enqueueThumb(canvas, entry, pNum, 120);
        });
      }, { root: dom.slideList, rootMargin: '160px 0px' });
    }

    const frag = document.createDocumentFragment();
    for (let p = 1; p <= deck.pageCount; p++) {
      const row = document.createElement('div');
      row.className = `slide-item${p === d.page ? ' active' : ''}`;
      row.dataset.page = String(p);
      let badgeHtml = '';
      if (entry.kind === 'pptx') {
        const sl = entry.doc.getSlide(p);
        if (sl?.hasVideo) badgeHtml = '<span class="slide-media-badge">วิดีโอ</span>';
        else if (sl?.hasGif) badgeHtml = '<span class="slide-media-badge">GIF</span>';
        else if (sl?.hasAnim) badgeHtml = '<span class="slide-media-badge">ANIM</span>';
      }
      row.innerHTML = `
        <div class="slide-thumb"><canvas></canvas></div>
        <div>
          <div class="slide-item-title-row">
            <span class="slide-item-title">หน้า ${p}</span>
            ${badgeHtml}
          </div>
          <div class="slide-item-sub">${escapeHtml(deck.name)}</div>
        </div>
      `;
      row.addEventListener('click', () => {
        const cur = getActiveDisplay();
        if (cur.locked) { showToast(`${cur.label} ถูกปักหมุดค้างอยู่`); return; }
        clearTimeout(wheelTimer);
        cur.page = p;
        cur.zoom = 1;
        cur.panX = 0;
        cur.panY = 0;
        onDisplayChanged(cur, { reRender: true, pushRemote: true, slideListChanged: true });
      });
      frag.appendChild(row);
    }
    dom.slideList.appendChild(frag);
    Array.from(dom.slideList.children).forEach((row, idx) => {
      if (slideThumbObserver) slideThumbObserver.observe(row);
      else if (idx < 10) enqueueThumb(row.querySelector('canvas'), entry, idx + 1, 120);
    });
  }

  function renderDisplayCards(forceRebuild = false) {
    const deckSig = state.decks.map((dk) => `${dk.id}:${dk.name}`).join('|');
    const screenSig = state.screens.map((sc, i) => `${i}:${sc.label}:${sc.width}x${sc.height}`).join('|');
    const needRebuild = forceRebuild ||
      displayCardEls.size !== state.displays.length ||
      deckSig !== cardsDeckSignature ||
      screenSig !== cardsScreenSignature;

    if (!needRebuild) {
      state.displays.forEach((d) => {
        const ref = displayCardEls.get(d.id);
        if (!ref) return;
        const deck = getDeckById(d.deckId);
        const online = onlineProjectors.has(d.id) || (popWins.get(d.id) && !popWins.get(d.id).closed);
        ref.card.classList.toggle('active', d.id === state.activeDisplayId);
        ref.dot.classList.toggle('online', Boolean(online));
        ref.lockBtn.classList.toggle('is-active', d.locked);
        ref.lockBtn.textContent = d.locked ? 'ปลดหมุด' : 'ปักหมุด';
        if (ref.deckSel.value !== (d.deckId || '')) ref.deckSel.value = d.deckId || '';
        if (ref.screenSel && ref.screenSel.value !== String(d.screenIndex)) ref.screenSel.value = String(d.screenIndex);
        ref.metaText.textContent = deck ? `หน้า ${d.page} / ${deck.pageCount} · ${Math.round(d.zoom * 100)}%` : 'ไม่มีไฟล์';
      });
      return;
    }

    cardsDeckSignature = deckSig;
    cardsScreenSignature = screenSig;
    displayCardEls.clear();
    dom.displayCards.innerHTML = '';

    const deckOptions = [
      '<option value="">— ยังไม่เลือกไฟล์ —</option>',
      ...state.decks.map((dk) => `<option value="${dk.id}">${escapeHtml(dk.name)}</option>`)
    ].join('');

    const screenOptions = state.screens.length > 0
      ? ['<option value="">ตำแหน่งอัตโนมัติ</option>', ...state.screens.map((sc, i) => `<option value="${i}">${escapeHtml(sc.label || `จอที่ ${i + 1}`)} (${sc.width}×${sc.height})</option>`)].join('')
      : '';

    state.displays.forEach((d) => {
      const deck = getDeckById(d.deckId);
      const online = onlineProjectors.has(d.id) || (popWins.get(d.id) && !popWins.get(d.id).closed);
      const card = document.createElement('div');
      card.className = `display-card${d.id === state.activeDisplayId ? ' active' : ''}`;
      card.innerHTML = `
        <div class="dc-head">
          <div class="dc-title"><span class="dc-dot${online ? ' online' : ''}"></span>${escapeHtml(d.label)}</div>
          <div class="dc-controls">
            <button class="btn btn-xs btn-warn-toggle dc-lock${d.locked ? ' is-active' : ''}" type="button">${d.locked ? 'ปลดหมุด' : 'ปักหมุด'}</button>
            <button class="btn btn-xs btn-primary dc-pop" type="button">↗ แยกจอ</button>
          </div>
        </div>
        <select class="select dc-deck">${deckOptions}</select>
        ${screenOptions ? `<select class="select dc-screen">${screenOptions}</select>` : ''}
        <div class="dc-meta">
          <span class="dc-meta-text">${deck ? `หน้า ${d.page} / ${deck.pageCount} · ${Math.round(d.zoom * 100)}%` : 'ไม่มีไฟล์'}</span>
          <div class="tool-group">
            <button class="btn btn-xs dc-prev" type="button">◀</button>
            <button class="btn btn-xs dc-next" type="button">▶</button>
          </div>
        </div>
      `;

      const deckSel = card.querySelector('.dc-deck');
      const screenSel = card.querySelector('.dc-screen');
      const lockBtn = card.querySelector('.dc-lock');
      const popBtn = card.querySelector('.dc-pop');
      const prevBtn = card.querySelector('.dc-prev');
      const nextBtn = card.querySelector('.dc-next');
      const dot = card.querySelector('.dc-dot');
      const metaText = card.querySelector('.dc-meta-text');

      deckSel.value = d.deckId || '';
      if (screenSel) screenSel.value = String(d.screenIndex);

      card.addEventListener('click', (e) => {
        if (e.target.closest('button, select')) return;
        state.activeDisplayId = d.id;
        renderDisplayCards(false);
        renderDeckList(false);
        renderSlidePlaylist();
        renderMainStage();
      });
      deckSel.addEventListener('change', (e) => assignDeckToDisplay(d, e.target.value));
      if (screenSel) screenSel.addEventListener('change', (e) => { d.screenIndex = e.target.value; });
      lockBtn.addEventListener('click', () => {
        d.locked = !d.locked;
        onDisplayChanged(d, { reRender: false, pushRemote: true, slideListChanged: false });
      });
      popBtn.addEventListener('click', () => openProjector(d));
      prevBtn.addEventListener('click', () => stepDisplay(d, -1));
      nextBtn.addEventListener('click', () => stepDisplay(d, 1));

      displayCardEls.set(d.id, { card, dot, lockBtn, deckSel, screenSel, metaText });
      dom.displayCards.appendChild(card);
    });
  }

  // ================= DISPLAY ACTIONS =================
  function onDisplayChanged(d, opts = {}) {
    const { reRender = true, pushRemote = false, slideListChanged = false } = opts;
    syncProjector(d);
    renderDisplayCards(false);
    if (d.id === state.activeDisplayId) {
      if (reRender) {
        renderMainStage();
      } else {
        updateStageHeaderAndButtons(d);
        if (!dom.fsModal.classList.contains('hidden')) {
          dom.fsLock.classList.toggle('is-active', d.locked);
          dom.fsBlack.classList.toggle('is-active', d.black);
          dom.fsWhite.classList.toggle('is-active', d.white);
          dom.fsVeil.classList.toggle('hidden', !d.black && !d.white);
          dom.fsVeil.classList.toggle('veil-black', d.black);
          dom.fsVeil.classList.toggle('veil-white', d.white && !d.black);
        }
      }
      if (slideListChanged) renderSlidePlaylist();
    }
    if (pushRemote && state.remoteConns.size > 0) {
      pushRemoteUpdateImmediate(d.id, slideListChanged);
    }
  }

  function refreshActiveViews() {
    renderMainStage();
    state.displays.forEach((d) => syncProjector(d));
    pushAllDisplaysToRemote(true, null);
  }

  function stepDisplay(d, delta) {
    clearTimeout(wheelTimer);
    const deck = getDeckById(d.deckId);
    if (!deck) return;
    if (d.locked) {
      showToast(`${d.label} ถูกปักหมุดค้างอยู่ — กดปลดหมุดก่อนเลื่อน`);
      return;
    }
    const next = clamp(d.page + delta, 1, deck.pageCount);
    if (next === d.page) return;
    d.page = next;
    d.zoom = 1;
    d.panX = 0;
    d.panY = 0;
    onDisplayChanged(d, { reRender: true, pushRemote: true, slideListChanged: true });
  }

  function setZoomAt(d, newZoom, focusClientX, focusClientY, wrapEl, baseEl, overlayEl, rectObj, origObj, immediate = false) {
    const z = Math.abs(newZoom - 1) < 0.02 ? 1 : clamp(newZoom, 1, 4);
    if (!d.deckId || !rectObj || !wrapEl) {
      d.zoom = z;
      d.panX = 0;
      d.panY = 0;
      onDisplayChanged(d, { reRender: true, pushRemote: true, slideListChanged: false });
      return;
    }

    const { w: stageW, h: stageH } = safeBoxSize(wrapEl);
    let nx = 0.5;
    let ny = 0.5;
    const box = wrapEl.getBoundingClientRect();
    if (typeof focusClientX === 'number' && typeof focusClientY === 'number') {
      nx = clamp((focusClientX - box.left - rectObj.left) / Math.max(1, rectObj.drawW), 0, 1);
      ny = clamp((focusClientY - box.top - rectObj.top) / Math.max(1, rectObj.drawH), 0, 1);
    }

    const fitScale = Math.min(stageW / origObj.w, stageH / origObj.h);
    const fitW = origObj.w * fitScale;
    const fitH = origObj.h * fitScale;
    const newDrawW = fitW * z;
    const newDrawH = fitH * z;
    const maxPan = Math.max(0, (z - 1) / 2);

    let panX = 0;
    let panY = 0;
    if (z > 1.001) {
      const lx = typeof focusClientX === 'number' ? focusClientX - box.left : stageW / 2;
      const ly = typeof focusClientY === 'number' ? focusClientY - box.top : stageH / 2;
      panX = clamp(((lx - nx * newDrawW) - (stageW - newDrawW) / 2) / Math.max(1, fitW), -maxPan, maxPan);
      panY = clamp(((ly - ny * newDrawH) - (stageH - newDrawH) / 2) / Math.max(1, fitH), -maxPan, maxPan);
    }

    d.zoom = z;
    d.panX = panX;
    d.panY = panY;
    dom.btnZoomReset.textContent = `${Math.round(z * 100)}%`;
    dom.fsZoomReset.textContent = `${Math.round(z * 100)}%`;

    clearTimeout(wheelTimer);
    if (immediate) {
      onDisplayChanged(d, { reRender: true, pushRemote: true, slideListChanged: false });
      return;
    }

    // Smooth 60fps GPU preview while wheel-scrolling, crisp re-render 150ms after stop
    if (baseEl && rectObj.drawW > 0) {
      const preview = computeRect(stageW, stageH, origObj.w, origObj.h, z, panX, panY);
      const s = preview.drawW / rectObj.drawW;
      const tx = preview.left - rectObj.left * s;
      const ty = preview.top - rectObj.top * s;
      const xform = `translate3d(${tx}px, ${ty}px, 0) scale(${s})`;
      baseEl.style.transformOrigin = '0 0';
      baseEl.style.transform = xform;
      const pptxEl = wrapEl === dom.fsWrap ? dom.fsPptxLayer : dom.pptxLayer;
      if (pptxEl && !pptxEl.classList.contains('hidden')) {
        pptxEl.style.transformOrigin = '0 0';
        pptxEl.style.transform = xform;
      }
      if (overlayEl) {
        overlayEl.style.transformOrigin = '0 0';
        overlayEl.style.transform = xform;
      }
    }

    const targetDeckId = d.deckId;
    const targetPage = d.page;
    wheelTimer = setTimeout(() => {
      if (d.deckId === targetDeckId && d.page === targetPage) {
        onDisplayChanged(d, { reRender: true, pushRemote: true, slideListChanged: false });
      }
    }, 150);
  }

  function openProjector(d) {
    let features = 'popup=yes,width=1280,height=720,left=80,top=80';
    if (d.screenIndex !== '' && state.screens[Number(d.screenIndex)]) {
      const sc = state.screens[Number(d.screenIndex)];
      features = `popup=yes,left=${sc.availLeft},top=${sc.availTop},width=${sc.availWidth},height=${sc.availHeight}`;
    }
    const url = `./projector.html?display=${encodeURIComponent(d.id)}`;
    const win = window.open(url, `slidedeck_proj_${d.id}`, features);
    if (!win) { showToast('เบราว์เซอร์บล็อกหน้าต่างป๊อปอัป — กรุณาอนุญาต Pop-up'); return; }
    popWins.set(d.id, win);
    win.focus();
    setTimeout(() => syncProjector(d), 450);
    renderDisplayCards(false);
  }

  async function detectScreens() {
    if (!('getScreenDetails' in window)) {
      showToast('เบราว์เซอร์นี้ยังไม่รองรับ Window Management API (แนะนำ Chrome/Edge)');
      return;
    }
    try {
      const details = await window.getScreenDetails();
      state.screens = details.screens || [];
      renderDisplayCards(true);
      showToast(`ตรวจพบ ${state.screens.length} หน้าจอ`);
    } catch (_) {
      showToast('ไม่ได้รับสิทธิ์อ่านข้อมูลหลายหน้าจอ');
    }
  }

  async function toggleWakeLock() {
    if (state.wakeLock) {
      try { await state.wakeLock.release(); } catch (_) {}
      state.wakeLock = null;
      dom.btnWakeLock.classList.remove('is-active');
      showToast('ปิดกันจอดับแล้ว');
      return;
    }
    if (!('wakeLock' in navigator)) { showToast('เบราว์เซอร์นี้ไม่รองรับ Wake Lock'); return; }
    try {
      state.wakeLock = await navigator.wakeLock.request('screen');
      dom.btnWakeLock.classList.add('is-active');
      state.wakeLock.addEventListener('release', () => {
        state.wakeLock = null;
        dom.btnWakeLock.classList.remove('is-active');
      });
      showToast('เปิดกันจอดับแล้ว');
    } catch (_) {
      showToast('เปิดกันจอดับไม่สำเร็จ');
    }
  }

  // ================= STAGE POINTERS =================
  function bindStagePointers(wrapEl, overlayEl, baseEl, getRect, getOrig, isFullscreen) {
    if (!wrapEl) return;
    const pptxEl = isFullscreen ? dom.fsPptxLayer : dom.pptxLayer;
    let draggingPan = null;
    let drawing = null;
    let lastLaserTs = 0;

    wrapEl.addEventListener('wheel', (e) => {
      const d = getActiveDisplay();
      if (!d.deckId) return;
      e.preventDefault();
      setZoomAt(d, d.zoom + (e.deltaY < 0 ? 0.25 : -0.25), e.clientX, e.clientY, wrapEl, baseEl, overlayEl, getRect(), getOrig(), false);
    }, { passive: false });

    wrapEl.addEventListener('dblclick', (e) => {
      if (e.target.closest('video, audio')) return;
      const d = getActiveDisplay();
      if (!d.deckId || state.tool === 'pen') return;
      if (d.zoom > 1.05) setZoomAt(d, 1, undefined, undefined, wrapEl, baseEl, overlayEl, getRect(), getOrig(), true);
      else setZoomAt(d, 2, e.clientX, e.clientY, wrapEl, baseEl, overlayEl, getRect(), getOrig(), true);
    });

    wrapEl.addEventListener('pointerdown', (e) => {
      if (e.target.closest('video, audio') && state.tool === 'none') return;
      const d = getActiveDisplay();
      const rect = getRect();
      if (!d.deckId || !rect) return;

      if (state.tool === 'pen' && !isFullscreen) {
        const box = wrapEl.getBoundingClientRect();
        const x = clamp((e.clientX - box.left - rect.left) / rect.drawW, 0, 1);
        const y = clamp((e.clientY - box.top - rect.top) / rect.drawH, 0, 1);
        const key = strokeKey(d);
        if (!state.strokes[key]) state.strokes[key] = [];
        drawing = { color: '#dc2626', width: 0.004, points: [{ x, y }] };
        state.strokes[key].push(drawing);
        wrapEl.setPointerCapture?.(e.pointerId);
        drawOverlayLayer(overlayEl, wrapEl, rect, d);
        return;
      }

      if (d.zoom > 1.001) {
        draggingPan = { x: e.clientX, y: e.clientY, panX: d.panX, panY: d.panY, fitW: rect.fitW, fitH: rect.fitH };
        wrapEl.classList.add('panning');
        wrapEl.setPointerCapture?.(e.pointerId);
      }
    });

    wrapEl.addEventListener('pointermove', (e) => {
      const d = getActiveDisplay();
      const rect = getRect();
      if (!d.deckId || !rect) return;
      const box = wrapEl.getBoundingClientRect();

      if (drawing) {
        const x = clamp((e.clientX - box.left - rect.left) / rect.drawW, 0, 1);
        const y = clamp((e.clientY - box.top - rect.top) / rect.drawH, 0, 1);
        drawing.points.push({ x, y });
        drawOverlayLayer(overlayEl, wrapEl, rect, d);
        return;
      }

      if (draggingPan) {
        const dx = e.clientX - draggingPan.x;
        const dy = e.clientY - draggingPan.y;
        const maxPan = Math.max(0, (d.zoom - 1) / 2);
        const newX = clamp(draggingPan.panX + dx / Math.max(1, draggingPan.fitW), -maxPan, maxPan);
        const newY = clamp(draggingPan.panY + dy / Math.max(1, draggingPan.fitH), -maxPan, maxPan);
        const vdx = (newX - draggingPan.panX) * draggingPan.fitW;
        const vdy = (newY - draggingPan.panY) * draggingPan.fitH;
        const t = `translate3d(${vdx}px, ${vdy}px, 0)`;
        baseEl.style.transformOrigin = '0 0';
        baseEl.style.transform = t;
        if (pptxEl && !pptxEl.classList.contains('hidden')) {
          pptxEl.style.transformOrigin = '0 0';
          pptxEl.style.transform = t;
        }
        overlayEl.style.transformOrigin = '0 0';
        overlayEl.style.transform = t;
        d.panX = newX;
        d.panY = newY;
        return;
      }

      if (state.tool === 'laser') {
        const x = clamp((e.clientX - box.left - rect.left) / rect.drawW, 0, 1);
        const y = clamp((e.clientY - box.top - rect.top) / rect.drawH, 0, 1);
        state.laser[d.id] = { active: true, x, y };
        drawOverlayLayer(overlayEl, wrapEl, rect, d);
        const now = Date.now();
        if (now - lastLaserTs > 32) { lastLaserTs = now; syncLaserToProjector(d.id); }
      }
    });

    const finishPointer = () => {
      const d = getActiveDisplay();
      if (drawing) { drawing = null; syncProjector(d); }
      if (draggingPan) {
        draggingPan = null;
        wrapEl.classList.remove('panning');
        onDisplayChanged(d, { reRender: true, pushRemote: true, slideListChanged: false });
      }
    };
    wrapEl.addEventListener('pointerup', finishPointer);
    wrapEl.addEventListener('pointercancel', finishPointer);
    wrapEl.addEventListener('lostpointercapture', finishPointer);
    wrapEl.addEventListener('pointerleave', () => {
      if (state.tool === 'laser') {
        const d = getActiveDisplay();
        state.laser[d.id] = null;
        drawOverlayLayer(overlayEl, wrapEl, getRect(), d);
        syncLaserToProjector(d.id);
      }
    });
  }

  // ================= SLIDE SORTER & TIMER =================
  function closeSlideSorter() {
    if (sorterThumbObserver) { sorterThumbObserver.disconnect(); sorterThumbObserver = null; }
    dom.sorterModal.classList.add('hidden');
  }

  function openSlideSorter() {
    const d = getActiveDisplay();
    const deck = getDeckById(d.deckId);
    if (!deck) { showToast('ยังไม่มีไฟล์ PDF หรือ PPTX'); return; }
    const entry = getDeckDocEntry(deck);
    if (!entry) return;

    if (sorterThumbObserver) { sorterThumbObserver.disconnect(); sorterThumbObserver = null; }
    dom.sorterTitle.textContent = `ภาพรวมสไลด์ — ${deck.name} (${deck.pageCount} หน้า)`;
    dom.sorterGrid.innerHTML = '';
    dom.sorterModal.classList.remove('hidden');

    if ('IntersectionObserver' in window) {
      sorterThumbObserver = new IntersectionObserver((entries) => {
        entries.forEach((ent) => {
          if (!ent.isIntersecting) return;
          const card = ent.target;
          if (card.dataset.thumbQueued === '1') return;
          card.dataset.thumbQueued = '1';
          sorterThumbObserver.unobserve(card);
          const canvas = card.querySelector('canvas');
          const pNum = Number(card.dataset.page);
          if (canvas && pNum >= 1) enqueueThumb(canvas, entry, pNum, 220);
        });
      }, { root: dom.sorterGrid, rootMargin: '220px 0px' });
    }

    const frag = document.createDocumentFragment();
    for (let p = 1; p <= deck.pageCount; p++) {
      const card = document.createElement('div');
      card.className = `sorter-item${p === d.page ? ' active' : ''}`;
      card.dataset.page = String(p);
      card.innerHTML = `<canvas></canvas><span>หน้า ${p}</span>`;
      card.addEventListener('click', () => {
        if (d.locked) { showToast(`${d.label} ถูกปักหมุดค้างอยู่`); return; }
        clearTimeout(wheelTimer);
        d.page = p;
        d.zoom = 1;
        d.panX = 0;
        d.panY = 0;
        closeSlideSorter();
        onDisplayChanged(d, { reRender: true, pushRemote: true, slideListChanged: true });
      });
      frag.appendChild(card);
    }
    dom.sorterGrid.appendChild(frag);
    Array.from(dom.sorterGrid.children).forEach((card, idx) => {
      if (sorterThumbObserver) sorterThumbObserver.observe(card);
      else if (idx < 20) enqueueThumb(card.querySelector('canvas'), entry, idx + 1, 220);
    });
  }

  function formatTimer(sec) {
    return `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;
  }

  // ================= PEERJS HOST & QR =================
  function getDefaultBaseUrl() {
    return localStorage.getItem(BASE_URL_KEY) || `${window.location.origin}${window.location.pathname}`;
  }

  function buildRemoteUrl() {
    const base = (dom.customBaseUrl.value.trim() || getDefaultBaseUrl()).split('#')[0].split('?')[0];
    return `${base}?remote=${encodeURIComponent(state.roomCode)}`;
  }

  async function renderQrCode() {
    const url = buildRemoteUrl();
    dom.remoteUrlPreview.textContent = url;
    dom.roomCodeText.textContent = state.roomCode;
    dom.qrBox.innerHTML = '';
    try {
      const QR = await waitForGlobal('QRCode');
      new QR(dom.qrBox, { text: url, width: 174, height: 174, colorDark: '#1c1f24', colorLight: '#ffffff', correctLevel: QR.CorrectLevel.M });
    } catch (_) {
      dom.qrBox.textContent = 'สร้าง QR ไม่สำเร็จ';
    }
  }

  async function ensureHostPeer() {
    if (state.peerHost && !state.peerHost.destroyed) return;
    dom.peerStatusText.textContent = 'กำลังเชื่อมต่อ PeerJS...';
    try {
      const PeerLib = await waitForGlobal('Peer');
      const peer = new PeerLib(`slidedeck-${state.roomCode}`, { debug: 0 });
      state.peerHost = peer;

      peer.on('open', () => {
        dom.peerStatusText.textContent = 'พร้อมรับการเชื่อมต่อจากมือถือ';
        dom.peerStatusText.classList.add('ok');
      });
      peer.on('connection', (conn) => {
        state.remoteConns.add(conn);
        conn.on('open', () => {
          dom.peerStatusText.textContent = `มือถือเชื่อมต่อแล้ว (${state.remoteConns.size})`;
          sendHostMeta(conn);
          pushAllDisplaysToRemote(true, conn);
        });
        conn.on('data', (data) => handleRemoteCmd(data, conn));
        conn.on('close', () => {
          state.remoteConns.delete(conn);
          dom.peerStatusText.textContent = state.remoteConns.size
            ? `มือถือเชื่อมต่อแล้ว (${state.remoteConns.size})`
            : 'พร้อมรับการเชื่อมต่อจากมือถือ';
        });
      });
      peer.on('disconnected', () => {
        if (!peer.destroyed) { try { peer.reconnect(); } catch (_) {} }
      });
      peer.on('error', (err) => {
        dom.peerStatusText.textContent = `เชื่อมต่อไม่ได้: ${err.type || 'error'}`;
        dom.peerStatusText.classList.remove('ok');
        if (err && err.type === 'unavailable-id') {
          try { peer.destroy(); } catch (_) {}
          if (state.peerHost === peer) state.peerHost = null;
          state.roomCode = genRoomCode();
          renderQrCode();
        }
      });
    } catch (_) {
      dom.peerStatusText.textContent = 'โหลด PeerJS ไม่สำเร็จ';
    }
  }

  function sendHostMeta(conn) {
    broadcastToRemotes({ type: 'META', displays: state.displays.map((d) => d.id) }, conn);
  }

  function buildMetaFields(d) {
    const deck = getDeckById(d.deckId);
    const slide = deck && deck.type === 'pptx' ? pptxDocs.get(deck.id)?.getSlide(d.page) : null;
    return {
      displayId: d.id,
      deckId: d.deckId || '',
      deckType: deck ? (deck.type || 'pdf') : 'pdf',
      page: deck ? d.page : 0,
      total: deck ? deck.pageCount : 0,
      zoom: d.zoom,
      panX: d.panX,
      panY: d.panY,
      locked: d.locked,
      black: d.black,
      hasVideo: Boolean(slide && (slide.hasVideo || slide.hasAudio)),
      hasAnim: Boolean(slide && (slide.hasAnim || slide.hasGif)),
      note: deck ? (state.notes[strokeKey(d)] || '') : ''
    };
  }

  function sendRemotePayload(d, dataUrl, seq, targetConn) {
    const msg = { type: 'PREVIEW', seq, ...buildMetaFields(d), dataUrl: dataUrl || null };
    if (dataUrl) broadcastImageToRemotes(msg, targetConn);
    else broadcastToRemotes(msg, targetConn);
  }

  function pushAllDisplaysToRemote(needImage = true, targetConn = null) {
    if (!state.remoteConns.size && !targetConn) return;
    for (const d of state.displays) pushRemoteUpdateImmediate(d.id, needImage, targetConn, false);
  }

  function pushRemoteUpdateImmediate(displayId, needImage = true, targetConn = null, imageOnlyRetry = false) {
    if (!state.remoteConns.size && !targetConn) return;
    if (displayId === 'SPLIT' || displayId === 'ALL') {
      pushAllDisplaysToRemote(needImage, targetConn);
      return;
    }

    const d = getDisplayById(displayId) || getActiveDisplay();
    if (!d) return;

    const seq = ++remotePreviewSeq;
    const deck = getDeckById(d.deckId);
    const existingFb = remoteFallbackTimers.get(d.id);
    if (existingFb) { clearTimeout(existingFb); remoteFallbackTimers.delete(d.id); }

    if (!deck) { sendRemotePayload(d, null, seq, targetConn); return; }

    const key = `${d.deckId}:${d.page}`;
    const cached = remotePreviewCache.get(key);
    if (cached) {
      sendRemotePayload(d, cached, seq, targetConn);
      scheduleIdleRemotePrefetch();
      return;
    }

    if (!imageOnlyRetry) {
      broadcastToRemotes({ type: 'PREVIEW_META', seq, ...buildMetaFields(d) }, targetConn);
    }
    if (!needImage) return;

    const wrapEl = dom.fsModal.classList.contains('hidden') ? dom.stageWrap : dom.fsWrap;
    const hostWillCapture =
      !imageOnlyRetry &&
      !document.hidden &&
      d.id === state.activeDisplayId &&
      Math.abs(d.zoom - 1) < 0.01 &&
      wrapEl && wrapEl.clientWidth >= 10 &&
      isHostRenderActive();

    if (!hostWillCapture) {
      queueRemoteRender(d.id, seq, targetConn);
    } else {
      const tid = setTimeout(() => {
        remoteFallbackTimers.delete(d.id);
        const cur = getDisplayById(d.id);
        if (!cur || !cur.deckId) return;
        const hit = remotePreviewCache.get(`${cur.deckId}:${cur.page}`);
        if (hit) { sendRemotePayload(cur, hit, ++remotePreviewSeq, targetConn); return; }
        queueRemoteRender(cur.id, ++remotePreviewSeq, targetConn);
      }, 700);
      remoteFallbackTimers.set(d.id, tid);
    }
  }

  function scheduleNoteSync(displayId) {
    if (!state.remoteConns.size) return;
    clearTimeout(noteSyncTimer);
    noteSyncTimer = setTimeout(() => pushRemoteUpdateImmediate(displayId, false), 120);
  }

  function scheduleIdleRemotePrefetch() {
    if (!state.remoteConns.size) return;
    clearTimeout(prefetchScheduleTimer);
    prefetchScheduleTimer = setTimeout(() => {
      if (!state.remoteConns.size) return;
      for (const d of state.displays.slice(0, 2)) {
        if (!d.deckId) continue;
        const deck = getDeckById(d.deckId);
        if (!deck || d.page + 1 > deck.pageCount) continue;
        const pKey = `${d.deckId}:${d.page + 1}`;
        if (!remotePreviewCache.has(pKey)) remotePrefetchQueue.set(pKey, { deckId: d.deckId, page: d.page + 1 });
      }
      if (remotePrefetchQueue.size > 0 && !remoteRenderBusy) pumpRemoteRender();
    }, 450);
  }

  function waitPromiseWithTimeout(promise, ms) {
    return Promise.race([promise.catch(() => {}), new Promise((r) => setTimeout(r, ms))]);
  }

  function cancelStaleOrPrefetchRemoteTask(incomingDisplayId) {
    if (!remoteRenderTask || !remoteRenderJob) return;
    if (remoteRenderJob.kind === 'prefetch') {
      try { remoteRenderTask.cancel(); } catch (_) {}
      return;
    }
    if (remoteRenderJob.displayId === incomingDisplayId) {
      const d = getDisplayById(incomingDisplayId);
      if (!d || d.deckId !== remoteRenderJob.deckId || d.page !== remoteRenderJob.page) {
        try { remoteRenderTask.cancel(); } catch (_) {}
      }
    }
  }

  function queueRemoteRender(displayId, seq, targetConn = null) {
    const existing = remoteRenderQueue.get(displayId);
    const mergedConn = (existing && existing.targetConn !== targetConn) ? null : targetConn;
    remoteRenderQueue.set(displayId, { displayId, seq, targetConn: mergedConn });
    cancelStaleOrPrefetchRemoteTask(displayId);
    if (!remoteRenderBusy) pumpRemoteRender();
  }

  async function pumpRemoteRender() {
    remoteRenderBusy = true;
    try {
      while (remoteRenderQueue.size > 0 || remotePrefetchQueue.size > 0) {
        if (remoteRenderQueue.size > 0) {
          const nextKey = remoteRenderQueue.keys().next().value;
          const job = remoteRenderQueue.get(nextKey);
          remoteRenderQueue.delete(nextKey);
          await renderRemoteSlideNow(job.displayId, job.seq, job.targetConn, 0);
        } else if (remotePrefetchQueue.size > 0) {
          if (!state.remoteConns.size) { remotePrefetchQueue.clear(); break; }
          if (isHostRenderActive()) { await new Promise((r) => setTimeout(r, 240)); continue; }
          const pKey = remotePrefetchQueue.keys().next().value;
          const pJob = remotePrefetchQueue.get(pKey);
          remotePrefetchQueue.delete(pKey);
          await prefetchRemoteSlideNow(pJob.deckId, pJob.page);
        }
      }
    } finally {
      remoteRenderBusy = false;
      remoteRenderJob = null;
      remoteRenderTask = null;
    }
  }

  async function renderPageToSafeJpeg(doc, pageNum, maxDim, jobMeta) {
    const page = await doc.getPage(clamp(pageNum, 1, doc.numPages));
    const baseVp = page.getViewport({ scale: 1 });
    const scale = Math.min(maxDim / Math.max(1, baseVp.width), maxDim / Math.max(1, baseVp.height));
    const vp = page.getViewport({ scale });
    const rw = Math.max(1, Math.round(vp.width));
    const rh = Math.max(1, Math.round(vp.height));
    if (remoteEncCanvas.width !== rw || remoteEncCanvas.height !== rh) {
      remoteEncCanvas.width = rw;
      remoteEncCanvas.height = rh;
    }
    const ctx = remoteEncCanvas.getContext('2d', { alpha: false });
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, rw, rh);

    const task = page.render({ canvasContext: ctx, viewport: vp, intent: 'display', background: '#ffffff' });
    remoteRenderTask = task;
    remoteRenderJob = jobMeta;
    try { await task.promise; } finally {
      if (remoteRenderTask === task) remoteRenderTask = null;
      if (remoteRenderJob === jobMeta) remoteRenderJob = null;
    }
    return encodeCanvasToSafeJpeg(remoteEncCanvas, 0, 0, rw, rh);
  }

  async function renderRemoteSlideNow(displayId, seq, targetConn, attempt) {
    if (!state.remoteConns.size && !targetConn) return;
    const d = getDisplayById(displayId) || getActiveDisplay();
    if (!d || !d.deckId) return;

    const targetDeckId = d.deckId;
    const targetPage = d.page;
    const key = `${targetDeckId}:${targetPage}`;
    const cached = remotePreviewCache.get(key);
    if (cached) {
      sendRemotePayload(d, cached, Math.max(seq, ++remotePreviewSeq), targetConn);
      scheduleIdleRemotePrefetch();
      return;
    }

    const deck = getDeckById(targetDeckId);
    const entry = getDeckDocEntry(deck);
    if (!entry) return;

    if (entry.kind === 'pptx') {
      const slide = entry.doc.getSlide(targetPage);
      if (!slide) return;
      window.SlideDeckPptx.renderSlideToCanvas(slide, remoteEncCanvas, 680, Math.round(680 * (slide.height / slide.width)), STAGE_SURROUND);
      const dataUrl = encodeCanvasToSafeJpeg(remoteEncCanvas, 0, 0, remoteEncCanvas.width, remoteEncCanvas.height);
      if (dataUrl) {
        setRemotePreviewCache(key, dataUrl);
        if (d.deckId === targetDeckId && d.page === targetPage) {
          sendRemotePayload(d, dataUrl, Math.max(seq, ++remotePreviewSeq), targetConn);
        }
        scheduleIdleRemotePrefetch();
      }
      return;
    }

    const doc = entry.doc;
    if (d.id === state.activeDisplayId && !document.hidden) {
      const activeHostTask = !dom.fsModal.classList.contains('hidden') ? fsTask : stageTask;
      if (activeHostTask && activeHostTask.promise) {
        await waitPromiseWithTimeout(activeHostTask.promise, 2500);
        if (d.deckId !== targetDeckId || d.page !== targetPage) {
          remoteRenderQueue.set(d.id, { displayId: d.id, seq: ++remotePreviewSeq, targetConn });
          return;
        }
        const hitAfterWait = remotePreviewCache.get(key);
        if (hitAfterWait) {
          sendRemotePayload(d, hitAfterWait, Math.max(seq, ++remotePreviewSeq), targetConn);
          scheduleIdleRemotePrefetch();
          return;
        }
      }
    }

    try {
      const dataUrl = await renderPageToSafeJpeg(doc, targetPage, 680, {
        kind: 'live', displayId: d.id, deckId: targetDeckId, page: targetPage
      });
      if (dataUrl) {
        setRemotePreviewCache(key, dataUrl);
        if (d.deckId === targetDeckId && d.page === targetPage) {
          sendRemotePayload(d, dataUrl, Math.max(seq, ++remotePreviewSeq), targetConn);
        } else {
          remoteRenderQueue.set(d.id, { displayId: d.id, seq: ++remotePreviewSeq, targetConn });
        }
        scheduleIdleRemotePrefetch();
      }
    } catch (err) {
      if (err && err.name === 'RenderingCancelledException') return;
      if (attempt < 3) {
        await new Promise((r) => setTimeout(r, [250, 600, 1200][attempt] || 1000));
        if (d.deckId === targetDeckId && d.page === targetPage) {
          await renderRemoteSlideNow(displayId, seq, targetConn, attempt + 1);
        }
      }
    }
  }

  async function prefetchRemoteSlideNow(deckId, pageNum) {
    const key = `${deckId}:${pageNum}`;
    if (remotePreviewCache.has(key)) return;
    const deck = getDeckById(deckId);
    const entry = getDeckDocEntry(deck);
    if (!entry || pageNum < 1 || pageNum > entry.doc.numPages) return;
    if (entry.kind === 'pptx') {
      const slide = entry.doc.getSlide(pageNum);
      if (!slide) return;
      window.SlideDeckPptx.renderSlideToCanvas(slide, remoteEncCanvas, 640, Math.round(640 * (slide.height / slide.width)), STAGE_SURROUND);
      const dataUrl = encodeCanvasToSafeJpeg(remoteEncCanvas, 0, 0, remoteEncCanvas.width, remoteEncCanvas.height);
      if (dataUrl) setRemotePreviewCache(key, dataUrl);
      return;
    }
    try {
      const dataUrl = await renderPageToSafeJpeg(entry.doc, pageNum, 640, { kind: 'prefetch', displayId: '', deckId, page: pageNum });
      if (dataUrl) setRemotePreviewCache(key, dataUrl);
    } catch (_) {}
  }

  function handleRemoteCmd(cmd, conn) {
    if (!cmd || !cmd.type) return;
    if (cmd.type === 'REQUEST_PREVIEW') {
      pushRemoteUpdateImmediate(cmd.target || 'ALL', true, conn, Boolean(cmd.imageOnly));
      return;
    }

    const targets = (cmd.target === 'ALL' || cmd.target === 'SPLIT')
      ? state.displays
      : [getDisplayById(cmd.target || state.activeDisplayId)].filter(Boolean);

    targets.forEach((d) => {
      switch (cmd.type) {
        case 'STEP': stepDisplay(d, cmd.delta || 1); break;
        case 'LOCK':
          d.locked = !d.locked;
          onDisplayChanged(d, { reRender: false, pushRemote: true, slideListChanged: false });
          break;
        case 'BLACK':
          d.black = !d.black;
          if (d.black) d.white = false;
          onDisplayChanged(d, { reRender: false, pushRemote: true, slideListChanged: false });
          break;
        case 'ZOOM':
          d.zoom = clamp(cmd.zoom || 1, 1, 4);
          d.panX = d.zoom <= 1.005 ? 0 : (cmd.panX || 0);
          d.panY = d.zoom <= 1.005 ? 0 : (cmd.panY || 0);
          onDisplayChanged(d, { reRender: true, pushRemote: false, slideListChanged: false });
          break;
        case 'PAN':
          d.panX = clamp(cmd.panX || 0, -Math.max(0, (d.zoom - 1) / 2), Math.max(0, (d.zoom - 1) / 2));
          d.panY = clamp(cmd.panY || 0, -Math.max(0, (d.zoom - 1) / 2), Math.max(0, (d.zoom - 1) / 2));
          onDisplayChanged(d, { reRender: true, pushRemote: false, slideListChanged: false });
          break;
        case 'MEDIA':
          executeMediaAction(d, cmd.action || 'TOGGLE', cmd);
          break;
        case 'NOTE_UPDATE': {
          const noteDeckId = cmd.deckId || d.deckId;
          const notePage = Number.isFinite(cmd.page) ? cmd.page : d.page;
          if (!noteDeckId || notePage < 1) break;
          const nKey = `${noteDeckId}:${notePage}`;
          state.notes[nKey] = String(cmd.note || '');
          saveNotes();
          const active = getActiveDisplay();
          if (active && strokeKey(active) === nKey && document.activeElement !== dom.noteInput) {
            dom.noteInput.value = state.notes[nKey];
          }
          // Sync to any other connected remote devices without echoing back to sender
          for (const other of Array.from(state.remoteConns)) {
            if (other === conn || !other.open) continue;
            safeSendConn(other, { type: 'PREVIEW_META', seq: ++remotePreviewSeq, ...buildMetaFields(d) });
          }
          break;
        }
        case 'LASER':
          if (cmd.active && Number.isFinite(cmd.x) && Number.isFinite(cmd.y)) {
            state.laser[d.id] = { active: true, x: clamp(cmd.x, 0, 1), y: clamp(cmd.y, 0, 1) };
          } else {
            state.laser[d.id] = null;
          }
          syncLaserToProjector(d.id);
          if (d.id === state.activeDisplayId && !state.remoteActive) {
            if (!dom.fsModal.classList.contains('hidden')) drawOverlayLayer(dom.fsOverlayCanvas, dom.fsWrap, fsRect, d);
            else drawOverlayLayer(dom.overlayCanvas, dom.stageWrap, stageRect, d);
          }
          break;
      }
    });
  }

  // ================= REMOTE CLIENT (SPLIT A/B + SYNC ALL + INTEGRATED BOTTOM NOTES) =================
  function ensurePaneState(displayId) {
    const id = String(displayId || 'A');
    if (!state.remoteClient.panes[id]) {
      state.remoteClient.panes[id] = {
        id, deckId: '', deckType: 'pdf', page: 0, total: 0, zoom: 1, panX: 0, panY: 0,
        locked: false, black: false, note: '', hasVideo: false, hasAnim: false,
        dataUrl: null, shownKey: '', expectedKey: '', loading: false, metaSeq: 0, laserMode: false
      };
    }
    return state.remoteClient.panes[id];
  }

  function setRemoteNoteTarget(id) {
    const displays = state.remoteClient.displays || ['A', 'B'];
    if (!displays.includes(id)) return;
    state.remoteClient.activeNoteDisplay = id;
    for (const [pid, refs] of splitPaneEls.entries()) {
      refs.pane.classList.toggle('is-note-target', pid === id);
    }
    renderRemoteNotesDock();
  }

  function renderRemoteNotesDock() {
    if (!dom.rmNotesDock) return;
    const displays = state.remoteClient.displays || ['A', 'B'];
    let targetId = state.remoteClient.activeNoteDisplay;
    if (!displays.includes(targetId)) {
      targetId = displays[0] || 'A';
      state.remoteClient.activeNoteDisplay = targetId;
    }
    const ps = ensurePaneState(targetId);

    if (dom.rmNoteLabel) {
      dom.rmNoteLabel.textContent = ps.total > 0 ? `โน้ต จอ ${targetId} · หน้า ${ps.page}/${ps.total}` : `โน้ต จอ ${targetId}`;
    }

    // Highlight active pane subtly
    for (const [pid, refs] of splitPaneEls.entries()) {
      refs.pane.classList.toggle('is-note-target', displays.length > 1 && pid === targetId);
    }

    // Compact A/B switch pills inside the SAME bottom dock header (no separate screen!)
    if (dom.rmNoteTabs) {
      if (displays.length > 1) {
        dom.rmNoteTabs.classList.remove('hidden');
        dom.rmNoteTabs.innerHTML = displays.map((did) => {
          const dps = ensurePaneState(did);
          const hasNote = Boolean(String(dps.note || '').trim());
          return `<button type="button" class="rm-note-tab${did === targetId ? ' active' : ''}${hasNote ? ' has-note' : ''}" data-note-display="${escapeHtml(did)}">${escapeHtml(did)}</button>`;
        }).join('');
        dom.rmNoteTabs.querySelectorAll('.rm-note-tab').forEach((btn) => {
          btn.addEventListener('click', () => setRemoteNoteTarget(btn.dataset.noteDisplay));
        });
      } else {
        dom.rmNoteTabs.classList.add('hidden');
        dom.rmNoteTabs.innerHTML = '';
      }
    }

    // Contextual media buttons right in the bottom dock header when slide has video/animation
    if (dom.rmMediaToggle) dom.rmMediaToggle.classList.toggle('hidden', !ps.hasVideo);
    if (dom.rmMediaReplay) dom.rmMediaReplay.classList.toggle('hidden', !ps.hasAnim);

    // Update textarea without interrupting active typing on the same slide
    if (dom.rmNoteInput) {
      const targetKey = `${targetId}:${ps.deckId}:${ps.page}`;
      const isFocused = document.activeElement === dom.rmNoteInput;
      if (!isFocused || dom.rmNoteInput.dataset.noteKey !== targetKey) {
        dom.rmNoteInput.dataset.noteKey = targetKey;
        dom.rmNoteInput.value = ps.note || '';
      }
    }
  }

  function getFittedImageRect(wrapEl, imgEl) {
    const box = wrapEl.getBoundingClientRect();
    const natW = imgEl.naturalWidth || 16;
    const natH = imgEl.naturalHeight || 9;
    const scale = Math.min(box.width / natW, box.height / natH);
    const fitW = natW * scale;
    const fitH = natH * scale;
    return { box, fitW, fitH, offsetX: (box.width - fitW) / 2, offsetY: (box.height - fitH) / 2 };
  }

  function applyPaneTransform(id) {
    const refs = splitPaneEls.get(id);
    if (!refs) return;
    const ps = ensurePaneState(id);
    if (!Number.isFinite(ps.zoom) || ps.zoom <= 1.005) {
      ps.zoom = 1;
      ps.panX = 0;
      ps.panY = 0;
      refs.img.style.transform = '';
      refs.btnZReset.textContent = '100%';
      refs.hint.classList.add('hidden');
      return;
    }
    const { fitW, fitH } = getFittedImageRect(refs.preview, refs.img);
    const maxPan = Math.max(0, (ps.zoom - 1) / 2);
    ps.panX = clamp(ps.panX || 0, -maxPan, maxPan);
    ps.panY = clamp(ps.panY || 0, -maxPan, maxPan);
    refs.img.style.transform = `translate3d(${ps.panX * fitW}px, ${ps.panY * fitH}px, 0) scale(${ps.zoom})`;
    refs.btnZReset.textContent = `${Math.round(ps.zoom * 100)}%`;
    refs.hint.classList.toggle('hidden', ps.zoom <= 1.01);
  }

  function renderSplitPaneState(id) {
    const refs = splitPaneEls.get(id);
    if (!refs) return;
    const ps = ensurePaneState(id);

    refs.page.textContent = ps.total > 0 ? `${ps.page} / ${ps.total}` : '0 / 0';
    refs.flagLock.classList.toggle('hidden', !ps.locked);
    refs.flagBlack.classList.toggle('hidden', !ps.black);
    refs.btnLock.classList.toggle('is-active', ps.locked);
    refs.btnBlack.classList.toggle('is-active', ps.black);
    refs.btnLaser.classList.toggle('is-active', ps.laserMode);
    refs.preview.classList.toggle('laser-on', ps.laserMode);

    if (ps.loading && ps.total > 0) {
      refs.loading.textContent = `กำลังโหลดหน้า ${ps.page}...`;
      refs.loading.classList.remove('hidden');
    } else {
      refs.loading.classList.add('hidden');
    }

    if (ps.dataUrl && ps.total > 0) {
      const nextSrcKey = `${ps.shownKey}:${ps.dataUrl.length}`;
      if (refs.img.dataset.srcKey !== nextSrcKey) {
        refs.img.dataset.srcKey = nextSrcKey;
        refs.img.onload = () => applyPaneTransform(id);
        refs.img.src = ps.dataUrl;
      }
      refs.img.classList.remove('hidden');
      refs.empty.classList.add('hidden');
    } else if (ps.total === 0) {
      refs.img.dataset.srcKey = '';
      refs.img.classList.add('hidden');
      refs.empty.classList.remove('hidden');
    }
    applyPaneTransform(id);
    updateAllBarIndicators();
    renderRemoteNotesDock();
  }

  function updateAllBarIndicators() {
    const displays = state.remoteClient.displays || ['A', 'B'];
    const allBlack = displays.length > 0 && displays.every((id) => ensurePaneState(id).black);
    const allLocked = displays.length > 0 && displays.every((id) => ensurePaneState(id).locked);
    dom.rmAllBlack.classList.toggle('is-active', allBlack);
    dom.rmAllLock.classList.toggle('is-active', allLocked);
  }

  function syncRemoteModeUi() {
    const displays = state.remoteClient.displays || ['A', 'B'];
    dom.rmModeSplit.textContent = displays.length === 2 ? `แบ่งจอ ${displays[0]}/${displays[1]}` : `แบ่ง ${displays.length} จอ`;
    const isAll = state.remoteMode === 'ALL';
    dom.rmModeSplit.classList.toggle('active', !isAll);
    dom.rmModeAll.classList.toggle('active', isAll);
    dom.remoteApp.classList.toggle('remote-all-mode', isAll);
    dom.rmAllBar.classList.toggle('hidden', !isAll);
    renderRemoteNotesDock();
    requestAnimationFrame(() => { for (const id of splitPaneEls.keys()) applyPaneTransform(id); });
  }

  function buildSplitPanes() {
    const displays = (state.remoteClient.displays && state.remoteClient.displays.length)
      ? state.remoteClient.displays : ['A', 'B'];
    const sig = displays.join(',');
    if (dom.rmSplitView.dataset.displays === sig) {
      displays.forEach((id) => renderSplitPaneState(id));
      syncRemoteModeUi();
      return;
    }

    dom.rmSplitView.dataset.displays = sig;
    dom.rmSplitView.innerHTML = '';
    splitPaneEls.clear();
    dom.rmSplitView.classList.toggle('rm-split-scroll', displays.length > 2);

    const buzz = () => navigator.vibrate?.(12);

    displays.forEach((id) => {
      ensurePaneState(id);
      const pane = document.createElement('section');
      pane.className = 'rm-pane';
      pane.dataset.display = id;
      pane.innerHTML = `
        <div class="rm-pane-head">
          <div class="rm-pane-title-group">
            <span class="rm-pane-dot"></span>
            <span class="rm-pane-name">จอ ${escapeHtml(id)}</span>
            <span class="rm-pane-page">0 / 0</span>
            <span class="rm-pane-flag rm-pane-flag-lock hidden">ปักหมุด</span>
            <span class="rm-pane-flag rm-pane-flag-black hidden">จอดำ</span>
          </div>
          <div class="rm-pane-tools">
            <button type="button" class="rm-pbtn rm-pbtn-laser">เลเซอร์</button>
            <button type="button" class="rm-pbtn rm-pbtn-lock">ปักหมุด</button>
            <button type="button" class="rm-pbtn rm-pbtn-black">จอดำ</button>
          </div>
        </div>
        <div class="rm-pane-preview">
          <img class="rm-pane-img hidden" alt="จอ ${escapeHtml(id)}" draggable="false" />
          <div class="rm-pane-empty">ยังไม่มีสไลด์ในจอ ${escapeHtml(id)}</div>
          <div class="rm-pane-loading hidden">กำลังโหลดภาพ...</div>
          <div class="rm-pane-laser-dot hidden"></div>
          <div class="rm-pane-hint hidden">ลากเพื่อเลื่อนภาพ</div>
        </div>
        <div class="rm-pane-controls">
          <button type="button" class="rm-pbtn rm-pbtn-nav rm-pbtn-prev">◀ ก่อนหน้า</button>
          <div class="rm-pane-zoom">
            <button type="button" class="rm-pbtn rm-pbtn-zout">−</button>
            <button type="button" class="rm-pbtn rm-pbtn-zreset">100%</button>
            <button type="button" class="rm-pbtn rm-pbtn-zin">+</button>
          </div>
          <button type="button" class="rm-pbtn rm-pbtn-nav rm-pbtn-next">ถัดไป ▶</button>
        </div>
      `;

      const refs = {
        pane,
        page: pane.querySelector('.rm-pane-page'),
        flagLock: pane.querySelector('.rm-pane-flag-lock'),
        flagBlack: pane.querySelector('.rm-pane-flag-black'),
        btnLaser: pane.querySelector('.rm-pbtn-laser'),
        btnLock: pane.querySelector('.rm-pbtn-lock'),
        btnBlack: pane.querySelector('.rm-pbtn-black'),
        preview: pane.querySelector('.rm-pane-preview'),
        img: pane.querySelector('.rm-pane-img'),
        empty: pane.querySelector('.rm-pane-empty'),
        loading: pane.querySelector('.rm-pane-loading'),
        laserDot: pane.querySelector('.rm-pane-laser-dot'),
        hint: pane.querySelector('.rm-pane-hint'),
        btnPrev: pane.querySelector('.rm-pbtn-prev'),
        btnNext: pane.querySelector('.rm-pbtn-next'),
        btnZOut: pane.querySelector('.rm-pbtn-zout'),
        btnZReset: pane.querySelector('.rm-pbtn-zreset'),
        btnZIn: pane.querySelector('.rm-pbtn-zin')
      };
      splitPaneEls.set(id, refs);

      // Selecting/interacting with a pane focuses its notes in the bottom dock seamlessly
      pane.addEventListener('pointerdown', () => {
        if (state.remoteClient.activeNoteDisplay !== id) setRemoteNoteTarget(id);
      }, { passive: true });

      const sendPaneZoom = (z) => {
        const ps = ensurePaneState(id);
        ps.zoom = Math.abs(z - 1) < 0.02 ? 1 : clamp(z, 1, 4);
        if (ps.zoom <= 1.005) { ps.panX = 0; ps.panY = 0; }
        const maxPan = Math.max(0, (ps.zoom - 1) / 2);
        ps.panX = clamp(ps.panX, -maxPan, maxPan);
        ps.panY = clamp(ps.panY, -maxPan, maxPan);
        applyPaneTransform(id);
        sendRemote({ type: 'ZOOM', target: id, zoom: ps.zoom, panX: ps.panX, panY: ps.panY });
      };

      refs.btnPrev.addEventListener('click', () => { buzz(); setRemoteNoteTarget(id); sendRemote({ type: 'STEP', delta: -1, target: id }); });
      refs.btnNext.addEventListener('click', () => { buzz(); setRemoteNoteTarget(id); sendRemote({ type: 'STEP', delta: 1, target: id }); });
      refs.btnLock.addEventListener('click', () => { buzz(); sendRemote({ type: 'LOCK', target: id }); });
      refs.btnBlack.addEventListener('click', () => { buzz(); sendRemote({ type: 'BLACK', target: id }); });
      refs.btnLaser.addEventListener('click', () => {
        buzz();
        const ps = ensurePaneState(id);
        ps.laserMode = !ps.laserMode;
        if (!ps.laserMode) { refs.laserDot.classList.add('hidden'); sendRemote({ type: 'LASER', active: false, target: id }); }
        renderSplitPaneState(id);
      });
      refs.btnZOut.addEventListener('click', () => sendPaneZoom(ensurePaneState(id).zoom - 0.25));
      refs.btnZReset.addEventListener('click', () => sendPaneZoom(1));
      refs.btnZIn.addEventListener('click', () => sendPaneZoom(ensurePaneState(id).zoom + 0.25));

      let paneLaserActive = false;
      let lastLaserTs = 0;
      const emitPaneLaser = (e) => {
        const ps = ensurePaneState(id);
        if (ps.total === 0 || refs.img.classList.contains('hidden')) return;
        const { box, fitW, fitH } = getFittedImageRect(refs.preview, refs.img);
        if (fitW < 1 || fitH < 1) return;
        const drawnW = fitW * ps.zoom;
        const drawnH = fitH * ps.zoom;
        const drawnLeft = (box.width - drawnW) / 2 + ps.panX * fitW;
        const drawnTop = (box.height - drawnH) / 2 + ps.panY * fitH;
        const lx = clamp((e.clientX - box.left - drawnLeft) / drawnW, 0, 1);
        const ly = clamp((e.clientY - box.top - drawnTop) / drawnH, 0, 1);
        refs.laserDot.style.left = `${drawnLeft + lx * drawnW}px`;
        refs.laserDot.style.top = `${drawnTop + ly * drawnH}px`;
        refs.laserDot.classList.remove('hidden');
        const now = Date.now();
        if (now - lastLaserTs > 30) { lastLaserTs = now; sendRemote({ type: 'LASER', active: true, x: lx, y: ly, target: id }); }
      };

      refs.preview.addEventListener('pointerdown', (e) => {
        if (!ensurePaneState(id).laserMode) return;
        paneLaserActive = true;
        refs.preview.setPointerCapture?.(e.pointerId);
        emitPaneLaser(e);
      });
      refs.preview.addEventListener('pointermove', (e) => { if (paneLaserActive) emitPaneLaser(e); });
      const endPaneLaser = () => {
        if (!paneLaserActive) return;
        paneLaserActive = false;
        refs.laserDot.classList.add('hidden');
        sendRemote({ type: 'LASER', active: false, target: id });
      };
      refs.preview.addEventListener('pointerup', endPaneLaser);
      refs.preview.addEventListener('pointercancel', endPaneLaser);
      refs.preview.addEventListener('lostpointercapture', endPaneLaser);

      let panStart = null, swipeStart = null, pinchStart = null, lastTap = 0, lastPanTs = 0;
      refs.preview.addEventListener('touchstart', (e) => {
        const ps = ensurePaneState(id);
        if (ps.laserMode) return;
        if (e.touches.length === 2) {
          pinchStart = { dist: Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY), zoom: ps.zoom };
          panStart = null; swipeStart = null;
          return;
        }
        if (e.touches.length === 1) {
          const now = Date.now();
          if (now - lastTap < 270) {
            panStart = null; swipeStart = null;
            sendPaneZoom(ps.zoom > 1.05 ? 1 : 2);
            lastTap = 0;
            return;
          }
          lastTap = now;
          const t = e.touches[0];
          if (ps.zoom > 1.01) {
            const { fitW, fitH } = getFittedImageRect(refs.preview, refs.img);
            panStart = { x: t.clientX, y: t.clientY, panX: ps.panX, panY: ps.panY, fitW, fitH };
            swipeStart = null;
          } else {
            swipeStart = { x: t.clientX, y: t.clientY };
            panStart = null;
          }
        }
      }, { passive: true });

      refs.preview.addEventListener('touchmove', (e) => {
        const ps = ensurePaneState(id);
        if (ps.laserMode) { e.preventDefault(); return; }
        if (e.touches.length === 2 && pinchStart) {
          e.preventDefault();
          const dist = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
          ps.zoom = clamp(pinchStart.zoom * (dist / Math.max(1, pinchStart.dist)), 1, 4);
          const maxPan = Math.max(0, (ps.zoom - 1) / 2);
          ps.panX = clamp(ps.panX, -maxPan, maxPan);
          ps.panY = clamp(ps.panY, -maxPan, maxPan);
          applyPaneTransform(id);
          return;
        }
        if (panStart && e.touches.length === 1) {
          e.preventDefault();
          const t = e.touches[0];
          const maxPan = Math.max(0, (ps.zoom - 1) / 2);
          ps.panX = clamp(panStart.panX + (t.clientX - panStart.x) / Math.max(1, panStart.fitW), -maxPan, maxPan);
          ps.panY = clamp(panStart.panY + (t.clientY - panStart.y) / Math.max(1, panStart.fitH), -maxPan, maxPan);
          applyPaneTransform(id);
          const now = Date.now();
          if (now - lastPanTs > 60) { lastPanTs = now; sendRemote({ type: 'PAN', target: id, panX: ps.panX, panY: ps.panY }); }
        }
      }, { passive: false });

      refs.preview.addEventListener('touchend', (e) => {
        const ps = ensurePaneState(id);
        if (ps.laserMode) return;
        if (pinchStart && e.touches.length < 2) { pinchStart = null; sendRemote({ type: 'ZOOM', target: id, zoom: ps.zoom, panX: ps.panX, panY: ps.panY }); }
        if (panStart) { panStart = null; sendRemote({ type: 'PAN', target: id, panX: ps.panX, panY: ps.panY }); }
        if (swipeStart && e.changedTouches[0]) {
          const dx = e.changedTouches[0].clientX - swipeStart.x;
          const dy = e.changedTouches[0].clientY - swipeStart.y;
          if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy)) {
            buzz();
            setRemoteNoteTarget(id);
            sendRemote({ type: 'STEP', delta: dx < 0 ? 1 : -1, target: state.remoteMode === 'ALL' ? 'ALL' : id });
          }
          swipeStart = null;
        }
      }, { passive: true });
      refs.preview.addEventListener('touchcancel', () => {
        pinchStart = null;
        panStart = null;
        swipeStart = null;
      }, { passive: true });

      dom.rmSplitView.appendChild(pane);
      renderSplitPaneState(id);
    });
    syncRemoteModeUi();
  }

  function enterRemoteMode(prefillCode) {
    state.remoteActive = true;
    state.remoteMode = 'SPLIT';
    dom.desktopApp.classList.add('hidden');
    dom.remoteApp.classList.remove('hidden');
    buildSplitPanes();
    renderRemoteNotesDock();
    if (prefillCode) {
      dom.rmJoinInput.value = prefillCode.toUpperCase();
      connectRemoteClient(prefillCode.toUpperCase());
    } else {
      dom.rmJoinBox.classList.remove('hidden');
      dom.rmJoinInput.focus();
    }
  }

  function sendRemote(msg) { safeSendConn(state.remoteClient.conn, { ...msg, target: msg.target || 'ALL' }); }
  function makePageKey(msg) { return (msg.total || 0) > 0 ? `${msg.deckId || ''}:${msg.page || 0}` : ''; }

  function applyIncomingPaneMeta(msg) {
    const ps = ensurePaneState(msg.displayId || 'A');
    ps.deckId = msg.deckId || '';
    ps.deckType = msg.deckType || 'pdf';
    ps.page = msg.page || 0;
    ps.total = msg.total || 0;
    ps.expectedKey = makePageKey(msg);
    ps.zoom = Number.isFinite(msg.zoom) ? (Math.abs(msg.zoom - 1) < 0.01 ? 1 : clamp(msg.zoom, 1, 4)) : 1;
    const maxPan = Math.max(0, (ps.zoom - 1) / 2);
    ps.panX = ps.zoom === 1 ? 0 : clamp(msg.panX || 0, -maxPan, maxPan);
    ps.panY = ps.zoom === 1 ? 0 : clamp(msg.panY || 0, -maxPan, maxPan);
    ps.locked = !!msg.locked;
    ps.black = !!msg.black;
    ps.hasVideo = !!msg.hasVideo;
    ps.hasAnim = !!msg.hasAnim;
    ps.note = msg.note || '';
    if (ps.total === 0) { ps.dataUrl = null; ps.shownKey = ''; ps.loading = false; }
    return ps;
  }

  function clearRemoteRetry(displayId) {
    const prev = remoteRetryTimers.get(displayId);
    if (prev) { clearTimeout(prev); remoteRetryTimers.delete(displayId); }
  }

  function clearAllRemoteRetries() {
    for (const tid of remoteRetryTimers.values()) clearTimeout(tid);
    remoteRetryTimers.clear();
  }

  function scheduleRemotePullRetry(displayId, expectedKey, attempt = 0) {
    clearRemoteRetry(displayId);
    if (!expectedKey || attempt >= REMOTE_RETRY_DELAYS.length) return;
    const tid = setTimeout(() => {
      remoteRetryTimers.delete(displayId);
      const ps = ensurePaneState(displayId);
      if (ps.expectedKey !== expectedKey || ps.shownKey === expectedKey || !state.remoteClient.conn?.open) return;
      sendRemote({ type: 'REQUEST_PREVIEW', target: displayId, imageOnly: true });
      scheduleRemotePullRetry(displayId, expectedKey, attempt + 1);
    }, REMOTE_RETRY_DELAYS[attempt]);
    remoteRetryTimers.set(displayId, tid);
  }

  async function connectRemoteClient(code) {
    const room = (code || '').trim().toUpperCase();
    if (room.length < 4) { dom.rmJoinError.textContent = 'รหัสห้องต้องมีอย่างน้อย 4 ตัวอักษร'; return; }
    dom.rmJoinError.textContent = '';
    dom.rmRoomStatus.textContent = 'กำลังเชื่อมต่อ...';
    dom.rmRoomStatus.classList.remove('ok');
    state.remoteClient.panes = {};
    clearAllRemoteRetries();

    try {
      const PeerLib = await waitForGlobal('Peer');
      if (state.remoteClient.peer) { try { state.remoteClient.peer.destroy(); } catch (_) {} }
      const peer = new PeerLib({ debug: 0 });
      state.remoteClient.peer = peer;

      peer.on('open', () => {
        const conn = peer.connect(`slidedeck-${room}`, { reliable: true });
        state.remoteClient.conn = conn;
        conn.on('open', () => {
          dom.rmJoinBox.classList.add('hidden');
          dom.rmRoomStatus.textContent = `เชื่อมต่อ ${room}`;
          dom.rmRoomStatus.classList.add('ok');
          buildSplitPanes();
          sendRemote({ type: 'REQUEST_PREVIEW', target: 'ALL' });
        });
        conn.on('data', (msg) => {
          if (!msg || !msg.type) return;
          if (msg.type === 'META') {
            state.remoteClient.displays = (Array.isArray(msg.displays) && msg.displays.length) ? msg.displays : ['A', 'B'];
            buildSplitPanes();
          } else if (msg.type === 'PREVIEW_META') {
            const id = msg.displayId || 'A';
            const ps = ensurePaneState(id);
            if (typeof msg.seq === 'number' && msg.seq < ps.metaSeq) return;
            if (typeof msg.seq === 'number') ps.metaSeq = msg.seq;
            applyIncomingPaneMeta(msg);
            if ((msg.total || 0) === 0) { clearRemoteRetry(id); ps.loading = false; }
            else if (ps.shownKey !== ps.expectedKey) { ps.loading = true; scheduleRemotePullRetry(id, ps.expectedKey, 0); }
            else { ps.loading = false; }
            renderSplitPaneState(id);
          } else if (msg.type === 'PREVIEW') {
            const id = msg.displayId || 'A';
            const ps = ensurePaneState(id);
            const imgKey = makePageKey(msg);
            const isNewerMeta = typeof msg.seq !== 'number' || msg.seq >= ps.metaSeq;
            const matchesExpected = Boolean(imgKey && imgKey === ps.expectedKey);
            if (!isNewerMeta && !matchesExpected) return;
            if (isNewerMeta) {
              if (typeof msg.seq === 'number') ps.metaSeq = msg.seq;
              applyIncomingPaneMeta(msg);
            }
            if (msg.dataUrl && (isNewerMeta || matchesExpected)) {
              clearRemoteRetry(id);
              ps.dataUrl = msg.dataUrl;
              ps.shownKey = imgKey;
              ps.loading = false;
            } else if ((msg.total || 0) === 0 && isNewerMeta) {
              clearRemoteRetry(id);
              ps.dataUrl = null;
              ps.shownKey = '';
              ps.loading = false;
            }
            renderSplitPaneState(id);
          }
        });
        conn.on('close', () => { clearAllRemoteRetries(); dom.rmRoomStatus.textContent = 'การเชื่อมต่อหลุด'; dom.rmRoomStatus.classList.remove('ok'); });
        conn.on('error', () => { dom.rmRoomStatus.textContent = 'ส่งข้อมูลขัดข้อง'; dom.rmRoomStatus.classList.remove('ok'); });
      });
      peer.on('error', () => {
        dom.rmJoinError.textContent = 'เชื่อมต่อห้องไม่ได้ — ตรวจสอบรหัสห้องและอินเทอร์เน็ต';
        dom.rmRoomStatus.textContent = 'เชื่อมต่อไม่สำเร็จ';
        dom.rmRoomStatus.classList.remove('ok');
      });
    } catch (_) {
      dom.rmJoinError.textContent = 'โหลดระบบเชื่อมต่อไม่สำเร็จ';
    }
  }

  function bindRemoteEvents() {
    const buzz = () => navigator.vibrate?.(12);
    on(dom.rmJoinBtn, 'click', () => connectRemoteClient(dom.rmJoinInput.value));
    on(dom.rmJoinInput, 'keydown', (e) => { if (e.key === 'Enter') connectRemoteClient(dom.rmJoinInput.value); });
    on(dom.rmModeSplit, 'click', () => { state.remoteMode = 'SPLIT'; syncRemoteModeUi(); });
    on(dom.rmModeAll, 'click', () => { state.remoteMode = 'ALL'; syncRemoteModeUi(); });
    on(dom.rmAllPrev, 'click', () => { buzz(); sendRemote({ type: 'STEP', delta: -1, target: 'ALL' }); });
    on(dom.rmAllNext, 'click', () => { buzz(); sendRemote({ type: 'STEP', delta: 1, target: 'ALL' }); });
    on(dom.rmAllBlack, 'click', () => { buzz(); sendRemote({ type: 'BLACK', target: 'ALL' }); });
    on(dom.rmAllLock, 'click', () => { buzz(); sendRemote({ type: 'LOCK', target: 'ALL' }); });

    // Bottom notes dock editing (syncs back to Host & other remotes!)
    on(dom.rmNoteInput, 'input', () => {
      const targetId = state.remoteClient.activeNoteDisplay || 'A';
      const ps = ensurePaneState(targetId);
      ps.note = dom.rmNoteInput.value;
      if (dom.rmNoteTabs) {
        const tab = dom.rmNoteTabs.querySelector(`[data-note-display="${targetId}"]`);
        if (tab) tab.classList.toggle('has-note', Boolean(ps.note.trim()));
      }
      if (!ps.deckId || ps.page < 1) return;
      clearTimeout(rmNoteSyncTimer);
      rmNoteSyncTimer = setTimeout(() => {
        sendRemote({
          type: 'NOTE_UPDATE',
          target: targetId,
          deckId: ps.deckId,
          page: ps.page,
          note: ps.note
        });
      }, 150);
    });
    on(dom.rmNoteFontDec, 'click', () => changeNoteFont(true, -1));
    on(dom.rmNoteFontInc, 'click', () => changeNoteFont(true, 1));
    on(dom.rmMediaToggle, 'click', () => {
      buzz();
      const targetId = state.remoteMode === 'ALL' ? 'ALL' : (state.remoteClient.activeNoteDisplay || 'A');
      sendRemote({ type: 'MEDIA', action: 'TOGGLE', target: targetId });
    });
    on(dom.rmMediaReplay, 'click', () => {
      buzz();
      const targetId = state.remoteMode === 'ALL' ? 'ALL' : (state.remoteClient.activeNoteDisplay || 'A');
      sendRemote({ type: 'MEDIA', action: 'REPLAY', target: targetId });
    });

    on(dom.rmBackToHost, 'click', () => {
      clearAllRemoteRetries();
      if (state.remoteClient.conn) { try { state.remoteClient.conn.close(); } catch (_) {} state.remoteClient.conn = null; }
      if (state.remoteClient.peer) { try { state.remoteClient.peer.destroy(); } catch (_) {} state.remoteClient.peer = null; }
      dom.rmRoomStatus.textContent = 'ยังไม่เชื่อมต่อ';
      dom.rmRoomStatus.classList.remove('ok');
      state.remoteActive = false;
      dom.remoteApp.classList.add('hidden');
      dom.desktopApp.classList.remove('hidden');
      renderMainStage();
    });
    on(document, 'visibilitychange', () => {
      if (!document.hidden && state.remoteActive && state.remoteClient.conn?.open) {
        sendRemote({ type: 'REQUEST_PREVIEW', target: 'ALL' });
      }
    });
  }

  // ================= DESKTOP EVENT BINDINGS =================
  function bindDesktopEvents() {
    on(dom.btnAddFiles, 'click', () => dom.fileInput?.click());
    on(dom.fileInput, 'change', (e) => { addPresentationFiles(e.target.files); e.target.value = ''; });

    on(dom.stageWrap, 'dragover', (e) => { e.preventDefault(); dom.dropHint.classList.remove('hidden'); });
    on(dom.stageWrap, 'dragleave', (e) => { if (!dom.stageWrap.contains(e.relatedTarget)) dom.dropHint.classList.add('hidden'); });
    on(dom.stageWrap, 'drop', (e) => { e.preventDefault(); dom.dropHint.classList.add('hidden'); addPresentationFiles(e.dataTransfer.files); });

    // PPTX Media & Animation controls (stage + fullscreen)
    on(dom.btnReplayAnim, 'click', () => executeMediaAction(getActiveDisplay(), 'REPLAY'));
    on(dom.btnMediaToggle, 'click', () => executeMediaAction(getActiveDisplay(), 'TOGGLE'));
    on(dom.btnMediaMute, 'click', () => executeMediaAction(getActiveDisplay(), 'MUTE'));
    on(dom.fsReplayAnim, 'click', () => executeMediaAction(getActiveDisplay(), 'REPLAY'));
    on(dom.fsMediaToggle, 'click', () => executeMediaAction(getActiveDisplay(), 'TOGGLE'));
    on(dom.fsMediaMute, 'click', () => executeMediaAction(getActiveDisplay(), 'MUTE'));

    // Desktop bottom notes font size controls
    on(dom.btnNoteFontDec, 'click', () => changeNoteFont(false, -1));
    on(dom.btnNoteFontInc, 'click', () => changeNoteFont(false, 1));

    on(dom.btnDetectScreens, 'click', detectScreens);
    on(dom.btnWakeLock, 'click', toggleWakeLock);
    on(dom.btnSlideSorter, 'click', openSlideSorter);
    on(dom.sorterClose, 'click', closeSlideSorter);
    on(dom.sorterModal, 'click', (e) => { if (e.target === dom.sorterModal) closeSlideSorter(); });

    on(dom.btnMobileModal, 'click', () => {
      dom.customBaseUrl.value = getDefaultBaseUrl();
      renderQrCode();
      ensureHostPeer();
      dom.mobileModal.classList.remove('hidden');
    });
    on(dom.mobileClose, 'click', () => dom.mobileModal.classList.add('hidden'));
    on(dom.mobileModal, 'click', (e) => { if (e.target === dom.mobileModal) dom.mobileModal.classList.add('hidden'); });
    on(dom.btnApplyUrl, 'click', () => {
      const val = dom.customBaseUrl.value.trim();
      if (val) localStorage.setItem(BASE_URL_KEY, val);
      else localStorage.removeItem(BASE_URL_KEY);
      renderQrCode();
      showToast('อัปเดตลิงก์ QR Code แล้ว');
    });
    on(dom.btnCopyUrl, 'click', async () => {
      const url = buildRemoteUrl();
      try { await navigator.clipboard.writeText(url); } catch (_) {
        const ta = document.createElement('textarea');
        ta.value = url; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove();
      }
      showToast('คัดลอกลิงก์แล้ว');
    });
    on(dom.btnEnterRemote, 'click', () => enterRemoteMode(''));

    const redrawActiveOverlay = (d) => {
      if (!dom.fsModal.classList.contains('hidden')) drawOverlayLayer(dom.fsOverlayCanvas, dom.fsWrap, fsRect, d);
      else drawOverlayLayer(dom.overlayCanvas, dom.stageWrap, stageRect, d);
    };
    const clearLaserIfOff = (d) => {
      if (state.tool !== 'laser' && state.laser[d.id]) {
        state.laser[d.id] = null;
        redrawActiveOverlay(d);
        syncLaserToProjector(d.id);
      }
    };

    on(dom.btnPrev, 'click', () => stepDisplay(getActiveDisplay(), -1));
    on(dom.btnNext, 'click', () => stepDisplay(getActiveDisplay(), 1));
    on(dom.btnZoomOut, 'click', () => { const d = getActiveDisplay(); setZoomAt(d, d.zoom - 0.25, undefined, undefined, dom.stageWrap, dom.baseCanvas, dom.overlayCanvas, stageRect, stageOrig, true); });
    on(dom.btnZoomReset, 'click', () => { const d = getActiveDisplay(); setZoomAt(d, 1, undefined, undefined, dom.stageWrap, dom.baseCanvas, dom.overlayCanvas, stageRect, stageOrig, true); });
    on(dom.btnZoomIn, 'click', () => { const d = getActiveDisplay(); setZoomAt(d, d.zoom + 0.25, undefined, undefined, dom.stageWrap, dom.baseCanvas, dom.overlayCanvas, stageRect, stageOrig, true); });

    on(dom.btnLaser, 'click', () => {
      const d = getActiveDisplay();
      state.tool = state.tool === 'laser' ? 'none' : 'laser';
      clearLaserIfOff(d);
      updateStageHeaderAndButtons(d);
    });
    on(dom.btnPen, 'click', () => {
      const d = getActiveDisplay();
      state.tool = state.tool === 'pen' ? 'none' : 'pen';
      clearLaserIfOff(d);
      updateStageHeaderAndButtons(d);
    });
    on(dom.btnUndo, 'click', () => {
      const d = getActiveDisplay();
      const key = strokeKey(d);
      if (state.strokes[key]?.length) {
        state.strokes[key].pop();
        redrawActiveOverlay(d);
        syncProjector(d);
      }
    });
    on(dom.btnClearDraw, 'click', () => {
      const d = getActiveDisplay();
      delete state.strokes[strokeKey(d)];
      redrawActiveOverlay(d);
      syncProjector(d);
    });

    on(dom.btnLock, 'click', () => { const d = getActiveDisplay(); d.locked = !d.locked; onDisplayChanged(d, { reRender: false, pushRemote: true }); });
    on(dom.btnBlack, 'click', () => { const d = getActiveDisplay(); d.black = !d.black; if (d.black) d.white = false; onDisplayChanged(d, { reRender: false, pushRemote: true }); });
    on(dom.btnWhite, 'click', () => { const d = getActiveDisplay(); d.white = !d.white; if (d.white) d.black = false; onDisplayChanged(d, { reRender: false, pushRemote: true }); });

    on(dom.btnFullModal, 'click', () => {
      dom.fsModal.classList.remove('hidden');
      dom.fsModal.focus();
      requestAnimationFrame(() => renderFullscreenStage(false));
    });
    on(dom.fsClose, 'click', () => {
      dom.fsModal.classList.add('hidden');
      clearPptxLayer(dom.fsPptxLayer, true);
      renderMainStage(false);
    });
    on(dom.fsPrev, 'click', () => stepDisplay(getActiveDisplay(), -1));
    on(dom.fsNext, 'click', () => stepDisplay(getActiveDisplay(), 1));
    on(dom.fsZoomOut, 'click', () => { const d = getActiveDisplay(); setZoomAt(d, d.zoom - 0.25, undefined, undefined, dom.fsWrap, dom.fsBaseCanvas, dom.fsOverlayCanvas, fsRect, fsOrig, true); });
    on(dom.fsZoomReset, 'click', () => { const d = getActiveDisplay(); setZoomAt(d, 1, undefined, undefined, dom.fsWrap, dom.fsBaseCanvas, dom.fsOverlayCanvas, fsRect, fsOrig, true); });
    on(dom.fsZoomIn, 'click', () => { const d = getActiveDisplay(); setZoomAt(d, d.zoom + 0.25, undefined, undefined, dom.fsWrap, dom.fsBaseCanvas, dom.fsOverlayCanvas, fsRect, fsOrig, true); });
    on(dom.fsLock, 'click', () => { const d = getActiveDisplay(); d.locked = !d.locked; onDisplayChanged(d, { reRender: false, pushRemote: true }); });
    on(dom.fsBlack, 'click', () => { const d = getActiveDisplay(); d.black = !d.black; if (d.black) d.white = false; onDisplayChanged(d, { reRender: false, pushRemote: true }); });
    on(dom.fsWhite, 'click', () => { const d = getActiveDisplay(); d.white = !d.white; if (d.white) d.black = false; onDisplayChanged(d, { reRender: false, pushRemote: true }); });

    on(dom.btnAddDisplay, 'click', () => {
      const nextChar = String.fromCharCode(65 + state.displays.length);
      state.displays.push(makeDisplay(nextChar));
      renderDisplayCards(true);
      sendHostMeta();
      pushAllDisplaysToRemote(true, null);
    });

    on(dom.noteInput, 'input', () => {
      const d = getActiveDisplay();
      const key = strokeKey(d);
      if (!key) return;
      state.notes[key] = dom.noteInput.value;
      saveNotes();
      scheduleNoteSync(d.id);
    });

    on(dom.btnTimerToggle, 'click', () => {
      if (state.timer.running) {
        clearInterval(state.timer.iv);
        state.timer.running = false;
        dom.btnTimerToggle.textContent = 'เริ่ม';
      } else {
        state.timer.running = true;
        dom.btnTimerToggle.textContent = 'พัก';
        state.timer.iv = setInterval(() => { state.timer.sec++; dom.timerText.textContent = formatTimer(state.timer.sec); }, 1000);
      }
    });
    on(dom.btnTimerReset, 'click', () => {
      clearInterval(state.timer.iv);
      state.timer.running = false;
      state.timer.sec = 0;
      dom.timerText.textContent = '00:00';
      dom.btnTimerToggle.textContent = 'เริ่ม';
    });

    on(window, 'keydown', (e) => {
      if (state.remoteActive || e.target.closest('input, textarea, select')) return;
      const d = getActiveDisplay();
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.code === 'KeyZ') { e.preventDefault(); dom.btnUndo.click(); return; }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.code === 'Escape') {
        const wasFs = !dom.fsModal.classList.contains('hidden');
        dom.fsModal.classList.add('hidden');
        closeSlideSorter();
        dom.mobileModal.classList.add('hidden');
        if (wasFs) {
          clearPptxLayer(dom.fsPptxLayer, true);
          renderMainStage(false);
        }
        return;
      }
      const inFs = !dom.fsModal.classList.contains('hidden');
      const zWrap = inFs ? dom.fsWrap : dom.stageWrap;
      const zBase = inFs ? dom.fsBaseCanvas : dom.baseCanvas;
      const zOver = inFs ? dom.fsOverlayCanvas : dom.overlayCanvas;
      const zRect = inFs ? fsRect : stageRect;
      const zOrig = inFs ? fsOrig : stageOrig;
      if (e.code === 'ArrowRight' || e.code === 'Space' || e.code === 'PageDown') { e.preventDefault(); stepDisplay(d, 1); }
      else if (e.code === 'ArrowLeft' || e.code === 'PageUp') { e.preventDefault(); stepDisplay(d, -1); }
      else if (e.code === 'KeyL') { d.locked = !d.locked; onDisplayChanged(d, { reRender: false, pushRemote: true }); }
      else if (e.code === 'KeyB') { d.black = !d.black; if (d.black) d.white = false; onDisplayChanged(d, { reRender: false, pushRemote: true }); }
      else if (e.code === 'KeyW') { d.white = !d.white; if (d.white) d.black = false; onDisplayChanged(d, { reRender: false, pushRemote: true }); }
      else if (e.code === 'KeyP') { state.tool = state.tool === 'laser' ? 'none' : 'laser'; clearLaserIfOff(d); updateStageHeaderAndButtons(d); }
      else if (e.code === 'KeyC') { dom.btnClearDraw.click(); }
      else if (e.code === 'KeyG') { openSlideSorter(); }
      else if (e.code === 'KeyR') { executeMediaAction(d, 'REPLAY'); }
      else if (e.code === 'Equal' || e.code === 'NumpadAdd') { setZoomAt(d, d.zoom + 0.25, undefined, undefined, zWrap, zBase, zOver, zRect, zOrig, true); }
      else if (e.code === 'Minus' || e.code === 'NumpadSubtract') { setZoomAt(d, d.zoom - 0.25, undefined, undefined, zWrap, zBase, zOver, zRect, zOrig, true); }
      else if (e.code === 'Digit0' || e.code === 'Numpad0') { setZoomAt(d, 1, undefined, undefined, zWrap, zBase, zOver, zRect, zOrig, true); }
    });

    bindStagePointers(dom.stageWrap, dom.overlayCanvas, dom.baseCanvas, () => stageRect, () => stageOrig, false);
    bindStagePointers(dom.fsWrap, dom.fsOverlayCanvas, dom.fsBaseCanvas, () => fsRect, () => fsOrig, true);

    // Debounced, size-guarded ResizeObserver (prevents infinite resize loops)
    if ('ResizeObserver' in window) {
      new ResizeObserver(() => {
        if (state.remoteActive) return;
        const sz = safeBoxSize(dom.stageWrap);
        if (Math.abs(sz.w - lastStageSize.w) < 2 && Math.abs(sz.h - lastStageSize.h) < 2) return;
        clearTimeout(stageResizeTimer);
        stageResizeTimer = setTimeout(renderMainStage, 150);
      }).observe(dom.stageWrap);

      new ResizeObserver(() => {
        if (state.remoteActive || dom.fsModal.classList.contains('hidden')) return;
        const sz = safeBoxSize(dom.fsWrap);
        if (Math.abs(sz.w - lastFsSize.w) < 2 && Math.abs(sz.h - lastFsSize.h) < 2) return;
        clearTimeout(fsResizeTimer);
        fsResizeTimer = setTimeout(renderFullscreenStage, 150);
      }).observe(dom.fsWrap);
    } else {
      on(window, 'resize', () => {
        if (state.remoteActive) return;
        clearTimeout(stageResizeTimer);
        stageResizeTimer = setTimeout(renderMainStage, 150);
      });
    }

    on(window, 'resize', () => {
      if (state.remoteActive) {
        for (const id of splitPaneEls.keys()) applyPaneTransform(id);
      }
    });
  }

  // ================= INIT =================
  function init() {
    applyNoteFontSizes();
    setupBroadcast();
    bindDesktopEvents();
    bindRemoteEvents();
    renderDeckList(true);
    renderDisplayCards(true);
    renderSlidePlaylist();

    const remoteRoom = new URLSearchParams(window.location.search).get('remote');
    if (remoteRoom) enterRemoteMode(remoteRoom);
    else renderMainStage();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
