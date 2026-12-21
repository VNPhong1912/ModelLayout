// ==========================================================================
// Isolated 2D Blueprint Underlay Floor Overlay Engine
// Hỗ trợ ảnh nền (PNG / Ctrl+V + bộ lọc CAD nền tối), bản vẽ DXF vector 1 draw call,
// hiệu chuẩn tỷ lệ 2 điểm 1:1, bắt điểm nền 2D và quản lý tài nguyên GPU không rò rỉ VRAM.
// Module độc lập: không truy cập simEngine, pickables hoặc global store.
// ==========================================================================

import { parseDxfDocument } from '../import/dxfReader.js';

const MM_TO_M = 0.001;
const DEG_TO_RAD = Math.PI / 180;
const MAX_DXF_SEGMENTS = 60000;
const MAX_DXF_INSERT_DEPTH = 6;
const MAX_DXF_ARRAY_DIM = 200;
const MAX_SNAP_POINTS = 4000;
const SNAP_BUCKET_MM = 25;
const CLUTTER_LAYER_RE = /^(dim|dims|dimension|defpoints|text|hatch|frame|title|border)/i;

const UNIT_OVERRIDE_TO_MM = {
  mm: 1,
  cm: 10,
  m: 1000,
  inch: 25.4,
  in: 25.4,
  ft: 304.8
};

function _round1(val) {
  return Math.round(val * 10) / 10;
}

function _mulAffine2D(M, N) {
  return [
    M[0] * N[0] + M[1] * N[3],
    M[0] * N[1] + M[1] * N[4],
    M[0] * N[2] + M[1] * N[5] + M[2],
    M[3] * N[0] + M[4] * N[3],
    M[3] * N[1] + M[4] * N[4],
    M[3] * N[2] + M[4] * N[5] + M[5]
  ];
}

function _applyAffine2D(M, x, y) {
  return [
    M[0] * x + M[1] * y + M[2],
    M[3] * x + M[4] * y + M[5]
  ];
}

function _bulgeArcPoints(p1, p2, bulge, maxQuarterSegs = 6) {
  if (!bulge || Math.abs(bulge) < 1e-5) return [p2];
  const theta = 4 * Math.atan(bulge);
  const dx = p2[0] - p1[0];
  const dy = p2[1] - p1[1];
  const chord = Math.hypot(dx, dy);
  if (chord < 1e-6) return [p2];

  const halfSin = Math.sin(Math.abs(theta) * 0.5);
  if (halfSin < 1e-6) return [p2];
  const radius = chord / (2 * halfSin);
  const midX = (p1[0] + p2[0]) * 0.5;
  const midY = (p1[1] + p2[1]) * 0.5;
  const h = Math.sqrt(Math.max(0, radius * radius - (chord * 0.5) ** 2));
  const sign = (bulge > 0 ? 1 : -1) * (Math.abs(theta) > Math.PI ? -1 : 1);
  const nx = (-dy / chord) * sign;
  const ny = (dx / chord) * sign;
  const cx = midX + nx * h;
  const cy = midY + ny * h;

  const a0 = Math.atan2(p1[1] - cy, p1[0] - cx);
  const steps = Math.max(2, Math.min(24, Math.ceil((Math.abs(theta) / (Math.PI * 0.5)) * maxQuarterSegs)));
  const pts = [];
  for (let i = 1; i <= steps; i++) {
    const a = a0 + (theta * i) / steps;
    pts.push([cx + Math.cos(a) * radius, cy + Math.sin(a) * radius]);
  }
  return pts;
}

function _loadImageSource(imgOrBlobOrUrl) {
  return new Promise((resolve, reject) => {
    if (!imgOrBlobOrUrl) {
      reject(new Error('Empty blueprint image source'));
      return;
    }

    if (typeof HTMLImageElement !== 'undefined' && imgOrBlobOrUrl instanceof HTMLImageElement) {
      if (imgOrBlobOrUrl.complete && (imgOrBlobOrUrl.naturalWidth > 0 || imgOrBlobOrUrl.width > 0)) {
        resolve({ img: imgOrBlobOrUrl, revokeUrl: null });
        return;
      }
      const onLoad = () => {
        imgOrBlobOrUrl.removeEventListener('load', onLoad);
        imgOrBlobOrUrl.removeEventListener('error', onErr);
        resolve({ img: imgOrBlobOrUrl, revokeUrl: null });
      };
      const onErr = () => {
        imgOrBlobOrUrl.removeEventListener('load', onLoad);
        imgOrBlobOrUrl.removeEventListener('error', onErr);
        reject(new Error('Failed to load HTMLImageElement'));
      };
      imgOrBlobOrUrl.addEventListener('load', onLoad);
      imgOrBlobOrUrl.addEventListener('error', onErr);
      return;
    }

    if (typeof Blob !== 'undefined' && imgOrBlobOrUrl instanceof Blob) {
      if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
        const objectUrl = URL.createObjectURL(imgOrBlobOrUrl);
        const img = new Image();
        img.onload = () => resolve({ img, revokeUrl: objectUrl });
        img.onerror = () => {
          try { URL.revokeObjectURL(objectUrl); } catch (_) {}
          reject(new Error('Failed to decode blueprint image blob'));
        };
        img.src = objectUrl;
        return;
      }
      if (typeof FileReader !== 'undefined') {
        const reader = new FileReader();
        reader.onload = () => {
          const img = new Image();
          img.onload = () => resolve({ img, revokeUrl: null });
          img.onerror = () => reject(new Error('Failed to decode blueprint image data'));
          img.src = String(reader.result || '');
        };
        reader.onerror = () => reject(new Error('Failed to read blueprint image blob'));
        reader.readAsDataURL(imgOrBlobOrUrl);
        return;
      }
    }

    if (typeof imgOrBlobOrUrl === 'string') {
      const src = imgOrBlobOrUrl.trim();
      if (!src) {
        reject(new Error('Empty blueprint image URL'));
        return;
      }
      const img = new Image();
      if (/^https?:/i.test(src)) {
        img.crossOrigin = 'anonymous';
      }
      img.onload = () => resolve({ img, revokeUrl: null });
      img.onerror = () => reject(new Error('Failed to load blueprint image URL'));
      img.src = src;
      return;
    }

    reject(new Error('Unsupported blueprint image input type'));
  });
}

