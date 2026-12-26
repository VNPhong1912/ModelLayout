// ==========================================================================
// CÁC MODULE BĂNG TẢI THAM SỐ CAO CẤP (CO GIÃN KHÔNG MÉO TỶ LỆ + CONG ĐỘNG)
// 1. pth_chain_conveyor       : Băng tải PTH 2 dải dây xích 2 bên (hở giữa)
// 2. wheel_manual_conveyor    : Băng tải bánh xe nhựa đen thủ công (KHÔNG motor)
// 3. jig_return_horiz_conveyor: Băng tải hồi Jig dọc (SMT 0.80m)
// 3b. jig_xfer_cross_conveyor : Băng tải chuyển Jig ngang 90° (SMT 0.80m)
// 4. ball_transfer_table      : Bàn băng tải bi lăn kim loại thủ công (Dài × Rộng)
// 5. curved_conveyor          : Băng tải cong tham số (chỉnh Góc 30°–180° + Bán kính + Rộng)
// 6. roller_2m_conveyor       : Băng tải con lăn công nghiệp 2m (Roller Conveyor)
// 7. gate_pass_conveyor       : Cổng gập băng tải cho OP đi qua (Pass-Through Gate)
// 8. transfer_t_conveyor      : Bàn chuyển hướng chữ T 90° (T-Diverter)
// ==========================================================================

import { getMechanicalMaterials } from './materials.js';
import {
  normalizeAccessories,
  getConveyorSlopeMetrics,
  buildConveyorAccessories2D,
  buildConveyorAccessoriesStandalone
} from './conveyorAccessories.js';
import { mergeConveyorStaticMeshes, buildConveyorStaticAccSig } from './beltConveyor1m.js';

const MM = 0.001;
const _specMatCache = new WeakMap();

function getSpecializedMats(THREE) {
  let pool = _specMatCache.get(THREE);
  if (pool) return pool;
  const mk = (hex, metalness, roughness) => {
    const mat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(hex),
      metalness,
      roughness,
      envMapIntensity: metalness >= 0.5 ? 1.08 : 0.74
    });
    mat.userData = { ...(mat.userData || {}), _sharedCached: true };
    return mat;
  };
  pool = {
    rollerTeal: mk('#0f5c5c', 0.36, 0.38),
    transferTeal: mk('#0d6e6e', 0.34, 0.38),
    rollerFrameWhite: mk('#e4e7ec', 0.12, 0.36)
  };
  _specMatCache.set(THREE, pool);
  return pool;
}

function _deckSig(part) {
  return part?.deckPos || (part?.upperDeck ? 'upper' : 'floor');
}

const isAccReturnPart = (p) =>
  String(p?.assetId || '') === 'CNV_JIG_RETURN_01' || Boolean(p?.traits?.is_return_conveyor);

function addBox(THREE, group, sx, sy, sz, x, y, z, mat) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), mat);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  group.add(m);
  return m;
}

function addCyl(THREE, group, r, h, x, y, z, mat, axis = 'y', segs = 14) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, segs), mat);
  if (axis === 'x') m.rotation.z = Math.PI / 2;
  else if (axis === 'z') m.rotation.x = Math.PI / 2;
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  group.add(m);
  return m;
}

/**
 * Cặp chân khung tăng chỉnh dạng ống lồng tỷ lệ chuẩn cơ khí (H từ 220mm đến 1800mm).
 * Không dùng cao độ thanh giằng cố định 0.22/0.24m để băng tải thấp không cấn động cơ
 * và băng tải cao (>1.05m) tự động bổ sung thanh giằng tăng cứng phía trên.
 */
function addProportionalConveyorLegPair(THREE, g, x, halfZ, legTopY, mats, opts = {}) {
  const safeTopY = Math.max(0.062, legTopY);
  const footStemH = Math.min(0.068, Math.max(0.022, safeTopY * 0.30));
  const postH = Math.max(0.04, safeTopY - footStemH);
  const postW = opts.postW ?? 0.040;
  const matPost = opts.matPost || mats.aluminum;
  const matFoot = opts.matFoot || mats.rubberBlack;
  const matCross = opts.matCross || mats.galvanizedSteel;
  const matGusset = opts.matGusset || mats.castAluminum;
  const gussetH = Math.min(0.052, postH * 0.65);

  for (const side of [-1, 1]) {
    const lz = side * halfZ;
    // Đế cao su chống trượt đặt sát mặt sàn (y = 0.011, cao 0.022m)
    addCyl(THREE, g, 0.026, 0.022, x, 0.011, lz, matFoot, 'y', 12);
    // Ty ren tăng chỉnh Inox
    addCyl(THREE, g, 0.008, footStemH, x, footStemH * 0.5, lz, mats.stainless, 'y', 10);
    // Đai ốc khóa lục giác hãm chân tăng chỉnh
    addCyl(THREE, g, 0.014, 0.010, x, Math.max(0.024, footStemH - 0.006), lz, mats.galvanizedSteel, 'y', 6);
    // Ống trụ đứng ngoài (40x40 hoặc 36x36)
    addBox(THREE, g, postW, postH, postW, x, footStemH + postH * 0.5, lz, matPost);
    if (opts.tSlot !== false && postH >= 0.07) {
      addBox(THREE, g, 0.006, postH - 0.024, 0.003, x, footStemH + postH * 0.5, lz + side * (postW * 0.5 + 0.001), mats.tSlot);
    }
    // Cổ kẹp khóa chân ống lồng phía dưới
    if (postH >= 0.055) {
      addBox(THREE, g, postW + 0.006, 0.014, postW + 0.006, x, footStemH + 0.009, lz, matGusset);
    }
    // Ke góc liên kết đỉnh chân với dầm sườn băng tải tại legTopY
    addBox(THREE, g, 0.072, gussetH, Math.max(0.028, postW - 0.006), x, safeTopY - gussetH * 0.5, lz, matGusset);
  }

  const braceSpan = Math.max(0.08, halfZ * 2 - postW);
  const hasLowerBrace = opts.crossBrace !== false && postH >= 0.20;
  const tieY = Math.min(footStemH + 0.16, footStemH + postH * 0.36);
  if (hasLowerBrace) {
    addBox(THREE, g, 0.034, 0.034, braceSpan, x, tieY, 0, matCross);
  }
  const hasUpperBrace = opts.crossBrace !== false && postH >= 0.78;
  const upperTieY = safeTopY - 0.08;
  if (hasUpperBrace) {
    addBox(THREE, g, 0.034, 0.034, braceSpan, x, upperTieY, 0, matGusset);
  }

  return { footStemH, postH, tieY, upperTieY, hasLowerBrace, hasUpperBrace };
}

/**
 * Biến thể cặp chân tăng chỉnh bố trí theo bán kính cho băng tải cong (30°–180°).
 */
function addProportionalCurvedLegPair(THREE, arcGroup, angleRad, rInLeg, rOutLeg, legTopY, mats, opts = {}) {
  const safeTopY = Math.max(0.062, legTopY);
  const footStemH = Math.min(0.068, Math.max(0.022, safeTopY * 0.30));
  const postH = Math.max(0.04, safeTopY - footStemH);
  const postW = opts.postW ?? 0.038;
  const matPost = opts.matPost || mats.aluminum;
  const matFoot = opts.matFoot || mats.rubberBlack;
  const matCross = opts.matCross || mats.castAluminum;
  const matGusset = opts.matGusset || mats.castAluminum;
  const gussetH = Math.min(0.050, postH * 0.65);
  const ca = Math.cos(angleRad);
  const sa = Math.sin(angleRad);

  for (const rl of [rInLeg, rOutLeg]) {
    const lx = rl * ca;
    const lz = rl * sa;
    addCyl(THREE, arcGroup, 0.025, 0.022, lx, 0.011, lz, matFoot, 'y', 12);
    addCyl(THREE, arcGroup, 0.008, footStemH, lx, footStemH * 0.5, lz, mats.stainless, 'y', 10);
    addCyl(THREE, arcGroup, 0.014, 0.010, lx, Math.max(0.024, footStemH - 0.006), lz, mats.galvanizedSteel, 'y', 6);
    const post = addBox(THREE, arcGroup, postW, postH, postW, lx, footStemH + postH * 0.5, lz, matPost);
    post.rotation.y = -angleRad;
    if (postH >= 0.055) {
      const collar = addBox(THREE, arcGroup, postW + 0.006, 0.014, postW + 0.006, lx, footStemH + 0.009, lz, matGusset);
      collar.rotation.y = -angleRad;
    }
    const gusset = addBox(THREE, arcGroup, Math.max(0.028, postW - 0.006), gussetH, 0.068, lx, safeTopY - gussetH * 0.5, lz, matGusset);
    gusset.rotation.y = -angleRad;
  }

  const midR = (rInLeg + rOutLeg) * 0.5;
  const radialSpan = Math.max(0.08, rOutLeg - rInLeg - postW);
  const hasLowerBrace = opts.crossBrace !== false && postH >= 0.20;
  const tieY = Math.min(footStemH + 0.16, footStemH + postH * 0.36);
  if (hasLowerBrace) {
    const tie = addBox(THREE, arcGroup, radialSpan, 0.032, 0.032, midR * ca, tieY, midR * sa, matCross);
    tie.rotation.y = -angleRad;
  }
  const hasUpperBrace = opts.crossBrace !== false && postH >= 0.78;
  const upperTieY = safeTopY - 0.08;
  if (hasUpperBrace) {
    const upperTie = addBox(THREE, arcGroup, radialSpan, 0.032, 0.032, midR * ca, upperTieY, midR * sa, matGusset);
    upperTie.rotation.y = -angleRad;
  }

  return { footStemH, postH, tieY, upperTieY, hasLowerBrace, hasUpperBrace };
}

function createDeckContext(THREE, g, slope, flatLm, flatHm) {
  if (!slope?.isSloped) {
    return { deck: g, deckL: flatLm, deckTopY: flatHm, isSloped: false };
  }
  const deck = new THREE.Group();
  deck.name = 'conveyor_sloped_deck';
  deck.position.set(0, slope.midHM, 0);
  deck.rotation.z = slope.slopeAngleRad;
  g.add(deck);
  return { deck, deckL: slope.slopeLenM, deckTopY: 0, isSloped: true };
}

function clampSlopedUnderY(slope, localX, localY, clearanceBelowCenter, maxLocalY) {
  if (!slope?.isSloped) return Math.max(0.065, localY);
  const sinA = Math.sin(slope.slopeAngleRad);
  const cosA = Math.max(0.85, Math.cos(slope.slopeAngleRad));
  const deckWorldY = slope.midHM + localX * sinA;
  const minCenterWorldY = 0.055 + clearanceBelowCenter;
  const curWorldY = deckWorldY + localY * cosA;
  if (curWorldY >= minCenterWorldY) return localY;
  return Math.min(maxLocalY, (minCenterWorldY - deckWorldY) / cosA);
}

