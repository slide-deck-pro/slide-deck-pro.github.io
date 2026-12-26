/* SlideDeck Pro — Client-Side PPTX Engine (OOXML / JSZip)
 * Supports:
 *  - Slides, Slide Layouts, Slide Masters, Theme Colors & Fonts
 *  - Shapes, Group Shapes, Connectors, Tables, Backgrounds (solid/gradient/image)
 *  - Images (including native Animated GIF/APNG/WebP) with crop & rotation
 *  - Embedded Video & Audio (<video>/<audio>) with poster frames & playback sync
 *  - Slide Transitions & Entrance Animations (replayable + smooth auto-stagger)
 *  - Speaker Notes extraction (notesSlide*.xml)
 *  - Crisp HTML5 Canvas snapshot rendering (for thumbnails, next preview & Remote)
 */
(function (global) {
  'use strict';

  const EMU_PER_PX = 9525; // 914400 / 96

  const MIME_MAP = {
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    gif: 'image/gif',
    webp: 'image/webp',
    bmp: 'image/bmp',
    svg: 'image/svg+xml',
    apng: 'image/apng',
    avif: 'image/avif',
    mp4: 'video/mp4',
    m4v: 'video/mp4',
    webm: 'video/webm',
    ogv: 'video/ogg',
    ogg: 'video/ogg',
    mov: 'video/quicktime',
    avi: 'video/x-msvideo',
    wmv: 'video/x-ms-wmv',
    mp3: 'audio/mpeg',
    wav: 'audio/wav',
    m4a: 'audio/mp4',
    aac: 'audio/aac',
    flac: 'audio/flac',
    wma: 'audio/x-ms-wma'
  };

  const VIDEO_EXTS = new Set(['mp4', 'm4v', 'webm', 'ogv', 'mov', 'avi', 'wmv']);
  const AUDIO_EXTS = new Set(['mp3', 'wav', 'm4a', 'aac', 'flac', 'wma', 'ogg']);
  const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg', 'apng', 'avif']);

  const PRESET_COLORS = {
    black: '#000000', white: '#ffffff', red: '#ff0000', green: '#008000', blue: '#0000ff',
    yellow: '#ffff00', cyan: '#00ffff', magenta: '#ff00ff', gray: '#808080', grey: '#808080',
    dkGray: '#404040', darkGray: '#a9a9a9', ltGray: '#d3d3d3', lightGray: '#d3d3d3',
    silver: '#c0c0c0', orange: '#ffa500', purple: '#800080', navy: '#000080',
    maroon: '#800000', teal: '#008080', olive: '#808000', lime: '#00ff00', aqua: '#00ffff',
    fuchsia: '#ff00ff', brown: '#a52a2a', pink: '#ffc0cb', gold: '#ffd700',
    darkBlue: '#00008b', darkGreen: '#006400', darkRed: '#8b0000', royalBlue: '#4169e1'
  };

  const THAI_FONT_FALLBACK = "'Noto Sans Thai', 'Sarabun', 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Tahoma, sans-serif";

  // ---------------- XML helpers (namespace-prefix independent) ----------------
  function parseXml(xmlText) {
    if (!xmlText) return null;
    try {
      const doc = new DOMParser().parseFromString(xmlText, 'application/xml');
      if (doc.querySelector('parsererror')) return null;
      return doc;
    } catch (_) {
      return null;
    }
  }

  function elChildren(node, localName) {
    if (!node || !node.childNodes) return [];
    const out = [];
    for (let i = 0; i < node.childNodes.length; i++) {
      const c = node.childNodes[i];
      if (c.nodeType === 1 && (!localName || c.localName === localName)) out.push(c);
    }
    return out;
  }

  function elChild(node, localName) {
    if (!node || !node.childNodes) return null;
    for (let i = 0; i < node.childNodes.length; i++) {
      const c = node.childNodes[i];
      if (c.nodeType === 1 && c.localName === localName) return c;
    }
    return null;
  }

  function elDesc(node, localName) {
    if (!node) return null;
    const all = node.getElementsByTagName('*');
    for (let i = 0; i < all.length; i++) {
      if (all[i].localName === localName) return all[i];
    }
    return null;
  }

  function elDescs(node, localName) {
    if (!node) return [];
    const out = [];
    const all = node.getElementsByTagName('*');
    for (let i = 0; i < all.length; i++) {
      if (all[i].localName === localName) out.push(all[i]);
    }
    return out;
  }

  function attr(node, name, fallback = null) {
    if (!node || !node.getAttribute) return fallback;
    const v = node.getAttribute(name);
    return v !== null && v !== undefined ? v : fallback;
  }

  function rAttr(node, localName) {
    if (!node || !node.attributes) return null;
    for (let i = 0; i < node.attributes.length; i++) {
      const a = node.attributes[i];
      if (a.localName === localName) return a.value;
    }
    return null;
  }

  function numAttr(node, name, fallback = 0) {
    const v = attr(node, name);
    if (v === null || v === '') return fallback;
    const n = Number(v);
    return Number.isFinite(n) ? n : fallback;
  }

  function dirOf(path) {
    const idx = String(path || '').lastIndexOf('/');
    return idx >= 0 ? path.slice(0, idx) : '';
  }

  function resolveZipPath(basePath, target) {
    if (!target) return '';
    let raw = String(target).replace(/\\/g, '/');
    if (raw.startsWith('/')) raw = raw.slice(1);
    else {
      const base = dirOf(basePath);
      raw = base ? `${base}/${raw}` : raw;
    }
    const parts = [];
    for (const seg of raw.split('/')) {
      if (!seg || seg === '.') continue;
      if (seg === '..') parts.pop();
      else parts.push(seg);
    }
    return parts.join('/');
  }

  function extOf(path) {
    const clean = String(path || '').split('?')[0].split('#')[0];
    const dot = clean.lastIndexOf('.');
    return dot >= 0 ? clean.slice(dot + 1).toLowerCase() : '';
  }

  function relsPathFor(partPath) {
    const idx = partPath.lastIndexOf('/');
    const dir = idx >= 0 ? partPath.slice(0, idx + 1) : '';
    const file = idx >= 0 ? partPath.slice(idx + 1) : partPath;
    return `${dir}_rels/${file}.rels`;
  }

  function clamp(v, min, max) { return Math.max(min, Math.min(max, v)); }

  // ---------------- Color math ----------------
  function hexToRgb(hex) {
    const clean = String(hex || '').replace('#', '').trim();
    if (clean.length === 3) {
      return {
        r: parseInt(clean[0] + clean[0], 16),
        g: parseInt(clean[1] + clean[1], 16),
        b: parseInt(clean[2] + clean[2], 16)
      };
    }
    if (clean.length !== 6) return { r: 0, g: 0, b: 0 };
    return {
      r: parseInt(clean.slice(0, 2), 16) || 0,
      g: parseInt(clean.slice(2, 4), 16) || 0,
      b: parseInt(clean.slice(4, 6), 16) || 0
    };
  }

  function rgbToHsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    let h = 0, s = 0;
    const l = (max + min) / 2;
    if (max !== min) {
      const d = max - min;
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      switch (max) {
        case r: h = ((g - b) / d + (g < b ? 6 : 0)) / 6; break;
        case g: h = ((b - r) / d + 2) / 6; break;
        case b: h = ((r - g) / d + 4) / 6; break;
      }
    }
    return { h, s, l };
  }

  function hslToRgb(h, s, l) {
    if (s === 0) {
      const v = Math.round(clamp(l, 0, 1) * 255);
      return { r: v, g: v, b: v };
    }
    const hue2rgb = (p, q, t) => {
      if (t < 0) t += 1;
      if (t > 1) t -= 1;
      if (t < 1 / 6) return p + (q - p) * 6 * t;
      if (t < 1 / 2) return q;
      if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
      return p;
    };
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    return {
      r: Math.round(clamp(hue2rgb(p, q, h + 1 / 3), 0, 1) * 255),
      g: Math.round(clamp(hue2rgb(p, q, h), 0, 1) * 255),
      b: Math.round(clamp(hue2rgb(p, q, h - 1 / 3), 0, 1) * 255)
    };
  }

  function formatColor(rgb, alpha = 1) {
    const r = clamp(Math.round(rgb.r), 0, 255);
    const g = clamp(Math.round(rgb.g), 0, 255);
    const b = clamp(Math.round(rgb.b), 0, 255);
    const a = clamp(alpha, 0, 1);
    if (a >= 0.995) {
      return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
    }
    return `rgba(${r}, ${g}, ${b}, ${a.toFixed(3)})`;
  }

  function applyColorModifiers(rgb, colorNode) {
    let { r, g, b } = rgb;
    let alpha = 1;
    const mods = elChildren(colorNode);
    for (const m of mods) {
      const val = numAttr(m, 'val', 0) / 100000;
      switch (m.localName) {
        case 'alpha': alpha = val; break;
        case 'alphaMod': alpha *= val; break;
        case 'alphaOff': alpha += val; break;
        case 'tint':
          r = r + (255 - r) * (1 - val);
          g = g + (255 - g) * (1 - val);
          b = b + (255 - b) * (1 - val);
          break;
        case 'shade':
          r = r * val;
          g = g * val;
          b = b * val;
          break;
        case 'lumMod': {
          const hsl = rgbToHsl(r, g, b);
          const next = hslToRgb(hsl.h, hsl.s, clamp(hsl.l * val, 0, 1));
          r = next.r; g = next.g; b = next.b;
          break;
        }
        case 'lumOff': {
          const hsl = rgbToHsl(r, g, b);
          const next = hslToRgb(hsl.h, hsl.s, clamp(hsl.l + val, 0, 1));
          r = next.r; g = next.g; b = next.b;
          break;
        }
        case 'satMod': {
          const hsl = rgbToHsl(r, g, b);
          const next = hslToRgb(hsl.h, clamp(hsl.s * val, 0, 1), hsl.l);
          r = next.r; g = next.g; b = next.b;
          break;
        }
      }
    }
    return { rgb: { r, g, b }, alpha };
  }

  function parseThemeColor(val, theme, clrMap) {
    const mapped = (clrMap && clrMap[val]) ? clrMap[val] : val;
    const schemeAlias = { bg1: 'lt1', tx1: 'dk1', bg2: 'lt2', tx2: 'dk2', phClr: 'accent1' };
    const key = schemeAlias[mapped] || mapped;
    return (theme && theme.colors && theme.colors[key]) || (theme && theme.colors && theme.colors[val]) || '#1f2328';
  }

  function parseColorNode(parent, theme, clrMap, phClrHex = null) {
    if (!parent) return null;
    const srgb = elChild(parent, 'srgbClr');
    if (srgb) {
      const hex = '#' + (attr(srgb, 'val', '000000') || '000000');
      const res = applyColorModifiers(hexToRgb(hex), srgb);
      return formatColor(res.rgb, res.alpha);
    }
    const scheme = elChild(parent, 'schemeClr');
    if (scheme) {
      const sVal = attr(scheme, 'val', 'tx1');
      const hex = (sVal === 'phClr' && phClrHex) ? phClrHex : parseThemeColor(sVal, theme, clrMap);
      const res = applyColorModifiers(hexToRgb(hex), scheme);
      return formatColor(res.rgb, res.alpha);
    }
    const sys = elChild(parent, 'sysClr');
    if (sys) {
      const hex = '#' + (attr(sys, 'lastClr') || (attr(sys, 'val') === 'window' ? 'ffffff' : '000000'));
      const res = applyColorModifiers(hexToRgb(hex), sys);
      return formatColor(res.rgb, res.alpha);
    }
    const prst = elChild(parent, 'prstClr');
    if (prst) {
      const name = attr(prst, 'val', 'black');
      const hex = PRESET_COLORS[name] || '#000000';
      const res = applyColorModifiers(hexToRgb(hex), prst);
      return formatColor(res.rgb, res.alpha);
    }
    return null;
  }

  // ---------------- Fill / Line / Theme parsing ----------------
  function parseGradientFill(gradNode, theme, clrMap, phClrHex) {
    const gsLst = elChild(gradNode, 'gsLst');
    const stops = [];
    if (gsLst) {
      for (const gs of elChildren(gsLst, 'gs')) {
        const pos = clamp(numAttr(gs, 'pos', 0) / 100000, 0, 1);
        const col = parseColorNode(gs, theme, clrMap, phClrHex) || '#888888';
        stops.push({ pos, color: col });
      }
    }
    if (!stops.length) return null;
    stops.sort((a, b) => a.pos - b.pos);
    const lin = elChild(gradNode, 'lin');
    const path = elChild(gradNode, 'path');
    if (path && attr(path, 'path') === 'circle') {
      return { type: 'radial', stops };
    }
    // OOXML lin/@ang is 60000ths of a degree clockwise from +X (left->right)
    const angDeg = lin ? numAttr(lin, 'ang', 0) / 60000 : 90;
    const cssDeg = (angDeg + 90) % 360;
    return { type: 'linear', angle: cssDeg, stops };
  }

  function parseFill(container, rels, theme, clrMap, mediaResolver, phClrHex = null) {
    if (!container) return null;
    if (elChild(container, 'noFill')) return { type: 'none' };
    const solid = elChild(container, 'solidFill');
    if (solid) {
      const color = parseColorNode(solid, theme, clrMap, phClrHex);
      return color ? { type: 'solid', color } : null;
    }
    const grad = elChild(container, 'gradFill');
    if (grad) {
      return parseGradientFill(grad, theme, clrMap, phClrHex);
    }
    const blipFill = elChild(container, 'blipFill');
    if (blipFill && mediaResolver) {
      const blip = elChild(blipFill, 'blip');
      const rId = blip ? (rAttr(blip, 'embed') || rAttr(blip, 'link')) : null;
      const rel = rId && rels ? rels[rId] : null;
      if (rel && !rel.external) {
        const asset = mediaResolver(rel.targetPath);
        if (asset && asset.url && asset.kind === 'image') {
          const alphaNode = elChild(blip, 'alphaModFix');
          const alpha = alphaNode ? clamp(numAttr(alphaNode, 'amt', 100000) / 100000, 0, 1) : 1;
          return { type: 'image', url: asset.url, img: asset.img || null, alpha, ext: asset.ext };
        }
      }
    }
    const patt = elChild(container, 'pattFill');
    if (patt) {
      const fg = parseColorNode(elChild(patt, 'fgClr'), theme, clrMap, phClrHex);
      const bg = parseColorNode(elChild(patt, 'bgClr'), theme, clrMap, phClrHex);
      if (bg) return { type: 'solid', color: bg };
      if (fg) return { type: 'solid', color: fg };
    }
    return null;
  }

  function parseLine(spPr, theme, clrMap) {
    const ln = elChild(spPr, 'ln');
    if (!ln) return null;
    if (elChild(ln, 'noFill')) return { width: 0, color: 'transparent' };
    const widthEmu = numAttr(ln, 'w', 0);
    const width = widthEmu > 0 ? Math.max(0.75, widthEmu / EMU_PER_PX) : 1;
    const solid = elChild(ln, 'solidFill');
    const color = solid ? parseColorNode(solid, theme, clrMap) : null;
    if (!color) return null;
    const dashNode = elChild(ln, 'prstDash');
    const dash = dashNode ? attr(dashNode, 'val', 'solid') : 'solid';
    return { width, color, dash };
  }

  function parseTheme(doc) {
    const theme = {
      colors: {
        dk1: '#000000', lt1: '#ffffff', dk2: '#1f497d', lt2: '#eeece1',
        accent1: '#4f81bd', accent2: '#c0504d', accent3: '#9bbb59',
        accent4: '#8064a2', accent5: '#4bacc6', accent6: '#f79646',
        hlink: '#0000ff', folHlink: '#800080'
      },
      majorFont: 'Inter',
      minorFont: 'Inter',
      bgStyles: []
    };
    if (!doc) return theme;

    const clrScheme = elDesc(doc, 'clrScheme');
    if (clrScheme) {
      for (const c of elChildren(clrScheme)) {
        const name = c.localName;
        const srgb = elChild(c, 'srgbClr');
        const sys = elChild(c, 'sysClr');
        if (srgb) theme.colors[name] = '#' + attr(srgb, 'val', '000000');
        else if (sys) theme.colors[name] = '#' + (attr(sys, 'lastClr') || (attr(sys, 'val') === 'window' ? 'ffffff' : '000000'));
      }
    }

    const major = elDesc(doc, 'majorFont');
    const minor = elDesc(doc, 'minorFont');
    const majorLatin = major ? elChild(major, 'latin') : null;
    const minorLatin = minor ? elChild(minor, 'latin') : null;
    if (majorLatin && attr(majorLatin, 'typeface')) theme.majorFont = attr(majorLatin, 'typeface');
    if (minorLatin && attr(minorLatin, 'typeface')) theme.minorFont = attr(minorLatin, 'typeface');

    const bgLst = elDesc(doc, 'bgFillStyleLst');
    if (bgLst) theme.bgStyles = elChildren(bgLst);
    return theme;
  }

  function parseClrMap(doc) {
    const map = {};
    const node = doc ? elDesc(doc, 'clrMap') : null;
    if (node && node.attributes) {
      for (let i = 0; i < node.attributes.length; i++) {
        map[node.attributes[i].localName] = node.attributes[i].value;
      }
    }
    return map;
  }

  function parseClrMapOverride(doc, masterClrMap) {
    const node = doc ? elDesc(doc, 'clrMapOvr') : null;
    if (!node) return masterClrMap;
    const ovr = elChild(node, 'overrideClrMapping');
    if (!ovr) return masterClrMap;
    const map = { ...masterClrMap };
    for (let i = 0; i < ovr.attributes.length; i++) {
      map[ovr.attributes[i].localName] = ovr.attributes[i].value;
    }
    return map;
  }

  function resolveFontName(name, theme) {
    if (!name) return '';
    if (name === '+mj-lt' || name === '+mj-cs' || name === '+mj-ea') return theme.majorFont || '';
    if (name === '+mn-lt' || name === '+mn-cs' || name === '+mn-ea') return theme.minorFont || '';
    return name;
  }

  function fontStack(fontName) {
    const f = String(fontName || '').replace(/['"]/g, '').trim();
    if (!f) return THAI_FONT_FALLBACK;
    return `'${f}', ${THAI_FONT_FALLBACK}`;
  }

  // ---------------- Transform helpers ----------------
  function parseXfrm(xfrm) {
    if (!xfrm) return null;
    const off = elChild(xfrm, 'off');
    const ext = elChild(xfrm, 'ext');
    if (!off || !ext) return null;
    const chOff = elChild(xfrm, 'chOff');
    const chExt = elChild(xfrm, 'chExt');
    return {
      x: numAttr(off, 'x', 0) / EMU_PER_PX,
      y: numAttr(off, 'y', 0) / EMU_PER_PX,
      w: Math.max(0, numAttr(ext, 'cx', 0) / EMU_PER_PX),
      h: Math.max(0, numAttr(ext, 'cy', 0) / EMU_PER_PX),
      rot: numAttr(xfrm, 'rot', 0) / 60000,
      flipH: attr(xfrm, 'flipH') === '1' || attr(xfrm, 'flipH') === 'true',
      flipV: attr(xfrm, 'flipV') === '1' || attr(xfrm, 'flipV') === 'true',
      chX: chOff ? numAttr(chOff, 'x', 0) / EMU_PER_PX : null,
      chY: chOff ? numAttr(chOff, 'y', 0) / EMU_PER_PX : null,
      chW: chExt ? numAttr(chExt, 'cx', 0) / EMU_PER_PX : null,
      chH: chExt ? numAttr(chExt, 'cy', 0) / EMU_PER_PX : null
    };
  }

  function mapRectIntoGroup(rect, groupCtx) {
    if (!groupCtx || !rect) return rect;
    const sx = groupCtx.chW ? (groupCtx.w / groupCtx.chW) : 1;
    const sy = groupCtx.chH ? (groupCtx.h / groupCtx.chH) : 1;
    return {
      ...rect,
      x: groupCtx.x + (rect.x - (groupCtx.chX || 0)) * sx,
      y: groupCtx.y + (rect.y - (groupCtx.chY || 0)) * sy,
      w: rect.w * sx,
      h: rect.h * sy,
      rot: rect.rot + (groupCtx.rot || 0)
    };
  }

  // ---------------- Placeholder inheritance ----------------
  function extractPlaceholders(doc) {
    const map = {};
    if (!doc) return map;
    const spTree = elDesc(doc, 'spTree');
    if (!spTree) return map;
    for (const sp of elChildren(spTree)) {
      if (sp.localName !== 'sp' && sp.localName !== 'pic' && sp.localName !== 'graphicFrame') continue;
      const nv = elChild(sp, 'nvSpPr') || elChild(sp, 'nvPicPr') || elChild(sp, 'nvGraphicFramePr');
      const nvPr = nv ? elChild(nv, 'nvPr') : null;
      const ph = nvPr ? elChild(nvPr, 'ph') : null;
      if (!ph) continue;
      const type = attr(ph, 'type', 'body');
      const idx = attr(ph, 'idx', '');
      const spPr = elChild(sp, 'spPr');
      const xfrm = spPr ? parseXfrm(elChild(spPr, 'xfrm')) : (elChild(sp, 'xfrm') ? parseXfrm(elChild(sp, 'xfrm')) : null);
      const txBody = elChild(sp, 'txBody');
      const lstStyle = txBody ? elChild(txBody, 'lstStyle') : null;
      const info = { type, idx, xfrm, spPr, lstStyle, bodyPr: txBody ? elChild(txBody, 'bodyPr') : null };
      if (idx) map[`idx:${idx}`] = info;
      if (type && !map[`type:${type}`]) map[`type:${type}`] = info;
    }
    return map;
  }

  function findPlaceholder(phNode, layoutPh, masterPh) {
    if (!phNode) return null;
    const type = attr(phNode, 'type', '');
    const idx = attr(phNode, 'idx', '');
    const keys = [];
    if (idx) keys.push(`idx:${idx}`);
    if (type) keys.push(`type:${type}`);
    if (type === 'ctrTitle') keys.push('type:title');
    if (type === 'subTitle') keys.push('type:body');
    if (!type && !idx) keys.push('type:body');
    for (const k of keys) {
      if (layoutPh && layoutPh[k]) return layoutPh[k];
    }
    for (const k of keys) {
      if (masterPh && masterPh[k]) return masterPh[k];
    }
    return null;
  }

  // ---------------- Text body parsing ----------------
  function extractStyleDefaults(lstStyle, lvlIdx) {
    if (!lstStyle) return {};
    const lvlName = `lvl${lvlIdx + 1}pPr`;
    const pPr = elChild(lstStyle, lvlName) || elChild(lstStyle, 'defPPr') || elChild(lstStyle, 'lvl1pPr');
    if (!pPr) return {};
    const defRPr = elChild(pPr, 'defRPr');
    return { pPr, defRPr };
  }

  function parseTextBody(txBody, theme, clrMap, phInfo, masterTxStyles, phType, slideNum) {
    if (!txBody) return null;
    const bodyPr = elChild(txBody, 'bodyPr') || (phInfo && phInfo.bodyPr) || null;
    const lstStyle = elChild(txBody, 'lstStyle') || (phInfo && phInfo.lstStyle) || null;

    let styleGroup = null;
    if (masterTxStyles) {
      if (phType === 'title' || phType === 'ctrTitle') styleGroup = elChild(masterTxStyles, 'titleStyle');
      else if (phType === 'body' || phType === 'subTitle' || phType === 'obj') styleGroup = elChild(masterTxStyles, 'bodyStyle');
      else styleGroup = elChild(masterTxStyles, 'otherStyle');
    }

    const anchorMap = { t: 'top', ctr: 'center', b: 'bottom', just: 'center', dist: 'center' };
    const vAlign = anchorMap[attr(bodyPr, 'anchor', 't')] || 'top';
    const lIns = bodyPr ? numAttr(bodyPr, 'lIns', 91440) / EMU_PER_PX : 9.6;
    const rIns = bodyPr ? numAttr(bodyPr, 'rIns', 91440) / EMU_PER_PX : 9.6;
    const tIns = bodyPr ? numAttr(bodyPr, 'tIns', 45720) / EMU_PER_PX : 4.8;
    const bIns = bodyPr ? numAttr(bodyPr, 'bIns', 45720) / EMU_PER_PX : 4.8;
    const wrap = attr(bodyPr, 'wrap', 'square') !== 'none';

    const paragraphs = [];
    for (const p of elChildren(txBody, 'p')) {
      const pPr = elChild(p, 'pPr');
      const lvl = pPr ? numAttr(pPr, 'lvl', 0) : 0;
      const localDef = extractStyleDefaults(lstStyle, lvl);
      const masterDef = extractStyleDefaults(styleGroup, lvl);

      const algnRaw = attr(pPr, 'algn') || attr(localDef.pPr, 'algn') || attr(masterDef.pPr, 'algn') || (phType === 'ctrTitle' || phType === 'subTitle' ? 'ctr' : 'l');
      const algnMap = { l: 'left', ctr: 'center', r: 'right', just: 'justify', dist: 'justify' };
      const align = algnMap[algnRaw] || 'left';

      // Bullets
      let bullet = '';
      const pPrForBu = (pPr && (elChild(pPr, 'buNone') || elChild(pPr, 'buChar') || elChild(pPr, 'buAutoNum')))
        ? pPr
        : (localDef.pPr || masterDef.pPr);
      if (pPrForBu && !elChild(pPrForBu, 'buNone')) {
        const buChar = elChild(pPrForBu, 'buChar');
        const buAuto = elChild(pPrForBu, 'buAutoNum');
        if (buChar) bullet = attr(buChar, 'char', '•');
        else if (buAuto) bullet = '•';
      }

      // Spacing
      const lnSpc = pPr ? elChild(pPr, 'lnSpc') : null;
      let lineHeight = 1.25;
      if (lnSpc) {
        const spcPct = elChild(lnSpc, 'spcPct');
        if (spcPct) lineHeight = clamp(numAttr(spcPct, 'val', 120000) / 100000, 0.85, 2.5);
      }
      const spcBef = pPr ? elChild(pPr, 'spcBef') : null;
      const spcAft = pPr ? elChild(pPr, 'spcAft') : null;
      const spaceBefore = spcBef && elChild(spcBef, 'spcPts') ? numAttr(elChild(spcBef, 'spcPts'), 'val', 0) / 100 * (96 / 72) : 0;
      const spaceAfter = spcAft && elChild(spcAft, 'spcPts') ? numAttr(elChild(spcAft, 'spcPts'), 'val', 0) / 100 * (96 / 72) : 0;
      const marL = numAttr(pPr, 'marL', 0) / EMU_PER_PX;

      const runs = [];
      for (const ch of elChildren(p)) {
        if (ch.localName !== 'r' && ch.localName !== 'br' && ch.localName !== 'fld') continue;
        if (ch.localName === 'br') {
          runs.push({ text: '\n', isBreak: true });
          continue;
        }
        const rPr = elChild(ch, 'rPr');
        const tNode = elChild(ch, 't');
        let text = tNode ? (tNode.textContent || '') : '';
        if (ch.localName === 'fld' && attr(ch, 'type') === 'slidenum') {
          text = String(slideNum);
        }
        if (!text) continue;

        const szRaw = attr(rPr, 'sz') || attr(localDef.defRPr, 'sz') || attr(masterDef.defRPr, 'sz');
        const fontSizePt = szRaw ? Number(szRaw) / 100 : (phType === 'title' || phType === 'ctrTitle' ? 32 : 18);
        const fontSizePx = fontSizePt * (96 / 72);

        const boldAttr = attr(rPr, 'b') ?? attr(localDef.defRPr, 'b') ?? attr(masterDef.defRPr, 'b');
        const italicAttr = attr(rPr, 'i') ?? attr(localDef.defRPr, 'i') ?? attr(masterDef.defRPr, 'i');
        const uAttr = attr(rPr, 'u');
        const strikeAttr = attr(rPr, 'strike');

        const latin = elChild(rPr, 'latin') || elChild(localDef.defRPr, 'latin') || elChild(masterDef.defRPr, 'latin');
        const fontName = resolveFontName(latin ? attr(latin, 'typeface', '') : '', theme);

        let color = null;
        if (rPr) color = parseColorNode(elChild(rPr, 'solidFill'), theme, clrMap);
        if (!color && localDef.defRPr) color = parseColorNode(elChild(localDef.defRPr, 'solidFill'), theme, clrMap);
        if (!color && masterDef.defRPr) color = parseColorNode(elChild(masterDef.defRPr, 'solidFill'), theme, clrMap);
        if (!color) color = parseThemeColor('tx1', theme, clrMap);

        runs.push({
          text,
          fontSize: fontSizePx,
          bold: boldAttr === '1' || boldAttr === 'true',
          italic: italicAttr === '1' || italicAttr === 'true',
          underline: Boolean(uAttr && uAttr !== 'none'),
          strike: Boolean(strikeAttr && strikeAttr !== 'noStrike'),
          font: fontName,
          color
        });
      }

      const endRPr = elChild(p, 'endParaRPr');
      const endSz = attr(endRPr, 'sz') || attr(localDef.defRPr, 'sz') || attr(masterDef.defRPr, 'sz');
      const emptySizePx = (endSz ? Number(endSz) / 100 : 18) * (96 / 72);

      paragraphs.push({
        align,
        bullet,
        lineHeight,
        spaceBefore,
        spaceAfter,
        marginLeft: marL,
        lvl,
        runs,
        emptySizePx
      });
    }

    const hasContent = paragraphs.some((p) => p.runs.length > 0);
    if (!hasContent) return null;
    return { vAlign, padding: { l: lIns, r: rIns, t: tIns, b: bIns }, wrap, paragraphs };
  }

  // ---------------- Animations & Transitions ----------------
  function parseTransition(slideDoc) {
    const tr = elChild(slideDoc.documentElement, 'transition');
    if (!tr) return { type: 'none', dir: 'l', durMs: 320 };
    const spd = attr(tr, 'spd', 'med');
    const durMs = spd === 'fast' ? 220 : (spd === 'slow' ? 620 : 380);
    const known = ['fade', 'push', 'wipe', 'zoom', 'split', 'cover', 'pull', 'blinds', 'dissolve', 'randomBar', 'cut'];
    for (const k of known) {
      const node = elChild(tr, k);
      if (node) {
        return {
          type: k === 'cut' ? 'none' : k,
          dir: attr(node, 'dir', 'r') || 'r',
          durMs
        };
      }
    }
    return { type: 'fade', dir: 'r', durMs: 320 };
  }

  function mapEntrancePreset(presetId, presetSubtype) {
    const id = Number(presetId || 0);
    if (id === 1) return { kind: 'appear' };
    if (id === 10 || id === 14 || id === 12) return { kind: 'fade' };
    if (id === 22 || id === 53) return { kind: 'float-up' };
    if (id === 23 || id === 52 || id === 16 || id === 17) return { kind: 'zoom' };
    if (id === 2) {
      const sub = Number(presetSubtype || 4);
      if (sub === 1) return { kind: 'fly-top' };
      if (sub === 2) return { kind: 'fly-right' };
      if (sub === 8) return { kind: 'fly-left' };
      return { kind: 'fly-bottom' };
    }
    return { kind: 'fade' };
  }

  function parseAnimations(slideDoc) {
    const animBySpId = new Map();
    const autoPlayMedia = new Set();
    const loopMedia = new Set();
    const timing = elChild(slideDoc.documentElement, 'timing');
    if (!timing) return { animBySpId, autoPlayMedia, loopMedia };

    let order = 0;
    const cTns = elDescs(timing, 'cTn');
    for (const cTn of cTns) {
      const pClass = attr(cTn, 'presetClass');
      const repeat = attr(cTn, 'repeatCount');
      const stCond = elChild(cTn, 'stCondLst');
      const delayNode = stCond ? elChild(stCond, 'cond') : null;
      const delayAttr = delayNode ? attr(delayNode, 'delay', '0') : '0';
      const delayMs = delayAttr === 'indefinite' ? 0 : (Number(delayAttr) || 0);

      if (pClass === 'entr') {
        const spTgt = elDesc(cTn, 'spTgt');
        const spId = spTgt ? attr(spTgt, 'spid') : null;
        if (spId && !animBySpId.has(spId)) {
          const preset = mapEntrancePreset(attr(cTn, 'presetID'), attr(cTn, 'presetSubtype'));
          const durNode = elDesc(cTn, 'cTn');
          const rawDur = Number(attr(cTn, 'dur') || (durNode ? attr(durNode, 'dur') : 0)) || 420;
          animBySpId.set(spId, {
            order: order++,
            kind: preset.kind,
            durMs: clamp(rawDur, 180, 1200),
            delayMs: clamp(delayMs, 0, 2000)
          });
        }
      }
      if (pClass === 'mediacall' || attr(cTn, 'nodeType') === 'withEffect') {
        const cMedia = elChild(cTn, 'cMediaNode');
        if (cMedia) {
          const spTgt = elDesc(cMedia, 'spTgt');
          const spId = spTgt ? attr(spTgt, 'spid') : null;
          if (spId) {
            autoPlayMedia.add(spId);
            if (repeat === 'indefinite') loopMedia.add(spId);
          }
        }
      }
    }

    // Also inspect top-level video/audio nodes for repeatCount="indefinite"
    for (const vNode of [...elDescs(timing, 'video'), ...elDescs(timing, 'audio')]) {
      const cMedia = elChild(vNode, 'cMediaNode');
      const cTn = cMedia ? elChild(cMedia, 'cTn') : null;
      const spTgt = cMedia ? elDesc(cMedia, 'spTgt') : null;
      const spId = spTgt ? attr(spTgt, 'spid') : null;
      if (!spId) continue;
      if (cTn && attr(cTn, 'repeatCount') === 'indefinite') loopMedia.add(spId);
      const cond = cTn ? elDesc(cTn, 'cond') : null;
      if (cond && attr(cond, 'delay') === '0') autoPlayMedia.add(spId);
    }

    return { animBySpId, autoPlayMedia, loopMedia };
  }

  // ---------------- Table parsing ----------------
  function parseTable(graphicFrame, rels, theme, clrMap, groupCtx, slideNum) {
    const tbl = elDesc(graphicFrame, 'tbl');
    if (!tbl) return null;
    const xfrmNode = elChild(graphicFrame, 'xfrm');
    let rect = parseXfrm(xfrmNode);
    if (!rect) return null;
    rect = mapRectIntoGroup(rect, groupCtx);

    const grid = elChild(tbl, 'tblGrid');
    const colWidths = grid ? elChildren(grid, 'gridCol').map((c) => numAttr(c, 'w', 0) / EMU_PER_PX) : [];
    const totalW = colWidths.reduce((a, b) => a + b, 0) || rect.w || 1;
    const colPcts = colWidths.map((w) => (w / totalW) * 100);

    const rows = [];
    for (const tr of elChildren(tbl, 'tr')) {
      const height = numAttr(tr, 'h', 304800) / EMU_PER_PX;
      const cells = [];
      for (const tc of elChildren(tr, 'tc')) {
        if (attr(tc, 'hMerge') === '1' || attr(tc, 'vMerge') === '1') {
          cells.push({ merged: true });
          continue;
        }
        const tcPr = elChild(tc, 'tcPr');
        const fill = tcPr ? parseFill(tcPr, rels, theme, clrMap, null) : null;
        const borderColor = (() => {
          if (!tcPr) return 'rgba(0,0,0,0.16)';
          for (const side of ['lnL', 'lnR', 'lnT', 'lnB']) {
            const ln = elChild(tcPr, side);
            if (ln && !elChild(ln, 'noFill')) {
              const col = parseColorNode(elChild(ln, 'solidFill'), theme, clrMap);
              if (col) return col;
            }
          }
          return 'rgba(0,0,0,0.16)';
        })();
        const txBody = elChild(tc, 'txBody');
        const text = parseTextBody(txBody, theme, clrMap, null, null, 'body', slideNum);
        const anchorMap = { t: 'top', ctr: 'middle', b: 'bottom' };
        cells.push({
          merged: false,
          colSpan: numAttr(tc, 'gridSpan', 1) || 1,
          rowSpan: numAttr(tc, 'rowSpan', 1) || 1,
          fill,
          borderColor,
          vAlign: anchorMap[attr(tcPr, 'anchor', 'ctr')] || 'middle',
          text
        });
      }
      rows.push({ height, cells });
    }

    return { kind: 'table', rect, colPcts, rows };
  }

  // ---------------- Shape tree parsing ----------------
  function parseShapeTree(spTree, ctx, groupCtx = null, fromMaster = false) {
    if (!spTree) return [];
    const items = [];
    const { rels, theme, clrMap, mediaResolver, layoutPh, masterPh, masterTxStyles, slideNum, animations } = ctx;

    for (const node of elChildren(spTree)) {
      const tag = node.localName;

      if (tag === 'grpSp') {
        const grpSpPr = elChild(node, 'grpSpPr');
        const rawXfrm = grpSpPr ? parseXfrm(elChild(grpSpPr, 'xfrm')) : null;
        const mapped = rawXfrm ? mapRectIntoGroup(rawXfrm, groupCtx) : groupCtx;
        if (mapped && rawXfrm) {
          mapped.chX = rawXfrm.chX;
          mapped.chY = rawXfrm.chY;
          mapped.chW = rawXfrm.chW;
          mapped.chH = rawXfrm.chH;
        }
        items.push(...parseShapeTree(node, ctx, mapped, fromMaster));
        continue;
      }

      if (tag === 'graphicFrame') {
        const tblItem = parseTable(node, rels, theme, clrMap, groupCtx, slideNum);
        if (tblItem) {
          const nv = elChild(node, 'nvGraphicFramePr');
          const cNvPr = nv ? elChild(nv, 'cNvPr') : null;
          tblItem.id = cNvPr ? attr(cNvPr, 'id', '') : '';
          tblItem.anim = !fromMaster && animations ? animations.animBySpId.get(tblItem.id) || null : null;
          items.push(tblItem);
        }
        continue;
      }

      if (tag === 'pic') {
        const nvPicPr = elChild(node, 'nvPicPr');
        const cNvPr = nvPicPr ? elChild(nvPicPr, 'cNvPr') : null;
        const nvPr = nvPicPr ? elChild(nvPicPr, 'nvPr') : null;
        const spId = cNvPr ? attr(cNvPr, 'id', '') : '';
        const name = cNvPr ? attr(cNvPr, 'name', '') : '';
        const spPr = elChild(node, 'spPr');
        let rect = spPr ? parseXfrm(elChild(spPr, 'xfrm')) : null;
        const phNode = nvPr ? elChild(nvPr, 'ph') : null;
        if (!rect && phNode) {
          const phInfo = findPlaceholder(phNode, layoutPh, masterPh);
          rect = phInfo && phInfo.xfrm ? { ...phInfo.xfrm } : null;
        }
        if (!rect) continue;
        rect = mapRectIntoGroup(rect, groupCtx);

        // Check for embedded video or audio inside p:nvPr
        let videoAsset = null;
        let audioAsset = null;
        if (nvPr) {
          const vidNode = elChild(nvPr, 'videoFile');
          const audNode = elChild(nvPr, 'audioFile');
          const extLst = elChild(nvPr, 'extLst');
          const p14Media = extLst ? elDesc(extLst, 'media') : null;

          const tryRel = (n) => {
            if (!n) return null;
            const rId = rAttr(n, 'link') || rAttr(n, 'embed');
            const rel = rId && rels ? rels[rId] : null;
            if (!rel || rel.external) return null;
            return mediaResolver(rel.targetPath);
          };

          const v = tryRel(vidNode);
          if (v && v.kind === 'video') videoAsset = v;
          const a = tryRel(audNode);
          if (a && a.kind === 'audio') audioAsset = a;
          if (!videoAsset && !audioAsset && p14Media) {
            const m = tryRel(p14Media);
            if (m && m.kind === 'video') videoAsset = m;
            else if (m && m.kind === 'audio') audioAsset = m;
          }
        }

        // Poster / image blip
        const blipFill = elChild(node, 'blipFill');
        const blip = blipFill ? elChild(blipFill, 'blip') : null;
        const srcRect = blipFill ? elChild(blipFill, 'srcRect') : null;
        const crop = srcRect ? {
          l: clamp(numAttr(srcRect, 'l', 0) / 100000, 0, 0.9),
          t: clamp(numAttr(srcRect, 't', 0) / 100000, 0, 0.9),
          r: clamp(numAttr(srcRect, 'r', 0) / 100000, 0, 0.9),
          b: clamp(numAttr(srcRect, 'b', 0) / 100000, 0, 0.9)
        } : null;

        let imgAsset = null;
        if (blip) {
          const extLst = elChild(blip, 'extLst');
          const svgBlip = extLst ? elDesc(extLst, 'svgBlip') : null;
          const rId = (svgBlip ? rAttr(svgBlip, 'embed') : null) || rAttr(blip, 'embed') || rAttr(blip, 'link');
          const rel = rId && rels ? rels[rId] : null;
          if (rel && !rel.external) {
            const a = mediaResolver(rel.targetPath);
            if (a && a.kind === 'image') imgAsset = a;
          }
        }

        const alphaNode = blip ? elChild(blip, 'alphaModFix') : null;
        const alpha = alphaNode ? clamp(numAttr(alphaNode, 'amt', 100000) / 100000, 0, 1) : 1;
        const anim = !fromMaster && animations ? animations.animBySpId.get(spId) || null : null;

        if (videoAsset) {
          items.push({
            kind: 'video',
            id: spId,
            name: name || videoAsset.fileName,
            rect,
            src: videoAsset.url,
            ext: videoAsset.ext,
            mime: videoAsset.mime,
            poster: imgAsset ? imgAsset.url : null,
            posterImg: imgAsset ? imgAsset.img : null,
            autoplay: Boolean(animations && animations.autoPlayMedia.has(spId)),
            loop: Boolean(animations && animations.loopMedia.has(spId)),
            alpha,
            anim
          });
        } else if (audioAsset) {
          items.push({
            kind: 'audio',
            id: spId,
            name: name || audioAsset.fileName,
            rect,
            src: audioAsset.url,
            ext: audioAsset.ext,
            mime: audioAsset.mime,
            poster: imgAsset ? imgAsset.url : null,
            posterImg: imgAsset ? imgAsset.img : null,
            autoplay: Boolean(animations && animations.autoPlayMedia.has(spId)),
            loop: Boolean(animations && animations.loopMedia.has(spId)),
            alpha,
            anim
          });
        } else if (imgAsset) {
          items.push({
            kind: 'image',
            id: spId,
            name,
            rect,
            src: imgAsset.url,
            img: imgAsset.img || null,
            isAnimated: imgAsset.ext === 'gif' || imgAsset.ext === 'apng' || imgAsset.ext === 'webp',
            crop,
            alpha,
            anim
          });
        }
        continue;
      }

      if (tag === 'sp' || tag === 'cxnSp') {
        const nv = elChild(node, 'nvSpPr') || elChild(node, 'nvCxnSpPr');
        const cNvPr = nv ? elChild(nv, 'cNvPr') : null;
        const nvPr = nv ? elChild(nv, 'nvPr') : null;
        const spId = cNvPr ? attr(cNvPr, 'id', '') : '';
        const phNode = nvPr ? elChild(nvPr, 'ph') : null;

        // Skip empty master/layout placeholder chrome when rendering master/layout background
        if (fromMaster && phNode) continue;

        const phType = phNode ? (attr(phNode, 'type') || 'body') : '';
        const phInfo = findPlaceholder(phNode, layoutPh, masterPh);
        const spPr = elChild(node, 'spPr');
        let rect = spPr ? parseXfrm(elChild(spPr, 'xfrm')) : null;
        if (!rect && phInfo && phInfo.xfrm) rect = { ...phInfo.xfrm };
        if (!rect) continue;
        rect = mapRectIntoGroup(rect, groupCtx);

        const prstGeom = spPr ? elChild(spPr, 'prstGeom') : null;
        const shapeType = prstGeom ? attr(prstGeom, 'prst', 'rect') : (tag === 'cxnSp' ? 'line' : 'rect');

        let fill = spPr ? parseFill(spPr, rels, theme, clrMap, mediaResolver) : null;
        let line = spPr ? parseLine(spPr, theme, clrMap) : null;

        // Fallback to style fillRef / lnRef if shape omits explicit fill/line
        const styleNode = elChild(node, 'style');
        if (!fill && styleNode) {
          const fillRef = elChild(styleNode, 'fillRef');
          if (fillRef && numAttr(fillRef, 'idx', 0) > 0) {
            const c = parseColorNode(fillRef, theme, clrMap);
            if (c) fill = { type: 'solid', color: c };
          }
        }
        if (!line && styleNode) {
          const lnRef = elChild(styleNode, 'lnRef');
          if (lnRef && numAttr(lnRef, 'idx', 0) > 0) {
            const c = parseColorNode(lnRef, theme, clrMap);
            if (c) line = { width: 1.5, color: c, dash: 'solid' };
          }
        }

        const txBody = elChild(node, 'txBody');
        const text = parseTextBody(txBody, theme, clrMap, phInfo, masterTxStyles, phType, slideNum);

        if ((!fill || fill.type === 'none') && (!line || line.width === 0) && !text) continue;

        const avLst = prstGeom ? elChild(prstGeom, 'avLst') : null;
        const gd = avLst ? elChild(avLst, 'gd') : null;
        let radiusRatio = 0.1667;
        if (gd && attr(gd, 'fmla')) {
          const m = /val\s+(\d+)/.exec(attr(gd, 'fmla'));
          if (m) radiusRatio = clamp(Number(m[1]) / 100000, 0, 0.5);
        }

        const anim = !fromMaster && animations ? animations.animBySpId.get(spId) || null : null;
        items.push({
          kind: shapeType === 'line' || shapeType === 'straightConnector1' || tag === 'cxnSp' ? 'line' : 'shape',
          id: spId,
          rect,
          shapeType,
          radiusRatio,
          fill: fill && fill.type !== 'none' ? fill : null,
          line: line && line.width > 0 ? line : null,
          text,
          anim
        });
      }
    }

    return items;
  }

  function parseBackground(doc, rels, theme, clrMap, mediaResolver) {
    if (!doc) return null;
    const cSld = elDesc(doc, 'cSld');
    const bg = cSld ? elChild(cSld, 'bg') : null;
    if (!bg) return null;
    const bgPr = elChild(bg, 'bgPr');
    if (bgPr) {
      return parseFill(bgPr, rels, theme, clrMap, mediaResolver);
    }
    const bgRef = elChild(bg, 'bgRef');
    if (bgRef) {
      const idx = numAttr(bgRef, 'idx', 0);
      const phClr = parseColorNode(bgRef, theme, clrMap) || theme.colors.lt1;
      if (idx >= 1001 && theme.bgStyles.length > 0) {
        const styleNode = theme.bgStyles[Math.min(idx - 1001, theme.bgStyles.length - 1)];
        if (styleNode) {
          if (styleNode.localName === 'solidFill') {
            return { type: 'solid', color: parseColorNode(styleNode, theme, clrMap, phClr) || phClr };
          }
          if (styleNode.localName === 'gradFill') {
            return parseGradientFill(styleNode, theme, clrMap, phClr);
          }
        }
      }
      return { type: 'solid', color: phClr };
    }
    return null;
  }

  // ---------------- Main loader ----------------
  async function loadRels(zip, partPath) {
    const map = {};
    const f = zip.file(relsPathFor(partPath));
    if (!f) return map;
    const xml = await f.async('string');
    const doc = parseXml(xml);
    if (!doc) return map;
    for (const r of elChildren(doc.documentElement, 'Relationship')) {
      const id = attr(r, 'Id');
      const target = attr(r, 'Target', '');
      const type = attr(r, 'Type', '');
      const external = attr(r, 'TargetMode') === 'External';
      if (id) {
        map[id] = {
          id,
          type,
          target,
          targetPath: external ? target : resolveZipPath(partPath, target),
          external
        };
      }
    }
    return map;
  }

  async function loadXml(zip, path) {
    const f = zip.file(path);
    if (!f) return null;
    return parseXml(await f.async('string'));
  }

  function extractNotesText(notesDoc) {
    if (!notesDoc) return '';
    const spTree = elDesc(notesDoc, 'spTree');
    if (!spTree) return '';
    const parts = [];
    for (const sp of elChildren(spTree, 'sp')) {
      const nvSpPr = elChild(sp, 'nvSpPr');
      const nvPr = nvSpPr ? elChild(nvSpPr, 'nvPr') : null;
      const ph = nvPr ? elChild(nvPr, 'ph') : null;
      // Only grab body placeholder (skip slide image / slide number placeholders)
      if (!ph || attr(ph, 'type') !== 'body') continue;
      const txBody = elChild(sp, 'txBody');
      if (!txBody) continue;
      for (const p of elChildren(txBody, 'p')) {
        let line = '';
        for (const ch of elChildren(p)) {
          if (ch.localName === 'br') line += '\n';
          else if (ch.localName === 'r' || ch.localName === 'fld') {
            const t = elChild(ch, 't');
            if (t && t.textContent) line += t.textContent;
          }
        }
        parts.push(line);
      }
    }
    return parts.join('\n').trim();
  }

  function waitImageDecode(url) {
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = url;
    });
  }

  async function loadPptx(arrayBuffer, JSZipLib) {
    const JSZ = JSZipLib || global.JSZip;
    if (!JSZ) throw new Error('JSZip not loaded');
    const zip = await JSZ.loadAsync(arrayBuffer);

    const presDoc = await loadXml(zip, 'ppt/presentation.xml');
    if (!presDoc) throw new Error('ไฟล์ไม่ใช่ PPTX ที่ถูกต้อง - ไม่พบไฟล์ presentation.xml ในโฟลเดอร์ ppt');
    const presRels = await loadRels(zip, 'ppt/presentation.xml');

    const sldSz = elChild(presDoc.documentElement, 'sldSz');
    const slideW = sldSz ? Math.round(numAttr(sldSz, 'cx', 12192000) / EMU_PER_PX) : 1280;
    const slideH = sldSz ? Math.round(numAttr(sldSz, 'cy', 6858000) / EMU_PER_PX) : 720;

    // Cache media object URLs so identical images/videos are extracted once
    const mediaCache = new Map();
    const createdUrls = [];

    function getMediaStub(targetPath) {
      if (!targetPath) return null;
      if (mediaCache.has(targetPath)) return mediaCache.get(targetPath);
      const ext = extOf(targetPath);
      const kind = VIDEO_EXTS.has(ext) ? 'video' : (AUDIO_EXTS.has(ext) ? 'audio' : (IMAGE_EXTS.has(ext) ? 'image' : 'other'));
      const mime = MIME_MAP[ext] || 'application/octet-stream';
      const stub = {
        path: targetPath,
        fileName: targetPath.split('/').pop() || targetPath,
        ext,
        kind,
        mime,
        url: null,
        img: null
      };
      mediaCache.set(targetPath, stub);
      return stub;
    }

    async function materializeAllMedia() {
      const tasks = [];
      for (const [path, stub] of mediaCache.entries()) {
        if (stub.kind === 'other') continue;
        const entry = zip.file(path);
        if (!entry) continue;
        tasks.push((async () => {
          try {
            const buf = await entry.async('arraybuffer');
            const blob = new Blob([buf], { type: stub.mime });
            const url = URL.createObjectURL(blob);
            stub.url = url;
            createdUrls.push(url);
            if (stub.kind === 'image') {
              stub.img = await waitImageDecode(url);
            }
          } catch (_) {}
        })());
      }
      await Promise.all(tasks);
    }

    // Parse slide masters/layouts/themes lazily with cache
    const layoutCache = new Map();
    const masterCache = new Map();
    const themeCache = new Map();

    async function getTheme(path) {
      if (!path) return parseTheme(null);
      if (themeCache.has(path)) return themeCache.get(path);
      const tDoc = await loadXml(zip, path);
      const t = parseTheme(tDoc);
      themeCache.set(path, t);
      return t;
    }

    async function getMaster(path) {
      if (!path) return null;
      if (masterCache.has(path)) return masterCache.get(path);
      const doc = await loadXml(zip, path);
      const rels = await loadRels(zip, path);
      let themePath = null;
      for (const r of Object.values(rels)) {
        if (/\/theme$/i.test(r.type)) { themePath = r.targetPath; break; }
      }
      const theme = await getTheme(themePath);
      const clrMap = parseClrMap(doc);
      const placeholders = extractPlaceholders(doc);
      const txStyles = doc ? elChild(doc.documentElement, 'txStyles') : null;
      const obj = { path, doc, rels, theme, clrMap, placeholders, txStyles };
      masterCache.set(path, obj);
      return obj;
    }

    async function getLayout(path) {
      if (!path) return null;
      if (layoutCache.has(path)) return layoutCache.get(path);
      const doc = await loadXml(zip, path);
      const rels = await loadRels(zip, path);
      let masterPath = null;
      for (const r of Object.values(rels)) {
        if (/\/slideMaster$/i.test(r.type)) { masterPath = r.targetPath; break; }
      }
      const master = await getMaster(masterPath);
      const placeholders = extractPlaceholders(doc);
      const obj = { path, doc, rels, master, placeholders };
      layoutCache.set(path, obj);
      return obj;
    }

    // Collect slide paths in presentation order
    const sldIdLst = elDesc(presDoc.documentElement, 'sldIdLst');
    const slidePaths = [];
    if (sldIdLst) {
      for (const sldId of elChildren(sldIdLst, 'sldId')) {
        const rId = rAttr(sldId, 'id');
        const rel = rId ? presRels[rId] : null;
        if (rel && !rel.external) slidePaths.push(rel.targetPath);
      }
    }
    if (!slidePaths.length) {
      // Fallback: numeric sort ppt/slides/slideN.xml
      zip.forEach((p) => {
        if (/^ppt\/slides\/slide\d+\.xml$/i.test(p)) slidePaths.push(p);
      });
      slidePaths.sort((a, b) => {
        const na = Number((/(\d+)\.xml$/i.exec(a) || [])[1] || 0);
        const nb = Number((/(\d+)\.xml$/i.exec(b) || [])[1] || 0);
        return na - nb;
      });
    }

    // First pass: discover media references & parse XML structures
    const slideEntries = [];
    for (let i = 0; i < slidePaths.length; i++) {
      const sPath = slidePaths[i];
      const sDoc = await loadXml(zip, sPath);
      if (!sDoc) continue;
      const sRels = await loadRels(zip, sPath);

      let layoutPath = null;
      let notesPath = null;
      for (const r of Object.values(sRels)) {
        if (/\/slideLayout$/i.test(r.type)) layoutPath = r.targetPath;
        else if (/\/notesSlide$/i.test(r.type)) notesPath = r.targetPath;
      }

      const layout = await getLayout(layoutPath);
      const master = layout ? layout.master : null;
      const theme = master ? master.theme : parseTheme(null);
      const clrMap = parseClrMapOverride(sDoc, master ? master.clrMap : {});

      // Register all media targets referenced in slide, layout, master
      for (const rSet of [sRels, layout ? layout.rels : {}, master ? master.rels : {}]) {
        for (const r of Object.values(rSet)) {
          if (r.external) continue;
          const ext = extOf(r.targetPath);
          if (IMAGE_EXTS.has(ext) || VIDEO_EXTS.has(ext) || AUDIO_EXTS.has(ext)) {
            getMediaStub(r.targetPath);
          }
        }
      }

      const notesDoc = notesPath ? await loadXml(zip, notesPath) : null;
      const notesText = extractNotesText(notesDoc);

      slideEntries.push({
        num: i + 1,
        sPath,
        sDoc,
        sRels,
        layout,
        master,
        theme,
        clrMap,
        notesText
      });
    }

    // Decode all images & create object URLs for videos/audio/GIFs
    await materializeAllMedia();

    // Second pass: assemble final slide render objects with live URLs & decoded Images
    const slides = [];
    for (const se of slideEntries) {
      const { num, sDoc, sRels, layout, master, theme, clrMap, notesText } = se;
      const showMasterOnSlide = attr(sDoc.documentElement, 'showMasterSp') !== '0';
      const showMasterOnLayout = layout && layout.doc ? attr(layout.doc.documentElement, 'showMasterSp') !== '0' : true;

      const bg =
        parseBackground(sDoc, sRels, theme, clrMap, getMediaStub) ||
        (layout ? parseBackground(layout.doc, layout.rels, theme, clrMap, getMediaStub) : null) ||
        (master ? parseBackground(master.doc, master.rels, theme, clrMap, getMediaStub) : null) ||
        { type: 'solid', color: '#ffffff' };

      const transition = parseTransition(sDoc);
      const animations = parseAnimations(sDoc);

      const items = [];
      if (showMasterOnSlide && showMasterOnLayout && master && master.doc) {
        const mTree = elDesc(master.doc, 'spTree');
        items.push(...parseShapeTree(mTree, {
          rels: master.rels, theme, clrMap, mediaResolver: getMediaStub,
          layoutPh: null, masterPh: master.placeholders, masterTxStyles: master.txStyles,
          slideNum: num, animations: null
        }, null, true));
      }
      if (showMasterOnSlide && layout && layout.doc) {
        const lTree = elDesc(layout.doc, 'spTree');
        items.push(...parseShapeTree(lTree, {
          rels: layout.rels, theme, clrMap, mediaResolver: getMediaStub,
          layoutPh: layout.placeholders, masterPh: master ? master.placeholders : null,
          masterTxStyles: master ? master.txStyles : null,
          slideNum: num, animations: null
        }, null, true));
      }

      const sTree = elDesc(sDoc, 'spTree');
      items.push(...parseShapeTree(sTree, {
        rels: sRels, theme, clrMap, mediaResolver: getMediaStub,
        layoutPh: layout ? layout.placeholders : null,
        masterPh: master ? master.placeholders : null,
        masterTxStyles: master ? master.txStyles : null,
        slideNum: num, animations
      }, null, false));

      const hasVideo = items.some((it) => it.kind === 'video');
      const hasAudio = items.some((it) => it.kind === 'audio');
      const hasGif = items.some((it) => it.kind === 'image' && it.isAnimated);
      const hasAnim = items.some((it) => Boolean(it.anim)) || transition.type !== 'none';

      slides.push({
        num,
        width: slideW,
        height: slideH,
        bg,
        items,
        transition,
        notes: notesText,
        hasVideo,
        hasAudio,
        hasGif,
        hasAnim,
        animCount: items.filter((it) => Boolean(it.anim)).length
      });
    }

    return {
      kind: 'pptx',
      width: slideW,
      height: slideH,
      numPages: slides.length,
      slides,
      notes: slides.map((s) => s.notes || ''),
      getSlide(pageNum) {
        return slides[clamp(pageNum - 1, 0, slides.length - 1)] || null;
      },
      destroy() {
        for (const url of createdUrls) {
          try { URL.revokeObjectURL(url); } catch (_) {}
        }
        createdUrls.length = 0;
        mediaCache.clear();
      }
    };
  }

  // ---------------- DOM Renderer (Native GIF / Video / Audio / Animations) ----------------
  function fillToCss(fill) {
    if (!fill) return {};
    if (fill.type === 'solid') return { background: fill.color };
    if (fill.type === 'linear') {
      const stops = fill.stops.map((s) => `${s.color} ${(s.pos * 100).toFixed(1)}%`).join(', ');
      return { background: `linear-gradient(${fill.angle.toFixed(1)}deg, ${stops})` };
    }
    if (fill.type === 'radial') {
      const stops = fill.stops.map((s) => `${s.color} ${(s.pos * 100).toFixed(1)}%`).join(', ');
      return { background: `radial-gradient(circle, ${stops})` };
    }
    if (fill.type === 'image' && fill.url) {
      return {
        backgroundImage: `url("${fill.url}")`,
        backgroundSize: 'cover',
        backgroundPosition: 'center',
        backgroundRepeat: 'no-repeat'
      };
    }
    return {};
  }

  function applyRectStyle(el, rect, sw, sh) {
    el.style.position = 'absolute';
    el.style.left = `${(rect.x / sw) * 100}%`;
    el.style.top = `${(rect.y / sh) * 100}%`;
    el.style.width = `${(rect.w / sw) * 100}%`;
    el.style.height = `${(rect.h / sh) * 100}%`;
    const parts = [];
    if (rect.rot) parts.push(`rotate(${rect.rot.toFixed(2)}deg)`);
    if (rect.flipH) parts.push('scaleX(-1)');
    if (rect.flipV) parts.push('scaleY(-1)');
    if (parts.length) {
      el.style.transform = parts.join(' ');
      el.style.transformOrigin = 'center center';
    }
  }

  function applyBorderStyle(el, line, scale = 1) {
    if (!line || line.width <= 0) return;
    const style = line.dash === 'dash' || line.dash === 'lgDash' ? 'dashed' : (line.dash === 'sysDot' || line.dash === 'dot' ? 'dotted' : 'solid');
    el.style.border = `${Math.max(0.75, line.width * scale)}px ${style} ${line.color}`;
  }

  function buildTextDom(textObj, scale) {
    const wrap = document.createElement('div');
    wrap.className = 'pptx-textbox';
    wrap.style.position = 'absolute';
    wrap.style.inset = '0';
    wrap.style.display = 'flex';
    wrap.style.flexDirection = 'column';
    wrap.style.justifyContent = textObj.vAlign === 'bottom' ? 'flex-end' : (textObj.vAlign === 'center' ? 'center' : 'flex-start');
    wrap.style.padding = `${textObj.padding.t * scale}px ${textObj.padding.r * scale}px ${textObj.padding.b * scale}px ${textObj.padding.l * scale}px`;
    wrap.style.overflow = 'visible';
    wrap.style.wordBreak = 'break-word';
    wrap.style.whiteSpace = textObj.wrap ? 'pre-wrap' : 'pre';
    wrap.style.pointerEvents = 'none';

    for (const p of textObj.paragraphs) {
      const pEl = document.createElement('div');
      pEl.style.textAlign = p.align;
      pEl.style.lineHeight = String(p.lineHeight);
      if (p.spaceBefore > 0) pEl.style.marginTop = `${p.spaceBefore * scale}px`;
      if (p.spaceAfter > 0) pEl.style.marginBottom = `${p.spaceAfter * scale}px`;
      if (p.marginLeft > 0) pEl.style.paddingLeft = `${p.marginLeft * scale}px`;
      else if (p.lvl > 0) pEl.style.paddingLeft = `${p.lvl * 18 * scale}px`;

      if (!p.runs.length) {
        pEl.style.height = `${p.emptySizePx * scale * p.lineHeight * 0.55}px`;
      } else {
        if (p.bullet) {
          const bSpan = document.createElement('span');
          const first = p.runs[0];
          bSpan.textContent = `${p.bullet} `;
          bSpan.style.fontSize = `${(first.fontSize || 18) * scale}px`;
          bSpan.style.color = first.color || '#1f2328';
          pEl.appendChild(bSpan);
        }
        for (const r of p.runs) {
          if (r.isBreak) {
            pEl.appendChild(document.createElement('br'));
            continue;
          }
          const span = document.createElement('span');
          span.textContent = r.text;
          span.style.fontSize = `${Math.max(6, r.fontSize * scale)}px`;
          span.style.fontFamily = fontStack(r.font);
          span.style.color = r.color || '#1f2328';
          if (r.bold) span.style.fontWeight = '700';
          if (r.italic) span.style.fontStyle = 'italic';
          const deco = [];
          if (r.underline) deco.push('underline');
          if (r.strike) deco.push('line-through');
          if (deco.length) span.style.textDecoration = deco.join(' ');
          pEl.appendChild(span);
        }
      }
      wrap.appendChild(pEl);
    }
    return wrap;
  }

  function applyEntranceAnim(el, anim, staggerIdx, playAnimations) {
    if (!anim || !playAnimations) return;
    el.classList.add('pptx-anim-item', `pptx-anim-${anim.kind}`);
    const staggerMs = anim.delayMs || (staggerIdx * 180);
    el.style.animationDuration = `${anim.durMs}ms`;
    el.style.animationDelay = `${staggerMs}ms`;
  }

  function renderSlideDom(slide, container, opts = {}) {
    if (!container) return { videos: [], audios: [], mediaEls: [] };
    const {
      playAnimations = true,
      playTransition = true,
      interactiveMedia = true,
      mutedDefault = false,
      onMediaEvent = null
    } = opts;

    container.innerHTML = '';
    if (!slide) return { videos: [], audios: [], mediaEls: [] };

    const rectW = Math.max(1, container.clientWidth || slide.width);
    const rectH = Math.max(1, container.clientHeight || slide.height);
    const scale = Math.min(rectW / slide.width, rectH / slide.height);

    const sheet = document.createElement('div');
    sheet.className = 'pptx-sheet';
    sheet.style.position = 'relative';
    sheet.style.width = '100%';
    sheet.style.height = '100%';
    sheet.style.overflow = 'hidden';
    sheet.style.background = '#ffffff';
    Object.assign(sheet.style, fillToCss(slide.bg));

    if (playTransition && slide.transition && slide.transition.type !== 'none') {
      const tType = slide.transition.type;
      const tDir = slide.transition.dir || 'r';
      sheet.classList.add('pptx-trans', `pptx-trans-${tType}`, `pptx-dir-${tDir}`);
      sheet.style.animationDuration = `${slide.transition.durMs || 360}ms`;
    }

    const videos = [];
    const audios = [];
    let animCounter = 0;

    for (const item of slide.items) {
      if (item.kind === 'line') {
        const el = document.createElement('div');
        applyRectStyle(el, item.rect, slide.width, slide.height);
        const isVert = item.rect.w < item.rect.h;
        if (item.line) {
          if (isVert) el.style.borderLeft = `${Math.max(1, item.line.width * scale)}px solid ${item.line.color}`;
          else el.style.borderTop = `${Math.max(1, item.line.width * scale)}px solid ${item.line.color}`;
        }
        el.style.pointerEvents = 'none';
        if (item.anim) applyEntranceAnim(el, item.anim, animCounter++, playAnimations);
        sheet.appendChild(el);
        continue;
      }

      if (item.kind === 'shape') {
        const el = document.createElement('div');
        el.className = 'pptx-shape';
        applyRectStyle(el, item.rect, slide.width, slide.height);
        el.style.boxSizing = 'border-box';
        el.style.pointerEvents = 'none';

        const isPolyClip = item.shapeType === 'triangle' || item.shapeType === 'rtTriangle' || item.shapeType === 'diamond' || item.shapeType === 'rightArrow' || item.shapeType === 'leftArrow' || item.shapeType === 'upArrow' || item.shapeType === 'downArrow';
        if (isPolyClip) {
          const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
          svg.setAttribute('viewBox', '0 0 100 100');
          svg.setAttribute('preserveAspectRatio', 'none');
          svg.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;';
          const poly = document.createElementNS('http://www.w3.org/2000/svg', 'polygon');
          const ptsMap = {
            triangle: '50,0 100,100 0,100',
            rtTriangle: '0,0 100,100 0,100',
            diamond: '50,0 100,50 50,100 0,50',
            rightArrow: '0,25 65,25 65,0 100,50 65,100 65,75 0,75',
            leftArrow: '100,25 35,25 35,0 0,50 35,100 35,75 100,75',
            upArrow: '25,100 25,35 0,35 50,0 100,35 75,35 75,100',
            downArrow: '25,0 25,65 0,65 50,100 100,65 75,65 75,0'
          };
          poly.setAttribute('points', ptsMap[item.shapeType] || '0,0 100,0 100,100 0,100');
          poly.setAttribute('fill', item.fill && item.fill.type === 'solid' ? item.fill.color : (item.fill && item.fill.stops ? item.fill.stops[0].color : 'none'));
          if (item.line) {
            poly.setAttribute('stroke', item.line.color);
            poly.setAttribute('stroke-width', String(Math.max(1, item.line.width)));
          }
          svg.appendChild(poly);
          el.appendChild(svg);
        } else {
          if (item.fill) Object.assign(el.style, fillToCss(item.fill));
          applyBorderStyle(el, item.line, scale);
          if (item.shapeType === 'ellipse' || item.shapeType === 'oval') {
            el.style.borderRadius = '50%';
          } else if (item.shapeType === 'roundRect' || item.shapeType === 'round1Rect' || item.shapeType === 'round2SameRect') {
            const r = Math.min(item.rect.w, item.rect.h) * (item.radiusRatio || 0.16) * scale;
            el.style.borderRadius = `${r.toFixed(1)}px`;
          }
        }

        if (item.text) el.appendChild(buildTextDom(item.text, scale));
        if (item.anim) applyEntranceAnim(el, item.anim, animCounter++, playAnimations);
        sheet.appendChild(el);
        continue;
      }

      if (item.kind === 'image') {
        const box = document.createElement('div');
        applyRectStyle(box, item.rect, slide.width, slide.height);
        box.style.overflow = 'hidden';
        box.style.pointerEvents = 'none';
        if (item.alpha < 0.999) box.style.opacity = String(item.alpha);

        const img = document.createElement('img');
        img.src = item.src;
        img.alt = item.name || '';
        img.draggable = false;
        img.style.display = 'block';
        if (item.crop && (item.crop.l || item.crop.t || item.crop.r || item.crop.b)) {
          const visW = Math.max(0.05, 1 - item.crop.l - item.crop.r);
          const visH = Math.max(0.05, 1 - item.crop.t - item.crop.b);
          img.style.position = 'absolute';
          img.style.width = `${(1 / visW) * 100}%`;
          img.style.height = `${(1 / visH) * 100}%`;
          img.style.left = `${(-item.crop.l / visW) * 100}%`;
          img.style.top = `${(-item.crop.t / visH) * 100}%`;
        } else {
          img.style.width = '100%';
          img.style.height = '100%';
          img.style.objectFit = 'fill';
        }
        box.appendChild(img);
        if (item.anim) applyEntranceAnim(box, item.anim, animCounter++, playAnimations);
        sheet.appendChild(box);
        continue;
      }

      if (item.kind === 'video') {
        const box = document.createElement('div');
        box.className = 'pptx-media-box pptx-video-box';
        applyRectStyle(box, item.rect, slide.width, slide.height);
        box.style.background = '#000';
        box.style.overflow = 'hidden';
        box.style.pointerEvents = interactiveMedia ? 'auto' : 'none';
        if (item.alpha < 0.999) box.style.opacity = String(item.alpha);

        const video = document.createElement('video');
        video.className = 'pptx-video';
        video.src = item.src;
        if (item.poster) video.poster = item.poster;
        video.controls = Boolean(interactiveMedia);
        video.playsInline = true;
        video.preload = 'metadata';
        video.loop = Boolean(item.loop);
        video.muted = Boolean(mutedDefault);
        video.dataset.mediaId = item.id || String(videos.length);
        video.style.width = '100%';
        video.style.height = '100%';
        video.style.objectFit = 'contain';
        video.style.display = 'block';

        const fallback = document.createElement('div');
        fallback.className = 'pptx-media-fallback hidden';
        fallback.textContent = `ไม่สามารถเล่นวิดีโอรูปแบบนี้ในเบราว์เซอร์ได้ (${item.name || item.ext})`;
        video.addEventListener('error', () => {
          fallback.classList.remove('hidden');
        });

        if (typeof onMediaEvent === 'function') {
          video.addEventListener('play', () => onMediaEvent('play', video));
          video.addEventListener('pause', () => onMediaEvent('pause', video));
          video.addEventListener('volumechange', () => onMediaEvent('volume', video));
          video.addEventListener('seeked', () => onMediaEvent('seek', video));
        }

        box.appendChild(video);
        box.appendChild(fallback);
        if (item.anim) applyEntranceAnim(box, item.anim, animCounter++, playAnimations);
        sheet.appendChild(box);
        videos.push(video);
        continue;
      }

      if (item.kind === 'audio') {
        const box = document.createElement('div');
        box.className = 'pptx-media-box pptx-audio-box';
        applyRectStyle(box, item.rect, slide.width, slide.height);
        box.style.minWidth = '140px';
        box.style.minHeight = '40px';
        box.style.pointerEvents = interactiveMedia ? 'auto' : 'none';
        if (item.poster) {
          const img = document.createElement('img');
          img.src = item.poster;
          img.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;object-fit:contain;opacity:0.8;pointer-events:none;';
          box.appendChild(img);
        }
        const audio = document.createElement('audio');
        audio.src = item.src;
        audio.controls = Boolean(interactiveMedia);
        audio.preload = 'metadata';
        audio.loop = Boolean(item.loop);
        audio.dataset.mediaId = item.id || String(audios.length);
        audio.style.cssText = 'position:relative;width:100%;z-index:2;';
        if (typeof onMediaEvent === 'function') {
          audio.addEventListener('play', () => onMediaEvent('play', audio));
          audio.addEventListener('pause', () => onMediaEvent('pause', audio));
        }
        box.appendChild(audio);
        sheet.appendChild(box);
        audios.push(audio);
        continue;
      }

      if (item.kind === 'table') {
        const box = document.createElement('div');
        applyRectStyle(box, item.rect, slide.width, slide.height);
        box.style.overflow = 'hidden';
        box.style.pointerEvents = 'none';

        const table = document.createElement('table');
        table.style.width = '100%';
        table.style.height = '100%';
        table.style.borderCollapse = 'collapse';
        table.style.tableLayout = 'fixed';

        if (item.colPcts.length) {
          const cg = document.createElement('colgroup');
          item.colPcts.forEach((pct) => {
            const col = document.createElement('col');
            col.style.width = `${pct.toFixed(2)}%`;
            cg.appendChild(col);
          });
          table.appendChild(cg);
        }

        const tbody = document.createElement('tbody');
        for (const r of item.rows) {
          const tr = document.createElement('tr');
          tr.style.height = `${r.height * scale}px`;
          for (const c of r.cells) {
            if (c.merged) continue;
            const td = document.createElement('td');
            if (c.colSpan > 1) td.colSpan = c.colSpan;
            if (c.rowSpan > 1) td.rowSpan = c.rowSpan;
            td.style.border = `${Math.max(0.75, scale)}px solid ${c.borderColor}`;
            td.style.verticalAlign = c.vAlign;
            td.style.position = 'relative';
            td.style.padding = `${3 * scale}px ${5 * scale}px`;
            if (c.fill) Object.assign(td.style, fillToCss(c.fill));
            if (c.text) {
              const tDom = buildTextDom(c.text, scale);
              tDom.style.position = 'relative';
              tDom.style.inset = 'auto';
              tDom.style.padding = '0';
              td.appendChild(tDom);
            }
            tr.appendChild(td);
          }
          tbody.appendChild(tr);
        }
        table.appendChild(tbody);
        box.appendChild(table);
        if (item.anim) applyEntranceAnim(box, item.anim, animCounter++, playAnimations);
        sheet.appendChild(box);
      }
    }

    container.appendChild(sheet);
    return { videos, audios, mediaEls: [...videos, ...audios], sheet };
  }

  // ---------------- Canvas Snapshot Renderer (for Thumbs, Next Preview & Remote JPEG) ----------------
  function drawFillCanvas(ctx, fill, x, y, w, h) {
    if (!fill) return;
    if (fill.type === 'solid') {
      ctx.fillStyle = fill.color;
      ctx.fillRect(x, y, w, h);
    } else if (fill.type === 'linear') {
      const rad = ((fill.angle - 90) * Math.PI) / 180;
      const cx = x + w / 2, cy = y + h / 2;
      const r = Math.hypot(w, h) / 2;
      const grad = ctx.createLinearGradient(cx - Math.cos(rad) * r, cy - Math.sin(rad) * r, cx + Math.cos(rad) * r, cy + Math.sin(rad) * r);
      fill.stops.forEach((s) => grad.addColorStop(s.pos, s.color));
      ctx.fillStyle = grad;
      ctx.fillRect(x, y, w, h);
    } else if (fill.type === 'radial') {
      const grad = ctx.createRadialGradient(x + w / 2, y + h / 2, 1, x + w / 2, y + h / 2, Math.max(w, h) * 0.65);
      fill.stops.forEach((s) => grad.addColorStop(s.pos, s.color));
      ctx.fillStyle = grad;
      ctx.fillRect(x, y, w, h);
    } else if (fill.type === 'image' && fill.img) {
      try {
        ctx.save();
        ctx.globalAlpha = fill.alpha ?? 1;
        ctx.drawImage(fill.img, x, y, w, h);
        ctx.restore();
      } catch (_) {}
    }
  }

  function traceShapePathCanvas(ctx, item, x, y, w, h) {
    ctx.beginPath();
    if (item.shapeType === 'ellipse' || item.shapeType === 'oval') {
      ctx.ellipse(x + w / 2, y + h / 2, Math.max(0.5, w / 2), Math.max(0.5, h / 2), 0, 0, Math.PI * 2);
    } else if (item.shapeType === 'roundRect' || item.shapeType === 'round1Rect') {
      const r = Math.min(w, h) * (item.radiusRatio || 0.16);
      if (ctx.roundRect) ctx.roundRect(x, y, w, h, r);
      else ctx.rect(x, y, w, h);
    } else if (item.shapeType === 'triangle') {
      ctx.moveTo(x + w / 2, y); ctx.lineTo(x + w, y + h); ctx.lineTo(x, y + h); ctx.closePath();
    } else if (item.shapeType === 'diamond') {
      ctx.moveTo(x + w / 2, y); ctx.lineTo(x + w, y + h / 2); ctx.lineTo(x + w / 2, y + h); ctx.lineTo(x, y + h / 2); ctx.closePath();
    } else {
      ctx.rect(x, y, w, h);
    }
  }

  function drawTextCanvas(ctx, textObj, x, y, w, h, scale) {
    const padL = textObj.padding.l * scale;
    const padR = textObj.padding.r * scale;
    const padT = textObj.padding.t * scale;
    const padB = textObj.padding.b * scale;
    const maxW = Math.max(8, w - padL - padR);

    // Measure wrapped lines
    const lines = [];
    for (const p of textObj.paragraphs) {
      if (!p.runs.length) {
        lines.push({ align: p.align, height: p.emptySizePx * scale * p.lineHeight * 0.5, segs: [], spaceBefore: p.spaceBefore * scale, spaceAfter: p.spaceAfter * scale, indent: 0 });
        continue;
      }
      const indent = (p.marginLeft || p.lvl * 18) * scale;
      const avail = Math.max(8, maxW - indent);
      const rawSegs = [];
      if (p.bullet) {
        const f = p.runs[0];
        rawSegs.push({ text: `${p.bullet} `, fontSize: f.fontSize * scale, bold: false, italic: false, font: f.font, color: f.color });
      }
      for (const r of p.runs) {
        if (r.isBreak) { rawSegs.push({ isBreak: true }); continue; }
        rawSegs.push({ text: r.text, fontSize: Math.max(4, r.fontSize * scale), bold: r.bold, italic: r.italic, font: r.font, color: r.color });
      }

      let curLine = [];
      let curW = 0;
      let maxH = 6;
      const flush = (isFirst) => {
        lines.push({
          align: p.align,
          height: maxH * p.lineHeight,
          segs: curLine,
          spaceBefore: isFirst ? p.spaceBefore * scale : 0,
          spaceAfter: 0,
          indent
        });
        curLine = [];
        curW = 0;
        maxH = 6;
      };
      let firstLine = true;
      for (const seg of rawSegs) {
        if (seg.isBreak) { flush(firstLine); firstLine = false; continue; }
        ctx.font = `${seg.italic ? 'italic ' : ''}${seg.bold ? '700 ' : '400 '}${seg.fontSize}px ${fontStack(seg.font)}`;
        // Character/token wrap that works nicely for both Thai and English
        const tokens = seg.text.match(/\S+\s*|\s+/g) || [seg.text];
        for (const tok of tokens) {
          const tw = ctx.measureText(tok).width;
          if (curW > 0 && curW + tw > avail && tok.trim().length > 0) {
            flush(firstLine);
            firstLine = false;
          }
          if (tw > avail && tok.length > 4) {
            // Hard break long Thai words / URLs
            for (const ch of tok) {
              const cw = ctx.measureText(ch).width;
              if (curW > 0 && curW + cw > avail) { flush(firstLine); firstLine = false; }
              curLine.push({ ...seg, text: ch, w: cw });
              curW += cw;
              maxH = Math.max(maxH, seg.fontSize);
            }
          } else {
            curLine.push({ ...seg, text: tok, w: tw });
            curW += tw;
            maxH = Math.max(maxH, seg.fontSize);
          }
        }
      }
      if (curLine.length) flush(firstLine);
      if (lines.length) lines[lines.length - 1].spaceAfter = p.spaceAfter * scale;
    }

    const totalH = lines.reduce((sum, l) => sum + l.spaceBefore + l.height + l.spaceAfter, 0);
    let cy = y + padT;
    if (textObj.vAlign === 'center') cy = y + padT + (h - padT - padB - totalH) / 2;
    else if (textObj.vAlign === 'bottom') cy = y + h - padB - totalH;

    ctx.textBaseline = 'middle';
    for (const l of lines) {
      cy += l.spaceBefore;
      const lw = l.segs.reduce((s, g) => s + g.w, 0);
      let cx = x + padL + l.indent;
      if (l.align === 'center') cx = x + padL + l.indent + (maxW - l.indent - lw) / 2;
      else if (l.align === 'right') cx = x + w - padR - lw;
      const midY = cy + l.height / 2;
      for (const g of l.segs) {
        ctx.font = `${g.italic ? 'italic ' : ''}${g.bold ? '700 ' : '400 '}${g.fontSize}px ${fontStack(g.font)}`;
        ctx.fillStyle = g.color || '#1f2328';
        ctx.fillText(g.text, cx, midY);
        cx += g.w;
      }
      cy += l.height + l.spaceAfter;
    }
  }

  function renderSlideToCanvas(slide, canvas, targetW, targetH, bgSurround = '#dfe2e6') {
    if (!canvas) return;
    const w = Math.max(1, Math.round(targetW));
    const h = Math.max(1, Math.round(targetH));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    const ctx = canvas.getContext('2d', { alpha: false });
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = bgSurround;
    ctx.fillRect(0, 0, w, h);
    if (!slide) return;

    const scale = Math.min(w / slide.width, h / slide.height);
    const drawW = slide.width * scale;
    const drawH = slide.height * scale;
    const ox = (w - drawW) / 2;
    const oy = (h - drawH) / 2;

    ctx.save();
    ctx.beginPath();
    ctx.rect(ox, oy, drawW, drawH);
    ctx.clip();

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(ox, oy, drawW, drawH);
    drawFillCanvas(ctx, slide.bg, ox, oy, drawW, drawH);

    for (const item of slide.items) {
      const ix = ox + item.rect.x * scale;
      const iy = oy + item.rect.y * scale;
      const iw = item.rect.w * scale;
      const ih = item.rect.h * scale;

      ctx.save();
      if (item.rect.rot || item.rect.flipH || item.rect.flipV) {
        ctx.translate(ix + iw / 2, iy + ih / 2);
        if (item.rect.rot) ctx.rotate((item.rect.rot * Math.PI) / 180);
        if (item.rect.flipH || item.rect.flipV) ctx.scale(item.rect.flipH ? -1 : 1, item.rect.flipV ? -1 : 1);
        ctx.translate(-(ix + iw / 2), -(iy + ih / 2));
      }

      if (item.kind === 'line') {
        if (item.line) {
          ctx.strokeStyle = item.line.color;
          ctx.lineWidth = Math.max(0.75, item.line.width * scale);
          ctx.beginPath();
          if (iw < ih) { ctx.moveTo(ix, iy); ctx.lineTo(ix, iy + ih); }
          else { ctx.moveTo(ix, iy); ctx.lineTo(ix + iw, iy); }
          ctx.stroke();
        }
      } else if (item.kind === 'shape') {
        traceShapePathCanvas(ctx, item, ix, iy, iw, ih);
        if (item.fill) {
          ctx.save();
          ctx.clip();
          drawFillCanvas(ctx, item.fill, ix, iy, iw, ih);
          ctx.restore();
        }
        if (item.line) {
          traceShapePathCanvas(ctx, item, ix, iy, iw, ih);
          ctx.strokeStyle = item.line.color;
          ctx.lineWidth = Math.max(0.75, item.line.width * scale);
          ctx.stroke();
        }
        if (item.text) drawTextCanvas(ctx, item.text, ix, iy, iw, ih, scale);
      } else if (item.kind === 'image' && item.img) {
        try {
          ctx.globalAlpha = item.alpha ?? 1;
          if (item.crop && (item.crop.l || item.crop.t || item.crop.r || item.crop.b)) {
            const nw = item.img.naturalWidth || 1;
            const nh = item.img.naturalHeight || 1;
            const sx = nw * item.crop.l;
            const sy = nh * item.crop.t;
            const sw = Math.max(1, nw * (1 - item.crop.l - item.crop.r));
            const sh = Math.max(1, nh * (1 - item.crop.t - item.crop.b));
            ctx.drawImage(item.img, sx, sy, sw, sh, ix, iy, iw, ih);
          } else {
            ctx.drawImage(item.img, ix, iy, iw, ih);
          }
          if (item.isAnimated && Math.min(iw, ih) >= 40) {
            // Subtle GIF pill indicator on canvas preview
            ctx.globalAlpha = 0.82;
            const bw = Math.max(20, 28 * scale), bh = Math.max(12, 16 * scale);
            ctx.fillStyle = 'rgba(24,24,27,0.75)';
            ctx.fillRect(ix + 4, iy + 4, bw, bh);
            ctx.fillStyle = '#fff';
            ctx.font = `700 ${Math.max(7, Math.round(9 * scale))}px sans-serif`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText('GIF', ix + 4 + bw / 2, iy + 4 + bh / 2);
            ctx.textAlign = 'left';
          }
        } catch (_) {}
      } else if (item.kind === 'video') {
        ctx.fillStyle = '#181a1f';
        ctx.fillRect(ix, iy, iw, ih);
        if (item.posterImg) {
          try { ctx.drawImage(item.posterImg, ix, iy, iw, ih); } catch (_) {}
        }
        // Subtle play icon overlay
        const pr = Math.max(8, Math.min(iw, ih) * 0.16);
        ctx.fillStyle = 'rgba(24, 24, 27, 0.72)';
        ctx.beginPath();
        ctx.arc(ix + iw / 2, iy + ih / 2, pr, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.moveTo(ix + iw / 2 - pr * 0.3, iy + ih / 2 - pr * 0.44);
        ctx.lineTo(ix + iw / 2 + pr * 0.48, iy + ih / 2);
        ctx.lineTo(ix + iw / 2 - pr * 0.3, iy + ih / 2 + pr * 0.44);
        ctx.closePath();
        ctx.fill();
      } else if (item.kind === 'audio') {
        ctx.fillStyle = '#272b33';
        ctx.fillRect(ix, iy, Math.max(iw, 24), Math.max(ih, 16));
      } else if (item.kind === 'table') {
        const totalPct = item.colPcts.reduce((a, b) => a + b, 0) || 100;
        const totalRowH = item.rows.reduce((a, r) => a + r.height, 0) || 1;
        let ry = iy;
        for (const r of item.rows) {
          const rh = (r.height / totalRowH) * ih;
          let colIdx = 0;
          let rx = ix;
          for (const c of r.cells) {
            if (c.merged) continue;
            const spanPct = item.colPcts.slice(colIdx, colIdx + c.colSpan).reduce((a, b) => a + b, 0);
            const cw = (spanPct / totalPct) * iw;
            if (c.fill) drawFillCanvas(ctx, c.fill, rx, ry, cw, rh);
            ctx.strokeStyle = c.borderColor;
            ctx.lineWidth = Math.max(0.5, scale);
            ctx.strokeRect(rx, ry, cw, rh);
            if (c.text) drawTextCanvas(ctx, c.text, rx, ry, cw, rh, scale);
            rx += cw;
            colIdx += c.colSpan;
          }
          ry += rh;
        }
      }
      ctx.restore();
    }

    ctx.restore();
  }

  global.SlideDeckPptx = {
    loadPptx,
    renderSlideDom,
    renderSlideToCanvas
  };
})(window);
