(() => {
  'use strict';

  const PDF_CDN = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/';
  const DB_NAME = 'SlideDeckProDB';
  const DB_STORE = 'decks';
  const CHANNEL_NAME = 'slidedeck_pro_v1';
  const NOTES_KEY = 'slidedeck_notes_v1';
  const BASE_URL_KEY = 'slidedeck_qr_base_v1';
  const REMOTE_STYLE_ID = 'remoteViewportFixStyle';
  const MAX_REMOTE_DATA_URL = 90000;
  const MAX_REMOTE_CACHE = 30;
  const REMOTE_RETRY_DELAYS = [1500, 3000, 5000, 8000, 12000];

  const $ = (id) => document.getElementById(id);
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
    stageLockBadge: $('stageLockBadge'),
    stageWrap: $('stageWrap'),
    baseCanvas: $('baseCanvas'),
    overlayCanvas: $('overlayCanvas'),
    emptyStage: $('emptyStage'),
    dropHint: $('dropHint'),
    btnPrev: $('btnPrev'),
    pageCounter: $('pageCounter'),
    btnNext: $('btnNext'),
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
    fsModal: $('fsModal'),
    fsWrap: $('fsWrap'),
    fsBaseCanvas: $('fsBaseCanvas'),
    fsOverlayCanvas: $('fsOverlayCanvas'),
    fsPageInfo: $('fsPageInfo'),
    fsPrev: $('fsPrev'),
    fsNext: $('fsNext'),
    fsZoomOut: $('fsZoomOut'),
    fsZoomReset: $('fsZoomReset'),
    fsZoomIn: $('fsZoomIn'),
    fsLock: $('fsLock'),
    fsBlack: $('fsBlack'),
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
    btnOpenRemoteSelf: $('btnOpenRemoteSelf'),
    toast: $('toast'),
    // Mobile / Tablet Remote
    rmRoomStatus: $('rmRoomStatus'),
    rmBackToHost: $('rmBackToHost'),
    rmTargets: $('rmTargets'),
    rmJoinBox: $('rmJoinBox'),
    rmJoinInput: $('rmJoinInput'),
    rmJoinBtn: $('rmJoinBtn'),
    rmJoinError: $('rmJoinError'),
    rmPreviewWrap: $('rmPreviewWrap'),
    rmPreviewImg: $('rmPreviewImg'),
    rmPreviewEmpty: $('rmPreviewEmpty'),
    rmBadge: $('rmBadge'),
    rmPanHint: $('rmPanHint'),
    rmPreviewLaserDot: $('rmPreviewLaserDot'),
    rmZoomOut: $('rmZoomOut'),
    rmZoomReset: $('rmZoomReset'),
    rmZoomIn: $('rmZoomIn'),
    rmPageInfo: $('rmPageInfo'),
    rmTabPad: $('rmTabPad'),
    rmTabNote: $('rmTabNote'),
    rmNoteDot: $('rmNoteDot'),
    rmPadPanel: $('rmPadPanel'),
    rmTouchpad: $('rmTouchpad'),
    rmPadImg: $('rmPadImg'),
    rmPadLabel: $('rmPadLabel'),
    rmLaserDot: $('rmLaserDot'),
    rmNotePanel: $('rmNotePanel'),
    rmNoteText: $('rmNoteText'),
    rmPrev: $('rmPrev'),
    rmBlack: $('rmBlack'),
    rmLock: $('rmLock'),
    rmNext: $('rmNext')
  };

  // ================= STATE =================
  const state = {
    decks: [], // { id, name, size, pageCount }
    displays: [
      makeDisplay('A'),
      makeDisplay('B')
    ],
    activeDisplayId: 'A',
    tool: 'none', // 'none' | 'laser' | 'pen'
    screens: [],
    notes: loadNotes(),
    strokes: {}, // key `${deckId}:${page}` -> [{ color, width, points }]
    laser: {}, // displayId -> { active, x, y }
    timer: { running: false, sec: 0, iv: null },
    wakeLock: null,
    roomCode: genRoomCode(),
    peerHost: null,
    remoteConns: new Set(),
    remoteTarget: 'SPLIT', // 'SPLIT' (A top / B bottom) | 'A' | 'B' | ... | 'ALL'
    remoteClient: {
      peer: null,
      conn: null,
      zoom: 1,
      panX: 0,
      panY: 0,
      locked: false,
      black: false,
      page: 0,
      total: 0,
      displays: ['A', 'B'],
      shownKey: '',
      expectedKey: '',
      loading: false,
      panes: {} // displayId -> pane state
    }
  };

  const pdfDocs = new Map(); // deckId -> PDFDocumentProxy
  const memBuffers = new Map(); // fallback only if IndexedDB fails
  const popWins = new Map(); // displayId -> Window
  const onlineProjectors = new Set();
  const remotePreviewCache = new Map(); // `${deckId}:${page}` -> compact JPEG dataUrl
  const remoteFallbackTimers = new Map(); // displayId -> timeoutId
  const remoteRetryTimers = new Map(); // displayId -> timeoutId
  const remoteRenderQueue = new Map(); // displayId -> { displayId, seq, targetConn }
  const remotePrefetchQueue = new Map(); // `${deckId}:${page}` -> { deckId, page }
  const splitPaneEls = new Map(); // displayId -> refs inside #rmSplitView

  const remoteEncCanvas = document.createElement('canvas'); // PDF.js render canvas for remote preview
  const remoteOutCanvas = document.createElement('canvas'); // Crop/resize JPEG encoder canvas

  let stageRect = null;
  let stageOrig = { w: 1920, h: 1080 };
  let stageTask = null;
  let stageGen = 0;

  let fsRect = null;
  let fsOrig = { w: 1920, h: 1080 };
  let fsTask = null;
  let fsGen = 0;

  let nextTask = null;
  let nextGen = 0;
  let nextPreviewTimer = null;
  let noteSyncTimer = null;
  let prefetchScheduleTimer = null;
  let wheelTimer = null;
  let toastTimer = null;

  let thumbQueue = [];
  let thumbRunning = false;
  let slideThumbObserver = null;
  let sorterThumbObserver = null;

  let remotePreviewSeq = 0;
  let remoteRenderBusy = false;
  let remoteRenderTask = null;
  let remoteRenderJob = null; // { kind: 'live' | 'prefetch', displayId, deckId, page }

  let remoteFixActive = false;
  let remoteModifiedAncestors = [];
  let splitViewEl = null;
  let splitHostContainer = null;
  let singleLoadingEl = null;
  let lastSlideAspect = 16 / 9;
  let lastPadExtraH = 16;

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

  function clamp(v, min, max) {
    return Math.max(min, Math.min(max, v));
  }

  function showToast(msg) {
    dom.toast.textContent = msg;
    dom.toast.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => dom.toast.classList.add('hidden'), 2200);
  }

  function getActiveDisplay() {
    return state.displays.find((d) => d.id === state.activeDisplayId) || state.displays[0];
  }

  function getDisplayById(id) {
    return state.displays.find((d) => d.id === id) || null;
  }

  function getDeckById(id) {
    return state.decks.find((d) => d.id === id) || null;
  }

  function strokeKey(d) {
    return d && d.deckId ? `${d.deckId}:${d.page}` : '';
  }

  function isHostRenderActive() {
    return Boolean(stageTask || fsTask);
  }

  function isHighPriorityBusy() {
    return Boolean(stageTask || fsTask || remoteRenderQueue.size > 0 || (remoteRenderJob && remoteRenderJob.kind === 'live'));
  }

  function loadNotes() {
    try { return JSON.parse(localStorage.getItem(NOTES_KEY) || '{}'); } catch (_) { return {}; }
  }

  function saveNotes() {
    try { localStorage.setItem(NOTES_KEY, JSON.stringify(state.notes)); } catch (_) {}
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

  function computeEffDpr(stageW, stageH) {
    const dpr = window.devicePixelRatio || 1;
    const target = dpr < 1.5 ? 2 : Math.min(dpr, 2.25);
    const cap = Math.min(3840 / Math.max(1, stageW), 2160 / Math.max(1, stageH));
    return Math.max(1, Math.min(target, cap));
  }

  function waitForGlobal(name, timeout = 12000) {
    if (window[name]) return Promise.resolve(window[name]);
    return new Promise((resolve, reject) => {
      const t0 = Date.now();
      const iv = setInterval(() => {
        if (window[name]) {
          clearInterval(iv);
          resolve(window[name]);
        } else if (Date.now() - t0 > timeout) {
          clearInterval(iv);
          reject(new Error(`โหลด ${name} ไม่สำเร็จ`));
        }
      }, 80);
    });
  }

  async function ensurePdfLib() {
    const lib = await waitForGlobal('pdfjsLib');
    lib.GlobalWorkerOptions.workerSrc = `${PDF_CDN}build/pdf.worker.min.js`;
    return lib;
  }

  function safeSendConn(conn, msg) {
    if (!conn || !conn.open) return false;
    try {
      conn.send(msg);
      return true;
    } catch (err) {
      console.warn('[Peer send]', err);
      return false;
    }
  }

  async function sendImageConnSafe(conn, msg) {
    if (!conn || !conn.open) return false;
    const dc = conn.dataChannel;
    const t0 = Date.now();
    // Respect WebRTC DataChannel backpressure so large slides never stall the socket
    while (dc && dc.readyState === 'open' && dc.bufferedAmount > 262144 && (Date.now() - t0) < 1200) {
      await new Promise((r) => setTimeout(r, 60));
    }
    return safeSendConn(conn, msg);
  }

  function broadcastToRemotes(msg, targetConn) {
    if (targetConn) {
      safeSendConn(targetConn, msg);
      return;
    }
    for (const c of Array.from(state.remoteConns)) {
      if (!c.open) {
        state.remoteConns.delete(c);
        continue;
      }
      safeSendConn(c, msg);
    }
  }

  function broadcastImageToRemotes(msg, targetConn) {
    if (targetConn) {
      sendImageConnSafe(targetConn, msg);
      return;
    }
    for (const c of Array.from(state.remoteConns)) {
      if (!c.open) {
        state.remoteConns.delete(c);
        continue;
      }
      sendImageConnSafe(c, msg);
    }
  }

  function setRemotePreviewCache(key, dataUrl) {
    if (!key || !dataUrl) return;
    if (remotePreviewCache.has(key)) remotePreviewCache.delete(key);
    remotePreviewCache.set(key, dataUrl);
    while (remotePreviewCache.size > MAX_REMOTE_CACHE) {
      const oldestKey = remotePreviewCache.keys().next().value;
      remotePreviewCache.delete(oldestKey);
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

  // Strictly keeps WebRTC JPEG payloads compact (<= 90KB) even on dense photographic PDFs
  function encodeCanvasToSafeJpeg(srcCanvas, sx, sy, sw, sh) {
    if (!srcCanvas || sw < 2 || sh < 2) return null;
    const profiles = [
      { maxDim: 720, quality: 0.72 },
      { maxDim: 600, quality: 0.62 },
      { maxDim: 480, quality: 0.52 },
      { maxDim: 380, quality: 0.42 }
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
        const db = req.result;
        if (!db.objectStoreNames.contains(DB_STORE)) {
          db.createObjectStore(DB_STORE, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function dbPutDeck(rec) {
    try {
      const db = await openDb();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(DB_STORE, 'readwrite');
        tx.objectStore(DB_STORE).put({
          id: rec.id,
          name: rec.name,
          size: rec.size,
          pageCount: rec.pageCount,
          buffer: rec.buffer
        });
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
      });
    } catch (_) {
      // Only keep in-memory fallback if IndexedDB failed (avoids doubling RAM on huge PDFs)
      memBuffers.set(rec.id, rec.buffer.slice(0));
      showToast('โหมดส่วนตัวอาจแชร์ไฟล์ไปหน้าจอแยกไม่ได้');
    }
  }

  async function dbDeleteDeck(deckId) {
    memBuffers.delete(deckId);
    try {
      const db = await openDb();
      await new Promise((resolve) => {
        const tx = db.transaction(DB_STORE, 'readwrite');
        tx.objectStore(DB_STORE).delete(deckId);
        tx.oncomplete = resolve;
        tx.onerror = resolve;
      });
    } catch (_) {}
  }

  // ================= BROADCAST SYNC =================
  function serializeDisplay(d) {
    const deck = getDeckById(d.deckId);
    return {
      id: d.id,
      label: d.label,
      deckId: d.deckId,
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
    bc.postMessage({
      type: 'STATE_SYNC',
      displayId: d.id,
      state: serializeDisplay(d)
    });
  }

  function syncLaserToProjector(displayId) {
    if (!bc) return;
    bc.postMessage({
      type: 'LASER_UPDATE',
      displayId,
      laser: state.laser[displayId] || null
    });
  }

  function setupBroadcast() {
    if (!bc) return;
    bc.onmessage = (ev) => {
      const msg = ev.data || {};
      if (msg.type === 'PROJECTOR_READY') {
        onlineProjectors.add(msg.displayId);
        const d = getDisplayById(msg.displayId);
        if (d) syncProjector(d);
        renderDisplayCards();
      } else if (msg.type === 'PROJECTOR_CLOSED') {
        onlineProjectors.delete(msg.displayId);
        renderDisplayCards();
      } else if (msg.type === 'PROJECTOR_ACTION') {
        const d = getDisplayById(msg.displayId);
        if (!d) return;
        const p = msg.payload || {};
        switch (msg.action) {
          case 'STEP':
            stepDisplay(d, p.delta || 1);
            break;
          case 'SET_ZOOM':
            if (p.deckId && p.deckId !== d.deckId) break;
            if (typeof p.page === 'number' && p.page !== d.page) break;
            d.zoom = clamp(p.zoom || 1, 1, 4);
            d.panX = d.zoom <= 1.005 ? 0 : (p.panX || 0);
            d.panY = d.zoom <= 1.005 ? 0 : (p.panY || 0);
            onDisplayChanged(d, true, true);
            break;
          case 'SET_PAN':
            if (p.deckId && p.deckId !== d.deckId) break;
            if (typeof p.page === 'number' && p.page !== d.page) break;
            d.panX = p.panX || 0;
            d.panY = p.panY || 0;
            onDisplayChanged(d, true, true);
            break;
          case 'TOGGLE_LOCK':
            d.locked = !d.locked;
            onDisplayChanged(d, false, true);
            break;
          case 'TOGGLE_BLACK':
            d.black = !d.black;
            if (d.black) d.white = false;
            onDisplayChanged(d, false, true);
            break;
          case 'TOGGLE_WHITE':
            d.white = !d.white;
            if (d.white) d.black = false;
            onDisplayChanged(d, false, true);
            break;
        }
      }
    };
  }

  // ================= DECK MANAGEMENT =================
  async function addPdfFiles(fileList) {
    const files = Array.from(fileList || []).filter((f) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name));
    if (!files.length) {
      showToast('กรุณาเลือกไฟล์ PDF เท่านั้น');
      return;
    }
    let lib;
    try {
      lib = await ensurePdfLib();
    } catch (_) {
      showToast('โหลดตัวอ่าน PDF ไม่สำเร็จ');
      return;
    }

    for (const file of files) {
      try {
        const raw = await file.arrayBuffer();
        const doc = await lib.getDocument({
          data: new Uint8Array(raw.slice(0)),
          cMapUrl: `${PDF_CDN}cmaps/`,
          cMapPacked: true,
          standardFontDataUrl: `${PDF_CDN}standard_fonts/`,
          useSystemFonts: true
        }).promise;
        const id = `deck_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
        const rec = { id, name: file.name, size: file.size, pageCount: doc.numPages, buffer: raw };
        await dbPutDeck(rec);
        pdfDocs.set(id, doc);
        state.decks.push({ id, name: file.name, size: file.size, pageCount: doc.numPages });

        let assignedActive = false;
        for (const d of state.displays) {
          if (!d.deckId) {
            d.deckId = id;
            d.page = 1;
            d.total = doc.numPages;
            d.zoom = 1;
            d.panX = 0;
            d.panY = 0;
            if (d.id === state.activeDisplayId) assignedActive = true;
            syncProjector(d);
          }
        }
        if (!assignedActive && files.length === 1) {
          const ad = getActiveDisplay();
          ad.deckId = id;
          ad.page = 1;
          ad.total = doc.numPages;
          ad.zoom = 1;
          ad.panX = 0;
          ad.panY = 0;
          syncProjector(ad);
        }
        showToast(`เพิ่มไฟล์ ${file.name} (${doc.numPages} หน้า)`);
      } catch (err) {
        console.error(err);
        showToast(`เปิดไฟล์ ${file.name} ไม่ได้`);
      }
    }

    renderDeckList();
    renderDisplayCards();
    renderSlidePlaylist();
    refreshActiveViews();
  }

  async function deleteDeck(deckId) {
    const idx = state.decks.findIndex((d) => d.id === deckId);
    if (idx === -1) return;
    const removed = state.decks.splice(idx, 1)[0];

    const doc = pdfDocs.get(deckId);
    if (doc) {
      try { doc.destroy(); } catch (_) {}
      pdfDocs.delete(deckId);
    }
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

    renderDeckList();
    renderDisplayCards();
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
    onDisplayChanged(display, true, true);
    if (display.id === state.activeDisplayId) renderSlidePlaylist();
    renderDeckList();
    renderDisplayCards();
  }

  // ================= VECTOR RENDERING =================
  function cancelNextPreview() {
    clearTimeout(nextPreviewTimer);
    if (nextTask) {
      try { nextTask.cancel(); } catch (_) {}
      nextTask = null;
    }
  }

  async function renderPdfToCanvas({ doc, deckId, pageNum, canvas, overlayCanvas, wrap, zoom, panX, panY, surround, genRef, taskRef, setRect, setOrig, drawOverlayFn, onDone }) {
    if (!doc || !wrap) {
      const ctx = canvas.getContext('2d');
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      setRect(null);
      if (drawOverlayFn) drawOverlayFn();
      return;
    }

    const stageW = Math.max(1, wrap.clientWidth);
    const stageH = Math.max(1, wrap.clientHeight);
    if (stageW < 10 || stageH < 10) return;

    const myGen = genRef.next();
    taskRef.cancel();

    const tmp = document.createElement('canvas');
    try {
      const page = await doc.getPage(clamp(pageNum, 1, doc.numPages));
      if (myGen !== genRef.current()) return;

      const baseVp = page.getViewport({ scale: 1 });
      setOrig({ w: baseVp.width, h: baseVp.height });
      const rect = computeRect(stageW, stageH, baseVp.width, baseVp.height, zoom, panX, panY);
      const effDpr = computeEffDpr(stageW, stageH);
      const bw = Math.max(1, Math.round(stageW * effDpr));
      const bh = Math.max(1, Math.round(stageH * effDpr));
      const vp = page.getViewport({ scale: rect.fitScale * zoom * effDpr });

      tmp.width = bw;
      tmp.height = bh;
      const tctx = tmp.getContext('2d', { alpha: false });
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
        transform: [1, 0, 0, 1, rx, ry]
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
        bctx.drawImage(tmp, 0, 0);
        canvas.style.transform = '';
        if (overlayCanvas) overlayCanvas.style.transform = '';
        setRect(rect);
        if (drawOverlayFn) drawOverlayFn();
        if (typeof onDone === 'function') {
          onDone({ canvas, deckId, pageNum, zoom, rx, ry, rw, rh });
        }
      }
    } catch (err) {
      if (err && err.name === 'RenderingCancelledException') return;
      console.error('[Render]', err);
    } finally {
      tmp.width = 0;
      tmp.height = 0;
      if (myGen === genRef.current()) taskRef.clear();
    }
  }

  function handleHostRenderedForRemote(info) {
    if (!info || Math.abs(info.zoom - 1) >= 0.01) return;
    const key = `${info.deckId}:${info.pageNum}`;

    // Always capture compact JPEG when remote is connected (reuses host work for 0 extra PDF cost)
    if (!state.remoteConns.size) return;

    let dataUrl = remotePreviewCache.get(key) || null;
    if (!dataUrl) {
      dataUrl = encodeCanvasToSafeJpeg(info.canvas, info.rx, info.ry, info.rw, info.rh);
      if (dataUrl) setRemotePreviewCache(key, dataUrl);
    }
    if (!dataUrl) return;

    // Push to EVERY display currently showing this deckId + pageNum
    for (const d of state.displays) {
      if (d.deckId === info.deckId && d.page === info.pageNum) {
        if (state.remoteTarget === 'SPLIT' || state.remoteTarget === 'ALL' || state.remoteTarget === d.id) {
          const fb = remoteFallbackTimers.get(d.id);
          if (fb) {
            clearTimeout(fb);
            remoteFallbackTimers.delete(d.id);
          }
          remoteRenderQueue.delete(d.id);
          sendRemotePayload(d, dataUrl, ++remotePreviewSeq, null);
        }
      }
    }
    scheduleIdleRemotePrefetch();
  }

  function drawOverlayLayer(canvas, wrap, rect, display) {
    const stageW = Math.max(1, wrap.clientWidth);
    const stageH = Math.max(1, wrap.clientHeight);
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const ow = Math.round(stageW * dpr);
    const oh = Math.round(stageH * dpr);
    if (canvas.width !== ow || canvas.height !== oh) {
      canvas.width = ow;
      canvas.height = oh;
    }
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
        if (idx === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();
    }
    ctx.restore();

    const laser = state.laser[display.id];
    if (laser && laser.active) {
      const lx = rect.left + laser.x * rect.drawW;
      const ly = rect.top + laser.y * rect.drawH;
      const grad = ctx.createRadialGradient(lx, ly, 1, lx, ly, 11);
      grad.addColorStop(0, 'rgba(255,255,255,0.95)');
      grad.addColorStop(0.28, 'rgba(239,68,68,0.95)');
      grad.addColorStop(0.6, 'rgba(239,68,68,0.35)');
      grad.addColorStop(1, 'rgba(239,68,68,0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(lx, ly, 11, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.beginPath();
      ctx.arc(lx, ly, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function scheduleNextPreview(d, doc) {
    cancelNextPreview();
    if (!doc || d.page >= doc.numPages) {
      dom.nextPreviewLabel.textContent = doc ? 'หน้าสุดท้าย' : '—';
      const ctx = dom.nextPreviewCanvas.getContext('2d');
      ctx.clearRect(0, 0, dom.nextPreviewCanvas.width, dom.nextPreviewCanvas.height);
      return;
    }
    dom.nextPreviewLabel.textContent = `หน้า ${d.page + 1}`;
    const targetDeckId = d.deckId;
    const targetPage = d.page;
    // Debounce next-slide thumbnail so rapid flipping never contends with current slide or remote preview
    nextPreviewTimer = setTimeout(() => {
      const cur = getActiveDisplay();
      if (!cur || cur.deckId !== targetDeckId || cur.page !== targetPage) return;
      if (isHighPriorityBusy()) {
        nextPreviewTimer = setTimeout(() => renderNextPreview(cur, doc), 280);
        return;
      }
      renderNextPreview(cur, doc);
    }, 260);
  }

  function renderMainStage() {
    if (remoteFixActive) return;
    // Cancel pending next-slide render first so it never collides with the new current page
    cancelNextPreview();

    const d = getActiveDisplay();
    const deck = getDeckById(d.deckId);
    dom.stageDisplayLabel.textContent = d.label;
    dom.stageDeckLabel.textContent = deck ? deck.name : 'ยังไม่ได้เลือกไฟล์';
    dom.stageLockBadge.classList.toggle('hidden', !d.locked);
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
    dom.noteInput.value = deck ? (state.notes[strokeKey(d)] || '') : '';

    const doc = deck ? pdfDocs.get(deck.id) : null;

    if (!dom.fsModal.classList.contains('hidden')) {
      renderFullscreenStage();
      scheduleNextPreview(d, doc);
      return;
    }

    renderPdfToCanvas({
      doc,
      deckId: d.deckId,
      pageNum: d.page,
      canvas: dom.baseCanvas,
      overlayCanvas: dom.overlayCanvas,
      wrap: dom.stageWrap,
      zoom: d.zoom,
      panX: d.panX,
      panY: d.panY,
      surround: '#f4f4f5',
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

    scheduleNextPreview(d, doc);
  }

  function renderFullscreenStage() {
    if (remoteFixActive) return;
    cancelNextPreview();
    const d = getActiveDisplay();
    const deck = getDeckById(d.deckId);
    dom.fsPageInfo.textContent = deck ? `${d.page} / ${deck.pageCount}` : '0 / 0';
    dom.fsZoomReset.textContent = `${Math.round(d.zoom * 100)}%`;
    dom.fsLock.classList.toggle('is-active', d.locked);
    dom.fsBlack.classList.toggle('is-active', d.black);

    const doc = deck ? pdfDocs.get(deck.id) : null;
    renderPdfToCanvas({
      doc,
      deckId: d.deckId,
      pageNum: d.page,
      canvas: dom.fsBaseCanvas,
      overlayCanvas: dom.fsOverlayCanvas,
      wrap: dom.fsWrap,
      zoom: d.zoom,
      panX: d.panX,
      panY: d.panY,
      surround: '#111111',
      genRef: { next: () => ++fsGen, current: () => fsGen },
      taskRef: {
        cancel: () => { if (fsTask) { try { fsTask.cancel(); } catch (_) {} fsTask = null; } },
        set: (t) => { fsTask = t; },
        clear: () => { fsTask = null; }
      },
      setRect: (r) => { fsRect = r; },
      setOrig: (o) => { fsOrig = o; },
      drawOverlayFn: () => drawOverlayLayer(dom.fsOverlayCanvas, dom.fsWrap, fsRect, d),
      onDone: handleHostRenderedForRemote
    });
  }

  async function renderNextPreview(d, doc) {
    const canvas = dom.nextPreviewCanvas;
    const ctx = canvas.getContext('2d');
    const nextGenId = ++nextGen;
    if (nextTask) { try { nextTask.cancel(); } catch (_) {} nextTask = null; }
    if (!doc || d.page >= doc.numPages) {
      dom.nextPreviewLabel.textContent = doc ? 'หน้าสุดท้าย' : '—';
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      return;
    }
    dom.nextPreviewLabel.textContent = `หน้า ${d.page + 1}`;
    try {
      const page = await doc.getPage(d.page + 1);
      if (nextGenId !== nextGen) return;
      const box = canvas.getBoundingClientRect();
      const w = Math.max(200, Math.min(480, Math.round(box.width * 1.5)));
      const h = Math.max(112, Math.min(270, Math.round(box.height * 1.5)));
      const vp0 = page.getViewport({ scale: 1 });
      const scale = Math.min(w / vp0.width, h / vp0.height);
      const vp = page.getViewport({ scale });
      canvas.width = w;
      canvas.height = h;
      ctx.fillStyle = '#fafafa';
      ctx.fillRect(0, 0, w, h);
      const tx = Math.round((w - vp.width) / 2);
      const ty = Math.round((h - vp.height) / 2);
      const task = page.render({ canvasContext: ctx, viewport: vp, transform: [1, 0, 0, 1, tx, ty] });
      nextTask = task;
      await task.promise;
    } catch (_) {} finally {
      if (nextGenId === nextGen) nextTask = null;
    }
  }

  // Lazy + priority-yielding thumbnail queue so huge PDFs never starve active slide or remote preview
  function enqueueThumb(canvas, doc, pageNum, maxWidth = 140) {
    thumbQueue.push({ canvas, doc, pageNum, maxWidth });
    if (!thumbRunning) pumpThumbs();
  }

  async function pumpThumbs() {
    thumbRunning = true;
    while (thumbQueue.length > 0) {
      // Yield whenever main stage, fullscreen, or live remote preview is rendering
      if (isHighPriorityBusy()) {
        await new Promise((r) => setTimeout(r, 140));
        continue;
      }
      const job = thumbQueue.shift();
      if (!job.canvas.isConnected) continue;
      try {
        const page = await job.doc.getPage(job.pageNum);
        if (!job.canvas.isConnected) continue;
        const vp0 = page.getViewport({ scale: 1 });
        const scale = job.maxWidth / Math.max(1, vp0.width);
        const vp = page.getViewport({ scale });
        job.canvas.width = Math.max(1, Math.round(vp.width));
        job.canvas.height = Math.max(1, Math.round(vp.height));
        const ctx = job.canvas.getContext('2d', { alpha: false });
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, job.canvas.width, job.canvas.height);
        await page.render({ canvasContext: ctx, viewport: vp }).promise;
      } catch (_) {}
      await new Promise((r) => setTimeout(r, 18));
    }
    thumbRunning = false;
  }

  // ================= UI LISTS =================
  function renderDeckList() {
    dom.deckCount.textContent = state.decks.length;
    if (!state.decks.length) {
      dom.deckList.innerHTML = '<div class="muted-empty">ยังไม่มีไฟล์ — กด “+ เพิ่มไฟล์ PDF” หรือลากไฟล์มาวางบนพื้นที่สไลด์</div>';
      return;
    }
    const ad = getActiveDisplay();
    dom.deckList.innerHTML = '';
    state.decks.forEach((deck) => {
      const item = document.createElement('div');
      item.className = `deck-item${ad.deckId === deck.id ? ' active' : ''}`;
      item.innerHTML = `
        <div class="deck-item-info">
          <div class="deck-item-name" title="${escapeHtml(deck.name)}">${escapeHtml(deck.name)}</div>
          <div class="deck-item-meta">${deck.pageCount} หน้า</div>
        </div>
        <button class="btn-danger-icon" type="button" title="ลบไฟล์นี้">✕</button>
      `;
      item.addEventListener('click', (e) => {
        if (e.target.closest('.btn-danger-icon')) {
          deleteDeck(deck.id);
          return;
        }
        assignDeckToDisplay(getActiveDisplay(), deck.id);
      });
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
      dom.slideList.innerHTML = '<div class="muted-empty">เลือกไฟล์ PDF เพื่อดูรายการหน้า</div>';
      return;
    }
    const doc = pdfDocs.get(deck.id);
    if (!doc) return;

    if (dom.slideList.dataset.deckId === deck.id && dom.slideList.children.length === deck.pageCount) {
      Array.from(dom.slideList.children).forEach((el, idx) => {
        el.classList.toggle('active', idx + 1 === d.page);
      });
      return;
    }

    thumbQueue = [];
    if (slideThumbObserver) {
      slideThumbObserver.disconnect();
      slideThumbObserver = null;
    }
    dom.slideList.dataset.deckId = deck.id;
    dom.slideList.innerHTML = '';

    const canObserve = ('IntersectionObserver' in window);
    if (canObserve) {
      slideThumbObserver = new IntersectionObserver((entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          const row = entry.target;
          if (row.dataset.thumbQueued === '1') return;
          row.dataset.thumbQueued = '1';
          slideThumbObserver.unobserve(row);
          const canvas = row.querySelector('canvas');
          const pNum = Number(row.dataset.page);
          if (canvas && pNum >= 1) enqueueThumb(canvas, doc, pNum, 140);
        });
      }, { root: dom.slideList, rootMargin: '240px 0px' });
    }

    for (let p = 1; p <= deck.pageCount; p++) {
      const row = document.createElement('div');
      row.className = `slide-item${p === d.page ? ' active' : ''}`;
      row.dataset.page = String(p);
      const thumbBox = document.createElement('div');
      thumbBox.className = 'slide-thumb';
      const c = document.createElement('canvas');
      thumbBox.appendChild(c);
      const info = document.createElement('div');
      info.innerHTML = `<div class="slide-item-title">หน้า ${p}</div><div class="slide-item-sub">${escapeHtml(deck.name)}</div>`;
      row.append(thumbBox, info);
      row.addEventListener('click', () => {
        const cur = getActiveDisplay();
        if (cur.locked) {
          showToast(`${cur.label} ถูกปักหมุดค้างอยู่`);
          return;
        }
        clearTimeout(wheelTimer);
        cur.page = p;
        cur.zoom = 1;
        cur.panX = 0;
        cur.panY = 0;
        onDisplayChanged(cur, true, true);
      });
      dom.slideList.appendChild(row);
      if (slideThumbObserver) {
        slideThumbObserver.observe(row);
      } else if (p <= 12) {
        enqueueThumb(c, doc, p, 140);
      }
    }
  }

  function renderDisplayCards() {
    dom.displayCards.innerHTML = '';
    state.displays.forEach((d) => {
      const deck = getDeckById(d.deckId);
      const online = onlineProjectors.has(d.id) || (popWins.get(d.id) && !popWins.get(d.id).closed);
      const card = document.createElement('div');
      card.className = `display-card${d.id === state.activeDisplayId ? ' active' : ''}`;

      const deckOptions = [
        `<option value="">— ยังไม่เลือกไฟล์ —</option>`,
        ...state.decks.map((dk) => `<option value="${dk.id}"${d.deckId === dk.id ? ' selected' : ''}>${escapeHtml(dk.name)}</option>`)
      ].join('');

      const screenOptions = state.screens.length > 0
        ? `<select class="select dc-screen" title="เลือกจอจริง">${['<option value="">ตำแหน่งอัตโนมัติ</option>', ...state.screens.map((sc, i) => `<option value="${i}"${String(d.screenIndex) === String(i) ? ' selected' : ''}>${escapeHtml(sc.label || `จอที่ ${i + 1}`)} (${sc.width}×${sc.height})</option>`)].join('')}</select>`
        : '';

      card.innerHTML = `
        <div class="dc-head">
          <div class="dc-title"><span class="dc-dot${online ? ' online' : ''}"></span>${d.label}</div>
          <div class="dc-controls">
            <button class="btn btn-xs dc-lock${d.locked ? ' is-active' : ''}" type="button" title="ปักหมุดค้าง">${d.locked ? 'ปลดหมุด' : 'ปักหมุด'}</button>
            <button class="btn btn-xs btn-primary dc-pop" type="button" title="เปิดหน้าต่างจอแยกอิสระ">↗ แยกจอ</button>
          </div>
        </div>
        <select class="select dc-deck">${deckOptions}</select>
        ${screenOptions}
        <div class="dc-meta">
          <span>${deck ? `หน้า ${d.page} / ${deck.pageCount} · ${Math.round(d.zoom * 100)}%` : 'ไม่มีไฟล์'}</span>
          <div class="tool-group">
            <button class="btn btn-xs dc-prev" type="button">◀</button>
            <button class="btn btn-xs dc-next" type="button">▶</button>
          </div>
        </div>
      `;

      card.addEventListener('click', (e) => {
        if (e.target.closest('button, select')) return;
        state.activeDisplayId = d.id;
        renderDisplayCards();
        renderDeckList();
        renderSlidePlaylist();
        renderMainStage();
      });
      card.querySelector('.dc-deck').addEventListener('change', (e) => assignDeckToDisplay(d, e.target.value));
      const scSel = card.querySelector('.dc-screen');
      if (scSel) scSel.addEventListener('change', (e) => { d.screenIndex = e.target.value; });
      card.querySelector('.dc-lock').addEventListener('click', () => {
        d.locked = !d.locked;
        onDisplayChanged(d, false, true);
      });
      card.querySelector('.dc-pop').addEventListener('click', () => openProjector(d));
      card.querySelector('.dc-prev').addEventListener('click', () => stepDisplay(d, -1));
      card.querySelector('.dc-next').addEventListener('click', () => stepDisplay(d, 1));

      dom.displayCards.appendChild(card);
    });
  }

  function escapeHtml(s) {
    return String(s || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  // ================= DISPLAY ACTIONS =================
  function onDisplayChanged(d, reRenderStage = true, forcePushRemote = false) {
    syncProjector(d);
    renderDisplayCards();
    if (d.id === state.activeDisplayId) {
      if (reRenderStage) renderMainStage();
      else {
        dom.stageLockBadge.classList.toggle('hidden', !d.locked);
        dom.btnLock.classList.toggle('is-active', d.locked);
        dom.btnBlack.classList.toggle('is-active', d.black);
        dom.btnWhite.classList.toggle('is-active', d.white);
      }
      renderSlidePlaylist();
    }
    if (forcePushRemote || state.remoteTarget === 'SPLIT' || state.remoteTarget === 'ALL' || d.id === state.remoteTarget) {
      pushRemoteUpdateImmediate(d.id, reRenderStage);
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
    onDisplayChanged(d, true, true);
  }

  function setZoomAt(d, newZoom, focusClientX, focusClientY, wrapEl, rectObj, origObj) {
    const z = clamp(newZoom, 1, 4);
    if (!d.deckId || !rectObj || !wrapEl) {
      d.zoom = z;
      d.panX = 0;
      d.panY = 0;
      onDisplayChanged(d, true, true);
      return;
    }
    const stageW = Math.max(1, wrapEl.clientWidth);
    const stageH = Math.max(1, wrapEl.clientHeight);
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

    const targetDeckId = d.deckId;
    const targetPage = d.page;
    clearTimeout(wheelTimer);
    wheelTimer = setTimeout(() => {
      if (d.deckId === targetDeckId && d.page === targetPage) {
        onDisplayChanged(d, true, true);
      }
    }, 45);
  }

  function openProjector(d) {
    let features = 'popup=yes,width=1280,height=720,left=80,top=80';
    if (d.screenIndex !== '' && state.screens[Number(d.screenIndex)]) {
      const sc = state.screens[Number(d.screenIndex)];
      features = `popup=yes,left=${sc.availLeft},top=${sc.availTop},width=${sc.availWidth},height=${sc.availHeight}`;
    }
    const url = `./projector.html?display=${encodeURIComponent(d.id)}`;
    const win = window.open(url, `slidedeck_proj_${d.id}`, features);
    if (!win) {
      showToast('เบราว์เซอร์บล็อกหน้าต่างป๊อปอัป — กรุณาอนุญาต Pop-up');
      return;
    }
    popWins.set(d.id, win);
    win.focus();
    setTimeout(() => syncProjector(d), 500);
    renderDisplayCards();
  }

  async function detectScreens() {
    if (!('getScreenDetails' in window)) {
      showToast('เบราว์เซอร์นี้ยังไม่รองรับ Window Management API (ใช้ Chrome/Edge)');
      return;
    }
    try {
      const details = await window.getScreenDetails();
      state.screens = details.screens || [];
      renderDisplayCards();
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
    if (!('wakeLock' in navigator)) {
      showToast('เบราว์เซอร์นี้ไม่รองรับ Wake Lock');
      return;
    }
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

  // ================= STAGE INTERACTION (PAN, PEN, LASER) =================
  function bindStagePointers(wrapEl, overlayEl, baseEl, getRect, getOrig, isFullscreen) {
    let draggingPan = null;
    let drawing = null;
    let lastLaserTs = 0;

    wrapEl.addEventListener('wheel', (e) => {
      const d = getActiveDisplay();
      if (!d.deckId) return;
      e.preventDefault();
      setZoomAt(d, d.zoom + (e.deltaY < 0 ? 0.25 : -0.25), e.clientX, e.clientY, wrapEl, getRect(), getOrig());
    }, { passive: false });

    wrapEl.addEventListener('dblclick', (e) => {
      const d = getActiveDisplay();
      if (!d.deckId || state.tool === 'pen') return;
      if (d.zoom > 1.05) setZoomAt(d, 1, undefined, undefined, wrapEl, getRect(), getOrig());
      else setZoomAt(d, 2, e.clientX, e.clientY, wrapEl, getRect(), getOrig());
    });

    wrapEl.addEventListener('pointerdown', (e) => {
      const d = getActiveDisplay();
      const rect = getRect();
      if (!d.deckId || !rect) return;

      if (state.tool === 'pen' && !isFullscreen) {
        const box = wrapEl.getBoundingClientRect();
        const x = clamp((e.clientX - box.left - rect.left) / rect.drawW, 0, 1);
        const y = clamp((e.clientY - box.top - rect.top) / rect.drawH, 0, 1);
        const key = strokeKey(d);
        if (!state.strokes[key]) state.strokes[key] = [];
        drawing = { color: '#ef4444', width: 0.004, points: [{ x, y }] };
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
        baseEl.style.transform = `translate(${vdx}px, ${vdy}px)`;
        overlayEl.style.transform = `translate(${vdx}px, ${vdy}px)`;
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
        if (now - lastLaserTs > 30) {
          lastLaserTs = now;
          syncLaserToProjector(d.id);
        }
      }
    });

    function finishPointer() {
      const d = getActiveDisplay();
      if (drawing) {
        drawing = null;
        syncProjector(d);
      }
      if (draggingPan) {
        draggingPan = null;
        wrapEl.classList.remove('panning');
        onDisplayChanged(d, true, true);
      }
    }
    wrapEl.addEventListener('pointerup', finishPointer);
    wrapEl.addEventListener('pointercancel', finishPointer);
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
    if (sorterThumbObserver) {
      sorterThumbObserver.disconnect();
      sorterThumbObserver = null;
    }
    dom.sorterModal.classList.add('hidden');
  }

  function openSlideSorter() {
    const d = getActiveDisplay();
    const deck = getDeckById(d.deckId);
    if (!deck) { showToast('ยังไม่มีไฟล์ PDF'); return; }
    const doc = pdfDocs.get(deck.id);
    if (!doc) return;

    if (sorterThumbObserver) {
      sorterThumbObserver.disconnect();
      sorterThumbObserver = null;
    }

    dom.sorterTitle.textContent = `ภาพรวมสไลด์ — ${deck.name} (${deck.pageCount} หน้า)`;
    dom.sorterGrid.innerHTML = '';
    dom.sorterModal.classList.remove('hidden');

    const canObserve = ('IntersectionObserver' in window);
    if (canObserve) {
      sorterThumbObserver = new IntersectionObserver((entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          const card = entry.target;
          if (card.dataset.thumbQueued === '1') return;
          card.dataset.thumbQueued = '1';
          sorterThumbObserver.unobserve(card);
          const canvas = card.querySelector('canvas');
          const pNum = Number(card.dataset.page);
          if (canvas && pNum >= 1) enqueueThumb(canvas, doc, pNum, 260);
        });
      }, { root: dom.sorterGrid, rootMargin: '300px 0px' });
    }

    for (let p = 1; p <= deck.pageCount; p++) {
      const card = document.createElement('div');
      card.className = `sorter-item${p === d.page ? ' active' : ''}`;
      card.dataset.page = String(p);
      const c = document.createElement('canvas');
      const label = document.createElement('span');
      label.textContent = `หน้า ${p}`;
      card.append(c, label);
      card.addEventListener('click', () => {
        if (d.locked) { showToast(`${d.label} ถูกปักหมุดค้างอยู่`); return; }
        clearTimeout(wheelTimer);
        d.page = p;
        d.zoom = 1;
        d.panX = 0;
        d.panY = 0;
        closeSlideSorter();
        onDisplayChanged(d, true, true);
      });
      dom.sorterGrid.appendChild(card);
      if (sorterThumbObserver) {
        sorterThumbObserver.observe(card);
      } else if (p <= 24) {
        enqueueThumb(c, doc, p, 260);
      }
    }
  }

  function formatTimer(sec) {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  // ================= PEERJS HOST & QR =================
  function getDefaultBaseUrl() {
    const saved = localStorage.getItem(BASE_URL_KEY);
    if (saved) return saved;
    return `${window.location.origin}${window.location.pathname}`;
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
      new QR(dom.qrBox, { text: url, width: 174, height: 174, colorDark: '#111111', colorLight: '#ffffff', correctLevel: QR.CorrectLevel.M });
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
        conn.on('error', (err) => {
          console.warn('[Host conn error]', err);
        });
      });
      peer.on('error', (err) => {
        dom.peerStatusText.textContent = `เชื่อมต่อไม่ได้: ${err.type || 'error'}`;
        dom.peerStatusText.classList.remove('ok');
      });
    } catch (_) {
      dom.peerStatusText.textContent = 'โหลด PeerJS ไม่สำเร็จ';
    }
  }

  function sendHostMeta(conn) {
    const payload = {
      type: 'META',
      displays: state.displays.map((d) => d.id),
      activeTarget: state.remoteTarget
    };
    broadcastToRemotes(payload, conn);
  }

  function buildMetaFields(d) {
    const deck = getDeckById(d.deckId);
    const note = deck ? (state.notes[strokeKey(d)] || '') : '';
    return {
      displayId: d.id,
      deckId: d.deckId || '',
      page: deck ? d.page : 0,
      total: deck ? deck.pageCount : 0,
      zoom: d.zoom,
      panX: d.panX,
      panY: d.panY,
      locked: d.locked,
      black: d.black,
      note
    };
  }

  function sendRemotePayload(d, dataUrl, seq, targetConn) {
    const msg = {
      type: 'PREVIEW',
      seq,
      ...buildMetaFields(d),
      dataUrl: dataUrl || null
    };
    if (dataUrl) {
      broadcastImageToRemotes(msg, targetConn);
    } else {
      broadcastToRemotes(msg, targetConn);
    }
  }

  function pushAllDisplaysToRemote(needImage = true, targetConn = null) {
    if (!state.remoteConns.size && !targetConn) return;
    for (const d of state.displays) {
      pushRemoteUpdateImmediate(d.id, needImage, targetConn);
    }
  }

  // Two-phase push per display: updates page/lock/notes at 0ms, then delivers compact JPEG reliably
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
    if (existingFb) {
      clearTimeout(existingFb);
      remoteFallbackTimers.delete(d.id);
    }

    if (!deck) {
      sendRemotePayload(d, null, seq, targetConn);
      return;
    }

    const key = `${d.deckId}:${d.page}`;
    const cached = remotePreviewCache.get(key);
    if (cached) {
      sendRemotePayload(d, cached, seq, targetConn);
      scheduleIdleRemotePrefetch();
      return;
    }

    // Phase 1: send meta immediately so Remote page number & loading badge update at 0ms
    if (!imageOnlyRetry) {
      broadcastToRemotes({ type: 'PREVIEW_META', seq, ...buildMetaFields(d) }, targetConn);
    }

    if (!needImage) return;

    // Phase 2: avoid duplicate PDF.js work if host stage is actively rendering this exact display
    const wrapEl = dom.fsModal.classList.contains('hidden') ? dom.stageWrap : dom.fsWrap;
    const hostWillCapture =
      !imageOnlyRetry &&
      !document.hidden &&
      d.id === state.activeDisplayId &&
      Math.abs(d.zoom - 1) < 0.01 &&
      wrapEl &&
      wrapEl.clientWidth >= 10 &&
      isHostRenderActive();

    if (!hostWillCapture) {
      queueRemoteRender(d.id, seq, targetConn);
    } else {
      // Safety net: only queue standalone render if host render finishes without caching or stalls
      const tid = setTimeout(() => {
        remoteFallbackTimers.delete(d.id);
        const cur = getDisplayById(d.id);
        if (!cur || !cur.deckId) return;
        const curKey = `${cur.deckId}:${cur.page}`;
        const hit = remotePreviewCache.get(curKey);
        if (hit) {
          sendRemotePayload(cur, hit, ++remotePreviewSeq, targetConn);
          return;
        }
        if (!isHostRenderActive()) {
          queueRemoteRender(cur.id, ++remotePreviewSeq, targetConn);
        } else {
          // Host is still rendering a very heavy slide; wait for it inside serialized queue
          queueRemoteRender(cur.id, ++remotePreviewSeq, targetConn);
        }
      }, 650);
      remoteFallbackTimers.set(d.id, tid);
    }
  }

  function scheduleNoteSync(displayId) {
    if (!state.remoteConns.size) return;
    clearTimeout(noteSyncTimer);
    noteSyncTimer = setTimeout(() => pushRemoteUpdateImmediate(displayId, false), 90);
  }

  function scheduleIdleRemotePrefetch() {
    if (!state.remoteConns.size) return;
    clearTimeout(prefetchScheduleTimer);
    prefetchScheduleTimer = setTimeout(() => {
      if (!state.remoteConns.size) return;
      const watchIds = (state.remoteTarget === 'SPLIT' || state.remoteTarget === 'ALL')
        ? state.displays.slice(0, 2).map((d) => d.id)
        : [state.remoteTarget];

      for (const id of watchIds) {
        const d = getDisplayById(id);
        if (!d || !d.deckId) continue;
        const deck = getDeckById(d.deckId);
        if (!deck) continue;
        const nextPage = d.page + 1;
        if (nextPage <= deck.pageCount) {
          const pKey = `${d.deckId}:${nextPage}`;
          if (!remotePreviewCache.has(pKey)) {
            remotePrefetchQueue.set(pKey, { deckId: d.deckId, page: nextPage });
          }
        }
      }
      if (remotePrefetchQueue.size > 0 && !remoteRenderBusy) {
        pumpRemoteRender();
      }
    }, 350);
  }

  function waitPromiseWithTimeout(promise, ms) {
    return Promise.race([
      promise.catch(() => {}),
      new Promise((resolve) => setTimeout(resolve, ms))
    ]);
  }

  function cancelStaleOrPrefetchRemoteTask(incomingDisplayId) {
    if (!remoteRenderTask || !remoteRenderJob) return;
    // Always abort low-priority prefetch immediately when a real slide needs rendering
    if (remoteRenderJob.kind === 'prefetch') {
      try { remoteRenderTask.cancel(); } catch (_) {}
      return;
    }
    // Abort live render if that same display has already moved to a newer page/deck
    if (remoteRenderJob.displayId === incomingDisplayId) {
      const d = getDisplayById(incomingDisplayId);
      if (!d || d.deckId !== remoteRenderJob.deckId || d.page !== remoteRenderJob.page) {
        try { remoteRenderTask.cancel(); } catch (_) {}
      }
    }
  }

  function queueRemoteRender(displayId, seq, targetConn = null) {
    remoteRenderQueue.set(displayId, { displayId, seq, targetConn });
    cancelStaleOrPrefetchRemoteTask(displayId);
    if (remoteRenderBusy) return;
    pumpRemoteRender();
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
          if (!state.remoteConns.size) {
            remotePrefetchQueue.clear();
            break;
          }
          if (isHostRenderActive()) {
            await new Promise((r) => setTimeout(r, 200));
            continue;
          }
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

    const task = page.render({
      canvasContext: ctx,
      viewport: vp,
      intent: 'display',
      background: '#ffffff'
    });
    remoteRenderTask = task;
    remoteRenderJob = jobMeta;
    try {
      await task.promise;
    } finally {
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

    const doc = pdfDocs.get(targetDeckId);
    if (!doc) return;

    // Wait patiently for host render on the active display instead of colliding on the same PDFPageProxy
    if (d.id === state.activeDisplayId && !document.hidden) {
      const activeHostTask = !dom.fsModal.classList.contains('hidden') ? fsTask : stageTask;
      if (activeHostTask && activeHostTask.promise) {
        await waitPromiseWithTimeout(activeHostTask.promise, 2500);
        // Check if display changed while waiting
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
        kind: 'live',
        displayId: d.id,
        deckId: targetDeckId,
        page: targetPage
      });
      if (dataUrl) {
        setRemotePreviewCache(key, dataUrl);
        // Send only if still on that page (otherwise cache still helps if user steps back)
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
        const delay = [250, 600, 1200][attempt] || 1000;
        await new Promise((resolve) => setTimeout(resolve, delay));
        if (d.deckId === targetDeckId && d.page === targetPage) {
          await renderRemoteSlideNow(displayId, seq, targetConn, attempt + 1);
        }
      } else {
        console.warn('[Remote preview render]', err);
      }
    }
  }

  async function prefetchRemoteSlideNow(deckId, pageNum) {
    const key = `${deckId}:${pageNum}`;
    if (remotePreviewCache.has(key)) return;
    const doc = pdfDocs.get(deckId);
    if (!doc || pageNum < 1 || pageNum > doc.numPages) return;
    try {
      const dataUrl = await renderPageToSafeJpeg(doc, pageNum, 640, {
        kind: 'prefetch',
        displayId: '',
        deckId,
        page: pageNum
      });
      if (dataUrl) setRemotePreviewCache(key, dataUrl);
    } catch (err) {
      if (err && err.name === 'RenderingCancelledException') return;
    }
  }

  function handleRemoteCmd(cmd, conn) {
    if (!cmd || !cmd.type) return;

    if (cmd.type === 'SELECT_TARGET') {
      state.remoteTarget = cmd.target || 'SPLIT';
      pushRemoteUpdateImmediate(state.remoteTarget, true, conn, false);
      return;
    }

    if (cmd.type === 'REQUEST_PREVIEW') {
      const targetId = cmd.target || state.remoteTarget || 'SPLIT';
      pushRemoteUpdateImmediate(targetId, true, conn, Boolean(cmd.imageOnly));
      return;
    }

    const targets = (cmd.target === 'ALL' || cmd.target === 'SPLIT')
      ? state.displays
      : [getDisplayById(cmd.target || state.activeDisplayId)].filter(Boolean);

    targets.forEach((d) => {
      switch (cmd.type) {
        case 'STEP':
          stepDisplay(d, cmd.delta || 1);
          break;
        case 'LOCK':
          d.locked = !d.locked;
          onDisplayChanged(d, false, true);
          break;
        case 'BLACK':
          d.black = !d.black;
          if (d.black) d.white = false;
          onDisplayChanged(d, false, true);
          break;
        case 'ZOOM':
          d.zoom = clamp(cmd.zoom || 1, 1, 4);
          d.panX = d.zoom <= 1.005 ? 0 : (cmd.panX || 0);
          d.panY = d.zoom <= 1.005 ? 0 : (cmd.panY || 0);
          onDisplayChanged(d, true, false);
          break;
        case 'PAN':
          d.panX = clamp(cmd.panX || 0, -Math.max(0, (d.zoom - 1) / 2), Math.max(0, (d.zoom - 1) / 2));
          d.panY = clamp(cmd.panY || 0, -Math.max(0, (d.zoom - 1) / 2), Math.max(0, (d.zoom - 1) / 2));
          onDisplayChanged(d, true, false);
          break;
        case 'LASER':
          state.laser[d.id] = cmd.active ? { active: true, x: cmd.x, y: cmd.y } : null;
          syncLaserToProjector(d.id);
          if (d.id === state.activeDisplayId && !remoteFixActive) {
            if (!dom.fsModal.classList.contains('hidden')) {
              drawOverlayLayer(dom.fsOverlayCanvas, dom.fsWrap, fsRect, d);
            } else {
              drawOverlayLayer(dom.overlayCanvas, dom.stageWrap, stageRect, d);
            }
          }
          break;
      }
    });
  }

  // ================= MOBILE / TABLET REMOTE CLIENT =================
  function ensurePaneState(displayId) {
    const id = String(displayId || 'A');
    if (!state.remoteClient.panes[id]) {
      state.remoteClient.panes[id] = {
        id,
        deckId: '',
        page: 0,
        total: 0,
        zoom: 1,
        panX: 0,
        panY: 0,
        locked: false,
        black: false,
        note: '',
        dataUrl: null,
        shownKey: '',
        expectedKey: '',
        loading: false,
        metaSeq: 0,
        aspect: 16 / 9,
        laserMode: false
      };
    }
    return state.remoteClient.panes[id];
  }

  function ensureSingleLoadingBadge() {
    if (!dom.rmPreviewWrap) return null;
    if (!singleLoadingEl || !dom.rmPreviewWrap.contains(singleLoadingEl)) {
      singleLoadingEl = document.createElement('div');
      singleLoadingEl.id = 'rmSingleLoading';
      singleLoadingEl.className = 'rm-pane-loading hidden';
      dom.rmPreviewWrap.appendChild(singleLoadingEl);
    }
    return singleLoadingEl;
  }

  function ensureRemoteStyle() {
    if (document.getElementById(REMOTE_STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = REMOTE_STYLE_ID;
    style.textContent = `
      html.mode-remote-html,
      body.mode-remote {
        margin: 0 !important;
        padding: 0 !important;
        width: 100% !important;
        overflow: hidden !important;
        overscroll-behavior: none !important;
      }
      body.mode-remote #remoteApp:not(.hidden) {
        box-sizing: border-box !important;
        width: 100% !important;
        display: flex !important;
        flex-direction: column !important;
        overflow-x: hidden !important;
        overflow-y: auto !important;
        -webkit-overflow-scrolling: touch;
        padding-top: env(safe-area-inset-top, 0px) !important;
        padding-bottom: env(safe-area-inset-bottom, 0px) !important;
      }
      body.mode-remote #remoteApp.remote-split-mode {
        overflow: hidden !important;
      }
      body.mode-remote #remoteApp.remote-split-mode .rm-single-only {
        display: none !important;
      }
      body.mode-remote #rmSplitView {
        display: flex;
        flex-direction: column;
        flex: 1 1 0%;
        min-height: 0;
        width: 100%;
        box-sizing: border-box;
        gap: 8px;
        padding: 6px 8px 8px;
        overflow: hidden;
      }
      body.mode-remote #rmSplitView.hidden {
        display: none !important;
      }
      body.mode-remote #rmSplitView.rm-split-scroll {
        overflow-y: auto;
        -webkit-overflow-scrolling: touch;
      }
      body.mode-remote .rm-pane {
        display: flex;
        flex-direction: column;
        flex: 1 1 0%;
        min-height: 0;
        background: #141417;
        color: #f4f4f5;
        border: 1px solid rgba(255, 255, 255, 0.12);
        border-radius: 12px;
        overflow: hidden;
        box-sizing: border-box;
      }
      body.mode-remote #rmSplitView.rm-split-scroll .rm-pane {
        flex: 0 0 auto;
        min-height: 240px;
        height: 48%;
      }
      body.mode-remote .rm-pane-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
        padding: 5px 8px;
        background: rgba(255, 255, 255, 0.04);
        border-bottom: 1px solid rgba(255, 255, 255, 0.08);
        flex: 0 0 auto;
      }
      body.mode-remote .rm-pane-title-group {
        display: flex;
        align-items: center;
        gap: 6px;
        min-width: 0;
        font-size: 13px;
      }
      body.mode-remote .rm-pane-dot {
        width: 8px;
        height: 8px;
        border-radius: 999px;
        background: #3b82f6;
        flex: 0 0 auto;
      }
      body.mode-remote .rm-pane[data-display="B"] .rm-pane-dot {
        background: #10b981;
      }
      body.mode-remote .rm-pane[data-display="C"] .rm-pane-dot {
        background: #f59e0b;
      }
      body.mode-remote .rm-pane-name {
        font-weight: 700;
        white-space: nowrap;
      }
      body.mode-remote .rm-pane-page {
        font-size: 12px;
        color: #a1a1aa;
        font-variant-numeric: tabular-nums;
        white-space: nowrap;
      }
      body.mode-remote .rm-pane-flag {
        font-size: 10px;
        font-weight: 600;
        padding: 1px 6px;
        border-radius: 999px;
        background: rgba(245, 158, 11, 0.2);
        color: #fbbf24;
        white-space: nowrap;
      }
      body.mode-remote .rm-pane-flag.hidden {
        display: none !important;
      }
      body.mode-remote .rm-pane-tools {
        display: flex;
        align-items: center;
        gap: 4px;
        flex: 0 0 auto;
      }
      body.mode-remote .rm-pane-preview {
        position: relative;
        flex: 1 1 0%;
        min-height: 0;
        width: 100%;
        background: #09090b;
        overflow: hidden;
        display: flex;
        align-items: center;
        justify-content: center;
        touch-action: none;
        user-select: none;
        -webkit-user-select: none;
      }
      body.mode-remote .rm-pane-preview.laser-on {
        box-shadow: inset 0 0 0 2px rgba(239, 68, 68, 0.85);
        cursor: crosshair;
      }
      body.mode-remote .rm-pane-img {
        position: absolute;
        inset: 0;
        width: 100%;
        height: 100%;
        object-fit: contain;
        object-position: center center;
        transform-origin: center center;
        backface-visibility: hidden;
        -webkit-backface-visibility: hidden;
        pointer-events: none;
      }
      body.mode-remote .rm-pane-img.hidden {
        display: none !important;
      }
      body.mode-remote .rm-pane-empty {
        font-size: 12px;
        color: #71717a;
        text-align: center;
        padding: 8px;
        pointer-events: none;
      }
      body.mode-remote .rm-pane-empty.hidden {
        display: none !important;
      }
      body.mode-remote .rm-pane-loading {
        position: absolute;
        top: 6px;
        right: 8px;
        background: rgba(24, 24, 27, 0.86);
        border: 1px solid rgba(255, 255, 255, 0.16);
        color: #e4e4e7;
        font-size: 11px;
        padding: 2px 8px;
        border-radius: 999px;
        pointer-events: none;
        z-index: 5;
      }
      body.mode-remote .rm-pane-loading.hidden {
        display: none !important;
      }
      body.mode-remote .rm-pane-laser-dot {
        position: absolute;
        width: 16px;
        height: 16px;
        margin-left: -8px;
        margin-top: -8px;
        border-radius: 50%;
        background: radial-gradient(circle, #ffffff 0%, #ef4444 45%, rgba(239, 68, 68, 0) 75%);
        pointer-events: none;
        z-index: 4;
      }
      body.mode-remote .rm-pane-laser-dot.hidden {
        display: none !important;
      }
      body.mode-remote .rm-pane-hint {
        position: absolute;
        bottom: 6px;
        left: 50%;
        transform: translateX(-50%);
        background: rgba(0, 0, 0, 0.72);
        color: #fff;
        font-size: 11px;
        padding: 2px 8px;
        border-radius: 999px;
        pointer-events: none;
        z-index: 3;
      }
      body.mode-remote .rm-pane-hint.hidden {
        display: none !important;
      }
      body.mode-remote .rm-pane-controls {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
        padding: 6px 8px;
        background: rgba(255, 255, 255, 0.03);
        border-top: 1px solid rgba(255, 255, 255, 0.08);
        flex: 0 0 auto;
      }
      body.mode-remote .rm-pane-zoom {
        display: flex;
        align-items: center;
        gap: 4px;
        flex: 0 0 auto;
      }
      body.mode-remote .rm-pbtn {
        appearance: none;
        border: 1px solid rgba(255, 255, 255, 0.14);
        background: #27272a;
        color: #f4f4f5;
        border-radius: 8px;
        font-family: inherit;
        font-size: 12px;
        font-weight: 600;
        padding: 5px 8px;
        line-height: 1.1;
        cursor: pointer;
        touch-action: manipulation;
        user-select: none;
        -webkit-user-select: none;
      }
      body.mode-remote .rm-pbtn:active {
        transform: scale(0.97);
      }
      body.mode-remote .rm-pbtn.is-active {
        background: #ef4444;
        border-color: #ef4444;
        color: #ffffff;
      }
      body.mode-remote .rm-pbtn-lock.is-active {
        background: #d97706;
        border-color: #d97706;
        color: #ffffff;
      }
      body.mode-remote .rm-pbtn-black.is-active {
        background: #18181b;
        border-color: #fbbf24;
        color: #fbbf24;
      }
      body.mode-remote .rm-pbtn-nav {
        flex: 1 1 0%;
        min-height: 36px;
        font-size: 13px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 4px;
      }
      body.mode-remote .rm-pbtn-next {
        background: #2563eb;
        border-color: #2563eb;
        color: #ffffff;
      }
      body.mode-remote .rm-pbtn-zout,
      body.mode-remote .rm-pbtn-zin {
        min-width: 30px;
        min-height: 34px;
        padding: 4px 6px;
      }
      body.mode-remote .rm-pbtn-zreset {
        min-width: 44px;
        min-height: 34px;
        padding: 4px 6px;
        font-variant-numeric: tabular-nums;
      }
      body.mode-remote #rmSplitView.rm-split-compact {
        gap: 6px;
        padding: 4px 6px 6px;
      }
      body.mode-remote #rmSplitView.rm-split-compact .rm-pane-head {
        padding: 3px 6px;
      }
      body.mode-remote #rmSplitView.rm-split-compact .rm-pane-controls {
        padding: 4px 6px;
      }
      body.mode-remote #rmSplitView.rm-split-compact .rm-pbtn-nav {
        min-height: 32px;
        font-size: 12px;
      }
      body.mode-remote #rmSplitView.rm-split-compact .rm-pbtn-zout,
      body.mode-remote #rmSplitView.rm-split-compact .rm-pbtn-zin,
      body.mode-remote #rmSplitView.rm-split-compact .rm-pbtn-zreset {
        min-height: 30px;
      }
      /* Single-screen Remote Layout (Matched 1:1 Preview & Touchpad) */
      body.mode-remote #rmPreviewWrap {
        position: relative !important;
        box-sizing: border-box !important;
        aspect-ratio: auto !important;
        overflow: hidden !important;
        display: flex !important;
        align-items: center !important;
        justify-content: center !important;
        align-self: center !important;
        margin-left: auto !important;
        margin-right: auto !important;
        flex: 0 0 auto !important;
        touch-action: none !important;
        user-select: none !important;
        -webkit-user-select: none !important;
      }
      body.mode-remote #rmPreviewImg:not(.hidden) {
        position: absolute !important;
        top: 0 !important;
        right: 0 !important;
        bottom: 0 !important;
        left: 0 !important;
        z-index: 1 !important;
        display: block !important;
        width: 100% !important;
        height: 100% !important;
        max-width: 100% !important;
        max-height: 100% !important;
        margin: 0 !important;
        padding: 0 !important;
        object-fit: contain !important;
        object-position: center center !important;
        transform-origin: center center !important;
        -webkit-backface-visibility: hidden !important;
        backface-visibility: hidden !important;
      }
      body.mode-remote #rmBadge,
      body.mode-remote #rmPanHint {
        z-index: 2 !important;
        pointer-events: none !important;
      }
      body.mode-remote #rmPadPanel:not(.hidden) {
        display: flex !important;
        flex-direction: column !important;
        align-items: center !important;
        justify-content: center !important;
        flex: 0 0 auto !important;
        overflow: visible !important;
      }
      body.mode-remote #rmTouchpad {
        position: relative !important;
        box-sizing: border-box !important;
        aspect-ratio: auto !important;
        align-self: center !important;
        margin-left: auto !important;
        margin-right: auto !important;
        flex: 0 0 auto !important;
        overflow: hidden !important;
        touch-action: none !important;
        user-select: none !important;
        -webkit-user-select: none !important;
      }
      body.mode-remote #rmPadImg:not(.hidden) {
        position: absolute !important;
        top: 0 !important;
        right: 0 !important;
        bottom: 0 !important;
        left: 0 !important;
        z-index: 1 !important;
        display: block !important;
        width: 100% !important;
        height: 100% !important;
        max-width: 100% !important;
        max-height: 100% !important;
        margin: 0 !important;
        padding: 0 !important;
        object-fit: contain !important;
        object-position: center center !important;
        transform-origin: center center !important;
        pointer-events: none !important;
        -webkit-backface-visibility: hidden !important;
        backface-visibility: hidden !important;
      }
      body.mode-remote #rmLaserDot,
      body.mode-remote #rmPreviewLaserDot {
        pointer-events: none !important;
        z-index: 3 !important;
      }
      body.mode-remote #rmNotePanel:not(.hidden) {
        flex: 0 0 auto !important;
        box-sizing: border-box !important;
        overflow-y: auto !important;
      }
    `;
    document.head.appendChild(style);
  }

  function findSplitHostContainer() {
    if (!dom.remoteApp) return null;
    let cur = dom.remoteApp;
    for (let depth = 0; depth < 3; depth++) {
      const kids = Array.from(cur.children).filter((el) => el !== splitViewEl);
      if (kids.length === 1 && dom.rmPreviewWrap && kids[0].contains(dom.rmPreviewWrap) && dom.rmRoomStatus && kids[0].contains(dom.rmRoomStatus)) {
        cur = kids[0];
      } else {
        break;
      }
    }
    return cur;
  }

  function tagSingleOnlyChildren(container) {
    if (!container) return;
    Array.from(container.children).forEach((child) => {
      if (child === splitViewEl) return;
      const isJoin = child === dom.rmJoinBox || (dom.rmJoinBox && child.contains(dom.rmJoinBox));
      const isHeader = child === dom.rmRoomStatus || (dom.rmRoomStatus && child.contains(dom.rmRoomStatus)) ||
        child === dom.rmBackToHost || (dom.rmBackToHost && child.contains(dom.rmBackToHost));
      const isTargets = child === dom.rmTargets || (dom.rmTargets && child.contains(dom.rmTargets));
      const containsPreview = dom.rmPreviewWrap && (child === dom.rmPreviewWrap || child.contains(dom.rmPreviewWrap));

      if ((isJoin || isHeader || isTargets) && !containsPreview) {
        child.classList.remove('rm-single-only');
      } else {
        child.classList.add('rm-single-only');
      }
    });
  }

  function getFittedImageRect(wrapEl, imgEl) {
    const box = wrapEl.getBoundingClientRect();
    const natW = imgEl.naturalWidth || 16;
    const natH = imgEl.naturalHeight || 9;
    const scale = Math.min(box.width / natW, box.height / natH);
    const fitW = natW * scale;
    const fitH = natH * scale;
    const offsetX = (box.width - fitW) / 2;
    const offsetY = (box.height - fitH) / 2;
    return { box, fitW, fitH, offsetX, offsetY };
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
    const tx = ps.panX * fitW;
    const ty = ps.panY * fitH;
    refs.img.style.transform = `translate3d(${tx}px, ${ty}px, 0) scale(${ps.zoom})`;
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
        refs.img.onload = () => {
          if (refs.img.naturalWidth > 0 && refs.img.naturalHeight > 0) {
            ps.aspect = refs.img.naturalWidth / refs.img.naturalHeight;
          }
          applyPaneTransform(id);
        };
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
  }

  function buildSplitPanes() {
    ensureRemoteStyle();
    splitHostContainer = findSplitHostContainer();
    if (!splitHostContainer) return;

    if (!splitViewEl) {
      splitViewEl = document.createElement('div');
      splitViewEl.id = 'rmSplitView';
      splitHostContainer.appendChild(splitViewEl);
    } else if (splitViewEl.parentElement !== splitHostContainer) {
      splitHostContainer.appendChild(splitViewEl);
    }

    tagSingleOnlyChildren(splitHostContainer);

    const displays = (state.remoteClient.displays && state.remoteClient.displays.length)
      ? state.remoteClient.displays
      : ['A', 'B'];
    const keySignature = displays.join(',');

    if (splitViewEl.dataset.displays === keySignature) {
      displays.forEach((id) => renderSplitPaneState(id));
      return;
    }

    splitViewEl.dataset.displays = keySignature;
    splitViewEl.innerHTML = '';
    splitPaneEls.clear();
    splitViewEl.classList.toggle('rm-split-scroll', displays.length > 2);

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

      const sendPaneZoom = (z) => {
        const ps = ensurePaneState(id);
        ps.zoom = Math.abs(z - 1) < 0.02 ? 1 : clamp(z, 1, 4);
        if (ps.zoom <= 1.005) {
          ps.panX = 0;
          ps.panY = 0;
        }
        const maxPan = Math.max(0, (ps.zoom - 1) / 2);
        ps.panX = clamp(ps.panX, -maxPan, maxPan);
        ps.panY = clamp(ps.panY, -maxPan, maxPan);
        applyPaneTransform(id);
        sendRemote({ type: 'ZOOM', target: id, zoom: ps.zoom, panX: ps.panX, panY: ps.panY });
      };

      refs.btnPrev.addEventListener('click', () => {
        buzz();
        sendRemote({ type: 'STEP', delta: -1, target: id });
      });
      refs.btnNext.addEventListener('click', () => {
        buzz();
        sendRemote({ type: 'STEP', delta: 1, target: id });
      });
      refs.btnLock.addEventListener('click', () => {
        buzz();
        sendRemote({ type: 'LOCK', target: id });
      });
      refs.btnBlack.addEventListener('click', () => {
        buzz();
        sendRemote({ type: 'BLACK', target: id });
      });
      refs.btnLaser.addEventListener('click', () => {
        buzz();
        const ps = ensurePaneState(id);
        ps.laserMode = !ps.laserMode;
        if (!ps.laserMode) {
          refs.laserDot.classList.add('hidden');
          sendRemote({ type: 'LASER', active: false, target: id });
        }
        renderSplitPaneState(id);
      });
      refs.btnZOut.addEventListener('click', () => sendPaneZoom(ensurePaneState(id).zoom - 0.25));
      refs.btnZReset.addEventListener('click', () => sendPaneZoom(1));
      refs.btnZIn.addEventListener('click', () => sendPaneZoom(ensurePaneState(id).zoom + 0.25));

      let paneLaserActive = false;
      let lastLaserTs = 0;
      const emitPaneLaser = (e) => {
        const { box, fitW, fitH, offsetX, offsetY } = getFittedImageRect(refs.preview, refs.img);
        if (fitW < 1 || fitH < 1) return;
        const lx = clamp((e.clientX - box.left - offsetX) / fitW, 0, 1);
        const ly = clamp((e.clientY - box.top - offsetY) / fitH, 0, 1);
        refs.laserDot.style.left = `${offsetX + lx * fitW}px`;
        refs.laserDot.style.top = `${offsetY + ly * fitH}px`;
        refs.laserDot.classList.remove('hidden');
        const now = Date.now();
        if (now - lastLaserTs > 28) {
          lastLaserTs = now;
          sendRemote({ type: 'LASER', active: true, x: lx, y: ly, target: id });
        }
      };

      refs.preview.addEventListener('pointerdown', (e) => {
        const ps = ensurePaneState(id);
        if (!ps.laserMode) return;
        paneLaserActive = true;
        refs.preview.setPointerCapture?.(e.pointerId);
        emitPaneLaser(e);
      });
      refs.preview.addEventListener('pointermove', (e) => {
        if (!paneLaserActive) return;
        emitPaneLaser(e);
      });
      const endPaneLaser = () => {
        if (!paneLaserActive) return;
        paneLaserActive = false;
        refs.laserDot.classList.add('hidden');
        sendRemote({ type: 'LASER', active: false, target: id });
      };
      refs.preview.addEventListener('pointerup', endPaneLaser);
      refs.preview.addEventListener('pointercancel', endPaneLaser);
      refs.preview.addEventListener('lostpointercapture', endPaneLaser);

      let panStart = null;
      let swipeStart = null;
      let pinchStart = null;
      let lastTap = 0;
      let lastPanTs = 0;

      refs.preview.addEventListener('touchstart', (e) => {
        const ps = ensurePaneState(id);
        if (ps.laserMode) return;
        if (e.touches.length === 2) {
          pinchStart = {
            dist: Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY),
            zoom: ps.zoom
          };
          panStart = null;
          swipeStart = null;
          return;
        }
        if (e.touches.length === 1) {
          const now = Date.now();
          if (now - lastTap < 270) {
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
        if (ps.laserMode) {
          e.preventDefault();
          return;
        }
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
          if (now - lastPanTs > 50) {
            lastPanTs = now;
            sendRemote({ type: 'PAN', target: id, panX: ps.panX, panY: ps.panY });
          }
        }
      }, { passive: false });

      refs.preview.addEventListener('touchend', (e) => {
        const ps = ensurePaneState(id);
        if (ps.laserMode) return;
        if (pinchStart && e.touches.length < 2) {
          pinchStart = null;
          sendRemote({ type: 'ZOOM', target: id, zoom: ps.zoom, panX: ps.panX, panY: ps.panY });
        }
        if (panStart) {
          panStart = null;
          sendRemote({ type: 'PAN', target: id, panX: ps.panX, panY: ps.panY });
        }
        if (swipeStart && e.changedTouches[0]) {
          const dx = e.changedTouches[0].clientX - swipeStart.x;
          const dy = e.changedTouches[0].clientY - swipeStart.y;
          if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy)) {
            buzz();
            sendRemote({ type: 'STEP', delta: dx < 0 ? 1 : -1, target: id });
          }
          swipeStart = null;
        }
      }, { passive: true });

      splitViewEl.appendChild(pane);
      renderSplitPaneState(id);
    });
  }

  function syncRemoteViewMode() {
    if (!dom.remoteApp) return;
    const isSplit = state.remoteTarget === 'SPLIT';
    if (isSplit) {
      buildSplitPanes();
      dom.remoteApp.classList.add('remote-split-mode');
      if (splitViewEl) splitViewEl.classList.remove('hidden');
    } else {
      dom.remoteApp.classList.remove('remote-split-mode');
      if (splitViewEl) splitViewEl.classList.add('hidden');
      const fallbackId = state.remoteTarget === 'ALL'
        ? (state.remoteClient.displays[0] || 'A')
        : state.remoteTarget;
      const ps = state.remoteClient.panes[fallbackId];
      if (ps) {
        applySingleViewFromPane(ps);
      }
    }
    applyRemoteLayoutFix();
  }

  function applySingleViewFromPane(ps) {
    const rc = state.remoteClient;
    rc.page = ps.page;
    rc.total = ps.total;
    rc.zoom = ps.zoom;
    rc.panX = ps.panX;
    rc.panY = ps.panY;
    rc.locked = ps.locked;
    rc.black = ps.black;
    rc.shownKey = ps.shownKey;
    rc.expectedKey = ps.expectedKey;
    rc.loading = ps.loading;
    if (ps.aspect > 0.25 && ps.aspect < 5) lastSlideAspect = ps.aspect;

    dom.rmPageInfo.textContent = rc.total > 0 ? `${rc.page} / ${rc.total}` : '0 / 0';
    dom.rmBadge.classList.toggle('hidden', !rc.locked);
    dom.rmLock.classList.toggle('is-active', rc.locked);
    dom.rmBlack.classList.toggle('is-active', rc.black);
    dom.rmNoteText.textContent = ps.note || 'ไม่มีโน้ตสำหรับหน้านี้';
    dom.rmNoteDot.classList.toggle('hidden', !String(ps.note || '').trim());

    const badge = ensureSingleLoadingBadge();
    if (badge) {
      if (ps.loading && ps.total > 0) {
        badge.textContent = `กำลังโหลดหน้า ${ps.page}...`;
        badge.classList.remove('hidden');
      } else {
        badge.classList.add('hidden');
      }
    }

    if (ps.dataUrl && ps.total > 0) {
      const nextSrcKey = `${ps.shownKey}:${ps.dataUrl.length}`;
      if (dom.rmPreviewImg.dataset.srcKey !== nextSrcKey) {
        dom.rmPreviewImg.dataset.srcKey = nextSrcKey;
        dom.rmPreviewImg.onload = () => {
          if (dom.rmPreviewImg.naturalWidth > 0 && dom.rmPreviewImg.naturalHeight > 0) {
            lastSlideAspect = dom.rmPreviewImg.naturalWidth / dom.rmPreviewImg.naturalHeight;
            applyRemoteLayoutFix();
          }
          applyRemotePreviewTransform();
        };
        dom.rmPreviewImg.src = ps.dataUrl;
      }
      dom.rmPreviewImg.classList.remove('hidden');
      dom.rmPreviewEmpty.classList.add('hidden');
      if (dom.rmPadImg) {
        if (dom.rmPadImg.dataset.srcKey !== nextSrcKey) {
          dom.rmPadImg.dataset.srcKey = nextSrcKey;
          dom.rmPadImg.onload = () => applyRemotePreviewTransform();
          dom.rmPadImg.src = ps.dataUrl;
        }
        dom.rmPadImg.classList.remove('hidden');
        dom.rmTouchpad?.classList.add('has-preview');
      }
    } else if (ps.total === 0) {
      dom.rmPreviewImg.dataset.srcKey = '';
      dom.rmPreviewImg.classList.add('hidden');
      dom.rmPreviewEmpty.classList.remove('hidden');
      if (dom.rmPadImg) {
        dom.rmPadImg.dataset.srcKey = '';
        dom.rmPadImg.classList.add('hidden');
        dom.rmPadImg.removeAttribute('src');
        dom.rmTouchpad?.classList.remove('has-preview');
      }
    }
    applyRemotePreviewTransform();
  }

  function restoreRemoteAncestors() {
    for (const entry of remoteModifiedAncestors) {
      entry.el.style.minHeight = entry.minHeight;
      entry.el.style.minWidth = entry.minWidth;
      entry.el.style.boxSizing = entry.boxSizing;
      entry.el.style.flex = entry.flex;
      entry.el.style.overflow = entry.overflow;
    }
    remoteModifiedAncestors = [];
  }

  function getElemMarginV(el) {
    const cs = getComputedStyle(el);
    return (parseFloat(cs.marginTop) || 0) + (parseFloat(cs.marginBottom) || 0);
  }

  function getInnerWidth(el) {
    if (!el) return window.innerWidth || 360;
    const cs = getComputedStyle(el);
    return Math.max(0, el.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0));
  }

  function findLowestCommonAncestor(a, b, limit) {
    const seen = new Set();
    let cur = a;
    while (cur) {
      seen.add(cur);
      if (cur === limit) break;
      cur = cur.parentElement;
    }
    cur = b;
    while (cur) {
      if (seen.has(cur)) return cur;
      if (cur === limit) break;
      cur = cur.parentElement;
    }
    return limit;
  }

  function measureOtherHeight(el, skipSet, isRoot = false) {
    if (!el || el.nodeType !== 1 || skipSet.has(el)) return 0;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.position === 'fixed' || cs.position === 'absolute') return 0;

    let containsSkip = false;
    for (const target of skipSet) {
      if (el.contains(target)) {
        containsSkip = true;
        break;
      }
    }

    const marginV = isRoot ? 0 : getElemMarginV(el);
    if (!containsSkip) {
      return el.getBoundingClientRect().height + marginV;
    }

    const padV = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
    const borderV = (parseFloat(cs.borderTopWidth) || 0) + (parseFloat(cs.borderBottomWidth) || 0);
    const kids = Array.from(el.children).filter((child) => {
      const ccs = getComputedStyle(child);
      return ccs.display !== 'none' && ccs.position !== 'fixed' && ccs.position !== 'absolute';
    });

    const isRowFlex = cs.display.includes('flex') && !cs.flexDirection.startsWith('column');
    const isMultiColGrid = cs.display.includes('grid') && cs.gridTemplateColumns.trim().split(/\s+/).length > 1;
    if (isRowFlex || isMultiColGrid) {
      let maxBranch = 0;
      for (const k of kids) {
        const bh = measureOtherHeight(k, skipSet, false);
        if (bh > maxBranch) maxBranch = bh;
      }
      return padV + borderV + maxBranch + marginV;
    }

    const gapV = (cs.display.includes('flex') || cs.display.includes('grid')) ? (parseFloat(cs.rowGap) || 0) : 0;
    let sum = padV + borderV + Math.max(0, kids.length - 1) * gapV;
    for (const k of kids) {
      sum += measureOtherHeight(k, skipSet, false);
    }
    return sum + marginV;
  }

  function applyExactBoxSize(el, w, h) {
    if (!el) return;
    el.style.setProperty('width', `${w}px`, 'important');
    el.style.setProperty('height', `${h}px`, 'important');
    el.style.setProperty('min-width', '0px', 'important');
    el.style.setProperty('min-height', '0px', 'important');
    el.style.setProperty('max-width', '100%', 'important');
    el.style.setProperty('max-height', 'none', 'important');
    el.style.setProperty('flex', '0 0 auto', 'important');
  }

  function applyRemoteLayoutFix() {
    if (!remoteFixActive || !dom.remoteApp) return;
    ensureRemoteStyle();
    document.documentElement.classList.add('mode-remote-html');

    const vv = window.visualViewport;
    const vh = Math.max(320, Math.round((vv ? vv.height : window.innerHeight) || 700));
    document.documentElement.style.height = `${vh}px`;
    document.body.style.height = `${vh}px`;
    dom.remoteApp.style.height = `${vh}px`;
    dom.remoteApp.style.maxHeight = `${vh}px`;

    if (state.remoteTarget === 'SPLIT') {
      if (splitViewEl) {
        splitViewEl.classList.toggle('rm-split-compact', vh < 740);
      }
      if (window.scrollY > 0 || document.documentElement.scrollTop > 0) {
        window.scrollTo(0, 0);
      }
      requestAnimationFrame(() => {
        for (const id of splitPaneEls.keys()) applyPaneTransform(id);
      });
      return;
    }

    if (!dom.rmPreviewWrap) return;
    const padVisible = !!(dom.rmPadPanel && !dom.rmPadPanel.classList.contains('hidden'));
    const noteVisible = !!(dom.rmNotePanel && !dom.rmNotePanel.classList.contains('hidden'));
    const activePanel = padVisible ? dom.rmPadPanel : (noteVisible ? dom.rmNotePanel : null);
    const activeInner = padVisible ? dom.rmTouchpad : (noteVisible ? dom.rmNotePanel : null);

    const trackAncestor = (anc) => {
      if (!anc || anc === dom.remoteApp) return;
      if (!remoteModifiedAncestors.some((x) => x.el === anc)) {
        remoteModifiedAncestors.push({
          el: anc,
          minHeight: anc.style.minHeight,
          minWidth: anc.style.minWidth,
          boxSizing: anc.style.boxSizing,
          flex: anc.style.flex,
          overflow: anc.style.overflow
        });
      }
      anc.style.minHeight = '0';
      anc.style.minWidth = '0';
      anc.style.boxSizing = 'border-box';
      const st = getComputedStyle(anc);
      if (st.display.includes('flex') && st.flexDirection.startsWith('column')) {
        anc.style.overflow = 'visible';
      }
    };
    let anc = dom.rmPreviewWrap.parentElement;
    while (anc && anc !== dom.remoteApp) {
      trackAncestor(anc);
      anc = anc.parentElement;
    }
    if (dom.rmTouchpad) {
      anc = dom.rmTouchpad.parentElement;
      while (anc && anc !== dom.remoteApp) {
        trackAncestor(anc);
        anc = anc.parentElement;
      }
    }

    if (padVisible && dom.rmPadPanel && dom.rmTouchpad) {
      lastPadExtraH = measureOtherHeight(dom.rmPadPanel, new Set([dom.rmTouchpad]), true);
    }

    let isSideBySide = false;
    if (activePanel) {
      const lca = findLowestCommonAncestor(dom.rmPreviewWrap, activePanel, dom.remoteApp);
      const lcs = getComputedStyle(lca);
      let branchA = dom.rmPreviewWrap;
      while (branchA && branchA.parentElement !== lca) branchA = branchA.parentElement;
      let branchB = activePanel;
      while (branchB && branchB.parentElement !== lca) branchB = branchB.parentElement;
      if (branchA && branchB && branchA !== branchB) {
        const isRow = lcs.display.includes('flex') && !lcs.flexDirection.startsWith('column') && lcs.flexWrap !== 'wrap';
        const isCols = lcs.display.includes('grid') && lcs.gridTemplateColumns.trim().split(/\s+/).length > 1;
        const ra = branchA.getBoundingClientRect();
        const rb = branchB.getBoundingClientRect();
        const visuallySideBySide = Math.abs(ra.top - rb.top) < 24 && Math.abs(ra.left - rb.left) > 40;
        isSideBySide = isRow || isCols || visuallySideBySide;
      }
    }

    const skipSet = new Set([dom.rmPreviewWrap]);
    if (activeInner) skipSet.add(activeInner);
    const measuredChromeH = measureOtherHeight(dom.remoteApp, skipSet, true);
    const extraNoteComp = (!padVisible && noteVisible) ? lastPadExtraH : 0;
    const chromeH = measuredChromeH + (padVisible ? 0 : extraNoteComp);

    const previewParentW = getInnerWidth(dom.rmPreviewWrap.parentElement);
    const padParentW = (padVisible && dom.rmPadPanel) ? getInnerWidth(dom.rmPadPanel) : previewParentW;
    const availW = Math.max(180, Math.floor(Math.min(previewParentW || window.innerWidth, padParentW || window.innerWidth)));

    const availH = isSideBySide
      ? Math.max(120, Math.floor(vh - chromeH - 8))
      : Math.max(96, Math.floor((vh - chromeH - 8) / 2));

    const aspect = (Number.isFinite(lastSlideAspect) && lastSlideAspect > 0.25 && lastSlideAspect < 5)
      ? lastSlideAspect
      : (16 / 9);

    let boxW = availW;
    let boxH = Math.round(boxW / aspect);
    if (boxH > availH) {
      boxH = availH;
      boxW = Math.round(boxH * aspect);
    }
    boxW = Math.max(120, Math.min(availW, boxW));
    boxH = Math.max(80, Math.min(availH, boxH));

    applyExactBoxSize(dom.rmPreviewWrap, boxW, boxH);
    if (dom.rmTouchpad) {
      applyExactBoxSize(dom.rmTouchpad, boxW, boxH);
    }
    if (dom.rmPadPanel) {
      dom.rmPadPanel.style.setProperty('max-height', 'none', 'important');
      dom.rmPadPanel.style.setProperty('height', 'auto', 'important');
      dom.rmPadPanel.style.setProperty('flex', '0 0 auto', 'important');
    }
    if (dom.rmNotePanel) {
      dom.rmNotePanel.style.setProperty('height', `${Math.max(boxH, Math.round(boxH + lastPadExtraH))}px`, 'important');
      dom.rmNotePanel.style.setProperty('max-height', `${Math.max(boxH, Math.round(boxH + lastPadExtraH))}px`, 'important');
      dom.rmNotePanel.style.setProperty('min-height', `${boxH}px`, 'important');
      dom.rmNotePanel.style.setProperty('flex', '0 0 auto', 'important');
    }

    if (window.scrollY > 0 || document.documentElement.scrollTop > 0) {
      window.scrollTo(0, 0);
    }
    requestAnimationFrame(applyRemotePreviewTransform);
  }

  function clearRemoteLayoutFix() {
    remoteFixActive = false;
    document.documentElement.classList.remove('mode-remote-html');
    document.documentElement.style.height = '';
    document.body.style.height = '';
    if (dom.remoteApp) {
      dom.remoteApp.classList.remove('remote-split-mode');
      dom.remoteApp.style.height = '';
      dom.remoteApp.style.maxHeight = '';
    }
    if (splitViewEl) splitViewEl.classList.add('hidden');
    if (singleLoadingEl) {
      singleLoadingEl.remove();
      singleLoadingEl = null;
    }
    if (splitHostContainer) {
      Array.from(splitHostContainer.children).forEach((el) => el.classList.remove('rm-single-only'));
    }
    const styleEl = document.getElementById(REMOTE_STYLE_ID);
    if (styleEl) styleEl.remove();
    restoreRemoteAncestors();
    const resetProps = ['width', 'height', 'min-width', 'min-height', 'max-width', 'max-height', 'flex'];
    [dom.rmPreviewWrap, dom.rmTouchpad, dom.rmPadPanel, dom.rmNotePanel].forEach((el) => {
      if (!el) return;
      resetProps.forEach((prop) => el.style.removeProperty(prop));
    });
  }

  function enterRemoteMode(prefillCode) {
    dom.desktopApp.classList.add('hidden');
    dom.remoteApp.classList.remove('hidden');
    document.body.classList.add('mode-remote');
    state.remoteTarget = 'SPLIT';
    remoteFixActive = true;
    renderRemoteTargets();
    syncRemoteViewMode();
    requestAnimationFrame(applyRemoteLayoutFix);
    setTimeout(applyRemoteLayoutFix, 160);

    if (prefillCode) {
      dom.rmJoinInput.value = prefillCode.toUpperCase();
      connectRemoteClient(prefillCode.toUpperCase());
    } else {
      dom.rmJoinBox.classList.remove('hidden');
    }
  }

  function renderRemoteTargets() {
    const rc = state.remoteClient;
    const displays = (rc.displays && rc.displays.length) ? rc.displays : ['A', 'B'];
    const list = ['SPLIT', ...displays, 'ALL'];
    dom.rmTargets.innerHTML = '';
    list.forEach((id) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `rm-target-btn${state.remoteTarget === id ? ' active' : ''}`;
      if (id === 'SPLIT') {
        b.textContent = displays.length === 2 ? `แบ่งจอ ${displays[0]}/${displays[1]}` : `แบ่ง ${displays.length} จอ`;
      } else if (id === 'ALL') {
        b.textContent = 'ทุกจอ';
      } else {
        b.textContent = `จอ ${id}`;
      }
      b.addEventListener('click', () => {
        state.remoteTarget = id;
        renderRemoteTargets();
        syncRemoteViewMode();
        sendRemote({ type: 'SELECT_TARGET', target: id });
      });
      dom.rmTargets.appendChild(b);
    });
  }

  function sendRemote(msg) {
    const c = state.remoteClient.conn;
    safeSendConn(c, { ...msg, target: msg.target || state.remoteTarget });
  }

  function applyRemotePreviewTransform() {
    const rc = state.remoteClient;
    const img = dom.rmPreviewImg;
    if (!img || !dom.rmPreviewWrap) return;

    const applyImgTransform = (wrapEl, imgEl) => {
      if (!wrapEl || !imgEl) return;
      if (!Number.isFinite(rc.zoom) || rc.zoom <= 1.005) {
        imgEl.style.transform = '';
        return;
      }
      const box = wrapEl.getBoundingClientRect();
      if (!box.width || !box.height) return;
      const natW = imgEl.naturalWidth || 16;
      const natH = imgEl.naturalHeight || 9;
      const fitScale = Math.min(box.width / natW, box.height / natH);
      const fitW = natW * fitScale;
      const fitH = natH * fitScale;
      const tx = rc.panX * fitW;
      const ty = rc.panY * fitH;
      imgEl.style.transform = `translate3d(${tx}px, ${ty}px, 0) scale(${rc.zoom})`;
    };

    if (!Number.isFinite(rc.zoom) || rc.zoom <= 1.005) {
      rc.zoom = 1;
      rc.panX = 0;
      rc.panY = 0;
      img.style.transform = '';
      if (dom.rmPadImg) dom.rmPadImg.style.transform = '';
      dom.rmZoomReset.textContent = '100%';
      dom.rmPanHint.classList.add('hidden');
      return;
    }

    const maxPan = Math.max(0, (rc.zoom - 1) / 2);
    rc.panX = clamp(rc.panX || 0, -maxPan, maxPan);
    rc.panY = clamp(rc.panY || 0, -maxPan, maxPan);
    applyImgTransform(dom.rmPreviewWrap, img);
    applyImgTransform(dom.rmTouchpad, dom.rmPadImg);
    dom.rmZoomReset.textContent = `${Math.round(rc.zoom * 100)}%`;
    dom.rmPanHint.classList.toggle('hidden', rc.zoom <= 1.01);
  }

  function makePageKey(msg) {
    const total = msg.total || 0;
    if (total <= 0) return '';
    return `${msg.deckId || ''}:${msg.page || 0}`;
  }

  function applyIncomingPaneMeta(msg) {
    const id = msg.displayId || 'A';
    const ps = ensurePaneState(id);
    ps.deckId = msg.deckId || '';
    ps.page = msg.page || 0;
    ps.total = msg.total || 0;
    ps.expectedKey = makePageKey(msg);
    ps.zoom = Number.isFinite(msg.zoom)
      ? (Math.abs(msg.zoom - 1) < 0.01 ? 1 : clamp(msg.zoom, 1, 4))
      : 1;
    const maxPan = Math.max(0, (ps.zoom - 1) / 2);
    ps.panX = ps.zoom === 1 ? 0 : clamp(msg.panX || 0, -maxPan, maxPan);
    ps.panY = ps.zoom === 1 ? 0 : clamp(msg.panY || 0, -maxPan, maxPan);
    ps.locked = !!msg.locked;
    ps.black = !!msg.black;
    ps.note = msg.note || '';
    if (ps.total === 0) {
      ps.dataUrl = null;
      ps.shownKey = '';
      ps.loading = false;
    }
    return ps;
  }

  function clearRemoteRetry(displayId) {
    const prev = remoteRetryTimers.get(displayId);
    if (prev) {
      clearTimeout(prev);
      remoteRetryTimers.delete(displayId);
    }
  }

  function scheduleRemotePullRetry(displayId, expectedKey, attempt = 0) {
    clearRemoteRetry(displayId);
    if (!expectedKey || attempt >= REMOTE_RETRY_DELAYS.length) return;
    const delay = REMOTE_RETRY_DELAYS[attempt];
    const tid = setTimeout(() => {
      remoteRetryTimers.delete(displayId);
      const ps = ensurePaneState(displayId);
      if (ps.expectedKey !== expectedKey || ps.shownKey === expectedKey) return;
      if (!state.remoteClient.conn?.open) return;
      sendRemote({ type: 'REQUEST_PREVIEW', target: displayId, imageOnly: true });
      scheduleRemotePullRetry(displayId, expectedKey, attempt + 1);
    }, delay);
    remoteRetryTimers.set(displayId, tid);
  }

  function clearAllRemoteRetries() {
    for (const tid of remoteRetryTimers.values()) clearTimeout(tid);
    remoteRetryTimers.clear();
  }

  function shouldMirrorToSingleView(displayId) {
    if (state.remoteTarget === 'SPLIT') return false;
    if (state.remoteTarget === 'ALL') {
      const first = (state.remoteClient.displays && state.remoteClient.displays[0]) || 'A';
      return displayId === first;
    }
    return displayId === state.remoteTarget;
  }

  async function connectRemoteClient(code) {
    const room = (code || '').trim().toUpperCase();
    if (room.length < 4) {
      dom.rmJoinError.textContent = 'กรุณากรอกรหัสห้องให้ครบ';
      return;
    }
    dom.rmJoinError.textContent = '';
    dom.rmRoomStatus.textContent = 'กำลังเชื่อมต่อ...';
    dom.rmRoomStatus.classList.remove('ok');
    state.remoteClient.shownKey = '';
    state.remoteClient.expectedKey = '';
    state.remoteClient.loading = false;
    state.remoteClient.panes = {};
    clearAllRemoteRetries();

    try {
      const PeerLib = await waitForGlobal('Peer');
      if (state.remoteClient.peer) {
        try { state.remoteClient.peer.destroy(); } catch (_) {}
      }
      const peer = new PeerLib({ debug: 0 });
      state.remoteClient.peer = peer;

      peer.on('open', () => {
        const conn = peer.connect(`slidedeck-${room}`, { reliable: true });
        state.remoteClient.conn = conn;
        conn.on('open', () => {
          dom.rmJoinBox.classList.add('hidden');
          dom.rmRoomStatus.textContent = `เชื่อมต่อ ${room}`;
          dom.rmRoomStatus.classList.add('ok');
          syncRemoteViewMode();
          sendRemote({ type: 'SELECT_TARGET', target: state.remoteTarget });
        });
        conn.on('data', (msg) => {
          if (!msg || !msg.type) return;
          const rc = state.remoteClient;

          if (msg.type === 'META') {
            rc.displays = (Array.isArray(msg.displays) && msg.displays.length) ? msg.displays : ['A', 'B'];
            if (state.remoteTarget !== 'SPLIT' && state.remoteTarget !== 'ALL' && !rc.displays.includes(state.remoteTarget)) {
              state.remoteTarget = 'SPLIT';
            }
            renderRemoteTargets();
            syncRemoteViewMode();
          } else if (msg.type === 'PREVIEW_META') {
            const id = msg.displayId || 'A';
            const ps = ensurePaneState(id);
            if (typeof msg.seq === 'number' && msg.seq < ps.metaSeq) return;
            if (typeof msg.seq === 'number') ps.metaSeq = msg.seq;
            applyIncomingPaneMeta(msg);

            if ((msg.total || 0) === 0) {
              clearRemoteRetry(id);
              ps.loading = false;
            } else if (ps.shownKey !== ps.expectedKey) {
              ps.loading = true;
              scheduleRemotePullRetry(id, ps.expectedKey, 0);
            } else {
              ps.loading = false;
            }
            renderSplitPaneState(id);
            if (shouldMirrorToSingleView(id)) applySingleViewFromPane(ps);
          } else if (msg.type === 'PREVIEW') {
            const id = msg.displayId || 'A';
            const ps = ensurePaneState(id);
            const imgKey = makePageKey(msg);
            const isNewerMeta = typeof msg.seq !== 'number' || msg.seq >= ps.metaSeq;
            const matchesExpected = Boolean(imgKey && imgKey === ps.expectedKey);

            // Never drop a valid image for the current slide even if a meta heartbeat bumped seq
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
            if (shouldMirrorToSingleView(id)) applySingleViewFromPane(ps);
          }
        });
        conn.on('close', () => {
          clearAllRemoteRetries();
          dom.rmRoomStatus.textContent = 'การเชื่อมต่อหลุด';
          dom.rmRoomStatus.classList.remove('ok');
        });
        conn.on('error', () => {
          dom.rmRoomStatus.textContent = 'ส่งข้อมูลขัดข้อง';
          dom.rmRoomStatus.classList.remove('ok');
        });
      });

      peer.on('error', () => {
        dom.rmJoinError.textContent = 'เชื่อมต่อห้องไม่ได้ — ตรวจสอบรหัสห้องและอินเทอร์เน็ต';
        dom.rmRoomStatus.textContent = 'เชื่อมต่อไม่สำเร็จ';
      });
    } catch (_) {
      dom.rmJoinError.textContent = 'โหลดระบบเชื่อมต่อไม่สำเร็จ';
    }
  }

  function bindRemoteControls() {
    const buzz = () => navigator.vibrate?.(12);
    dom.rmJoinBtn.addEventListener('click', () => connectRemoteClient(dom.rmJoinInput.value));
    dom.rmBackToHost.addEventListener('click', () => {
      clearAllRemoteRetries();
      clearRemoteLayoutFix();
      dom.remoteApp.classList.add('hidden');
      dom.desktopApp.classList.remove('hidden');
      document.body.classList.remove('mode-remote');
      renderMainStage();
    });
    dom.rmPrev.addEventListener('click', () => { buzz(); sendRemote({ type: 'STEP', delta: -1 }); });
    dom.rmNext.addEventListener('click', () => { buzz(); sendRemote({ type: 'STEP', delta: 1 }); });
    dom.rmBlack.addEventListener('click', () => { buzz(); sendRemote({ type: 'BLACK' }); });
    dom.rmLock.addEventListener('click', () => { buzz(); sendRemote({ type: 'LOCK' }); });

    const sendRmZoom = (z) => {
      const rc = state.remoteClient;
      rc.zoom = Math.abs(z - 1) < 0.02 ? 1 : clamp(z, 1, 4);
      if (rc.zoom <= 1.005) { rc.panX = 0; rc.panY = 0; }
      const maxPan = Math.max(0, (rc.zoom - 1) / 2);
      rc.panX = clamp(rc.panX, -maxPan, maxPan);
      rc.panY = clamp(rc.panY, -maxPan, maxPan);
      applyRemotePreviewTransform();
      sendRemote({ type: 'ZOOM', zoom: rc.zoom, panX: rc.panX, panY: rc.panY });
    };
    dom.rmZoomOut.addEventListener('click', () => sendRmZoom(state.remoteClient.zoom - 0.25));
    dom.rmZoomReset.addEventListener('click', () => sendRmZoom(1));
    dom.rmZoomIn.addEventListener('click', () => sendRmZoom(state.remoteClient.zoom + 0.25));

    dom.rmTabPad.addEventListener('click', () => {
      dom.rmTabPad.classList.add('active');
      dom.rmTabNote.classList.remove('active');
      dom.rmPadPanel.classList.remove('hidden');
      dom.rmNotePanel.classList.add('hidden');
      applyRemoteLayoutFix();
    });
    dom.rmTabNote.addEventListener('click', () => {
      dom.rmTabNote.classList.add('active');
      dom.rmTabPad.classList.remove('active');
      dom.rmNotePanel.classList.remove('hidden');
      dom.rmPadPanel.classList.add('hidden');
      applyRemoteLayoutFix();
    });

    window.addEventListener('resize', () => {
      if (remoteFixActive) applyRemoteLayoutFix();
    });
    window.addEventListener('orientationchange', () => {
      if (remoteFixActive) {
        setTimeout(() => {
          window.scrollTo(0, 0);
          applyRemoteLayoutFix();
        }, 180);
      }
    });
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', () => {
        if (remoteFixActive) applyRemoteLayoutFix();
      });
    }
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && remoteFixActive && state.remoteClient.conn?.open) {
        sendRemote({ type: 'REQUEST_PREVIEW', target: state.remoteTarget });
      }
    });

    // Touchpad laser (Single-screen mode)
    let padActive = false;
    let lastPadTs = 0;
    const handlePad = (e) => {
      const box = dom.rmTouchpad.getBoundingClientRect();
      if (box.width < 1 || box.height < 1) return;
      const rc = state.remoteClient;
      let x;
      let y;
      const hasPadImg = !!(dom.rmPadImg && !dom.rmPadImg.classList.contains('hidden') && dom.rmPadImg.naturalWidth > 0);
      if (hasPadImg) {
        const rect = computeRect(
          box.width,
          box.height,
          dom.rmPadImg.naturalWidth,
          dom.rmPadImg.naturalHeight,
          rc.zoom || 1,
          rc.panX || 0,
          rc.panY || 0
        );
        x = clamp((e.clientX - box.left - rect.left) / Math.max(1, rect.drawW), 0, 1);
        y = clamp((e.clientY - box.top - rect.top) / Math.max(1, rect.drawH), 0, 1);
        dom.rmLaserDot.style.left = `${rect.left + x * rect.drawW}px`;
        dom.rmLaserDot.style.top = `${rect.top + y * rect.drawH}px`;
      } else {
        x = clamp((e.clientX - box.left) / box.width, 0, 1);
        y = clamp((e.clientY - box.top) / box.height, 0, 1);
        dom.rmLaserDot.style.left = `${x * 100}%`;
        dom.rmLaserDot.style.top = `${y * 100}%`;
      }
      dom.rmTouchpad.classList.add('is-pointing');
      dom.rmLaserDot.classList.remove('hidden');

      if (dom.rmPreviewLaserDot && dom.rmPreviewImg && !dom.rmPreviewImg.classList.contains('hidden') && dom.rmPreviewImg.naturalWidth > 0) {
        const pBox = dom.rmPreviewWrap.getBoundingClientRect();
        if (pBox.width >= 1 && pBox.height >= 1) {
          const pRect = computeRect(
            pBox.width,
            pBox.height,
            dom.rmPreviewImg.naturalWidth,
            dom.rmPreviewImg.naturalHeight,
            rc.zoom || 1,
            rc.panX || 0,
            rc.panY || 0
          );
          dom.rmPreviewLaserDot.style.left = `${pRect.left + x * pRect.drawW}px`;
          dom.rmPreviewLaserDot.style.top = `${pRect.top + y * pRect.drawH}px`;
          dom.rmPreviewLaserDot.classList.remove('hidden');
        }
      }

      const now = Date.now();
      if (now - lastPadTs > 28) {
        lastPadTs = now;
        sendRemote({ type: 'LASER', active: true, x, y });
      }
    };
    dom.rmTouchpad.addEventListener('pointerdown', (e) => {
      padActive = true;
      dom.rmTouchpad.setPointerCapture?.(e.pointerId);
      handlePad(e);
    });
    dom.rmTouchpad.addEventListener('pointermove', (e) => {
      if (!padActive && !e.buttons) return;
      handlePad(e);
    });
    const endPad = () => {
      if (!padActive) return;
      padActive = false;
      dom.rmTouchpad.classList.remove('is-pointing');
      dom.rmLaserDot.classList.add('hidden');
      dom.rmPreviewLaserDot?.classList.add('hidden');
      sendRemote({ type: 'LASER', active: false });
    };
    dom.rmTouchpad.addEventListener('pointerup', endPad);
    dom.rmTouchpad.addEventListener('pointercancel', endPad);
    dom.rmTouchpad.addEventListener('lostpointercapture', endPad);
    dom.rmTouchpad.addEventListener('touchmove', (e) => { e.preventDefault(); }, { passive: false });

    // Single-screen preview gestures
    let panStart = null;
    let swipeStart = null;
    let pinchStart = null;
    let lastTap = 0;
    let lastPanTs = 0;

    dom.rmPreviewWrap.addEventListener('touchstart', (e) => {
      const rc = state.remoteClient;
      if (e.touches.length === 2) {
        pinchStart = {
          dist: Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY),
          zoom: rc.zoom
        };
        panStart = null;
        swipeStart = null;
        return;
      }
      if (e.touches.length === 1) {
        const now = Date.now();
        if (now - lastTap < 270) {
          sendRmZoom(rc.zoom > 1.05 ? 1 : 2);
          lastTap = 0;
          return;
        }
        lastTap = now;
        const t = e.touches[0];
        if (rc.zoom > 1.01) {
          const box = dom.rmPreviewWrap.getBoundingClientRect();
          const fitScale = Math.min(box.width / (dom.rmPreviewImg.naturalWidth || 16), box.height / (dom.rmPreviewImg.naturalHeight || 9));
          panStart = {
            x: t.clientX,
            y: t.clientY,
            panX: rc.panX,
            panY: rc.panY,
            fitW: (dom.rmPreviewImg.naturalWidth || 16) * fitScale,
            fitH: (dom.rmPreviewImg.naturalHeight || 9) * fitScale
          };
          swipeStart = null;
        } else {
          swipeStart = { x: t.clientX, y: t.clientY };
          panStart = null;
        }
      }
    }, { passive: true });

    dom.rmPreviewWrap.addEventListener('touchmove', (e) => {
      const rc = state.remoteClient;
      if (e.touches.length === 2 && pinchStart) {
        e.preventDefault();
        const dist = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
        rc.zoom = clamp(pinchStart.zoom * (dist / Math.max(1, pinchStart.dist)), 1, 4);
        const maxPan = Math.max(0, (rc.zoom - 1) / 2);
        rc.panX = clamp(rc.panX, -maxPan, maxPan);
        rc.panY = clamp(rc.panY, -maxPan, maxPan);
        applyRemotePreviewTransform();
        return;
      }
      if (panStart && e.touches.length === 1) {
        e.preventDefault();
        const t = e.touches[0];
        const maxPan = Math.max(0, (rc.zoom - 1) / 2);
        rc.panX = clamp(panStart.panX + (t.clientX - panStart.x) / Math.max(1, panStart.fitW), -maxPan, maxPan);
        rc.panY = clamp(panStart.panY + (t.clientY - panStart.y) / Math.max(1, panStart.fitH), -maxPan, maxPan);
        applyRemotePreviewTransform();
        const now = Date.now();
        if (now - lastPanTs > 50) {
          lastPanTs = now;
          sendRemote({ type: 'PAN', panX: rc.panX, panY: rc.panY });
        }
      }
    }, { passive: false });

    dom.rmPreviewWrap.addEventListener('touchend', (e) => {
      const rc = state.remoteClient;
      if (pinchStart && e.touches.length < 2) {
        pinchStart = null;
        sendRemote({ type: 'ZOOM', zoom: rc.zoom, panX: rc.panX, panY: rc.panY });
      }
      if (panStart) {
        panStart = null;
        sendRemote({ type: 'PAN', panX: rc.panX, panY: rc.panY });
      }
      if (swipeStart && e.changedTouches[0]) {
        const dx = e.changedTouches[0].clientX - swipeStart.x;
        const dy = e.changedTouches[0].clientY - swipeStart.y;
        if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy)) {
          buzz();
          sendRemote({ type: 'STEP', delta: dx < 0 ? 1 : -1 });
        }
        swipeStart = null;
      }
    }, { passive: true });
  }

  // ================= EVENT BINDINGS =================
  function bindDesktopEvents() {
    dom.btnAddFiles.addEventListener('click', () => dom.fileInput.click());
    dom.fileInput.addEventListener('change', (e) => {
      addPdfFiles(e.target.files);
      e.target.value = '';
    });

    dom.stageWrap.addEventListener('dragover', (e) => {
      e.preventDefault();
      dom.dropHint.classList.remove('hidden');
    });
    dom.stageWrap.addEventListener('dragleave', (e) => {
      if (!dom.stageWrap.contains(e.relatedTarget)) dom.dropHint.classList.add('hidden');
    });
    dom.stageWrap.addEventListener('drop', (e) => {
      e.preventDefault();
      dom.dropHint.classList.add('hidden');
      addPdfFiles(e.dataTransfer.files);
    });

    dom.btnDetectScreens.addEventListener('click', detectScreens);
    dom.btnWakeLock.addEventListener('click', toggleWakeLock);
    dom.btnSlideSorter.addEventListener('click', openSlideSorter);
    dom.sorterClose.addEventListener('click', closeSlideSorter);

    dom.btnMobileModal.addEventListener('click', () => {
      dom.customBaseUrl.value = getDefaultBaseUrl();
      renderQrCode();
      ensureHostPeer();
      dom.mobileModal.classList.remove('hidden');
    });
    dom.mobileClose.addEventListener('click', () => dom.mobileModal.classList.add('hidden'));
    dom.btnApplyUrl.addEventListener('click', () => {
      const val = dom.customBaseUrl.value.trim();
      if (val) localStorage.setItem(BASE_URL_KEY, val);
      renderQrCode();
      showToast('อัปเดตลิงก์ QR Code แล้ว');
    });
    dom.btnCopyUrl.addEventListener('click', async () => {
      const url = buildRemoteUrl();
      try {
        await navigator.clipboard.writeText(url);
      } catch (_) {
        const ta = document.createElement('textarea');
        ta.value = url;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
      }
      showToast('คัดลอกลิงก์แล้ว');
    });
    dom.btnOpenRemoteSelf.addEventListener('click', () => {
      dom.mobileModal.classList.add('hidden');
      enterRemoteMode(state.roomCode);
    });
    dom.btnEnterRemote.addEventListener('click', () => enterRemoteMode(''));

    dom.btnPrev.addEventListener('click', () => stepDisplay(getActiveDisplay(), -1));
    dom.btnNext.addEventListener('click', () => stepDisplay(getActiveDisplay(), 1));
    dom.btnZoomOut.addEventListener('click', () => { const d = getActiveDisplay(); setZoomAt(d, d.zoom - 0.25, undefined, undefined, dom.stageWrap, stageRect, stageOrig); });
    dom.btnZoomReset.addEventListener('click', () => { const d = getActiveDisplay(); setZoomAt(d, 1, undefined, undefined, dom.stageWrap, stageRect, stageOrig); });
    dom.btnZoomIn.addEventListener('click', () => { const d = getActiveDisplay(); setZoomAt(d, d.zoom + 0.25, undefined, undefined, dom.stageWrap, stageRect, stageOrig); });

    dom.btnLaser.addEventListener('click', () => {
      state.tool = state.tool === 'laser' ? 'none' : 'laser';
      renderMainStage();
    });
    dom.btnPen.addEventListener('click', () => {
      state.tool = state.tool === 'pen' ? 'none' : 'pen';
      renderMainStage();
    });
    dom.btnUndo.addEventListener('click', () => {
      const d = getActiveDisplay();
      const key = strokeKey(d);
      if (state.strokes[key]?.length) {
        state.strokes[key].pop();
        drawOverlayLayer(dom.overlayCanvas, dom.stageWrap, stageRect, d);
        syncProjector(d);
      }
    });
    dom.btnClearDraw.addEventListener('click', () => {
      const d = getActiveDisplay();
      delete state.strokes[strokeKey(d)];
      drawOverlayLayer(dom.overlayCanvas, dom.stageWrap, stageRect, d);
      syncProjector(d);
    });

    dom.btnLock.addEventListener('click', () => { const d = getActiveDisplay(); d.locked = !d.locked; onDisplayChanged(d, false, true); });
    dom.btnBlack.addEventListener('click', () => { const d = getActiveDisplay(); d.black = !d.black; if (d.black) d.white = false; onDisplayChanged(d, false, true); });
    dom.btnWhite.addEventListener('click', () => { const d = getActiveDisplay(); d.white = !d.white; if (d.white) d.black = false; onDisplayChanged(d, false, true); });

    dom.btnFullModal.addEventListener('click', () => {
      dom.fsModal.classList.remove('hidden');
      dom.fsModal.focus();
      requestAnimationFrame(renderFullscreenStage);
    });
    dom.fsClose.addEventListener('click', () => {
      dom.fsModal.classList.add('hidden');
      renderMainStage();
    });
    dom.fsPrev.addEventListener('click', () => stepDisplay(getActiveDisplay(), -1));
    dom.fsNext.addEventListener('click', () => stepDisplay(getActiveDisplay(), 1));
    dom.fsZoomOut.addEventListener('click', () => { const d = getActiveDisplay(); setZoomAt(d, d.zoom - 0.25, undefined, undefined, dom.fsWrap, fsRect, fsOrig); });
    dom.fsZoomReset.addEventListener('click', () => { const d = getActiveDisplay(); setZoomAt(d, 1, undefined, undefined, dom.fsWrap, fsRect, fsOrig); });
    dom.fsZoomIn.addEventListener('click', () => { const d = getActiveDisplay(); setZoomAt(d, d.zoom + 0.25, undefined, undefined, dom.fsWrap, fsRect, fsOrig); });
    dom.fsLock.addEventListener('click', () => { const d = getActiveDisplay(); d.locked = !d.locked; onDisplayChanged(d, false, true); renderFullscreenStage(); });
    dom.fsBlack.addEventListener('click', () => { const d = getActiveDisplay(); d.black = !d.black; onDisplayChanged(d, false, true); renderFullscreenStage(); });

    dom.btnAddDisplay.addEventListener('click', () => {
      const nextChar = String.fromCharCode(65 + state.displays.length);
      state.displays.push(makeDisplay(nextChar));
      renderDisplayCards();
      sendHostMeta();
      pushAllDisplaysToRemote(true, null);
    });

    dom.noteInput.addEventListener('input', () => {
      const d = getActiveDisplay();
      const key = strokeKey(d);
      if (!key) return;
      state.notes[key] = dom.noteInput.value;
      saveNotes();
      scheduleNoteSync(d.id);
    });

    dom.btnTimerToggle.addEventListener('click', () => {
      if (state.timer.running) {
        clearInterval(state.timer.iv);
        state.timer.running = false;
        dom.btnTimerToggle.textContent = 'เริ่ม';
      } else {
        state.timer.running = true;
        dom.btnTimerToggle.textContent = 'พัก';
        state.timer.iv = setInterval(() => {
          state.timer.sec++;
          dom.timerText.textContent = formatTimer(state.timer.sec);
        }, 1000);
      }
    });
    dom.btnTimerReset.addEventListener('click', () => {
      clearInterval(state.timer.iv);
      state.timer.running = false;
      state.timer.sec = 0;
      dom.timerText.textContent = '00:00';
      dom.btnTimerToggle.textContent = 'เริ่ม';
    });

    window.addEventListener('keydown', (e) => {
      if (!dom.remoteApp.classList.contains('hidden')) return;
      if (e.target.closest('input, textarea, select')) return;

      const d = getActiveDisplay();
      if ((e.ctrlKey || e.metaKey) && e.code === 'KeyZ') {
        e.preventDefault();
        dom.btnUndo.click();
        return;
      }
      if (e.code === 'Escape') {
        const wasFsOpen = !dom.fsModal.classList.contains('hidden');
        dom.fsModal.classList.add('hidden');
        closeSlideSorter();
        dom.mobileModal.classList.add('hidden');
        if (wasFsOpen) renderMainStage();
        return;
      }
      if (e.code === 'ArrowRight' || e.code === 'Space' || e.code === 'PageDown') {
        e.preventDefault();
        stepDisplay(d, 1);
      } else if (e.code === 'ArrowLeft' || e.code === 'PageUp') {
        e.preventDefault();
        stepDisplay(d, -1);
      } else if (e.code === 'KeyL') {
        d.locked = !d.locked;
        onDisplayChanged(d, false, true);
      } else if (e.code === 'KeyB') {
        d.black = !d.black;
        if (d.black) d.white = false;
        onDisplayChanged(d, false, true);
      } else if (e.code === 'KeyW') {
        d.white = !d.white;
        if (d.white) d.black = false;
        onDisplayChanged(d, false, true);
      } else if (e.code === 'KeyP') {
        state.tool = state.tool === 'laser' ? 'none' : 'laser';
        renderMainStage();
      } else if (e.code === 'KeyC') {
        dom.btnClearDraw.click();
      } else if (e.code === 'KeyG') {
        openSlideSorter();
      } else if (e.code === 'Equal' || e.code === 'NumpadAdd') {
        setZoomAt(d, d.zoom + 0.25, undefined, undefined, dom.stageWrap, stageRect, stageOrig);
      } else if (e.code === 'Minus' || e.code === 'NumpadSubtract') {
        setZoomAt(d, d.zoom - 0.25, undefined, undefined, dom.stageWrap, stageRect, stageOrig);
      } else if (e.code === 'Digit0' || e.code === 'Numpad0') {
        setZoomAt(d, 1, undefined, undefined, dom.stageWrap, stageRect, stageOrig);
      }
    });

    bindStagePointers(dom.stageWrap, dom.overlayCanvas, dom.baseCanvas, () => stageRect, () => stageOrig, false);
    bindStagePointers(dom.fsWrap, dom.fsOverlayCanvas, dom.fsBaseCanvas, () => fsRect, () => fsOrig, true);

    if ('ResizeObserver' in window) {
      new ResizeObserver(() => {
        if (!remoteFixActive) renderMainStage();
      }).observe(dom.stageWrap);
      new ResizeObserver(() => {
        if (!remoteFixActive && !dom.fsModal.classList.contains('hidden')) renderFullscreenStage();
      }).observe(dom.fsWrap);
    }
    window.addEventListener('resize', () => {
      if (!remoteFixActive) renderMainStage();
    });
  }

  // ================= INIT =================
  function init() {
    setupBroadcast();
    bindDesktopEvents();
    bindRemoteControls();
    renderDeckList();
    renderDisplayCards();
    renderSlidePlaylist();

    const params = new URLSearchParams(window.location.search);
    const remoteRoom = params.get('remote');
    if (remoteRoom) {
      enterRemoteMode(remoteRoom);
    } else {
      renderMainStage();
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
