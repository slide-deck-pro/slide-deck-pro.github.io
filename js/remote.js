import {
  state,
  $,
  ICONS,
  clamp,
  escapeHtml,
  formatTime,
  toast,
  clampPan,
  computeAnchoredZoom,
  getScreenIds,
  getStoredBaseUrl,
  setStoredBaseUrl,
  releaseCanvas,
  emit
} from './state.js';
import {
  getRenderedPageCanvas,
  drainStudioRender,
  drainProjectorRender
} from './renderer.js';
import { syncProjectorLaser } from './projector.js';

const PEER_PREFIX = 'slidedeck-pro-';
const NETWORK_THROTTLE_MS = 32;
const NOTE_DEBOUNCE_MS = 80;
const NOTE_COOLDOWN_MS = 850;
const PREVIEW_MAX_WIDTH = 800;
const PREVIEW_JPEG_QUALITY = 0.76;
const MAX_RM_PREVIEW_CACHE = 60;

const peerIdForRoom = (code) => PEER_PREFIX + String(code || '').trim().toUpperCase();

// ===== Shared Throttle Helper (leading + trailing flush) =====
function createThrottledSender(fn, waitMs = NETWORK_THROTTLE_MS) {
  let lastSent = 0;
  let timer = null;
  let pendingArgs = null;

  const invoke = (...args) => {
    const now = performance.now();
    if (now - lastSent >= waitMs) {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      pendingArgs = null;
      lastSent = now;
      fn(...args);
    } else {
      pendingArgs = args;
      if (!timer) {
        timer = setTimeout(() => {
          timer = null;
          if (!pendingArgs) return;
          const a = pendingArgs;
          pendingArgs = null;
          lastSent = performance.now();
          fn(...a);
        }, Math.max(4, waitMs - (now - lastSent)));
      }
    }
  };

  invoke.flush = (...args) => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    pendingArgs = null;
    lastSent = performance.now();
    fn(...args);
  };

  invoke.cancel = () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    pendingArgs = null;
  };

  return invoke;
}

// ===== Host & Remote Runtime Tracking =====
const connMeta = new WeakMap(); // conn -> { sentPreviews: Set<string> }
const hostLaserPending = new Map(); // sid -> { x, y, visible }
const hostLaserRafs = new Map(); // sid -> rafId
const previewInFlight = new Map(); // `${deckId}_${page}` -> Promise<string|null>

const rmState = {
  screens: [],
  screenSig: '',
  syncAB: false,
  noteFontSize: 15,
  previewCache: new Map(), // previewKey -> dataUrl (LRU)
  views: new Map(), // sid -> { zoom, panX, panY }
  laserPending: new Map(), // sid -> { x, y, visible }
  laserRafs: new Map(), // sid -> rafId
  viewRafs: new Map(), // sid -> rafId
  noteTimer: null,
  lastTapTime: 0,
  lastTapSid: '',
  uiBound: false
};

function setRmPreviewCache(key, dataUrl) {
  if (!key || !dataUrl) return;
  if (rmState.previewCache.has(key)) rmState.previewCache.delete(key);
  rmState.previewCache.set(key, dataUrl);
  while (rmState.previewCache.size > MAX_RM_PREVIEW_CACHE) {
    const oldest = rmState.previewCache.keys().next().value;
    rmState.previewCache.delete(oldest);
  }
}

// ===== Host URL & QR Code =====
export function buildRemoteUrl() {
  const custom = getStoredBaseUrl();
  const base = (custom || window.location.href).split('#')[0].split('?')[0];
  const sep = base.includes('?') ? '&' : '?';
  return `${base}${sep}remote=${encodeURIComponent(state.roomCode)}`;
}

export function renderQr() {
  const box = $('qrBox');
  if (!box) return;
  box.innerHTML = '';
  const url = buildRemoteUrl();
  if (window.QRCode) {
    try {
      new window.QRCode(box, {
        text: url,
        width: 140,
        height: 140,
        colorDark: '#111318',
        colorLight: '#ffffff',
        correctLevel: window.QRCode.CorrectLevel.M
      });
      return;
    } catch (err) {
      console.warn('QR render failed:', err);
    }
  }
  const fallback = document.createElement('div');
  fallback.style.cssText = 'font-size:10px;color:#6b7280;text-align:center;word-break:break-all;padding:6px;';
  fallback.textContent = url;
  box.appendChild(fallback);
}

export async function copyRemoteLink() {
  const url = buildRemoteUrl();
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(url);
      toast('คัดลอกลิงก์ Remote แล้ว');
      return;
    }
  } catch (_) {}

  // Fallback for iframes / non-HTTPS contexts
  const ta = document.createElement('textarea');
  ta.value = url;
  ta.setAttribute('readonly', '');
  ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;';
  document.body.appendChild(ta);
  ta.select();
  try {
    document.execCommand('copy');
    toast('คัดลอกลิงก์ Remote แล้ว');
  } catch (_) {
    toast('คัดลอกไม่สำเร็จ กรุณาคัดลอกเองจากตั้งค่า URL');
  } finally {
    ta.remove();
  }
}

// ===== Host Peer Status UI =====
export function updatePeerStatusUI(customMsg = '') {
  const count = state.conns.size;
  const dot = $('peerDot');
  const railDot = $('railPeerDot');
  const stDot = $('stPeerDot');
  const txt = $('peerStatusText');
  const stTxt = $('stPeerText');
  const disBtn = $('btnDisconnectRemotes');

  let cls = 'warn';
  let badgeLabel = customMsg || 'กำลังเชื่อมต่อ PeerJS...';
  let stLabel = customMsg || 'PeerJS: กำลังเริ่ม';

  if (state.peerReady) {
    if (count > 0) {
      cls = 'ok';
      badgeLabel = `เชื่อมต่อรีโมตแล้ว (${count})`;
      stLabel = `PeerJS: เชื่อมต่อ ${count} เครื่อง`;
    } else {
      cls = 'ok';
      badgeLabel = `พร้อมรับรีโมต (${state.roomCode})`;
      stLabel = 'PeerJS: พร้อม';
    }
  } else if (customMsg) {
    cls = 'warn';
  }

  for (const el of [dot, railDot, stDot]) {
    if (!el) continue;
    el.classList.remove('ok', 'warn');
    el.classList.add(cls);
  }
  if (txt) txt.textContent = badgeLabel;
  if (stTxt) stTxt.textContent = stLabel;
  if (disBtn) disBtn.classList.toggle('hidden', count === 0);
}

// ===== Host Preview Cache & Payload Builders =====
function canvasToPreviewJpeg(srcCanvas) {
  if (!srcCanvas || !srcCanvas.width || !srcCanvas.height) return null;
  const scale = Math.min(1, PREVIEW_MAX_WIDTH / srcCanvas.width);
  const w = Math.max(2, Math.round(srcCanvas.width * scale));
  const h = Math.max(2, Math.round(srcCanvas.height * scale));
  const tmp = document.createElement('canvas');
  tmp.width = w;
  tmp.height = h;
  const ctx = tmp.getContext('2d', { alpha: false });
  ctx.fillStyle = '#14171f';
  ctx.fillRect(0, 0, w, h);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(srcCanvas, 0, 0, w, h);
  let url = null;
  try {
    url = tmp.toDataURL('image/jpeg', PREVIEW_JPEG_QUALITY);
  } catch (_) {
    url = null;
  } finally {
    releaseCanvas(tmp);
  }
  return url;
}

