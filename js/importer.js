import { state, clamp, toast, getScreenIds, emit } from './state.js';

const PDF_WORKER_URL = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
const PDF_CMAP_URL = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/cmaps/';
const PDF_FONTS_URL = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/standard_fonts/';

const PPTX_PRESET_COLORS = {
  black: '#000000',
  white: '#ffffff',
  red: '#ff0000',
  green: '#008000',
  blue: '#0000ff',
  yellow: '#ffff00',
  cyan: '#00ffff',
  magenta: '#ff00ff',
  gray: '#808080',
  grey: '#808080',
  dkGray: '#404040',
  ltGray: '#d3d3d3',
  orange: '#ffa500',
  purple: '#800080',
  navy: '#000080',
  teal: '#008080'
};

const MEDIA_MIME_MAP = {
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime'
};

const VIDEO_EXTS = new Set(['mp4', 'webm', 'mov', 'ogg']);
const IMAGE_EXTS = new Set(['gif', 'webp', 'png', 'jpg', 'jpeg']);

const imageCache = new Map();

export function initPdfWorker() {
  if (window.pdfjsLib) {
    window.pdfjsLib.GlobalWorkerOptions.workerSrc = PDF_WORKER_URL;
  }
}

export function loadCachedImage(url) {
  if (imageCache.has(url)) return imageCache.get(url);
  const promise = new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
  imageCache.set(url, promise);
  return promise;
}

export function revokeCachedImage(url) {
  if (!url) return;
  const cachedPromise = imageCache.get(url);
  if (cachedPromise) {
    imageCache.delete(url);
    cachedPromise.then((img) => {
      if (img) img.src = '';
    }).catch(() => {});
  }
  try {
    URL.revokeObjectURL(url);
  } catch (_) {}
}

export function disposeDeckAssets(deck) {
  if (!deck) return;
  if (Array.isArray(deck.objectUrls)) {
    for (const url of deck.objectUrls) {
      revokeCachedImage(url);
    }
    deck.objectUrls.length = 0;
  } else if (deck.objectUrl) {
    revokeCachedImage(deck.objectUrl);
  }
  if (deck.pdfDoc && typeof deck.pdfDoc.destroy === 'function') {
    try {
      deck.pdfDoc.destroy();
    } catch (_) {}
  }
}

// ===== PPTX XML & Color Helpers =====
export function hexToRgbObj(hex) {
  const clean = String(hex || '#000000').replace('#', '');
  const full = clean.length === 3
    ? clean.split('').map((c) => c + c).join('')
    : clean.padEnd(6, '0');
  return {
    r: parseInt(full.slice(0, 2), 16) || 0,
    g: parseInt(full.slice(2, 4), 16) || 0,
    b: parseInt(full.slice(4, 6), 16) || 0
  };
}

function applyPptxColorModifiers(baseHex, colorNode) {
  if (!baseHex) return null;
  let { r, g, b } = hexToRgbObj(baseHex);
  let alpha = 1;
  if (colorNode) {
    for (const ch of Array.from(colorNode.children || [])) {
      const name = ch.localName;
      const val = Number(ch.getAttribute('val')) / 100000;
      if (Number.isNaN(val)) continue;
      if (name === 'alpha') {
        alpha = clamp(val, 0, 1);
      } else if (name === 'tint') {
        r = Math.round(r * val + 255 * (1 - val));
        g = Math.round(g * val + 255 * (1 - val));
        b = Math.round(b * val + 255 * (1 - val));
      } else if (name === 'shade') {
        r = Math.round(r * val);
        g = Math.round(g * val);
        b = Math.round(b * val);
      } else if (name === 'lumMod') {
        r = clamp(Math.round(r * val), 0, 255);
        g = clamp(Math.round(g * val), 0, 255);
        b = clamp(Math.round(b * val), 0, 255);
      } else if (name === 'lumOff') {
        const off = Math.round(255 * val);
        r = clamp(r + off, 0, 255);
        g = clamp(g + off, 0, 255);
        b = clamp(b + off, 0, 255);
      }
    }
  }
  return alpha < 0.999
    ? `rgba(${r},${g},${b},${alpha.toFixed(3)})`
    : `rgb(${r},${g},${b})`;
}

