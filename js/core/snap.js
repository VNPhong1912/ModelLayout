// ==========================================================================
// Động cơ Bắt điểm Chuẩn Mini-CAD (Grid, Ortho, OSNAP, Nam châm Port 3D + Góc Vuông 90° & Bề Mặt Đỡ)
// ==========================================================================

import { getEffectiveContract, isTrueWorkbenchPart, isChairPart } from './assetContract.js';
import { normalizeAccessories, computeConveyorDims, isStraightConveyorPart } from '../parts/conveyorAccessories.js';

export function degToRad(d) {
  return (d * Math.PI) / 180;
}

export function normalizeDeg(d) {
  let a = d % 360;
  if (a < 0) a += 360;
  return a;
}

export function angleDiffDeg(a, b) {
  const d = Math.abs(normalizeDeg(a) - normalizeDeg(b)) % 360;
  return d > 180 ? 360 - d : d;
}

export function snapToGrid(val, step = 250) {
  return Math.round(val / step) * step;
}

export function applyOrthoPoint(startPt, endPt) {
  const dx = endPt.x - startPt.x;
  const dy = endPt.y - startPt.y;
  if (Math.abs(dx) >= Math.abs(dy)) {
    return { x: endPt.x, y: startPt.y };
  }
  return { x: startPt.x, y: endPt.y };
}

export function isConveyorLikePart(part) {
  if (!part) return false;
  const aid = String(part.assetId || '');
  return Boolean(
    part.moduleId === 'belt_conveyor_1m' ||
    part.shape === 'conveyor' ||
    part.layer === '3_CONVEYOR' ||
    aid.startsWith('CNV_')
  );
}

export function isReturnOrCrossConveyorPart(part) {
  if (!part) return false;
  const aid = String(part.assetId || '');
  const mid = String(part.moduleId || '');
  return Boolean(
    aid === 'CNV_JIG_RETURN_01' ||
    aid === 'CNV_JIG_RETURN_HORIZ_01' ||
    aid === 'CNV_JIG_XFER_CROSS_01' ||
    mid === 'jig_return_horiz_conveyor' ||
    mid === 'jig_xfer_cross_conveyor' ||
    part.traits?.is_return_conveyor ||
    part.contract?.traits?.is_return_conveyor
  );
}

export function getConveyorSideOverhangMm(part, side = 'any') {
  if (!part) return 0;
  const acc = normalizeAccessories(part?.accessories, false);
  const calcSide = (s) => {
    const troughOn = Boolean(
      acc.trough?.[s] ||
      (acc.trough?.on && (!acc.trough.side || acc.trough.side === 'both' || acc.trough.side === s))
    );
    const shelfOn = Boolean(
      acc.shelf?.[s] ||
      (acc.shelf?.on && (!acc.shelf.side || acc.shelf.side === 'both' || acc.shelf.side === s))
    );
    const troughW = troughOn ? Math.min(250, Math.max(60, Number(acc.trough?.width) || 100)) : 0;
    const shelfW = shelfOn ? Math.min(600, Math.max(150, Number(acc.shelf?.width) || 300)) : 0;
    let extra = 0;
    if (troughW > 0) extra += 35 + troughW;
    if (shelfW > 0) extra += (troughW > 0 ? 12 : 35) + shelfW;
    return extra;
  };
  if (side === 'left' || side === 'right') return calcSide(side);
  return Math.max(calcSide('left'), calcSide('right'));
}

/**
 * Tính vị trí thế giới (mm) và hướng pháp tuyến của toàn bộ snap_ports trên Part
 * Đọc chuẩn SI từ Asset Contract JSON (và giữ tương thích ngược 2 cổng mặc định cho cad.html)
 */
export function getPartWorldPorts(part) {
  const contract = getEffectiveContract(part);
  const rawPorts = contract?.traits?.snap_ports || [];
  if (!rawPorts.length) return [];

  const theta = degToRad(part.rotDeg || 0);
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);
  const baseZ = part.z || 0;

  return rawPorts.map((sp) => {
    const lx = Number(sp.pos_m?.[0] || 0);
    const ly = Number(sp.pos_m?.[1] || 0);
    const lz = Number(sp.pos_m?.[2] || 0);
    const dx = Number(sp.dir?.[0] ?? 1);
    const dz = Number(sp.dir?.[2] ?? 0);

    const wdx = dx * cos - dz * sin;
    const wdy = dx * sin + dz * cos;
    const localDirDeg = (Math.atan2(dz, dx) * 180) / Math.PI;
    const worldDirDeg = (Math.atan2(wdy, wdx) * 180) / Math.PI;

    const kind = sp.type === 'inlet' ? 'in' : sp.type === 'outlet' ? 'out' : 'bi';
    return {
      id: sp.id || kind,
      kind,
      type: sp.type || 'inlet',
      partId: part.id,
      x: part.x + (lx * cos - lz * sin) * 1000,
      y: part.y + (lx * sin + lz * cos) * 1000,
      z: baseZ + ly * 1000,
      localX: lx,
      localY: ly,
      localZ: lz,
      dirX: wdx,
      dirY: wdy,
      localDirDeg,
      dirDeg: normalizeDeg(worldDirDeg)
    };
  });
}

function portsCanMate(a, b) {
  if (a.kind === 'bi' || b.kind === 'bi') return true;
  return a.kind !== b.kind;
}

/**
 * Nam châm tự hít nối khít đầu-cuối HOẶC nối vuông góc 90° đổi hướng dòng băng tải
 * - Nối thẳng (straight): pháp tuyến 2 cổng ngược chiều (dot == -1)
 * - Nối góc vuông 90° (perp90 / perp90_side): khi 2 băng tải đặt vuông góc (~90°),
 *   đầu ra băng A áp sát mép sườn băng B (khớp chữ L hoặc chữ T không chồng lấn khung!)
 */