/**
 * Chuẩn hóa, thu gọn kích thước tối đa và áp bộ lọc tách nền / đảo màu nền tối CAD
 * cho ảnh bản vẽ 2D trên offscreen 2D canvas.
 */
export async function processBlueprintImage(imgOrBlobOrUrl, opts = {}) {
  const maxDim = Math.max(256, Math.min(8192, Number(opts.maxDim) || 3072));
  const invertCadDark = Boolean(opts.invertCadDark);
  const knockoutBg = Boolean(opts.knockoutBg);

  if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
    const fallbackUrl = typeof imgOrBlobOrUrl === 'string'
      ? imgOrBlobOrUrl
      : (typeof imgOrBlobOrUrl?.src === 'string' ? imgOrBlobOrUrl.src : '');
    const fallbackW = Math.max(0, Number(imgOrBlobOrUrl?.naturalWidth || imgOrBlobOrUrl?.width || opts.imgW) || 0);
    const fallbackH = Math.max(0, Number(imgOrBlobOrUrl?.naturalHeight || imgOrBlobOrUrl?.height || opts.imgH) || 0);
    return {
      rawDataUrl: fallbackUrl,
      processedDataUrl: fallbackUrl,
      imgW: fallbackW,
      imgH: fallbackH
    };
  }

  let loaded;
  try {
    loaded = await _loadImageSource(imgOrBlobOrUrl);
  } catch (err) {
    throw err;
  }

  const { img, revokeUrl } = loaded;
  const canvas = document.createElement('canvas');
  try {
    const srcW = Math.max(1, img.naturalWidth || img.width || 0);
    const srcH = Math.max(1, img.naturalHeight || img.height || 0);
    const maxSide = Math.max(srcW, srcH);
    const scale = maxSide > maxDim ? maxDim / maxSide : 1;
    const imgW = Math.max(1, Math.round(srcW * scale));
    const imgH = Math.max(1, Math.round(srcH * scale));

    canvas.width = imgW;
    canvas.height = imgH;
    const ctx = canvas.getContext('2d', { willReadFrequently: invertCadDark || knockoutBg });
    if (!ctx) {
      const fallbackUrl = typeof imgOrBlobOrUrl === 'string' ? imgOrBlobOrUrl : '';
      return { rawDataUrl: fallbackUrl, processedDataUrl: fallbackUrl, imgW, imgH };
    }

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.clearRect(0, 0, imgW, imgH);
    ctx.drawImage(img, 0, 0, imgW, imgH);

    const rawMime = typeof opts.rawMimeType === 'string' && opts.rawMimeType ? opts.rawMimeType : 'image/png';
    const rawDataUrl = canvas.toDataURL(rawMime, opts.rawQuality);

    if (!invertCadDark && !knockoutBg) {
      return {
        rawDataUrl,
        processedDataUrl: rawDataUrl,
        imgW,
        imgH
      };
    }

    const imageData = ctx.getImageData(0, 0, imgW, imgH);
    const data = imageData.data;
    const len = data.length;

    if (invertCadDark) {
      for (let i = 0; i < len; i += 4) {
        if (data[i + 3] === 0) continue;
        const r = 255 - data[i];
        const g = 255 - data[i + 1];
        const b = 255 - data[i + 2];
        const invLum = 0.299 * r + 0.587 * g + 0.114 * b;
        if (invLum > 228) {
          if (knockoutBg) {
            data[i + 3] = 0;
          } else {
            data[i] = r;
            data[i + 1] = g;
            data[i + 2] = b;
          }
          continue;
        }
        data[i] = Math.round(r * 0.68);
        data[i + 1] = Math.round(g * 0.68);
        data[i + 2] = Math.round(b * 0.68);
      }
    } else if (knockoutBg) {
      for (let i = 0; i < len; i += 4) {
        if (data[i + 3] === 0) continue;
        const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
        if (lum > 238 || lum < 22) {
          data[i + 3] = 0;
        }
      }
    }

    ctx.putImageData(imageData, 0, 0);
    const processedDataUrl = canvas.toDataURL('image/png');

    return {
      rawDataUrl,
      processedDataUrl,
      imgW,
      imgH
    };
  } finally {
    canvas.width = 0;
    canvas.height = 0;
    if (revokeUrl && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
      try { URL.revokeObjectURL(revokeUrl); } catch (_) {}
    }
  }
}

