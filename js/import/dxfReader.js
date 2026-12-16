// ==========================================================================
// Bộ Đọc Bản Vẽ 2D DXF / DWG -> Ký hiệu 2D gốc + Đùn Khối 3D Thông Minh
// Hỗ trợ: LINE, LWPOLYLINE (có bulge cung tròn), POLYLINE, CIRCLE, ARC, ELLIPSE, INSERT (Block lồng nhau)
// ==========================================================================

const INSUNITS_TO_MM = {
  0: 1,       // Unitless -> mặc định hiểu là mm (cho phép đổi trên giao diện)
  1: 25.4,    // Inches
  2: 304.8,   // Feet
  4: 1,       // Millimeters
  5: 10,      // Centimeters
  6: 1000,    // Meters
  14: 100     // Decimeters
};

function bulgeToArcPoints(p1, p2, bulge, segments = 8) {
  if (!bulge || Math.abs(bulge) < 1e-5) return [p2];
  const theta = 4 * Math.atan(bulge);
  const dx = p2[0] - p1[0];
  const dy = p2[1] - p1[1];
  const chord = Math.hypot(dx, dy);
  if (chord < 1e-6) return [p2];

  const radius = chord / (2 * Math.sin(Math.abs(theta) / 2));
  const midX = (p1[0] + p2[0]) * 0.5;
  const midY = (p1[1] + p2[1]) * 0.5;
  const h = Math.sqrt(Math.max(0, radius * radius - (chord * 0.5) ** 2));
  const sign = (bulge > 0 ? 1 : -1) * (Math.abs(theta) > Math.PI ? -1 : 1);
  const nx = (-dy / chord) * sign;
  const ny = (dx / chord) * sign;
  const cx = midX + nx * h;
  const cy = midY + ny * h;

  const a0 = Math.atan2(p1[1] - cy, p1[0] - cx);
  const pts = [];
  const steps = Math.max(3, Math.min(18, Math.ceil((Math.abs(theta) / (Math.PI / 2)) * segments)));
  for (let i = 1; i <= steps; i++) {
    const a = a0 + (theta * i) / steps;
    pts.push([cx + Math.cos(a) * radius, cy + Math.sin(a) * radius]);
  }
  return pts;
}

function tokenizeDxf(text) {
  const rawLines = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const pairs = [];
  for (let i = 0; i + 1 < rawLines.length; i += 2) {
    const code = parseInt(rawLines[i].trim(), 10);
    if (Number.isNaN(code)) continue;
    pairs.push([code, rawLines[i + 1].trim()]);
  }
  return pairs;
}