export function findMagneticPortSnap(candidatePart, allParts, excludeIds = new Set(), snapRadiusMm = 600, opts = null) {
  if (snapRadiusMm && typeof snapRadiusMm === 'object') {
    opts = snapRadiusMm;
    snapRadiusMm = Number(opts.snapRadiusMm) || 600;
  }
  const isVis = typeof opts?.isPartVisible === 'function' ? opts.isPartVisible : null;
  const myPorts = getPartWorldPorts(candidatePart);
  if (!myPorts.length) return null;

  const candIsConv = isConveyorLikePart(candidatePart);
  const candIsHorizJig = isReturnOrCrossConveyorPart(candidatePart);
  const candRot = normalizeDeg(candidatePart.rotDeg || 0);

  let best = null;
  let bestDist = snapRadiusMm;

  for (const other of allParts) {
    if (!other || other.id === candidatePart.id || excludeIds.has(other.id)) continue;
    if ((other.levelId || 'lv-1') !== (candidatePart.levelId || 'lv-1')) continue;
    if (isVis && !isVis(other)) continue;

    const roughDist = Math.hypot(other.x - candidatePart.x, other.y - candidatePart.y);
    if (roughDist > (other.l + other.w + candidatePart.l + candidatePart.w) * 0.65 + snapRadiusMm + 1200) continue;

    const targetPorts = getPartWorldPorts(other);
    if (!targetPorts.length) continue;

    const otherIsConv = isConveyorLikePart(other);

    for (const mp of myPorts) {
      for (const tp of targetPorts) {
        if (!portsCanMate(mp, tp)) continue;
        const dXY = Math.hypot(tp.x - mp.x, tp.y - mp.y);
        const elevDiffMm = Math.abs(tp.z - mp.z);
        const dScore = dXY + (elevDiffMm > 200 ? 2000 : 0);

        const straightRot = normalizeDeg(tp.dirDeg + 180 - mp.localDirDeg);
        const perpRotPlus = normalizeDeg(straightRot + 90);
        const perpRotMinus = normalizeDeg(straightRot - 90);
        const diffPlus = angleDiffDeg(candRot, perpRotPlus);
        const diffMinus = angleDiffDeg(candRot, perpRotMinus);
        const wantsPerp90 = candIsConv && otherIsConv && Math.min(diffPlus, diffMinus) <= 38;

        if (wantsPerp90) {
          // Ghép góc vuông 90° chữ L: đầu băng cấp áp khít vào mép sườn đầu băng nhận (0mm chồng lấn!)
          const perpRot = Math.round(diffPlus <= diffMinus ? perpRotPlus : perpRotMinus);
          const rad = degToRad(perpRot);
          const cos = Math.cos(rad);
          const sin = Math.sin(rad);
          const ox = (mp.localX * cos - mp.localZ * sin) * 1000;
          const oy = (mp.localX * sin + mp.localZ * cos) * 1000;

          // Hướng pháp tuyến ngoài của mp sau khi xoay perpRot
          const mpLocalRad = degToRad(mp.localDirDeg);
          const mpDirX = Math.cos(mpLocalRad) * cos - Math.sin(mpLocalRad) * sin;
          const mpDirY = Math.sin(mpLocalRad) * cos + Math.cos(mpLocalRad) * sin;

          const halfW_cand = (candidatePart.w || 600) * 0.5;
          const halfW_other = (other.w || 600) * 0.5;

          let targetMpX = tp.x;
          let targetMpY = tp.y;
          if (tp.kind === 'out' && mp.kind !== 'out') {
            // other (outlet, hướng tp.dir) đổ vuông góc vào đầu vào mp của candidate (chảy theo hướng -mpDir)
            const flowCandX = -mpDirX;
            const flowCandY = -mpDirY;
            targetMpX = tp.x + tp.dirX * halfW_cand - flowCandX * halfW_other;
            targetMpY = tp.y + tp.dirY * halfW_cand - flowCandY * halfW_other;
          } else {
            // candidate (outlet, hướng mpDir) đổ vuông góc vào đầu vào tp của other (chảy theo hướng -tp.dir)
            const flowOtherX = -tp.dirX;
            const flowOtherY = -tp.dirY;
            targetMpX = tp.x + flowOtherX * halfW_cand - mpDirX * halfW_other;
            targetMpY = tp.y + flowOtherY * halfW_cand - mpDirY * halfW_other;
          }

          const dPerp = Math.hypot(targetMpX - mp.x, targetMpY - mp.y);
          const perpScore = dPerp + (elevDiffMm > 200 ? 2000 : 0);
          if (dPerp < snapRadiusMm + 250 && perpScore < bestDist) {
            bestDist = perpScore;
            best = {
              x: Math.round(targetMpX - ox),
              y: Math.round(targetMpY - oy),
              rotDeg: perpRot,
              anchorX: tp.x,
              anchorY: tp.y,
              elevDiffMm: Math.round(elevDiffMm),
              targetPartId: other.id,
              targetPortId: tp.id,
              myPortId: mp.id,
              snapKind: 'perp90'
            };
          }
          continue;
        }

        if (dXY < snapRadiusMm && dScore < bestDist) {
          bestDist = dScore;
          const alignedRot = Math.round(straightRot);
          const rad = degToRad(alignedRot);
          const cos = Math.cos(rad);
          const sin = Math.sin(rad);
          const ox = (mp.localX * cos - mp.localZ * sin) * 1000;
          const oy = (mp.localX * sin + mp.localZ * cos) * 1000;

          best = {
            x: Math.round(tp.x - ox),
            y: Math.round(tp.y - oy),
            rotDeg: alignedRot,
            anchorX: tp.x,
            anchorY: tp.y,
            elevDiffMm: Math.round(elevDiffMm),
            targetPartId: other.id,
            targetPortId: tp.id,
            myPortId: mp.id,
            snapKind: 'straight'
          };
        }
      }
    }

    // Ghép vuông góc chữ T (perp90_side): cả đầu vào lẫn đầu ra băng candidate đều áp vuông góc vào dọc sườn băng other!
    if (candIsConv && otherIsConv) {
      const otherRot = normalizeDeg(other.rotDeg || 0);
      const perpA = normalizeDeg(otherRot + 90);
      const perpB = normalizeDeg(otherRot - 90);
      const dA = angleDiffDeg(candRot, perpA);
      const dB = angleDiffDeg(candRot, perpB);
      if (Math.min(dA, dB) <= 35) {
        const perpRot = Math.round(dA <= dB ? perpA : perpB);
        const radC = degToRad(perpRot);
        const cosC = Math.cos(radC), sinC = Math.sin(radC);

        const radO = degToRad(otherRot);
        const cosO = Math.cos(radO), sinO = Math.sin(radO);
        const halfLO = (other.l || 1000) * 0.5;
        const halfWO = (other.w || 600) * 0.5;
        const otherTopZ = (other.z || 0) + (other.h || 800);

        for (const mp of myPorts) {
          if (mp.kind !== 'out' && mp.kind !== 'in') continue;
          const elevDiffMm = Math.abs(otherTopZ - mp.z);
          if (elevDiffMm > 220) continue;

          // Chuyển tọa độ hiện tại của mp sang hệ trục cục bộ của băng other
          const dx = mp.x - other.x;
          const dy = mp.y - other.y;
          const localAlong = dx * cosO + dy * sinO;
          const localSide = -dx * sinO + dy * cosO;

          if (Math.abs(localAlong) > (candIsHorizJig ? halfLO + 120 : halfLO - 60)) continue;
          const sideSign = localSide >= 0 ? 1 : -1;
          const sideKey = sideSign > 0 ? 'right' : 'left';
          const effectiveHalfWO = halfWO + getConveyorSideOverhangMm(other, sideKey);
          const distToRail = Math.abs(Math.abs(localSide) - effectiveHalfWO);
          if (distToRail >= snapRadiusMm) continue;

          // Đảm bảo mặt cổng của mp (out hoặc in) quay vuông góc áp sát vào sườn băng other
          const mpLocalRad = degToRad(mp.localDirDeg);
          const mpDirX = Math.cos(mpLocalRad) * cosC - Math.sin(mpLocalRad) * sinC;
          const mpDirY = Math.sin(mpLocalRad) * cosC + Math.cos(mpLocalRad) * sinC;
          const inwardX = sinO * sideSign;
          const inwardY = -cosO * sideSign;
          if (mpDirX * inwardX + mpDirY * inwardY < 0.7) continue;

          if (distToRail < bestDist) {
            bestDist = distToRail;
            const snappedAlong = snapToGrid(localAlong, 100);
            const targetMpX = other.x + snappedAlong * cosO - (sideSign * effectiveHalfWO) * sinO;
            const targetMpY = other.y + snappedAlong * sinO + (sideSign * effectiveHalfWO) * cosO;
            const ox = (mp.localX * cosC - mp.localZ * sinC) * 1000;
            const oy = (mp.localX * sinC + mp.localZ * cosC) * 1000;

            best = {
              x: Math.round(targetMpX - ox),
              y: Math.round(targetMpY - oy),
              rotDeg: perpRot,
              anchorX: targetMpX,
              anchorY: targetMpY,
              elevDiffMm: Math.round(elevDiffMm),
              targetPartId: other.id,
              targetPortId: 'side_90',
              myPortId: mp.id,
              snapKind: 'perp90_side'
            };
          }
        }
      }
    }
  }
  return best;
}

/**
 * Trả về danh sách các mặt phẳng đỡ (local mm + cao độ mặt trên topZ mm) của một thiết bị:
 * - Mặt bàn thao tác / Bàn hàn tay / Xe đẩy ESD (lấy đúng cao độ mặt bàn 720–850mm thay vì đỉnh khung đèn 1.45–1.85m!)
 * - Thái bản thao tác dọc băng tải (~30cm, cao độ H - 25mm)
 * - Rãnh hộp nhỏ dọc băng tải (~10cm, cao độ H - 12mm)
 * - Đỉnh Pallet / Thùng liệu / Kệ (cao độ z + h)
 */
