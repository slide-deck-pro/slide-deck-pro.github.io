import {
  state,
  $,
  ICONS,
  clamp,
  formatTime,
  isProjectorOpen,
  releaseCanvas,
  cancelRenderTask,
  emit
} from './state.js';
import { loadCachedImage, disposeDeckAssets } from './importer.js';

const MAX_PAGE_CACHE_SIZE = 48;
const MAX_PROJECTOR_DIM = 4096;

const pdfPageCache = new Map(); // `${deckId}_${pageNum}_${bucket}` -> HTMLCanvasElement
const pageRenderQueues = new Map(); // `${deckId}_${pageNum}` -> Promise
const zoomRerenderTimers = new Map(); // sid -> { win, id }
const fastRenderRafs = new Map(); // sid -> { win, id }

const thaiSegmenter = (typeof Intl !== 'undefined' && Intl.Segmenter)
  ? new Intl.Segmenter('th', { granularity: 'word' })
  : null;

function isCanvasUsable(c) {
  return !!(c && c.width > 0 && c.height > 0);
}

export function getPageCacheSize() {
  return pdfPageCache.size;
}

function setCachedPageCanvas(cacheKey, canvas) {
  if (pdfPageCache.has(cacheKey)) {
    const old = pdfPageCache.get(cacheKey);
    if (old !== canvas) releaseCanvas(old);
    pdfPageCache.delete(cacheKey);
  }
  while (pdfPageCache.size >= MAX_PAGE_CACHE_SIZE) {
    const oldestKey = pdfPageCache.keys().next().value;
    const oldestCanvas = pdfPageCache.get(oldestKey);
    pdfPageCache.delete(oldestKey);
    if (!isCanvasReferencedByScreen(oldestCanvas)) {
      releaseCanvas(oldestCanvas);
    }
  }
  pdfPageCache.set(cacheKey, canvas);
}

function isCanvasReferencedByScreen(canvas) {
  if (!canvas) return false;
  return Object.values(state.screens).some(
    (s) => s.lastSrcCanvas === canvas || s.projSrcCanvas === canvas
  );
}

function withPageRenderLock(deckId, pageNum, taskFn) {
  const key = `${deckId}_${pageNum}`;
  const prev = pageRenderQueues.get(key) || Promise.resolve();
  const next = prev.catch(() => {}).then(taskFn);
  const cleanup = next.finally(() => {
    if (pageRenderQueues.get(key) === cleanup) pageRenderQueues.delete(key);
  });
  pageRenderQueues.set(key, cleanup);
  return next;
}

export function clearScreenZoomTimer(sid) {
  const prev = zoomRerenderTimers.get(sid);
  if (prev) {
    try {
      (prev.win || window).clearTimeout(prev.id);
    } catch (_) {}
    zoomRerenderTimers.delete(sid);
  }
  const raf = fastRenderRafs.get(sid);
  if (raf) {
    try {
      (raf.win || window).cancelAnimationFrame(raf.id);
    } catch (_) {}
    fastRenderRafs.delete(sid);
  }
}

export function scheduleFastRender(sid, includeProjector = true) {
  if (fastRenderRafs.has(sid)) return;
  const s = state.screens[sid];
  const rafWin = (includeProjector && isProjectorOpen(sid) && s?.projWin) ? s.projWin : window;
  const id = rafWin.requestAnimationFrame(() => {
    fastRenderRafs.delete(sid);
    drainStudioRender(sid, true);
    if (includeProjector) drainProjectorRender(sid, true);
  });
  fastRenderRafs.set(sid, { win: rafWin, id });
}

export function scheduleZoomCrispRender(sid, delayMs = 150) {
  const prev = zoomRerenderTimers.get(sid);
  if (prev) {
    try {
      (prev.win || window).clearTimeout(prev.id);
    } catch (_) {}
    zoomRerenderTimers.delete(sid);
  }
  const s = state.screens[sid];
  const timerWin = isProjectorOpen(sid) && s?.projWin ? s.projWin : window;
  const id = timerWin.setTimeout(() => {
    zoomRerenderTimers.delete(sid);
    drainStudioRender(sid, false);
    drainProjectorRender(sid, false);
  }, delayMs);
  zoomRerenderTimers.set(sid, { win: timerWin, id });
}

export function purgeDeckResources(deckId) {
  const prefix = `${deckId}_`;

  // Release cached page bitmaps
  for (const [key, canvas] of Array.from(pdfPageCache.entries())) {
    if (key.startsWith(prefix)) {
      pdfPageCache.delete(key);
      releaseCanvas(canvas);
    }
  }

  // Clear preview JPEG data URLs
  for (const key of Array.from(state.previewCache.keys())) {
    if (key.startsWith(prefix)) state.previewCache.delete(key);
  }

  // Cancel any in-flight tasks & drop stale canvas refs on screens showing this deck
  for (const s of Object.values(state.screens)) {
    if (s.deckId === deckId) {
      clearScreenZoomTimer(s.id);
      cancelRenderTask(s, 'studioPdfTask');
      cancelRenderTask(s, 'projPdfTask');
      if (s.projSrcOwned && s.projSrcCanvas) releaseCanvas(s.projSrcCanvas);
      s.projSrcCanvas = null;
      s.projSrcOwned = false;
      s.projSrcPageKey = '';
      s.lastSrcCanvas = null;
      s.lastSrcPageKey = '';
      s.projLastKey = '';
      s.projPendingKey = '';
      s.projCanvasPageKey = '';
    }
  }

  // Revoke object URLs & destroy PDF.js document
  const deck = state.decks.get(deckId);
  if (deck) disposeDeckAssets(deck);
}

