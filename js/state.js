const BASE_URL_STORAGE_KEY = 'slidedeck_base_url';

export const SCREEN_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];

export const ICONS = {
  play: '<svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"/></svg>',
  pause: '<svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/></svg>',
  lock: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="11" x="3" y="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>',
  unlock: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="11" x="3" y="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 9.9-1"/></svg>'
};

// ===== DOM & Formatting Utilities =====
export const $ = (id) => document.getElementById(id);

export const clamp = (v, min, max) => Math.max(min, Math.min(max, v));

export const escapeHtml = (s) => String(s || '').replace(/[&<>"']/g, (c) => ({
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;'
}[c]));

export const screenTagClass = (sid) => (sid === 'A' ? '' : ' ' + sid.toLowerCase());

export function formatTime(sec) {
  const s = Math.max(0, Math.floor(sec || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return String(m).padStart(2, '0') + ':' + String(r).padStart(2, '0');
}

export function toast(msg) {
  const box = $('toastBox');
  if (!box) return;
  const el = document.createElement('div');
  el.className = 'toast-item';
  el.textContent = msg;
  box.appendChild(el);
  setTimeout(() => el.remove(), 2200);
}

// ===== Shared Resource & View Helpers =====
export function releaseCanvas(canvas) {
  if (!canvas) return;
  canvas.width = 0;
  canvas.height = 0;
}

export function cancelRenderTask(screen, taskKey) {
  const task = screen?.[taskKey];
  if (!task) return;
  screen[taskKey] = null;
  try {
    task.cancel();
  } catch (_) {}
}

export function clampPan(obj) {
  if (!obj) return;
  if (obj.zoom <= 1) {
    obj.zoom = 1;
    obj.panX = 0;
    obj.panY = 0;
    return;
  }
  const maxPan = Math.max(0, (obj.zoom - 1) / 2);
  obj.panX = clamp(obj.panX, -maxPan, maxPan);
  obj.panY = clamp(obj.panY, -maxPan, maxPan);
}

export function computeAnchoredZoom(view, targetZoom, anchorNx = 0.5, anchorNy = 0.5) {
  if (!view) return view;
  const oldZoom = view.zoom || 1;
  const z = clamp(Math.round(targetZoom * 100) / 100, 1, 4);
  if (z <= 1) {
    view.zoom = 1;
    view.panX = 0;
    view.panY = 0;
  } else {
    const ratio = z / oldZoom;
    const ox = anchorNx - 0.5;
    const oy = anchorNy - 0.5;
    view.panX = ox - (ox - view.panX) * ratio;
    view.panY = oy - (oy - view.panY) * ratio;
    view.zoom = z;
    clampPan(view);
  }
  return view;
}

export function resetProjectorCache(screen, clearPageKey = false) {
  if (!screen) return;
  cancelRenderTask(screen, 'projPdfTask');
  if (screen.projSrcOwned && screen.projSrcCanvas) {
    releaseCanvas(screen.projSrcCanvas);
  }
  screen.projSrcCanvas = null;
  screen.projSrcOwned = false;
  screen.projSrcPageKey = '';
  screen.projLastKey = '';
  screen.projPendingKey = '';
  if (clearPageKey) screen.projCanvasPageKey = '';
}

export function resetScreenView(screen, clearDeckState = false) {
  if (!screen) return;
  screen.zoom = 1;
  screen.panX = 0;
  screen.panY = 0;
  screen.strokes = [];
  resetProjectorCache(screen, clearDeckState);
  if (clearDeckState) {
    cancelRenderTask(screen, 'studioPdfTask');
    screen.lastSrcCanvas = null;
    screen.lastSrcPageKey = '';
  }
}

// ===== localStorage Persistence =====
export function getStoredBaseUrl() {
  try {
    return localStorage.getItem(BASE_URL_STORAGE_KEY) || '';
  } catch (_) {
    return '';
  }
}

export function setStoredBaseUrl(url) {
  const trimmed = String(url || '').trim();
  try {
    if (trimmed) localStorage.setItem(BASE_URL_STORAGE_KEY, trimmed);
    else localStorage.removeItem(BASE_URL_STORAGE_KEY);
  } catch (_) {}
}

// ===== Application State =====
export const createScreenState = (id) => ({
  id,
  deckId: '',
  page: 1,
  pinned: false,
  detached: false,
  zoom: 1,
  panX: 0,
  panY: 0,
  strokes: [],
  studioGen: 0,
  projGen: 0,
  projWin: null,
  lastSrcCanvas: null,
  lastSrcPageKey: '',
  projSrcCanvas: null,
  projSrcOwned: false,
  projSrcPageKey: '',
  studioPdfTask: null,
  projPdfTask: null,
  projLastKey: '',
  projPendingKey: '',
  projCanvasPageKey: '',
  videoMuted: false,
  videoLoop: true
});

export const state = {
  roomCode: 'RM-' + Math.floor(1000 + Math.random() * 9000),
  screenIds: ['A', 'B'],
  activeTarget: 'A',
  syncAB: false,
  tool: 'none', // 'none' | 'laser' | 'pen'
  leftFilter: 'slides',
  searchQuery: '',
  noteFontSize: 15,
  timerSec: 0,
  timerRunning: false,
  timerInterval: null,
  decks: new Map(),
  sharedNote: '',
  hostNoteFocused: false,
  hostNoteComposing: false,
  rmNoteFocused: false,
  rmNoteComposing: false,
  rmNoteCooldown: 0,
  previewCache: new Map(),
  screens: {
    A: createScreenState('A'),
    B: createScreenState('B')
  },
  peer: null,
  peerReady: false,
  conns: new Map(),
  remoteMode: false,
  remotePeer: null,
  remoteConn: null,
  remoteRoomCode: '',
  remoteManualClosed: false,
  remoteTestLocal: false,
  rmLaserMode: false,
  rmActiveTarget: 'A',
  lastRenderMs: 0,
  lastDpr: 1
};

export const getScreenIds = () => state.screenIds;

export function isProjectorOpen(sid) {
  const s = state.screens[sid];
  return !!(s && s.detached && s.projWin && !s.projWin.closed);
}

// ===== Lightweight Event Bus =====
const listeners = new Map();

export function on(event, handler) {
  if (!listeners.has(event)) listeners.set(event, new Set());
  listeners.get(event).add(handler);
  return () => off(event, handler);
}

export function off(event, handler) {
  listeners.get(event)?.delete(handler);
}

export function emit(event, payload) {
  const set = listeners.get(event);
  if (!set) return;
  for (const fn of set) {
    try {
      fn(payload);
    } catch (err) {
      console.error(`Event "${event}" handler error:`, err);
    }
  }
}