function parseEntityList(pairs, startIdx, stopMarkers) {
  const entities = [];
  let i = startIdx;

  while (i < pairs.length) {
    const [c0, v0] = pairs[i];
    if (c0 === 0 && stopMarkers.has(v0)) break;
    if (c0 !== 0) { i++; continue; }

    const type = v0;
    i++;

    if (type === 'POLYLINE') {
      let flags = 0, layer = '0';
      while (i < pairs.length && pairs[i][0] !== 0) {
        const [c, v] = pairs[i++];
        if (c === 70) flags = parseInt(v, 10) || 0;
        else if (c === 8) layer = v;
      }
      const verts = [];
      while (i < pairs.length) {
        const [ct, vt] = pairs[i];
        if (ct === 0 && vt === 'SEQEND') {
          i++;
          while (i < pairs.length && pairs[i][0] !== 0) i++;
          break;
        }
        if (ct === 0 && vt === 'VERTEX') {
          i++;
          let x = 0, y = 0, bulge = 0, vFlags = 0;
          while (i < pairs.length && pairs[i][0] !== 0) {
            const [cv, vv] = pairs[i++];
            if (cv === 10) x = parseFloat(vv) || 0;
            else if (cv === 20) y = parseFloat(vv) || 0;
            else if (cv === 42) bulge = parseFloat(vv) || 0;
            else if (cv === 70) vFlags = parseInt(vv, 10) || 0;
          }
          if (!(vFlags & 16)) verts.push({ x, y, bulge });
        } else if (ct === 0) {
          break;
        } else {
          i++;
        }
      }
      if (verts.length >= 2 && !(flags & 64)) {
        entities.push({ type: 'LWPOLYLINE', layer, closed: Boolean(flags & 1), verts });
      }
      continue;
    }

    // Các entity chuẩn khác
    const ent = { type, layer: '0' };
    if (type === 'LWPOLYLINE') ent.verts = [];

    while (i < pairs.length && pairs[i][0] !== 0) {
      const [c, v] = pairs[i++];
      if (c === 8) ent.layer = v;
      else if (type === 'LINE') {
        if (c === 10) ent.x1 = parseFloat(v) || 0;
        else if (c === 20) ent.y1 = parseFloat(v) || 0;
        else if (c === 11) ent.x2 = parseFloat(v) || 0;
        else if (c === 21) ent.y2 = parseFloat(v) || 0;
      } else if (type === 'LWPOLYLINE') {
        if (c === 70) ent.closed = Boolean((parseInt(v, 10) || 0) & 1);
        else if (c === 10) ent.verts.push({ x: parseFloat(v) || 0, y: 0, bulge: 0 });
        else if (c === 20 && ent.verts.length) ent.verts[ent.verts.length - 1].y = parseFloat(v) || 0;
        else if (c === 42 && ent.verts.length) ent.verts[ent.verts.length - 1].bulge = parseFloat(v) || 0;
      } else if (type === 'CIRCLE' || type === 'ARC') {
        if (c === 10) ent.cx = parseFloat(v) || 0;
        else if (c === 20) ent.cy = parseFloat(v) || 0;
        else if (c === 40) ent.r = parseFloat(v) || 0;
        else if (c === 50) ent.a0 = parseFloat(v) || 0;
        else if (c === 51) ent.a1 = parseFloat(v) || 0;
      } else if (type === 'ELLIPSE') {
        if (c === 10) ent.cx = parseFloat(v) || 0;
        else if (c === 20) ent.cy = parseFloat(v) || 0;
        else if (c === 11) ent.mx = parseFloat(v) || 0;
        else if (c === 21) ent.my = parseFloat(v) || 0;
        else if (c === 40) ent.ratio = parseFloat(v) || 1;
        else if (c === 41) ent.t0 = parseFloat(v) || 0;
        else if (c === 42) ent.t1 = parseFloat(v) ?? Math.PI * 2;
      } else if (type === 'INSERT') {
        if (c === 2) ent.block = v;
        else if (c === 10) ent.x = parseFloat(v) || 0;
        else if (c === 20) ent.y = parseFloat(v) || 0;
        else if (c === 41) ent.sx = parseFloat(v) || 1;
        else if (c === 42) ent.sy = parseFloat(v) || 1;
        else if (c === 50) ent.rot = parseFloat(v) || 0;
        else if (c === 70) ent.cols = parseInt(v, 10) || 1;
        else if (c === 71) ent.rows = parseInt(v, 10) || 1;
        else if (c === 44) ent.colSp = parseFloat(v) || 0;
        else if (c === 45) ent.rowSp = parseFloat(v) || 0;
      }
    }

    if (['LINE', 'LWPOLYLINE', 'CIRCLE', 'ARC', 'ELLIPSE', 'INSERT'].includes(type)) {
      entities.push(ent);
    }
  }

  return { entities, nextIdx: i };
}

/**
 * Phân tích toàn bộ nội dung ASCII DXF thành danh sách Blocks + Entities + Đơn vị gốc
 */