// ===== PPTX Slide Canvas Renderer (with Thai Intl.Segmenter wrapping) =====
function segmentTextTokens(str) {
  if (!str) return [];
  if (thaiSegmenter) {
    return Array.from(thaiSegmenter.segment(str), (s) => s.segment);
  }
  return str.match(/(\s+|\S+)/g) || [str];
}

function tracePptxShapePath(ctx, prst, x, y, w, h) {
  ctx.beginPath();
  if (prst === 'ellipse' || prst === 'oval') {
    ctx.ellipse(x + w / 2, y + h / 2, Math.abs(w) / 2, Math.abs(h) / 2, 0, 0, Math.PI * 2);
  } else if (prst === 'roundRect' || prst === 'snip1Rect') {
    const r = Math.min(Math.abs(w), Math.abs(h)) * 0.14;
    if (ctx.roundRect) ctx.roundRect(x, y, w, h, r);
    else ctx.rect(x, y, w, h);
  } else if (prst === 'triangle') {
    ctx.moveTo(x + w / 2, y);
    ctx.lineTo(x + w, y + h);
    ctx.lineTo(x, y + h);
    ctx.closePath();
  } else if (prst === 'line' || prst === 'straightConnector1') {
    ctx.moveTo(x, y);
    ctx.lineTo(x + w, y + h);
  } else {
    ctx.rect(x, y, w, h);
  }
}

function makeCanvasGrad(ctx, grad, x, y, w, h) {
  const rad = ((grad.angle || 0) * Math.PI) / 180;
  const cx = x + w / 2;
  const cy = y + h / 2;
  const dx = Math.cos(rad) * (w / 2);
  const dy = Math.sin(rad) * (h / 2);
  const g = ctx.createLinearGradient(cx - dx, cy - dy, cx + dx, cy + dy);
  grad.stops.forEach((st) => g.addColorStop(st.pos, st.color));
  return g;
}

function drawImageCropped(ctx, img, x, y, w, h, srcRect) {
  if (!img || !img.naturalWidth) return;
  if (srcRect) {
    const sx = img.naturalWidth * srcRect.l;
    const sy = img.naturalHeight * srcRect.t;
    const sw = Math.max(1, img.naturalWidth * (1 - srcRect.l - srcRect.r));
    const sh = Math.max(1, img.naturalHeight * (1 - srcRect.t - srcRect.b));
    ctx.drawImage(img, sx, sy, sw, sh, x, y, w, h);
  } else {
    ctx.drawImage(img, x, y, w, h);
  }
}