/**
 * Phân tích nội dung ASCII DXF thành dữ liệu bản vẽ nền 2D gọn nhẹ theo từng layer
 * (đưa tâm về (0, 0), lật trục Y CAD sang hệ mặt bằng nhà xưởng, gom điểm bắt dính 25mm).
 */
export function parseDxfUnderlay(dxfText, unitOverride = 'auto') {
  const doc = parseDxfDocument(String(dxfText || ''));
  let scale = doc.unitScaleMm || 1;
  if (typeof unitOverride === 'number' && Number.isFinite(unitOverride) && unitOverride > 0) {
    scale = unitOverride;
  } else if (typeof unitOverride === 'string') {
    const uKey = unitOverride.trim().toLowerCase();
    if (uKey && uKey !== 'auto' && UNIT_OVERRIDE_TO_MM[uKey] !== undefined) {
      scale = UNIT_OVERRIDE_TO_MM[uKey];
    }
  }

  const rawByLayer = new Map();       // layer -> number[] (raw [rx1, ry1, rx2, ry2, ...] in CAD Y-up mm)
  const primaryVertsByLayer = new Map(); // layer -> number[] (raw [rx, ry, ...] from LINE/POLYLINE corners)
  const secondaryVertsByLayer = new Map(); // layer -> number[] (raw [rx, ry, ...] from CIRCLE/ARC/ELLIPSE)

  let totalSegments = 0;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  const getLayerBuf = (map, layer) => {
    let arr = map.get(layer);
    if (!arr) {
      arr = [];
      map.set(layer, arr);
    }
    return arr;
  };

  const pushSegment = (layer, x1, y1, x2, y2) => {
    if (totalSegments >= MAX_DXF_SEGMENTS) return false;
    if (!Number.isFinite(x1) || !Number.isFinite(y1) || !Number.isFinite(x2) || !Number.isFinite(y2)) {
      return true;
    }
    if (Math.hypot(x2 - x1, y2 - y1) < 0.01) return true;
    const buf = getLayerBuf(rawByLayer, layer);
    buf.push(x1, y1, x2, y2);
    totalSegments++;
    if (x1 < minX) minX = x1;
    if (x1 > maxX) maxX = x1;
    if (y1 < minY) minY = y1;
    if (y1 > maxY) maxY = y1;
    if (x2 < minX) minX = x2;
    if (x2 > maxX) maxX = x2;
    if (y2 < minY) minY = y2;
    if (y2 > maxY) maxY = y2;
    return totalSegments < MAX_DXF_SEGMENTS;
  };

  const pushSnapVert = (map, layer, rx, ry) => {
    if (!Number.isFinite(rx) || !Number.isFinite(ry)) return;
    const buf = getLayerBuf(map, layer);
    if (buf.length < MAX_SNAP_POINTS * 8) {
      buf.push(rx, ry);
    }
  };

  const blocks = doc.blocks || {};

  function walkEntities(entList, M, depth, inheritedLayer) {
    if (!Array.isArray(entList) || depth > MAX_DXF_INSERT_DEPTH || totalSegments >= MAX_DXF_SEGMENTS) return;

    for (let idx = 0; idx < entList.length; idx++) {
      if (totalSegments >= MAX_DXF_SEGMENTS) break;
      const e = entList[idx];
      if (!e || typeof e !== 'object') continue;

      const rawLayer = String(e.layer || '0').trim() || '0';
      const layer = (rawLayer === '0' && inheritedLayer && inheritedLayer !== '0') ? inheritedLayer : rawLayer;

      if (e.type === 'LINE') {
        if (e.x1 === undefined || e.x2 === undefined) continue;
        const p1 = _applyAffine2D(M, Number(e.x1) || 0, Number(e.y1) || 0);
        const p2 = _applyAffine2D(M, Number(e.x2) || 0, Number(e.y2) || 0);
        pushSnapVert(primaryVertsByLayer, layer, p1[0], p1[1]);
        pushSnapVert(primaryVertsByLayer, layer, p2[0], p2[1]);
        pushSegment(layer, p1[0], p1[1], p2[0], p2[1]);
      } else if (e.type === 'LWPOLYLINE' || e.type === 'POLYLINE') {
        const verts = Array.isArray(e.verts) ? e.verts : (Array.isArray(e.vertices) ? e.vertices : null);
        if (!verts || verts.length < 2) continue;

        const vCount = verts.length;
        const rawPts = [[Number(verts[0].x) || 0, Number(verts[0].y) || 0]];
        const firstT = _applyAffine2D(M, rawPts[0][0], rawPts[0][1]);
        pushSnapVert(primaryVertsByLayer, layer, firstT[0], firstT[1]);

        for (let k = 0; k < vCount - 1; k++) {
          const v1 = verts[k];
          const v2 = verts[k + 1];
          const p1 = [Number(v1.x) || 0, Number(v1.y) || 0];
          const p2 = [Number(v2.x) || 0, Number(v2.y) || 0];
          const p2T = _applyAffine2D(M, p2[0], p2[1]);
          pushSnapVert(primaryVertsByLayer, layer, p2T[0], p2T[1]);
          const arcPts = _bulgeArcPoints(p1, p2, Number(v1.bulge) || 0);
          for (let j = 0; j < arcPts.length; j++) {
            rawPts.push(arcPts[j]);
          }
        }

        if (e.closed && vCount >= 2) {
          const vLast = verts[vCount - 1];
          const vFirst = verts[0];
          const pLast = [Number(vLast.x) || 0, Number(vLast.y) || 0];
          const pFirst = [Number(vFirst.x) || 0, Number(vFirst.y) || 0];
          const closePts = _bulgeArcPoints(pLast, pFirst, Number(vLast.bulge) || 0);
          for (let j = 0; j < closePts.length; j++) {
            rawPts.push(closePts[j]);
          }
        }

        let prev = _applyAffine2D(M, rawPts[0][0], rawPts[0][1]);
        for (let k = 1; k < rawPts.length; k++) {
          const cur = _applyAffine2D(M, rawPts[k][0], rawPts[k][1]);
          if (!pushSegment(layer, prev[0], prev[1], cur[0], cur[1])) break;
          prev = cur;
        }
      } else if (e.type === 'CIRCLE' && Number(e.r) > 0) {
        const cx = Number(e.cx) || 0;
        const cy = Number(e.cy) || 0;
        const r = Number(e.r);
        const centerT = _applyAffine2D(M, cx, cy);
        pushSnapVert(primaryVertsByLayer, layer, centerT[0], centerT[1]);

        const steps = 24;
        let prev = _applyAffine2D(M, cx + r, cy);
        pushSnapVert(secondaryVertsByLayer, layer, prev[0], prev[1]);
        for (let s = 1; s <= steps; s++) {
          const a = (s / steps) * Math.PI * 2;
          const cur = _applyAffine2D(M, cx + Math.cos(a) * r, cy + Math.sin(a) * r);
          if (s % 6 === 0 && s < steps) {
            pushSnapVert(secondaryVertsByLayer, layer, cur[0], cur[1]);
          }
          if (!pushSegment(layer, prev[0], prev[1], cur[0], cur[1])) break;
          prev = cur;
        }
      } else if (e.type === 'ARC' && Number(e.r) > 0) {
        const cx = Number(e.cx) || 0;
        const cy = Number(e.cy) || 0;
        const r = Number(e.r);
        const a0 = (Number(e.a0) || 0) * DEG_TO_RAD;
        let a1 = (Number(e.a1) || 0) * DEG_TO_RAD;
        while (a1 <= a0) a1 += Math.PI * 2;
        const span = a1 - a0;
        const steps = Math.max(3, Math.min(24, Math.ceil((span / (Math.PI * 2)) * 24)));

        let prev = _applyAffine2D(M, cx + Math.cos(a0) * r, cy + Math.sin(a0) * r);
        pushSnapVert(primaryVertsByLayer, layer, prev[0], prev[1]);
        for (let s = 1; s <= steps; s++) {
          const a = a0 + (span * s) / steps;
          const cur = _applyAffine2D(M, cx + Math.cos(a) * r, cy + Math.sin(a) * r);
          if (s === steps) {
            pushSnapVert(primaryVertsByLayer, layer, cur[0], cur[1]);
          }
          if (!pushSegment(layer, prev[0], prev[1], cur[0], cur[1])) break;
          prev = cur;
        }
      } else if (e.type === 'ELLIPSE') {
        const cx = Number(e.cx) || 0;
        const cy = Number(e.cy) || 0;
        const mx = Number(e.mx) || 1;
        const my = Number(e.my) || 0;
        const rx = Math.hypot(mx, my);
        if (rx <= 1e-6) continue;
        const ry = rx * (Number(e.ratio) || 1);
        const rot = Math.atan2(my, mx);
        const cr = Math.cos(rot);
        const sr = Math.sin(rot);
        const t0 = e.t0 ?? 0;
        let t1 = e.t1 ?? Math.PI * 2;
        if (t1 <= t0) t1 += Math.PI * 2;
        const steps = 24;
        const evalPt = (t) => {
          const lx = Math.cos(t) * rx;
          const ly = Math.sin(t) * ry;
          return _applyAffine2D(M, cx + lx * cr - ly * sr, cy + lx * sr + ly * cr);
        };
        let prev = evalPt(t0);
        pushSnapVert(secondaryVertsByLayer, layer, prev[0], prev[1]);
        for (let s = 1; s <= steps; s++) {
          const t = t0 + ((t1 - t0) * s) / steps;
          const cur = evalPt(t);
          if (!pushSegment(layer, prev[0], prev[1], cur[0], cur[1])) break;
          prev = cur;
        }
      } else if (e.type === 'INSERT' && e.block && blocks[e.block] && depth < MAX_DXF_INSERT_DEPTH) {
        const blk = blocks[e.block];
        const sx = Number.isFinite(e.sx) ? e.sx : 1;
        const sy = Number.isFinite(e.sy) ? e.sy : 1;
        const rad = (Number(e.rot) || 0) * DEG_TO_RAD;
        const cos = Math.cos(rad);
        const sin = Math.sin(rad);
        const cols = Math.max(1, Math.min(MAX_DXF_ARRAY_DIM, Number(e.cols) || 1));
        const rows = Math.max(1, Math.min(MAX_DXF_ARRAY_DIM, Number(e.rows) || 1));
        const colSp = Number(e.colSp) || 0;
        const rowSp = Number(e.rowSp) || 0;
        const bx = Number(blk.bx) || 0;
        const by = Number(blk.by) || 0;
        const insX = Number(e.x) || 0;
        const insY = Number(e.y) || 0;

        const a = cos * sx;
        const b = -sin * sy;
        const c = sin * sx;
        const d = cos * sy;

        for (let r = 0; r < rows && totalSegments < MAX_DXF_SEGMENTS; r++) {
          for (let col = 0; col < cols && totalSegments < MAX_DXF_SEGMENTS; col++) {
            const ox = insX + col * colSp * cos - r * rowSp * sin;
            const oy = insY + col * colSp * sin + r * rowSp * cos;
            const tx = ox - (a * bx + b * by);
            const ty = oy - (c * bx + d * by);
            const childM = _mulAffine2D(M, [a, b, tx, c, d, ty]);
            walkEntities(blk.entities, childM, depth + 1, layer);
          }
        }
      }
    }
  }

  const rootEntities = Array.isArray(doc.modelEntities) && doc.modelEntities.length > 0
    ? doc.modelEntities
    : (Array.isArray(doc.entities) && doc.entities.length > 0
      ? doc.entities
      : (Object.values(blocks)[0]?.entities || []));

  walkEntities(rootEntities, [scale, 0, 0, 0, scale, 0], 0, '0');

  if (totalSegments === 0 || !Number.isFinite(minX)) {
    return {
      kind: 'dxf',
      widthMm: 1000,
      depthMm: 1000,
      baseWidthMm: 1000,
      baseDepthMm: 1000,
      unitScaleMm: scale,
      totalSegments: 0,
      layers: [],
      segmentsByLayer: {},
      snapPtsLocalMm: []
    };
  }

  const midX = (minX + maxX) * 0.5;
  const midY = (minY + maxY) * 0.5;
  const widthMm = Math.max(1000, Math.round(maxX - minX));
  const depthMm = Math.max(1000, Math.round(maxY - minY));

  const segmentsByLayer = {};
  const layerListRaw = [];
  for (const [layerName, rawSegs] of rawByLayer.entries()) {
    const segCount = Math.floor(rawSegs.length / 4);
    if (segCount === 0) continue;
    const out = new Array(segCount * 4);
    for (let i = 0; i < segCount * 4; i += 4) {
      out[i] = _round1(rawSegs[i] - midX);
      out[i + 1] = _round1(-(rawSegs[i + 1] - midY));
      out[i + 2] = _round1(rawSegs[i + 2] - midX);
      out[i + 3] = _round1(-(rawSegs[i + 3] - midY));
    }
    segmentsByLayer[layerName] = out;
    layerListRaw.push({ name: layerName, count: segCount });
  }

  const hasNonClutter = layerListRaw.some((l) => !CLUTTER_LAYER_RE.test(l.name));
  const layers = layerListRaw
    .map((l) => ({
      name: l.name,
      count: l.count,
      visible: hasNonClutter ? !CLUTTER_LAYER_RE.test(l.name) : true
    }))
    .sort((a, b) => (b.count - a.count) || a.name.localeCompare(b.name));

  // Gom tập đỉnh bắt điểm (khử trùng theo lưới 25mm, tối đa 4000 điểm, ưu tiên layer hiển thị và góc thực)
  const snapPtsLocalMm = [];
  const snapBuckets = new Set();
  const addSnapPoint = (rx, ry) => {
    if (snapPtsLocalMm.length >= MAX_SNAP_POINTS) return false;
    const fx = _round1(rx - midX);
    const fy = _round1(-(ry - midY));
    const bx = Math.round(fx / SNAP_BUCKET_MM);
    const by = Math.round(fy / SNAP_BUCKET_MM);
    const key = `${bx},${by}`;
    if (!snapBuckets.has(key)) {
      snapBuckets.add(key);
      snapPtsLocalMm.push([fx, fy]);
    }
    return snapPtsLocalMm.length < MAX_SNAP_POINTS;
  };

  const visibleLayerNames = layers.filter((l) => l.visible).map((l) => l.name);
  const snapLayerOrder = visibleLayerNames.length > 0 ? visibleLayerNames : layers.map((l) => l.name);

  for (const layerName of snapLayerOrder) {
    const prim = primaryVertsByLayer.get(layerName);
    if (!prim) continue;
    for (let i = 0; i + 1 < prim.length; i += 2) {
      if (!addSnapPoint(prim[i], prim[i + 1])) break;
    }
    if (snapPtsLocalMm.length >= MAX_SNAP_POINTS) break;
  }

  if (snapPtsLocalMm.length < MAX_SNAP_POINTS) {
    for (const layerName of snapLayerOrder) {
      const sec = secondaryVertsByLayer.get(layerName);
      if (!sec) continue;
      for (let i = 0; i + 1 < sec.length; i += 2) {
        if (!addSnapPoint(sec[i], sec[i + 1])) break;
      }
      if (snapPtsLocalMm.length >= MAX_SNAP_POINTS) break;
    }
  }

  return {
    kind: 'dxf',
    widthMm,
    depthMm,
    baseWidthMm: widthMm,
    baseDepthMm: depthMm,
    unitScaleMm: scale,
    totalSegments,
    layers,
    segmentsByLayer,
    snapPtsLocalMm
  };
}