export function cachePreviewFromCanvas(deckId, pageNum, srcCanvas) {
  if (!deckId || !pageNum || !srcCanvas || !srcCanvas.width || !srcCanvas.height) return;
  if (state.conns.size === 0 && !state.remoteTestLocal) return;
  if (!state.decks.has(deckId)) return;
  const key = `${deckId}_${pageNum}`;
  if (state.previewCache.has(key)) return;
  const dataUrl = canvasToPreviewJpeg(srcCanvas);
  if (!dataUrl || !state.decks.has(deckId)) return;
  state.previewCache.set(key, dataUrl);
  sendPreviewPatchToRemotes(key, dataUrl);
}

function ensurePreviewAsync(deck, pageNum) {
  const key = `${deck.id}_${pageNum}`;
  if (state.previewCache.has(key) || previewInFlight.has(key)) return;

  const p = (async () => {
    try {
      const src = await getRenderedPageCanvas(deck, pageNum, PREVIEW_MAX_WIDTH);
      if (!src || !state.decks.has(deck.id)) return null;
      if (state.previewCache.has(key)) return state.previewCache.get(key);
      const dataUrl = canvasToPreviewJpeg(src);
      if (dataUrl && state.decks.has(deck.id)) {
        state.previewCache.set(key, dataUrl);
        sendPreviewPatchToRemotes(key, dataUrl);
      }
      return dataUrl;
    } catch (_) {
      return null;
    } finally {
      previewInFlight.delete(key);
    }
  })();
  previewInFlight.set(key, p);
}

export function buildRemotePayload(options = {}) {
  const { includePreviews = false, sentPreviews = null, includeNote = true } = options;
  const screens = getScreenIds().map((sid) => {
    const s = state.screens[sid];
    const deck = state.decks.get(s.deckId);
    const previewKey = deck ? `${deck.id}_${s.page}` : '';
    let preview = undefined;

    if (deck) {
      let cached = state.previewCache.get(previewKey) || null;
      if (!cached) {
        const liveSrc =
          (s.lastSrcPageKey === previewKey && s.lastSrcCanvas && s.lastSrcCanvas.width > 0)
            ? s.lastSrcCanvas
            : (s.projSrcPageKey === previewKey && s.projSrcCanvas && s.projSrcCanvas.width > 0)
            ? s.projSrcCanvas
            : null;
        if (liveSrc) {
          cached = canvasToPreviewJpeg(liveSrc);
          if (cached) state.previewCache.set(previewKey, cached);
        }
      }
      if (!cached) {
        ensurePreviewAsync(deck, s.page);
      } else if (includePreviews || !sentPreviews || !sentPreviews.has(previewKey)) {
        preview = cached;
      }
    }

    return {
      id: sid,
      deckName: deck ? deck.name : '',
      page: deck ? s.page : 0,
      numPages: deck ? deck.numPages : 0,
      pinned: !!s.pinned,
      zoom: s.zoom || 1,
      panX: s.panX || 0,
      panY: s.panY || 0,
      previewKey,
      preview
    };
  });

  const payload = {
    type: 'state',
    roomCode: state.roomCode,
    syncAB: !!state.syncAB,
    activeTarget: state.activeTarget,
    timerSec: state.timerSec,
    timerRunning: !!state.timerRunning,
    screens
  };
  if (includeNote) payload.note = state.sharedNote;
  return payload;
}

function sendPacketToConn(conn, packet) {
  if (!conn || !conn.open) return false;
  try {
    conn.send(packet);
    return true;
  } catch (err) {
    console.warn('Peer send failed:', err);
    return false;
  }
}

function sendPreviewPatchToRemotes(previewKey, preview) {
  if (state.remoteTestLocal) {
    applyRemotePreviewPatch({ previewKey, preview });
  }
  for (const conn of state.conns.values()) {
    if (!conn.open) continue;
    let meta = connMeta.get(conn);
    if (!meta) {
      meta = { sentPreviews: new Set() };
      connMeta.set(conn, meta);
    }
    if (sendPacketToConn(conn, { type: 'preview', previewKey, preview })) {
      meta.sentPreviews.add(previewKey);
    }
  }
}

export function broadcastStateToRemotes(options = {}) {
  const { includePreviews = false, includeNote = true } = options;

  if (state.remoteTestLocal) {
    applyRemoteStateToUI(buildRemotePayload({ includePreviews: true, includeNote }));
  }

  for (const [peerId, conn] of Array.from(state.conns.entries())) {
    if (!conn.open) {
      state.conns.delete(peerId);
      continue;
    }
    let meta = connMeta.get(conn);
    if (!meta) {
      meta = { sentPreviews: new Set() };
      connMeta.set(conn, meta);
    }
    const payload = buildRemotePayload({
      includePreviews,
      sentPreviews: meta.sentPreviews,
      includeNote
    });
    if (sendPacketToConn(conn, payload)) {
      payload.screens.forEach((sc) => {
        if (sc.preview && sc.previewKey) meta.sentPreviews.add(sc.previewKey);
      });
    }
  }
}

const sendViewThrottled = createThrottledSender((sid, zoom, panX, panY, fast, excludeConn) => {
  const pkt = { type: 'view', sid, zoom, panX, panY, fast: !!fast };
  if (state.remoteTestLocal) {
    applyRemoteViewToUI(pkt);
  }
  for (const conn of state.conns.values()) {
    if (conn === excludeConn || !conn.open) continue;
    sendPacketToConn(conn, pkt);
  }
}, NETWORK_THROTTLE_MS);

export function broadcastViewToRemotes(sid, fast = false, excludeConn = null) {
  const s = state.screens[sid];
  if (!s) return;
  if (fast) sendViewThrottled(sid, s.zoom, s.panX, s.panY, true, excludeConn);
  else sendViewThrottled.flush(sid, s.zoom, s.panX, s.panY, false, excludeConn);
}

export function broadcastNoteToRemotes(text, excludeConn = null) {
  const pkt = { type: 'note', text: String(text ?? '') };
  if (state.remoteTestLocal) {
    applyRemoteNoteToUI(pkt.text);
  }
  for (const conn of state.conns.values()) {
    if (conn === excludeConn || !conn.open) continue;
    sendPacketToConn(conn, pkt);
  }
}

export function broadcastTimerToRemotes() {
  const pkt = {
    type: 'timer',
    timerSec: state.timerSec,
    timerRunning: !!state.timerRunning
  };
  if (state.remoteTestLocal) {
    applyRemoteTimerToUI(pkt);
  }
  for (const conn of state.conns.values()) {
    if (!conn.open) continue;
    sendPacketToConn(conn, pkt);
  }
}

const sendHostLaserThrottled = createThrottledSender((sid, x, y, visible, excludeConn) => {
  const pkt = { type: 'laser', sid, x, y, visible: !!visible };
  if (state.remoteTestLocal) {
    updateRmLaserDot(sid, x, y, visible);
  }
  for (const conn of state.conns.values()) {
    if (conn === excludeConn || !conn.open) continue;
    sendPacketToConn(conn, pkt);
  }
}, NETWORK_THROTTLE_MS);

export function broadcastLaserToRemotes(sid, normX, normY, visible, excludeConn = null) {
  if (visible) sendHostLaserThrottled(sid, normX, normY, true, excludeConn);
  else sendHostLaserThrottled.flush(sid, normX, normY, false, excludeConn);
}