function parsePptxColor(node, themeColors) {
  if (!node) return null;
  const srgb = node.getElementsByTagName('a:srgbClr')[0];
  if (srgb && srgb.getAttribute('val')) {
    return applyPptxColorModifiers('#' + srgb.getAttribute('val'), srgb);
  }
  const scheme = node.getElementsByTagName('a:schemeClr')[0];
  if (scheme) {
    const val = scheme.getAttribute('val');
    const mapped = themeColors?.[val] || (
      val === 'tx1' ? themeColors?.dk1 :
      val === 'bg1' ? themeColors?.lt1 :
      val === 'tx2' ? themeColors?.dk2 :
      val === 'bg2' ? themeColors?.lt2 : null
    );
    if (mapped) return applyPptxColorModifiers(mapped, scheme);
  }
  const sys = node.getElementsByTagName('a:sysClr')[0];
  if (sys && sys.getAttribute('lastClr')) {
    return applyPptxColorModifiers('#' + sys.getAttribute('lastClr'), sys);
  }
  const prst = node.getElementsByTagName('a:prstClr')[0];
  if (prst && PPTX_PRESET_COLORS[prst.getAttribute('val')]) {
    return applyPptxColorModifiers(PPTX_PRESET_COLORS[prst.getAttribute('val')], prst);
  }
  return null;
}

function directChildByLocal(parent, localName) {
  if (!parent) return null;
  for (const ch of Array.from(parent.children || [])) {
    if (ch.localName === localName) return ch;
  }
  return null;
}

function resolveZipPath(baseFilePath, target) {
  if (!target) return '';
  if (target.startsWith('/')) return target.slice(1);
  const parts = baseFilePath.split('/');
  parts.pop();
  for (const seg of target.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') parts.pop();
    else parts.push(seg);
  }
  return parts.join('/');
}

function readXfrmBox(xfrmNode) {
  if (!xfrmNode) return null;
  const off = directChildByLocal(xfrmNode, 'off');
  const ext = directChildByLocal(xfrmNode, 'ext');
  if (!off || !ext) return null;
  const x = Number(off.getAttribute('x'));
  const y = Number(off.getAttribute('y'));
  const w = Number(ext.getAttribute('cx'));
  const h = Number(ext.getAttribute('cy'));
  if ([x, y, w, h].some((n) => Number.isNaN(n))) return null;
  return {
    x,
    y,
    w,
    h,
    rot: (Number(xfrmNode.getAttribute('rot')) || 0) / 60000,
    flipH: xfrmNode.getAttribute('flipH') === '1',
    flipV: xfrmNode.getAttribute('flipV') === '1'
  };
}

function parseSrcRect(blipFillNode) {
  const sr = blipFillNode?.getElementsByTagName('a:srcRect')[0];
  if (!sr) return null;
  const l = clamp((Number(sr.getAttribute('l')) || 0) / 100000, 0, 0.9);
  const t = clamp((Number(sr.getAttribute('t')) || 0) / 100000, 0, 0.9);
  const r = clamp((Number(sr.getAttribute('r')) || 0) / 100000, 0, 0.9);
  const b = clamp((Number(sr.getAttribute('b')) || 0) / 100000, 0, 0.9);
  if (!l && !t && !r && !b) return null;
  return { l, t, r, b };
}

function parseGradFill(gradNode, themeColors) {
  if (!gradNode) return null;
  const stops = [];
  for (const gs of Array.from(gradNode.getElementsByTagName('a:gs'))) {
    const pos = clamp((Number(gs.getAttribute('pos')) || 0) / 100000, 0, 1);
    const color = parsePptxColor(gs, themeColors);
    if (color) stops.push({ pos, color });
  }
  if (stops.length < 2) return null;
  stops.sort((a, b) => a.pos - b.pos);
  const lin = gradNode.getElementsByTagName('a:lin')[0];
  return {
    angle: (Number(lin?.getAttribute('ang')) || 0) / 60000,
    stops
  };
}