function buildStraightLegBays(THREE, group, Lm, railZ, hTopM, mats, part = null, opts = {}) {
  const spacing = opts.baySpacing ?? 1.45;
  const bayCount = Math.max(2, Math.min(12, Math.round(Lm / spacing) + 1));
  const span = Math.max(0.28, Lm - (opts.endInset ?? 0.26));
  const deckPos = _deckSig(part);
  const isSlimAux = deckPos === 'upper' || deckPos === 'lower';
  const matPost = opts.matPost || mats.aluminum;
  const matCross = opts.matCross || mats.galvanizedSteel;

  if (isSlimAux) {
    const legTopY = Math.max(0.03, hTopM - 0.055);
    for (let i = 0; i < bayCount; i++) {
      const t = bayCount === 1 ? 0.5 : i / (bayCount - 1);
      const lx = -span * 0.5 + span * t;
      for (const side of [-1, 1]) {
        const lz = side * railZ;
        if (deckPos === 'lower') {
          const hangTopY = hTopM + 0.11;
          const hangH = Math.max(0.12, hangTopY - legTopY);
          addBox(THREE, group, 0.030, hangH, 0.026, lx, legTopY + hangH * 0.5, lz + side * 0.016, matPost);
          addBox(THREE, group, 0.068, 0.016, 0.044, lx, hangTopY - 0.008, lz + side * 0.004, matCross);
        } else {
          const footH = Math.max(0.025, legTopY);
          addBox(THREE, group, 0.032, footH, 0.032, lx, footH * 0.5, lz, matPost);
          addBox(THREE, group, 0.068, 0.014, 0.048, lx, 0.007, lz, matCross);
        }
      }
    }
    return null;
  }

  const slope = opts.slope;
  const isSloped = Boolean(slope?.isSloped);
  const cosA = isSloped ? Math.max(0.85, Math.cos(slope.slopeAngleRad)) : 1;
  const frameDropPerp = opts.frameDropPerp ?? 0.090;
  let lastInfo = null;
  for (let i = 0; i < bayCount; i++) {
    const t = bayCount === 1 ? 0.5 : i / (bayCount - 1);
    const lx = -span * 0.5 + span * t;
    const legTopY = isSloped
      ? Math.max(0.062, slope.heightAtLocalXM(lx) - frameDropPerp / cosA)
      : Math.max(0.062, opts.legTopY ?? (hTopM - frameDropPerp));
    lastInfo = addProportionalConveyorLegPair(THREE, group, lx, railZ, legTopY, mats, {
      matPost,
      matFoot: opts.matFoot || mats.rubberBlack,
      matCross,
      matGusset: opts.matGusset || mats.castAluminum,
      postW: opts.postW ?? 0.040,
      tSlot: opts.tSlot,
      crossBrace: opts.crossBrace
    });
  }
  return lastInfo;
}

function buildStraightConv2DSymbol(part, defaultL, defaultW, kind = 'straight', withAccessories = true) {
  const L = Math.max(450, part?.l || defaultL);
  const W = Math.max(280, part?.w || defaultW);
  const hl = L * 0.5;
  const hw = W * 0.5;
  const railT = 42;
  const innerHW = Math.max(60, hw - railT);
  const polylines = [
    { pts: [[-hl, -hw], [hl, -hw], [hl, hw], [-hl, hw]], closed: true },
    { pts: [[-hl, -innerHW], [hl, -innerHW]], closed: false },
    { pts: [[-hl, innerHW], [hl, innerHW]], closed: false }
  ];
  const circles = [];

  if (kind === 'roller' || kind === 'gate') {
    const step = kind === 'gate' ? 105 : 110;
    const margin = kind === 'gate' ? 80 : 60;
    const count = Math.max(3, Math.floor((L - margin * 2) / step) + 1);
    const span = count > 1 ? Math.min(L - margin * 2, (count - 1) * step) : 0;
    for (let i = 0; i < count; i++) {
      const rx = count === 1 ? 0 : -span * 0.5 + (span * i) / (count - 1);
      polylines.push({ pts: [[rx, -innerHW + 6], [rx, innerHW - 6]], closed: false });
    }
    if (kind === 'gate') {
      // Bản lề đầu -X và tay nâng bên +Y (+Z 3D)
      polylines.push({ pts: [[-hl + 68, -hw], [-hl + 68, hw]], closed: false });
      polylines.push({ pts: [[hl * 0.15, hw], [hl * 0.15, hw + 55], [hl * 0.65, hw + 55], [hl * 0.65, hw]], closed: false });
    }
  } else if (kind === 'transfer_t') {
    const beltSpan = Math.min(260, L * 0.25);
    for (const bx of [-beltSpan, 0, beltSpan]) {
      polylines.push({
        pts: [[bx - 24, -innerHW + 10], [bx + 24, -innerHW + 10], [bx + 24, innerHW - 10], [bx - 24, innerHW - 10]],
        closed: true
      });
    }
    // Mũi tên rẽ nhánh +Y (+Z 3D)
    polylines.push({ pts: [[0, 0], [0, hw * 0.72]], closed: false });
    polylines.push({ pts: [[-55, hw * 0.50], [0, hw * 0.72], [55, hw * 0.50]], closed: false });
  } else if (kind === 'ball') {
    const pitch = 175;
    const nx = Math.max(2, Math.min(12, Math.floor((L - 100) / pitch) + 1));
    const nz = Math.max(2, Math.min(10, Math.floor((W - 100) / pitch) + 1));
    const spanX = nx > 1 ? Math.min(L - 140, (nx - 1) * pitch) : 0;
    const spanZ = nz > 1 ? Math.min(W - 140, (nz - 1) * pitch) : 0;
    for (let ix = 0; ix < nx; ix++) {
      const bx = nx === 1 ? 0 : -spanX * 0.5 + (spanX * ix) / (nx - 1);
      for (let iz = 0; iz < nz; iz++) {
        const bz = nz === 1 ? 0 : -spanZ * 0.5 + (spanZ * iz) / (nz - 1);
        circles.push([bx, bz, 18]);
      }
    }
  } else {
    const arLen = Math.min(200, hl * 0.35);
    polylines.push({ pts: [[-arLen, 0], [arLen, 0]], closed: false });
    polylines.push({ pts: [[arLen - 65, -48], [arLen, 0], [arLen - 65, 48]], closed: false });
  }

  if (withAccessories && part) {
    const acc = normalizeAccessories(part.accessories, isAccReturnPart(part));
    const acc2d = buildConveyorAccessories2D(part, acc);
    polylines.push(...acc2d.polylines);
    circles.push(...acc2d.circles);
  }
  return { polylines, circles };
}

// ==========================================================================
// 1. BĂNG TẢI PTH 2 DẢI DÂY XÍCH 2 BÊN (CO GIÃN DÀI × RỘNG)
// ==========================================================================
export const PTH_CHAIN_MODULE = {
  moduleId: 'pth_chain_conveyor',
  tplId: 'asset:CNV_PTH_CHAIN_01',
  name: 'Băng tải PTH 2 dải dây xích 2 bên',
  build3D(THREE, part) {
    const mats = getMechanicalMaterials(THREE);
    const g = new THREE.Group();
    const slope = getConveyorSlopeMetrics(part);
    const deckPos = slope.deckPos;
    const isSlimAux = slope.isSlimAux;
    const Lm = Math.max(0.5, (part.l || 1500) * MM);
    const Wm = Math.max(0.32, (part.w || 560) * MM);
    const Hm = isSlimAux
      ? Math.max(0.10, (part.h || 110) * MM)
      : (slope.isSloped ? slope.h1M : Math.max(0.22, (part.h || 800) * MM));
    const railZ = Wm * 0.5 - 0.032;

    buildStraightLegBays(THREE, g, Lm, railZ, Hm, mats, part, {
      legTopY: Hm - 0.090,
      frameDropPerp: 0.090,
      slope,
      matPost: mats.aluminum,
      matCross: mats.galvanizedSteel,
      postW: 0.040
    });

    const { deck, deckL, deckTopY, isSloped } = createDeckContext(THREE, g, slope, Lm, Hm);

    // 2 thanh ray nhôm hở giữa (để chân linh kiện cắm xuyên lỗ PTH không vướng) + rãnh T-slot
    for (const s of [-1, 1]) {
      addBox(THREE, deck, deckL, 0.072, 0.056, 0, deckTopY - 0.054, s * railZ, mats.aluminum);
      addBox(THREE, deck, deckL - 0.02, 0.012, 0.006, 0, deckTopY - 0.054, s * (railZ + 0.029), mats.tSlot);
      // Dải máng dẫn dây xích thép đen
      addBox(THREE, deck, deckL - 0.03, 0.016, 0.026, 0, deckTopY - 0.010, s * (railZ - 0.020), mats.bearingCast);
    }

    // Mắt xích thép rải đều 1:1 dọc cả 2 dải xích (không bị kéo méo khi tăng chiều dài!)
    const linkGeo = new THREE.BoxGeometry(0.032, 0.012, 0.028);
    const step = 0.095;
    const nLinks = Math.max(4, Math.floor((deckL - 0.14) / step));
    const startX = -((nLinks - 1) * step) * 0.5;
    for (let i = 0; i < nLinks; i++) {
      const lx = startX + i * step;
      for (const s of [-1, 1]) {
        const m = new THREE.Mesh(linkGeo, mats.chainSteel);
        m.position.set(lx, deckTopY - 0.006, s * (railZ - 0.020));
        m.castShadow = true;
        deck.add(m);
      }
    }

    // Trục & nhông kéo xích 2 đầu (movable: roller_group)
    const rg = new THREE.Group();
    rg.name = 'roller_group';
    rg.userData.localAxlePivot = false;
    for (const ex of [-deckL * 0.5 + 0.04, deckL * 0.5 - 0.04]) {
      addCyl(THREE, rg, 0.013, Wm - 0.04, ex, deckTopY - 0.038, 0, mats.stainless, 'z', 12);
      for (const s of [-1, 1]) {
        addCyl(THREE, rg, 0.036, 0.022, ex, deckTopY - 0.038, s * (railZ - 0.020), mats.galvanizedSteel, 'z', 14);
      }
    }
    deck.add(rg);

    // Thanh vít me chỉnh độ rộng + tay quay mặt trước + động cơ dưới gầm (giới hạn an toàn >= 0.055m trên sàn)
    const highSign = isSloped ? (slope.h2M >= slope.h1M ? 1 : -1) : 1;
    const crankX = -highSign * Math.min(deckL * 0.34, 0.60);
    const crankY = isSlimAux
      ? Math.max(0.042, deckTopY - 0.072)
      : isSloped
        ? clampSlopedUnderY(slope, crankX, deckTopY - 0.12, 0.044, deckTopY - 0.068)
        : Math.max(0.065, deckTopY - 0.12);
    addCyl(THREE, deck, 0.011, Wm - 0.02, crankX, crankY, 0, mats.stainless, 'z', 10);
    addCyl(THREE, deck, 0.042, 0.018, crankX, crankY, Wm * 0.5 + 0.015, mats.plasticBlack, 'z', 14);

    const motX = highSign * Math.min(deckL * 0.28, 0.48);
    const isLowPth = !isSlimAux && (isSloped ? slope.minHM : Hm) < 0.45;
    const motR = (isSlimAux || isLowPth) ? 0.032 : 0.056;
    const motLen = (isSlimAux || isLowPth) ? 0.14 : 0.21;
    let motPlateY;
    let motY;
    if (isSloped) {
      motPlateY = clampSlopedUnderY(slope, motX, deckTopY - 0.116, motR + 0.026, deckTopY - 0.090);
      motY = clampSlopedUnderY(slope, motX, Math.min(motPlateY - motR - 0.008, deckTopY - 0.175), motR + 0.008, motPlateY - motR - 0.006);
    } else {
      motPlateY = isSlimAux ? 0.042 : Math.max(0.100, Hm - 0.120);
      motY = isSlimAux
        ? 0.032
        : Math.max(0.065, Math.min(motPlateY - motR - 0.008, Hm - 0.180));
    }
    addBox(THREE, deck, 0.11, 0.018, railZ * 2 + 0.02, motX, motPlateY, 0, mats.bearingCast);
    addCyl(THREE, deck, motR, motLen, motX, motY, 0, mats.motorBody, 'z', 16);
    const pthPart = part?.moduleId ? part : { ...part, moduleId: 'pth_chain_conveyor' };
    g.add(buildConveyorAccessoriesStandalone(THREE, pthPart));
    const cacheSig = `pth_chain|${Math.round(Lm * 1000)}|${Math.round(Wm * 1000)}|${slope.hStartMm}|${slope.hEndMm}|${deckPos}|${buildConveyorStaticAccSig(pthPart, isAccReturnPart(pthPart))}`;
    mergeConveyorStaticMeshes(THREE, g, cacheSig);
    return g;
  },
  build2D(part) {
    return buildStraightConv2DSymbol(part, 1500, 560, 'straight', true);
  }
};