// ===== Host Laser Pointer (rAF-scheduled, 7px on Studio + 9px on Projector) =====
export function setHostLaserDot(sid, normX, normY, visible) {
  const x = clamp(normX, 0, 1);
  const y = clamp(normY, 0, 1);
  syncProjectorLaser(sid, x, y, visible);

  hostLaserPending.set(sid, { x, y, visible: !!visible });
  if (hostLaserRafs.has(sid)) return;
  const rafId = requestAnimationFrame(() => {
    hostLaserRafs.delete(sid);
    const pending = hostLaserPending.get(sid);
    if (!pending) return;
    const dot = $(`laser${sid}`);
    if (!dot) return;
    if (!pending.visible) {
      dot.style.display = 'none';
      return;
    }
    dot.style.display = 'block';
    dot.style.left = `${(pending.x * 100).toFixed(2)}%`;
    dot.style.top = `${(pending.y * 100).toFixed(2)}%`;
  });
  hostLaserRafs.set(sid, rafId);
}

// ===== Host Command Handler =====
export function handleRemoteCommand(msg, sourceConn = null) {
  if (!msg || typeof msg !== 'object') return;

  switch (msg.type) {
    case 'requestState': {
      if (sourceConn) {
        const meta = { sentPreviews: new Set() };
        connMeta.set(sourceConn, meta);
        const payload = buildRemotePayload({ includePreviews: true, includeNote: true });
        if (sendPacketToConn(sourceConn, payload)) {
          payload.screens.forEach((sc) => {
            if (sc.preview && sc.previewKey) meta.sentPreviews.add(sc.previewKey);
          });
        }
      }
      break;
    }
    case 'requestPreview': {
      const key = String(msg.previewKey || '');
      if (!key) break;
      const cached = state.previewCache.get(key);
      if (cached) {
        if (sourceConn) {
          if (sendPacketToConn(sourceConn, { type: 'preview', previewKey: key, preview: cached })) {
            let meta = connMeta.get(sourceConn);
            if (!meta) {
              meta = { sentPreviews: new Set() };
              connMeta.set(sourceConn, meta);
            }
            meta.sentPreviews.add(key);
          }
        } else if (state.remoteTestLocal) {
          applyRemotePreviewPatch({ previewKey: key, preview: cached });
        }
      } else {
        const m = key.match(/^(.*)_(\d+)$/);
        if (m) {
          const deck = state.decks.get(m[1]);
          const pageNum = Number(m[2]);
          if (deck && pageNum >= 1 && pageNum <= deck.numPages) {
            ensurePreviewAsync(deck, pageNum);
          }
        }
      }
      break;
    }
    case 'step': {
      emit('remote:commandStep', { sid: msg.sid, delta: Number(msg.delta) || 0 });
      break;
    }
    case 'pin': {
      emit('remote:togglePin', { sid: msg.sid });
      break;
    }
    case 'sync': {
      emit('remote:toggleSync', { value: typeof msg.value === 'boolean' ? msg.value : undefined });
      break;
    }
    case 'activeTarget': {
      if (msg.sid && state.screens[msg.sid]) {
        emit('remote:activeTarget', { sid: msg.sid });
      }
      break;
    }
    case 'view': {
      const s = state.screens[msg.sid];
      if (!s) break;
      s.zoom = clamp(Number(msg.zoom) || 1, 1, 4);
      s.panX = Number(msg.panX) || 0;
      s.panY = Number(msg.panY) || 0;
      clampPan(s);
      emit('remote:viewApplied', { sid: s.id, fast: !!msg.fast });
      broadcastViewToRemotes(s.id, !!msg.fast, sourceConn);
      break;
    }
    case 'laser': {
      if (!msg.sid || !state.screens[msg.sid]) break;
      const x = clamp(Number(msg.x) || 0, 0, 1);
      const y = clamp(Number(msg.y) || 0, 0, 1);
      const visible = !!msg.visible;
      setHostLaserDot(msg.sid, x, y, visible);
      broadcastLaserToRemotes(msg.sid, x, y, visible, sourceConn);
      break;
    }
    case 'note': {
      const text = String(msg.text ?? '');
      state.sharedNote = text;
      emit('remote:noteReceived', { text });
      broadcastNoteToRemotes(text, sourceConn);
      break;
    }
    case 'timerToggle': {
      emit('remote:toggleTimer');
      break;
    }
    case 'timerReset': {
      emit('remote:resetTimer');
      break;
    }
    default:
      break;
  }
}

// ===== Host PeerJS Setup & Disconnect =====
export function disconnectAllRemotes(silent = false) {
  const conns = Array.from(state.conns.values());
  if (!conns.length) return;
  for (const conn of conns) {
    sendPacketToConn(conn, { type: 'disconnect', reason: 'host_closed' });
  }
  state.conns.clear();
  updatePeerStatusUI();
  setTimeout(() => {
    for (const conn of conns) {
      try { conn.close(); } catch (_) {}
    }
  }, 90);
  if (!silent) toast('ตัดการเชื่อมต่อรีโมตทั้งหมดแล้ว');
}

export function initHostPeer() {
  if (state.remoteMode && !state.remoteTestLocal) return;
  if (!window.Peer) {
    updatePeerStatusUI('ไม่พบไลบรารี PeerJS');
    return;
  }
  if (state.peer) {
    try { state.peer.destroy(); } catch (_) {}
    state.peer = null;
  }

  state.peerReady = false;
  updatePeerStatusUI('กำลังเชื่อมต่อ PeerJS...');

  const hostId = peerIdForRoom(state.roomCode);
  let peer;
  try {
    peer = new window.Peer(hostId, { debug: 0 });
  } catch (err) {
    console.error('PeerJS init failed:', err);
    updatePeerStatusUI('เริ่ม PeerJS ไม่สำเร็จ');
    return;
  }
  state.peer = peer;

  peer.on('open', () => {
    state.peerReady = true;
    updatePeerStatusUI();
    renderQr();
  });

  peer.on('connection', (conn) => {
    const meta = { sentPreviews: new Set() };
    connMeta.set(conn, meta);

    conn.on('open', () => {
      state.conns.set(conn.peer, conn);
      updatePeerStatusUI();
      const payload = buildRemotePayload({ includePreviews: true, includeNote: true });
      if (sendPacketToConn(conn, payload)) {
        payload.screens.forEach((sc) => {
          if (sc.preview && sc.previewKey) meta.sentPreviews.add(sc.previewKey);
        });
      }
      toast('มี Mobile Remote เชื่อมต่อเข้ามา');
    });

    conn.on('data', (data) => handleRemoteCommand(data, conn));

    const cleanupConn = () => {
      if (state.conns.get(conn.peer) === conn) {
        state.conns.delete(conn.peer);
        updatePeerStatusUI();
      }
    };
    conn.on('close', cleanupConn);
    conn.on('error', cleanupConn);
  });

  peer.on('disconnected', () => {
    state.peerReady = false;
    updatePeerStatusUI('การเชื่อมต่อหลุด กำลังลองใหม่...');
    try { peer.reconnect(); } catch (_) {}
  });

  peer.on('error', (err) => {
    console.warn('Host Peer error:', err);
    if (err?.type === 'unavailable-id') {
      state.roomCode = 'RM-' + Math.floor(1000 + Math.random() * 9000);
      const badge = $('roomCodeBadge');
      if (badge) badge.textContent = `ROOM: ${state.roomCode}`;
      renderQr();
      setTimeout(initHostPeer, 250);
    } else {
      state.peerReady = false;
      updatePeerStatusUI('เชื่อมต่อ PeerJS ไม่สำเร็จ');
    }
  });
}