export function parseDxfDocument(dxfText) {
  const pairs = tokenizeDxf(dxfText);
  let insunits = 0;
  const blocks = {};
  let modelEntities = [];

  let i = 0;
  while (i < pairs.length) {
    const [c, v] = pairs[i];
    if (c === 0 && v === 'SECTION' && i + 1 < pairs.length && pairs[i + 1][0] === 2) {
      const secName = pairs[i + 1][1];
      i += 2;

      if (secName === 'HEADER') {
        while (i < pairs.length && !(pairs[i][0] === 0 && pairs[i][1] === 'ENDSEC')) {
          if (pairs[i][0] === 9 && pairs[i][1] === '$INSUNITS' && i + 1 < pairs.length) {
            insunits = parseInt(pairs[i + 1][1], 10) || 0;
          }
          i++;
        }
      } else if (secName === 'BLOCKS') {
        while (i < pairs.length && !(pairs[i][0] === 0 && pairs[i][1] === 'ENDSEC')) {
          if (pairs[i][0] === 0 && pairs[i][1] === 'BLOCK') {
            i++;
            let name = '', bx = 0, by = 0;
            while (i < pairs.length && pairs[i][0] !== 0) {
              const [cb, vb] = pairs[i++];
              if (cb === 2 || cb === 3) name = name || vb;
              else if (cb === 10) bx = parseFloat(vb) || 0;
              else if (cb === 20) by = parseFloat(vb) || 0;
            }
            const parsed = parseEntityList(pairs, i, new Set(['ENDBLK', 'ENDSEC']));
            i = parsed.nextIdx;
            if (name && !name.startsWith('*') && parsed.entities.length > 0) {
              blocks[name] = { name, bx, by, entities: parsed.entities };
            }
          } else {
            i++;
          }
        }
      } else if (secName === 'ENTITIES') {
        const parsed = parseEntityList(pairs, i, new Set(['ENDSEC']));
        modelEntities = parsed.entities;
        i = parsed.nextIdx;
      }
    }
    i++;
  }

  const blockList = Object.values(blocks)
    .map(b => ({ name: b.name, entityCount: b.entities.length }))
    .sort((a, b) => b.entityCount - a.entityCount);

  return {
    insunits,
    unitScaleMm: INSUNITS_TO_MM[insunits] || 1,
    blocks,
    blockList,
    modelEntities
  };
}

/**
 * Bung danh sách entity (bao gồm INSERT lồng nhau) thành tập các polyline & circle phẳng theo mm
 */