// ==========================================================================
// 2. BĂNG TẢI BÁNH XE MÀU ĐEN THỦ CÔNG (KHÔNG ĐỘNG CƠ, OP ĐẨY TAY)
// ==========================================================================
export const WHEEL_MANUAL_MODULE = {
  moduleId: 'wheel_manual_conveyor',
  tplId: 'asset:CNV_WHEEL_MANUAL_01',
  name: 'Băng tải bánh xe đen thủ công (OP đẩy tay)',
  build3D(THREE, part) {
    const mats = getMechanicalMaterials(THREE);
    const g = new THREE.Group();
    const slope = getConveyorSlopeMetrics(part);
    const deckPos = slope.deckPos;
    const isSlimAux = slope.isSlimAux;
    const Lm = Math.max(0.5, (part.l || 1500) * MM);
    const Wm = Math.max(0.32, (part.w || 560) * MM);
    const Hm = isSlimAux
      ? Math.max(0.10, (part.h || 110) * MM)
      : (slope.isSloped ? slope.h1M : Math.max(0.22, (part.h || 800) * MM));
    const railZ = Wm * 0.5 - 0.028;

    buildStraightLegBays(THREE, g, Lm, railZ, Hm, mats, part, {
      legTopY: Hm - 0.090,
      frameDropPerp: 0.090,
      slope,
      matPost: mats.aluminum,
      matCross: mats.castAluminum,
      postW: 0.038
    });

    const { deck, deckL, deckTopY } = createDeckContext(THREE, g, slope, Lm, Hm);

    // 2 thanh ray U nhôm định hình song song + rãnh T-slot (hở giữa, không có motor)
    for (const s of [-1, 1]) {
      addBox(THREE, deck, deckL, 0.064, 0.046, 0, deckTopY - 0.058, s * railZ, mats.aluminum);
      addBox(THREE, deck, deckL - 0.02, 0.011, 0.005, 0, deckTopY - 0.058, s * (railZ + 0.024), mats.tSlot);
    }

    // Dãy bánh xe nhựa đen nhỏ (r=22mm, đỉnh ngang đúng mặt băng) + trục thép sáng
    const whGeo = new THREE.CylinderGeometry(0.022, 0.022, 0.018, 14);
    whGeo.rotateX(Math.PI / 2);
    const hubGeo = new THREE.CylinderGeometry(0.006, 0.006, 0.026, 8);
    hubGeo.rotateX(Math.PI / 2);
    const pitch = 0.095;
    const nWh = Math.max(4, Math.floor((deckL - 0.08) / pitch));
    const x0 = -((nWh - 1) * pitch) * 0.5;
    const whZ = railZ - 0.018;

    for (let i = 0; i < nWh; i++) {
      const wx = x0 + i * pitch;
      for (const s of [-1, 1]) {
        const w = new THREE.Mesh(whGeo, mats.plasticBlack);
        w.position.set(wx, deckTopY - 0.022, s * whZ);
        w.castShadow = true;
        deck.add(w);
        const h = new THREE.Mesh(hubGeo, mats.stainless);
        h.position.set(wx, deckTopY - 0.022, s * whZ);
        deck.add(h);
      }
    }
    g.add(buildConveyorAccessoriesStandalone(THREE, part));
    const cacheSig = `wheel_manual|${Math.round(Lm * 1000)}|${Math.round(Wm * 1000)}|${slope.hStartMm}|${slope.hEndMm}|${deckPos}|${buildConveyorStaticAccSig(part, isAccReturnPart(part))}`;
    mergeConveyorStaticMeshes(THREE, g, cacheSig);
    return g;
  },
  build2D(part) {
    return buildStraightConv2DSymbol(part, 1500, 560, 'straight', true);
  }
};

// ==========================================================================
// 3. BĂNG TẢI HỒI JIG DỌC CHUẨN SMT (0.80m · CO GIÃN ĐỘ DÀI)
// ==========================================================================
// Mũi tên chữ V ('>') chỉ hướng dòng chảy in_1 (-X) -> out_1 (+X) dọc tâm mặt trên băng tải Jig ngang
// Dùng mats.amberTrim để gộp thẳng vào batch tĩnh qua mergeConveyorStaticMeshes (0 draw call phát sinh)
function addFlowChevrons(THREE, group, Lm, Wm, Hm, mat) {
  const count = Lm < 0.95 ? 2 : 3;
  const spanX = count === 2
    ? Math.min(Lm * 0.42, Math.max(0.18, Lm - 0.30))
    : Math.min(Lm * 0.56, Math.max(0.28, Lm - 0.38));
  const halfWingZ = Math.min(0.092, Math.max(0.048, Wm * 0.185));
  const angle = Math.PI * 0.25;
  const barW = 0.024;
  const barH = 0.007;
  const armLen = halfWingZ / Math.sin(angle) + barW * 0.35;
  const armOffsetZ = halfWingZ * 0.5 - barW * 0.14;
  const yPos = Hm - 0.004;
  const armGeo = new THREE.BoxGeometry(armLen, barH, barW);

  for (let i = 0; i < count; i++) {
    const t = count === 1 ? 0.5 : i / (count - 1);
    const cx = -spanX * 0.5 + spanX * t;
    for (const side of [-1, 1]) {
      const arm = new THREE.Mesh(armGeo, mat);
      arm.position.set(cx, yPos, side * armOffsetZ);
      arm.rotation.y = side * angle;
      if (side > 0) arm.scale.y = 0.94;
      arm.castShadow = false;
      arm.receiveShadow = true;
      group.add(arm);
    }
  }
}

export const JIG_RETURN_HORIZ_MODULE = {
  moduleId: 'jig_return_horiz_conveyor',
  tplId: 'asset:CNV_JIG_RETURN_HORIZ_01',
  name: 'Băng tải hồi Jig dọc (SMT)',
  build3D(THREE, part) {
    const mats = getMechanicalMaterials(THREE);
    const g = new THREE.Group();
    const slope = getConveyorSlopeMetrics(part);
    const deckPos = slope.deckPos;
    const isSlimAux = slope.isSlimAux;
    const Lm = Math.max(0.5, (part.l || 1500) * MM);
    const Wm = Math.max(0.28, (part.w || 420) * MM);
    const Hm = isSlimAux
      ? Math.max(0.10, (part.h || 110) * MM)
      : (slope.isSloped ? slope.h1M : Math.max(0.22, (part.h || 800) * MM));
    const railZ = Wm * 0.5 - 0.024;

    buildStraightLegBays(THREE, g, Lm, railZ, Hm, mats, part, {
      legTopY: Hm - 0.090,
      frameDropPerp: 0.090,
      slope,
      matPost: mats.aluminum,
      matCross: mats.castAluminum,
      postW: 0.038
    });

    const { deck, deckL, deckTopY, isSloped } = createDeckContext(THREE, g, slope, Lm, Hm);

    for (const s of [-1, 1]) {
      addBox(THREE, deck, deckL, 0.072, 0.044, 0, deckTopY - 0.054, s * railZ, mats.aluminum);
      // Dải viền cam nhận diện luồng hồi Jig dọc SMT
      addBox(THREE, deck, deckL - 0.04, 0.022, 0.008, 0, deckTopY - 0.054, s * (railZ + 0.024), mats.amberTrim);
      // Dải dây đai ESD xanh lục mảnh 2 bên mặt trên đúng cao độ mặt băng
      addBox(THREE, deck, deckL - 0.03, 0.014, 0.032, 0, deckTopY - 0.007, s * (railZ - 0.028), mats.pvcBeltGreen);
    }

    const rg = new THREE.Group();
    rg.name = 'roller_group';
    rg.userData.localAxlePivot = false;
    for (const ex of [-deckL * 0.5 + 0.036, deckL * 0.5 - 0.036]) {
      addCyl(THREE, rg, 0.028, Wm - 0.06, ex, deckTopY - 0.032, 0, mats.galvanizedSteel, 'z', 14);
    }
    deck.add(rg);

    const motX = isSloped
      ? ((slope.h2M >= slope.h1M ? 1 : -1) * Math.min(deckL * 0.26, 0.42))
      : -Math.min(Lm * 0.26, 0.42);
    const isLowJigH = !isSlimAux && (isSloped ? slope.minHM : Hm) < 0.45;
    const motR = (isSlimAux || isLowJigH) ? 0.032 : 0.048;
    const motLen = (isSlimAux || isLowJigH) ? 0.14 : 0.18;
    let motPlateY;
    let motY;
    if (isSloped) {
      motPlateY = clampSlopedUnderY(slope, motX, deckTopY - 0.114, motR + 0.024, deckTopY - 0.090);
      motY = clampSlopedUnderY(slope, motX, Math.min(motPlateY - motR - 0.008, deckTopY - 0.168), motR + 0.008, motPlateY - motR - 0.006);
    } else {
      motPlateY = isSlimAux ? Math.max(0.042, Hm - 0.068) : Math.max(0.102, Hm - 0.118);
      motY = isSlimAux
        ? Math.max(0.032, Hm - 0.078)
        : Math.max(0.065, Math.min(motPlateY - motR - 0.008, Hm - 0.172));
    }
    addBox(THREE, deck, 0.12, 0.020, railZ * 2 + 0.02, motX, motPlateY, 0, mats.bearingCast);
    addCyl(THREE, deck, motR, motLen, motX, motY, 0, mats.motorBody, 'z', 14);
    addFlowChevrons(THREE, deck, deckL, Wm, deckTopY, mats.amberTrim);
    g.add(buildConveyorAccessoriesStandalone(THREE, part));
    const cacheSig = `jig_ret_h|${Math.round(Lm * 1000)}|${Math.round(Wm * 1000)}|${slope.hStartMm}|${slope.hEndMm}|${deckPos}|${buildConveyorStaticAccSig(part, isAccReturnPart(part))}|v2dir`;
    mergeConveyorStaticMeshes(THREE, g, cacheSig);
    return g;
  },
  build2D(part) {
    return buildStraightConv2DSymbol(part, 1500, 420, 'straight', true);
  }
};