// ===================================================================
// ===== MOBILE REMOTE CLIENT & GESTURE ENGINE =====
// ===================================================================

const sendRmViewThrottled = createThrottledSender((sid, zoom, panX, panY, fast) => {
  sendRemoteCommand({ type: 'view', sid, zoom, panX, panY, fast: !!fast });
}, NETWORK_THROTTLE_MS);

const sendRmLaserThrottled = createThrottledSender((sid, x, y, visible) => {
  sendRemoteCommand({ type: 'laser', sid, x, y, visible: !!visible });
}, NETWORK_THROTTLE_MS);

function sendRemoteCommand(msg) {
  if (state.remoteTestLocal) {
    handleRemoteCommand(msg, null);
    return;
  }
  if (state.remoteConn && state.remoteConn.open) {
    try {
      state.remoteConn.send(msg);
    } catch (err) {
      console.warn('Remote send error:', err);
    }
  }
}

function getRmView(sid) {
  if (!rmState.views.has(sid)) {
    rmState.views.set(sid, { zoom: 1, panX: 0, panY: 0 });
  }
  return rmState.views.get(sid);
}

function updateRmZoomReadout() {
  const zoomEl = $('rmZoomVal');
  if (!zoomEl) return;
  const v = getRmView(state.rmActiveTarget);
  zoomEl.textContent = `${Math.round((v.zoom || 1) * 100)}%`;
}

function applyRmViewTransform(sid) {
  const v = getRmView(sid);
  const existingRaf = rmState.viewRafs.get(sid);
  if (existingRaf) return;
  const rafId = requestAnimationFrame(() => {
    rmState.viewRafs.delete(sid);
    const img = document.querySelector(`.rm-preview-card[data-sid="${sid}"] img`);
    if (img) {
      img.style.transform = `translate(${(v.panX * 100).toFixed(3)}%, ${(v.panY * 100).toFixed(3)}%) scale(${v.zoom.toFixed(4)})`;
    }
    if (sid === state.rmActiveTarget) updateRmZoomReadout();
  });
  rmState.viewRafs.set(sid, rafId);
}

function updateRmLaserDot(sid, normX, normY, visible) {
  rmState.laserPending.set(sid, { x: clamp(normX, 0, 1), y: clamp(normY, 0, 1), visible: !!visible });
  if (rmState.laserRafs.has(sid)) return;
  const rafId = requestAnimationFrame(() => {
    rmState.laserRafs.delete(sid);
    const pending = rmState.laserPending.get(sid);
    if (!pending) return;
    const dot = document.querySelector(`.rm-preview-card[data-sid="${sid}"] .rm-laser-dot`);
    if (!dot) return;
    if (!pending.visible) {
      dot.style.display = 'none';
      return;
    }
    dot.style.display = 'block';
    dot.style.left = `${(pending.x * 100).toFixed(2)}%`;
    dot.style.top = `${(pending.y * 100).toFixed(2)}%`;
  });
  rmState.laserRafs.set(sid, rafId);
}

function setRmActiveTarget(sid) {
  if (!sid || state.rmActiveTarget === sid) return;
  state.rmActiveTarget = sid;
  document.querySelectorAll('.rm-preview-card').forEach((card) => {
    card.classList.toggle('is-focused', card.dataset.sid === sid);
  });
  document.querySelectorAll('[data-rm-focus-btn]').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.rmFocusBtn === sid);
  });
  updateRmZoomReadout();
  sendRemoteCommand({ type: 'activeTarget', sid });
}

function zoomRmAt(sid, targetZoom, anchorNx = 0.5, anchorNy = 0.5, fast = false) {
  const v = getRmView(sid);
  computeAnchoredZoom(v, targetZoom, anchorNx, anchorNy);
  applyRmViewTransform(sid);
  if (fast) sendRmViewThrottled(sid, v.zoom, v.panX, v.panY, true);
  else sendRmViewThrottled.flush(sid, v.zoom, v.panX, v.panY, false);
}

function updateRmLaserUI() {
  const btn = $('rmLaserBtn');
  if (btn) btn.classList.toggle('is-danger-active', !!state.rmLaserMode);
  document.querySelectorAll('.rm-preview-card').forEach((card) => {
    card.classList.toggle('laser-on', !!state.rmLaserMode);
    const hint = card.querySelector('.rm-laser-hint');
    if (hint) hint.classList.toggle('hidden', !state.rmLaserMode);
  });
  if (!state.rmLaserMode) {
    rmState.screens.forEach((sc) => {
      updateRmLaserDot(sc.id, 0, 0, false);
      sendRmLaserThrottled.flush(sc.id, 0, 0, false);
    });
  }
}

export function applyRmNoteFontSize(px) {
  const size = clamp(Math.round(px || 15), 11, 28);
  rmState.noteFontSize = size;
  const box = $('rmNotesBox');
  const lbl = $('rmNoteFontLabel');
  if (box) box.style.fontSize = `${size}px`;
  if (lbl) lbl.textContent = `${size}px`;
}

export function applyRemoteTimerToUI(pkt) {
  if (!pkt) return;
  const disp = $('rmTimerDisplay');
  const toggle = $('rmTimerToggle');
  if (disp) disp.textContent = formatTime(pkt.timerSec || 0);
  if (toggle) {
    toggle.textContent = pkt.timerRunning ? '⏸' : '▶';
    toggle.classList.toggle('is-active', !!pkt.timerRunning);
  }
}

// Thai IME & focus/cooldown guard prevents tone marks from getting dropped while typing
export function applyRemoteNoteToUI(text) {
  const box = $('rmNotesBox');
  if (!box) return;
  if (state.rmNoteFocused || state.rmNoteComposing || Date.now() < state.rmNoteCooldown) {
    return;
  }
  const nextVal = String(text ?? '');
  if (box.value !== nextVal) {
    box.value = nextVal;
  }
}

export function applyRemoteViewToUI(pkt) {
  if (!pkt || !pkt.sid) return;
  const v = getRmView(pkt.sid);
  v.zoom = clamp(Number(pkt.zoom) || 1, 1, 4);
  v.panX = Number(pkt.panX) || 0;
  v.panY = Number(pkt.panY) || 0;
  clampPan(v);
  applyRmViewTransform(pkt.sid);
}

function applyRemotePreviewPatch(pkt) {
  if (!pkt?.previewKey || !pkt?.preview) return;
  setRmPreviewCache(pkt.previewKey, pkt.preview);
  for (const sc of rmState.screens) {
    if (sc.previewKey !== pkt.previewKey) continue;
    sc.preview = pkt.preview;
    const card = document.querySelector(`.rm-preview-card[data-sid="${sc.id}"]`);
    if (!card) continue;
    setRmCardImage(card, pkt.preview, pkt.previewKey, true);
  }
}