/**
 * Hiệu chuẩn tỷ lệ 2 điểm 1:1 neo quanh trung điểm M = (A + B) / 2
 * và lưu tọa độ cục bộ của 2 điểm mốc sau hiệu chuẩn để tiếp tục bắt dính.
 */
export function computeTwoPointCalibration(entry, ptAMm, ptBMm, realDistMm) {
  if (!entry || !ptAMm || !ptBMm) return null;
  const ax = Number(ptAMm.x);
  const ay = Number(ptAMm.y);
  const bx = Number(ptBMm.x);
  const by = Number(ptBMm.y);
  const targetDist = Number(realDistMm);
  if (!Number.isFinite(ax) || !Number.isFinite(ay) || !Number.isFinite(bx) || !Number.isFinite(by)) {
    return null;
  }
  if (!Number.isFinite(targetDist) || !(targetDist >= 100)) {
    return null;
  }

  const curDist = Math.hypot(bx - ax, by - ay);
  if (!Number.isFinite(curDist) || curDist < 50) {
    return null;
  }

  const ratio = Math.max(0.05, Math.min(20, targetDist / curDist));
  const ex = Number(entry.x) || 0;
  const ey = Number(entry.y) || 0;
  const ew = Number(entry.w) || Number(entry.widthMm) || 10000;
  const eh = Number(entry.h) || Number(entry.depthMm) || 10000;

  const mx = (ax + bx) * 0.5;
  const my = (ay + by) * 0.5;

  const nextX = Math.round(mx + (ex - mx) * ratio);
  const nextY = Math.round(my + (ey - my) * ratio);
  const nextW = Math.max(1000, Math.round(ew * ratio));
  const nextH = Math.max(1000, Math.round(eh * ratio));

  // Vị trí thế giới của 2 mốc A, B trên bản vẽ sau khi giãn quanh trung điểm M
  const scaledAx = mx + (ax - mx) * ratio;
  const scaledAy = my + (ay - my) * ratio;
  const scaledBx = mx + (bx - mx) * ratio;
  const scaledBy = my + (by - my) * ratio;

  const theta = (Number(entry.rotDeg) || 0) * DEG_TO_RAD;
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);

  const toLocal = (wx, wy) => {
    const dx = wx - nextX;
    const dy = wy - nextY;
    return [
      _round1(dx * cos + dy * sin),
      _round1(-dx * sin + dy * cos)
    ];
  };

  const calRefLocal = [
    toLocal(scaledAx, scaledAy),
    toLocal(scaledBx, scaledBy)
  ];

  return {
    x: nextX,
    y: nextY,
    w: nextW,
    h: nextH,
    ratio,
    calRefLocal
  };
}

