// ==========================================================================
// Bàn vẽ 2D Mini-CAD Hiệu Năng Cao (On-Demand Render cho CPU i5)
// Hỗ trợ: Pan/Zoom 100m+, Box Select, Magnetic Port Snap, Vẽ Băng tải/Tường/Lối đi, Đo DIST
// ==========================================================================

import {
  degToRad,
  snapToGrid,
  applyOrthoPoint,
  getPartWorldPorts,
  findMagneticPortSnap,
  findColumnOsnap,
  hitTestPart2D,
  getSlabPolys
} from '../core/snap.js';
import { uid } from '../core/schema.js';
import { getParametricModuleForPart } from '../parts/registry.js';
import { BELT_CONVEYOR_1M_MODULE } from '../parts/beltConveyor1m.js';

export class CadCanvas2D {
  constructor(canvas, store, callbacks = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.store = store;
    this.cb = callbacks;

    // Camera 2D: world mm -> screen px: sx = (wx - camX) * zoom + W/2
    this.camX = 51000;
    this.camY = 24000;
    this.zoom = 0.0085; // px per mm

    this._rafPending = false;
    this._imageCache = new Map();

    // Trạng thái thao tác chuột
    this.spaceDown = false;
    this.mouseWorld = { x: 0, y: 0 };
    this.dragState = null;       // { mode: 'pan'|'move'|'box'|'conveyor', ... }
    this.activeSnapVisual = null;// { x, y, label }
    this.polyDraft = null;       // [{x, y}, ...] cho vẽ tường / lối đi
    this.measurePts = [];        // [p1, p2] cho thước đo DIST
    this.placeRotDeg = 0;

    this._bindEvents();
    this.store.subscribe(() => this.requestDraw());
  }