function setRmCardImage(card, src, previewKey, hasSlide = false) {
  let img = card.querySelector('img');
  const empty = card.querySelector('.rm-p-empty');
  if (src) {
    if (empty) empty.classList.add('hidden');
    if (!img) {
      img = document.createElement('img');
      img.alt = 'Slide preview';
      img.draggable = false;
      card.insertBefore(img, card.firstChild);
    }
    if (img.dataset.previewKey !== previewKey || img.src !== src) {
      img.dataset.previewKey = previewKey || '';
      img.src = src;
    }
    img.classList.remove('hidden');
    applyRmViewTransform(card.dataset.sid);
  } else {
    if (img) {
      img.classList.add('hidden');
      img.dataset.previewKey = '';
    }
    if (empty) {
      empty.textContent = hasSlide ? 'กำลังโหลดสไลด์...' : 'ไม่มีสไลด์';
      empty.classList.remove('hidden');
    }
  }
}

function renderRmSyncBar() {
  const bar = $('rmSyncControls');
  if (!bar) return;
  const ids = rmState.screens.map((s) => s.id);
  const parts = [];

  if (ids.length >= 2) {
    const label = ids.length === 2 ? 'ซิงค์ A+B' : `ซิงค์ทุกจอ (${ids.length})`;
    parts.push(
      `<button class="btn btn-sm ${rmState.syncAB ? 'is-active' : ''}" data-rm-sync-toggle="1" type="button">${escapeHtml(label)}</button>`
    );
  }
  if (ids.length >= 2) {
    ids.forEach((sid) => {
      parts.push(
        `<button class="btn btn-icon-sm ${state.rmActiveTarget === sid ? 'is-active' : ''}" data-rm-focus-btn="${sid}" type="button" title="เลือกคุมจอ ${sid}">${sid}</button>`
      );
    });
  } else if (ids.length === 1) {
    parts.push(`<span class="room-pill">จอ ${ids[0]}</span>`);
  }
  bar.innerHTML = parts.join('');
}

function buildRmStageCard(sc) {
  const sid = sc.id;
  const row = document.createElement('div');
  row.className = 'rm-stage-row';
  row.dataset.sid = sid;
  row.innerHTML = `
    <div class="rm-preview-card ${state.rmActiveTarget === sid ? 'is-focused' : ''} ${state.rmLaserMode ? 'laser-on' : ''}" data-sid="${sid}">
      <span class="rm-p-empty">ไม่มีสไลด์</span>
      <span class="rm-screen-badge">จอ ${sid}</span>
      <button class="rm-mini-lock ${sc.pinned ? 'is-locked' : ''}" data-rm-lock="${sid}" type="button" title="ล็อกจอ ${sid}">
        ${sc.pinned ? ICONS.lock : ICONS.unlock}
      </button>
      <div class="rm-laser-dot"></div>
      <span class="rm-laser-hint ${state.rmLaserMode ? '' : 'hidden'}">เลเซอร์</span>
      <span class="rm-page-pill tabular">0 / 0</span>
      <div class="rm-progress"><div class="rm-progress-fill"></div></div>
    </div>
    <div class="rm-side-nav">
      <button class="rm-side-btn" data-rm-step="-1" data-sid="${sid}" type="button" aria-label="สไลด์ก่อนหน้า จอ ${sid}">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m15 18-6-6 6-6"/></svg>
      </button>
      <button class="rm-side-btn rm-side-btn-next" data-rm-step="1" data-sid="${sid}" type="button" aria-label="สไลด์ถัดไป จอ ${sid}">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6"/></svg>
      </button>
    </div>
  `;

  const card = row.querySelector('.rm-preview-card');
  bindRmCardGestures(card, sid);
  return row;
}