export function flattenDxfToPolylines(doc, blockName = null, unitScaleMm = null) {
  const scale = unitScaleMm || doc.unitScaleMm || 1;
  const polylines = []; // { pts: [[x, y], ...], closed: bool }
  const circles = [];   // [cx, cy, r]

  // Ma trận affine 2D: [a, b, tx, c, d, ty] -> x' = a*x + b*y + tx, y' = c*x + d*y + ty
  const mulMat = (M, N) => [
    M[0] * N[0] + M[1] * N[3],
    M[0] * N[1] + M[1] * N[4],
    M[0] * N[2] + M[1] * N[5] + M[2],
    M[3] * N[0] + M[4] * N[3],
    M[3] * N[1] + M[4] * N[4],
    M[3] * N[2] + M[4] * N[5] + M[5]
  ];
  const applyMat = (M, x, y) => [M[0] * x + M[1] * y + M[2], M[3] * x + M[4] * y + M[5]];

  function walk(entList, M, depth) {
    if (depth > 8) return;
    for (const e of entList) {
      if (e.type === 'LINE') {
        if (e.x1 === undefined || e.x2 === undefined) continue;
        const p1 = applyMat(M, e.x1, e.y1 || 0);
        const p2 = applyMat(M, e.x2, e.y2 || 0);
        if (Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) > 1e-3) {
          polylines.push({ pts: [p1, p2], closed: false });
        }
      } else if (e.type === 'LWPOLYLINE' && e.verts?.length >= 2) {
        const raw = [[e.verts[0].x, e.verts[0].y]];
        const count = e.verts.length;
        for (let k = 0; k < count - 1; k++) {
          const v1 = e.verts[k], v2 = e.verts[k + 1];
          raw.push(...bulgeToArcPoints([v1.x, v1.y], [v2.x, v2.y], v1.bulge));
        }
        if (e.closed && count >= 2) {
          const vLast = e.verts[count - 1], vFirst = e.verts[0];
          if (vLast.bulge) {
            raw.push(...bulgeToArcPoints([vLast.x, vLast.y], [vFirst.x, vFirst.y], vLast.bulge));
          }
        }
        polylines.push({
          pts: raw.map(([x, y]) => applyMat(M, x, y)),
          closed: Boolean(e.closed)
        });
      } else if (e.type === 'CIRCLE' && e.r > 0) {
        const c = applyMat(M, e.cx || 0, e.cy || 0);
        const sx = Math.hypot(M[0], M[3]);
        const sy = Math.hypot(M[1], M[4]);
        if (Math.abs(sx - sy) < sx * 0.05) {
          circles.push([c[0], c[1], e.r * sx]);
        }
        // Vẫn thêm polyline tròn 24 cạnh để phục vụ tìm biên dạng đùn 3D
        const pts = [];
        for (let s = 0; s < 24; s++) {
          const a = (s / 24) * Math.PI * 2;
          pts.push(applyMat(M, (e.cx || 0) + Math.cos(a) * e.r, (e.cy || 0) + Math.sin(a) * e.r));
        }
        polylines.push({ pts, closed: true, isCircle: true });
      } else if (e.type === 'ARC' && e.r > 0) {
        let a0 = ((e.a0 || 0) * Math.PI) / 180;
        let a1 = ((e.a1 || 0) * Math.PI) / 180;
        while (a1 <= a0) a1 += Math.PI * 2;
        const span = a1 - a0;
        const steps = Math.max(4, Math.ceil((span / (Math.PI * 2)) * 24));
        const pts = [];
        for (let s = 0; s <= steps; s++) {
          const a = a0 + (span * s) / steps;
          pts.push(applyMat(M, (e.cx || 0) + Math.cos(a) * e.r, (e.cy || 0) + Math.sin(a) * e.r));
        }
        polylines.push({ pts, closed: false });
      } else if (e.type === 'ELLIPSE') {
        const mx = e.mx || 1, my = e.my || 0;
        const rx = Math.hypot(mx, my);
        const ry = rx * (e.ratio || 1);
        const rot = Math.atan2(my, mx);
        const cr = Math.cos(rot), sr = Math.sin(rot);
        let t0 = e.t0 ?? 0, t1 = e.t1 ?? Math.PI * 2;
        if (t1 <= t0) t1 += Math.PI * 2;
        const closed = Math.abs(t1 - t0 - Math.PI * 2) < 1e-2;
        const steps = 24;
        const pts = [];
        for (let s = 0; s <= (closed ? steps - 1 : steps); s++) {
          const t = t0 + ((t1 - t0) * s) / steps;
          const lx = Math.cos(t) * rx, ly = Math.sin(t) * ry;
          pts.push(applyMat(M, (e.cx || 0) + lx * cr - ly * sr, (e.cy || 0) + lx * sr + ly * cr));
        }
        polylines.push({ pts, closed });
      } else if (e.type === 'INSERT' && e.block && doc.blocks[e.block]) {
        const blk = doc.blocks[e.block];
        const sx = e.sx ?? 1, sy = e.sy ?? 1;
        const rad = ((e.rot || 0) * Math.PI) / 180;
        const c = Math.cos(rad), s = Math.sin(rad);
        const cols = Math.max(1, e.cols || 1), rows = Math.max(1, e.rows || 1);

        for (let r = 0; r < rows; r++) {
          for (let col = 0; col < cols; col++) {
            const ox = (e.x || 0) + col * (e.colSp || 0) * c - r * (e.rowSp || 0) * s;
            const oy = (e.y || 0) + col * (e.colSp || 0) * s + r * (e.rowSp || 0) * c;
            // T * R * S * (-basePoint)
            const a = c * sx, b = -s * sy;
            const d = s * sx, f = c * sy;
            const tx = ox - (a * blk.bx + b * blk.by);
            const ty = oy - (d * blk.bx + f * blk.by);
            walk(blk.entities, mulMat(M, [a, b, tx, d, f, ty]), depth + 1);
          }
        }
      }
    }
  }

  const rootEnts = blockName && doc.blocks[blockName]
    ? doc.blocks[blockName].entities
    : (doc.modelEntities.length ? doc.modelEntities : (Object.values(doc.blocks)[0]?.entities || []));

  // Chuyển sang mm và lật trục +Y CAD thành trục mặt bằng (+Y hướng xuống như 2D Web)
  walk(rootEnts, [scale, 0, 0, 0, -scale, 0], 0);

  // Đưa tâm khung bao về (0, 0)
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const pl of polylines) {
    for (const [x, y] of pl.pts) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  if (!Number.isFinite(minX)) {
    throw new Error('File DXF không có nét hình học 2D nào đọc được.');
  }

  const cx = (minX + maxX) * 0.5;
  const cy = (minY + maxY) * 0.5;
  for (const pl of polylines) {
    for (const pt of pl.pts) {
      pt[0] = Math.round((pt[0] - cx) * 10) / 10;
      pt[1] = Math.round((pt[1] - cy) * 10) / 10;
    }
  }
  for (const c of circles) {
    c[0] = Math.round((c[0] - cx) * 10) / 10;
    c[1] = Math.round((c[1] - cy) * 10) / 10;
    c[2] = Math.round(c[2] * 10) / 10;
  }

  // Giữ kích thước ký hiệu 2D gọn nhẹ (tối đa 450 nét quan trọng nhất nếu bản vẽ quá dày)
  let symPolys = polylines.filter(p => !p.isCircle);
  if (symPolys.length > 450) {
    symPolys = [...symPolys]
      .sort((a, b) => polyLength(b.pts) - polyLength(a.pts))
      .slice(0, 450);
  }

  const symbol2d = {
    polylines: symPolys.map(p => ({
      pts: p.pts,
      closed: p.closed
    })),
    circles: circles.slice(0, 120)
  };

  return {
    l: Math.max(50, Math.round(maxX - minX)),
    w: Math.max(50, Math.round(maxY - minY)),
    polylines,
    symbol2d
  };
}