  // ==================== TỌA ĐỘ THẾ GIỚI (mm) <-> MÀN HÌNH (px) ====================
  worldToScreen(wx, wy) {
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: (wx - this.camX) * this.zoom + rect.width * 0.5,
      y: (wy - this.camY) * this.zoom + rect.height * 0.5
    };
  }

  screenToWorld(sx, sy) {
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: (sx - rect.width * 0.5) / this.zoom + this.camX,
      y: (sy - rect.height * 0.5) / this.zoom + this.camY
    };
  }

  fitAll() {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width < 20 || rect.height < 20) return;
    const { width, depth } = this.store.factory.meta;
    const padFactor = 0.84;
    this.zoom = Math.min(
      (rect.width * padFactor) / Math.max(10000, width),
      (rect.height * padFactor) / Math.max(10000, depth)
    );
    this.camX = width * 0.5;
    this.camY = depth * 0.5;
    this._notifyZoom();
    this.requestDraw();
  }

  focusWorldPoint(wx, wy, targetSpanMm = 26000) {
    const rect = this.canvas.getBoundingClientRect();
    this.camX = wx;
    this.camY = wy;
    if (rect.width > 40) {
      this.zoom = (rect.width * 0.75) / targetSpanMm;
    }
    this._notifyZoom();
    this.requestDraw();
  }

  _notifyZoom() {
    if (this.cb.onZoomChange) {
      // Ước lượng tỷ lệ bản vẽ
      const ratio = Math.max(1, Math.round(3.78 / this.zoom));
      this.cb.onZoomChange(`Tỷ lệ ~1:${ratio}`);
    }
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const dpr = this.store.ecoMode ? Math.min(window.devicePixelRatio || 1, 1.35) : (window.devicePixelRatio || 1);
    this.canvas.width = Math.round(rect.width * dpr);
    this.canvas.height = Math.round(rect.height * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.requestDraw();
  }

  requestDraw() {
    if (this._rafPending) return;
    this._rafPending = true;
    requestAnimationFrame(() => {
      this._rafPending = false;
      this._draw();
    });
  }

  // ==================== BẢNG MÀU THEO THEME TỐI / SÁNG ====================
  _palette() {
    const light = document.documentElement.getAttribute('data-theme') === 'light';
    return light ? {
      bg: '#eef2f7',
      subGrid: '#e2e8f0',
      colGrid: '#cbd5e1',
      axisRed: '#dc2626',
      bubbleBg: '#ffffff',
      fg: '#0f172a',
      muted: '#64748b',
      wall: '#334155',
      walkway: '#ca8a04',
      walkwayFill: 'rgba(234, 179, 8, 0.14)',
      select: '#0284c7',
      snap: '#059669'
    } : {
      bg: '#0c1017',
      subGrid: '#151d2a',
      colGrid: '#243247',
      axisRed: '#f87171',
      bubbleBg: '#161f2c',
      fg: '#e5ecf4',
      muted: '#8b9bb0',
      wall: '#94a3b8',
      walkway: '#facc15',
      walkwayFill: 'rgba(250, 204, 21, 0.12)',
      select: '#38bdf8',
      snap: '#10b981'
    };
  }

  // ==================== RENDER TOÀN BỘ MẶT BẰNG 2D CAD ====================
  _draw() {
    const rect = this.canvas.getBoundingClientRect();
    const W = rect.width;
    const H = rect.height;
    if (!W || !H) return;

    const ctx = this.ctx;
    const pal = this._palette();
    const fac = this.store.factory;
    const meta = fac.meta;

    ctx.fillStyle = pal.bg;
    ctx.fillRect(0, 0, W, H);

    // Frustum thế giới đang hiển thị (mm) để cắt bỏ vật thể ngoài màn hình
    const tl = this.screenToWorld(0, 0);
    const br = this.screenToWorld(W, H);

    // 1. Lưới phụ 1m (chỉ vẽ khi zoom đủ gần để nhẹ máy i5)
    if (this.zoom >= 0.012) {
      ctx.strokeStyle = pal.subGrid;
      ctx.lineWidth = 1;
      const step = 1000;
      const x0 = Math.max(0, Math.floor(tl.x / step) * step);
      const x1 = Math.min(meta.width, Math.ceil(br.x / step) * step);
      const y0 = Math.max(0, Math.floor(tl.y / step) * step);
      const y1 = Math.min(meta.depth, Math.ceil(br.y / step) * step);
      ctx.beginPath();
      for (let x = x0; x <= x1; x += step) {
        const sx = this.worldToScreen(x, 0).x;
        ctx.moveTo(sx, 0); ctx.lineTo(sx, H);
      }
      for (let y = y0; y <= y1; y += step) {
        const sy = this.worldToScreen(0, y).y;
        ctx.moveTo(0, sy); ctx.lineTo(W, sy);
      }
      ctx.stroke();
    }

    // 2. Ảnh mặt sàn thực tế đã nắn phẳng (Floor Homography Tiles)
    if (this._imageCache.size) {
      const sources = new Map((fac.floorTiles || []).map(tile => [tile.id, tile.dataUrl]));
      for (const [id, img] of this._imageCache) {
        if (sources.get(id) === img.getAttribute('src') && sources.has(id)) continue;
        img.onload = null;
        this._imageCache.delete(id);
      }
    }
    if (this.store.isLayerVisible('7_FLOOR_IMG') && fac.floorTiles?.length) {
      for (const tile of fac.floorTiles) {
        let img = this._imageCache.get(tile.id);
        if (!img) {
          img = new Image();
          img.onload = () => this.requestDraw();
          img.src = tile.dataUrl;
          this._imageCache.set(tile.id, img);
        }
        if (img.complete && img.naturalWidth > 0) {
          const p0 = this.worldToScreen(tile.x, tile.y);
          ctx.save();
          ctx.globalAlpha = tile.opacity ?? 0.72;
          ctx.drawImage(img, p0.x, p0.y, tile.w * this.zoom, tile.h * this.zoom);
          ctx.strokeStyle = '#14b8a6';
          ctx.lineWidth = 1;
          ctx.strokeRect(p0.x, p0.y, tile.w * this.zoom, tile.h * this.zoom);
          ctx.restore();
        }
      }
    }

    // 2.5. Các tấm sàn phân loại (Slabs: Gạch W×L, Epoxy tĩnh điện, Tôn nhám chống trượt...)
    for (const s of fac.slabs || []) {
      if (!this.store.isLevelShown(s.levelId || 'lv-1')) continue;
      const polys = getSlabPolys(s);
      if (!polys.length) continue;
      const p0 = this.worldToScreen(s.x, s.y);
      const sw = s.w * this.zoom;
      const sd = s.d * this.zoom;
      ctx.save();
      ctx.fillStyle = (s.color || '#334155') + '26';
      ctx.strokeStyle = s.color || '#64748b';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      const traceSlabRing = (ring) => {
        if (!Array.isArray(ring) || ring.length < 3) return;
        const first = this.worldToScreen(ring[0][0], ring[0][1]);
        ctx.moveTo(first.x, first.y);
        for (let k = 1; k < ring.length; k++) {
          const pk = this.worldToScreen(ring[k][0], ring[k][1]);
          ctx.lineTo(pk.x, pk.y);
        }
        ctx.closePath();
      };
      for (const poly of polys) {
        traceSlabRing(poly.outer);
        if (Array.isArray(poly.holes)) {
          for (const hole of poly.holes) {
            traceSlabRing(hole);
          }
        }
      }
      ctx.fill('evenodd');
      ctx.stroke();
      if (sw > 80 && sd > 36) {
        const surfTag = s.surface === 'tile'
          ? `Gạch ${Math.round((s.tileW || 600) / 10)}×${Math.round((s.tileL || 600) / 10)}cm`
          : s.surface === 'epoxy_esd' ? 'Epoxy ESD'
          : s.surface === 'checker_metal' ? 'Tôn nhám chống trượt'
          : s.surface === 'wood' ? 'Sàn gỗ' : 'Bê tông';
        const zMm = Number(s.z) || 0;
        const elevTag = zMm > 0 ? ` (+${(zMm / 1000).toFixed(1)}m)` : '';
        ctx.fillStyle = pal.muted;
        ctx.font = '10.5px "Segoe UI", sans-serif';
        ctx.fillText(`${s.name || 'Sàn'}${elevTag} [${surfTag}]`, p0.x + 8, p0.y + sd - 8);
      }
      ctx.restore();
    }

    // 3. Khung ranh giới các Khu Xưởng (Zones)
    for (const z of fac.zones) {
      if (z.visible === false) continue;
      const p0 = this.worldToScreen(z.x, z.y);
      const zw = z.w * this.zoom;
      const zd = z.d * this.zoom;
      const isGhost = this.store.isolateTarget &&
        !(this.store.isolateTarget.kind === 'zone' && this.store.isolateTarget.id === z.id);

      ctx.save();
      ctx.globalAlpha = isGhost ? 0.18 : 0.65;
      ctx.strokeStyle = z.color || '#0ea5e9';
      ctx.lineWidth = 1.2;
      ctx.setLineDash([8, 6]);
      ctx.strokeRect(p0.x, p0.y, zw, zd);
      ctx.setLineDash([]);
      if (zw > 90) {
        ctx.fillStyle = z.color || '#0ea5e9';
        ctx.font = '600 11px "Segoe UI", sans-serif';
        ctx.fillText(z.name, p0.x + 8, p0.y + 15);
      }
      ctx.restore();
    }

    // 4. Hệ Lưới Trục Cột Nhà Xưởng (Trục 1..N & Trục A..Z)
    if (this.store.isLayerVisible('0_GRID_AXIS')) {
      this._drawColumnGrid(ctx, pal, meta, tl, br);
    }

    // 5. Tường Xưởng & Hành lang An toàn Xe nâng (Paths)
    for (const path of fac.paths || []) {
      const st = this.store.getPathDisplayState(path);
      if (st === 'hidden' || !path.points || path.points.length < 2) continue;
      this._drawPathEntity(ctx, pal, path, st === 'ghost');
    }

    // 6. Tất cả Thiết bị / Part trên mặt bằng
    for (const part of fac.parts) {
      // Culling ngoài khung nhìn
      const maxDim = Math.max(part.l, part.w);
      if (
        part.x + maxDim < tl.x || part.x - maxDim > br.x ||
        part.y + maxDim < tl.y || part.y - maxDim > br.y
      ) {
        continue;
      }
      const st = this.store.getPartDisplayState(part);
      if (st === 'hidden') continue;
      this._drawPart2D(ctx, pal, part, st === 'ghost');
    }

    // 7. Vẽ bản nháp khi đang đặt Part, kéo Băng tải, vẽ Tường hoặc Đo DIST
    this._drawOverlays(ctx, pal);
  }

  _drawColumnGrid(ctx, pal, meta, tl, br) {
    const pTopLeft = this.worldToScreen(0, 0);
    const pBotRight = this.worldToScreen(meta.width, meta.depth);

    ctx.save();
    ctx.strokeStyle = pal.colGrid;
    ctx.lineWidth = 1;
    ctx.setLineDash([6, 4]);

    // Trục dọc 1..N (mỗi gridStepX = 6000mm)
    const cols = Math.floor(meta.width / meta.gridStepX);
    for (let i = 0; i <= cols; i++) {
      const wx = i * meta.gridStepX;
      if (wx < tl.x - 3000 || wx > br.x + 3000) continue;
      const sx = this.worldToScreen(wx, 0).x;

      ctx.beginPath();
      ctx.moveTo(sx, pTopLeft.y - 16);
      ctx.lineTo(sx, pBotRight.y + 8);
      ctx.stroke();

      // Ký hiệu đầu trục tròn chuẩn CAD
      ctx.save();
      ctx.setLineDash([]);
      const by = pTopLeft.y - 25;
      ctx.fillStyle = pal.bubbleBg;
      ctx.strokeStyle = pal.axisRed;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(sx, by, 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = pal.axisRed;
      ctx.font = 'bold 10px Consolas, monospace';
      ctx.textAlign = 'center';
      ctx.fillText(String(i + 1), sx, by + 3.5);

      if (this.store.isLayerVisible('8_TEXT_DIM') && i < cols && meta.gridStepX * this.zoom > 36) {
        const nextSx = this.worldToScreen((i + 1) * meta.gridStepX, 0).x;
        ctx.fillStyle = pal.muted;
        ctx.font = '10px Consolas, monospace';
        ctx.fillText(`${meta.gridStepX}`, (sx + nextSx) * 0.5, pTopLeft.y - 6);
      }
      ctx.restore();
    }

    // Trục ngang A..Z (mỗi gridStepY = 8000mm)
    const rows = Math.floor(meta.depth / meta.gridStepY);
    for (let j = 0; j <= rows; j++) {
      const wy = j * meta.gridStepY;
      if (wy < tl.y - 3000 || wy > br.y + 3000) continue;
      const sy = this.worldToScreen(0, wy).y;

      ctx.beginPath();
      ctx.moveTo(pTopLeft.x - 16, sy);
      ctx.lineTo(pBotRight.x + 8, sy);
      ctx.stroke();

      ctx.save();
      ctx.setLineDash([]);
      const bx = pTopLeft.x - 25;
      ctx.fillStyle = pal.bubbleBg;
      ctx.strokeStyle = pal.axisRed;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(bx, sy, 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = pal.axisRed;
      ctx.font = 'bold 10px Consolas, monospace';
      ctx.textAlign = 'center';
      ctx.fillText(String.fromCharCode(65 + j), bx, sy + 3.5);
      ctx.restore();
    }

    ctx.restore();
  }

  _drawPathEntity(ctx, pal, path, isGhost) {
    const pts = path.points.map(pt => this.worldToScreen(pt.x, pt.y));
    const isSel = this.store.selectedIds.has(path.id);
    ctx.save();
    ctx.globalAlpha = isGhost ? 0.14 : 1;

    if (path.kind === 'walkway') {
      const pxW = Math.max(4, (path.width || 2400) * this.zoom);
      ctx.strokeStyle = pal.walkwayFill;
      ctx.lineWidth = pxW;
      ctx.lineCap = 'butt';
      ctx.lineJoin = 'miter';
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
      ctx.stroke();

      // Viền vàng đứt nét hai mép lối đi
      ctx.strokeStyle = isSel ? pal.select : pal.walkway;
      ctx.lineWidth = 1.4;
      ctx.setLineDash([8, 5]);
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
      ctx.stroke();
    } else {
      // Tường bao / vách ngăn xưởng
      const pxW = Math.max(2.5, (path.width || 240) * this.zoom);
      ctx.strokeStyle = isSel ? pal.select : pal.wall;
      ctx.lineWidth = pxW;
      ctx.lineCap = 'square';
      ctx.lineJoin = 'miter';
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
      ctx.stroke();
    }
    ctx.restore();
  }

  _drawPart2D(ctx, pal, part, isGhost) {
    const c = this.worldToScreen(part.x, part.y);
    const pw = part.l * this.zoom;
    const ph = part.w * this.zoom;
    const isSel = this.store.selectedIds.has(part.id);

    ctx.save();
    ctx.translate(c.x, c.y);
    ctx.rotate(degToRad(part.rotDeg || 0));
    ctx.globalAlpha = isGhost ? 0.13 : 1;

    // Nền & Khung viền CAD của Part (hoặc Ký hiệu 2D thật từ Module chi tiết / Thư viện!)
    const paramMod = getParametricModuleForPart(part) || (part.shape === 'conveyor' ? BELT_CONVEYOR_1M_MODULE : null);
    const libDef = part.libId ? this.store.libraryById?.[part.libId] : null;
    const sym = paramMod ? paramMod.build2D(part) : libDef?.symbol2d;
    const hasTrueSym = sym && ((sym.polylines && sym.polylines.length) || (sym.circles && sym.circles.length));

    if (hasTrueSym) {
      const sx = paramMod ? this.zoom : (part.l / Math.max(1, libDef.size?.l || part.l)) * this.zoom;
      const sy = paramMod ? this.zoom : (part.w / Math.max(1, libDef.size?.w || part.w)) * this.zoom;
      ctx.strokeStyle = isSel ? pal.select : part.color;
      ctx.fillStyle = part.color + '20';
      ctx.lineWidth = isSel ? 2.0 : 1.25;

      for (const pl of sym.polylines || []) {
        if (!pl.pts || pl.pts.length < 2) continue;
        ctx.beginPath();
        ctx.moveTo(pl.pts[0][0] * sx, pl.pts[0][1] * sy);
        for (let k = 1; k < pl.pts.length; k++) {
          ctx.lineTo(pl.pts[k][0] * sx, pl.pts[k][1] * sy);
        }
        if (pl.closed) {
          ctx.closePath();
          ctx.fill();
        }
        ctx.stroke();
      }
      for (const [cx, cy, r] of sym.circles || []) {
        ctx.beginPath();
        ctx.arc(cx * sx, cy * sy, r * ((sx + sy) * 0.5), 0, Math.PI * 2);
        ctx.stroke();
      }
    } else if (part.shape === 'railing') {
      // Lan can bảo vệ: thanh kép song song + chấm trụ vuông đều nhịp
      const railH = Math.max(2.6, ph);
      const strokeCol = isSel ? pal.select : (part.color || '#facc15');
      ctx.fillStyle = (part.color || '#facc15') + '30';
      ctx.fillRect(-pw / 2, -railH / 2, pw, railH);
      ctx.strokeStyle = strokeCol;
      ctx.lineWidth = isSel ? 1.8 : 1.15;
      ctx.strokeRect(-pw / 2, -railH / 2, pw, railH);

      if (part.railingStyle === 'hazard_stripe' && pw > 14) {
        const tickStep = Math.max(5, 320 * this.zoom);
        ctx.beginPath();
        for (let tx = -pw / 2 + tickStep * 0.5; tx < pw / 2 - 2; tx += tickStep) {
          ctx.moveTo(tx - 1.5, -railH / 2);
          ctx.lineTo(tx + 1.5, railH / 2);
        }
        ctx.stroke();
      }

      const postCount = Math.max(2, Math.min(14, Math.round((part.l || 2000) / 1000) + 1));
      const postSz = Math.max(2.8, Math.min(5.4, railH * 1.25));
      ctx.fillStyle = strokeCol;
      for (let pi = 0; pi < postCount; pi++) {
        const px = -pw / 2 + (pi / (postCount - 1)) * pw;
        ctx.fillRect(px - postSz * 0.5, -postSz * 0.5, postSz, postSz);
      }
    } else if (part.shape === 'partition') {
      // Vách ngăn văn phòng / phòng sạch: khung bao + tim kính hoặc lõi đặc tiêu âm
      const wallH = Math.max(3.0, ph);
      const strokeCol = isSel ? pal.select : (part.color || pal.wall);
      const isSolidPanel =
        part.partitionStyle === 'cleanroom_panel' || part.partitionStyle === 'solid_acoustic';

      ctx.fillStyle = isSolidPanel ? (part.color || '#cbd5e1') + '66' : 'rgba(125, 211, 252, 0.22)';
      ctx.fillRect(-pw / 2, -wallH / 2, pw, wallH);
      ctx.strokeStyle = strokeCol;
      ctx.lineWidth = isSel ? 1.9 : 1.2;
      ctx.strokeRect(-pw / 2, -wallH / 2, pw, wallH);

      if (!isSolidPanel && pw > 8) {
        ctx.strokeStyle = isSel ? pal.select : '#38bdf8';
        ctx.lineWidth = 1.05;
        ctx.beginPath();
        ctx.moveTo(-pw / 2 + 1.5, 0);
        ctx.lineTo(pw / 2 - 1.5, 0);
        ctx.stroke();
      }

      if (pw > 18) {
        const mulStep = Math.max(10, 1200 * this.zoom);
        ctx.fillStyle = strokeCol;
        const capW = Math.max(2.0, Math.min(3.8, wallH * 0.7));
        ctx.fillRect(-pw / 2, -wallH / 2, capW, wallH);
        ctx.fillRect(pw / 2 - capW, -wallH / 2, capW, wallH);
        for (let mx = -pw / 2 + mulStep; mx < pw / 2 - mulStep * 0.4; mx += mulStep) {
          ctx.fillRect(mx - capW * 0.4, -wallH / 2, capW * 0.8, wallH);
        }
      }
    } else if (part.shape === 'partition_door') {
      // Vách kính kèm ô cửa mở thông thủy 0.94m + cánh cửa & cung quét nét đứt 90°
      const L = Math.max(1100, Number(part.l) || 2400);
      const scaleX = pw / L;
      const wallH = Math.max(3.0, ph);
      const strokeCol = isSel ? pal.select : (part.color || pal.wall);
      const leftStart = -L * 0.5 * scaleX;
      const doorOpenStart = (-L * 0.5 + 80) * scaleX;
      const doorOpenEnd = Math.min(L * 0.5, -L * 0.5 + 1020) * scaleX;
      const rightEnd = L * 0.5 * scaleX;
      const doorRadiusPx = Math.max(4, doorOpenEnd - doorOpenStart);

      // Đố khung bên trái bản lề
      const leftW = Math.max(1.5, doorOpenStart - leftStart);
      ctx.fillStyle = strokeCol;
      ctx.fillRect(leftStart, -wallH / 2, leftW, wallH);

      // Vách kính cố định bên phải ô cửa
      const rightW = Math.max(0, rightEnd - doorOpenEnd);
      if (rightW > 1.5) {
        ctx.fillStyle = 'rgba(125, 211, 252, 0.22)';
        ctx.fillRect(doorOpenEnd, -wallH / 2, rightW, wallH);
        ctx.strokeStyle = strokeCol;
        ctx.lineWidth = isSel ? 1.9 : 1.2;
        ctx.strokeRect(doorOpenEnd, -wallH / 2, rightW, wallH);
        ctx.strokeStyle = isSel ? pal.select : '#38bdf8';
        ctx.lineWidth = 1.05;
        ctx.beginPath();
        ctx.moveTo(doorOpenEnd + 1, 0);
        ctx.lineTo(rightEnd - 1, 0);
        ctx.stroke();
      }

      // Cánh cửa kính mở vuông góc 90° (+Y local) & cung quét 90° nét đứt chuẩn CAD
      ctx.strokeStyle = isSel ? pal.select : '#38bdf8';
      ctx.lineWidth = isSel ? 1.8 : 1.3;
      ctx.beginPath();
      ctx.moveTo(doorOpenStart, 0);
      ctx.lineTo(doorOpenStart, doorRadiusPx);
      ctx.stroke();

      ctx.save();
      ctx.strokeStyle = strokeCol;
      ctx.lineWidth = 0.95;
      ctx.setLineDash([3, 2.5]);
      ctx.beginPath();
      ctx.arc(doorOpenStart, 0, doorRadiusPx, 0, Math.PI * 0.5);
      ctx.stroke();
      ctx.restore();
    } else {
      ctx.fillStyle = part.color + '28';
      ctx.fillRect(-pw / 2, -ph / 2, pw, ph);

      ctx.strokeStyle = isSel ? pal.select : part.color;
      ctx.lineWidth = isSel ? 2.2 : 1.3;
      ctx.strokeRect(-pw / 2, -ph / 2, pw, ph);

      // Ký hiệu kỹ thuật đặc trưng từng loại thiết bị trên bản vẽ 2D CAD
      if (part.shape === 'conveyor' && pw > 12) {
        ctx.strokeStyle = part.color;
        ctx.lineWidth = 0.8;
        ctx.globalAlpha = isGhost ? 0.08 : 0.55;
        const step = Math.max(6, 500 * this.zoom);
        for (let rx = -pw / 2 + step; rx < pw / 2 - 3; rx += step) {
          ctx.beginPath();
          ctx.moveTo(rx, -ph / 2 + 1);
          ctx.lineTo(rx, ph / 2 - 1);
          ctx.stroke();
        }
        // Mũi tên chỉ chiều băng tải chạy (+X local)
        ctx.globalAlpha = isGhost ? 0.13 : 0.9;
        ctx.beginPath();
        ctx.moveTo(-Math.min(pw * 0.25, 14), 0);
        ctx.lineTo(Math.min(pw * 0.25, 14), 0);
        ctx.lineTo(Math.min(pw * 0.25, 14) - 5, -3.5);
        ctx.moveTo(Math.min(pw * 0.25, 14), 0);
        ctx.lineTo(Math.min(pw * 0.25, 14) - 5, 3.5);
        ctx.stroke();
      } else if (part.shape === 'robot' && pw > 14) {
        ctx.strokeStyle = part.color;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.arc(0, 0, Math.min(pw, ph) * 0.38, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
      } else if (part.shape === 'workstation') {
        if (part.workers > 0 && ph > 8) {
          ctx.strokeStyle = part.color;
          ctx.beginPath();
          ctx.arc(0, -ph / 2 - Math.max(4, 320 * this.zoom), Math.max(3, 240 * this.zoom), 0, Math.PI * 2);
          ctx.stroke();
        }
      } else if (part.shape === 'column') {
        ctx.fillStyle = part.color;
        ctx.fillRect(-pw / 2, -ph / 2, pw, ph);
      } else if (pw > 14) {
        ctx.strokeStyle = part.color;
        ctx.globalAlpha = isGhost ? 0.07 : 0.3;
        ctx.lineWidth = 0.8;
        ctx.beginPath();
        ctx.moveTo(-pw / 2, -ph / 2);
        ctx.lineTo(pw / 2, ph / 2);
        if (part.shape === 'rack') {
          ctx.moveTo(pw / 2, -ph / 2);
          ctx.lineTo(-pw / 2, ph / 2);
        }
        ctx.stroke();
      }
    }

    // Chấm cổng Nam châm In/Out khi zoom đủ gần
    if (!isGhost && part.hasInOutPorts && pw > 18) {
      ctx.globalAlpha = 0.9;
      ctx.fillStyle = pal.snap;
      ctx.beginPath();
      ctx.arc(-pw / 2, 0, 2.8, 0, Math.PI * 2);
      ctx.arc(pw / 2, 0, 2.8, 0, Math.PI * 2);
      ctx.fill();
    }

    // Nhãn Mã Thiết Bị (Code Tag)
    if (!isGhost && this.store.isLayerVisible('8_TEXT_DIM') && pw > 26 && ph > 11 && part.shape !== 'conveyor') {
      ctx.globalAlpha = 1;
      ctx.fillStyle = pal.fg;
      ctx.font = 'bold 9.5px Consolas, monospace';
      ctx.textAlign = 'center';
      ctx.fillText(part.code, 0, 3.5);
    }

    // Khung kích thước nổi bật khi đang được chọn
    if (isSel) {
      ctx.globalAlpha = 1;
      ctx.strokeStyle = pal.select;
      ctx.setLineDash([4, 3]);
      ctx.strokeRect(-pw / 2 - 3, -ph / 2 - 3, pw + 6, ph + 6);
      ctx.setLineDash([]);
      if (this.store.isLayerVisible('8_TEXT_DIM')) {
        ctx.fillStyle = pal.select;
        ctx.font = 'bold 10px Consolas, monospace';
        ctx.textAlign = 'center';
        ctx.fillText(`${part.l}×${part.w}`, 0, -ph / 2 - 7);
      }
    }

    ctx.restore();
  }

  _drawOverlays(ctx, pal) {
    // 1. Vòng tròn xanh báo hiệu đang Bắt Dính Nam Châm Port hoặc OSNAP
    if (this.activeSnapVisual) {
      const s = this.worldToScreen(this.activeSnapVisual.x, this.activeSnapVisual.y);
      ctx.save();
      ctx.strokeStyle = pal.snap;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(s.x, s.y, 8, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = pal.snap;
      ctx.font = 'bold 10.5px Consolas, monospace';
      ctx.fillText(this.activeSnapVisual.label || 'PORT SNAP', s.x + 11, s.y - 6);
      ctx.restore();
    }

    // 2. Bóng mờ khi đang đặt Part mới từ Kho Part
    if (this.store.activeTool === 'place' && this.store.placingTemplate) {
      const tpl = this.store.placingTemplate;
      if (tpl.isAssembly) {
        for (const it of tpl.items) {
          this._drawPart2D(ctx, pal, {
            ...it,
            x: this.mouseWorld.x + it.dx,
            y: this.mouseWorld.y + it.dy
          }, false);
        }
      } else {
        const preview = this._computePlacementCandidate(tpl, this.mouseWorld.x, this.mouseWorld.y);
        this._drawPart2D(ctx, pal, preview, false);
      }
    }

    // 3. Khung quét chọn vùng (Box Selection)
    if (this.dragState?.mode === 'box') {
      const a = this.worldToScreen(this.dragState.startW.x, this.dragState.startW.y);
      const b = this.worldToScreen(this.dragState.currW.x, this.dragState.currW.y);
      ctx.save();
      ctx.fillStyle = 'rgba(14, 165, 233, 0.14)';
      ctx.strokeStyle = pal.select;
      ctx.lineWidth = 1.2;
      ctx.setLineDash([5, 3]);
      ctx.fillRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y));
      ctx.strokeRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y));
      ctx.restore();
    }

    // 4. Kéo vẽ nhanh Băng tải điểm-tới-điểm
    if (this.dragState?.mode === 'conveyor') {
      const p1 = this.dragState.startW;
      const p2 = this.dragState.currW;
      const a = this.worldToScreen(p1.x, p1.y);
      const b = this.worldToScreen(p2.x, p2.y);
      const lenMm = Math.round(Math.hypot(p2.x - p1.x, p2.y - p1.y));
      ctx.save();
      ctx.strokeStyle = '#10b981';
      ctx.lineWidth = Math.max(4, 800 * this.zoom);
      ctx.globalAlpha = 0.45;
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.fillStyle = '#10b981';
      ctx.font = 'bold 11px Consolas, monospace';
      ctx.fillText(`Băng tải: ${lenMm} mm (${(lenMm / 1000).toFixed(2)}m)`, (a.x + b.x) / 2 + 8, (a.y + b.y) / 2 - 8);
      ctx.restore();
    }

    // 5. Đang vẽ Polyline Tường / Lối đi
    if (this.polyDraft && this.polyDraft.length > 0) {
      const pts = [...this.polyDraft, this._snappedPoint(this.mouseWorld, this.polyDraft[this.polyDraft.length - 1])];
      const spts = pts.map(p => this.worldToScreen(p.x, p.y));
      ctx.save();
      ctx.strokeStyle = this.store.activeTool === 'walkway' ? pal.walkway : pal.select;
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      ctx.moveTo(spts[0].x, spts[0].y);
      for (let i = 1; i < spts.length; i++) ctx.lineTo(spts[i].x, spts[i].y);
      ctx.stroke();
      ctx.restore();
    }

    // 6. Thước đo khoảng cách chuẩn CAD (DIST)
    if (this.measurePts.length > 0) {
      const p1 = this.measurePts[0];
      const p2 = this.measurePts[1] || this._snappedPoint(this.mouseWorld, p1);
      const a = this.worldToScreen(p1.x, p1.y);
      const b = this.worldToScreen(p2.x, p2.y);
      const dist = Math.round(Math.hypot(p2.x - p1.x, p2.y - p1.y));
      const dx = Math.round(Math.abs(p2.x - p1.x));
      const dy = Math.round(Math.abs(p2.y - p1.y));

      ctx.save();
      ctx.strokeStyle = '#e879f9';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();

      [a, b].forEach(pt => {
        ctx.fillStyle = '#e879f9';
        ctx.beginPath(); ctx.arc(pt.x, pt.y, 4, 0, Math.PI * 2); ctx.fill();
      });

      const mx = (a.x + b.x) * 0.5;
      const my = (a.y + b.y) * 0.5 - 10;
      const txt = `DIST = ${dist} mm (${(dist / 1000).toFixed(2)}m) | ΔX:${dx} ΔY:${dy}`;
      ctx.font = 'bold 11px Consolas, monospace';
      const tw = ctx.measureText(txt).width + 12;
      ctx.fillStyle = pal.bubbleBg;
      ctx.fillRect(mx - tw / 2, my - 13, tw, 19);
      ctx.strokeStyle = '#e879f9';
      ctx.strokeRect(mx - tw / 2, my - 13, tw, 19);
      ctx.fillStyle = '#e879f9';
      ctx.textAlign = 'center';
      ctx.fillText(txt, mx, my);
      ctx.restore();
    }
  }

  // ==================== LOGIC BẮT ĐIỂM & TƯƠNG TÁC CHUỘT ====================
  _snappedPoint(rawPt, orthoAnchor = null) {
    let pt = { x: rawPt.x, y: rawPt.y };
    const osnap = findColumnOsnap(pt.x, pt.y, this.store.factory.meta, 450);
    if (osnap) {
      this.activeSnapVisual = { x: osnap.x, y: osnap.y, label: 'TÂM TRỤC CỘT' };
      return { x: osnap.x, y: osnap.y };
    }
    this.activeSnapVisual = null;
    if (orthoAnchor && this.store.snapOrtho) {
      pt = applyOrthoPoint(orthoAnchor, pt);
    }
    if (this.store.snapGrid) {
      pt.x = snapToGrid(pt.x, this.store.gridSnapStep);
      pt.y = snapToGrid(pt.y, this.store.gridSnapStep);
    } else {
      pt.x = Math.round(pt.x);
      pt.y = Math.round(pt.y);
    }
    return pt;
  }

  _computePlacementCandidate(tpl, rawX, rawY) {
    let x = this.store.snapGrid ? snapToGrid(rawX, this.store.gridSnapStep) : Math.round(rawX);
    let y = this.store.snapGrid ? snapToGrid(rawY, this.store.gridSnapStep) : Math.round(rawY);
    let rotDeg = this.placeRotDeg;

    const candidate = {
      id: '__preview__',
      shape: tpl.shape,
      code: tpl.codePrefix || 'NEW',
      color: tpl.color || '#0ea5e9',
      x, y,
      l: tpl.l, w: tpl.w, h: tpl.h,
      rotDeg,
      hasInOutPorts: tpl.hasInOutPorts,
      workers: tpl.workers || 0
    };

    if (this.store.snapPort && candidate.hasInOutPorts) {
      const mag = findMagneticPortSnap(candidate, this.store.factory.parts);
      if (mag) {
        candidate.x = mag.x;
        candidate.y = mag.y;
        candidate.rotDeg = mag.rotDeg;
        this.activeSnapVisual = { x: mag.anchorX, y: mag.anchorY, label: 'KHỚP PORT 0mm' };
        return candidate;
      }
    }
    this.activeSnapVisual = null;
    return candidate;
  }

  _findTopPartAt(wx, wy) {
    const parts = this.store.factory.parts;
    for (let i = parts.length - 1; i >= 0; i--) {
      const p = parts[i];
      if (this.store.getPartDisplayState(p) === 'hidden') continue;
      if (hitTestPart2D(p, wx, wy, 80)) return p;
    }
    return null;
  }

  finishActiveDraft() {
    if (this.polyDraft && this.polyDraft.length >= 2) {
      this.store.snapshot();
      const isWalk = this.store.activeTool === 'walkway';
      this.store.factory.paths.push({
        id: uid(isWalk ? 'walk' : 'wall'),
        kind: isWalk ? 'walkway' : 'wall',
        layer: isWalk ? '2_WALKWAY' : '1_COLUMN_WALL',
        zoneId: this.store.activeZoneId,
        width: isWalk ? 2400 : 240,
        height: isWalk ? 20 : 4200,
        points: [...this.polyDraft]
      });
      this.polyDraft = null;
      this.store.emit('geometry');
    } else {
      this.polyDraft = null;
      this.requestDraw();
    }
  }

  _bindEvents() {
    window.addEventListener('keydown', (e) => {
      if (e.target.matches('input, textarea, select')) return;
      if (e.code === 'Space') this.spaceDown = true;
      if (e.key === 'r' || e.key === 'R') {
        if (this.store.activeTool === 'place') {
          this.placeRotDeg = (this.placeRotDeg + 90) % 360;
          this.requestDraw();
        }
      }
      if (e.key === 'Enter') this.finishActiveDraft();
      if (e.key === 'Escape') {
        this.polyDraft = null;
        this.measurePts = [];
        this.activeSnapVisual = null;
        if (this.store.activeTool !== 'select') {
          this.cb.onRequestTool?.('select');
        }
        this.requestDraw();
      }
    });

    window.addEventListener('keyup', (e) => {
      if (e.code === 'Space') this.spaceDown = false;
    });

    this.canvas.addEventListener('contextmenu', e => e.preventDefault());

    // Zoom mượt lấy tâm tại vị trí trỏ chuột
    this.canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      const rect = this.canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const before = this.screenToWorld(sx, sy);

      const factor = e.deltaY < 0 ? 1.16 : 1 / 1.16;
      this.zoom = Math.max(0.0018, Math.min(0.22, this.zoom * factor));

      const after = this.screenToWorld(sx, sy);
      this.camX += before.x - after.x;
      this.camY += before.y - after.y;
      this._notifyZoom();
      this.requestDraw();
    }, { passive: false });

    this.canvas.addEventListener('pointerdown', (e) => {
      const rect = this.canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const wpt = this.screenToWorld(sx, sy);
      this.mouseWorld = wpt;

      // Chuột giữa / Chuột phải / Space / Công cụ Pan -> Kéo trượt mặt bằng
      if (e.button === 1 || e.button === 2 || this.spaceDown || this.store.activeTool === 'pan') {
        // Nếu đang vẽ Tường/Lối đi mà bấm chuột phải thì kết thúc lệnh vẽ
        if (e.button === 2 && this.polyDraft) {
          this.finishActiveDraft();
          return;
        }
        this.dragState = {
          mode: 'pan',
          startSX: e.clientX,
          startSY: e.clientY,
          origCamX: this.camX,
          origCamY: this.camY
        };
        this.canvas.setPointerCapture(e.pointerId);
        return;
      }

      const tool = this.store.activeTool;

      // Công cụ Đặt Part / Cụm Assembly
      if (tool === 'place' && this.store.placingTemplate) {
        const tpl = this.store.placingTemplate;
        if (tpl.isAssembly) {
          const sp = this._snappedPoint(wpt);
          this.store.placeAssembly(tpl, sp.x, sp.y);
        } else {
          const cand = this._computePlacementCandidate(tpl, wpt.x, wpt.y);
          this.store.addPart(tpl, {
            x: cand.x,
            y: cand.y,
            rotDeg: cand.rotDeg
          });
        }
        return;
      }

      // Công cụ Kéo vẽ Băng tải điểm-tới-điểm
      if (tool === 'conveyor') {
        const p1 = this._snappedPoint(wpt);
        this.dragState = { mode: 'conveyor', startW: p1, currW: p1 };
        this.canvas.setPointerCapture(e.pointerId);
        return;
      }

      // Công cụ Vẽ Tường / Lối đi xe nâng
      if (tool === 'wall' || tool === 'walkway') {
        const anchor = this.polyDraft?.[this.polyDraft.length - 1] || null;
        const sp = this._snappedPoint(wpt, anchor);
        if (!this.polyDraft) this.polyDraft = [sp];
        else this.polyDraft.push(sp);
        this.requestDraw();
        return;
      }

      // Công cụ Thước đo DIST
      if (tool === 'measure') {
        const anchor = this.measurePts.length === 1 ? this.measurePts[0] : null;
        const sp = this._snappedPoint(wpt, anchor);
        if (this.measurePts.length !== 1) {
          this.measurePts = [sp];
        } else {
          this.measurePts = [this.measurePts[0], sp];
        }
        this.requestDraw();
        return;
      }

      // Mặc định: Công cụ SELECT (Chọn & Kéo di chuyển thiết bị hoặc Quét chọn vùng)
      const hit = this._findTopPartAt(wpt.x, wpt.y);
      if (hit) {
        if (e.shiftKey) {
          if (this.store.selectedIds.has(hit.id)) this.store.selectedIds.delete(hit.id);
          else this.store.selectedIds.add(hit.id);
        } else if (!this.store.selectedIds.has(hit.id)) {
          this.store.selectedIds = new Set([hit.id]);
        }
        this.store.emit('selection');

        const selectedParts = this.store.getSelectedParts();
        this.dragState = {
          mode: 'move',
          moved: false,
          leadId: hit.id,
          startW: wpt,
          initials: selectedParts.map(p => ({ id: p.id, x: p.x, y: p.y, rotDeg: p.rotDeg }))
        };
        this.canvas.setPointerCapture(e.pointerId);
      } else {
        if (!e.shiftKey) {
          this.store.selectedIds.clear();
          this.store.emit('selection');
        }
        this.dragState = { mode: 'box', startW: wpt, currW: wpt };
        this.canvas.setPointerCapture(e.pointerId);
      }
      this.requestDraw();
    });

    this.canvas.addEventListener('pointermove', (e) => {
      const rect = this.canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const wpt = this.screenToWorld(sx, sy);
      this.mouseWorld = wpt;
      this.cb.onCursorMove?.(wpt.x, wpt.y);

      if (!this.dragState) {
        if (
          this.store.activeTool === 'place' ||
          this.polyDraft ||
          this.measurePts.length === 1
        ) {
          this.requestDraw();
        }
        return;
      }

      if (this.dragState.mode === 'pan') {
        const dx = e.clientX - this.dragState.startSX;
        const dy = e.clientY - this.dragState.startSY;
        this.camX = this.dragState.origCamX - dx / this.zoom;
        this.camY = this.dragState.origCamY - dy / this.zoom;
        this.requestDraw();
        return;
      }

      if (this.dragState.mode === 'move') {
        const dx = wpt.x - this.dragState.startW.x;
        const dy = wpt.y - this.dragState.startW.y;
        if (!this.dragState.moved && Math.hypot(dx, dy) > 40) {
          this.store.snapshot();
          this.dragState.moved = true;
        }
        if (!this.dragState.moved) return;

        this.activeSnapVisual = null;
        const exclude = new Set(this.dragState.initials.map(i => i.id));

        if (this.dragState.initials.length === 1) {
          const init = this.dragState.initials[0];
          const p = this.store.factory.parts.find(x => x.id === init.id);
          if (p) {
            let nx = init.x + dx;
            let ny = init.y + dy;
            if (this.store.snapGrid) {
              nx = snapToGrid(nx, this.store.gridSnapStep);
              ny = snapToGrid(ny, this.store.gridSnapStep);
            }
            p.x = Math.round(nx);
            p.y = Math.round(ny);
            p.rotDeg = init.rotDeg;

            if (this.store.snapPort && p.hasInOutPorts) {
              const mag = findMagneticPortSnap(p, this.store.factory.parts, exclude);
              if (mag) {
                p.x = mag.x;
                p.y = mag.y;
                p.rotDeg = mag.rotDeg;
                this.activeSnapVisual = { x: mag.anchorX, y: mag.anchorY, label: 'KHỚP PORT 0mm' };
              }
            }
          }
        } else {
          const sdx = this.store.snapGrid ? snapToGrid(dx, this.store.gridSnapStep) : Math.round(dx);
          const sdy = this.store.snapGrid ? snapToGrid(dy, this.store.gridSnapStep) : Math.round(dy);
          for (const init of this.dragState.initials) {
            const p = this.store.factory.parts.find(x => x.id === init.id);
            if (p) {
              p.x = init.x + sdx;
              p.y = init.y + sdy;
            }
          }
        }
        this.store.emit('geometry');
        return;
      }

      if (this.dragState.mode === 'box') {
        this.dragState.currW = wpt;
        this.requestDraw();
        return;
      }

      if (this.dragState.mode === 'conveyor') {
        this.dragState.currW = this._snappedPoint(wpt, this.dragState.startW);
        this.requestDraw();
      }
    });

    this.canvas.addEventListener('pointerup', () => {
      if (!this.dragState) return;
      const ds = this.dragState;
      this.dragState = null;
      this.activeSnapVisual = null;

      if (ds.mode === 'box') {
        const minX = Math.min(ds.startW.x, ds.currW.x);
        const maxX = Math.max(ds.startW.x, ds.currW.x);
        const minY = Math.min(ds.startW.y, ds.currW.y);
        const maxY = Math.max(ds.startW.y, ds.currW.y);
        if (maxX - minX > 150 && maxY - minY > 150) {
          for (const p of this.store.factory.parts) {
            if (this.store.getPartDisplayState(p) === 'hidden') continue;
            if (p.x >= minX && p.x <= maxX && p.y >= minY && p.y <= maxY) {
              this.store.selectedIds.add(p.id);
            }
          }
          this.store.emit('selection');
        }
      } else if (ds.mode === 'conveyor') {
        const dx = ds.currW.x - ds.startW.x;
        const dy = ds.currW.y - ds.startW.y;
        const len = Math.round(Math.hypot(dx, dy));
        if (len >= 500) {
          const angle = Math.round((Math.atan2(dy, dx) * 180) / Math.PI);
          const tpl = this.store.getAllCatalog().find(c => c.tplId === 'cv-belt-3m') || {
            tplId: 'cv-custom', shape: 'conveyor', name: 'Băng tải thẳng', codePrefix: 'CV',
            layer: '3_CONVEYOR', color: '#10b981', w: 800, h: 820, hasInOutPorts: true
          };
          this.store.addPart(tpl, {
            name: `Băng tải ${(len / 1000).toFixed(1)}m`,
            x: Math.round((ds.startW.x + ds.currW.x) * 0.5),
            y: Math.round((ds.startW.y + ds.currW.y) * 0.5),
            l: len,
            rotDeg: angle
          });
        }
      } else if (ds.mode === 'move' && ds.moved) {
        this.store.emit('selection');
      }
      this.requestDraw();
    });

    this.canvas.addEventListener('dblclick', () => {
      if (this.polyDraft) this.finishActiveDraft();
    });
  }
}