function bindRmCardGestures(card, sid) {
  const getNormPos = (clientX, clientY) => {
    const rect = card.getBoundingClientRect();
    return {
      nx: rect.width ? clamp((clientX - rect.left) / rect.width, 0, 1) : 0.5,
      ny: rect.height ? clamp((clientY - rect.top) / rect.height, 0, 1) : 0.5,
      rect
    };
  };

  // --- Touch Gesture Engine (Pinch 2 fingers + Fallback 1-finger Pan + Double-Tap + Swipe + Laser) ---
  const touch = {
    mode: 'idle', // 'idle' | 'laser' | 'pinch' | 'pan' | 'swipe'
    wasPinch: false,
    startX: 0,
    startY: 0,
    lastX: 0,
    lastY: 0,
    startTime: 0,
    startPanX: 0,
    startPanY: 0,
    pinchStartDist: 1,
    pinchStartZoom: 1,
    pinchStartMidNx: 0.5,
    pinchStartMidNy: 0.5,
    moved: false
  };

  const beginPinch = (t0, t1) => {
    const rect = card.getBoundingClientRect();
    const v = getRmView(sid);
    touch.mode = 'pinch';
    touch.wasPinch = true;
    touch.moved = true;
    touch.pinchStartDist = Math.max(10, Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY));
    touch.pinchStartZoom = v.zoom || 1;
    touch.startPanX = v.panX || 0;
    touch.startPanY = v.panY || 0;
    touch.pinchStartMidNx = rect.width ? ((t0.clientX + t1.clientX) / 2 - rect.left) / rect.width : 0.5;
    touch.pinchStartMidNy = rect.height ? ((t0.clientY + t1.clientY) / 2 - rect.top) / rect.height : 0.5;
  };

  const beginPan = (t0) => {
    const v = getRmView(sid);
    touch.mode = 'pan';
    touch.startX = t0.clientX;
    touch.startY = t0.clientY;
    touch.lastX = t0.clientX;
    touch.lastY = t0.clientY;
    touch.startPanX = v.panX || 0;
    touch.startPanY = v.panY || 0;
  };

  card.addEventListener('touchstart', (e) => {
    if (e.target.closest?.('.rm-mini-lock')) return;
    setRmActiveTarget(sid);

    if (state.rmLaserMode) {
      e.preventDefault();
      touch.mode = 'laser';
      const t0 = e.touches[0];
      const { nx, ny } = getNormPos(t0.clientX, t0.clientY);
      updateRmLaserDot(sid, nx, ny, true);
      sendRmLaserThrottled.flush(sid, nx, ny, true);
      return;
    }

    if (e.touches.length >= 2) {
      e.preventDefault();
      beginPinch(e.touches[0], e.touches[1]);
      return;
    }

    const t0 = e.touches[0];
    touch.wasPinch = false;
    touch.moved = false;
    touch.startTime = Date.now();
    touch.startX = t0.clientX;
    touch.startY = t0.clientY;
    touch.lastX = t0.clientX;
    touch.lastY = t0.clientY;

    const v = getRmView(sid);
    if ((v.zoom || 1) > 1.01) {
      e.preventDefault();
      beginPan(t0);
    } else {
      touch.mode = 'swipe';
    }
  }, { passive: false });

  card.addEventListener('touchmove', (e) => {
    if (touch.mode === 'laser') {
      e.preventDefault();
      const t0 = e.touches[0];
      if (!t0) return;
      const { nx, ny } = getNormPos(t0.clientX, t0.clientY);
      updateRmLaserDot(sid, nx, ny, true);
      sendRmLaserThrottled(sid, nx, ny, true);
      return;
    }

    if (e.touches.length >= 2) {
      e.preventDefault();
      const t0 = e.touches[0];
      const t1 = e.touches[1];
      if (touch.mode !== 'pinch') beginPinch(t0, t1);
      const rect = card.getBoundingClientRect();
      const dist = Math.max(10, Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY));
      const midNx = rect.width ? ((t0.clientX + t1.clientX) / 2 - rect.left) / rect.width : 0.5;
      const midNy = rect.height ? ((t0.clientY + t1.clientY) / 2 - rect.top) / rect.height : 0.5;

      const v = getRmView(sid);
      const nextZoom = clamp(touch.pinchStartZoom * (dist / touch.pinchStartDist), 1, 4);
      if (nextZoom <= 1.001) {
        v.zoom = 1;
        v.panX = 0;
        v.panY = 0;
      } else {
        const ratio = nextZoom / touch.pinchStartZoom;
        const sx = touch.pinchStartMidNx - 0.5;
        const sy = touch.pinchStartMidNy - 0.5;
        const mx = midNx - 0.5;
        const my = midNy - 0.5;
        v.zoom = nextZoom;
        v.panX = mx - (sx - touch.startPanX) * ratio;
        v.panY = my - (sy - touch.startPanY) * ratio;
        clampPan(v);
      }
      applyRmViewTransform(sid);
      sendRmViewThrottled(sid, v.zoom, v.panX, v.panY, true);
      return;
    }

    const t0 = e.touches[0];
    if (!t0) return;
    touch.lastX = t0.clientX;
    touch.lastY = t0.clientY;
    const dx = t0.clientX - touch.startX;
    const dy = t0.clientY - touch.startY;
    if (Math.hypot(dx, dy) > 10) touch.moved = true;

    if (touch.mode === 'pan') {
      e.preventDefault();
      const rect = card.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const v = getRmView(sid);
      v.panX = touch.startPanX + dx / rect.width;
      v.panY = touch.startPanY + dy / rect.height;
      clampPan(v);
      applyRmViewTransform(sid);
      sendRmViewThrottled(sid, v.zoom, v.panX, v.panY, true);
    } else if (touch.mode === 'swipe') {
      if (Math.abs(dx) > Math.abs(dy) && Math.abs(dx) > 10) {
        e.preventDefault();
      }
    }
  }, { passive: false });

  const endTouch = (e) => {
    if (touch.mode === 'laser') {
      if (e.touches.length === 0) {
        touch.mode = 'idle';
        updateRmLaserDot(sid, 0, 0, false);
        sendRmLaserThrottled.flush(sid, 0, 0, false);
      }
      return;
    }

    // Smooth fallback: lifting 1 finger from a 2-finger pinch transitions seamlessly to 1-finger pan
    if (touch.mode === 'pinch' && e.touches.length === 1) {
      const v = getRmView(sid);
      if ((v.zoom || 1) > 1.01) {
        beginPan(e.touches[0]);
      } else {
        touch.mode = 'idle';
        sendRmViewThrottled.flush(sid, 1, 0, 0, false);
      }
      return;
    }

    if (e.touches.length > 0) return;

    const prevMode = touch.mode;
    const wasPinch = touch.wasPinch;
    const moved = touch.moved;
    const dx = touch.lastX - touch.startX;
    const dy = touch.lastY - touch.startY;
    const dt = Date.now() - touch.startTime;
    touch.mode = 'idle';
    touch.wasPinch = false;

    if (prevMode === 'pan' || wasPinch) {
      const v = getRmView(sid);
      sendRmViewThrottled.flush(sid, v.zoom, v.panX, v.panY, false);
    }

    if (wasPinch) return;

    if (!moved) {
      const now = Date.now();
      if (now - rmState.lastTapTime < 300 && rmState.lastTapSid === sid) {
        const { nx, ny } = getNormPos(touch.startX, touch.startY);
        const v = getRmView(sid);
        zoomRmAt(sid, (v.zoom || 1) > 1.05 ? 1 : 2, nx, ny, false);
        rmState.lastTapTime = 0;
        rmState.lastTapSid = '';
      } else {
        rmState.lastTapTime = now;
        rmState.lastTapSid = sid;
      }
      return;
    }

    if (prevMode === 'swipe' && Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.4 && dt < 650) {
      sendRemoteCommand({ type: 'step', sid, delta: dx < 0 ? 1 : -1 });
    }
  };

  card.addEventListener('touchend', endTouch, { passive: true });
  card.addEventListener('touchcancel', endTouch, { passive: true });

  // --- Mouse / Pen Pointer Support (Desktop Local Test Remote) ---
  let mouseDragging = false;
  let mouseMode = 'none'; // 'laser' | 'pan'
  let mouseStartX = 0;
  let mouseStartY = 0;
  let mouseStartPanX = 0;
  let mouseStartPanY = 0;

  card.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'touch' || e.button !== 0 || e.target.closest?.('.rm-mini-lock')) return;
    setRmActiveTarget(sid);

    if (state.rmLaserMode) {
      mouseDragging = true;
      mouseMode = 'laser';
      const { nx, ny } = getNormPos(e.clientX, e.clientY);
      updateRmLaserDot(sid, nx, ny, true);
      sendRmLaserThrottled.flush(sid, nx, ny, true);
      try { card.setPointerCapture(e.pointerId); } catch (_) {}
      return;
    }

    const v = getRmView(sid);
    if ((v.zoom || 1) > 1.01) {
      mouseDragging = true;
      mouseMode = 'pan';
      mouseStartX = e.clientX;
      mouseStartY = e.clientY;
      mouseStartPanX = v.panX;
      mouseStartPanY = v.panY;
      try { card.setPointerCapture(e.pointerId); } catch (_) {}
    }
  });

  card.addEventListener('pointermove', (e) => {
    if (!mouseDragging || e.pointerType === 'touch') return;
    if (mouseMode === 'laser') {
      const { nx, ny } = getNormPos(e.clientX, e.clientY);
      updateRmLaserDot(sid, nx, ny, true);
      sendRmLaserThrottled(sid, nx, ny, true);
    } else if (mouseMode === 'pan') {
      const rect = card.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const v = getRmView(sid);
      v.panX = mouseStartPanX + (e.clientX - mouseStartX) / rect.width;
      v.panY = mouseStartPanY + (e.clientY - mouseStartY) / rect.height;
      clampPan(v);
      applyRmViewTransform(sid);
      sendRmViewThrottled(sid, v.zoom, v.panX, v.panY, true);
    }
  });

  const endMouse = (e) => {
    if (!mouseDragging || e.pointerType === 'touch') return;
    mouseDragging = false;
    try { card.releasePointerCapture(e.pointerId); } catch (_) {}
    if (mouseMode === 'laser') {
      updateRmLaserDot(sid, 0, 0, false);
      sendRmLaserThrottled.flush(sid, 0, 0, false);
    } else if (mouseMode === 'pan') {
      const v = getRmView(sid);
      sendRmViewThrottled.flush(sid, v.zoom, v.panX, v.panY, false);
    }
    mouseMode = 'none';
  };
  card.addEventListener('pointerup', endMouse);
  card.addEventListener('pointercancel', endMouse);

  card.addEventListener('dblclick', (e) => {
    if (e.target.closest?.('.rm-mini-lock') || state.rmLaserMode) return;
    const { nx, ny } = getNormPos(e.clientX, e.clientY);
    const v = getRmView(sid);
    zoomRmAt(sid, (v.zoom || 1) > 1.05 ? 1 : 2, nx, ny, false);
  });

  card.addEventListener('wheel', (e) => {
    e.preventDefault();
    setRmActiveTarget(sid);
    const { nx, ny } = getNormPos(e.clientX, e.clientY);
    const v = getRmView(sid);
    const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
    zoomRmAt(sid, (v.zoom || 1) * factor, nx, ny, true);
  }, { passive: false });
}