export function getPartSupportSurfaces(part, candidatePart = null) {
  if (!part) return [];
  const surfaces = [];
  const baseZ = part.z || 0;
  const aid = String(part.assetId || '');
  const isConfigurableConv = isStraightConveyorPart(part);

  // 1. Băng tải thẳng: Thái bản / Rãnh 10cm dọc 2 bên + Tầng trên cho Băng tải nằm trên băng tải chính!
  if (isConfigurableConv) {
    const isRet = isReturnOrCrossConveyorPart(part);
    const acc = normalizeAccessories(part.accessories, isRet);
    const d = computeConveyorDims(part);
    const xa = -d.halfSpan + 10;
    const xb = d.halfSpan - 10;
    if (xb - xa >= 150) {
      for (const [side, s] of [['left', -1], ['right', 1]]) {
        const troughW = acc.trough?.[side] ? Math.min(250, Math.max(60, Number(acc.trough.width) || 100)) : 0;
        if (troughW > 0) {
          const zIn = s * (d.outer + 35);
          const zOut = zIn + s * troughW;
          surfaces.push({
            kind: 'trough',
            side,
            label: `Rãnh nhỏ (${side === 'left' ? 'Trái' : 'Phải'})`,
            topZ: Math.round(baseZ + d.H - 12),
            lxMin: xa - 30,
            lxMax: xb + 30,
            lzMin: Math.min(zIn, zOut) - 65,
            lzMax: Math.max(zIn, zOut) + 65,
            centerLz: (zIn + zOut) * 0.5,
            widthMm: troughW,
            snapAlign: true,
            maxItemW: 480
          });
        }
        const shelfOn = Boolean(acc.shelf?.[side]);
        if (shelfOn) {
          const sw = Math.min(600, Math.max(150, Number(acc.shelf.width) || 300));
          const zIn = s * (d.outer + 35 + (troughW > 0 ? troughW + 12 : 0));
          const zOut = zIn + s * sw;
          surfaces.push({
            kind: 'shelf',
            side,
            label: `Thái bản (${side === 'left' ? 'Trái' : 'Phải'})`,
            topZ: Math.round(baseZ + d.H - 25),
            lxMin: xa - 30,
            lxMax: xb + 30,
            lzMin: Math.min(zIn, zOut) - 80,
            lzMax: Math.max(zIn, zOut) + 80,
            centerLz: (zIn + zOut) * 0.5,
            widthMm: sw,
            snapAlign: true,
            maxItemW: Math.max(480, sw + 220)
          });
        }
      }
    }
    // Băng tải chính chuẩn mặt bàn (h >= 600, z < 400) cung cấp 2 vị trí đặt băng tải phụ gọn (±11cm):
    // - Trên (+11cm): z=800, h=110 -> mặt băng 0.91m (chuyển liệu / cầu ngang sang chuyền đối diện!)
    // - Dưới (-11cm): z=580, h=110 -> mặt băng 0.69m (treo sát dưới gầm mặt băng chính 11cm!)
    const isAuxSelf = part.deckPos === 'upper' || part.deckPos === 'lower' || Boolean(part.upperDeck);
    const candIsRet = candidatePart ? isReturnOrCrossConveyorPart(candidatePart) : false;
    if (!isAuxSelf && baseZ < 400 && (part.h || 800) >= 600 && !isRet && !candIsRet) {
      const mainTopZ = Math.round(baseZ + (part.h || 800));
      surfaces.push({
        kind: 'aux_conveyor_deck',
        deckPos: 'upper',
        tierIndex: 0,
        tierCount: 2,
        tierLabel: 'Trên (+11cm)',
        label: `Băng phụ TRÊN (+11cm) · "${part.name}"`,
        topZ: mainTopZ,
        deckHeightMm: 110,
        lxMin: -(part.l || 1000) * 0.5 - 120,
        lxMax: (part.l || 1000) * 0.5 + 120,
        lzMin: -(part.w || 600) * 0.5 - 120,
        lzMax: (part.w || 600) * 0.5 + 120,
        centerLz: 0,
        widthMm: part.w || 600,
        snapAlign: true,
        maxItemW: (part.w || 600) * 1.4
      });
      surfaces.push({
        kind: 'aux_conveyor_deck',
        deckPos: 'lower',
        tierIndex: 1,
        tierCount: 2,
        tierLabel: 'Dưới (-11cm)',
        label: `Băng phụ DƯỚI (-11cm) · "${part.name}"`,
        topZ: Math.max(250, mainTopZ - 220),
        deckHeightMm: 110,
        lxMin: -(part.l || 1000) * 0.5 - 120,
        lxMax: (part.l || 1000) * 0.5 + 120,
        lzMin: -(part.w || 600) * 0.5 - 120,
        lzMax: (part.w || 600) * 0.5 + 120,
        centerLz: 0,
        widthMm: part.w || 600,
        snapAlign: true,
        maxItemW: (part.w || 600) * 1.4
      });
    }
    return surfaces;
  }

  // 2. Xe đẩy nhiều tầng (STR_ESD_CART_01, Xe đẩy Jig/liệu), Bàn phụ ESD 2 tầng (STN_ESD_TABLE_01), Kệ Flow Rack & Kệ kho nhiều tầng
  const pushRackTiers = (tierDefs, usableHalfX, usableHalfZ, padMm = 35) => {
    const count = tierDefs.length;
    tierDefs.forEach((td, idx) => {
      const tierLabel = td.tierLabel || `Tầng ${idx + 1}/${count}`;
      surfaces.push({
        kind: 'rack_tier',
        tierIndex: idx,
        tierCount: count,
        tierLabel,
        label: `${part.name} — ${tierLabel}`,
        topZ: Math.round(baseZ + td.hMm),
        maxItemH: Math.round(td.maxItemH || 950),
        usableHalfX: Math.max(80, Math.round(usableHalfX)),
        usableHalfZ: Math.max(80, Math.round(usableHalfZ)),
        lxMin: -Math.round(usableHalfX + padMm),
        lxMax: Math.round(usableHalfX + padMm),
        lzMin: -Math.round(usableHalfZ + padMm),
        lzMax: Math.round(usableHalfZ + padMm),
        centerLz: 0,
        widthMm: Math.round(usableHalfZ * 2),
        snapAlign: false,
        maxItemW: Math.round(usableHalfZ * 2 * 1.28)
      });
    });
  };

  if (aid === 'STR_ESD_CART_01') {
    const sx = (part.l || 900) / 900;
    const sz = (part.w || 550) / 550;
    const sy = (part.h || 1120) / 1120;
    pushRackTiers([
      { hMm: 172 * sy, maxItemH: 350 * sy, tierLabel: 'Tầng 1/3 (Dưới)' },
      { hMm: 552 * sy, maxItemH: 350 * sy, tierLabel: 'Tầng 2/3 (Giữa)' },
      { hMm: 932 * sy, maxItemH: Math.max(950, 950 * sy), tierLabel: 'Tầng 3/3 (Trên)' }
    ], 435 * sx, 255 * sz);
    return surfaces;
  }

  if (aid === 'STN_ESD_TABLE_01') {
    const sx = (part.l || 750) / 750;
    const sz = (part.w || 550) / 550;
    const sy = (part.h || 800) / 800;
    pushRackTiers([
      { hMm: 210 * sy, maxItemH: 545 * sy, tierLabel: 'Tầng 1/2 (Dưới)' },
      { hMm: 800 * sy, maxItemH: 1150, tierLabel: 'Tầng 2/2 (Mặt bàn)' }
    ], 368 * sx, 268 * sz);
    return surfaces;
  }

  if (aid === 'STR_PALLET_RACK_01') {
    const sx = (part.l || 2740) / 2740;
    const sz = (part.w || 1120) / 1120;
    const sy = (part.h || 3782) / 3782;
    // Khớp chuẩn cao độ 3 thanh dầm cam GLB (1.239m, 2.439m, 3.609m) + khoang tầng 1 sát sàn kho!
    pushRackTiers([
      { hMm: 20 * sy,   maxItemH: 1090 * sy, tierLabel: 'Tầng 1/4 (Sàn kho)' },
      { hMm: 1239 * sy, maxItemH: 1080 * sy, tierLabel: 'Tầng 2/4 (1.24m)' },
      { hMm: 2439 * sy, maxItemH: 1050 * sy, tierLabel: 'Tầng 3/4 (2.44m)' },
      { hMm: 3609 * sy, maxItemH: 1600,      tierLabel: 'Tầng 4/4 (Đỉnh 3.61m)' }
    ], 1280 * sx, 520 * sz, 45);
    return surfaces;
  }

  if (aid === 'STR_SHELF_MEDIUM_01') {
    const sx = (part.l || 2000) / 2000;
    const sz = (part.w || 660) / 660;
    const sy = (part.h || 1998) / 1998;
    // Khớp chuẩn 4 mặt sàn thép GLB (0.18m, 0.74m, 1.30m, 1.88m)
    pushRackTiers([
      { hMm: 180 * sy,  maxItemH: 520 * sy, tierLabel: 'Tầng 1/4 (Dưới)' },
      { hMm: 740 * sy,  maxItemH: 520 * sy, tierLabel: 'Tầng 2/4 (0.74m)' },
      { hMm: 1300 * sy, maxItemH: 540 * sy, tierLabel: 'Tầng 3/4 (1.30m)' },
      { hMm: 1880 * sy, maxItemH: 1100,     tierLabel: 'Tầng 4/4 (Trên cùng)' }
    ], 930 * sx, 310 * sz, 35);
    return surfaces;
  }

  if (aid === 'STR_FLOW_RACK_01') {
    const sx = (part.l || 1800) / 1800;
    const sz = (part.w || 900) / 900;
    const sy = (part.h || 1800) / 1800;
    pushRackTiers([
      { hMm: 380 * sy, maxItemH: 400 * sy, tierLabel: 'Tầng 1/3 (Dưới)' },
      { hMm: 850 * sy, maxItemH: 530 * sy, tierLabel: 'Tầng 2/3 (Giữa)' },
      { hMm: 1450 * sy, maxItemH: Math.max(950, 950 * sy), tierLabel: 'Tầng 3/3 (Trên)' }
    ], 870 * sx, 420 * sz);
    return surfaces;
  }

  if (part.shape === 'cart') {
    const h = Math.max(500, Number(part.h) || 950);
    if (h >= 1100) {
      const t1 = 180;
      const t2 = Math.round(h * 0.50 + 20);
      const t3 = Math.round(h * 0.84 + 20);
      pushRackTiers([
        { hMm: t1, maxItemH: Math.max(180, t2 - t1 - 42), tierLabel: 'Tầng 1/3 (Dưới)' },
        { hMm: t2, maxItemH: Math.max(180, t3 - t2 - 42), tierLabel: 'Tầng 2/3 (Giữa)' },
        { hMm: t3, maxItemH: 950, tierLabel: 'Tầng 3/3 (Trên)' }
      ], (part.l || 1100) * 0.46, (part.w || 650) * 0.45);
    } else {
      const t1 = 180;
      const t2 = Math.round(h * 0.62 + 20);
      pushRackTiers([
        { hMm: t1, maxItemH: Math.max(200, t2 - t1 - 42), tierLabel: 'Tầng 1/2 (Dưới)' },
        { hMm: t2, maxItemH: 950, tierLabel: 'Tầng 2/2 (Trên)' }
      ], (part.l || 1100) * 0.46, (part.w || 650) * 0.45);
    }
    return surfaces;
  }

  // 2a. Kệ Giá liệu Mái nhà Độc lập (STR_MAT_SHELF_01 — 1/2 tầng · Chéo/Ngang · 1/2 mặt)
  if (aid === 'STR_MAT_SHELF_01' || part.moduleId === 'material_shelf_rack') {
    const L = Math.max(600, part.l || 2400);
    const W = Math.max(300, part.w || 600);
    const tiers = Number(part.shelfTiers) === 1 ? 1 : 2;
    const faces = Number(part.shelfFaces) === 1 ? 1 : 2;
    const tierZs = tiers >= 2 ? [940, 1220] : [980];
    // Mặt kệ dưới (780mm) đặt hộp dự trữ
    surfaces.push({
      kind: 'rack_tier',
      tierIndex: 0,
      tierCount: tierZs.length + 1,
      tierLabel: 'Tầng đáy (0.78m)',
      label: `${part.name || 'Kệ giá liệu'} — Tầng đáy`,
      topZ: Math.round(baseZ + 780),
      maxItemH: 220,
      lxMin: -L * 0.5 + 30,
      lxMax: L * 0.5 - 30,
      lzMin: -W * 0.5 + 25,
      lzMax: W * 0.5 - 25,
      centerLz: 0,
      widthMm: W,
      snapAlign: true,
      maxItemW: W + 120
    });
    for (let ti = 0; ti < tierZs.length; ti++) {
      const topZ = Math.round(baseZ + tierZs[ti] + 10);
      if (faces === 2) {
        const halfW = Math.max(150, W * 0.48);
        for (const [sideKey, s] of [['left', -1], ['right', 1]]) {
          const zIn = s * 10;
          const zOut = zIn + s * halfW;
          surfaces.push({
            kind: 'mat_shelf',
            side: sideKey,
            tierIndex: ti + 1,
            tierCount: tierZs.length + 1,
            tierLabel: `Giá T${ti + 1}/${tierZs.length} (${sideKey === 'left' ? 'Trái' : 'Phải'})`,
            label: `${part.name || 'Kệ giá liệu'} — Tầng ${ti + 1} (${sideKey === 'left' ? 'Trái' : 'Phải'})`,
            topZ,
            maxItemH: ti === 0 && tierZs.length >= 2 ? 260 : 520,
            lxMin: -L * 0.5 + 25,
            lxMax: L * 0.5 - 25,
            lzMin: Math.min(zIn, zOut) - 40,
            lzMax: Math.max(zIn, zOut) + 40,
            centerLz: (zIn + zOut) * 0.5,
            widthMm: halfW,
            snapAlign: true,
            maxItemW: halfW + 140
          });
        }
      } else {
        surfaces.push({
          kind: 'mat_shelf',
          side: 'front',
          tierIndex: ti + 1,
          tierCount: tierZs.length + 1,
          tierLabel: `Giá T${ti + 1}/${tierZs.length}`,
          label: `${part.name || 'Kệ giá liệu'} — Tầng ${ti + 1}`,
          topZ,
          maxItemH: ti === 0 && tierZs.length >= 2 ? 260 : 520,
          lxMin: -L * 0.5 + 25,
          lxMax: L * 0.5 - 25,
          lzMin: -W * 0.5 - 30,
          lzMax: W * 0.5 + 30,
          centerLz: 0,
          widthMm: W,
          snapAlign: true,
          maxItemW: W + 140
        });
      }
    }
    return surfaces;
  }

  if (part.shape === 'rack' || part.shape === 'shelf') {
    const h = Math.max(900, Number(part.h) || 4200);
    const levels = 3;
    const tierDefs = [];
    for (let lv = 1; lv <= levels; lv++) {
      const topMm = Math.max(120, Math.round((h / levels) * lv - 405));
      const nextBottomMm = lv < levels ? Math.round((h / levels) * (lv + 1) - 495) : topMm + 1500;
      tierDefs.push({
        hMm: topMm,
        maxItemH: Math.max(240, nextBottomMm - topMm),
        tierLabel: `Tầng ${lv}/${levels}`
      });
    }
    pushRackTiers(tierDefs, (part.l || 2700) * 0.46, (part.w || 1100) * 0.43, 45);
    return surfaces;
  }

  // Nếu Asset Contract có khai báo >= 2 slot ở các cao độ khác nhau (>= 150mm) -> tự sinh đủ các tầng đỡ
  const effSlots = getEffectiveContract(part)?.traits?.slots;
  if (Array.isArray(effSlots) && effSlots.length >= 2) {
    const uniqueHeights = [];
    for (const sl of effSlots) {
      const yMm = Math.round(Number(sl?.pos_m?.[1] || 0) * 1000);
      if (yMm >= 0 && !uniqueHeights.some(h => Math.abs(h - yMm) < 140)) {
        uniqueHeights.push(yMm);
      }
    }
    if (uniqueHeights.length >= 2) {
      uniqueHeights.sort((a, b) => a - b);
      const tierDefs = uniqueHeights.map((hMm, idx) => {
        const nextH = uniqueHeights[idx + 1];
        return {
          hMm,
          maxItemH: nextH ? Math.max(160, nextH - hMm - 32) : 1100,
          tierLabel: `Tầng ${idx + 1}/${uniqueHeights.length}`
        };
      });
      pushRackTiers(tierDefs, (part.l || 800) * 0.47, (part.w || 600) * 0.46);
      return surfaces;
    }
  }

  // 2b. Ghế ESD / Ghế xoay thao tác: cung cấp mặt 'seat' cho phép OP ngồi trực tiếp lên ghế (chân OP chạm sàn z=0, hông đặt đúng đệm 0.48m!)
  if (isChairPart(part)) {
    const effChair = getEffectiveContract(part);
    const seatHMm = Math.round(Number(effChair?.traits?.seat?.seat_height_m || 0.48) * 1000);
    const halfX = Math.max(240, (part.l || 420) * 0.68);
    const halfZ = Math.max(240, (part.w || 420) * 0.68);
    surfaces.push({
      kind: 'seat',
      label: `Ghế "${part.name}"`,
      topZ: Math.round(baseZ),
      seatHeightMm: seatHMm,
      hasBackrest: Boolean(effChair?.traits?.seat?.has_backrest || aid === 'STN_ESD_CHAIR_01' || part.shape === 'chair'),
      lxMin: -halfX,
      lxMax: halfX,
      lzMin: -halfZ,
      lzMax: halfZ,
      centerLz: 0,
      widthMm: part.w || 420,
      snapAlign: false,
      maxItemW: 850
    });
    return surfaces;
  }

  // 3. Bàn thao tác (STN_BENCH_*, STN_SOLDER_*), Bàn đơn 1 mặt phẳng (tuyệt đối loại trừ Ghế ESD & Ionizer)
  const isBenchLike = isTrueWorkbenchPart(part);
  if (isBenchLike) {
    const eff = getEffectiveContract(part);
    const slotY = eff?.traits?.slots?.[0]?.pos_m?.[1];
    let surfaceH = slotY ? Math.round(Number(slotY) * 1000) : part.h;
    if (!slotY && part.h > 1050 && (part.shape === 'workstation' || aid.startsWith('STN_'))) {
      surfaceH = 780;
    }
    surfaces.push({
      kind: 'tabletop',
      label: `Mặt bàn "${part.name}"`,
      topZ: Math.round(baseZ + surfaceH),
      lxMin: -part.l * 0.5 - 40,
      lxMax: part.l * 0.5 + 40,
      lzMin: -part.w * 0.5 - 40,
      lzMax: part.w * 0.5 + 40,
      centerLz: 0,
      widthMm: part.w,
      snapAlign: false,
      maxItemW: part.w * 1.35
    });
    return surfaces;
  }

  // 3. Pallet, Thùng liệu, Khay, Xe đẩy sàn phẳng, Bàn tổ trưởng có hỗ trợ xếp chồng (stackable / canSupportTop)
  if (part.canSupportTop || part.stackable) {
    const effStack = getEffectiveContract(part);
    const singleSlotY = effStack?.traits?.slots?.length === 1
      ? Math.round(Number(effStack.traits.slots[0]?.pos_m?.[1] || 0) * 1000)
      : 0;
    const deckH = (singleSlotY > 50 && singleSlotY < (part.h || 0) - 80)
      ? singleSlotY
      : part.h;
    surfaces.push({
      kind: 'stack_top',
      label: part.name,
      topZ: Math.round(baseZ + deckH),
      lxMin: -part.l * 0.5 - 30,
      lxMax: part.l * 0.5 + 30,
      lzMin: -part.w * 0.5 - 30,
      lzMax: part.w * 0.5 + 30,
      centerLz: 0,
      widthMm: part.w,
      snapAlign: false,
      maxItemW: part.w * 1.35
    });
  }

  return surfaces;
}