// ==========================================================================
// 3b. BĂNG TẢI CHUYỂN JIG NGANG 90° CHUẨN SMT (0.80m · KHÉP KÍN VÒNG CHỮ NHẬT)
// ==========================================================================
export const JIG_XFER_CROSS_MODULE = {
  moduleId: 'jig_xfer_cross_conveyor',
  tplId: 'asset:CNV_JIG_XFER_CROSS_01',
  name: 'Băng tải chuyển Jig ngang 90° (SMT)',
  build3D(THREE, part) {
    const mats = getMechanicalMaterials(THREE);
    const g = new THREE.Group();
    const deckPos = _deckSig(part);
    const isSlimAux = deckPos === 'upper' || deckPos === 'lower';
    const Lm = Math.max(0.55, (part.l || 1200) * MM);
    const Wm = Math.max(0.38, (part.w || 570) * MM);
    const Hm = isSlimAux
      ? Math.max(0.10, (part.h || 110) * MM)
      : Math.max(0.22, (part.h || 800) * MM);
    const railZ = Wm * 0.5 - 0.026;

    buildStraightLegBays(THREE, g, Lm, railZ, Hm, mats, part, {
      legTopY: Hm - 0.095,
      matPost: mats.aluminum,
      matCross: mats.castAluminum,
      postW: 0.038
    });

    // 2 thanh khung nhôm song song + viền cam SMT + cụm dẫn hướng dây đai ngang 90°
    for (const s of [-1, 1]) {
      addBox(THREE, g, Lm, 0.078, 0.046, 0, Hm - 0.056, s * railZ, mats.aluminum);
      addBox(THREE, g, Lm - 0.04, 0.022, 0.008, 0, Hm - 0.056, s * (railZ + 0.025), mats.amberTrim);
      // 2 dải dây đai chuyển hướng ngang ESD xanh lục đúng cao độ Hm
      const beltZ = s * Math.min(railZ - 0.045, Wm * 0.30);
      addBox(THREE, g, Lm - 0.04, 0.015, 0.044, 0, Hm - 0.0075, beltZ, mats.pvcBeltGreen);
      addBox(THREE, g, Lm - 0.04, 0.022, 0.054, 0, Hm - 0.026, beltZ, mats.bearingCast);
    }

    // Dãy con lăn inox chuyển tiếp 90° & 2 xi-lanh khí nén nâng cụm đai chuyển ngang
    const rg = new THREE.Group();
    rg.name = 'roller_group';
    rg.userData.localAxlePivot = false;
    const nRol = Math.max(3, Math.min(10, Math.round(Lm / 0.28) + 1));
    const spanX = Lm - 0.14;
    for (let i = 0; i < nRol; i++) {
      const rx = -spanX * 0.5 + (spanX * i) / (nRol - 1);
      addCyl(THREE, rg, 0.016, Wm - 0.10, rx, Hm - 0.022, 0, mats.stainless, 'z', 12);
    }
    g.add(rg);

    const isLowXfer = !isSlimAux && Hm < 0.45;
    const cylBarY = isSlimAux ? Math.max(0.045, Hm - 0.065) : Math.max(0.104, Hm - 0.100);
    const cylH = isSlimAux ? 0.052 : (isLowXfer ? Math.max(0.058, Math.min(0.11, Hm - 0.145)) : 0.13);
    const cylY = isSlimAux
      ? Math.max(0.032, cylBarY - cylH * 0.45)
      : Math.max(0.040 + cylH * 0.5, cylBarY - cylH * 0.45);
    for (const sx of [-Lm * 0.28, Lm * 0.28]) {
      addCyl(THREE, g, 0.020, cylH, sx, cylY, 0, mats.stainless, 'y', 12);
      addBox(THREE, g, 0.068, 0.018, railZ * 1.9, sx, cylBarY, 0, mats.bearingCast);
    }

    // Động cơ kéo đai chuyển ngang treo gọn dưới gầm (giới hạn an toàn >= 0.065m trên sàn)
    const motR = (isSlimAux || isLowXfer) ? 0.032 : 0.048;
    const motLen = (isSlimAux || isLowXfer) ? 0.14 : 0.18;
    const motPlateY = isSlimAux ? Math.max(0.042, Hm - 0.068) : Math.max(0.102, Hm - 0.122);
    const motY = isSlimAux
      ? Math.max(0.032, Hm - 0.078)
      : Math.max(0.065, Math.min(motPlateY - motR - 0.008, Hm - 0.178));
    addBox(THREE, g, 0.12, 0.020, railZ * 2 + 0.02, 0, motPlateY, 0, mats.bearingCast);
    addCyl(THREE, g, motR, motLen, 0, motY, 0, mats.motorBody, 'z', 14);
    addFlowChevrons(THREE, g, Lm, Wm, Hm, mats.amberTrim);
    g.add(buildConveyorAccessoriesStandalone(THREE, part));
    const cacheSig = `jig_xfer_x|${Math.round(Lm * 1000)}|${Math.round(Wm * 1000)}|${Math.round(Hm * 1000)}|${deckPos}|${buildConveyorStaticAccSig(part, isAccReturnPart(part))}|v2dir`;
    mergeConveyorStaticMeshes(THREE, g, cacheSig);
    return g;
  },
  build2D(part) {
    return buildStraightConv2DSymbol(part, 1200, 570, 'straight', true);
  }
};

// ==========================================================================
// 4. BÀN BĂNG TẢI BI LĂN KIM LOẠI THỦ CÔNG (CHỈNH DÀI × RỘNG)
// ==========================================================================
export const BALL_TRANSFER_MODULE = {
  moduleId: 'ball_transfer_table',
  tplId: 'asset:CNV_BALL_TRANSFER_01',
  name: 'Bàn băng tải bi lăn thủ công (Ball Transfer)',
  build3D(THREE, part) {
    const mats = getMechanicalMaterials(THREE);
    const g = new THREE.Group();
    const deckPos = _deckSig(part);
    const isSlimAux = deckPos === 'upper' || deckPos === 'lower';
    const Lm = Math.max(0.45, (part.l || 1000) * MM);
    const Wm = Math.max(0.45, (part.w || 800) * MM);
    const Hm = isSlimAux
      ? Math.max(0.10, (part.h || 110) * MM)
      : Math.max(0.22, (part.h || 800) * MM);
    const isUpperDeck = Boolean(isSlimAux || (part.z || 0) >= 400);

    const legX = Math.max(0.16, Lm * 0.5 - 0.06);
    const legZ = Math.max(0.16, Wm * 0.5 - 0.06);
    const legTopY = Math.max(0.062, Hm - 0.078);
    if (isSlimAux) {
      buildStraightLegBays(THREE, g, Lm, legZ, Hm, mats, part, {
        legTopY,
        matPost: mats.blueSteelFrame,
        matCross: mats.castAluminum,
        postW: 0.044
      });
    } else {
      const bayCount = Math.max(2, Math.min(8, Math.round(Lm / 1.50) + 1));
      let legInfo = null;
      for (let i = 0; i < bayCount; i++) {
        const lx = bayCount === 1 ? 0 : -legX + (2 * legX * i) / (bayCount - 1);
        legInfo = addProportionalConveyorLegPair(THREE, g, lx, legZ, legTopY, mats, {
          matPost: mats.blueSteelFrame,
          matCross: mats.blueSteelFrame,
          matGusset: mats.blueSteelFrame,
          postW: 0.044,
          tSlot: false
        });
      }
      if (legInfo?.hasLowerBrace) {
        addBox(THREE, g, legX * 2 - 0.044, 0.034, 0.034, 0, legInfo.tieY, -legZ, mats.blueSteelFrame);
        addBox(THREE, g, legX * 2 - 0.044, 0.034, 0.034, 0, legInfo.tieY, legZ, mats.blueSteelFrame);
      }
      if (legInfo?.hasUpperBrace) {
        addBox(THREE, g, legX * 2 - 0.044, 0.034, 0.034, 0, legInfo.upperTieY, -legZ, mats.blueSteelFrame);
        addBox(THREE, g, legX * 2 - 0.044, 0.034, 0.034, 0, legInfo.upperTieY, legZ, mats.blueSteelFrame);
      }
    }

    // Mặt bàn thép xước công nghiệp (sliderBed tông xám thép tương phản rõ với bi crôm sáng!)
    addBox(THREE, g, Lm, 0.062, Wm, 0, Hm - 0.047, 0, mats.sliderBed);
    // Viền bảo vệ quanh mép bàn
    addBox(THREE, g, Lm + 0.008, 0.024, 0.010, 0, Hm - 0.047, Wm * 0.5, mats.darkCharcoal);
    addBox(THREE, g, Lm + 0.008, 0.024, 0.010, 0, Hm - 0.047, -Wm * 0.5, mats.darkCharcoal);

    // Lưới bi cầu thép tròn r=15mm tự chia đều theo Dài × Rộng (đỉnh bi chạm đúng Hm!)
    const pitch = 0.175;
    const nx = Math.max(2, Math.min(14, Math.floor((Lm - 0.10) / pitch) + 1));
    const nz = Math.max(2, Math.min(12, Math.floor((Wm - 0.10) / pitch) + 1));
    const spanX = nx > 1 ? Math.min(Lm - 0.14, (nx - 1) * pitch) : 0;
    const spanZ = nz > 1 ? Math.min(Wm - 0.14, (nz - 1) * pitch) : 0;

    const cupGeo = new THREE.CylinderGeometry(0.023, 0.025, 0.010, 12);
    const ballGeo = new THREE.SphereGeometry(0.015, 14, 10);

    for (let ix = 0; ix < nx; ix++) {
      const bx = nx === 1 ? 0 : -spanX * 0.5 + (spanX * ix) / (nx - 1);
      for (let iz = 0; iz < nz; iz++) {
        const bz = nz === 1 ? 0 : -spanZ * 0.5 + (spanZ * iz) / (nz - 1);
        const cup = new THREE.Mesh(cupGeo, mats.bearingCast);
        cup.position.set(bx, Hm - 0.014, bz);
        g.add(cup);
        const ball = new THREE.Mesh(ballGeo, mats.chromeBall);
        ball.position.set(bx, Hm - 0.015, bz);
        ball.castShadow = true;
        g.add(ball);
      }
    }
    g.add(buildConveyorAccessoriesStandalone(THREE, part));
    const cacheSig = `ball_table|${Math.round(Lm * 1000)}|${Math.round(Wm * 1000)}|${Math.round(Hm * 1000)}|${isUpperDeck ? 'up' : 'fl'}|${deckPos}|${buildConveyorStaticAccSig(part, isAccReturnPart(part))}`;
    mergeConveyorStaticMeshes(THREE, g, cacheSig);
    return g;
  },
  build2D(part) {
    return buildStraightConv2DSymbol(part, 1000, 800, 'ball', true);
  }
};

// ==========================================================================
// 5. BĂNG TẢI CONG THAM SỐ (ĐIỀU CHỈNH GÓC 30°–180° + BÁN KÍNH + BỀ RỘNG)
// ==========================================================================
/**
 * Tính toán hình học chuẩn (tâm cung, bán kính trong/ngoài, bounding box, cổng in_1/out_1, waypoints)
 * cho băng tải cong ở MỌI góc cong (30°..180°), bán kính tim R (0.45..2.5m), rộng băng W (0.30..1.2m).
 *
 * Quy ước gốc cục bộ (Bottom-Center):
 * - Cung quét từ góc a0 = -PI/2 (tại đỉnh -Z, hướng vào +X) theo chiều kim đồng hồ tới a1 = -PI/2 + thetaRad.
 * - Mọi tọa độ được tự động dịch về tâm hình học (cx, cz) = (0, 0) của hộp bao để gốc đặt chuẩn tại Bottom-Center!
 */
export function computeCurvedConveyorSpec(part) {
  const is180Default = String(part?.assetId || '') === 'CNV_CURVE_180_01';
  const angleDeg = Math.max(30, Math.min(180, Number(part?.curveAngleDeg ?? (is180Default ? 180 : 90))));
  const beltW = Math.max(0.30, Math.min(1.20, Number(part?.curveBeltWidthM ?? ((part?.w && !part?.curveRadiusM && !is180Default ? 0.56 : 0.54)))));
  const defaultR = is180Default ? 0.52 : 0.72;
  const radiusM = Math.max(beltW * 0.5 + 0.16, Math.min(2.60, Number(part?.curveRadiusM ?? defaultR)));
  const hM = Math.max(0.22, (part?.h || 800) * MM);

  const rIn = Math.max(0.12, radiusM - beltW * 0.5);
  const rOut = radiusM + beltW * 0.5;
  const theta = (angleDeg * Math.PI) / 180;
  const a0 = -Math.PI / 2;
  const a1 = a0 + theta;

  // Lấy mẫu biên ngoài & trong để tìm hộp bao chính xác (dịch tâm về 0,0)
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  const steps = Math.max(12, Math.round(angleDeg / 5));
  for (let i = 0; i <= steps; i++) {
    const a = a0 + (theta * i) / steps;
    const ca = Math.cos(a), sa = Math.sin(a);
    for (const r of [rIn - 0.04, rOut + 0.04]) {
      const px = r * ca;
      const pz = r * sa;
      if (px < minX) minX = px;
      if (px > maxX) maxX = px;
      if (pz < minZ) minZ = pz;
      if (pz > maxZ) maxZ = pz;
    }
  }
  const cx = (minX + maxX) * 0.5;
  const cz = (minZ + maxZ) * 0.5;
  const sizeX = Math.max(0.45, maxX - minX);
  const sizeZ = Math.max(0.45, maxZ - minZ);

  // Tâm cung trong hệ tọa độ đã căn giữa
  const pivotX = -cx;
  const pivotZ = -cz;

  // Waypoints đường chạy sản phẩm dọc tim băng tải (từ a0 -> a1)
  const wpCount = Math.max(5, Math.round(angleDeg / 18) + 1);
  const waypoints = [];
  for (let i = 0; i < wpCount; i++) {
    const a = a0 + (theta * i) / (wpCount - 1);
    waypoints.push([
      Number((pivotX + radiusM * Math.cos(a)).toFixed(4)),
      Number(hM.toFixed(4)),
      Number((pivotZ + radiusM * Math.sin(a)).toFixed(4))
    ]);
  }

  // Vector tiếp tuyến tại đầu vào (a0) và đầu ra (a1): tangent(a) = (-sin(a), cos(a))
  // Cổng vào in_1 hướng RA NGOÀI (ngược chiều chạy = -tangent(a0))
  const inDirX = Math.sin(a0);   // = -1
  const inDirZ = -Math.cos(a0);  // = 0
  // Cổng ra out_1 hướng RA NGOÀI (cùng chiều chạy = +tangent(a1))
  const outDirX = -Math.sin(a1);
  const outDirZ = Math.cos(a1);

  const inPort = {
    id: 'in_1',
    type: 'inlet',
    pos_m: waypoints[0],
    dir: [Number(inDirX.toFixed(4)), 0, Number(inDirZ.toFixed(4))]
  };
  const outPort = {
    id: 'out_1',
    type: 'outlet',
    pos_m: waypoints[waypoints.length - 1],
    dir: [Number(outDirX.toFixed(4)), 0, Number(outDirZ.toFixed(4))]
  };

  return {
    angleDeg,
    theta,
    a0,
    a1,
    radiusM,
    beltW,
    rIn,
    rOut,
    hM,
    pivotX,
    pivotZ,
    sizeX,
    sizeZ,
    arcLengthM: radiusM * theta,
    waypoints,
    snapPorts: [inPort, outPort]
  };
}