export function applyRemoteStateToUI(payload) {
  if (!payload || !Array.isArray(payload.screens)) return;
  rmState.syncAB = !!payload.syncAB;

  // Resolve previews from payload, local LRU cache, or current active card
  const prevById = new Map(rmState.screens.map((s) => [s.id, s]));
  rmState.screens = payload.screens.map((sc) => {
    const old = prevById.get(sc.id);
    if (sc.preview && sc.previewKey) {
      setRmPreviewCache(sc.previewKey, sc.preview);
    }
    const resolvedPreview = sc.preview
      || (sc.previewKey ? rmState.previewCache.get(sc.previewKey) : '')
      || (old && old.previewKey === sc.previewKey ? old.preview : '');
    return {
      ...sc,
      preview: resolvedPreview
    };
  });

  if (!rmState.screens.some((s) => s.id === state.rmActiveTarget)) {
    state.rmActiveTarget = rmState.screens[0]?.id || 'A';
  }

  renderRmSyncBar();
  applyRemoteTimerToUI({ timerSec: payload.timerSec, timerRunning: payload.timerRunning });
  if (typeof payload.note === 'string') {
    applyRemoteNoteToUI(payload.note);
  }

  const list = $('rmStagesList');
  if (!list) return;
  const sig = rmState.screens.map((s) => s.id).join(',');
  if (rmState.screenSig !== sig) {
    rmState.screenSig = sig;
    list.innerHTML = '';
    rmState.screens.forEach((sc) => list.appendChild(buildRmStageCard(sc)));
  }

  rmState.screens.forEach((sc) => {
    const v = getRmView(sc.id);
    v.zoom = clamp(Number(sc.zoom) || 1, 1, 4);
    v.panX = Number(sc.panX) || 0;
    v.panY = Number(sc.panY) || 0;
    clampPan(v);

    const card = list.querySelector(`.rm-preview-card[data-sid="${sc.id}"]`);
    if (!card) return;
    card.classList.toggle('is-focused', state.rmActiveTarget === sc.id);
    card.classList.toggle('laser-on', !!state.rmLaserMode);

    setRmCardImage(card, sc.preview, sc.previewKey, sc.numPages > 0);
    if (sc.previewKey && !sc.preview && sc.numPages > 0) {
      sendRemoteCommand({ type: 'requestPreview', sid: sc.id, previewKey: sc.previewKey });
    }

    const pill = card.querySelector('.rm-page-pill');
    if (pill) pill.textContent = sc.numPages ? `${sc.page} / ${sc.numPages}` : '0 / 0';

    const prog = card.querySelector('.rm-progress-fill');
    if (prog) {
      const pct = sc.numPages ? clamp((sc.page / sc.numPages) * 100, 0, 100) : 0;
      prog.style.width = `${pct.toFixed(1)}%`;
    }

    const lockBtn = card.querySelector('.rm-mini-lock');
    if (lockBtn) {
      lockBtn.classList.toggle('is-locked', !!sc.pinned);
      lockBtn.innerHTML = sc.pinned ? ICONS.lock : ICONS.unlock;
    }

    const hint = card.querySelector('.rm-laser-hint');
    if (hint) hint.classList.toggle('hidden', !state.rmLaserMode);

    applyRmViewTransform(sc.id);
  });

  updateRmZoomReadout();
}

// ===== Remote Closed Fallback Screen =====
export function showRemoteClosedOverlay(title, sub, allowReconnect = false) {
  const ov = $('rmClosedOverlay');
  if (!ov) return;
  const t = $('rmClosedTitle');
  const s = $('rmClosedSub');
  const rc = $('rmReconnectBtn');
  if (t && title) t.textContent = title;
  if (s && sub) s.textContent = sub;
  if (rc) rc.classList.toggle('hidden', !allowReconnect);
  ov.classList.remove('hidden');
}

export function terminateRemoteSession(reason = 'user_closed') {
  sendRmViewThrottled.cancel();
  sendRmLaserThrottled.cancel();
  if (rmState.noteTimer) {
    clearTimeout(rmState.noteTimer);
    rmState.noteTimer = null;
  }

  // Local test remote exits cleanly back to Desktop Studio
  if (state.remoteTestLocal) {
    closeLocalTestRemote();
    return;
  }

  state.remoteManualClosed = true;
  if (state.remoteConn) {
    try { state.remoteConn.close(); } catch (_) {}
    state.remoteConn = null;
  }
  if (state.remotePeer) {
    try { state.remotePeer.destroy(); } catch (_) {}
    state.remotePeer = null;
  }

  const isHostClosed = reason === 'host_closed';
  showRemoteClosedOverlay(
    isHostClosed ? 'Host ตัดการเชื่อมต่อแล้ว' : 'ตัดการเชื่อมต่อแล้ว',
    'ระบบพยายามปิดหน้าเว็บนี้ให้อัตโนมัติแล้ว หากเบราว์เซอร์บล็อกการปิดแท็บอัตโนมัติ สามารถปัดปิดแท็บนี้ได้เลยครับ',
    isHostClosed
  );

  try {
    window.close();
  } catch (_) {}
}