// ===== PPTX Parser (Layering, Layout Inheritance & Notes Extraction) =====
export async function parsePptxDeck(file, id) {
  if (!window.JSZip) throw new Error('JSZip ไม่พร้อมใช้งาน');
  const zip = await window.JSZip.loadAsync(await file.arrayBuffer());
  const parser = new DOMParser();

  const xmlCache = new Map();
  async function loadXml(path) {
    if (!path) return null;
    if (xmlCache.has(path)) return xmlCache.get(path);
    const f = zip.file(path);
    if (!f) {
      xmlCache.set(path, null);
      return null;
    }
    const doc = parser.parseFromString(await f.async('string'), 'application/xml');
    xmlCache.set(path, doc);
    return doc;
  }

  async function loadRels(filePath) {
    const idx = filePath.lastIndexOf('/');
    const dir = idx >= 0 ? filePath.slice(0, idx) : '';
    const base = idx >= 0 ? filePath.slice(idx + 1) : filePath;
    const relsPath = (dir ? dir + '/' : '') + '_rels/' + base + '.rels';
    const rDoc = await loadXml(relsPath);
    const map = {};
    if (rDoc) {
      for (const r of Array.from(rDoc.getElementsByTagName('Relationship'))) {
        map[r.getAttribute('Id')] = {
          target: resolveZipPath(filePath, r.getAttribute('Target') || ''),
          type: r.getAttribute('Type') || ''
        };
      }
    }
    return map;
  }

  const themeColors = {
    dk1: '#111318',
    lt1: '#ffffff',
    dk2: '#334155',
    lt2: '#f1f5f9',
    accent1: '#2563eb',
    accent2: '#dc2626',
    accent3: '#16a34a',
    accent4: '#7c3aed',
    accent5: '#0891b2',
    accent6: '#ea580c',
    hlink: '#2563eb',
    folHlink: '#7c3aed'
  };

  const themeFilePath = Object.keys(zip.files).find((k) => /^ppt\/theme\/theme\d*\.xml$/.test(k));
  if (themeFilePath) {
    const tDoc = await loadXml(themeFilePath);
    const clrScheme = tDoc?.getElementsByTagName('a:clrScheme')[0];
    if (clrScheme) {
      for (const ch of Array.from(clrScheme.children)) {
        const srgb = ch.getElementsByTagName('a:srgbClr')[0];
        const sys = ch.getElementsByTagName('a:sysClr')[0];
        if (srgb?.getAttribute('val')) themeColors[ch.localName] = '#' + srgb.getAttribute('val');
        else if (sys?.getAttribute('lastClr')) themeColors[ch.localName] = '#' + sys.getAttribute('lastClr');
      }
    }
  }
  themeColors.tx1 = themeColors.dk1;
  themeColors.bg1 = themeColors.lt1;
  themeColors.tx2 = themeColors.dk2;
  themeColors.bg2 = themeColors.lt2;

  let slideW = 12192000;
  let slideH = 6858000;
  let slideFiles = [];
  const pDoc = await loadXml('ppt/presentation.xml');
  if (pDoc) {
    const sldSz = pDoc.getElementsByTagName('p:sldSz')[0];
    if (sldSz) {
      slideW = Number(sldSz.getAttribute('cx')) || slideW;
      slideH = Number(sldSz.getAttribute('cy')) || slideH;
    }
    const presRels = await loadRels('ppt/presentation.xml');
    for (const el of Array.from(pDoc.getElementsByTagName('p:sldId'))) {
      const rid = el.getAttribute('r:id');
      if (rid && presRels[rid]?.target) slideFiles.push(presRels[rid].target);
    }
  }
  if (!slideFiles.length) {
    slideFiles = Object.keys(zip.files)
      .filter((k) => /^ppt\/slides\/slide\d+\.xml$/.test(k))
      .sort((a, b) => Number(a.match(/\d+/)[0]) - Number(b.match(/\d+/)[0]));
  }

  const mediaBlobUrls = new Map();
  async function getMediaAsset(zipPath) {
    if (!zipPath) return null;
    if (mediaBlobUrls.has(zipPath)) return mediaBlobUrls.get(zipPath);
    const f = zip.file(zipPath);
    if (!f) return null;
    const ext = (zipPath.split('.').pop() || '').toLowerCase();
    const mime = MEDIA_MIME_MAP[ext] || 'image/jpeg';
    const url = URL.createObjectURL(new Blob([await f.async('arraybuffer')], { type: mime }));
    const asset = { url, ext };
    mediaBlobUrls.set(zipPath, asset);
    return asset;
  }

  async function parseBackground(doc, rels) {
    if (!doc) return null;
    const bgNode = doc.getElementsByTagName('p:bg')[0];
    if (!bgNode) return null;
    const bgPr = directChildByLocal(bgNode, 'bgPr');
    if (bgPr) {
      const blipFill = directChildByLocal(bgPr, 'blipFill');
      if (blipFill) {
        const blip = blipFill.getElementsByTagName('a:blip')[0];
        const rid = blip?.getAttribute('r:embed');
        if (rid && rels[rid]?.target) {
          const m = await getMediaAsset(rels[rid].target);
          if (m?.url) return { kind: 'image', url: m.url };
        }
      }
      const gradFill = directChildByLocal(bgPr, 'gradFill');
      if (gradFill) {
        const g = parseGradFill(gradFill, themeColors);
        if (g) return { kind: 'grad', grad: g };
      }
      const solidFill = directChildByLocal(bgPr, 'solidFill');
      if (solidFill) {
        const col = parsePptxColor(solidFill, themeColors);
        if (col) return { kind: 'solid', color: col };
      }
    }
    const bgRef = directChildByLocal(bgNode, 'bgRef');
    if (bgRef) {
      const col = parsePptxColor(bgRef, themeColors);
      if (col) return { kind: 'solid', color: col };
    }
    return null;
  }

  function collectPlaceholders(doc) {
    const map = new Map();
    if (!doc) return map;
    for (const sp of Array.from(doc.getElementsByTagName('p:sp'))) {
      const ph = sp.getElementsByTagName('p:ph')[0];
      if (!ph) continue;
      const spPr = directChildByLocal(sp, 'spPr');
      const box = readXfrmBox(directChildByLocal(spPr, 'xfrm'));
      if (!box) continue;
      const phType = ph.getAttribute('type') || '';
      const phIdx = ph.getAttribute('idx') || '';
      if (phIdx) map.set('idx:' + phIdx, box);
      if (phType) map.set('type:' + phType, box);
    }
    return map;
  }

  function mapRectThroughGroups(box, groupStack) {
    let { x, y, w, h, rot, flipH, flipV } = box;
    for (let i = groupStack.length - 1; i >= 0; i--) {
      const g = groupStack[i];
      const sx = g.chW ? (g.w / g.chW) : 1;
      const sy = g.chH ? (g.h / g.chH) : 1;
      x = g.x + (x - g.chX) * sx;
      y = g.y + (y - g.chY) * sy;
      w *= sx;
      h *= sy;
      rot += g.rot || 0;
    }
    return {
      x: x / slideW,
      y: y / slideH,
      w: w / slideW,
      h: h / slideH,
      rot,
      flipH,
      flipV
    };
  }

  const slides = [];
  const pageTexts = new Map();
  let appendedNotes = false;

  for (let idx = 0; idx < slideFiles.length; idx++) {
    const slidePath = slideFiles[idx];
    const sDoc = await loadXml(slidePath);
    if (!sDoc) continue;
    const rels = await loadRels(slidePath);

    const layoutRel = Object.values(rels).find((r) => r.type.includes('slideLayout'));
    const layoutDoc = layoutRel ? await loadXml(layoutRel.target) : null;
    const layoutRels = layoutRel ? await loadRels(layoutRel.target) : {};
    const masterRel = Object.values(layoutRels).find((r) => r.type.includes('slideMaster'));
    const masterDoc = masterRel ? await loadXml(masterRel.target) : null;
    const masterRels = masterRel ? await loadRels(masterRel.target) : {};

    const bg =
      (await parseBackground(sDoc, rels)) ||
      (await parseBackground(layoutDoc, layoutRels)) ||
      (await parseBackground(masterDoc, masterRels)) ||
      { kind: 'solid', color: '#ffffff' };

    const phMap = new Map([
      ...collectPlaceholders(masterDoc),
      ...collectPlaceholders(layoutDoc)
    ]);

    const items = [];
    const liveMedia = [];
    const textsCollected = [];
    let hasVideo = false;
    let hasGif = false;

    async function walkContainer(container, groupStack) {
      if (!container) return;
      for (const el of Array.from(container.children || [])) {
        const tag = el.localName;

        if (tag === 'grpSp') {
          const grpSpPr = directChildByLocal(el, 'grpSpPr');
          const xfrm = directChildByLocal(grpSpPr, 'xfrm');
          const box = readXfrmBox(xfrm);
          const chOff = directChildByLocal(xfrm, 'chOff');
          const chExt = directChildByLocal(xfrm, 'chExt');
          const nextStack = box
            ? [...groupStack, {
                x: box.x,
                y: box.y,
                w: box.w,
                h: box.h,
                rot: box.rot,
                chX: Number(chOff?.getAttribute('x')) || 0,
                chY: Number(chOff?.getAttribute('y')) || 0,
                chW: Number(chExt?.getAttribute('cx')) || box.w,
                chH: Number(chExt?.getAttribute('cy')) || box.h
              }]
            : groupStack;
          await walkContainer(el, nextStack);
          continue;
        }

        if (tag === 'pic') {
          const spPr = directChildByLocal(el, 'spPr');
          const box = readXfrmBox(directChildByLocal(spPr, 'xfrm'));
          if (!box) continue;
          const rect = mapRectThroughGroups(box, groupStack);
          const vidFile = el.getElementsByTagName('a:videoFile')[0];
          const blipFill = directChildByLocal(el, 'blipFill');
          const blip = blipFill?.getElementsByTagName('a:blip')[0];
          const srcRect = parseSrcRect(blipFill);
          const prst = directChildByLocal(spPr, 'prstGeom')?.getAttribute('prst') || 'rect';

          if (vidFile) {
            const rid = vidFile.getAttribute('r:link') || vidFile.getAttribute('r:embed');
            if (rid && rels[rid]?.target) {
              const m = await getMediaAsset(rels[rid].target);
              if (m?.url) {
                hasVideo = true;
                liveMedia.push({ kind: 'video', url: m.url, ...rect });
              }
            }
          }
          if (blip) {
            const rid = blip.getAttribute('r:embed');
            if (rid && rels[rid]?.target) {
              const m = await getMediaAsset(rels[rid].target);
              if (m?.url) {
                if (m.ext === 'gif') {
                  hasGif = true;
                  liveMedia.push({ kind: 'img', url: m.url, ...rect });
                }
                items.push({ kind: 'image', url: m.url, srcRect, prst, ...rect });
              }
            }
          }
          continue;
        }

        if (tag === 'sp' || tag === 'cxnSp') {
          const spPr = directChildByLocal(el, 'spPr');
          let box = readXfrmBox(directChildByLocal(spPr, 'xfrm'));
          const ph = el.getElementsByTagName('p:ph')[0];
          const phType = ph?.getAttribute('type') || '';
          const phIdx = ph?.getAttribute('idx') || '';
          if (!box && ph) {
            box = phMap.get('idx:' + phIdx) || phMap.get('type:' + phType) || null;
          }
          if (!box) continue;
          const rect = mapRectThroughGroups(box, groupStack);

          const prst = directChildByLocal(spPr, 'prstGeom')?.getAttribute('prst') || 'rect';
          const noFill = !!directChildByLocal(spPr, 'noFill');
          let fillColor = null;
          let gradFill = null;
          let imgFill = null;
          let imgSrcRect = null;

          if (!noFill) {
            const blipFill = directChildByLocal(spPr, 'blipFill');
            const blip = blipFill?.getElementsByTagName('a:blip')[0];
            if (blip) {
              const rid = blip.getAttribute('r:embed');
              if (rid && rels[rid]?.target) {
                const m = await getMediaAsset(rels[rid].target);
                if (m?.url) {
                  imgFill = m.url;
                  imgSrcRect = parseSrcRect(blipFill);
                }
              }
            }
            const gf = directChildByLocal(spPr, 'gradFill');
            if (gf) gradFill = parseGradFill(gf, themeColors);
            const sf = directChildByLocal(spPr, 'solidFill');
            if (sf) fillColor = parsePptxColor(sf, themeColors);
            if (!fillColor && !gradFill && !imgFill) {
              const styleFill = directChildByLocal(directChildByLocal(el, 'style'), 'fillRef');
              if (styleFill && Number(styleFill.getAttribute('idx') || 0) > 0) {
                fillColor = parsePptxColor(styleFill, themeColors);
              }
            }
          }

          let strokeColor = null;
          let strokeWidthPt = 0;
          const ln = directChildByLocal(spPr, 'ln');
          if (ln && !directChildByLocal(ln, 'noFill')) {
            strokeColor = parsePptxColor(directChildByLocal(ln, 'solidFill'), themeColors);
            strokeWidthPt = (Number(ln.getAttribute('w')) || 12700) / 12700;
          }

          const txBody = directChildByLocal(el, 'txBody');
          const paras = [];
          let vAlign = 't';
          let insets = { l: 0.008, t: 0.006, r: 0.008, b: 0.006 };
          if (txBody) {
            const bodyPr = directChildByLocal(txBody, 'bodyPr');
            if (bodyPr) {
              vAlign = bodyPr.getAttribute('anchor') || 't';
              const lIns = Number(bodyPr.getAttribute('lIns'));
              const tIns = Number(bodyPr.getAttribute('tIns'));
              const rIns = Number(bodyPr.getAttribute('rIns'));
              const bIns = Number(bodyPr.getAttribute('bIns'));
              insets = {
                l: (Number.isNaN(lIns) ? 91440 : lIns) / slideW,
                t: (Number.isNaN(tIns) ? 45720 : tIns) / slideH,
                r: (Number.isNaN(rIns) ? 91440 : rIns) / slideW,
                b: (Number.isNaN(bIns) ? 45720 : bIns) / slideH
              };
            }
            const defaultPt = (phType === 'title' || phType === 'ctrTitle')
              ? 40
              : phType === 'subTitle' ? 24 : 18;
            const bgRgb = bg.kind === 'solid' ? hexToRgbObj(bg.color) : null;
            const isDarkSolidBg = !!(bgRgb && bgRgb.r < 60 && bgRgb.g < 60 && !fillColor);
            const defaultColor = isDarkSolidBg ? '#ffffff' : (themeColors.tx1 || '#111318');

            let autoNumIdx = 1;
            for (const p of Array.from(txBody.children || []).filter((c) => c.localName === 'p')) {
              const pPr = directChildByLocal(p, 'pPr');
              const align = pPr?.getAttribute('algn') || (phType === 'ctrTitle' || phType === 'subTitle' ? 'ctr' : 'l');
              const defRPr = directChildByLocal(pPr, 'defRPr');
              const pDefPt = Number(defRPr?.getAttribute('sz')) ? Number(defRPr.getAttribute('sz')) / 100 : defaultPt;
              const pDefBold = defRPr?.getAttribute('b') === '1' || phType === 'title' || phType === 'ctrTitle';
              const pDefColor = parsePptxColor(directChildByLocal(defRPr, 'solidFill'), themeColors) || defaultColor;

              let bullet = '';
              if (pPr && !directChildByLocal(pPr, 'buNone')) {
                const buChar = directChildByLocal(pPr, 'buChar');
                const buAuto = directChildByLocal(pPr, 'buAutoNum');
                if (buChar?.getAttribute('char')) bullet = buChar.getAttribute('char') + ' ';
                else if (buAuto) bullet = (autoNumIdx++) + '. ';
              }

              const runs = [];
              let paraPlain = '';
              for (const ch of Array.from(p.children || [])) {
                if (ch.localName === 'br') {
                  runs.push({ br: true, fontSize: pDefPt });
                } else if (ch.localName === 'r' || ch.localName === 'fld') {
                  const t = directChildByLocal(ch, 't')?.textContent || '';
                  if (!t) continue;
                  const rPr = directChildByLocal(ch, 'rPr');
                  const szAttr = Number(rPr?.getAttribute('sz'));
                  const fontSize = szAttr ? szAttr / 100 : pDefPt;
                  const bold = rPr?.getAttribute('b') === '1' || (rPr?.getAttribute('b') !== '0' && pDefBold);
                  const italic = rPr?.getAttribute('i') === '1';
                  const color = parsePptxColor(directChildByLocal(rPr, 'solidFill'), themeColors) || pDefColor;
                  runs.push({ text: t, fontSize, bold, italic, color });
                  paraPlain += t;
                }
              }
              if (bullet && runs.length && !runs[0].br) {
                runs[0].text = bullet + runs[0].text;
              }
              if (runs.length) {
                paras.push({
                  align,
                  runs,
                  maxPt: Math.max(...runs.map((r) => r.fontSize || pDefPt))
                });
                if (paraPlain.trim()) textsCollected.push(paraPlain.trim());
              }
            }
          }

          if (fillColor || gradFill || imgFill || strokeColor || paras.length) {
            items.push({
              kind: 'shape',
              prst,
              fillColor,
              gradFill,
              imgFill,
              imgSrcRect,
              strokeColor,
              strokeWidthPt,
              paras,
              vAlign,
              insets,
              ...rect
            });
          }
        }
      }
    }

    const spTree = sDoc.getElementsByTagName('p:spTree')[0];
    await walkContainer(spTree, []);

    // Append PPTX speaker notes into shared note
    const noteRel = Object.values(rels).find((r) => r.target.includes('notesSlides/'));
    if (noteRel) {
      const nDoc = await loadXml(noteRel.target);
      if (nDoc) {
        const noteTxt = Array.from(nDoc.getElementsByTagName('a:t')).map((t) => t.textContent).join(' ').trim();
        if (noteTxt) {
          const entry = `[${file.name} · หน้า ${idx + 1}]\n${noteTxt}`;
          state.sharedNote = state.sharedNote ? `${state.sharedNote}\n\n${entry}` : entry;
          appendedNotes = true;
        }
      }
    }

    pageTexts.set(idx + 1, textsCollected[0] || `สไลด์หน้า ${idx + 1}`);
    slides.push({ bg, items, liveMedia, hasVideo, hasGif });
  }

  if (appendedNotes) emit('note:updated', state.sharedNote);

  return {
    id,
    name: file.name,
    type: 'pptx',
    numPages: Math.max(1, slides.length),
    aspect: slideW / slideH,
    slideWidthPt: slideW / 12700,
    slides,
    pageTexts,
    objectUrls: Array.from(mediaBlobUrls.values(), (asset) => asset.url)
  };
}