/**
 * Tìm điểm bắt dính gần nhất (mm) trên bản vẽ nền 2D của tầng hiện hành:
 * 4 góc khung, 4 trung điểm cạnh, tâm (0,0), mốc hiệu chuẩn 2 điểm và đỉnh DXF.
 */
export function findUnderlaySnapPointMm(underlayMap, levelId, worldXMm, worldYMm, radiusMm = 350) {
  if (!underlayMap || !levelId) return null;
  const entry = typeof underlayMap.get === 'function'
    ? underlayMap.get(levelId)
    : underlayMap[levelId];
  if (!entry || entry.visible === false || entry.snapEnabled === false) return null;

  const wxIn = Number(worldXMm);
  const wyIn = Number(worldYMm);
  const radius = Math.max(1, Number(radiusMm) || 350);
  if (!Number.isFinite(wxIn) || !Number.isFinite(wyIn)) return null;

  const ex = Number(entry.x) || 0;
  const ey = Number(entry.y) || 0;
  const w = Math.max(1, Number(entry.w) || Number(entry.widthMm) || 1000);
  const h = Math.max(1, Number(entry.h) || Number(entry.depthMm) || 1000);
  const halfW = w * 0.5;
  const halfH = h * 0.5;

  const theta = (Number(entry.rotDeg) || 0) * DEG_TO_RAD;
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);

  const relX = wxIn - ex;
  const relY = wyIn - ey;
  const lx = relX * cos + relY * sin;
  const ly = -relX * sin + relY * cos;

  let bestDistSq = radius * radius + 1e-9;
  let bestLx = 0;
  let bestLy = 0;
  let found = false;

  const consider = (cx, cy) => {
    const dx = cx - lx;
    if (Math.abs(dx) > radius) return;
    const dy = cy - ly;
    if (Math.abs(dy) > radius) return;
    const dSq = dx * dx + dy * dy;
    if (dSq <= bestDistSq && (!found || dSq < bestDistSq)) {
      bestDistSq = dSq;
      bestLx = cx;
      bestLy = cy;
      found = true;
    }
  };

  // 4 góc khung + 4 trung điểm cạnh + tâm (0, 0)
  consider(-halfW, -halfH);
  consider(halfW, -halfH);
  consider(halfW, halfH);
  consider(-halfW, halfH);
  consider(0, -halfH);
  consider(0, halfH);
  consider(-halfW, 0);
  consider(halfW, 0);
  consider(0, 0);

  if (Array.isArray(entry.calRefLocal)) {
    for (let i = 0; i < entry.calRefLocal.length; i++) {
      const pt = entry.calRefLocal[i];
      if (!pt) continue;
      const px = Array.isArray(pt) ? Number(pt[0]) : Number(pt.x);
      const py = Array.isArray(pt) ? Number(pt[1]) : Number(pt.y);
      if (Number.isFinite(px) && Number.isFinite(py)) {
        consider(px, py);
      }
    }
  }

  if (entry.kind === 'dxf' && Array.isArray(entry.snapPtsLocalMm)) {
    const baseW = Math.max(1, Number(entry.baseWidthMm) || w);
    const baseH = Math.max(1, Number(entry.baseDepthMm) || h);
    const sx = w / baseW;
    const sy = h / baseH;
    const pts = entry.snapPtsLocalMm;
    for (let i = 0; i < pts.length; i++) {
      const pt = pts[i];
      if (!pt) continue;
      const px = Number(pt[0]);
      const py = Number(pt[1]);
      if (Number.isFinite(px) && Number.isFinite(py)) {
        consider(px * sx, py * sy);
      }
    }
  }

  if (!found) return null;

  const dist = Math.sqrt(bestDistSq);
  if (dist > radius + 1e-6) return null;

  const outX = ex + bestLx * cos - bestLy * sin;
  const outY = ey + bestLx * sin + bestLy * cos;

  return {
    x: Math.round(outX),
    y: Math.round(outY),
    dist,
    label: 'Nền 2D'
  };
}