function makeArcExtrudeMesh(THREE, rInner, rOuter, a0, a1, height, yBottom, segs, mat) {
  const shape = new THREE.Shape();
  for (let i = 0; i <= segs; i++) {
    const a = a0 + ((a1 - a0) * i) / segs;
    const x = rOuter * Math.cos(a);
    const y = -rOuter * Math.sin(a); // Shape Y -> -Z after rotateX(-PI/2)
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  for (let i = segs; i >= 0; i--) {
    const a = a0 + ((a1 - a0) * i) / segs;
    const x = rInner * Math.cos(a);
    const y = -rInner * Math.sin(a);
    shape.lineTo(x, y);
  }
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, { depth: height, bevelEnabled: false, curveSegments: 1 });
  geo.rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.y = yBottom;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

export const CURVED_CONVEYOR_MODULE = {
  moduleId: 'curved_conveyor',
  tplId: 'asset:CNV_CURVE_90_01',
  name: 'Băng tải cong tham số (30°–180°)',
  build3D(THREE, part) {
    const mats = getMechanicalMaterials(THREE);
    const specMats = getSpecializedMats(THREE);
    const spec = computeCurvedConveyorSpec(part);
    const isRollerCurve = String(part?.bodyStyle || '') === 'curve_roller';
    const g = new THREE.Group();
    const arcGroup = new THREE.Group();
    arcGroup.position.set(spec.pivotX, 0, spec.pivotZ);
    g.add(arcGroup);

    const segs = Math.max(14, Math.round(spec.angleDeg / 4));

    if (isRollerCurve) {
      // ======================================================================
      // BIẾN THỂ BĂNG TẢI CONG CON LĂN CÔN INOX (bodyStyle: 'curve_roller')
      // Khung thép chữ C sơn tĩnh điện xám sáng + yếm che truyền động ngoài
      // + dãy con lăn côn Inox xước bố trí theo bán kính (đỉnh phẳng đúng spec.hM)
      // ======================================================================
      const railThk = 0.032;
      const skirtThk = 0.014;
      const railH = 0.096;
      const yRailTop = spec.hM - 0.004;
      const yRailBot = yRailTop - railH;
      const legTopY = Math.max(0.062, yRailBot);
      const flangeH = 0.012;
      const webThk = 0.013;

      // 1. Khung sườn chữ C cong mép ngoài & mép trong (sơn tĩnh điện trắng xám #e4e7ec)
      // Mép ngoài (C-channel)
      arcGroup.add(makeArcExtrudeMesh(THREE, spec.rOut, spec.rOut + railThk, spec.a0, spec.a1, flangeH, yRailTop - flangeH, segs, specMats.rollerFrameWhite));
      arcGroup.add(makeArcExtrudeMesh(THREE, spec.rOut, spec.rOut + railThk, spec.a0, spec.a1, flangeH, yRailBot, segs, specMats.rollerFrameWhite));
      arcGroup.add(makeArcExtrudeMesh(THREE, spec.rOut + railThk - webThk, spec.rOut + railThk, spec.a0, spec.a1, railH, yRailBot, segs, specMats.rollerFrameWhite));
      // Yếm che hộp truyền động dọc cung ngoài + chỉ viền thép tối phía dưới
      const skirtH = Math.min(0.116, Math.max(railH, spec.hM - 0.088));
      const skirtTopY = yRailTop + 0.008;
      const skirtBotY = Math.max(0.060, skirtTopY - skirtH);
      arcGroup.add(makeArcExtrudeMesh(THREE, spec.rOut + railThk, spec.rOut + railThk + skirtThk, spec.a0, spec.a1, Math.max(0.04, skirtTopY - skirtBotY), skirtBotY, segs, specMats.rollerFrameWhite));
      arcGroup.add(makeArcExtrudeMesh(THREE, spec.rOut + railThk + skirtThk - 0.004, spec.rOut + railThk + skirtThk + 0.003, spec.a0, spec.a1, 0.014, skirtBotY + 0.006, segs, mats.darkCharcoal));
      // Viền gờ Inox chắn sản phẩm mép ngoài
      arcGroup.add(makeArcExtrudeMesh(THREE, spec.rOut + 0.004, spec.rOut + 0.016, spec.a0, spec.a1, 0.018, spec.hM - 0.004, segs, mats.stainless));

      // Mép trong (C-channel)
      arcGroup.add(makeArcExtrudeMesh(THREE, spec.rIn - railThk, spec.rIn, spec.a0, spec.a1, flangeH, yRailTop - flangeH, segs, specMats.rollerFrameWhite));
      arcGroup.add(makeArcExtrudeMesh(THREE, spec.rIn - railThk, spec.rIn, spec.a0, spec.a1, flangeH, yRailBot, segs, specMats.rollerFrameWhite));
      arcGroup.add(makeArcExtrudeMesh(THREE, spec.rIn - railThk, spec.rIn - railThk + webThk, spec.a0, spec.a1, railH, yRailBot, segs, specMats.rollerFrameWhite));
      arcGroup.add(makeArcExtrudeMesh(THREE, spec.rIn - 0.016, spec.rIn - 0.004, spec.a0, spec.a1, 0.012, spec.hM - 0.004, segs, mats.galvanizedSteel));

      // 2. Dầm giằng hướng tâm đầu vào/ra & sườn gia cường gầm dưới dãy con lăn
      const nRibs = Math.max(3, Math.round(spec.angleDeg / 30) + 1);
      const ribLen = Math.max(0.20, spec.beltW + railThk * 1.4);
      for (let i = 0; i < nRibs; i++) {
        const a = spec.a0 + (spec.theta * i) / (nRibs - 1);
        const ca = Math.cos(a);
        const sa = Math.sin(a);
        const isEnd = i === 0 || i === nRibs - 1;
        const rib = addBox(
          THREE,
          arcGroup,
          ribLen,
          isEnd ? 0.036 : 0.022,
          isEnd ? 0.026 : 0.024,
          spec.radiusM * ca,
          yRailBot + (isEnd ? 0.022 : 0.016),
          spec.radiusM * sa,
          isEnd ? specMats.rollerFrameWhite : mats.galvanizedSteel
        );
        rib.rotation.y = -a;
      }

      // 3. Dãy con lăn côn Inox xước bố trí theo bán kính (đỉnh con lăn phẳng ngang đúng spec.hM)
      const rStart = spec.rIn + 0.008;
      const rEnd = spec.rOut - 0.008;
      const rollerLen = Math.max(0.22, rEnd - rStart);
      const rMid = (rStart + rEnd) * 0.5;
      const rMidCone = 0.025;
      const rInnerCone = Math.max(0.015, Math.min(0.024, rMidCone * (rStart / Math.max(0.20, rMid))));
      const rOuterCone = Math.max(rInnerCone + 0.006, Math.min(0.036, rMidCone * (rEnd / Math.max(0.20, rMid))));

      // Nghiêng trục côn 1 góc alpha = atan2(rOuterCone - rInnerCone, rollerLen) để đường sinh đỉnh nằm ngang 100% tại y = spec.hM
      const taperAlpha = Math.atan2(rOuterCone - rInnerCone, rollerLen);
      const topLocalY = ((rInnerCone + rOuterCone) * 0.5) * Math.cos(taperAlpha);
      const rollerCenterY = spec.hM - topLocalY;

      const coneGeo = new THREE.CylinderGeometry(rInnerCone, rOuterCone, rollerLen, 12);
      coneGeo.rotateZ(Math.PI * 0.5 - taperAlpha);
      const axleGeo = new THREE.CylinderGeometry(0.007, 0.007, spec.beltW + railThk * 0.8, 8);
      axleGeo.rotateZ(Math.PI * 0.5 - taperAlpha);
      const collarGeo = new THREE.CylinderGeometry(rInnerCone * 0.72, rInnerCone * 0.72, 0.012, 10);
      collarGeo.rotateZ(Math.PI * 0.5 - taperAlpha);

      const dThetaOut = (rOuterCone * 2 + 0.018) / Math.max(0.25, rEnd);
      const dThetaIn = (rInnerCone * 2 + 0.010) / Math.max(0.12, rStart);
      const minDTheta = Math.max(dThetaOut, dThetaIn);
      const nRollers = Math.max(4, Math.min(36, Math.floor(spec.theta / minDTheta) + 1));
      const angPad = Math.min(0.045, spec.theta * 0.08);
      const angSpan = Math.max(0.08, spec.theta - angPad * 2);

      const rg = new THREE.Group();
      rg.name = 'roller_group';
      rg.userData.localAxlePivot = false;
      for (let i = 0; i < nRollers; i++) {
        const a = nRollers === 1
          ? (spec.a0 + spec.theta * 0.5)
          : (spec.a0 + angPad + (angSpan * i) / (nRollers - 1));
        const ca = Math.cos(a);
        const sa = Math.sin(a);
        const rx = rMid * ca;
        const rz = rMid * sa;

        const rol = new THREE.Mesh(coneGeo, mats.stainless);
        rol.position.set(rx, rollerCenterY, rz);
        rol.rotation.y = -a;
        rol.castShadow = true;
        rol.receiveShadow = true;
        rg.add(rol);

        const axle = new THREE.Mesh(axleGeo, mats.galvanizedSteel);
        axle.position.set(rx, rollerCenterY, rz);
        axle.rotation.y = -a;
        rg.add(axle);

        // Bạc ổ bi đầu trong con lăn
        const col = new THREE.Mesh(collarGeo, mats.bearingCast);
        col.position.set((rStart - 0.002) * ca, rollerCenterY + (rollerLen * 0.5) * Math.sin(taperAlpha), (rStart - 0.002) * sa);
        col.rotation.y = -a;
        rg.add(col);
      }
      arcGroup.add(rg);

      // 4. Chân khung ống lồng tăng chỉnh theo bán kính (tương thích 220–1800mm)
      const nLegPairs = Math.max(2, Math.min(6, Math.round(spec.angleDeg / 45) + 1));
      for (let i = 0; i < nLegPairs; i++) {
        const t = nLegPairs === 1 ? 0.5 : (0.06 + (0.88 * i) / (nLegPairs - 1));
        const a = spec.a0 + spec.theta * t;
        addProportionalCurvedLegPair(THREE, arcGroup, a, spec.rIn - 0.014, spec.rOut + 0.014, legTopY, mats, {
          postW: 0.038,
          matPost: specMats.rollerFrameWhite,
          matCross: specMats.rollerFrameWhite,
          matGusset: mats.castAluminum
        });
      }

      // 5. Động cơ truyền động con lăn treo gọn dưới cung giữa (giới hạn an toàn >= 0.065m trên sàn)
      const midA = spec.a0 + spec.theta * 0.5;
      const isLowCurve = spec.hM < 0.45;
      const motRPos = spec.radiusM + spec.beltW * 0.12;
      const motX = motRPos * Math.cos(midA);
      const motZ = motRPos * Math.sin(midA);
      if (isLowCurve) {
        const motY = Math.max(0.065, Math.min(legTopY - 0.036, spec.hM - 0.145));
        const mot = addCyl(THREE, arcGroup, 0.032, 0.15, motX, motY, motZ, mats.motorBody, 'z', 14);
        mot.rotation.y = -midA;
      } else {
        const motH = 0.16;
        const motY = Math.max(0.065 + motH * 0.5, legTopY - 0.090);
        addCyl(THREE, arcGroup, 0.052, motH, motX, motY, motZ, mats.motorBody, 'y', 14);
        const gb = addBox(THREE, arcGroup, 0.088, 0.068, 0.088, motX, Math.min(legTopY - 0.036, motY + 0.065), motZ, mats.gearbox);
        gb.rotation.y = -midA;
      }

      const cacheSig = `curved_conv_roller|${spec.angleDeg.toFixed(2)}|${spec.radiusM.toFixed(4)}|${spec.beltW.toFixed(4)}|${spec.hM.toFixed(4)}`;
      mergeConveyorStaticMeshes(THREE, g, cacheSig);
      return g;
    }

    const railThk = 0.036;
    const legTopY = Math.max(0.062, spec.hM - 0.104);

    // 1. Thân máng khung nhôm cong uốn liền mạch (chiều cao cố định 88mm)
    arcGroup.add(makeArcExtrudeMesh(THREE, spec.rIn - railThk, spec.rOut + railThk, spec.a0, spec.a1, 0.088, spec.hM - 0.104, segs, mats.aluminum));
    // 2. Dải băng PVC xanh ngọc cong mặt trên đúng cao độ spec.hM
    arcGroup.add(makeArcExtrudeMesh(THREE, spec.rIn, spec.rOut, spec.a0, spec.a1, 0.018, spec.hM - 0.018, segs, mats.pvcBeltGreen));
    // 3. Viền inox chắn dẫn hướng mép ngoài & mép trong
    arcGroup.add(makeArcExtrudeMesh(THREE, spec.rOut, spec.rOut + railThk, spec.a0, spec.a1, 0.036, spec.hM - 0.018, segs, mats.galvanizedSteel));
    arcGroup.add(makeArcExtrudeMesh(THREE, spec.rIn - railThk, spec.rIn, spec.a0, spec.a1, 0.030, spec.hM - 0.018, segs, mats.galvanizedSteel));

    // 4. Lô côn dẫn hướng 2 đầu vào / ra
    for (const ang of [spec.a0, spec.a1]) {
      const rMid = spec.radiusM;
      const rx = rMid * Math.cos(ang);
      const rz = rMid * Math.sin(ang);
      const rol = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.026, spec.beltW, 14), mats.stainless);
      // Trục lô hướng theo bán kính (cos(ang), 0, sin(ang))
      rol.rotation.z = Math.PI / 2;
      rol.rotation.y = -ang;
      rol.position.set(rx, spec.hM - 0.030, rz);
      rol.castShadow = true;
      arcGroup.add(rol);
    }

    // 5. Chân khung ống lồng tăng chỉnh theo bán kính phân bố đều dọc cung cong
    const nLegPairs = Math.max(2, Math.min(6, Math.round(spec.angleDeg / 45) + 1));
    for (let i = 0; i < nLegPairs; i++) {
      const t = nLegPairs === 1 ? 0.5 : (0.06 + (0.88 * i) / (nLegPairs - 1));
      const a = spec.a0 + spec.theta * t;
      addProportionalCurvedLegPair(THREE, arcGroup, a, spec.rIn - 0.012, spec.rOut + 0.012, legTopY, mats, {
        postW: 0.038,
        matPost: mats.aluminum,
        matCross: mats.castAluminum
      });
    }

    // 6. Động cơ giảm tốc treo gọn dưới cung giữa (giới hạn an toàn >= 0.065m trên sàn)
    const midA = spec.a0 + spec.theta * 0.5;
    const isLowCurve = spec.hM < 0.45;
    const motX = spec.radiusM * Math.cos(midA);
    const motZ = spec.radiusM * Math.sin(midA);
    if (isLowCurve) {
      const motY = Math.max(0.065, Math.min(legTopY - 0.036, spec.hM - 0.145));
      const mot = addCyl(THREE, arcGroup, 0.032, 0.15, motX, motY, motZ, mats.motorBody, 'z', 14);
      mot.rotation.y = -midA;
    } else {
      const motH = 0.17;
      const motY = Math.max(0.065 + motH * 0.5, legTopY - 0.095);
      addCyl(THREE, arcGroup, 0.054, motH, motX, motY, motZ, mats.motorBody, 'y', 14);
    }
    const cacheSig = `curved_conv|${spec.angleDeg.toFixed(2)}|${spec.radiusM.toFixed(4)}|${spec.beltW.toFixed(4)}|${spec.hM.toFixed(4)}`;
    mergeConveyorStaticMeshes(THREE, g, cacheSig);
    return g;
  },
  build2D(part) {
    const spec = computeCurvedConveyorSpec(part);
    const isRollerCurve = String(part?.bodyStyle || '') === 'curve_roller';
    const steps = Math.max(12, Math.round(spec.angleDeg / 8));
    const outerPts = [];
    const innerPts = [];
    for (let i = 0; i <= steps; i++) {
      const a = spec.a0 + (spec.theta * i) / steps;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      outerPts.push([(spec.pivotX + (spec.rOut + 0.036) * ca) * 1000, (spec.pivotZ + (spec.rOut + 0.036) * sa) * 1000]);
      innerPts.push([(spec.pivotX + (spec.rIn - 0.036) * ca) * 1000, (spec.pivotZ + (spec.rIn - 0.036) * sa) * 1000]);
    }
    const ringPts = [...outerPts, ...innerPts.slice().reverse()];
    const polylines = [
      { pts: ringPts, closed: true },
      { pts: spec.waypoints.map(wp => [wp[0] * 1000, wp[2] * 1000]), closed: false }
    ];
    if (isRollerCurve) {
      const nLines = Math.max(4, Math.min(28, Math.round(spec.angleDeg / 7) + 1));
      for (let i = 0; i < nLines; i++) {
        const a = spec.a0 + (spec.theta * (0.05 + (0.90 * i) / Math.max(1, nLines - 1)));
        const ca = Math.cos(a);
        const sa = Math.sin(a);
        polylines.push({
          pts: [
            [(spec.pivotX + (spec.rIn + 0.01) * ca) * 1000, (spec.pivotZ + (spec.rIn + 0.01) * sa) * 1000],
            [(spec.pivotX + (spec.rOut - 0.01) * ca) * 1000, (spec.pivotZ + (spec.rOut - 0.01) * sa) * 1000]
          ],
          closed: false
        });
      }
    }
    return {
      polylines,
      circles: []
    };
  }
};