/**
 * Chuyển điểm (wx, wy) sang tọa độ cục bộ (lx, lz) của Part (mm)
 */
export function worldToPartLocal2D(part, wx, wy) {
  const dx = wx - part.x;
  const dy = wy - part.y;
  const rad = -degToRad(part.rotDeg || 0);
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return {
    lx: dx * cos - dy * sin,
    lz: dx * sin + dy * cos
  };
}

export function partLocalToWorld2D(part, lx, lz) {
  const rad = degToRad(part.rotDeg || 0);
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return {
    x: part.x + lx * cos - lz * sin,
    y: part.y + lx * sin + lz * cos
  };
}

/**
 * Bắt điểm OSNAP vào giao điểm lưới cột nhà xưởng khi vẽ tường / đo khoảng cách
 */
export function findColumnOsnap(x, y, meta, snapRadiusMm = 450) {
  const gx = Math.round(x / meta.gridStepX) * meta.gridStepX;
  const gy = Math.round(y / meta.gridStepY) * meta.gridStepY;
  if (gx >= 0 && gx <= meta.width && gy >= 0 && gy <= meta.depth) {
    const d = Math.hypot(gx - x, gy - y);
    if (d <= snapRadiusMm) {
      return { x: gx, y: gy, kind: 'GRID_INTERSECT' };
    }
  }
  return null;
}

