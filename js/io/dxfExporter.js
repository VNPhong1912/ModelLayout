// ==========================================================================
// Bộ Sinh File AutoCAD .DXF Chuẩn Kỹ Thuật Tỷ Lệ 1:1 (Đơn vị: mm)
// Tương thích 100% AutoCAD 2000..2026, ZWCAD, GstarCAD, SolidWorks, LibreCAD
// Hỗ trợ: Chia 8 Layer màu ACI, Tiếng Việt Unicode (\U+XXXX), Đảo trục Y đúng chiều bản vẽ
// ==========================================================================

import { degToRad } from '../core/snap.js';
import { getParametricModuleForPart } from '../parts/registry.js';
import { BELT_CONVEYOR_1M_MODULE } from '../parts/beltConveyor1m.js';

/**
 * Mã hóa chuỗi Tiếng Việt sang chuẩn Unicode Escape \U+XXXX của AutoCAD
 * để mở trên mọi phiên bản AutoCAD không bao giờ bị lỗi font chữ!
 */
export function encodeAutoCadUnicode(str) {
  let out = '';
  for (const ch of String(str || '')) {
    const code = ch.codePointAt(0);
    if (code >= 32 && code <= 126) {
      out += ch;
    } else if (code > 126) {
      out += `\\U+${code.toString(16).toUpperCase().padStart(4, '0')}`;
    }
  }
  return out;
}

class DxfWriter {
  constructor() {
    this.lines = [];
  }

  pair(code, val) {
    this.lines.push(String(code), String(val));
  }

  line(layer, x1, y1, x2, y2, ltype = 'CONTINUOUS') {
    this.pair(0, 'LINE');
    this.pair(8, layer);
    this.pair(6, ltype);
    this.pair(10, x1.toFixed(2));
    this.pair(20, y1.toFixed(2));
    this.pair(30, '0.0');
    this.pair(11, x2.toFixed(2));
    this.pair(21, y2.toFixed(2));
    this.pair(31, '0.0');
  }

  polyline(layer, pts, closed = false, ltype = 'CONTINUOUS') {
    if (pts.length < 2) return;
    this.pair(0, 'POLYLINE');
    this.pair(8, layer);
    this.pair(6, ltype);
    this.pair(66, 1);
    this.pair(10, '0.0');
    this.pair(20, '0.0');
    this.pair(30, '0.0');
    this.pair(70, closed ? 1 : 0);

    for (const p of pts) {
      this.pair(0, 'VERTEX');
      this.pair(8, layer);
      this.pair(10, p.x.toFixed(2));
      this.pair(20, p.y.toFixed(2));
      this.pair(30, '0.0');
    }
    this.pair(0, 'SEQEND');
    this.pair(8, layer);
  }

  circle(layer, cx, cy, r) {
    this.pair(0, 'CIRCLE');
    this.pair(8, layer);
    this.pair(10, cx.toFixed(2));
    this.pair(20, cy.toFixed(2));
    this.pair(30, '0.0');
    this.pair(40, r.toFixed(2));
  }

  text(layer, x, y, height, content, rotDeg = 0, centerAlign = false) {
    const encoded = encodeAutoCadUnicode(content);
    this.pair(0, 'TEXT');
    this.pair(8, layer);
    this.pair(10, x.toFixed(2));
    this.pair(20, y.toFixed(2));
    this.pair(30, '0.0');
    this.pair(40, height.toFixed(2));
    this.pair(1, encoded);
    this.pair(50, rotDeg.toFixed(2));
    if (centerAlign) {
      this.pair(72, 1); // Canh giữa ngang
      this.pair(73, 2); // Canh giữa dọc
      this.pair(11, x.toFixed(2));
      this.pair(21, y.toFixed(2));
      this.pair(31, '0.0');
    }
  }

  toString() {
    return this.lines.join('\r\n') + '\r\n';
  }
}