// ==========================================================================
// 6. BĂNG TẢI CON LĂN CÔNG NGHIỆP 2M (ROLLER CONVEYOR — TỶ LỆ 1:1)
// ==========================================================================
export const ROLLER_2M_MODULE = {
  moduleId: 'roller_2m_conveyor',
  tplId: 'asset:CNV_ROLLER_2M_01',
  name: 'Băng tải con lăn 2m (Roller Conveyor)',
  build3D(THREE, part) {
    const mats = getMechanicalMaterials(THREE);
    const specMats = getSpecializedMats(THREE);
    const g = new THREE.Group();
    const slope = getConveyorSlopeMetrics(part);
    const deckPos = slope.deckPos;
    const isSlimAux = slope.isSlimAux;
    const Lm = Math.max(0.5, (part.l || 2000) * MM);
    const Wm = Math.max(0.32, (part.w || 794) * MM);
    const Hm = isSlimAux
      ? Math.max(0.10, (part.h || 110) * MM)
      : (slope.isSloped ? slope.h1M : Math.max(0.22, (part.h || 800) * MM));

    const { deck, deckL, deckTopY, isSloped } = createDeckContext(THREE, g, slope, Lm, Hm);

    const frameH = 0.095;
    const railThk = 0.044;
    const drumY = deckTopY - 0.048;
    const flatLegTopY = Math.max(0.062, Hm - 0.096);
    const railZ = Wm * 0.5 - railThk * 0.5;
    const rollerR = 0.024;
    const rollerW = Math.max(0.18, Wm - railThk * 2 - 0.010);

    // 1. Khung sườn chữ C dày cố định 95mm (màu xanh teal đậm + viền nhôm định hình + nắp chụp 2 đầu)
    for (const s of [-1, 1]) {
      const rz = s * railZ;
      // Thân máng thép chữ C màu xanh teal công nghiệp
      addBox(THREE, deck, deckL - 0.024, frameH, railThk - 0.010, 0, drumY, rz, specMats.rollerTeal);
      // Cánh bẻ trên & dưới của thép hình C
      addBox(THREE, deck, deckL - 0.020, 0.010, railThk, 0, drumY + frameH * 0.5 - 0.005, rz, specMats.rollerTeal);
      addBox(THREE, deck, deckL - 0.020, 0.010, railThk, 0, drumY - frameH * 0.5 + 0.005, rz, specMats.rollerTeal);
      // Gân nhôm định hình chạy dọc mép ngoài khung
      addBox(THREE, deck, deckL - 0.036, 0.022, 0.006, 0, drumY, rz + s * (railThk * 0.5 + 0.002), mats.aluminum);
      addBox(THREE, deck, deckL - 0.036, 0.006, 0.004, 0, drumY, rz + s * (railThk * 0.5 + 0.005), mats.tSlot);
    }

    // Nắp bịt đầu khung nhôm đúc hai đầu (-X / +X) + thanh giằng bụng khung
    for (const ex of [-deckL * 0.5 + 0.008, deckL * 0.5 - 0.008]) {
      addBox(THREE, deck, 0.016, frameH, Wm, ex, drumY, 0, mats.castAluminum);
    }
    const crossCount = Math.max(2, Math.floor(deckL / 0.90) + 1);
    const crossSpan = Math.max(0.24, deckL - 0.24);
    for (let i = 0; i < crossCount; i++) {
      const cx = crossCount === 1 ? 0 : -crossSpan * 0.5 + (crossSpan * i) / (crossCount - 1);
      addBox(THREE, deck, 0.034, 0.028, Wm - railThk * 2, cx, drumY - 0.028, 0, mats.galvanizedSteel);
    }

    // 2. Dãy con lăn thép mạ kẽm (r = 0.024m, bước chia động ~0.11m theo deckL, đỉnh chạm đúng mặt băng)
    const rg = new THREE.Group();
    rg.name = 'roller_group';
    rg.userData.localAxlePivot = false;
    const pitch = 0.11;
    const nRollers = Math.max(4, Math.floor((deckL - 0.10) / pitch) + 1);
    const spanR = nRollers > 1 ? Math.min(deckL - 0.10, (nRollers - 1) * pitch) : 0;
    const rolGeo = new THREE.CylinderGeometry(rollerR, rollerR, rollerW, 16);
    rolGeo.rotateX(Math.PI / 2);
    const axleGeo = new THREE.CylinderGeometry(0.008, 0.008, Wm - railThk * 0.6, 8);
    axleGeo.rotateX(Math.PI / 2);
    const rollerY = deckTopY - rollerR;

    for (let i = 0; i < nRollers; i++) {
      const rx = nRollers === 1 ? 0 : -spanR * 0.5 + (spanR * i) / (nRollers - 1);
      const rMesh = new THREE.Mesh(rolGeo, mats.galvanizedSteel);
      rMesh.position.set(rx, rollerY, 0);
      rMesh.castShadow = true;
      rMesh.receiveShadow = true;
      rg.add(rMesh);
      const axMesh = new THREE.Mesh(axleGeo, mats.stainless);
      axMesh.position.set(rx, rollerY, 0);
      rg.add(axMesh);
    }
    deck.add(rg);

    // 3. Động cơ truyền động treo dưới khung (giới hạn an toàn >= 0.055m trên sàn)
    const highSign = isSloped ? (slope.h2M >= slope.h1M ? 1 : -1) : 1;
    const motX = highSign * Math.min(deckL * 0.28, 0.52);
    const isLowRoller = !isSlimAux && (isSloped ? slope.minHM : Hm) < 0.45;
    const motR = (isSlimAux || isLowRoller) ? 0.032 : 0.052;
    const motLen = (isSlimAux || isLowRoller) ? 0.15 : 0.22;
    let motPlateY;
    let motY;
    if (isSloped) {
      motPlateY = clampSlopedUnderY(slope, motX, deckTopY - 0.108, motR + 0.025, deckTopY - 0.092);
      motY = clampSlopedUnderY(slope, motX, Math.min(motPlateY - motR - 0.008, deckTopY - 0.168), motR + 0.008, motPlateY - motR - 0.006);
    } else {
      motPlateY = isSlimAux ? Math.max(0.042, flatLegTopY - 0.008) : Math.max(0.102, flatLegTopY - 0.012);
      motY = isSlimAux
        ? Math.max(0.032, flatLegTopY - 0.035)
        : Math.max(0.065, Math.min(motPlateY - motR - 0.008, flatLegTopY - 0.072));
    }
    addBox(THREE, deck, 0.13, 0.018, railZ * 2 - 0.02, motX, motPlateY, 0, mats.bearingCast);
    addCyl(THREE, deck, motR, motLen, motX, motY, 0, mats.motorBody, 'z', 16);
    addBox(THREE, deck, 0.092, motR * 1.75, 0.092, motX + 0.05, motY, -0.045, mats.gearbox);
    // Hộp che xích truyền động nối motor lên trục con lăn
    if (!isSlimAux) {
      const guardH = Math.max(0.06, drumY - motY + 0.02);
      addBox(THREE, deck, 0.064, guardH, 0.028, motX + 0.05, (drumY + motY) * 0.5, -(railZ - 0.028), mats.darkCharcoal);
    }

    // 4. Hệ chân ống lồng tăng chỉnh mỗi ~1.5m (tuyệt đối đứng thẳng trong g!)
    buildStraightLegBays(THREE, g, Lm, railZ, Hm, mats, part, {
      baySpacing: 1.50,
      endInset: Math.min(0.40, Lm * 0.32),
      legTopY: flatLegTopY,
      frameDropPerp: 0.096,
      slope,
      matPost: mats.aluminum,
      matCross: mats.galvanizedSteel,
      postW: 0.040
    });

    // 5. Đầy đủ phụ kiện băng tải thẳng (Thái bản, Rãnh 10cm, Gantry LED/SOP/Andon, Cảm biến, Nút START)
    const rollerPart = part?.moduleId ? part : { ...part, moduleId: 'roller_2m_conveyor' };
    g.add(buildConveyorAccessoriesStandalone(THREE, rollerPart));

    const cacheSig = `roller_2m|${Math.round(Lm * 1000)}|${Math.round(Wm * 1000)}|${slope.hStartMm}|${slope.hEndMm}|${deckPos}|${buildConveyorStaticAccSig(rollerPart, isAccReturnPart(rollerPart))}`;
    mergeConveyorStaticMeshes(THREE, g, cacheSig);
    return g;
  },
  build2D(part) {
    return buildStraightConv2DSymbol(part, 2000, 794, 'roller', true);
  }
};