/**
 * Căn chỉnh thông minh thùng / hộp / khay khi xếp lên Pallet, Mặt bàn hoặc Tầng kệ lớn:
 * - Tự xoay vuông góc theo hướng Pallet chủ
 * - Tự hít mép kề sát các thùng đã đặt trên cùng Pallet (hở 10mm) hoặc thẳng hàng với mép Pallet / lưới ô đều
 * - Xuất đường gióng Alignment Guides màu vàng-xanh để người dùng nhìn thấy ngay
 */
export function snapBoxOntoSupportSurface(cand, supportPart, sf, lx, lz, allParts = [], excludeSet = new Set(), altBypass = false) {
  const pRot = normalizeDeg(supportPart.rotDeg || 0);
  const cRot = normalizeDeg(cand.rotDeg || 0);
  let relQuarter = Math.round(((cRot - pRot + 360) % 360) / 90) % 4;
  if (sf.kind === 'rack_tier' && !altBypass) {
    const alongSpan = relQuarter % 2 === 1 ? cand.w : cand.l;
    const acrossSpan = relQuarter % 2 === 1 ? cand.l : cand.w;
    const shelfL = (sf.usableHalfX || supportPart.l * 0.46) * 2;
    const shelfW = (sf.usableHalfZ || supportPart.w * 0.45) * 2;
    if (acrossSpan > shelfW * 1.22 && alongSpan <= shelfW * 1.22 && acrossSpan <= shelfL * 1.15) {
      relQuarter = (relQuarter + 1) % 4;
    }
  }
  const nextRot = altBypass ? cand.rotDeg : normalizeDeg(pRot + relQuarter * 90);
  const halfX = (relQuarter % 2 === 1 ? cand.w : cand.l) * 0.5;
  const halfZ = (relQuarter % 2 === 1 ? cand.l : cand.w) * 0.5;

  const halfSupX = sf.kind === 'rack_tier'
    ? (sf.usableHalfX || supportPart.l * 0.46)
    : supportPart.l * 0.5;
  const halfSupZ = sf.kind === 'rack_tier'
    ? (sf.usableHalfZ || supportPart.w * 0.45)
    : supportPart.w * 0.5;

  const PAD = 0;
  const GAP_PREF = 10;
  const spanX = halfSupX * 2;
  const spanZ = halfSupZ * 2;
  // Khe hở thích ứng: nếu N thùng vừa khít mép Pallet (VD 2 x KLT 600 trên Pallet 1200) thì khe = 0 thay vì tràn mép
  const fitGap = (span, half) => {
    const nWithGap = Math.max(1, Math.floor((span + GAP_PREF) / (half * 2 + GAP_PREF)));
    const nTight = Math.max(1, Math.floor((span + 0.5) / (half * 2)));
    if (nTight > nWithGap && nTight > 1) {
      return { n: nTight, gap: Math.max(0, (span - nTight * half * 2) / (nTight - 1)) };
    }
    return { n: nWithGap, gap: GAP_PREF };
  };
  const fitX = fitGap(spanX, halfX);
  const fitZ = fitGap(spanZ, halfZ);
  const GAP_X = fitX.gap;
  const GAP_Z = fitZ.gap;
  const limX = Math.max(0, halfSupX - halfX - PAD);
  const limZ = Math.max(0, halfSupZ - halfZ - PAD);
  const clampedLx = Math.max(-limX, Math.min(limX, lx));
  const clampedLz = Math.max(-limZ, Math.min(limZ, lz));

  if (altBypass) {
    const wPos = partLocalToWorld2D(supportPart, clampedLx, clampedLz);
    return { x: Math.round(wPos.x), y: Math.round(wPos.y), rotDeg: nextRot, guides: [], snapped: false };
  }

  // Thu thập toàn bộ thùng/hộp anh em đang nằm trên cùng mặt Pallet / Bàn / Tầng kệ
  const siblings = [];
  const candLv = cand.levelId || supportPart.levelId || 'lv-1';
  for (const other of allParts) {
    if (!other || other.id === supportPart.id || other.id === cand.id || excludeSet.has(other.id)) continue;
    if ((other.levelId || 'lv-1') !== candLv) continue;
    if (Math.abs((other.z || 0) - sf.topZ) > 35) continue;
    const oLoc = worldToPartLocal2D(supportPart, other.x, other.y);
    if (Math.abs(oLoc.lx) > halfSupX + 60 || Math.abs(oLoc.lz) > halfSupZ + 60) continue;
    const relO = Math.round(((normalizeDeg(other.rotDeg || 0) - pRot + 360) % 360) / 90) % 2;
    siblings.push({
      id: other.id,
      lx: oLoc.lx,
      lz: oLoc.lz,
      halfX: (relO === 1 ? other.w : other.l) * 0.5,
      halfZ: (relO === 1 ? other.l : other.w) * 0.5
    });
  }

  const overlapsSiblings = (tx, tz) => siblings.some(s =>
    Math.abs(tx - s.lx) < (halfX + s.halfX - 1) &&
    Math.abs(tz - s.lz) < (halfZ + s.halfZ - 1)
  );

  // Sinh các mốc tọa độ chuẩn X & Z (ưu tiên mép tiếp xúc anh em -> căn thẳng hàng anh em -> mép Pallet -> lưới đều)
  const candXs = new Map();
  const candZs = new Map();
  const addAnchor = (map, val, prio, kind) => {
    const v = Math.max(-limX, Math.min(limX, Math.round(val)));
    if (!Number.isFinite(v)) return;
    const prev = map.get(v);
    if (!prev || prio < prev.prio) map.set(v, { val: v, prio, kind });
  };
  const addAnchorZ = (map, val, prio, kind) => {
    const v = Math.max(-limZ, Math.min(limZ, Math.round(val)));
    if (!Number.isFinite(v)) return;
    const prev = map.get(v);
    if (!prev || prio < prev.prio) map.set(v, { val: v, prio, kind });
  };

  for (const s of siblings) {
    // Hít tiếp xúc kề bên (hở 10mm)
    addAnchor(candXs, s.lx - s.halfX - halfX - GAP_X, 1, 'sibling_flush');
    addAnchor(candXs, s.lx + s.halfX + halfX + GAP_X, 1, 'sibling_flush');
    addAnchorZ(candZs, s.lz - s.halfZ - halfZ - GAP_Z, 1, 'sibling_flush');
    addAnchorZ(candZs, s.lz + s.halfZ + halfZ + GAP_Z, 1, 'sibling_flush');

    // Căn thẳng mép / tâm với thùng anh em
    addAnchor(candXs, s.lx, 2, 'sibling_align');
    addAnchor(candXs, s.lx - s.halfX + halfX, 2, 'sibling_align');
    addAnchor(candXs, s.lx + s.halfX - halfX, 2, 'sibling_align');
    addAnchorZ(candZs, s.lz, 2, 'sibling_align');
    addAnchorZ(candZs, s.lz - s.halfZ + halfZ, 2, 'sibling_align');
    addAnchorZ(candZs, s.lz + s.halfZ - halfZ, 2, 'sibling_align');
  }

  // Mép chuẩn Pallet + tâm Pallet
  addAnchor(candXs, -limX, 3, 'edge');
  addAnchor(candXs, limX, 3, 'edge');
  addAnchor(candXs, 0, 4, 'center');
  addAnchorZ(candZs, -limZ, 3, 'edge');
  addAnchorZ(candZs, limZ, 3, 'edge');
  addAnchorZ(candZs, 0, 4, 'center');

  // Các ô lưới tự động trên Pallet (VD: 4 thùng KLT 600x400 trên Pallet 1200x1000 -> lưới 2x2!)
  const cols = fitX.n;
  const rows = fitZ.n;
  const gridXs = [];
  const gridZs = [];
  const totalGridW = cols * (halfX * 2) + (cols - 1) * GAP_X;
  const totalGridD = rows * (halfZ * 2) + (rows - 1) * GAP_Z;
  for (let c = 0; c < cols; c++) {
    const gx = Math.max(-limX, Math.min(limX, -totalGridW * 0.5 + halfX + c * (halfX * 2 + GAP_X)));
    gridXs.push(gx);
    addAnchor(candXs, gx, 5, 'grid');
  }
  for (let r = 0; r < rows; r++) {
    const gz = Math.max(-limZ, Math.min(limZ, -totalGridD * 0.5 + halfZ + r * (halfZ * 2 + GAP_Z)));
    gridZs.push(gz);
    addAnchorZ(candZs, gz, 5, 'grid');
  }

  const SNAP_RAD = 165;
  const pickAxis = (map, rawVal, fallbackGrid) => {
    let best = null;
    let bestScore = Infinity;
    for (const a of map.values()) {
      const d = Math.abs(a.val - rawVal);
      if (d <= SNAP_RAD) {
        const sc = d + a.prio * 14;
        if (sc < bestScore) { bestScore = sc; best = a; }
      }
    }
    if (best) return best;
    // Nếu ngoài bán kính 165mm, vẫn bắt nhẹ về ô lưới gần nhất nếu kích thước vừa khít
    if (fallbackGrid.length >= 2) {
      let nearG = fallbackGrid[0];
      let nearD = Infinity;
      for (const gv of fallbackGrid) {
        const d = Math.abs(gv - rawVal);
        if (d < nearD) { nearD = d; nearG = gv; }
      }
      return { val: Math.round(nearG), prio: 6, kind: 'grid' };
    }
    return { val: Math.round(snapToGrid(rawVal, 25)), prio: 9, kind: 'step' };
  };

  const ax = pickAxis(candXs, clampedLx, gridXs);
  const az = pickAxis(candZs, clampedLz, gridZs);
  let slx = ax.val;
  let slz = az.val;
  let snappedKind = ax.kind !== 'step' || az.kind !== 'step';

  // Nếu ô đang chọn đụng nhẹ thùng đã đặt sẵn -> trượt mượt sang cặp tọa độ / ô lưới trống gần con trỏ nhất!
  if (overlapsSiblings(slx, slz)) {
    const freePairs = [];
    for (const axC of candXs.values()) {
      for (const azC of candZs.values()) {
        if (!overlapsSiblings(axC.val, azC.val)) {
          const dist = Math.hypot(axC.val - clampedLx, azC.val - clampedLz) + (axC.prio + azC.prio) * 18;
          freePairs.push({ lx: axC.val, lz: azC.val, dist });
        }
      }
    }
    freePairs.sort((a, b) => a.dist - b.dist);
    if (freePairs.length && freePairs[0].dist < 900) {
      slx = freePairs[0].lx;
      slz = freePairs[0].lz;
      snappedKind = true;
    }
  }

  const wPos = partLocalToWorld2D(supportPart, slx, slz);
  const guides = [];
  if (snappedKind) {
    const p1 = partLocalToWorld2D(supportPart, slx, -halfSupZ);
    const p2 = partLocalToWorld2D(supportPart, slx, halfSupZ);
    guides.push({ kind: 'align', x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y });
    const p3 = partLocalToWorld2D(supportPart, -halfSupX, slz);
    const p4 = partLocalToWorld2D(supportPart, halfSupX, slz);
    guides.push({ kind: 'align', x1: p3.x, y1: p3.y, x2: p4.x, y2: p4.y });
  }

  return {
    x: Math.round(wPos.x),
    y: Math.round(wPos.y),
    rotDeg: nextRot,
    guides,
    snapped: snappedKind
  };
}