// ===== PDF Title Extraction & File Importer =====
async function extractPdfPageTitles(deck) {
  try {
    for (let i = 1; i <= deck.numPages; i++) {
      if (!state.decks.has(deck.id)) return;
      const page = await deck.pdfDoc.getPage(i);
      const tc = await page.getTextContent();
      const txt = tc.items.map((it) => it.str).join(' ').replace(/\s+/g, ' ').trim();
      deck.pageTexts.set(i, txt.slice(0, 80) || `สไลด์หน้า ${i}`);
    }
    emit('thumbnails:titlesUpdated', { deckId: deck.id });
  } catch (_) {}
}

export async function handleFilesImport(fileList) {
  const files = Array.from(fileList || []);
  if (!files.length) return;

  for (const file of files) {
    const ext = (file.name.split('.').pop() || '').toLowerCase();
    const id = 'dk_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
    try {
      let deck = null;
      if (ext === 'pdf' || file.type === 'application/pdf') {
        const buf = await file.arrayBuffer();
        const pdfDoc = await window.pdfjsLib.getDocument({
          data: buf,
          cMapUrl: PDF_CMAP_URL,
          cMapPacked: true,
          standardFontDataUrl: PDF_FONTS_URL
        }).promise;
        deck = {
          id,
          name: file.name,
          type: 'pdf',
          pdfDoc,
          numPages: pdfDoc.numPages,
          pageTexts: new Map(),
          objectUrls: []
        };
        extractPdfPageTitles(deck);
      } else if (ext === 'pptx') {
        deck = await parsePptxDeck(file, id);
      } else if (VIDEO_EXTS.has(ext) || file.type.startsWith('video/')) {
        const objectUrl = URL.createObjectURL(file);
        deck = {
          id,
          name: file.name,
          type: 'media',
          mediaKind: 'video',
          objectUrl,
          objectUrls: [objectUrl],
          numPages: 1,
          pageTexts: new Map([[1, file.name]])
        };
      } else if (IMAGE_EXTS.has(ext) || file.type.startsWith('image/')) {
        const objectUrl = URL.createObjectURL(file);
        deck = {
          id,
          name: file.name,
          type: 'media',
          mediaKind: 'image',
          isAnimatedGif: ext === 'gif' || ext === 'webp',
          objectUrl,
          objectUrls: [objectUrl],
          numPages: 1,
          pageTexts: new Map([[1, file.name]])
        };
      } else {
        toast(`ไม่รองรับไฟล์ ${file.name}`);
        continue;
      }

      state.decks.set(id, deck);
      const emptySid = getScreenIds().find((sid) => !state.screens[sid].deckId);
      if (emptySid) {
        state.screens[emptySid].deckId = id;
        state.screens[emptySid].page = 1;
      }
      toast(`นำเข้า ${file.name} (${deck.numPages} หน้า)`);
    } catch (err) {
      console.error(err);
      toast(`นำเข้า ${file.name} ไม่สำเร็จ`);
    }
  }

  emit('import:complete');
}