// ==========================================================================
// 7. CỔNG GẬP BĂNG TẢI CHO OP ĐI QUA (HINGED WALK-THROUGH GATE CONVEYOR)
// ==========================================================================
export const GATE_PASS_MODULE = {
  moduleId: 'gate_pass_conveyor',
  tplId: 'asset:CNV_GATE_PASS_01',
  name: 'Cổng gập băng tải cho OP đi qua (Gate)',
  build3D(THREE, part) {
    const mats = getMechanicalMaterials(THREE);
    const g = new THREE.Group();
    const Lm = Math.max(0.55, (part.l || 1000) * MM);
    const Wm = Math.max(0.36, (part.w || 719) * MM);
    const Hm = Math.max(0.22, (part.h || 800) * MM);

    const railH = 0.092;
    const railThk = 0.042;
    const railY = Hm - 0.048;
    const legTopY = Math.max(0.062, railY - railH * 0.5);
    const railZ = Wm * 0.5 - railThk * 0.5;
    const bridgeLen = Math.max(0.34, Lm - 0.14);
    const hingeX = -Lm * 0.5 + 0.068;
    const latchX = Lm * 0.5 - 0.068;

    // 1. Khung cầu gập hai bên màu vàng an toàn (chiều dày cố định 92mm không phụ thuộc H!)
    for (const s of [-1, 1]) {
      const rz = s * railZ;
      addBox(THREE, g, bridgeLen, railH, railThk, 0, railY, rz, mats.safetyYellow);
      // Viền đen cảnh báo chạy dọc mép ngoài khung cầu gập
      addBox(THREE, g, bridgeLen - 0.02, 0.016, 0.006, 0, railY - 0.026, rz + s * (railThk * 0.5 + 0.002), mats.darkCharcoal);
      addBox(THREE, g, bridgeLen - 0.02, 0.010, 0.006, 0, railY + 0.032, rz + s * (railThk * 0.5 + 0.002), mats.darkCharcoal);
    }
    // Thanh giằng ngang gia cường dưới cầu gập
    for (const cx of [-bridgeLen * 0.30, 0, bridgeLen * 0.30]) {
      addBox(THREE, g, 0.030, 0.024, Wm - railThk * 2, cx, railY - 0.030, 0, mats.darkCharcoal);
    }

    // 2. Dãy con lăn thép mạ kẽm trên cầu gập tại y = Hm - 0.025
    const rollerR = 0.024;
    const rollerY = Hm - 0.025;
    const rollerW = Math.max(0.20, Wm - railThk * 2 - 0.014);
    const pitch = 0.105;
    const nRol = Math.max(3, Math.floor((bridgeLen - 0.06) / pitch) + 1);
    const spanR = nRol > 1 ? Math.min(bridgeLen - 0.08, (nRol - 1) * pitch) : 0;
    const rolGeo = new THREE.CylinderGeometry(rollerR, rollerR, rollerW, 14);
    rolGeo.rotateX(Math.PI / 2);
    const axleGeo = new THREE.CylinderGeometry(0.007, 0.007, Wm - railThk * 0.7, 8);
    axleGeo.rotateX(Math.PI / 2);

    for (let i = 0; i < nRol; i++) {
      const rx = nRol === 1 ? 0 : -spanR * 0.5 + (spanR * i) / (nRol - 1);
      const rMesh = new THREE.Mesh(rolGeo, mats.galvanizedSteel);
      rMesh.position.set(rx, rollerY, 0);
      rMesh.castShadow = true;
      rMesh.receiveShadow = true;
      g.add(rMesh);
      const axMesh = new THREE.Mesh(axleGeo, mats.stainless);
      axMesh.position.set(rx, rollerY, 0);
      g.add(axMesh);
    }

    // 3. Cụm bản lề xoay chịu tải lớn ở đầu -X + trục chốt Inox xuyên suốt
    for (const s of [-1, 1]) {
      const rz = s * railZ;
      addBox(THREE, g, 0.082, railH + 0.008, railThk + 0.014, hingeX, railY, rz, mats.bearingCast);
      addCyl(THREE, g, 0.022, 0.056, hingeX, railY - 0.012, rz, mats.safetyYellow, 'z', 14);
    }
    addCyl(THREE, g, 0.013, Wm + 0.024, hingeX, railY - 0.012, 0, mats.stainless, 'z', 12);

    // 4. Cụm gối khóa cài chống bật ở đầu +X + tay gạt khóa nhanh phía +Z
    for (const s of [-1, 1]) {
      const rz = s * railZ;
      addBox(THREE, g, 0.078, railH + 0.006, railThk + 0.012, latchX, railY, rz, mats.bearingCast);
      addBox(THREE, g, 0.052, 0.016, railThk + 0.018, latchX, railY + railH * 0.5 - 0.004, rz, mats.safetyYellow);
    }
    // Chốt khóa cơ khí & núm gạt đỏ ở mặt trước (+Z)
    addBox(THREE, g, 0.044, 0.030, 0.028, latchX, railY + 0.012, railZ + railThk * 0.5 + 0.016, mats.stainless);
    addCyl(THREE, g, 0.014, 0.036, latchX, railY + 0.036, railZ + railThk * 0.5 + 0.024, mats.estopRed, 'y', 12);

    // 5. Tay nắm vòm Inox tròn bên hông +Z giúp OP nhấc cổng gập dễ dàng
    const handleCenterX = Math.min(Lm * 0.22, latchX - 0.14);
    const handleSpan = Math.min(0.24, bridgeLen * 0.36);
    const handleOutZ = railZ + railThk * 0.5 + 0.054;
    const handleTopY = Hm + 0.044;
    for (const hx of [handleCenterX - handleSpan * 0.5, handleCenterX + handleSpan * 0.5]) {
      // Đế bắt thành khung + nhánh vươn ngang ra +Z + trụ đứng lên tay cầm
      addBox(THREE, g, 0.030, 0.034, 0.012, hx, railY + 0.018, railZ + railThk * 0.5 + 0.006, mats.castAluminum);
      addCyl(THREE, g, 0.010, 0.054, hx, railY + 0.018, railZ + railThk * 0.5 + 0.027, mats.stainless, 'z', 10);
      const riserH = Math.max(0.04, handleTopY - (railY + 0.018));
      addCyl(THREE, g, 0.010, riserH, hx, railY + 0.018 + riserH * 0.5, handleOutZ, mats.stainless, 'y', 10);
    }
    addCyl(THREE, g, 0.011, handleSpan + 0.020, handleCenterX, handleTopY, handleOutZ, mats.stainless, 'x', 12);

    // 6. Cặp ty trợ lực khí nén (gas-strut damper) giấu gọn dưới khung hai bên (an toàn không chạm sàn ở H = 220mm)
    const strutBotX = hingeX + 0.022;
    const strutTopX = hingeX + Math.min(0.36, bridgeLen * 0.44);
    const strutTopY = legTopY - 0.008;
    const strutDrop = Math.min(0.18, Math.max(0.032, (legTopY - 0.052) * 0.72));
    const strutBotY = Math.max(0.052, legTopY - strutDrop);
    const sDx = strutTopX - strutBotX;
    const sDy = strutTopY - strutBotY;
    const sLen = Math.hypot(sDx, sDy);
    const sAng = Math.atan2(sDy, sDx);
    if (sLen > 0.06) {
      for (const s of [-1, 1]) {
        const sz = s * (railZ - 0.022);
        // Ống xi-lanh đen (nửa dưới) + ty Inox (nửa trên)
        const cylLen = sLen * 0.56;
        const rodLen = sLen * 0.52;
        const cylMesh = addCyl(THREE, g, 0.012, cylLen,
          strutBotX + sDx * 0.28, strutBotY + sDy * 0.28, sz, mats.darkCharcoal, 'y', 10);
        cylMesh.rotation.z = sAng - Math.PI * 0.5;
        const rodMesh = addCyl(THREE, g, 0.006, rodLen,
          strutBotX + sDx * 0.74, strutBotY + sDy * 0.74, sz, mats.stainless, 'y', 10);
        rodMesh.rotation.z = sAng - Math.PI * 0.5;
      }
    }

    // 7. Hai cặp chân tăng chỉnh ống lồng tại hai đầu -X và +X
    addProportionalConveyorLegPair(THREE, g, hingeX, railZ, legTopY, mats, {
      matPost: mats.aluminum,
      matCross: mats.galvanizedSteel,
      postW: 0.040
    });
    addProportionalConveyorLegPair(THREE, g, latchX, railZ, legTopY, mats, {
      matPost: mats.aluminum,
      matCross: mats.galvanizedSteel,
      postW: 0.040
    });

    const cacheSig = `gate_pass|${Math.round(Lm * 1000)}|${Math.round(Wm * 1000)}|${Math.round(Hm * 1000)}`;
    mergeConveyorStaticMeshes(THREE, g, cacheSig);
    return g;
  },
  build2D(part) {
    return buildStraightConv2DSymbol(part, 1000, 719, 'gate', false);
  }
};