function polyLength(pts) {
  let s = 0;
  for (let i = 1; i < pts.length; i++) {
    s += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  }
  return s;
}

function signedArea(pts) {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p1 = pts[i], p2 = pts[(i + 1) % pts.length];
    a += p1[0] * p2[1] - p2[0] * p1[1];
  }
  return a * 0.5;
}

function pointInPoly(pt, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0], yi = poly[i][1];
    const xj = poly[j][0], yj = poly[j][1];
    const intersect = ((yi > pt[1]) !== (yj > pt[1])) &&
      (pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi + 1e-12) + xi);
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * Nối các đoạn LINE rời rạc trùng đầu-cuối thành các đường khép kín (Tolerance 2mm)
 */
function stitchClosedLoops(polylines, tol = 2.5) {
  const loops = [];
  const openSegs = [];

  for (const pl of polylines) {
    if (pl.pts.length < 2) continue;
    const first = pl.pts[0], last = pl.pts[pl.pts.length - 1];
    if (pl.closed || (pl.pts.length >= 3 && Math.hypot(first[0] - last[0], first[1] - last[1]) <= tol)) {
      const clean = pl.pts.slice();
      if (Math.hypot(first[0] - last[0], first[1] - last[1]) <= tol && clean.length > 3) clean.pop();
      if (clean.length >= 3) loops.push(clean);
    } else {
      openSegs.push(pl.pts.slice());
    }
  }

  // Ghép nối các chuỗi mở chạm nhau thành vòng kín (giới hạn 300 chuỗi để chạy tức thì)
  const pool = openSegs.slice(0, 300);
  const used = new Array(pool.length).fill(false);

  for (let i = 0; i < pool.length; i++) {
    if (used[i]) continue;
    used[i] = true;
    const chain = pool[i].slice();
    let extended = true;
    while (extended) {
      extended = false;
      const tail = chain[chain.length - 1];
      for (let j = 0; j < pool.length; j++) {
        if (used[j]) continue;
        const cand = pool[j];
        const h = cand[0], t = cand[cand.length - 1];
        if (Math.hypot(tail[0] - h[0], tail[1] - h[1]) <= tol) {
          used[j] = true;
          chain.push(...cand.slice(1));
          extended = true;
          break;
        }
        if (Math.hypot(tail[0] - t[0], tail[1] - t[1]) <= tol) {
          used[j] = true;
          chain.push(...cand.slice(0, -1).reverse());
          extended = true;
          break;
        }
      }
    }
    if (chain.length >= 4 && Math.hypot(chain[0][0] - chain[chain.length - 1][0], chain[0][1] - chain[chain.length - 1][1]) <= tol * 2) {
      chain.pop();
      loops.push(chain);
    }
  }

  return loops
    .map(pts => ({ pts, area: Math.abs(signedArea(pts)) }))
    .filter(l => l.area > 25)
    .sort((a, b) => b.area - a.area);
}

/**
 * Đùn bản vẽ 2D đã bóc tách thành khối 3D Three.js (đơn vị: mét, Y-up, đáy tại Y=0)
 * - Vòng kín lớn thành thân khối đặc (giữ lỗ thủng bên trong!)
 * - Các nét chi tiết bên trong / nét hở được dựng thành gờ nổi kỹ thuật trên mặt khối
 */