/**
 * Tìm điểm bắt thẳng tâm Pallet / Kệ nhiều tầng (khi xếp chồng cùng cỡ)
 */
export function hitTestPart2D(part, wx, wy, padMm = 0) {
  const { lx, lz } = worldToPartLocal2D(part, wx, wy);
  return (
    Math.abs(lx) <= part.l / 2 + padMm &&
    Math.abs(lz) <= part.w / 2 + padMm
  );
}

// ==========================================================================
// TỰ ĐỘNG HÍT MÉP KHI KÉO GIÃN 2 ĐẦU BĂNG TẢI & TÍNH TỔNG CHIỀU DÀI CHUỖI MÁY
// ==========================================================================

function _isChainSpanEligible(p) {
  if (!p) return false;
  const aid = String(p.assetId || '');
  if (aid.startsWith('OPR_') || aid.startsWith('VEH_') || aid.startsWith('CNT_') || aid.startsWith('FAC_')) return false;
  if (['column', 'door', 'roller_door', 'window', 'stairs', 'stairs_l', 'operator', 'chair', 'tote', 'box', 'carton', 'pallet'].includes(p.shape)) return false;
  return Boolean(
    isConveyorLikePart(p) ||
    p.hasInOutPorts ||
    aid.startsWith('MCH_') ||
    aid.startsWith('JIG_LIFTER') ||
    aid.startsWith('STN_') ||
    ['machine', 'oven', 'robot', 'workstation'].includes(p.shape)
  );
}