// ==========================================================================
// 8. BÀN CHUYỂN HƯỚNG CHỮ T 90° (POP-UP DIVERTER: in_1 -X -> out_1 +X, out_branch +Z)
// ==========================================================================
export const TRANSFER_T_MODULE = {
  moduleId: 'transfer_t_conveyor',
  tplId: 'asset:CNV_TRANSFER_T_01',
  name: 'Bàn chuyển hướng chữ T (Diverter 90°)',
  build3D(THREE, part) {
    const mats = getMechanicalMaterials(THREE);
    const specMats = getSpecializedMats(THREE);
    const g = new THREE.Group();
    const Lm = Math.max(0.55, (part.l || 1000) * MM);
    const Wm = Math.max(0.55, (part.w || 1000) * MM);
    const Hm = Math.max(0.22, (part.h || 800) * MM);

    const frameH = 0.095;
    const railThk = 0.044;
    const frameY = Hm - 0.048;
    const legTopY = Math.max(0.062, frameY - frameH * 0.5);
    const railZ = Wm * 0.5 - railThk * 0.5;
    const railX = Lm * 0.5 - railThk * 0.5;

    // 1. Khung bao nhôm định hình dày cố định 95mm (cạnh -Z kín, cạnh +Z hạ bậc mở ngõ rẽ nhánh out_branch!)
    // Dầm sau (-Z) đủ chiều cao 95mm kèm rãnh T-slot & viền xanh teal
    addBox(THREE, g, Lm, frameH, railThk, 0, frameY, -railZ, mats.aluminum);
    addBox(THREE, g, Lm - 0.02, 0.012, 0.005, 0, frameY, -(railZ + railThk * 0.5 + 0.002), mats.tSlot);
    addBox(THREE, g, Lm - 0.04, 0.022, 0.008, 0, frameY - 0.022, -(railZ + railThk * 0.5 + 0.004), specMats.transferTeal);

    // Dầm trước (+Z) hạ thấp để mặt trên thông thoáng cho nhánh rẽ +Z (out_branch)
    const sillH = 0.054;
    addBox(THREE, g, Lm, sillH, railThk, 0, legTopY + sillH * 0.5, railZ, mats.aluminum);
    addBox(THREE, g, Lm - 0.04, 0.018, 0.008, 0, legTopY + sillH * 0.5, railZ + railThk * 0.5 + 0.004, specMats.transferTeal);
    // Mũi tên chỉ hướng rẽ nhánh +Z gắn trên mép dầm trước
    addBox(THREE, g, 0.050, 0.008, 0.024, 0, legTopY + sillH + 0.004, railZ + 0.004, mats.amberTrim);

    // Hai dầm ngang đầu vào (-X) & đầu ra (+X) hạ bậc dưới con lăn + ke góc nhôm đúc
    for (const sx of [-1, 1]) {
      addBox(THREE, g, railThk, sillH, Wm - railThk * 2, sx * railX, legTopY + sillH * 0.5, 0, mats.aluminum);
      for (const sz of [-1, 1]) {
        addBox(THREE, g, 0.054, sillH + 0.006, 0.054, sx * railX, legTopY + sillH * 0.5, sz * railZ, mats.castAluminum);
      }
    }

    // 2. Ba dải băng đai nâng hạ vuông góc màu xanh lục đậm chạy hướng +Z xen kẽ con lăn
    const beltSpanX = Math.min(0.26, Lm * 0.25);
    const beltXs = [-beltSpanX, 0, beltSpanX];
    const beltLenZ = Math.max(0.32, Wm - railThk * 2 - 0.016);
    for (const bx of beltXs) {
      // Khay nâng thép đen dưới đai
      addBox(THREE, g, 0.052, 0.036, beltLenZ, bx, Hm - 0.036, 0, mats.bearingCast);
      // Dải đai PVC xanh đậm (pop-up diverter belt) chạy dọc trục Z về phía +Z
      addBox(THREE, g, 0.042, 0.014, beltLenZ + 0.008, bx, Hm - 0.011, 0, mats.pvcBeltGreen);
      // Hai lô căng đai mini ở hai đầu -Z và +Z
      for (const sz of [-1, 1]) {
        addCyl(THREE, g, 0.013, 0.048, bx, Hm - 0.024, sz * (beltLenZ * 0.5), mats.galvanizedSteel, 'x', 10);
      }
    }

    // 3. Dãy con lăn Inox chính dọc theo trục X bố trí gọn vào 4 khoang xen giữa 3 dải đai chuyển hướng
    const rollerR = 0.022;
    const rollerY = Hm - rollerR;
    const rollerW = Math.max(0.32, Wm - railThk * 2 - 0.014);
    const rolGeo = new THREE.CylinderGeometry(rollerR, rollerR, rollerW, 14);
    rolGeo.rotateX(Math.PI / 2);
    const axleGeo = new THREE.CylinderGeometry(0.007, 0.007, Wm - railThk * 0.7, 8);
    axleGeo.rotateX(Math.PI / 2);
    const slotHalf = 0.044;
    const zones = [
      [-Lm * 0.5 + 0.062, beltXs[0] - slotHalf],
      [beltXs[0] + slotHalf, beltXs[1] - slotHalf],
      [beltXs[1] + slotHalf, beltXs[2] - slotHalf],
      [beltXs[2] + slotHalf, Lm * 0.5 - 0.062]
    ];
    for (const [xa, xb] of zones) {
      const span = xb - xa;
      if (span < 0.03) continue;
      const count = Math.max(1, Math.min(4, Math.floor(span / 0.072) + 1));
      for (let i = 0; i < count; i++) {
        const rx = count === 1 ? (xa + xb) * 0.5 : xa + (span * i) / (count - 1);
        const rMesh = new THREE.Mesh(rolGeo, mats.stainless);
        rMesh.position.set(rx, rollerY, 0);
        rMesh.castShadow = true;
        rMesh.receiveShadow = true;
        g.add(rMesh);
        const axMesh = new THREE.Mesh(axleGeo, mats.galvanizedSteel);
        axMesh.position.set(rx, rollerY, 0);
        g.add(axMesh);
      }
    }

    // 4. Thanh chắn dẫn hướng Inox CHỈ lắp dọc mép sau -Z (để mở hoàn toàn ngõ rẽ +Z!)
    const guideY = Hm + 0.050;
    const guideZ = -(Wm * 0.5 - 0.022);
    addCyl(THREE, g, 0.008, Lm - 0.06, 0, guideY, guideZ, mats.stainless, 'x', 12);
    for (const gx of [-Lm * 0.36, 0, Lm * 0.36]) {
      addBox(THREE, g, 0.026, 0.034, 0.024, gx, Hm - 0.008, -railZ, mats.plasticBlack);
      addCyl(THREE, g, 0.007, 0.064, gx, Hm + 0.022, guideZ, mats.stainless, 'y', 10);
    }

    // 5. Cụm hộp truyền động & xi-lanh khí nén nâng cụm chuyển hướng dưới gầm (an toàn >= 0.06m trên sàn!)
    const isLowT = Hm < 0.45;
    const actH = isLowT ? 0.052 : 0.112;
    const actW = Math.min(0.42, Lm * 0.44);
    const actD = Math.min(0.38, Wm * 0.40);
    const actTopY = legTopY - 0.004;
    const actY = Math.max(0.060 + actH * 0.5, actTopY - actH * 0.5);
    // Khung treo & vỏ hộp khí nén màu xanh teal + thép tối
    addBox(THREE, g, actW + 0.04, 0.016, actD + 0.04, 0, actTopY - 0.004, 0, mats.darkCharcoal);
    addBox(THREE, g, actW, actH, actD, 0, actY, 0, specMats.transferTeal);
    addBox(THREE, g, actW + 0.012, 0.016, actD + 0.012, 0, actY - actH * 0.5 + 0.008, 0, mats.darkCharcoal);
    // Hai trụ dẫn hướng khí nén nối hộp actuator lên dàn đai pop-up
    const rodH = Math.max(0.03, (Hm - 0.054) - (actY + actH * 0.5));
    for (const rx of [-actW * 0.32, actW * 0.32]) {
      addCyl(THREE, g, 0.014, rodH, rx, actY + actH * 0.5 + rodH * 0.5, 0, mats.stainless, 'y', 10);
    }
    // Động cơ kéo đai chuyển hướng gắn gọn bên cạnh hộp khí nén
    const motR = isLowT ? 0.024 : 0.040;
    const motY = Math.max(0.065 + motR * 0.5, actY);
    addCyl(THREE, g, motR, Math.min(0.18, actD * 0.65), actW * 0.5 + motR + 0.012, motY, 0, mats.motorBody, 'z', 14);

    // 6. Bốn chân ống lồng tăng chỉnh ở 4 góc + giằng dọc hai cạnh khi đủ chiều cao
    const legX = Math.max(0.18, Lm * 0.5 - 0.075);
    const legZ = Math.max(0.18, Wm * 0.5 - 0.075);
    const legL = addProportionalConveyorLegPair(THREE, g, -legX, legZ, legTopY, mats, {
      matPost: mats.aluminum,
      matCross: mats.galvanizedSteel,
      postW: 0.042
    });
    addProportionalConveyorLegPair(THREE, g, legX, legZ, legTopY, mats, {
      matPost: mats.aluminum,
      matCross: mats.galvanizedSteel,
      postW: 0.042
    });
    if (legL.hasLowerBrace) {
      addBox(THREE, g, legX * 2 - 0.042, 0.034, 0.034, 0, legL.tieY, -legZ, mats.galvanizedSteel);
      addBox(THREE, g, legX * 2 - 0.042, 0.034, 0.034, 0, legL.tieY, legZ, mats.galvanizedSteel);
    }
    if (legL.hasUpperBrace) {
      addBox(THREE, g, legX * 2 - 0.042, 0.034, 0.034, 0, legL.upperTieY, -legZ, mats.castAluminum);
      addBox(THREE, g, legX * 2 - 0.042, 0.034, 0.034, 0, legL.upperTieY, legZ, mats.castAluminum);
    }

    const cacheSig = `transfer_t|${Math.round(Lm * 1000)}|${Math.round(Wm * 1000)}|${Math.round(Hm * 1000)}`;
    mergeConveyorStaticMeshes(THREE, g, cacheSig);
    return g;
  },
  build2D(part) {
    return buildStraightConv2DSymbol(part, 1000, 1000, 'transfer_t', false);
  }
};

export const SPECIALIZED_CONVEYOR_MODULES = [
  PTH_CHAIN_MODULE,
  WHEEL_MANUAL_MODULE,
  JIG_RETURN_HORIZ_MODULE,
  JIG_XFER_CROSS_MODULE,
  BALL_TRANSFER_MODULE,
  CURVED_CONVEYOR_MODULE,
  ROLLER_2M_MODULE,
  GATE_PASS_MODULE,
  TRANSFER_T_MODULE
];