export function generateFactoryDXF(store, scope = 'visible') {
  const fac = store.factory;
  const meta = fac.meta;
  const H = meta.depth;
  // Đảo trục Y của màn hình Web sang trục +Y hướng lên của AutoCAD để bản vẽ không bị lộn ngược!
  const cadY = (wy) => H - wy;

  const w = new DxfWriter();

  // ==================== 1. HEADER SECTION ====================
  w.pair(0, 'SECTION');
  w.pair(2, 'HEADER');
  w.pair(9, '$ACADVER');
  w.pair(1, 'AC1009'); // Chuẩn R12 phổ quát, mở không lỗi trên 100% phần mềm CAD/CAM
  w.pair(9, '$INSUNITS');
  w.pair(70, 4);       // 4 = Millimeters (1 unit = 1 mm)
  w.pair(9, '$EXTMIN');
  w.pair(10, '-3000.0');
  w.pair(20, '-3000.0');
  w.pair(30, '0.0');
  w.pair(9, '$EXTMAX');
  w.pair(10, (meta.width + 3000).toFixed(1));
  w.pair(20, (meta.depth + 3000).toFixed(1));
  w.pair(30, '6000.0');
  w.pair(0, 'ENDSEC');

  // ==================== 2. TABLES SECTION (LTYPE & LAYERS) ====================
  w.pair(0, 'SECTION');
  w.pair(2, 'TABLES');

  // Bảng kiểu đường nét (CONTINUOUS & DASHED)
  w.pair(0, 'TABLE');
  w.pair(2, 'LTYPE');
  w.pair(70, 2);

  w.pair(0, 'LTYPE');
  w.pair(2, 'CONTINUOUS');
  w.pair(70, 0);
  w.pair(3, 'Solid line');
  w.pair(72, 65);
  w.pair(73, 0);
  w.pair(40, '0.0');

  w.pair(0, 'LTYPE');
  w.pair(2, 'DASHED');
  w.pair(70, 0);
  w.pair(3, '__ __ __ __');
  w.pair(72, 65);
  w.pair(73, 2);
  w.pair(40, '1000.0');
  w.pair(49, '600.0');
  w.pair(49, '-400.0');

  w.pair(0, 'ENDTAB');

  // Bảng CAD Layers
  w.pair(0, 'TABLE');
  w.pair(2, 'LAYER');
  w.pair(70, store.layers.length + 1);

  w.pair(0, 'LAYER');
  w.pair(2, '0');
  w.pair(70, 0);
  w.pair(62, 7);
  w.pair(6, 'CONTINUOUS');

  for (const lay of store.layers) {
    w.pair(0, 'LAYER');
    w.pair(2, lay.id);
    w.pair(70, 0);
    w.pair(62, lay.aci || 7);
    w.pair(6, lay.id === '0_GRID_AXIS' || lay.id === '2_WALKWAY' ? 'DASHED' : 'CONTINUOUS');
  }

  w.pair(0, 'ENDTAB');
  w.pair(0, 'ENDSEC');

  // ==================== 3. ENTITIES SECTION ====================
  w.pair(0, 'SECTION');
  w.pair(2, 'ENTITIES');

  // 3.1. Hệ Lưới Trục Cột Nhà Xưởng (Trục 1..N & Trục A..Z)
  if (scope === 'all' || store.isLayerVisible('0_GRID_AXIS')) {
    const cols = Math.floor(meta.width / meta.gridStepX);
    for (let i = 0; i <= cols; i++) {
      const x = i * meta.gridStepX;
      w.line('0_GRID_AXIS', x, cadY(-1800), x, cadY(meta.depth + 1200), 'DASHED');
      w.circle('0_GRID_AXIS', x, cadY(-2600), 750);
      w.text('8_TEXT_DIM', x, cadY(-2600), 550, String(i + 1), 0, true);
    }

    const rows = Math.floor(meta.depth / meta.gridStepY);
    for (let j = 0; j <= rows; j++) {
      const y = j * meta.gridStepY;
      w.line('0_GRID_AXIS', -1800, cadY(y), meta.width + 1200, cadY(y), 'DASHED');
      w.circle('0_GRID_AXIS', -2600, cadY(y), 750);
      w.text('8_TEXT_DIM', -2600, cadY(y), 550, String.fromCharCode(65 + j), 0, true);
    }
  }

  // 3.1b. Các tấm sàn tự tạo (Slabs) kèm nhãn loại sàn (Gạch 60x60, Epoxy ESD, Tôn nhám...)
  for (const s of fac.slabs || []) {
    const sPts = [
      { x: s.x, y: cadY(s.y) },
      { x: s.x + s.w, y: cadY(s.y) },
      { x: s.x + s.w, y: cadY(s.y + s.d) },
      { x: s.x, y: cadY(s.y + s.d) }
    ];
    w.polyline('1_COLUMN_WALL', sPts, true);
    const surfLabel = s.surface === 'tile'
      ? `SAN GACH ${Math.round((s.tileW || 600) / 10)}x${Math.round((s.tileL || 600) / 10)}CM`
      : s.surface === 'epoxy_esd' ? 'SAN EPOXY TINH DIEN ESD'
      : s.surface === 'checker_metal' ? 'SAN KIM LOAI CHONG TRUOT'
      : s.surface.toUpperCase();
    w.text('8_TEXT_DIM', s.x + 400, cadY(s.y + s.d - 500), 280, `${s.name} - ${surfLabel}`, 0, false);
  }

  // 3.2. Tường Xưởng & Hành lang Xe nâng (Paths)
  for (const path of fac.paths || []) {
    if (scope === 'visible' && store.getPathDisplayState(path) !== 'full') continue;
    if (!path.points || path.points.length < 2) continue;

    if (path.kind === 'walkway') {
      const halfW = (path.width || 2400) * 0.5;
      for (let i = 0; i < path.points.length - 1; i++) {
        const a = path.points[i];
        const b = path.points[i + 1];
        const len = Math.hypot(b.x - a.x, b.y - a.y);
        if (len < 10) continue;
        const nx = -(b.y - a.y) / len;
        const ny = (b.x - a.x) / len;
        w.line('2_WALKWAY', a.x + nx * halfW, cadY(a.y + ny * halfW), b.x + nx * halfW, cadY(b.y + ny * halfW), 'DASHED');
        w.line('2_WALKWAY', a.x - nx * halfW, cadY(a.y - ny * halfW), b.x - nx * halfW, cadY(b.y - ny * halfW), 'DASHED');
      }
    } else {
      const pts = path.points.map(p => ({ x: p.x, y: cadY(p.y) }));
      w.polyline('1_COLUMN_WALL', pts, false);
    }
  }

  // 3.3. Toàn bộ Thiết bị / Part chuẩn kích thước 1:1 (mm)
  for (const part of fac.parts) {
    if (scope === 'visible' && store.getPartDisplayState(part) !== 'full') continue;

    const rad = degToRad(part.rotDeg || 0);
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const hl = part.l * 0.5;
    const hw = part.w * 0.5;

    const toWorldCad = (lx, ly) => ({
      x: part.x + lx * cos - ly * sin,
      y: cadY(part.y + lx * sin + ly * cos)
    });

    const layer = part.layer || '4_MACHINE';
    const paramMod = getParametricModuleForPart(part) || (part.shape === 'conveyor' ? BELT_CONVEYOR_1M_MODULE : null);
    const libDef = part.libId ? store.libraryById?.[part.libId] : null;
    const sym = paramMod ? paramMod.build2D(part) : libDef?.symbol2d;
    const hasTrueSym = sym && ((sym.polylines && sym.polylines.length) || (sym.circles && sym.circles.length));

    if (hasTrueSym) {
      // Xuất đúng nét vẽ 2D gốc của Module cơ khí chi tiết hoặc Part thư viện
      const sx = paramMod ? 1 : part.l / Math.max(1, libDef.size?.l || part.l);
      const sy = paramMod ? 1 : part.w / Math.max(1, libDef.size?.w || part.w);
      for (const pl of sym.polylines || []) {
        if (!pl.pts || pl.pts.length < 2) continue;
        if (pl.pts.length === 2 && !pl.closed) {
          const p1 = toWorldCad(pl.pts[0][0] * sx, pl.pts[0][1] * sy);
          const p2 = toWorldCad(pl.pts[1][0] * sx, pl.pts[1][1] * sy);
          w.line(layer, p1.x, p1.y, p2.x, p2.y);
        } else {
          const worldPts = pl.pts.map(([px, py]) => toWorldCad(px * sx, py * sy));
          w.polyline(layer, worldPts, Boolean(pl.closed));
        }
      }
      for (const [cx, cy, r] of sym.circles || []) {
        const c = toWorldCad(cx * sx, cy * sy);
        w.circle(layer, c.x, c.y, r * ((sx + sy) * 0.5));
      }
    } else {
      const corners = [
        toWorldCad(-hl, -hw),
        toWorldCad(hl, -hw),
        toWorldCad(hl, hw),
        toWorldCad(-hl, hw)
      ];
      w.polyline(layer, corners, true);

      // Ký hiệu chi tiết bên trong khối CAD
      if (part.shape === 'conveyor') {
        const a0 = toWorldCad(-Math.min(hl * 0.5, 900), 0);
        const a1 = toWorldCad(Math.min(hl * 0.5, 900), 0);
        const ah1 = toWorldCad(Math.min(hl * 0.5, 900) - 320, -220);
        const ah2 = toWorldCad(Math.min(hl * 0.5, 900) - 320, 220);
        w.line(layer, a0.x, a0.y, a1.x, a1.y);
        w.line(layer, a1.x, a1.y, ah1.x, ah1.y);
        w.line(layer, a1.x, a1.y, ah2.x, ah2.y);
      } else if (part.shape === 'robot') {
        w.circle(layer, part.x, cadY(part.y), Math.min(hl, hw) * 0.8);
      } else if (part.shape === 'workstation' && part.workers > 0) {
        const op = toWorldCad(0, -hw - 320);
        w.circle(layer, op.x, op.y, 240);
      } else {
        w.line(layer, corners[0].x, corners[0].y, corners[2].x, corners[2].y);
      }
    }

    // Ghi Mã & Kích thước lên Layer 8_TEXT_DIM
    if (part.shape !== 'conveyor' && part.shape !== 'column') {
      const cadRot = -(part.rotDeg || 0);
      const textH = Math.max(140, Math.min(320, Math.min(part.l, part.w) * 0.18));
      w.text('8_TEXT_DIM', part.x, cadY(part.y), textH, `${part.code} (${part.l}x${part.w})`, cadRot, true);
    }
  }

  // Khung tên bản vẽ ở góc dưới trái
  w.text(
    '8_TEXT_DIM',
    0,
    cadY(meta.depth + 2500),
    700,
    `${meta.name} — DON VI: MM (1:1) — XUAT TU FACTORYCAD 3D`,
    0,
    false
  );

  w.pair(0, 'ENDSEC');
  w.pair(0, 'EOF');

  return w.toString();
}