/**
 * Chiếu 4 góc OBB (và cổng nối nếu có) của part p lên trục đơn vị (ux, uy) tính từ gốc (originX, originY)
 */
function _projectPartAlongAxis(p, originX, originY, ux, uy) {
  const vx = -uy, vy = ux;
  const rad = degToRad(p.rotDeg || 0);
  const cos = Math.cos(rad), sin = Math.sin(rad);
  const hl = (p.l || 600) * 0.5;
  const hw = (p.w || 600) * 0.5;
  let minU = Infinity, maxU = -Infinity;
  let minV = Infinity, maxV = -Infinity;
  for (const [lx, lz] of [[-hl, -hw], [hl, -hw], [hl, hw], [-hl, hw]]) {
    const wx = p.x + lx * cos - lz * sin;
    const wy = p.y + lx * sin + lz * cos;
    const dx = wx - originX;
    const dy = wy - originY;
    const pu = dx * ux + dy * uy;
    const pv = dx * vx + dy * vy;
    if (pu < minU) minU = pu;
    if (pu > maxU) maxU = pu;
    if (pv < minV) minV = pv;
    if (pv > maxV) maxV = pv;
  }
  return { minU, maxU, minV, maxV, centerU: (minU + maxU) * 0.5, centerV: (minV + maxV) * 0.5 };
}

/**
 * Khi kéo tay nắm đầu trái (-1) hoặc đầu phải (+1) của băng tải thẳng:
 * Tự động hít từ tính (trong bán kính snapRadiusMm) vào đúng mép đầu/cuối của bất kỳ
 * băng tải, lò hàn, máy inline hay Lifter nào nằm phía trên, dưới hoặc song song gần đó!
 */
export function findConveyorEndSnap(convPart, endSign, rawWorldPt, allParts = [], excludeIds = new Set(), snapRadiusMm = 320, opts = null) {
  if (!convPart || !rawWorldPt) return null;
  if (snapRadiusMm && typeof snapRadiusMm === 'object') {
    opts = snapRadiusMm;
    snapRadiusMm = Number(opts.snapRadiusMm) || 320;
  }
  const isVis = typeof opts?.isPartVisible === 'function' ? opts.isPartVisible : null;
  const rad = degToRad(convPart.rotDeg || 0);
  const ux = Math.cos(rad);
  const uy = Math.sin(rad);
  const vx = -uy;
  const vy = ux;
  const lvId = convPart.levelId || 'lv-1';

  const rawU = (rawWorldPt.x - convPart.x) * ux + (rawWorldPt.y - convPart.y) * uy;

  let best = null;
  let bestDist = snapRadiusMm;

  for (const other of allParts) {
    if (!other || other.id === convPart.id || excludeIds.has(other.id)) continue;
    if ((other.levelId || 'lv-1') !== lvId) continue;
    if (isVis && !isVis(other)) continue;
    if (!_isChainSpanEligible(other)) continue;

    const proj = _projectPartAlongAxis(other, convPart.x, convPart.y, ux, uy);
    // Chỉ xét các thiết bị nằm trong hành lang dọc tuyến (lệch ngang <= 4.5m)
    if (Math.abs(proj.centerV) > 4500) continue;

    const candidatesU = [proj.minU, proj.maxU];
    const ports = getPartWorldPorts(other);
    for (const pt of ports) {
      const pu = (pt.x - convPart.x) * ux + (pt.y - convPart.y) * uy;
      candidatesU.push(pu);
    }

    for (const candU of candidatesU) {
      const d = Math.abs(candU - rawU);
      if (d < bestDist) {
        bestDist = d;
        const sx = convPart.x + candU * ux;
        const sy = convPart.y + candU * uy;
        const ox = convPart.x + candU * ux + proj.centerV * vx;
        const oy = convPart.y + candU * uy + proj.centerV * vy;
        best = {
          u: candU,
          x: Math.round(sx),
          y: Math.round(sy),
          targetPartId: other.id,
          targetName: other.name || other.assetId || 'Thiết bị',
          guide: {
            kind: 'align',
            x1: Math.round(sx - vx * Math.max(450, (convPart.w || 600) * 0.6)),
            y1: Math.round(sy - vy * Math.max(450, (convPart.w || 600) * 0.6)),
            x2: Math.round(ox + vx * (proj.centerV >= 0 ? 450 : -450)),
            y2: Math.round(oy + vy * (proj.centerV >= 0 ? 450 : -450))
          }
        };
      }
    }
  }
  return best;
}

/**
 * Tự động dò toàn bộ chuỗi băng tải + lò hàn + máy thẳng hàng phía trên/dưới/song song với targetPart
 * để tính tổng chiều dài thực (không cần cộng tay!).
 * - Nếu targetPart là băng tải hồi Jig dưới gầm (CNV_JIG_RETURN_01) nằm giữa 2 Lifter Up/Down:
 *   tự cắt đúng khoảng lọt lòng giữa 2 Lifter để nối khít 0mm!
 */