export async function renderPptxSlideToCanvas(deck, pageNum, widthPx) {
  const sl = deck.slides[pageNum - 1] || { bg: { kind: 'solid', color: '#ffffff' }, items: [] };
  const w = Math.max(320, Math.round(widthPx));
  const h = Math.max(180, Math.round(w / (deck.aspect || (16 / 9))));
  const ptToPx = w / (deck.slideWidthPt || 960);

  // Always create offscreen canvas on main document so Google Fonts load properly
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);
  if (sl.bg?.kind === 'solid') {
    ctx.fillStyle = sl.bg.color;
    ctx.fillRect(0, 0, w, h);
  } else if (sl.bg?.kind === 'grad') {
    ctx.fillStyle = makeCanvasGrad(ctx, sl.bg.grad, 0, 0, w, h);
    ctx.fillRect(0, 0, w, h);
  } else if (sl.bg?.kind === 'image') {
    const bgImg = await loadCachedImage(sl.bg.url);
    if (bgImg) ctx.drawImage(bgImg, 0, 0, w, h);
  }

  for (const item of sl.items) {
    const ix = item.x * w;
    const iy = item.y * h;
    const iw = item.w * w;
    const ih = item.h * h;

    ctx.save();
    if (item.rot || item.flipH || item.flipV) {
      ctx.translate(ix + iw / 2, iy + ih / 2);
      if (item.rot) ctx.rotate((item.rot * Math.PI) / 180);
      if (item.flipH || item.flipV) ctx.scale(item.flipH ? -1 : 1, item.flipV ? -1 : 1);
      ctx.translate(-(ix + iw / 2), -(iy + ih / 2));
    }

    if (item.kind === 'image') {
      const img = await loadCachedImage(item.url);
      if (img) {
        if (item.prst && item.prst !== 'rect') {
          tracePptxShapePath(ctx, item.prst, ix, iy, iw, ih);
          ctx.clip();
        }
        drawImageCropped(ctx, img, ix, iy, iw, ih, item.srcRect);
      }
    } else if (item.kind === 'shape') {
      tracePptxShapePath(ctx, item.prst, ix, iy, iw, ih);
      if (item.imgFill) {
        const img = await loadCachedImage(item.imgFill);
        if (img) {
          ctx.save();
          ctx.clip();
          drawImageCropped(ctx, img, ix, iy, iw, ih, item.imgSrcRect);
          ctx.restore();
        }
      } else if (item.gradFill) {
        ctx.fillStyle = makeCanvasGrad(ctx, item.gradFill, ix, iy, iw, ih);
        ctx.fill();
      } else if (item.fillColor) {
        ctx.fillStyle = item.fillColor;
        ctx.fill();
      }
      if (item.strokeColor && item.strokeWidthPt > 0) {
        ctx.strokeStyle = item.strokeColor;
        ctx.lineWidth = Math.max(1, item.strokeWidthPt * ptToPx);
        ctx.stroke();
      }

      if (item.paras && item.paras.length) {
        const padL = (item.insets?.l || 0.006) * w;
        const padR = (item.insets?.r || 0.006) * w;
        const padT = (item.insets?.t || 0.005) * h;
        const padB = (item.insets?.b || 0.005) * h;
        const boxW = Math.max(20, iw - padL - padR);
        const boxH = Math.max(16, ih - padT - padB);

        const buildWrappedLines = (scaleFactor) => {
          const lines = [];
          for (const p of item.paras) {
            let curRuns = [];
            let curW = 0;
            let curMaxH = Math.max(8, (p.maxPt || 18) * ptToPx * scaleFactor);
            const flushLine = () => {
              lines.push({ align: p.align, runs: curRuns, width: curW, height: curMaxH * 1.24 });
              curRuns = [];
              curW = 0;
              curMaxH = Math.max(8, (p.maxPt || 18) * ptToPx * scaleFactor);
            };
            for (const r of p.runs) {
              if (r.br) {
                flushLine();
                continue;
              }
              const px = Math.max(7, (r.fontSize || 18) * ptToPx * scaleFactor);
              const fontStr = `${r.italic ? 'italic ' : ''}${r.bold ? '700 ' : '400 '}${px}px 'Noto Sans Thai','Inter',sans-serif`;
              ctx.font = fontStr;
              const tokens = segmentTextTokens(r.text);
              for (const tok of tokens) {
                const tw = ctx.measureText(tok).width;
                if (curW + tw > boxW && curRuns.length > 0) {
                  flushLine();
                  if (!tok.trim()) continue;
                }
                if (tw > boxW && tok.length > 1) {
                  for (const ch of Array.from(tok)) {
                    const cw = ctx.measureText(ch).width;
                    if (curW + cw > boxW && curRuns.length > 0) flushLine();
                    curRuns.push({ text: ch, font: fontStr, color: r.color, width: cw, px });
                    curW += cw;
                    if (px > curMaxH) curMaxH = px;
                  }
                } else {
                  curRuns.push({ text: tok, font: fontStr, color: r.color, width: tw, px });
                  curW += tw;
                  if (px > curMaxH) curMaxH = px;
                }
              }
            }
            if (curRuns.length) flushLine();
          }
          return lines;
        };

        let scaleFactor = 1;
        let lines = buildWrappedLines(scaleFactor);
        let totalH = lines.reduce((acc, ln) => acc + ln.height, 0);
        if (totalH > boxH * 1.08 && boxH > 24) {
          scaleFactor = clamp(Math.sqrt(boxH / totalH), 0.52, 0.96);
          lines = buildWrappedLines(scaleFactor);
          totalH = lines.reduce((acc, ln) => acc + ln.height, 0);
        }

        let startY = iy + padT;
        if (item.vAlign === 'ctr') startY = iy + padT + Math.max(0, (boxH - totalH) / 2);
        else if (item.vAlign === 'b') startY = iy + padT + Math.max(0, boxH - totalH);

        ctx.textBaseline = 'top';
        let curY = startY;
        for (const ln of lines) {
          let curX = ix + padL;
          if (ln.align === 'ctr') curX = ix + padL + Math.max(0, (boxW - ln.width) / 2);
          else if (ln.align === 'r') curX = ix + padL + Math.max(0, boxW - ln.width);
          for (const seg of ln.runs) {
            ctx.font = seg.font;
            ctx.fillStyle = seg.color || '#111318';
            ctx.fillText(seg.text, curX, curY);
            curX += seg.width;
          }
          curY += ln.height;
        }
      }
    }
    ctx.restore();
  }
  return c;
}