// ===== Bind Remote UI Events (Delegated, Bound Once) =====
export function bindRemoteUIEvents() {
  if (rmState.uiBound) return;
  rmState.uiBound = true;

  $('rmCloseBtn')?.addEventListener('click', () => terminateRemoteSession('user_closed'));
  $('rmRetryCloseBtn')?.addEventListener('click', () => {
    try { window.close(); } catch (_) {}
    toast('หากแท็บไม่ปิดอัตโนมัติ กรุณาปัดปิดแท็บในเบราว์เซอร์');
  });
  $('rmReconnectBtn')?.addEventListener('click', () => {
    $('rmClosedOverlay')?.classList.add('hidden');
    state.remoteManualClosed = false;
    if (state.remoteRoomCode) startRemoteClient(state.remoteRoomCode);
  });

  $('rmTimerToggle')?.addEventListener('click', () => sendRemoteCommand({ type: 'timerToggle' }));
  $('rmTimerReset')?.addEventListener('click', () => sendRemoteCommand({ type: 'timerReset' }));

  $('rmLaserBtn')?.addEventListener('click', () => {
    state.rmLaserMode = !state.rmLaserMode;
    updateRmLaserUI();
  });

  $('rmZoomOut')?.addEventListener('click', () => {
    const v = getRmView(state.rmActiveTarget);
    zoomRmAt(state.rmActiveTarget, (v.zoom || 1) - 0.25, 0.5, 0.5, false);
  });
  $('rmZoomIn')?.addEventListener('click', () => {
    const v = getRmView(state.rmActiveTarget);
    zoomRmAt(state.rmActiveTarget, (v.zoom || 1) + 0.25, 0.5, 0.5, false);
  });
  $('rmZoomVal')?.addEventListener('click', () => {
    zoomRmAt(state.rmActiveTarget, 1, 0.5, 0.5, false);
  });

  // Delegated sync bar
  $('rmSyncControls')?.addEventListener('click', (e) => {
    const syncBtn = e.target.closest('[data-rm-sync-toggle]');
    if (syncBtn) {
      sendRemoteCommand({ type: 'sync' });
      return;
    }
    const focusBtn = e.target.closest('[data-rm-focus-btn]');
    if (focusBtn) {
      setRmActiveTarget(focusBtn.dataset.rmFocusBtn);
    }
  });

  // Delegated stage navigation & lock buttons
  $('rmStagesList')?.addEventListener('click', (e) => {
    const lockBtn = e.target.closest('[data-rm-lock]');
    if (lockBtn) {
      e.stopPropagation();
      sendRemoteCommand({ type: 'pin', sid: lockBtn.dataset.rmLock });
      return;
    }
    const stepBtn = e.target.closest('[data-rm-step]');
    if (stepBtn) {
      const sid = stepBtn.dataset.sid;
      setRmActiveTarget(sid);
      sendRemoteCommand({ type: 'step', sid, delta: Number(stepBtn.dataset.rmStep) || 0 });
    }
  });

  // Remote note font controls
  $('rmNoteDec')?.addEventListener('click', () => applyRmNoteFontSize(rmState.noteFontSize - 1));
  $('rmNoteInc')?.addEventListener('click', () => applyRmNoteFontSize(rmState.noteFontSize + 1));
  $('rmNoteFontLabel')?.addEventListener('click', () => applyRmNoteFontSize(15));

  // Shared Speaker Note with Thai IME Composition Guard
  const noteBox = $('rmNotesBox');
  if (noteBox) {
    const flushNoteSend = () => {
      if (rmState.noteTimer) {
        clearTimeout(rmState.noteTimer);
        rmState.noteTimer = null;
      }
      sendRemoteCommand({ type: 'note', text: noteBox.value });
    };

    const scheduleNoteSend = () => {
      if (rmState.noteTimer) clearTimeout(rmState.noteTimer);
      rmState.noteTimer = setTimeout(flushNoteSend, NOTE_DEBOUNCE_MS);
    };

    noteBox.addEventListener('focus', () => {
      state.rmNoteFocused = true;
    });
    noteBox.addEventListener('compositionstart', () => {
      state.rmNoteComposing = true;
    });
    noteBox.addEventListener('compositionend', () => {
      state.rmNoteComposing = false;
      state.rmNoteCooldown = Date.now() + NOTE_COOLDOWN_MS;
      flushNoteSend();
    });
    noteBox.addEventListener('input', () => {
      state.rmNoteCooldown = Date.now() + NOTE_COOLDOWN_MS;
      if (!state.rmNoteComposing) scheduleNoteSend();
    });
    noteBox.addEventListener('blur', () => {
      state.rmNoteFocused = false;
      state.rmNoteComposing = false;
      state.rmNoteCooldown = Date.now() + NOTE_COOLDOWN_MS;
      flushNoteSend();
    });
  }
}

// ===== Local Remote Simulator (Settings Modal -> "เปิดทดสอบ") =====
export function openLocalTestRemote() {
  bindRemoteUIEvents();
  rmState.previewCache.clear();
  state.remoteTestLocal = true;
  state.remoteMode = true;
  state.rmLaserMode = false;
  state.rmActiveTarget = state.activeTarget || getScreenIds()[0] || 'A';
  $('studioApp')?.classList.add('hidden');
  $('remoteApp')?.classList.remove('hidden');
  $('rmClosedOverlay')?.classList.add('hidden');
  const statusEl = $('rmConnStatus');
  if (statusEl) statusEl.textContent = 'โหมดทดสอบ';
  applyRmNoteFontSize(state.noteFontSize);
  applyRemoteStateToUI(buildRemotePayload({ includePreviews: true, includeNote: true }));
}

export function closeLocalTestRemote() {
  state.remoteTestLocal = false;
  state.remoteMode = false;
  state.rmLaserMode = false;
  updateRmLaserUI();
  $('remoteApp')?.classList.add('hidden');
  $('studioApp')?.classList.remove('hidden');
  // Re-sync studio canvases cleanly in case layout size settled while hidden
  getScreenIds().forEach((sid) => {
    drainStudioRender(sid, false);
    drainProjectorRender(sid, false);
  });
  emit('remote:localPreviewClosed');
}

// ===== Start Standalone Mobile Remote Client (?remote=ROOM) =====
export function startRemoteClient(roomCode) {
  bindRemoteUIEvents();
  rmState.previewCache.clear();
  state.remoteMode = true;
  state.remoteTestLocal = false;
  state.remoteManualClosed = false;
  state.remoteRoomCode = String(roomCode || '').trim().toUpperCase();

  $('studioApp')?.classList.add('hidden');
  $('remoteApp')?.classList.remove('hidden');
  applyRmNoteFontSize(state.noteFontSize);

  const statusEl = $('rmConnStatus');
  const setStatus = (txt) => {
    if (statusEl) statusEl.textContent = txt;
  };

  if (!window.Peer) {
    setStatus('ไม่พบ PeerJS');
    return;
  }

  if (state.remotePeer) {
    try { state.remotePeer.destroy(); } catch (_) {}
    state.remotePeer = null;
  }

  setStatus('กำลังเชื่อมต่อ...');
  const peer = new window.Peer(undefined, { debug: 0 });
  state.remotePeer = peer;

  peer.on('open', () => {
    const targetId = peerIdForRoom(state.remoteRoomCode);
    const conn = peer.connect(targetId, { reliable: true });
    state.remoteConn = conn;

    conn.on('open', () => {
      setStatus(`เชื่อมต่อแล้ว · ${state.remoteRoomCode}`);
      sendRemoteCommand({ type: 'requestState' });
    });

    conn.on('data', (msg) => {
      if (!msg || typeof msg !== 'object') return;
      switch (msg.type) {
        case 'state':
          applyRemoteStateToUI(msg);
          break;
        case 'preview':
          applyRemotePreviewPatch(msg);
          break;
        case 'view':
          applyRemoteViewToUI(msg);
          break;
        case 'note':
          applyRemoteNoteToUI(msg.text);
          break;
        case 'timer':
          applyRemoteTimerToUI(msg);
          break;
        case 'laser':
          if (msg.sid) updateRmLaserDot(msg.sid, Number(msg.x) || 0, Number(msg.y) || 0, !!msg.visible);
          break;
        case 'disconnect':
          terminateRemoteSession(msg.reason || 'host_closed');
          break;
        default:
          break;
      }
    });

    conn.on('close', () => {
      if (state.remoteManualClosed) return;
      setStatus('หลุดการเชื่อมต่อ');
      showRemoteClosedOverlay(
        'การเชื่อมต่อขาดหาย',
        'ไม่สามารถติดต่อหน้าจอหลักได้ในขณะนี้ กดเชื่อมต่อใหม่หาก Host ยังเปิดใช้งานอยู่ครับ',
        true
      );
    });

    conn.on('error', () => {
      if (state.remoteManualClosed) return;
      setStatus('เชื่อมต่อไม่สำเร็จ');
    });
  });

  peer.on('error', (err) => {
    console.warn('Remote Peer error:', err);
    if (state.remoteManualClosed) return;
    setStatus('ไม่พบห้องนี้');
    showRemoteClosedOverlay(
      'ไม่พบห้องควบคุม',
      `ตรวจสอบว่าหน้าจอหลักเปิดอยู่และรหัสห้อง ${state.remoteRoomCode} ถูกต้อง`,
      true
    );
  });
}