export function computeUpperChainSpan(targetPart, allParts = []) {
  if (!targetPart) return null;
  const lvId = targetPart.levelId || 'lv-1';
  const isLowRet = targetPart.assetId === 'CNV_JIG_RETURN_01' || Boolean(targetPart.traits?.is_return_conveyor);
  const isAuxDeck = Boolean(
    targetPart.deckPos === 'upper' ||
    targetPart.deckPos === 'lower' ||
    targetPart.upperDeck ||
    (targetPart.z || 0) >= 400
  );

  const rad = degToRad(targetPart.rotDeg || 0);
  const ux = Math.cos(rad);
  const uy = Math.sin(rad);
  const vx = -uy;
  const vy = ux;

  // Tìm tất cả thiết bị flow thẳng hàng (song song 0° hoặc 180°) trên tuyến chính (sàn), bỏ qua bản thân & các băng hồi/băng phụ khác
  const pool = allParts.filter(p => {
    if (!p || p.id === targetPart.id) return false;
    if ((p.levelId || 'lv-1') !== lvId) return false;
    if (!_isChainSpanEligible(p)) return false;
    if (p.assetId === 'CNV_JIG_RETURN_01' || Boolean(p.traits?.is_return_conveyor)) return false;
    if (p.assetId === 'CNV_JIG_RETURN_HORIZ_01' || p.assetId === 'CNV_JIG_XFER_CROSS_01') return false;
    if (p.deckPos === 'upper' || p.deckPos === 'lower' || p.upperDeck || (p.z || 0) >= 400) return false;
    const dAng = angleDiffDeg(p.rotDeg || 0, targetPart.rotDeg || 0);
    if (dAng > 22 && Math.abs(dAng - 180) > 22) return false;
    return true;
  });
  if (!pool.length) return null;

  // 1. Tìm hạt giống (seed) nằm ngay trên/dưới/gần nhất với targetPart
  // Ưu tiên tuyệt đối cụm có Băng tải (tránh bắt nhầm 1 chiếc bàn thao tác lẻ 1m đứng cạnh băng tải!)
  const targetHalfL = (targetPart.l || 1000) * 0.5;
  let seed = null;
  let bestSeedScore = Infinity;
  for (const p of pool) {
    if (!isConveyorLikePart(p) && !String(p.assetId || '').startsWith('MCH_')) continue;
    const pr = _projectPartAlongAxis(p, targetPart.x, targetPart.y, ux, uy);
    const latDist = Math.abs(pr.centerV);
    if (latDist > 2600) continue;
    // Nếu targetPart đang là băng tải chính cùng cao độ (không phải hồi gầm / băng phụ trên-dưới) -> bỏ qua thiết bị nối tiếp cùng tim để chỉ khớp với tuyến song song
    if (!isLowRet && !isAuxDeck && latDist < 420) continue;
    const overlapU = Math.min(pr.maxU, targetHalfL + 400) - Math.max(pr.minU, -targetHalfL - 400);
    if (overlapU < -600) continue;
    const score = latDist * 2.5 + Math.abs(pr.centerU) * 0.2;
    if (score < bestSeedScore) {
      bestSeedScore = score;
      seed = p;
    }
  }
  if (!seed) return null;

  // Lấy trục chuẩn theo seed (luôn giữ thẳng hàng với tuyến chính!)
  const seedRad = degToRad(seed.rotDeg || 0);
  const sux = Math.cos(seedRad);
  const suy = Math.sin(seedRad);
  const svx = -suy;
  const svy = sux;

  // 2. BFS mở rộng toàn bộ các thiết bị nối tiếp nhau dọc cùng tim tuyến với seed (băng tải + lò hàn + máy inline + Lifter)
  const sameAxisPool = pool.filter(p => {
    const pr = _projectPartAlongAxis(p, seed.x, seed.y, sux, suy);
    return Math.abs(pr.centerV) <= 520;
  });

  const visited = new Set([seed.id]);
  const queue = [seed];
  const chainParts = [seed];

  while (queue.length) {
    const cur = queue.shift();
    const curPr = _projectPartAlongAxis(cur, seed.x, seed.y, sux, suy);
    for (const cand of sameAxisPool) {
      if (visited.has(cand.id)) continue;
      const candPr = _projectPartAlongAxis(cand, seed.x, seed.y, sux, suy);
      // Hai thiết bị nối liền nhau (khe hở <= 350mm hoặc chạm nhẹ)
      const gap = Math.max(candPr.minU - curPr.maxU, curPr.minU - candPr.maxU);
      if (gap <= 350) {
        visited.add(cand.id);
        queue.push(cand);
        chainParts.push(cand);
      }
    }
  }

  // Nếu là băng tải hồi gầm giữa 2 Lifter (Up & Down) -> cắt lấy đoạn lọt lòng giữa 2 Lifter (không đè thân Lifter!)
  let spanParts = chainParts;
  if (isLowRet) {
    const nonLifters = chainParts.filter(p => !String(p.assetId || '').startsWith('JIG_LIFTER') && !p.traits?.lifter);
    if (nonLifters.length > 0) spanParts = nonLifters;
  }

  let minU = Infinity, maxU = -Infinity;
  let sumV = 0;
  for (const p of spanParts) {
    const pr = _projectPartAlongAxis(p, seed.x, seed.y, sux, suy);
    if (pr.minU < minU) minU = pr.minU;
    if (pr.maxU > maxU) maxU = pr.maxU;
    sumV += pr.centerV;
  }

  const lengthMm = Math.max(500, Math.round(maxU - minU));
  const midU = (minU + maxU) * 0.5;
  const avgV = sumV / spanParts.length;
  // Giữ độ lệch ngang hiện tại nếu targetPart đang chạy song song bên hông (VD hồi Jig ngang SMT),
  // ngược lại (hồi gầm hoặc tầng trên) căn đúng tim tuyến chính!
  const targetCurV = (targetPart.x - seed.x) * svx + (targetPart.y - seed.y) * svy;
  const useV = (isLowRet || isAuxDeck || Math.abs(targetCurV - avgV) < 420) ? avgV : targetCurV;

  const cx = Math.round(seed.x + midU * sux + useV * svx);
  const cy = Math.round(seed.y + midU * suy + useV * svy);
  const mainRot = normalizeDeg(seed.rotDeg || 0);
  const matchedRot = isLowRet ? normalizeDeg(mainRot + 180) : mainRot;

  return {
    x: cx,
    y: cy,
    l: lengthMm,
    rotDeg: matchedRot,
    mainRotDeg: mainRot,
    partCount: spanParts.length,
    chainParts
  };
}

/**
 * Tính tổng chiều dài nhịp (Span) của tập hợp nhiều đối tượng đang chọn (VD: chọn 3 băng tải + lò hàn + máy AOI)
 */
export function computeSelectionSpan(selectedParts = []) {
  const eligible = (selectedParts || []).filter(_isChainSpanEligible);
  if (eligible.length < 1) return null;

  // Chọn trục chủ đạo theo thiết bị dài nhất trong nhóm chọn, chỉ gộp trong cùng một tầng
  const anchor = [...eligible].sort((a, b) => (b.l || 0) - (a.l || 0))[0];
  const anchorLvId = anchor.levelId || 'lv-1';
  const sameLvEligible = eligible.filter(p => (p.levelId || 'lv-1') === anchorLvId);
  const mainRot = normalizeDeg(anchor.rotDeg || 0);
  const rad = degToRad(mainRot);
  const ux = Math.cos(rad);
  const uy = Math.sin(rad);
  const vx = -uy;
  const vy = ux;

  let minU = Infinity, maxU = -Infinity;
  let minV = Infinity, maxV = -Infinity;
  let sumV = 0;
  let maxW = 600;
  for (const p of sameLvEligible) {
    const pr = _projectPartAlongAxis(p, anchor.x, anchor.y, ux, uy);
    if (pr.minU < minU) minU = pr.minU;
    if (pr.maxU > maxU) maxU = pr.maxU;
    if (pr.minV < minV) minV = pr.minV;
    if (pr.maxV > maxV) maxV = pr.maxV;
    sumV += pr.centerV;
    if (isConveyorLikePart(p)) maxW = Math.max(maxW, p.w || 600);
  }

  const lengthMm = Math.max(500, Math.round(maxU - minU));
  const midU = (minU + maxU) * 0.5;
  const avgV = sumV / sameLvEligible.length;

  return {
    x: Math.round(anchor.x + midU * ux + avgV * vx),
    y: Math.round(anchor.y + midU * uy + avgV * vy),
    l: lengthMm,
    w: Math.min(1200, Math.max(400, Math.round(maxW))),
    rotDeg: mainRot,
    levelId: anchorLvId,
    zoneId: anchor.zoneId || null,
    lineId: anchor.lineId || null,
    count: sameLvEligible.length
  };
}