export async function renderMediaDeckToCanvas(deck, widthPx) {
  const w = Math.max(320, Math.round(widthPx));
  const h = Math.round((w * 9) / 16);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#111318';
  ctx.fillRect(0, 0, w, h);

  if (deck.mediaKind === 'image') {
    const img = await loadCachedImage(deck.objectUrl);
    if (img && img.naturalWidth) {
      const s = Math.min(w / img.naturalWidth, h / img.naturalHeight);
      const dw = img.naturalWidth * s;
      const dh = img.naturalHeight * s;
      ctx.drawImage(img, (w - dw) / 2, (h - dh) / 2, dw, dh);
    }
  } else {
    ctx.fillStyle = '#94a3b8';
    ctx.font = `600 ${Math.round(w / 28)}px 'Inter','Noto Sans Thai',sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('▶ ' + deck.name, w / 2, h / 2);
  }
  return c;
}

// ===== Shared Page Bitmap Cache Renderer =====
export async function getRenderedPageCanvas(deck, pageNum, targetWidthPx, taskOwner = null) {
  const bucket = targetWidthPx <= 420 ? 400
    : targetWidthPx <= 1150 ? 1280
    : 2560;
  const cacheKey = `${deck.id}_${pageNum}_${bucket}`;
  if (pdfPageCache.has(cacheKey)) {
    const cached = pdfPageCache.get(cacheKey);
    if (isCanvasUsable(cached)) return cached;
    pdfPageCache.delete(cacheKey);
  }

  return withPageRenderLock(deck.id, pageNum, async () => {
    if (!state.decks.has(deck.id)) return null;
    if (pdfPageCache.has(cacheKey)) {
      const cached = pdfPageCache.get(cacheKey);
      if (isCanvasUsable(cached)) return cached;
      pdfPageCache.delete(cacheKey);
    }
    if (taskOwner && taskOwner.isStale()) return null;

    const t0 = performance.now();
    let outCanvas = null;

    try {
      if (deck.type === 'pdf') {
        const page = await deck.pdfDoc.getPage(pageNum);
        if (!state.decks.has(deck.id) || (taskOwner && taskOwner.isStale())) return null;
        const baseVp = page.getViewport({ scale: 1 });
        const scale = clamp(bucket / Math.max(baseVp.width, 1), 0.35, 4.0);
        const vp = page.getViewport({ scale });
        const c = document.createElement('canvas');
        c.width = Math.max(2, Math.round(vp.width));
        c.height = Math.max(2, Math.round(vp.height));
        const ctx = c.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, c.width, c.height);
        // Use intent: 'print' so PDF.js schedules via Promise microtasks instead of
        // parent window.requestAnimationFrame (which freezes when occluded by Fullscreen Projector)
        const task = page.render({ canvasContext: ctx, viewport: vp, intent: 'print' });
        taskOwner?.setTask(task);
        try {
          await task.promise;
        } finally {
          taskOwner?.clearTask(task);
        }
        if (taskOwner && taskOwner.isStale()) {
          releaseCanvas(c);
          return null;
        }
        outCanvas = c;
      } else if (deck.type === 'pptx') {
        outCanvas = await renderPptxSlideToCanvas(deck, pageNum, bucket);
      } else if (deck.type === 'media') {
        outCanvas = await renderMediaDeckToCanvas(deck, bucket);
      }
    } catch (err) {
      if (err?.name !== 'RenderingCancelledException') {
        console.warn('Page render failed:', err);
      }
    }

    if (outCanvas && isCanvasUsable(outCanvas) && state.decks.has(deck.id)) {
      setCachedPageCanvas(cacheKey, outCanvas);
      state.lastRenderMs = Math.round(performance.now() - t0);
      return outCanvas;
    }
    if (outCanvas) releaseCanvas(outCanvas);
    return null;
  });
}

// ===== Placement & Vector Viewport Rendering (up to 4K) =====
export function computeSlidePlacement(cw, ch, contentW, contentH, zoom, panX, panY) {
  const safeW = Math.max(1, contentW);
  const safeH = Math.max(1, contentH);
  const fitScale = Math.min(cw / safeW, ch / safeH);
  const renderScale = fitScale * zoom;
  const drawW = safeW * renderScale;
  const drawH = safeH * renderScale;
  const maxPanX = Math.max(0, (drawW - cw) / 2);
  const maxPanY = Math.max(0, (drawH - ch) / 2);
  const px = clamp(panX * cw, -maxPanX, maxPanX);
  const py = clamp(panY * ch, -maxPanY, maxPanY);
  return {
    fitScale,
    renderScale,
    drawX: (cw - drawW) / 2 + px,
    drawY: (ch - drawH) / 2 + py,
    drawW,
    drawH,
    cw,
    ch
  };
}

export function getProjectorCanvasDims(targetCanvas, projWin) {
  const rect = targetCanvas.getBoundingClientRect();
  const win = projWin || targetCanvas.ownerDocument?.defaultView || window;
  const cssW = Math.max(rect.width || 0, win.innerWidth || 0);
  const cssH = Math.max(rect.height || 0, win.innerHeight || 0);
  if (cssW < 10 || cssH < 10) return null;
  const dpr = clamp(win.devicePixelRatio || window.devicePixelRatio || 1, 1, 2.5);
  state.lastDpr = dpr;
  let cw = Math.max(2, Math.round(cssW * dpr));
  let ch = Math.max(2, Math.round(cssH * dpr));
  const maxDim = Math.max(cw, ch);
  if (maxDim > MAX_PROJECTOR_DIM) {
    const k = MAX_PROJECTOR_DIM / maxDim;
    cw = Math.max(2, Math.round(cw * k));
    ch = Math.max(2, Math.round(ch * k));
  }
  return { cw, ch, dpr };
}

function replaceOwnedProjSrc(s, nextCanvas, pageKey = '') {
  if (s.projSrcOwned && s.projSrcCanvas && s.projSrcCanvas !== nextCanvas) {
    releaseCanvas(s.projSrcCanvas);
  }
  s.projSrcCanvas = nextCanvas;
  s.projSrcOwned = !!nextCanvas;
  s.projSrcPageKey = nextCanvas ? pageKey : '';
}

// Renders ONLY the visible cw x ch viewport directly as true Vectors (PDF.js / PPTX / Native Image).
// Always creates offscreen canvases in the main document so PDF.js & Google Fonts render without square glyphs.
export async function renderVectorViewportToCanvas(deck, pageNum, targetCanvas, s, gen, dims) {
  if (!dims) return false;
  const { cw, ch } = dims;
  const pageKey = `${deck.id}_${pageNum}`;
  const t0 = performance.now();

  cancelRenderTask(s, 'projPdfTask');

  let tempOffscreen = null;
  try {
    let drawSource = null;
    let drawRect = null;

    if (deck.type === 'pdf') {
      const page = await deck.pdfDoc.getPage(pageNum);
      if (gen !== s.projGen) return false;
      const baseVp = page.getViewport({ scale: 1 });
      const pl = computeSlidePlacement(cw, ch, baseVp.width, baseVp.height, s.zoom, s.panX, s.panY);
      const vp = page.getViewport({ scale: pl.renderScale });

      if (s.zoom <= 1.01) {
        const sw = Math.max(2, Math.round(pl.drawW));
        const sh = Math.max(2, Math.round(pl.drawH));
        const slideOff = document.createElement('canvas');
        slideOff.width = sw;
        slideOff.height = sh;
        const sctx = slideOff.getContext('2d', { alpha: false });
        sctx.fillStyle = '#ffffff';
        sctx.fillRect(0, 0, sw, sh);
        // intent: 'print' prevents PDF.js from pausing on occluded parent window's rAF in Fullscreen
        const task = page.render({ canvasContext: sctx, viewport: vp, intent: 'print' });
        s.projPdfTask = task;
        try {
          await task.promise;
        } finally {
          if (s.projPdfTask === task) s.projPdfTask = null;
        }
        if (gen !== s.projGen) {
          releaseCanvas(slideOff);
          return false;
        }
        replaceOwnedProjSrc(s, slideOff, pageKey);
        drawSource = slideOff;
        drawRect = { x: pl.drawX, y: pl.drawY, w: pl.drawW, h: pl.drawH };
      } else {
        tempOffscreen = document.createElement('canvas');
        tempOffscreen.width = cw;
        tempOffscreen.height = ch;
        const octx = tempOffscreen.getContext('2d', { alpha: false });
        octx.fillStyle = '#000000';
        octx.fillRect(0, 0, cw, ch);
        octx.save();
        octx.fillStyle = '#ffffff';
        octx.fillRect(pl.drawX, pl.drawY, pl.drawW, pl.drawH);
        octx.beginPath();
        octx.rect(pl.drawX, pl.drawY, pl.drawW, pl.drawH);
        octx.clip();
        octx.translate(pl.drawX, pl.drawY);
        const task = page.render({ canvasContext: octx, viewport: vp, intent: 'print' });
        s.projPdfTask = task;
        try {
          await task.promise;
        } finally {
          if (s.projPdfTask === task) s.projPdfTask = null;
          octx.restore();
        }
        if (gen !== s.projGen) return false;
        drawSource = tempOffscreen;
        drawRect = { x: 0, y: 0, w: cw, h: ch };
      }
    } else if (deck.type === 'pptx') {
      const targetSlideW = Math.min(MAX_PROJECTOR_DIM, Math.max(1280, Math.round(cw * clamp(s.zoom, 1, 3))));
      const slideCanvas = await renderPptxSlideToCanvas(deck, pageNum, targetSlideW);
      if (gen !== s.projGen || !isCanvasUsable(slideCanvas)) {
        if (slideCanvas) releaseCanvas(slideCanvas);
        return false;
      }
      replaceOwnedProjSrc(s, slideCanvas, pageKey);
      const pl = computeSlidePlacement(cw, ch, slideCanvas.width, slideCanvas.height, s.zoom, s.panX, s.panY);
      drawSource = slideCanvas;
      drawRect = { x: pl.drawX, y: pl.drawY, w: pl.drawW, h: pl.drawH };
    } else if (deck.type === 'media' && deck.mediaKind === 'image') {
      const img = await loadCachedImage(deck.objectUrl);
      if (gen !== s.projGen || !img || !img.naturalWidth) return false;
      const pl = computeSlidePlacement(cw, ch, img.naturalWidth, img.naturalHeight, s.zoom, s.panX, s.panY);
      drawSource = img;
      drawRect = { x: pl.drawX, y: pl.drawY, w: pl.drawW, h: pl.drawH };
    } else {
      return false;
    }

    if (gen !== s.projGen || !drawSource) return false;
    if (targetCanvas.width !== cw || targetCanvas.height !== ch) {
      targetCanvas.width = cw;
      targetCanvas.height = ch;
    }
    const tctx = targetCanvas.getContext('2d', { alpha: false });
    tctx.setTransform(1, 0, 0, 1, 0, 0);
    tctx.fillStyle = '#000000';
    tctx.fillRect(0, 0, cw, ch);
    tctx.imageSmoothingEnabled = true;
    tctx.imageSmoothingQuality = 'high';
    tctx.drawImage(drawSource, drawRect.x, drawRect.y, drawRect.w, drawRect.h);
    state.lastRenderMs = Math.round(performance.now() - t0);
    return true;
  } catch (err) {
    if (err?.name !== 'RenderingCancelledException') {
      console.warn('Vector viewport render failed:', err);
    }
    return false;
  } finally {
    if (tempOffscreen) releaseCanvas(tempOffscreen);
  }
}

export function drawCanvasWithTransform(targetCanvas, srcCanvas, zoom, panX, panY, bgColor = '#14171f') {
  const rect = targetCanvas.getBoundingClientRect();
  const ownerWin = targetCanvas.ownerDocument?.defaultView || window;
  const dpr = clamp(ownerWin.devicePixelRatio || window.devicePixelRatio || 1, 1, 2);
  state.lastDpr = dpr;
  const cw = Math.max(2, Math.round(rect.width * dpr));
  const ch = Math.max(2, Math.round(rect.height * dpr));
  if (targetCanvas.width !== cw || targetCanvas.height !== ch) {
    targetCanvas.width = cw;
    targetCanvas.height = ch;
  }
  const ctx = targetCanvas.getContext('2d');
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = bgColor;
  ctx.fillRect(0, 0, cw, ch);
  if (!isCanvasUsable(srcCanvas)) return { drawX: 0, drawY: 0, drawW: cw, drawH: ch, cw, ch };

  const pl = computeSlidePlacement(cw, ch, srcCanvas.width, srcCanvas.height, zoom, panX, panY);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(srcCanvas, pl.drawX, pl.drawY, pl.drawW, pl.drawH);
  return pl;
}

export function drawStrokesOverlay(overlayCanvas, strokes) {
  const rect = overlayCanvas.getBoundingClientRect();
  const ownerWin = overlayCanvas.ownerDocument?.defaultView || window;
  const dpr = clamp(ownerWin.devicePixelRatio || window.devicePixelRatio || 1, 1, 2);
  const cw = Math.max(2, Math.round(rect.width * dpr));
  const ch = Math.max(2, Math.round(rect.height * dpr));
  if (overlayCanvas.width !== cw || overlayCanvas.height !== ch) {
    overlayCanvas.width = cw;
    overlayCanvas.height = ch;
  }
  const ctx = overlayCanvas.getContext('2d');
  ctx.clearRect(0, 0, cw, ch);
  if (!strokes || !strokes.length) return;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = '#ef4444';
  ctx.lineWidth = Math.max(2.5, 3 * dpr);
  for (const stroke of strokes) {
    if (stroke.length < 2) continue;
    ctx.beginPath();
    ctx.moveTo(stroke[0].x * cw, stroke[0].y * ch);
    for (let i = 1; i < stroke.length; i++) {
      ctx.lineTo(stroke[i].x * cw, stroke[i].y * ch);
    }
    ctx.stroke();
  }
}

// ===== Live Media Layer (Animated GIF / Video) =====
function bindVideoControls(sid, videoEl) {
  if (!videoEl) return;
  const s = state.screens[sid];
  const playBtn = $(`vidPlay${sid}`);
  const scrub = $(`vidScrub${sid}`);
  const timeEl = $(`vidTime${sid}`);
  const muteBtn = $(`vidMute${sid}`);
  const loopBtn = $(`vidLoop${sid}`);

  const syncProjVideo = (action) => {
    if (!s.projWin || s.projWin.closed) return;
    const pv = s.projWin.document.querySelector('#projMedia video');
    if (!pv) return;
    if (action === 'play') {
      pv.currentTime = videoEl.currentTime;
      pv.play().catch(() => {});
    } else if (action === 'pause') {
      pv.pause();
      pv.currentTime = videoEl.currentTime;
    } else if (action === 'seek') {
      pv.currentTime = videoEl.currentTime;
    }
  };

  playBtn.onclick = (e) => {
    e.stopPropagation();
    if (videoEl.paused) {
      videoEl.play().catch(() => {});
      playBtn.innerHTML = ICONS.pause;
      syncProjVideo('play');
    } else {
      videoEl.pause();
      playBtn.innerHTML = ICONS.play;
      syncProjVideo('pause');
    }
  };
  scrub.oninput = (e) => {
    e.stopPropagation();
    if (videoEl.duration) {
      videoEl.currentTime = (Number(scrub.value) / 100) * videoEl.duration;
      syncProjVideo('seek');
    }
  };
  muteBtn.onclick = (e) => {
    e.stopPropagation();
    s.videoMuted = !s.videoMuted;
    videoEl.muted = s.videoMuted;
    muteBtn.classList.toggle('is-on', s.videoMuted);
  };
  loopBtn.onclick = (e) => {
    e.stopPropagation();
    s.videoLoop = !s.videoLoop;
    videoEl.loop = s.videoLoop;
    loopBtn.classList.toggle('is-on', s.videoLoop);
  };
  videoEl.ontimeupdate = () => {
    if (videoEl.duration) {
      scrub.value = String((videoEl.currentTime / videoEl.duration) * 100);
      timeEl.textContent = `${formatTime(videoEl.currentTime)} / ${formatTime(videoEl.duration)}`;
    }
  };
  videoEl.onended = () => {
    if (!videoEl.loop) playBtn.innerHTML = ICONS.play;
  };
}

export function updateMediaLayer(containerEl, deck, pageNum, s, isProjector = false) {
  if (!containerEl) return;
  const mediaItems = [];
  let isStandaloneVideo = false;

  if (deck && deck.type === 'media') {
    if (deck.mediaKind === 'video') {
      isStandaloneVideo = true;
      mediaItems.push({ kind: 'video', url: deck.objectUrl, x: 0, y: 0, w: 1, h: 1 });
    } else if (deck.isAnimatedGif) {
      mediaItems.push({ kind: 'img', url: deck.objectUrl, x: 0, y: 0, w: 1, h: 1 });
    }
  } else if (deck && deck.type === 'pptx') {
    const sl = deck.slides[pageNum - 1];
    if (sl && sl.liveMedia && sl.liveMedia.length) {
      mediaItems.push(...sl.liveMedia);
      if (mediaItems.some((m) => m.kind === 'video')) isStandaloneVideo = true;
    }
  }

  const vidCtrl = !isProjector ? $(`videoCtrl${s.id}`) : null;
  if (!mediaItems.length) {
    containerEl.classList.add('hidden');
    if (containerEl.innerHTML) containerEl.innerHTML = '';
    containerEl.dataset.mediaKey = '';
    if (vidCtrl) vidCtrl.classList.add('hidden');
    return;
  }

  containerEl.classList.remove('hidden');
  const key = `${deck.id}_${pageNum}_${mediaItems.length}`;
  if (containerEl.dataset.mediaKey !== key) {
    containerEl.dataset.mediaKey = key;
    containerEl.innerHTML = '';
    const ownerDoc = containerEl.ownerDocument || document;
    mediaItems.forEach((m) => {
      const el = ownerDoc.createElement(m.kind === 'video' ? 'video' : 'img');
      el.src = m.url;
      el.style.left = (m.x * 100) + '%';
      el.style.top = (m.y * 100) + '%';
      el.style.width = (m.w * 100) + '%';
      el.style.height = (m.h * 100) + '%';
      if (m.kind === 'video') {
        el.playsInline = true;
        el.loop = s.videoLoop;
        el.muted = isProjector ? true : s.videoMuted;
      }
      containerEl.appendChild(el);
    });
    if (!isProjector && isStandaloneVideo) {
      bindVideoControls(s.id, containerEl.querySelector('video'));
    }
  }

  containerEl.style.transform = `translate(${s.panX * 100}%, ${s.panY * 100}%) scale(${s.zoom})`;
  if (vidCtrl) vidCtrl.classList.toggle('hidden', !isStandaloneVideo);
}

// ===== Render Drains (Studio & Detached Projector) =====
export async function drainStudioRender(sid, fastSyncOnly = false) {
  const s = state.screens[sid];
  if (!s) return;
  const canvas = $(`canvas${sid}`);
  const overlay = $(`overlay${sid}`);
  const emptyEl = $(`empty${sid}`);
  const blackoutEl = $(`blackout${sid}`);
  const mediaEl = $(`mediaLayer${sid}`);
  if (!canvas || !overlay) return;

  // When detached projector is open, blackout Studio preview and release backing store to save GPU load
  if (isProjectorOpen(sid)) {
    cancelRenderTask(s, 'studioPdfTask');
    blackoutEl?.classList.remove('hidden');
    emptyEl?.classList.add('hidden');
    if (mediaEl) {
      mediaEl.classList.add('hidden');
      mediaEl.innerHTML = '';
      mediaEl.dataset.mediaKey = '';
    }
    $(`videoCtrl${sid}`)?.classList.add('hidden');
    s.lastSrcCanvas = null;
    s.lastSrcPageKey = '';
    releaseCanvas(canvas);
    releaseCanvas(overlay);
    return;
  }
  blackoutEl?.classList.add('hidden');

  const deck = state.decks.get(s.deckId);
  if (!deck) {
    cancelRenderTask(s, 'studioPdfTask');
    s.lastSrcCanvas = null;
    s.lastSrcPageKey = '';
    emptyEl?.classList.remove('hidden');
    drawCanvasWithTransform(canvas, null, 1, 0, 0);
    drawStrokesOverlay(overlay, []);
    updateMediaLayer(mediaEl, null, 1, s, false);
    return;
  }
  emptyEl?.classList.add('hidden');
  drawStrokesOverlay(overlay, s.strokes);
  updateMediaLayer(mediaEl, deck, s.page, s, false);

  const pageKey = `${deck.id}_${s.page}`;
  if (fastSyncOnly && isCanvasUsable(s.lastSrcCanvas) && s.lastSrcPageKey === pageKey) {
    drawCanvasWithTransform(canvas, s.lastSrcCanvas, s.zoom, s.panX, s.panY);
    return;
  }

  cancelRenderTask(s, 'studioPdfTask');
  const gen = ++s.studioGen;
  const rect = canvas.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  // Keep Studio at >= 421px so it uses the 1280/2560 bucket separate from 400px thumbnails
  const targetW = Math.max(421, Math.round(rect.width * dpr * Math.min(s.zoom, 2)));
  const srcCanvas = await getRenderedPageCanvas(deck, s.page, targetW, {
    isStale: () => gen !== s.studioGen || isProjectorOpen(sid),
    setTask: (task) => { s.studioPdfTask = task; },
    clearTask: (task) => { if (s.studioPdfTask === task) s.studioPdfTask = null; }
  });
  if (gen !== s.studioGen || isProjectorOpen(sid) || !srcCanvas) return;
  s.lastSrcCanvas = srcCanvas;
  s.lastSrcPageKey = pageKey;
  drawCanvasWithTransform(canvas, srcCanvas, s.zoom, s.panX, s.panY);
  emit('slide:rendered', { sid, deckId: deck.id, page: s.page, canvas: srcCanvas });
  emit('status:update');
}

export async function drainProjectorRender(sid, fastSyncOnly = false) {
  const s = state.screens[sid];
  if (!isProjectorOpen(sid)) return;
  const doc = s.projWin.document;
  const canvas = doc.getElementById('projCanvas');
  const overlay = doc.getElementById('projOverlay');
  const mediaEl = doc.getElementById('projMedia');
  if (!canvas || !overlay) return;

  emit('projector:hudUpdate', sid);
  const deck = state.decks.get(s.deckId);
  if (!deck) {
    cancelRenderTask(s, 'projPdfTask');
    if (s.projSrcOwned && s.projSrcCanvas) releaseCanvas(s.projSrcCanvas);
    s.projSrcCanvas = null;
    s.projSrcOwned = false;
    s.projSrcPageKey = '';
    s.projLastKey = '';
    s.projPendingKey = '';
    s.projCanvasPageKey = '';
    drawCanvasWithTransform(canvas, null, 1, 0, 0, '#000000');
    drawStrokesOverlay(overlay, []);
    updateMediaLayer(mediaEl, null, 1, s, true);
    return;
  }
  drawStrokesOverlay(overlay, s.strokes);
  updateMediaLayer(mediaEl, deck, s.page, s, true);

  const dims = getProjectorCanvasDims(canvas, s.projWin);
  if (!dims) return;

  const pageKey = `${deck.id}_${s.page}`;
  if (fastSyncOnly) {
    const fastSrc = (isCanvasUsable(s.projSrcCanvas) && s.projSrcPageKey === pageKey)
      ? s.projSrcCanvas
      : pdfPageCache.get(`${deck.id}_${s.page}_2560`)
      || pdfPageCache.get(`${deck.id}_${s.page}_1280`);
    if (isCanvasUsable(fastSrc)) {
      drawCanvasWithTransform(canvas, fastSrc, s.zoom, s.panX, s.panY, '#000000');
    }
    return;
  }

  const renderKey = `${pageKey}_${dims.cw}x${dims.ch}_${s.zoom.toFixed(2)}_${s.panX.toFixed(3)}_${s.panY.toFixed(3)}`;

  // Skip redundant re-render if projector canvas already matches or is rendering this exact view
  if (
    s.projPendingKey === renderKey ||
    (s.projLastKey === renderKey && canvas.width === dims.cw && canvas.height === dims.ch)
  ) {
    return;
  }

  const gen = ++s.projGen;
  s.projPendingKey = renderKey;
  const pageChanged = s.projCanvasPageKey !== pageKey;

  try {
    // 1. Only show high-res cached preview when switching slides (never flash blurry 400px thumbnails)
    if (pageChanged) {
      const fastCached = pdfPageCache.get(`${deck.id}_${s.page}_2560`)
        || pdfPageCache.get(`${deck.id}_${s.page}_1280`);
      if (isCanvasUsable(fastCached)) {
        drawCanvasWithTransform(canvas, fastCached, s.zoom, s.panX, s.panY, '#000000');
        s.projCanvasPageKey = pageKey;
      }
    }

    // 2. Crisp native-pixel render (PDF vector / PPTX vector / Image native)
    if (deck.type === 'pdf' || deck.type === 'pptx' || (deck.type === 'media' && deck.mediaKind === 'image')) {
      const ok = await renderVectorViewportToCanvas(deck, s.page, canvas, s, gen, dims);
      if (ok) {
        s.projLastKey = renderKey;
        s.projCanvasPageKey = pageKey;
        if (isCanvasUsable(s.projSrcCanvas) && s.projSrcPageKey === pageKey) {
          emit('slide:rendered', { sid, deckId: deck.id, page: s.page, canvas: s.projSrcCanvas });
        }
        emit('status:update');
        return;
      }
      if (gen !== s.projGen) return;
    }

    // 3. Fallback for video placeholder or skipped vector render
    const targetW = Math.max(1280, Math.round(dims.cw * clamp(s.zoom, 1, 3)));
    const srcCanvas = await getRenderedPageCanvas(deck, s.page, targetW);
    if (gen !== s.projGen || !isCanvasUsable(srcCanvas)) return;
    if (s.projSrcOwned && s.projSrcCanvas && s.projSrcCanvas !== srcCanvas) {
      releaseCanvas(s.projSrcCanvas);
    }
    s.projSrcCanvas = srcCanvas;
    s.projSrcOwned = false;
    s.projSrcPageKey = pageKey;
    drawCanvasWithTransform(canvas, srcCanvas, s.zoom, s.panX, s.panY, '#000000');
    s.projLastKey = renderKey;
    s.projCanvasPageKey = pageKey;
    emit('slide:rendered', { sid, deckId: deck.id, page: s.page, canvas: srcCanvas });
    emit('status:update');
  } finally {
    if (s.projPendingKey === renderKey) s.projPendingKey = '';
  }
}