export function buildExtrudedGroupFromDxf2D(THREE, flat2d, heightMm = 800, colorHex = '#38bdf8') {
  const MM = 0.001;
  const H = Math.max(40, heightMm) * MM;
  const group = new THREE.Group();
  const mainMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(colorHex),
    roughness: 0.55,
    metalness: 0.15
  });
  const trimMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(colorHex).offsetHSL(0, 0, -0.14),
    roughness: 0.5,
    metalness: 0.2
  });

  const loops = stitchClosedLoops(flat2d.polylines);
  const totalBoxArea = flat2d.l * flat2d.w;
  let solidBuilt = false;

  if (loops.length > 0 && loops[0].area >= totalBoxArea * 0.08) {
    // Lấy các vòng bao ngoài (không nằm bên trong vòng lớn hơn) và gán các vòng con làm lỗ (holes)
    const outers = [];
    for (const lp of loops.slice(0, 24)) {
      const parent = outers.find(o => pointInPoly(lp.pts[0], o.pts));
      if (parent) {
        if (lp.area >= parent.area * 0.01 && parent.holes.length < 12) {
          parent.holes.push(lp.pts);
        }
      } else {
        outers.push({ pts: lp.pts, area: lp.area, holes: [] });
      }
    }

    for (const o of outers.slice(0, 10)) {
      try {
        const shape = new THREE.Shape(o.pts.map(([x, y]) => new THREE.Vector2(x * MM, -y * MM)));
        for (const hPts of o.holes) {
          shape.holes.push(new THREE.Path(hPts.map(([x, y]) => new THREE.Vector2(x * MM, -y * MM))));
        }
        const geo = new THREE.ExtrudeGeometry(shape, { depth: H, bevelEnabled: false, curveSegments: 8 });
        geo.rotateX(-Math.PI / 2); // Đưa hướng đùn +Z sang +Y (chiều cao đứng)
        const mesh = new THREE.Mesh(geo, mainMat);
        group.add(mesh);
        solidBuilt = true;
      } catch (_) {
        // Bỏ qua vòng tự cắt lỗi
      }
    }
  }

  // Nếu block AutoCAD toàn nét rời không khép kín -> dựng các thanh vách 3D dọc theo từng nét vẽ!
  const ribThickness = Math.max(0.025, Math.min(flat2d.l, flat2d.w) * MM * 0.03);
  const unitBox = new THREE.BoxGeometry(1, 1, 1);

  if (!solidBuilt) {
    // Tấm đế mỏng giữ hình tổng thể + các nét dựng thành thành vách cao H
    const base = new THREE.Mesh(unitBox, trimMat);
    base.scale.set(flat2d.l * MM, Math.min(0.05, H * 0.15), flat2d.w * MM);
    base.position.set(0, Math.min(0.025, H * 0.075), 0);
    group.add(base);

    for (const pl of flat2d.symbol2d.polylines.slice(0, 260)) {
      for (let i = 0; i < pl.pts.length - 1; i++) {
        const [x1, y1] = pl.pts[i], [x2, y2] = pl.pts[i + 1];
        const segLen = Math.hypot(x2 - x1, y2 - y1) * MM;
        if (segLen < 0.01) continue;
        const m = new THREE.Mesh(unitBox, mainMat);
        m.scale.set(segLen, H, ribThickness);
        m.position.set(((x1 + x2) * 0.5) * MM, H * 0.5, ((y1 + y2) * 0.5) * MM);
        m.rotation.y = -Math.atan2(y2 - y1, x2 - x1);
        group.add(m);
      }
    }
  } else {
    // Khối đặc đã có -> dập nổi các nét chi tiết bên trong lên mặt trên để nhìn rõ chi tiết CAD!
    const reliefH = Math.min(0.03, H * 0.06);
    for (const pl of flat2d.symbol2d.polylines.slice(0, 160)) {
      for (let i = 0; i < pl.pts.length - 1; i++) {
        const [x1, y1] = pl.pts[i], [x2, y2] = pl.pts[i + 1];
        const segLen = Math.hypot(x2 - x1, y2 - y1) * MM;
        if (segLen < 0.02) continue;
        const m = new THREE.Mesh(unitBox, trimMat);
        m.scale.set(segLen, reliefH, ribThickness * 0.6);
        m.position.set(((x1 + x2) * 0.5) * MM, H + reliefH * 0.5, ((y1 + y2) * 0.5) * MM);
        m.rotation.y = -Math.atan2(y2 - y1, x2 - x1);
        group.add(m);
      }
    }
  }

  return group;
}