/**
 * Dựng Three.js Group cho bản vẽ nền 2D (ảnh mặt phẳng hoặc DXF vector 1 draw call).
 * Đánh dấu toàn bộ geometry/material/texture với `_sharedCached: false` và vô hiệu hóa raycast/shadow.
 */
export function buildUnderlayObject3D(THREE, entry, opts = {}) {
  const levelId = String(entry?.levelId || 'lv-1').trim() || 'lv-1';
  const group = new THREE.Group();
  group.name = `blueprint_underlay_${levelId}`;
  group.userData = {
    isBlueprintUnderlay: true,
    levelId
  };

  if (!entry || typeof entry !== 'object') {
    return group;
  }

  const posXM = (Number(entry.x) || 0) * MM_TO_M;
  const posZM = (Number(entry.y) || 0) * MM_TO_M;
  group.position.set(posXM, 0.015, posZM);
  group.rotation.y = -((Number(entry.rotDeg) || 0) * DEG_TO_RAD);
  group.visible = entry.visible !== false;

  const rawOpacity = entry.opacity === undefined || entry.opacity === null ? 0.82 : Number(entry.opacity);
  const opacity = Math.max(0, Math.min(1, Number.isFinite(rawOpacity) ? rawOpacity : 0.82));

  if (entry.kind === 'image') {
    const wM = Math.max(0.1, (Number(entry.w) || Number(entry.widthMm) || 10000) * MM_TO_M);
    const hM = Math.max(0.1, (Number(entry.h) || Number(entry.depthMm) || 10000) * MM_TO_M);
    const geo = new THREE.PlaneGeometry(wM, hM);
    geo.userData = { ...(geo.userData || {}), _sharedCached: false };

    const imgSrc = entry.processedDataUrl || entry.rawDataUrl || '';
    let tex = null;
    if (imgSrc && typeof document !== 'undefined' && typeof THREE.TextureLoader === 'function') {
      const loader = new THREE.TextureLoader();
      tex = loader.load(
        imgSrc,
        (loadedTex) => {
          if (THREE.SRGBColorSpace) loadedTex.colorSpace = THREE.SRGBColorSpace;
          loadedTex.userData = { ...(loadedTex.userData || {}), _sharedCached: false };
          loadedTex.anisotropy = Math.min(4, Number(opts.maxAnisotropy) || 4);
          loadedTex.needsUpdate = true;
          opts.onTextureReady?.(loadedTex);
        },
        undefined,
        () => {
          opts.onTextureError?.();
        }
      );
      if (tex) {
        if (THREE.SRGBColorSpace) tex.colorSpace = THREE.SRGBColorSpace;
        tex.userData = { ...(tex.userData || {}), _sharedCached: false };
      }
    } else if (imgSrc && typeof THREE.Texture === 'function') {
      tex = new THREE.Texture();
      if (THREE.SRGBColorSpace) tex.colorSpace = THREE.SRGBColorSpace;
      tex.userData = { ...(tex.userData || {}), _sharedCached: false };
    }

    const mat = new THREE.MeshBasicMaterial({
      map: tex,
      transparent: true,
      opacity,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
      side: THREE.DoubleSide
    });
    mat.userData = { ...(mat.userData || {}), _sharedCached: false };

    const mesh = new THREE.Mesh(geo, mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.raycast = () => {};
    mesh.userData = {
      isBlueprintUnderlay: true,
      levelId
    };
    group.add(mesh);
    return group;
  }

  if (entry.kind === 'dxf') {
    const segMap = entry.segmentsByLayer && typeof entry.segmentsByLayer === 'object'
      ? entry.segmentsByLayer
      : {};
    const hiddenLayers = new Set();
    if (Array.isArray(entry.layers)) {
      for (let i = 0; i < entry.layers.length; i++) {
        const l = entry.layers[i];
        if (l && l.visible === false && l.name !== undefined) {
          hiddenLayers.add(String(l.name));
        }
      }
    }

    const activeArrays = [];
    let segCount = 0;
    const layerNames = Object.keys(segMap);
    for (let i = 0; i < layerNames.length; i++) {
      const name = layerNames[i];
      if (hiddenLayers.has(name)) continue;
      const arr = segMap[name];
      if (!arr || arr.length < 4) continue;
      const count = Math.floor(arr.length / 4);
      if (count > 0) {
        activeArrays.push(arr);
        segCount += count;
      }
    }

    if (segCount > 0) {
      const baseW = Math.max(1, Number(entry.baseWidthMm) || Number(entry.widthMm) || Number(entry.w) || 1000);
      const baseH = Math.max(1, Number(entry.baseDepthMm) || Number(entry.depthMm) || Number(entry.h) || 1000);
      const curW = Math.max(1, Number(entry.w) || Number(entry.widthMm) || baseW);
      const curH = Math.max(1, Number(entry.h) || Number(entry.depthMm) || baseH);
      const sxM = (curW / baseW) * MM_TO_M;
      const syM = (curH / baseH) * MM_TO_M;

      const positions = new Float32Array(segCount * 6);
      let outIdx = 0;
      for (let a = 0; a < activeArrays.length; a++) {
        const arr = activeArrays[a];
        const limit = arr.length - (arr.length % 4);
        for (let i = 0; i < limit; i += 4) {
          positions[outIdx++] = arr[i] * sxM;
          positions[outIdx++] = 0.002;
          positions[outIdx++] = arr[i + 1] * syM;
          positions[outIdx++] = arr[i + 2] * sxM;
          positions[outIdx++] = 0.002;
          positions[outIdx++] = arr[i + 3] * syM;
        }
      }

      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      geo.computeBoundingSphere();
      geo.userData = { ...(geo.userData || {}), _sharedCached: false };

      const mat = new THREE.LineBasicMaterial({
        color: opts.isDarkTheme ? 0x7dd3fc : 0x0f172a,
        transparent: true,
        opacity,
        depthWrite: false
      });
      mat.userData = { ...(mat.userData || {}), _sharedCached: false };

      const lines = new THREE.LineSegments(geo, mat);
      lines.castShadow = false;
      lines.receiveShadow = false;
      lines.raycast = () => {};
      lines.userData = {
        isBlueprintUnderlay: true,
        levelId,
        segmentCount: segCount
      };
      group.add(lines);
    }
  }

  return group;
}

/**
 * Giải phóng toàn bộ geometry, material và material.map không dùng chung trong nhóm nền 2D (0 rò rỉ VRAM).
 */
export function disposeUnderlayObject3D(group) {
  if (!group) return;

  const disposeMaterial = (mat) => {
    if (!mat) return;
    if (mat.map && !mat.map.userData?._sharedCached && typeof mat.map.dispose === 'function') {
      try { mat.map.dispose(); } catch (_) {}
    }
    if (!mat.userData?._sharedCached && typeof mat.dispose === 'function') {
      try { mat.dispose(); } catch (_) {}
    }
  };

  const visit = (obj) => {
    if (!obj) return;
    if (obj.geometry && !obj.geometry.userData?._sharedCached && typeof obj.geometry.dispose === 'function') {
      try { obj.geometry.dispose(); } catch (_) {}
    }
    if (Array.isArray(obj.material)) {
      for (let i = 0; i < obj.material.length; i++) {
        disposeMaterial(obj.material[i]);
      }
    } else if (obj.material) {
      disposeMaterial(obj.material);
    }
  };

  if (typeof group.traverse === 'function') {
    group.traverse(visit);
  } else {
    visit(group);
  }

  if (typeof group.clear === 'function') {
    group.clear();
  }
  if (group.parent && typeof group.parent.remove === 'function') {
    group.parent.remove(group);
  }
}
