// ==========================================================================
// Động cơ Bắt điểm Chuẩn Mini-CAD (Grid, Ortho, OSNAP, Nam châm Port 3D + Góc Vuông 90° & Bề Mặt Đỡ)
// ==========================================================================

import { getEffectiveContract, isTrueWorkbenchPart, isChairPart } from './assetContract.js';
import {
  normalizeAccessories,
  computeConveyorDims,
  isStraightConveyorPart,
  getConveyorSlopeMetrics
} from '../parts/conveyorAccessories.js';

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

const BENCHTOP_STACKABLE_ASSET_IDS = new Set([
  'MCH_CLAMSHELL_ICT_01',
  'MCH_MANUAL_JIG_BENCH_01',
  'MCH_RF_SHIELD_BOX_01',
  'STN_SOLDER_FUME_HOOD_01',
  'MCH_LABEL_PRINTER_01',
  'MCH_DEPANEL_V_CUT_01'
]);

export function isStackableOnSurfacePart(part) {
  if (!part) return false;
  const aid = String(part.assetId || '');
  if (BENCHTOP_STACKABLE_ASSET_IDS.has(aid)) return true;
  const eff = getEffectiveContract(part);
  return Boolean(
    part.traits?.stackable_on_surface ||
    part.contract?.traits?.stackable_on_surface ||
    eff?.traits?.stackable_on_surface
  );
}

export function isStairShape(shape) {
  return shape === 'stairs' || shape === 'stairs_l' || shape === 'stairs_u';
}

export function isStairPart(part) {
  return Boolean(part && isStairShape(part.shape));
}

export function getStairGeometryMetrics(part) {
  const shape = isStairShape(part?.shape) ? part.shape : 'stairs';
  const L = Math.max(800, Number(part?.l) || (shape === 'stairs_u' ? 3200 : shape === 'stairs_l' ? 2800 : 3800));
  const W = Math.max(600, Number(part?.w) || (shape === 'stairs' ? 1200 : 2400));
  const H = Math.max(600, Number(part?.h) || 3600);

  if (shape === 'stairs_l') {
    const fw = Math.min(1200, Math.max(650, Math.min(L, W) * 0.46));
    const topLand = Math.min(fw * 0.65, Math.max(420, (W - fw) * 0.28));
    const runL = Math.max(300, L - fw);
    const lowLaneZ = -W * 0.5 + fw * 0.5;
    const highLaneX = L * 0.5 - fw * 0.5;
    const entryLocal = { lx: -L * 0.5, lz: lowLaneZ };
    const entryDirLocal = { x: 1, z: 0 };
    const midLandingRect = {
      lxMin: L * 0.5 - fw,
      lxMax: L * 0.5,
      lzMin: -W * 0.5,
      lzMax: -W * 0.5 + fw,
      hMm: H * 0.5
    };
    const landingRect = {
      lxMin: L * 0.5 - fw,
      lxMax: L * 0.5,
      lzMin: W * 0.5 - topLand,
      lzMax: W * 0.5
    };
    const landingCenterLocal = { lx: highLaneX, lz: W * 0.5 - topLand * 0.5 };
    const exitLocal = { lx: highLaneX, lz: W * 0.5 };
    const exitDirLocal = { x: 0, z: 1 };
    const centerlineLocalMm = [
      { lx: -L * 0.5, lz: lowLaneZ, hMm: 0 },
      { lx: L * 0.5 - fw, lz: lowLaneZ, hMm: H * 0.5 },
      { lx: highLaneX, lz: lowLaneZ, hMm: H * 0.5 },
      { lx: highLaneX, lz: -W * 0.5 + fw, hMm: H * 0.5 },
      { lx: highLaneX, lz: W * 0.5 - topLand, hMm: H },
      { lx: highLaneX, lz: W * 0.5, hMm: H }
    ];
    return {
      shape,
      L,
      W,
      H,
      fw,
      landingL: topLand,
      runL,
      midL: fw,
      topL: topLand,
      topLand,
      gap: 0,
      lowLaneZ,
      highLaneX,
      laneLowZ: lowLaneZ,
      laneHighZ: lowLaneZ,
      midLandingRect,
      landingRect,
      entryLocal,
      entryDirLocal,
      landingCenterLocal,
      exitLocal,
      exitDirLocal,
      centerlineLocalMm
    };
  }

  if (shape === 'stairs_u') {
    const gap = Math.min(200, Math.max(80, W * 0.08));
    const fw = Math.max(600, (W - gap) * 0.5);
    const midL = Math.min(1100, Math.max(650, L * 0.34));
    const topL = Math.min(620, Math.max(380, (L - midL) * 0.24));
    const runL = Math.max(300, L - midL);
    const laneLowZ = -W * 0.5 + fw * 0.5;
    const laneHighZ = W * 0.5 - fw * 0.5;
    const entryLocal = { lx: -L * 0.5, lz: laneLowZ };
    const entryDirLocal = { x: 1, z: 0 };
    const midLandingRect = {
      lxMin: L * 0.5 - midL,
      lxMax: L * 0.5,
      lzMin: -W * 0.5,
      lzMax: W * 0.5,
      hMm: H * 0.5
    };
    const landingRect = {
      lxMin: -L * 0.5,
      lxMax: -L * 0.5 + topL,
      lzMin: gap * 0.5,
      lzMax: W * 0.5
    };
    const landingCenterLocal = { lx: -L * 0.5 + topL * 0.5, lz: laneHighZ };
    const exitLocal = { lx: -L * 0.5, lz: laneHighZ };
    const exitDirLocal = { x: -1, z: 0 };
    const centerlineLocalMm = [
      { lx: -L * 0.5, lz: laneLowZ, hMm: 0 },
      { lx: L * 0.5 - midL, lz: laneLowZ, hMm: H * 0.5 },
      { lx: L * 0.5 - midL * 0.5, lz: laneLowZ, hMm: H * 0.5 },
      { lx: L * 0.5 - midL * 0.5, lz: laneHighZ, hMm: H * 0.5 },
      { lx: L * 0.5 - midL, lz: laneHighZ, hMm: H * 0.5 },
      { lx: -L * 0.5 + topL, lz: laneHighZ, hMm: H },
      { lx: -L * 0.5, lz: laneHighZ, hMm: H }
    ];
    return {
      shape,
      L,
      W,
      H,
      fw,
      landingL: topL,
      runL,
      midL,
      topL,
      topLand: topL,
      gap,
      lowLaneZ: laneLowZ,
      highLaneX: -L * 0.5 + topL * 0.5,
      laneLowZ,
      laneHighZ,
      midLandingRect,
      landingRect,
      entryLocal,
      entryDirLocal,
      landingCenterLocal,
      exitLocal,
      exitDirLocal,
      centerlineLocalMm
    };
  }

  const landingL = Math.min(750, Math.max(450, L * 0.26));
  const runL = Math.max(600, L - landingL);
  const fw = W;
  const entryLocal = { lx: -L * 0.5, lz: 0 };
  const entryDirLocal = { x: 1, z: 0 };
  const landingRect = {
    lxMin: L * 0.5 - landingL,
    lxMax: L * 0.5,
    lzMin: -W * 0.5,
    lzMax: W * 0.5
  };
  const landingCenterLocal = { lx: L * 0.5 - landingL * 0.5, lz: 0 };
  const exitLocal = { lx: L * 0.5, lz: 0 };
  const exitDirLocal = { x: 1, z: 0 };
  const centerlineLocalMm = [
    { lx: -L * 0.5, lz: 0, hMm: 0 },
    { lx: L * 0.5 - landingL, lz: 0, hMm: H },
    { lx: L * 0.5, lz: 0, hMm: H }
  ];
  return {
    shape,
    L,
    W,
    H,
    fw,
    landingL,
    runL,
    midL: 0,
    topL: landingL,
    topLand: landingL,
    gap: 0,
    lowLaneZ: 0,
    highLaneX: L * 0.5 - landingL * 0.5,
    laneLowZ: 0,
    laneHighZ: 0,
    midLandingRect: null,
    landingRect,
    entryLocal,
    entryDirLocal,
    landingCenterLocal,
    exitLocal,
    exitDirLocal,
    centerlineLocalMm
  };
}

export function getConveyorSideOverhangMm(part, side = 'any') {
  if (!part) return 0;
  if (getConveyorSlopeMetrics(part).isSloped) return 0;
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
    const rawDx = Number(sp.dir?.[0] ?? 1);
    const rawDz = Number(sp.dir?.[2] ?? 0);
    const dLen2D = Math.hypot(rawDx, rawDz);
    const dx = dLen2D > 1e-6 ? rawDx / dLen2D : rawDx;
    const dz = dLen2D > 1e-6 ? rawDz / dLen2D : rawDz;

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
        const sm = getConveyorSlopeMetrics(other);
        const otherHStart = sm.isSloped ? sm.hStartMm : (other.h || 800);
        const otherHEnd = sm.isSloped ? sm.hEndMm : otherHStart;

        for (const mp of myPorts) {
          if (mp.kind !== 'out' && mp.kind !== 'in') continue;

          // Chuyển tọa độ hiện tại của mp sang hệ trục cục bộ của băng other
          const dx = mp.x - other.x;
          const dy = mp.y - other.y;
          const localAlong = dx * cosO + dy * sinO;
          const localSide = -dx * sinO + dy * cosO;

          if (Math.abs(localAlong) > (candIsHorizJig ? halfLO + 120 : halfLO - 60)) continue;
          const uAlong = halfLO > 0 ? Math.max(0, Math.min(1, (localAlong + halfLO) / (halfLO * 2))) : 0.5;
          const otherTopZ = (other.z || 0) + otherHStart + (otherHEnd - otherHStart) * uAlong;
          const elevDiffMm = Math.abs(otherTopZ - mp.z);
          if (elevDiffMm > 220) continue;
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
  if (isStackableOnSurfacePart(part)) return surfaces;
  const baseZ = part.z || 0;
  if (isStairPart(part)) {
    if (!candidatePart || isStairPart(candidatePart)) {
      const m = getStairGeometryMetrics(part);
      surfaces.push({
        kind: 'stair_landing',
        tierIndex: 0,
        tierCount: 1,
        tierLabel: 'Chiếu nghỉ',
        label: `Chiếu nghỉ · "${part.name || 'Cầu thang'}"`,
        topZ: Math.round(baseZ + m.H),
        lxMin: m.landingRect.lxMin,
        lxMax: m.landingRect.lxMax,
        lzMin: m.landingRect.lzMin,
        lzMax: m.landingRect.lzMax,
        landingCenterLx: m.landingCenterLocal.lx,
        landingCenterLz: m.landingCenterLocal.lz,
        exitDirLocal: m.exitDirLocal,
        widthMm: Math.round(m.landingRect.lzMax - m.landingRect.lzMin),
        lengthMm: Math.round(m.landingRect.lxMax - m.landingRect.lxMin),
        snapAlign: false,
        maxItemW: 4000
      });
    }
    return surfaces;
  }
  const aid = String(part.assetId || '');
  const isConfigurableConv = isStraightConveyorPart(part);

  // 1. Băng tải thẳng: Thái bản / Rãnh 10cm dọc 2 bên + Tầng trên cho Băng tải nằm trên băng tải chính!
  if (isConfigurableConv) {
    if (getConveyorSlopeMetrics(part).isSloped) return surfaces;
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
    if (candidatePart && isStackableOnSurfacePart(candidatePart)) {
      const bL = part.l || 750;
      const bW = part.w || 550;
      surfaces.push({
        kind: 'tabletop',
        tierIndex: 1,
        tierCount: 2,
        tierLabel: 'Tầng 2/2 (Mặt bàn)',
        label: `Mặt bàn "${part.name || 'Bàn phụ ESD'}"`,
        topZ: Math.round(baseZ + 800 * sy),
        maxItemH: 1300,
        usableHalfX: Math.max(80, Math.round(bL * 0.5)),
        usableHalfZ: Math.max(80, Math.round(bW * 0.5)),
        lxMin: -bL * 0.5 - 40,
        lxMax: bL * 0.5 + 40,
        lzMin: -bW * 0.5 - 40,
        lzMax: bW * 0.5 + 40,
        centerLz: 0,
        widthMm: bW,
        snapAlign: false,
        maxItemW: bW * 1.35
      });
      return surfaces;
    }
    pushRackTiers([
      { hMm: 210 * sy, maxItemH: 545 * sy, tierLabel: 'Tầng 1/2 (Dưới)' },
      { hMm: 800 * sy, maxItemH: 1300, tierLabel: 'Tầng 2/2 (Mặt bàn)' }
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

  // 3. Bàn thao tác (STN_BENCH_*, STN_SOLDER_*, STN_PACKING_*), Bàn đơn 1 mặt phẳng (tuyệt đối loại trừ Ghế ESD & Ionizer)
  const isBenchLike = isTrueWorkbenchPart(part) || aid === 'STN_BENCH_ASM_01' || aid === 'STN_PACKING_BENCH_01';
  if (isBenchLike) {
    const eff = getEffectiveContract(part);
    const slotY = eff?.traits?.slots?.[0]?.pos_m?.[1];
    let surfaceH = slotY ? Math.round(Number(slotY) * 1000) : (part.h || 800);
    if (!slotY && (part.h || 800) > 1050 && (part.shape === 'workstation' || aid.startsWith('STN_'))) {
      surfaceH = (aid === 'STN_PACKING_BENCH_01' || aid === 'STN_BENCH_ASM_01') ? 800 : 780;
    }
    const bL = part.l || 1500;
    const bW = part.w || 800;
    surfaces.push({
      kind: 'tabletop',
      label: `Mặt bàn "${part.name || aid || 'Bàn thao tác'}"`,
      topZ: Math.round(baseZ + surfaceH),
      maxItemH: 1300,
      usableHalfX: Math.round(bL * 0.5),
      usableHalfZ: Math.round(bW * 0.5),
      lxMin: -bL * 0.5 - 40,
      lxMax: bL * 0.5 + 40,
      lzMin: -bW * 0.5 - 40,
      lzMax: bW * 0.5 + 40,
      centerLz: 0,
      widthMm: bW,
      snapAlign: false,
      maxItemW: bW * 1.35
    });
    return surfaces;
  }

  // 3. Pallet, Thùng liệu, Khay, Xe đẩy sàn phẳng, Bàn tổ trưởng / Bàn văn phòng có hỗ trợ xếp chồng (stackable / canSupportTop)
  if (part.canSupportTop || part.stackable) {
    const effStack = getEffectiveContract(part);
    const singleSlotY = effStack?.traits?.slots?.length === 1
      ? Math.round(Number(effStack.traits.slots[0]?.pos_m?.[1] || 0) * 1000)
      : 0;
    const isWorkbenchTop = Boolean(effStack?.traits?.workbench && singleSlotY > 50);
    const deckH = (singleSlotY > 50 && singleSlotY < (part.h || 0) - 80)
      ? singleSlotY
      : (isWorkbenchTop ? singleSlotY : part.h);
    surfaces.push({
      kind: isWorkbenchTop ? 'tabletop' : 'stack_top',
      label: part.name,
      topZ: Math.round(baseZ + deckH),
      ...(isWorkbenchTop ? {
        usableHalfX: Math.round(part.l * 0.5),
        usableHalfZ: Math.round(part.w * 0.5)
      } : {}),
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
  const isBenchtopFixture = isStackableOnSurfacePart(cand);
  const isBenchSurface = isBenchtopFixture && (sf.kind === 'tabletop' || sf.kind === 'rack_tier');
  const supL = supportPart.l || 1200;
  const supW = supportPart.w || 800;
  const pRot = normalizeDeg(supportPart.rotDeg || 0);
  const cRot = normalizeDeg(cand.rotDeg || 0);
  let relQuarter = Math.round(((cRot - pRot + 360) % 360) / 90) % 4;
  if ((sf.kind === 'rack_tier' || (isBenchtopFixture && sf.kind === 'tabletop')) && !altBypass) {
    const alongSpan = relQuarter % 2 === 1 ? (cand.w || 400) : (cand.l || 400);
    const acrossSpan = relQuarter % 2 === 1 ? (cand.l || 400) : (cand.w || 400);
    const shelfL = (sf.usableHalfX || supL * (sf.kind === 'tabletop' ? 0.5 : 0.46)) * 2;
    const shelfW = (sf.usableHalfZ || supW * (sf.kind === 'tabletop' ? 0.5 : 0.45)) * 2;
    const rotLimit = isBenchtopFixture ? 1.0 : 1.22;
    if (acrossSpan > shelfW * rotLimit && alongSpan <= shelfW * rotLimit && acrossSpan <= shelfL * 1.15) {
      relQuarter = (relQuarter + 1) % 4;
    }
  }
  const nextRot = altBypass ? (cand.rotDeg || 0) : normalizeDeg(pRot + relQuarter * 90);
  const halfX = (relQuarter % 2 === 1 ? (cand.w || 400) : (cand.l || 400)) * 0.5;
  const halfZ = (relQuarter % 2 === 1 ? (cand.l || 400) : (cand.w || 400)) * 0.5;

  const halfSupX = sf.kind === 'rack_tier'
    ? (sf.usableHalfX || supL * 0.46)
    : (sf.usableHalfX || supL * 0.5);
  const halfSupZ = sf.kind === 'rack_tier'
    ? (sf.usableHalfZ || supW * 0.45)
    : (sf.usableHalfZ || supW * 0.5);

  const PAD = 0;
  const GAP_PREF = isBenchSurface ? 20 : 10;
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
    return { x: Math.round(wPos.x), y: Math.round(wPos.y), z: sf.topZ, rotDeg: nextRot, guides: [], snapped: false };
  }

  // Thu thập toàn bộ thùng/hộp/thiết bị lân cận đang nằm trên cùng mặt Pallet / Bàn / Tầng kệ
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
      halfX: (relO === 1 ? (other.w || 400) : (other.l || 400)) * 0.5,
      halfZ: (relO === 1 ? (other.l || 400) : (other.w || 400)) * 0.5
    });
  }

  const overlapsSiblings = (tx, tz) => siblings.some(s =>
    Math.abs(tx - s.lx) < (halfX + s.halfX - 1) &&
    Math.abs(tz - s.lz) < (halfZ + s.halfZ - 1)
  );

  // Sinh các mốc tọa độ chuẩn X & Z (ưu tiên mép tiếp xúc lân cận -> căn thẳng hàng lân cận -> mép Bàn/Pallet -> lưới đều)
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
    // Hít tiếp xúc kề bên
    addAnchor(candXs, s.lx - s.halfX - halfX - GAP_X, 1, 'sibling_flush');
    addAnchor(candXs, s.lx + s.halfX + halfX + GAP_X, 1, 'sibling_flush');
    addAnchorZ(candZs, s.lz - s.halfZ - halfZ - GAP_Z, 1, 'sibling_flush');
    addAnchorZ(candZs, s.lz + s.halfZ + halfZ + GAP_Z, 1, 'sibling_flush');

    // Căn thẳng mép / tâm với thiết bị lân cận
    addAnchor(candXs, s.lx, 2, 'sibling_align');
    addAnchor(candXs, s.lx - s.halfX + halfX, 2, 'sibling_align');
    addAnchor(candXs, s.lx + s.halfX - halfX, 2, 'sibling_align');
    addAnchorZ(candZs, s.lz, 2, 'sibling_align');
    addAnchorZ(candZs, s.lz - s.halfZ + halfZ, 2, 'sibling_align');
    addAnchorZ(candZs, s.lz + s.halfZ - halfZ, 2, 'sibling_align');
  }

  // Mép chuẩn Mặt bàn / Pallet + tâm Mặt bàn / Pallet
  const edgePrio = isBenchSurface ? 4 : 3;
  const centerPrio = isBenchSurface ? 3 : 4;
  addAnchor(candXs, -limX, edgePrio, 'edge');
  addAnchor(candXs, limX, edgePrio, 'edge');
  addAnchor(candXs, 0, centerPrio, 'center');
  addAnchorZ(candZs, -limZ, edgePrio, 'edge');
  addAnchorZ(candZs, limZ, edgePrio, 'edge');
  if (supportPart?.assetId === 'FAC_OFFICE_CLUSTER_01') {
    const halfDeskZ = Math.round(limZ * 0.55);
    addAnchorZ(candZs, -halfDeskZ, centerPrio, 'center');
    addAnchorZ(candZs, halfDeskZ, centerPrio, 'center');
  } else {
    addAnchorZ(candZs, 0, centerPrio, 'center');
  }

  // Các ô lưới tự động trên Pallet (VD: 4 thùng KLT 600x400 trên Pallet 1200x1000 -> lưới 2x2!)
  // Riêng thiết bị đặt bàn (stackable_on_surface) trượt mượt tự do theo bước 25mm ngoài vùng hít tâm/mép!
  const cols = fitX.n;
  const rows = fitZ.n;
  const gridXs = [];
  const gridZs = [];
  if (!isBenchSurface) {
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
  }

  const SNAP_RAD = isBenchSurface ? 95 : 165;
  const pickAxis = (map, rawVal, fallbackGrid, axisLim) => {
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
    if (!isBenchSurface && fallbackGrid.length >= 2) {
      let nearG = fallbackGrid[0];
      let nearD = Infinity;
      for (const gv of fallbackGrid) {
        const d = Math.abs(gv - rawVal);
        if (d < nearD) { nearD = d; nearG = gv; }
      }
      return { val: Math.round(nearG), prio: 6, kind: 'grid' };
    }
    const stepped = Math.max(-axisLim, Math.min(axisLim, Math.round(snapToGrid(rawVal, 25))));
    return { val: stepped, prio: 9, kind: 'step' };
  };

  const ax = pickAxis(candXs, clampedLx, gridXs, limX);
  const az = pickAxis(candZs, clampedLz, gridZs, limZ);
  let slx = ax.val;
  let slz = az.val;
  let snappedKind = ax.kind !== 'step' || az.kind !== 'step';

  // Nếu ô đang chọn đụng nhẹ vật đã đặt sẵn -> trượt mượt sang cặp tọa độ trống gần con trỏ nhất!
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
    z: sf.topZ,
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
  if (['column', 'door', 'roller_door', 'window', 'stairs', 'stairs_l', 'stairs_u', 'railing', 'partition', 'partition_door', 'operator', 'chair', 'tote', 'box', 'carton', 'pallet'].includes(p.shape)) return false;
  if (isStackableOnSurfacePart(p) && (p.supportPartId || (p.z || 0) >= 400)) return false;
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

// ==========================================================================
// ĐỘNG CƠ ĐA GIÁC & PHÉP TOÁN BOOLEAN MẶT SÀN 2D (Đơn vị chuẩn: mm)
// ==========================================================================

function _cleanSlabRing2D(rawRing) {
  if (!Array.isArray(rawRing) || rawRing.length < 3) return null;
  const pts = [];
  for (let i = 0; i < rawRing.length; i++) {
    const p = rawRing[i];
    if (!p) continue;
    const x = Number(Array.isArray(p) ? p[0] : p.x);
    const y = Number(Array.isArray(p) ? p[1] : p.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    const rx = Math.round(x);
    const ry = Math.round(y);
    if (pts.length > 0) {
      const prev = pts[pts.length - 1];
      if (prev[0] === rx && prev[1] === ry) continue;
    }
    pts.push([rx, ry]);
  }
  while (pts.length > 1 && pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1]) {
    pts.pop();
  }
  if (pts.length < 3) return null;

  // Khử các đỉnh thẳng hàng liên tiếp hoặc gai gập ngược (collinear / zero-area spikes)
  let changed = true;
  while (changed && pts.length >= 3) {
    changed = false;
    const next = [];
    const n = pts.length;
    for (let i = 0; i < n; i++) {
      const prev = pts[(i - 1 + n) % n];
      const curr = pts[i];
      const after = pts[(i + 1) % n];
      if (prev[0] === curr[0] && prev[1] === curr[1]) {
        changed = true;
        continue;
      }
      const dx1 = curr[0] - prev[0];
      const dy1 = curr[1] - prev[1];
      const dx2 = after[0] - curr[0];
      const dy2 = after[1] - curr[1];
      const cross = dx1 * dy2 - dy1 * dx2;
      if (Math.abs(cross) < 1e-3) {
        changed = true;
        continue;
      }
      next.push(curr);
    }
    pts.length = 0;
    for (let i = 0; i < next.length; i++) pts.push(next[i]);
  }

  return pts.length >= 3 ? pts : null;
}

function _ringSignedArea2D(ring) {
  if (!Array.isArray(ring) || ring.length < 3) return 0;
  let sum = 0;
  for (let i = 0, n = ring.length; i < n; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % n];
    sum += a[0] * b[1] - b[0] * a[1];
  }
  return sum * 0.5;
}

function _pointOnRingBoundary2D(px, py, ring, eps = 1e-4) {
  if (!Array.isArray(ring) || ring.length < 2) return false;
  for (let i = 0, n = ring.length; i < n; i++) {
    const x1 = ring[i][0];
    const y1 = ring[i][1];
    const x2 = ring[(i + 1) % n][0];
    const y2 = ring[(i + 1) % n][1];
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len2 = dx * dx + dy * dy;
    if (len2 <= 1e-9) {
      if (Math.hypot(px - x1, py - y1) <= eps) return true;
      continue;
    }
    const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / len2));
    const qx = x1 + t * dx;
    const qy = y1 + t * dy;
    if ((px - qx) * (px - qx) + (py - qy) * (py - qy) <= eps * eps) {
      return true;
    }
  }
  return false;
}

function _normalizePolysInput(polysOrSlab) {
  if (!polysOrSlab) return [];
  if (!Array.isArray(polysOrSlab)) {
    return getSlabPolys(polysOrSlab);
  }
  const out = [];
  for (let i = 0; i < polysOrSlab.length; i++) {
    const item = polysOrSlab[i];
    if (!item) continue;
    const outer = _cleanSlabRing2D(item.outer);
    if (!outer) continue;
    const holes = [];
    if (Array.isArray(item.holes)) {
      for (let j = 0; j < item.holes.length; j++) {
        const h = _cleanSlabRing2D(item.holes[j]);
        if (h) holes.push(h);
      }
    }
    out.push({ outer, holes });
  }
  return out;
}

export function getSlabPolys(slab) {
  if (!slab || typeof slab !== 'object') return [];
  if (Array.isArray(slab.polys) && slab.polys.length > 0) {
    const cleaned = _normalizePolysInput(slab.polys);
    if (cleaned.length > 0) return cleaned;
  }
  const x = Math.round(Number(slab.x) || 0);
  const y = Math.round(Number(slab.y) || 0);
  const w = Math.round(Number(slab.w) || 0);
  const d = Math.round(Number(slab.d) || 0);
  if (w <= 0 || d <= 0) return [];
  return [
    {
      outer: [
        [x, y],
        [x + w, y],
        [x + w, y + d],
        [x, y + d]
      ],
      holes: []
    }
  ];
}

export function pointInRing2D(px, py, ring) {
  if (!Array.isArray(ring) || ring.length < 3) return false;
  if (_pointOnRingBoundary2D(px, py, ring, 1e-4)) return false;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    const intersect =
      (yi > py) !== (yj > py) &&
      px < ((xj - xi) * (py - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function _pointInsidePolysStrictOrBoundary(px, py, polys, allowOuterBoundary = false) {
  for (let i = 0; i < polys.length; i++) {
    const poly = polys[i];
    const inOuter =
      pointInRing2D(px, py, poly.outer) ||
      (allowOuterBoundary && _pointOnRingBoundary2D(px, py, poly.outer, 1e-3));
    if (!inOuter) continue;
    let inHole = false;
    const holes = poly.holes || [];
    for (let j = 0; j < holes.length; j++) {
      if (
        pointInRing2D(px, py, holes[j]) ||
        (!allowOuterBoundary && _pointOnRingBoundary2D(px, py, holes[j], 1e-3))
      ) {
        inHole = true;
        break;
      }
    }
    if (!inHole) return true;
  }
  return false;
}

export function pointInSlab2D(px, py, slab, marginMm = 0) {
  const polys = Array.isArray(slab) ? _normalizePolysInput(slab) : getSlabPolys(slab);
  if (!polys.length) return false;
  const m = Number(marginMm) || 0;
  if (m <= 0) {
    return _pointInsidePolysStrictOrBoundary(px, py, polys, false);
  }
  if (!_pointInsidePolysStrictOrBoundary(px, py, polys, false)) return false;
  if (
    !_pointInsidePolysStrictOrBoundary(px + m, py, polys, false) ||
    !_pointInsidePolysStrictOrBoundary(px - m, py, polys, false) ||
    !_pointInsidePolysStrictOrBoundary(px, py + m, polys, false) ||
    !_pointInsidePolysStrictOrBoundary(px, py - m, polys, false)
  ) {
    return false;
  }
  const diag = m * 0.70710678;
  return (
    _pointInsidePolysStrictOrBoundary(px + diag, py + diag, polys, false) &&
    _pointInsidePolysStrictOrBoundary(px + diag, py - diag, polys, false) &&
    _pointInsidePolysStrictOrBoundary(px - diag, py + diag, polys, false) &&
    _pointInsidePolysStrictOrBoundary(px - diag, py - diag, polys, false)
  );
}

function _compressSortedCoordsMm(vals) {
  if (!vals.length) return [];
  const sorted = [...vals].sort((a, b) => a - b);
  const out = [Math.round(sorted[0])];
  for (let i = 1; i < sorted.length; i++) {
    const v = Math.round(sorted[i]);
    if (v - out[out.length - 1] > 1) {
      out.push(v);
    }
  }
  return out;
}

function _collectPolysCoordsAndEdges(polys, xsOut, ysOut, edgesOut = null) {
  const addRing = (ring) => {
    const n = ring.length;
    for (let i = 0; i < n; i++) {
      const a = ring[i];
      const b = ring[(i + 1) % n];
      xsOut.push(a[0]);
      ysOut.push(a[1]);
      if (edgesOut) {
        edgesOut.push([a[0], a[1], b[0], b[1]]);
      }
    }
  };
  for (let i = 0; i < polys.length; i++) {
    addRing(polys[i].outer);
    const holes = polys[i].holes || [];
    for (let j = 0; j < holes.length; j++) {
      addRing(holes[j]);
    }
  }
}

function _pointToSegDist2D(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len2 = dx * dx + dy * dy;
  if (len2 <= 1e-9) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / len2));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function _segToSegDist2D(a, b) {
  const [ax1, ay1, ax2, ay2] = a;
  const [bx1, by1, bx2, by2] = b;
  const orient = (px, py, qx, qy, rx, ry) => (qx - px) * (ry - py) - (qy - py) * (rx - px);
  const onSeg = (px, py, qx, qy, rx, ry) =>
    qx >= Math.min(px, rx) - 1e-6 &&
    qx <= Math.max(px, rx) + 1e-6 &&
    qy >= Math.min(py, ry) - 1e-6 &&
    qy <= Math.max(py, ry) + 1e-6;
  const o1 = orient(ax1, ay1, ax2, ay2, bx1, by1);
  const o2 = orient(ax1, ay1, ax2, ay2, bx2, by2);
  const o3 = orient(bx1, by1, bx2, by2, ax1, ay1);
  const o4 = orient(bx1, by1, bx2, by2, ax2, ay2);
  if (((o1 > 0 && o2 < 0) || (o1 < 0 && o2 > 0)) && ((o3 > 0 && o4 < 0) || (o3 < 0 && o4 > 0))) {
    return 0;
  }
  if (Math.abs(o1) <= 1e-6 && onSeg(ax1, ay1, bx1, by1, ax2, ay2)) return 0;
  if (Math.abs(o2) <= 1e-6 && onSeg(ax1, ay1, bx2, by2, ax2, ay2)) return 0;
  if (Math.abs(o3) <= 1e-6 && onSeg(bx1, by1, ax1, ay1, bx2, by2)) return 0;
  if (Math.abs(o4) <= 1e-6 && onSeg(bx1, by1, ax2, ay2, bx2, by2)) return 0;
  return Math.min(
    _pointToSegDist2D(ax1, ay1, bx1, by1, bx2, by2),
    _pointToSegDist2D(ax2, ay2, bx1, by1, bx2, by2),
    _pointToSegDist2D(bx1, by1, ax1, ay1, ax2, ay2),
    _pointToSegDist2D(bx2, by2, ax1, ay1, ax2, ay2)
  );
}

export function slabPolysOverlapOrTouch(polysA, polysB, tolMm = 0) {
  const normA = _normalizePolysInput(polysA);
  const normB = _normalizePolysInput(polysB);
  if (!normA.length || !normB.length) {
    return { overlaps: false, touches: false };
  }
  const rawXs = [];
  const rawYs = [];
  const edgesA = [];
  const edgesB = [];
  _collectPolysCoordsAndEdges(normA, rawXs, rawYs, edgesA);
  _collectPolysCoordsAndEdges(normB, rawXs, rawYs, edgesB);

  const xs = _compressSortedCoordsMm(rawXs);
  const ys = _compressSortedCoordsMm(rawYs);
  let overlapAreaMm2 = 0;
  if (xs.length >= 2 && ys.length >= 2) {
    const cols = xs.length - 1;
    const rows = ys.length - 1;
    for (let r = 0; r < rows; r++) {
      const my = (ys[r] + ys[r + 1]) * 0.5;
      const cellH = ys[r + 1] - ys[r];
      for (let c = 0; c < cols; c++) {
        const mx = (xs[c] + xs[c + 1]) * 0.5;
        if (
          _pointInsidePolysStrictOrBoundary(mx, my, normA, false) &&
          _pointInsidePolysStrictOrBoundary(mx, my, normB, false)
        ) {
          overlapAreaMm2 += (xs[c + 1] - xs[c]) * cellH;
          if (overlapAreaMm2 > 2500) {
            return { overlaps: true, touches: true };
          }
        }
      }
    }
  }

  const overlaps = overlapAreaMm2 > 2500;
  if (overlaps) return { overlaps: true, touches: true };

  const tol = Math.max(0, Number(tolMm) || 0);
  for (let i = 0; i < edgesA.length; i++) {
    const ea = edgesA[i];
    if (_pointInsidePolysStrictOrBoundary(ea[0], ea[1], normB, true)) {
      return { overlaps: false, touches: true };
    }
    for (let j = 0; j < edgesB.length; j++) {
      if (_segToSegDist2D(ea, edgesB[j]) <= tol + 1e-4) {
        return { overlaps: false, touches: true };
      }
    }
  }
  for (let j = 0; j < edgesB.length; j++) {
    const eb = edgesB[j];
    if (_pointInsidePolysStrictOrBoundary(eb[0], eb[1], normA, true)) {
      return { overlaps: false, touches: true };
    }
  }
  return { overlaps: false, touches: false };
}

export function booleanOpSlabPolys(polysA, polysB, op = 'union') {
  const normA = _normalizePolysInput(polysA);
  const normB = _normalizePolysInput(polysB);
  if (op !== 'union' && op !== 'subtract') {
    throw new Error(`Unsupported slab boolean op: ${op}`);
  }
  if (!normA.length && op === 'subtract') return [];
  if (!normA.length && !normB.length) return [];

  const rawXs = [];
  const rawYs = [];
  _collectPolysCoordsAndEdges(normA, rawXs, rawYs, null);
  _collectPolysCoordsAndEdges(normB, rawXs, rawYs, null);

  const xs = _compressSortedCoordsMm(rawXs);
  const ys = _compressSortedCoordsMm(rawYs);
  if (xs.length < 2 || ys.length < 2) return [];

  const cols = xs.length - 1;
  const rows = ys.length - 1;
  const occ = new Uint8Array(rows * cols);
  let anyOcc = false;

  for (let r = 0; r < rows; r++) {
    const my = (ys[r] + ys[r + 1]) * 0.5;
    for (let c = 0; c < cols; c++) {
      const mx = (xs[c] + xs[c + 1]) * 0.5;
      const inA = _pointInsidePolysStrictOrBoundary(mx, my, normA, false);
      const inB = _pointInsidePolysStrictOrBoundary(mx, my, normB, false);
      const filled = op === 'union' ? (inA || inB) : (inA && !inB);
      if (filled) {
        occ[r * cols + c] = 1;
        anyOcc = true;
      }
    }
  }
  if (!anyOcc) return [];

  const isOcc = (c, r) => {
    if (c < 0 || c >= cols || r < 0 || r >= rows) return false;
    return occ[r * cols + c] === 1;
  };

  // Directed boundary edges: 0=East (+c), 1=South (+r), 2=West (-c), 3=North (-r)
  // Occupied interior always lies on the RIGHT-HAND side of each directed edge in (+X right, +Y down).
  const vStride = cols + 1;
  const vKey = (c, r) => r * vStride + c;
  const edges = [];
  const outByVertex = new Map();
  const addEdge = (c1, r1, c2, r2, dir) => {
    const idx = edges.length;
    const fromK = vKey(c1, r1);
    const toK = vKey(c2, r2);
    edges.push({ c1, r1, c2, r2, fromK, toK, dir, used: false });
    let list = outByVertex.get(fromK);
    if (!list) {
      list = [];
      outByVertex.set(fromK, list);
    }
    list.push(idx);
  };

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (!isOcc(c, r)) continue;
      if (!isOcc(c, r - 1)) addEdge(c, r, c + 1, r, 0);         // Top: East
      if (!isOcc(c + 1, r)) addEdge(c + 1, r, c + 1, r + 1, 1); // Right: South
      if (!isOcc(c, r + 1)) addEdge(c + 1, r + 1, c, r + 1, 2); // Bottom: West
      if (!isOcc(c - 1, r)) addEdge(c, r + 1, c, r, 3);         // Left: North
    }
  }

  // Right-turn preference at degree-2 checkerboard corners prevents figure-8 self-intersections:
  // delta = (outDir - inDir + 4) % 4 -> 1 (Right turn) < 0 (Straight) < 3 (Left turn) < 2 (U-turn)
  const turnPriority = (inDir, outDir) => {
    const delta = (outDir - inDir + 4) % 4;
    if (delta === 1) return 0;
    if (delta === 0) return 1;
    if (delta === 3) return 2;
    return 3;
  };

  const outerLoops = [];
  const holeLoops = [];

  for (let ei = 0; ei < edges.length; ei++) {
    if (edges[ei].used) continue;
    const rawRing = [];
    let curIdx = ei;
    const startV = edges[ei].fromK;
    let guard = 0;

    while (curIdx !== -1 && guard <= edges.length + 2) {
      guard += 1;
      const e = edges[curIdx];
      e.used = true;
      rawRing.push([xs[e.c1], ys[e.r1]]);
      if (e.toK === startV) break;

      const candidates = outByVertex.get(e.toK) || [];
      let bestNext = -1;
      let bestRank = 99;
      for (let k = 0; k < candidates.length; k++) {
        const candIdx = candidates[k];
        if (edges[candIdx].used) continue;
        const rank = turnPriority(e.dir, edges[candIdx].dir);
        if (rank < bestRank) {
          bestRank = rank;
          bestNext = candIdx;
        }
      }
      curIdx = bestNext;
    }

    const cleanRing = _cleanSlabRing2D(rawRing);
    if (!cleanRing) continue;
    const signedArea = _ringSignedArea2D(cleanRing);
    if (Math.abs(signedArea) < 1000) continue;
    if (signedArea > 0) {
      outerLoops.push({ ring: cleanRing, area: signedArea, holes: [] });
    } else {
      holeLoops.push({ ring: cleanRing, absArea: Math.abs(signedArea) });
    }
  }

  if (!outerLoops.length) return [];

  // Sort outers ascending by area so first enclosing outer match is the smallest-area enclosing outer loop
  outerLoops.sort((a, b) => a.area - b.area);

  for (let hi = 0; hi < holeLoops.length; hi++) {
    const hRing = holeLoops[hi].ring;
    const p0 = hRing[0];
    const p1 = hRing[1];
    const edx = p1[0] - p0[0];
    const edy = p1[1] - p0[1];
    const elen = Math.hypot(edx, edy) || 1;
    const ux = edx / elen;
    const uy = edy / elen;
    // Left-hand side of a hole edge (area < 0) points strictly inside the hole interior (never on outer boundary)
    const eps = Math.min(0.25, elen * 0.1);
    const probeX = (p0[0] + p1[0]) * 0.5 + uy * eps;
    const probeY = (p0[1] + p1[1]) * 0.5 - ux * eps;

    let hostOuter = null;
    for (let oi = 0; oi < outerLoops.length; oi++) {
      if (pointInRing2D(probeX, probeY, outerLoops[oi].ring)) {
        hostOuter = outerLoops[oi];
        break;
      }
    }
    if (!hostOuter) {
      for (let oi = 0; oi < outerLoops.length; oi++) {
        if (pointInRing2D(p0[0], p0[1], outerLoops[oi].ring)) {
          hostOuter = outerLoops[oi];
          break;
        }
      }
    }
    if (hostOuter) {
      hostOuter.holes.push({ ring: hRing, absArea: holeLoops[hi].absArea });
    }
  }

  const components = outerLoops.map((o) => {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < o.ring.length; i++) {
      const [vx, vy] = o.ring[i];
      if (vx < minX) minX = vx;
      if (vy < minY) minY = vy;
      if (vx > maxX) maxX = vx;
      if (vy > maxY) maxY = vy;
    }
    const bbox = {
      x: Math.round(minX),
      y: Math.round(minY),
      w: Math.max(0, Math.round(maxX - minX)),
      d: Math.max(0, Math.round(maxY - minY))
    };
    const holes = o.holes.map((h) => h.ring);
    const holeAreaSum = o.holes.reduce((acc, h) => acc + h.absArea, 0);
    const areaMm2 = Math.max(0, Math.round(o.area - holeAreaSum));
    const isRect =
      holes.length === 0 &&
      o.ring.length === 4 &&
      Math.abs(areaMm2 - bbox.w * bbox.d) <= 100;
    return {
      outer: o.ring,
      holes,
      bbox,
      areaMm2,
      isRect
    };
  });

  components.sort((a, b) => b.areaMm2 - a.areaMm2);
  return components;
}

export function transformSlabPolys(polys, oldBox, newBox) {
  const norm = _normalizePolysInput(polys);
  if (!norm.length) return [];
  const ox = Number(oldBox?.x) || 0;
  const oy = Number(oldBox?.y) || 0;
  const ow = Math.max(1e-6, Number(oldBox?.w) || 1);
  const od = Math.max(1e-6, Number(oldBox?.d) || 1);
  const nx = Number(newBox?.x) || 0;
  const ny = Number(newBox?.y) || 0;
  const nw = Number(newBox?.w ?? ow);
  const nd = Number(newBox?.d ?? od);

  const mapRing = (ring) =>
    _cleanSlabRing2D(
      ring.map(([vx, vy]) => [
        Math.round(nx + ((vx - ox) / ow) * nw),
        Math.round(ny + ((vy - oy) / od) * nd)
      ])
    );

  const out = [];
  for (let i = 0; i < norm.length; i++) {
    const outer = mapRing(norm[i].outer);
    if (!outer) continue;
    const holes = (norm[i].holes || []).map(mapRing).filter(Boolean);
    out.push({ outer, holes });
  }
  return out;
}

// ==========================================================================
// HỆ THỐNG LAN CAN, VÁCH NGĂN VĂN PHÒNG & BẮT ĐIỂM NAM CHÂM KIẾN TRÚC (Wave 43)
// ==========================================================================

export function isRailingPart(p) {
  return Boolean(p && p.shape === 'railing');
}

export function isPartitionDoorPart(p) {
  return Boolean(p && p.shape === 'partition_door');
}

export function isPartitionPart(p) {
  return Boolean(p && (p.shape === 'partition' || p.shape === 'partition_door'));
}

export function isOfficeDeskRowPart(p) {
  return Boolean(p && (p.assetId === 'FAC_OFFICE_DESK_01' || p.assetId === 'FAC_OFFICE_CLUSTER_01'));
}

export function isTrashChutePart(p) {
  return Boolean(p && p.shape === 'trash_chute');
}

/**
 * Tính toán nhịp xuyên nhiều tầng (mm) cho Cầu trượt / Ống xả rác (C1–C7).
 * Hỗ trợ nối xuyên suốt T1 -> T2 -> T3 -> T4 kèm danh sách cao độ các tầng nạp trung gian.
 */
export function resolveTrashChuteSpan(part, levels = []) {
  const sortedLvs = Array.isArray(levels)
    ? [...levels].filter(Boolean).sort((a, b) => (Number(a.elevation) || 0) - (Number(b.elevation) || 0))
    : [];
  const baseLvId = part?.levelId || sortedLvs[0]?.id || 'lv-1';
  const baseLvIdx = sortedLvs.findIndex(l => l.id === baseLvId);
  const baseLv = baseLvIdx >= 0 ? sortedLvs[baseLvIdx] : null;
  const baseElevMm = (Number(baseLv?.elevation) || 0) + (Number(part?.z) || 0);
  const rawH = Math.max(1200, Number(part?.h) || 3600);

  let topLv = null;
  if (part?.targetLevelId && sortedLvs.length > 1) {
    const cand = sortedLvs.find(l => l.id === part.targetLevelId);
    if (cand && (Number(cand.elevation) || 0) > baseElevMm + 400) {
      topLv = cand;
    }
  }
  const topElevMm = topLv ? (Number(topLv.elevation) || 0) : (baseElevMm + rawH);
  const totalSpanMm = Math.max(1200, topElevMm - baseElevMm);

  const intakeOffsetsMm = [];
  const intakeLevels = [];
  if (topLv && sortedLvs.length > 1) {
    for (let i = 0; i < sortedLvs.length; i++) {
      const lv = sortedLvs[i];
      const el = Number(lv.elevation) || 0;
      if (el > baseElevMm + 400 && el <= topElevMm + 120) {
        const offsetMm = el - baseElevMm;
        intakeOffsetsMm.push(offsetMm);
        intakeLevels.push({
          id: lv.id,
          name: lv.name || `T${i + 1}`,
          elevation: el,
          offsetMm,
          isTop: lv.id === topLv.id
        });
      }
    }
  }
  if (!intakeOffsetsMm.length) {
    intakeOffsetsMm.push(totalSpanMm);
  }
  return {
    baseLvId,
    baseElevMm,
    topLevelId: topLv?.id || null,
    topElevMm,
    totalSpanMm,
    intakeOffsetsMm,
    intakeLevels,
    floorCount: Math.max(1, intakeOffsetsMm.length)
  };
}

/**
 * Kiểm tra kiểu dáng ống trượt rác thuộc nhóm ống thép ngoài trời (O1–O4).
 */
export function isOutdoorChuteStyle(style) {
  return (
    style === 'outdoor_round' ||
    style === 'outdoor_box' ||
    style === 'outdoor_canopy' ||
    style === 'outdoor_facade'
  );
}

/**
 * Nội suy tuyến tính cao độ Z (mm) dọc theo chiều dài cung 2D của đa tuyến ống trượt.
 * Bảo toàn hình dạng khóa tọa độ đầu vào (`dx`/`dy` -> `dz`, `x`/`y` -> `z`).
 */
export function interpolateChutePathZ(xyPointsMm = [], topDzMm = 4500, botDzMm = 1020) {
  if (!Array.isArray(xyPointsMm) || xyPointsMm.length === 0) return [];
  const topZ = Number.isFinite(Number(topDzMm)) ? Number(topDzMm) : 4500;
  const botZ = Number.isFinite(Number(botDzMm)) ? Number(botDzMm) : 1020;
  const n = xyPointsMm.length;
  const coords = xyPointsMm.map((pt) => {
    const isObj = Boolean(pt && typeof pt === 'object' && !Array.isArray(pt));
    const hasDelta = isObj && ('dx' in pt || 'dy' in pt);
    const hasXY = isObj && ('x' in pt || 'y' in pt);
    const px = Number(hasDelta ? pt.dx : pt?.x) || 0;
    const py = Number(hasDelta ? pt.dy : pt?.y) || 0;
    return { pt: isObj ? pt : null, hasDelta, hasXY, px, py };
  });

  const cumDist = new Array(n).fill(0);
  for (let i = 1; i < n; i++) {
    cumDist[i] = cumDist[i - 1] + Math.hypot(coords[i].px - coords[i - 1].px, coords[i].py - coords[i - 1].py);
  }
  const totalDist = cumDist[n - 1] || 0;

  return coords.map((c, i) => {
    const frac = totalDist > 1 ? (cumDist[i] / totalDist) : (i / Math.max(1, n - 1));
    const zVal = Math.round(topZ + (botZ - topZ) * frac);
    const out = c.pt ? { ...c.pt } : {};
    if (c.hasDelta) {
      out.dx = c.px;
      out.dy = c.py;
      out.dz = zVal;
      if (c.hasXY) out.z = zVal;
    } else {
      out.x = c.px;
      out.y = c.py;
      out.z = zVal;
    }
    return out;
  });
}

/**
 * Tạo tuyến đa điểm 3D mặc định (mm, hệ cục bộ `{ dx, dy, dz }`) cho ống trượt rác theo nhịp tầng và kiểu dáng.
 */
export function buildDefaultChutePathMm(part, levels = []) {
  const { totalSpanMm } = resolveTrashChuteSpan(part, levels);
  const L = Math.max(1200, Number(part?.l) || 3600);
  const style = part?.chuteStyle || 'outdoor_round';
  const botZ = part?.hasCatchBin === false ? 480 : 1020;
  const topZ = totalSpanMm + 750;

  if (
    style === 'outdoor_round' ||
    style === 'outdoor_box' ||
    style === 'outdoor_canopy' ||
    style === 'inclined_tube' ||
    style === 'open_u_trough'
  ) {
    return [
      { dx: Math.round(-L * 0.40), dy: 0, dz: Math.round(topZ) },
      { dx: Math.round(-L * 0.24), dy: 0, dz: Math.round(topZ - 260) },
      { dx: Math.round(L * 0.26), dy: 0, dz: botZ }
    ];
  }

  if (style === 'outdoor_facade') {
    return [
      { dx: Math.round(-L * 0.36), dy: 0, dz: Math.round(totalSpanMm + 680) },
      { dx: Math.round(L * 0.32), dy: 0, dz: botZ }
    ];
  }

  return [
    { dx: 0, dy: 0, dz: Math.round(totalSpanMm + 700) },
    { dx: 0, dy: 0, dz: botZ }
  ];
}

/**
 * Phân tích hình học 3D, độ dốc trọng lực, góc bẻ cua và bảng vật tư (BOM) cho đa tuyến ống trượt (đầu vào mm).
 */
export function analyzeChutePath(pointsMm = [], opts = {}) {
  const diameterMm = Math.max(350, Math.min(1200, Math.round(Number(opts?.diameterMm) || 600)));
  const style = opts?.chuteStyle || opts?.style || 'outdoor_round';
  const sectionLabel =
    style === 'outdoor_box'
      ? `${diameterMm}×${diameterMm} mm`
      : (style === 'outdoor_canopy' || style === 'open_u_trough')
        ? `U-${diameterMm} mm`
        : `Ø${diameterMm} mm`;

  const pts = Array.isArray(pointsMm)
    ? pointsMm
        .filter(p => p && typeof p === 'object' && !Array.isArray(p))
        .map(p => ({
          x: Number(p.dx ?? p.x) || 0,
          y: Number(p.dy ?? p.y) || 0,
          z: Number(p.dz ?? p.z) || 0
        }))
    : [];

  if (pts.length < 2) {
    return {
      valid: false,
      nodeCount: pts.length,
      totalLengthM: 0,
      horizRunM: 0,
      vertDropM: 0,
      minSlopeDeg: 0,
      maxSlopeDeg: 0,
      maxBendDeg: 0,
      overallStatus: 'bad',
      segments: [],
      bends: [],
      bom: {
        diameterMm,
        sectionLabel,
        moduleCount: 0,
        flangeCount: 0,
        elbowCount: 0,
        supportCount: 0,
        maxSupportHeightM: 0
      }
    };
  }

  const segments = [];
  let rawTotalLengthM = 0;
  let rawHorizRunM = 0;
  let minSlopeRaw = Infinity;
  let maxSlopeRaw = -Infinity;
  let hasBadSeg = false;
  let hasWarnSeg = false;

  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const dxM = (b.x - a.x) * 0.001;
    const dyM = (b.y - a.y) * 0.001;
    const dropM = (a.z - b.z) * 0.001;
    const horizM = Math.hypot(dxM, dyM);
    const lengthM = Math.hypot(horizM, dropM);
    const slopeDeg = (Math.atan2(dropM, Math.max(0.0001, horizM)) * 180) / Math.PI;
    const status = (dropM < -0.02 || slopeDeg < 25) ? 'bad' : (slopeDeg < 35 ? 'warn' : 'ok');
    const midDzMm = Math.round((a.z + b.z) * 0.5);

    if (status === 'bad') hasBadSeg = true;
    else if (status === 'warn') hasWarnSeg = true;

    rawTotalLengthM += lengthM;
    rawHorizRunM += horizM;
    if (slopeDeg < minSlopeRaw) minSlopeRaw = slopeDeg;
    if (slopeDeg > maxSlopeRaw) maxSlopeRaw = slopeDeg;

    segments.push({
      index: i,
      lengthM: Math.round(lengthM * 1000) / 1000,
      horizM: Math.round(horizM * 1000) / 1000,
      dropM: Math.round(dropM * 1000) / 1000,
      slopeDeg: Math.round(slopeDeg * 100) / 100,
      status,
      midDzMm
    });
  }

  const bends = [];
  let maxBendRaw = 0;
  let hasSharpBend = false;

  for (let i = 1; i < pts.length - 1; i++) {
    const v1x = pts[i].x - pts[i - 1].x;
    const v1y = pts[i].y - pts[i - 1].y;
    const v2x = pts[i + 1].x - pts[i].x;
    const v2y = pts[i + 1].y - pts[i].y;
    const l1 = Math.hypot(v1x, v1y);
    const l2 = Math.hypot(v2x, v2y);

    let bendDeg = 0;
    if (l1 > 1 && l2 > 1) {
      const dot = Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y) / (l1 * l2)));
      bendDeg = (Math.acos(dot) * 180) / Math.PI;
    }
    const sharp = bendDeg > 60;
    if (sharp) hasSharpBend = true;
    if (bendDeg > maxBendRaw) maxBendRaw = bendDeg;

    bends.push({
      nodeIndex: i,
      bendDeg: Math.round(bendDeg * 100) / 100,
      sharp
    });
  }

  const totalLengthM = Math.round(rawTotalLengthM * 1000) / 1000;
  const horizRunM = Math.round(rawHorizRunM * 1000) / 1000;
  const vertDropM = Math.round((pts[0].z - pts[pts.length - 1].z) * 0.001 * 1000) / 1000;
  const overallStatus = (hasBadSeg || hasSharpBend) ? 'bad' : (hasWarnSeg ? 'warn' : 'ok');

  const moduleCount = Math.max(1, Math.ceil((rawTotalLengthM - 1e-6) / 1.8));
  const flangeCount = moduleCount + 1;
  const elbowCount = bends.length + 1;

  let supportCount = 0;
  let maxSupportHeightMm = 0;
  if (opts?.autoSupports !== false) {
    for (let i = 1; i < pts.length - 1; i++) {
      if (pts[i].z >= 1300) {
        supportCount += 1;
        if (pts[i].z > maxSupportHeightMm) maxSupportHeightMm = pts[i].z;
      }
    }
    for (let i = 0; i < segments.length; i++) {
      if (segments[i].horizM >= 2.2) {
        supportCount += 1;
        if (segments[i].midDzMm > maxSupportHeightMm) maxSupportHeightMm = segments[i].midDzMm;
      }
    }
    if (supportCount === 0 && rawHorizRunM >= 1.5) {
      supportCount = 1;
      for (let i = 0; i < segments.length; i++) {
        if (segments[i].midDzMm > maxSupportHeightMm) maxSupportHeightMm = segments[i].midDzMm;
      }
    }
  }
  const maxSupportHeightM = supportCount > 0
    ? Math.round((Math.max(0, maxSupportHeightMm) * 0.001) * 10) / 10
    : 0;

  return {
    valid: true,
    nodeCount: pts.length,
    totalLengthM,
    horizRunM,
    vertDropM,
    minSlopeDeg: Math.round(minSlopeRaw * 100) / 100,
    maxSlopeDeg: Math.round(maxSlopeRaw * 100) / 100,
    maxBendDeg: Math.round(maxBendRaw * 100) / 100,
    overallStatus,
    segments,
    bends,
    bom: {
      diameterMm,
      sectionLabel,
      moduleCount,
      flangeCount,
      elbowCount,
      supportCount,
      maxSupportHeightM
    }
  };
}

/**
 * Tính quỹ đạo trượt trọng lực 3D trong không gian thế giới (đơn vị: mm)
 * từ miệng nạp cao nhất xuống tâm miệng xả / thùng đón cho toàn bộ 11 kiểu ống trượt rác (C1–C7, O1–O4).
 * Trả về mảng điểm có thứ tự: `[{ x, y, z, slopeDeg, bendDeg }]` với `z = baseElevMm + localDzMm`.
 */
export function computeChuteSlideTrajectoryMm(part, levels = []) {
  if (!isTrashChutePart(part)) return [];

  const style = part.chuteStyle || 'inclined_tube';
  const span = resolveTrashChuteSpan(part, levels);
  const baseElevMm = Number(span.baseElevMm) || 0;
  const totalH = Math.max(1200, Number(span.totalSpanMm) || 3600);
  const L = Math.max(700, Number(part.l) || 1400);
  const W = Math.max(700, Number(part.w) || 1200);
  const hasCatchBin = part.hasCatchBin !== false;
  const cx = Number(part.x) || 0;
  const cy = Number(part.y) || 0;
  const rad = degToRad(Number(part.rotDeg) || 0);
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);

  const localPts = [];

  const hasCustomPath = Array.isArray(part.chutePath) && part.chutePath.length >= 2;
  if (hasCustomPath || isOutdoorChuteStyle(style)) {
    // Trường hợp 1: Tuyến đa điểm tùy biến (chutePath) hoặc ống trượt thép ngoài trời (O1–O4)
    let sourcePts = [];
    if (hasCustomPath) {
      sourcePts = part.chutePath
        .filter(pt => pt && typeof pt === 'object' && !Array.isArray(pt))
        .map(pt => ({
          dx: Number(pt.dx ?? pt.x) || 0,
          dy: Number(pt.dy ?? pt.y) || 0,
          dz: Math.max(0, Number(pt.dz ?? pt.z) || 0)
        }));
    }
    if (sourcePts.length < 2) {
      const defPath = buildDefaultChutePathMm(part, levels);
      const topDz = Number(defPath[0]?.dz) || (totalH + 750);
      const botDz = Number(defPath[defPath.length - 1]?.dz) || (hasCatchBin ? 1020 : 480);
      sourcePts = interpolateChutePathZ(defPath, topDz, botDz).map(pt => ({
        dx: Number(pt.dx ?? pt.x) || 0,
        dy: Number(pt.dy ?? pt.y) || 0,
        dz: Math.max(0, Number(pt.dz ?? pt.z) || 0)
      }));
    }
    for (let i = 0; i < sourcePts.length; i++) {
      localPts.push(sourcePts[i]);
    }
    if (hasCatchBin && localPts.length >= 1) {
      const last = localPts[localPts.length - 1];
      const dropDz = Math.max(150, last.dz - 350);
      if (last.dz - dropDz > 10) {
        localPts.push({ dx: last.dx, dy: last.dy, dz: dropDz, _isCatchBinDrop: true });
      }
    }
  } else if (style === 'inclined_tube' || style === 'open_u_trough') {
    // Trường hợp 2: Ống trượt thép nghiêng (C1) & Máng trượt mở chữ U (C3)
    const isOpenU = style === 'open_u_trough';
    const topX = -L * (isOpenU ? 0.30 : 0.28);
    const botX = L * (isOpenU ? 0.22 : 0.24);
    const topDz = totalH + (isOpenU ? 120 : 320);
    const botDz = hasCatchBin ? 960 : 420;
    localPts.push({ dx: topX, dy: 0, dz: topDz });
    localPts.push({ dx: botX, dy: 0, dz: botDz });
    if (hasCatchBin) {
      localPts.push({ dx: botX + (isOpenU ? 380 : 140), dy: 0, dz: 520, _isCatchBinDrop: true });
    }
  } else if (style === 'spiral_chute') {
    // Trường hợp 3: Máng trượt xoắn ốc (C4) — đúng 24 bước xoắn khớp hình học scene3d.js
    const baseOuterR = Math.min(860, Math.max(580, Math.min(L, W) * 0.43));
    const diamMm = part.chuteDiameterMm !== undefined
      ? Math.max(350, Math.min(1200, Math.round(Number(part.chuteDiameterMm) || 600)))
      : 600;
    const diamScale = 0.65 + 0.35 * (diamMm / 600);
    const outerR = Math.max(460, Math.min(1180, baseOuterR * diamScale));
    const coreR = 120;
    const midR = (coreR + outerR) * 0.5;
    const botDz = hasCatchBin ? 960 : 350;
    const spiralH = Math.max(800, totalH - botDz);
    const turns = Math.max(1.15, (spiralH / 3600) * 1.35);
    const steps = 24;
    const dTheta = (turns * Math.PI * 2) / steps;
    const dZ = spiralH / steps;
    const dischargeRad = degToRad(Number(part.dischargeDirDeg) || 0);

    for (let i = steps; i >= 0; i--) {
      const ang = dischargeRad + i * dTheta;
      localPts.push({
        dx: Math.cos(ang) * midR,
        dy: Math.sin(ang) * midR,
        dz: botDz + i * dZ
      });
    }
    if (hasCatchBin) {
      const binLocalX = midR + 160;
      const binLocalY = 360;
      const cd = Math.cos(dischargeRad);
      const sd = Math.sin(dischargeRad);
      localPts.push({
        dx: binLocalX * cd - binLocalY * sd,
        dy: binLocalX * sd + binLocalY * cd,
        dz: 520,
        _isCatchBinDrop: true
      });
    }
  } else {
    // Trường hợp 4: Ống đứng phòng sạch (C2), HDPE xếp lồng (C5), Ống đôi phân loại (C6), Áp ngoài tường (C7)
    const shaftX = 0;
    const shaftY = style === 'exterior_wall' ? 220 : 0;
    const topDz = totalH + 450;
    const botDz = hasCatchBin ? 1050 : 520;
    const dRad = degToRad(Number(part.dischargeDirDeg) || 0);
    const exitRad = style === 'exterior_wall' ? (dRad + Math.PI * 0.5) : dRad;
    const exitOffsetMm = 340;

    localPts.push({ dx: shaftX, dy: shaftY, dz: topDz });
    localPts.push({ dx: shaftX, dy: shaftY, dz: botDz });
    localPts.push({
      dx: shaftX + Math.cos(exitRad) * exitOffsetMm,
      dy: shaftY + Math.sin(exitRad) * exitOffsetMm,
      dz: hasCatchBin ? 520 : 240
    });
  }

  const worldRaw = localPts.map(pt => ({
    x: cx + pt.dx * cos - pt.dy * sin,
    y: cy + pt.dx * sin + pt.dy * cos,
    z: baseElevMm + pt.dz
  }));

  const calcSegSlopeDeg = (a, b) => {
    const horiz = Math.hypot(b.x - a.x, b.y - a.y);
    const drop = Math.max(0, a.z - b.z);
    if (horiz < 1e-3) return drop > 1e-3 ? 90 : 0;
    const deg = (Math.atan2(drop, horiz) * 180) / Math.PI;
    return Math.round(Math.max(0, Math.min(90, deg)) * 100) / 100;
  };

  const n = worldRaw.length;
  const out = worldRaw.map((pt, i) => {
    const slopeDeg = n < 2
      ? 0
      : (i < n - 1 ? calcSegSlopeDeg(worldRaw[i], worldRaw[i + 1]) : calcSegSlopeDeg(worldRaw[n - 2], worldRaw[n - 1]));
    return {
      x: Math.round(pt.x) || 0,
      y: Math.round(pt.y) || 0,
      z: Math.round(pt.z) || 0,
      slopeDeg,
      bendDeg: 0
    };
  });

  for (let i = 1; i < n - 1; i++) {
    // Điểm rơi tự do từ miệng xả xuống thùng đón không phải khúc cua ống kín
    if (localPts[i + 1]?._isCatchBinDrop) {
      out[i].bendDeg = 0;
      continue;
    }
    const a = out[i - 1];
    const b = out[i];
    const c = out[i + 1];
    const v1x = b.x - a.x;
    const v1y = b.y - a.y;
    const v1z = b.z - a.z;
    const v2x = c.x - b.x;
    const v2y = c.y - b.y;
    const v2z = c.z - b.z;
    const l1 = Math.hypot(v1x, v1y, v1z);
    const l2 = Math.hypot(v2x, v2y, v2z);
    if (l1 > 1e-3 && l2 > 1e-3) {
      const cosAng = Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y + v1z * v2z) / (l1 * l2)));
      const deg = (Math.acos(cosAng) * 180) / Math.PI;
      out[i].bendDeg = Math.round(Math.max(0, Math.min(180, deg)) * 100) / 100;
    }
  }

  return out;
}

/**
 * Đánh giá độ lọt lòng và nguy cơ tắc nghẽn thực tế của kiện rác qua ống trượt
 * (thuần toán học theo đơn vị mm, không phụ thuộc Three.js).
 */
export function evaluateChuteJamRisk(part, levels = []) {
  const style = part?.chuteStyle || 'inclined_tube';
  const defaultPipeDiam = style === 'outdoor_canopy' ? 700 : (style === 'outdoor_box' ? 650 : 600);
  const pipeDiamMm = Math.max(350, Math.min(1200, Math.round(Number(part?.chuteDiameterMm) || defaultPipeDiam)));
  const innerDiamMm = Math.max(260, pipeDiamMm - 26);
  const trashDiamMm = Math.max(150, Math.min(1000, Math.round(Number(part?.chuteTrashDiamMm) || 350)));
  const rawType = typeof part?.chuteTrashType === 'string' ? part.chuteTrashType.trim() : '';
  const trashType = (rawType === 'bag' || rawType === 'carton' || rawType === 'mixed') ? rawType : 'mixed';
  const isRound = (
    style === 'outdoor_round' ||
    style === 'outdoor_facade' ||
    style === 'inclined_tube' ||
    style === 'modular_hdpe'
  );

  const bagEff = trashDiamMm * 0.90;
  const cartonEff = trashDiamMm * (isRound ? 1.22 : 1.04);
  const effMm = trashType === 'bag' ? bagEff : cartonEff;
  const fillRatio = effMm / innerDiamMm;
  const fillPct = Math.round(fillRatio * 100);

  const chutePart = part
    ? (isTrashChutePart(part) ? part : { ...part, shape: 'trash_chute' })
    : null;
  const traj = chutePart ? computeChuteSlideTrajectoryMm(chutePart, levels) : [];

  let maxBendDeg = 0;
  let minSlopeDeg = 90;
  let maxElbowRatio = 0;
  const bendCoeff = trashType === 'bag' ? 0.34 : 0.44;

  if (traj.length >= 2) {
    minSlopeDeg = Infinity;
    for (let i = 0; i < traj.length; i++) {
      const s = Number(traj[i].slopeDeg);
      if (Number.isFinite(s) && s < minSlopeDeg) minSlopeDeg = s;
    }
    if (!Number.isFinite(minSlopeDeg)) minSlopeDeg = 90;
    for (let i = 1; i < traj.length - 1; i++) {
      const bendDeg = Math.max(0, Math.min(180, Number(traj[i].bendDeg) || 0));
      if (bendDeg > maxBendDeg) maxBendDeg = bendDeg;
      const effAperture = innerDiamMm * Math.max(0.40, 1 - bendCoeff * Math.sin(degToRad(Math.min(90, bendDeg))));
      const elbowRatio = effMm / effAperture;
      if (elbowRatio > maxElbowRatio) maxElbowRatio = elbowRatio;
    }
  }

  const status = (fillRatio >= 0.94 || maxElbowRatio >= 0.94)
    ? 'jam'
    : (fillRatio >= 0.72 || maxElbowRatio >= 0.80 || (minSlopeDeg < 28 && fillRatio >= 0.58))
      ? 'tight'
      : 'ok';

  const reason = fillRatio >= 0.94
    ? 'oversize'
    : (maxElbowRatio >= 0.94 ? 'elbow' : (status === 'tight' ? 'friction' : 'ok'));

  return {
    pipeDiamMm,
    innerDiamMm,
    trashDiamMm,
    trashType,
    fillRatio,
    fillPct,
    maxBendDeg,
    minSlopeDeg,
    maxElbowRatio,
    status,
    reason
  };
}

/**
 * Chiếu vuông góc tọa độ 2D `(xMm, yMm)` lên đoạn tường `segA -> segB` (đơn vị: mm),
 * giữ khoảng lề an toàn `margin = min(halfLenMm, segLen * 0.45)` khi `segLen > 200`,
 * và bắt bước dọc tường `stepMm` (trừ khi `altFree === true`).
 */
export function projectPointOntoWallSegmentMm(xMm, yMm, segA, segB, halfLenMm = 0, stepMm = 50, altFree = false) {
  if (!segA || !segB) return null;
  const px = Number(xMm);
  const py = Number(yMm);
  const ax = Number(Array.isArray(segA) ? segA[0] : segA.x);
  const ay = Number(Array.isArray(segA) ? segA[1] : segA.y);
  const bx = Number(Array.isArray(segB) ? segB[0] : segB.x);
  const by = Number(Array.isArray(segB) ? segB[1] : segB.y);
  if (
    !Number.isFinite(px) ||
    !Number.isFinite(py) ||
    !Number.isFinite(ax) ||
    !Number.isFinite(ay) ||
    !Number.isFinite(bx) ||
    !Number.isFinite(by)
  ) {
    return null;
  }

  const dx = bx - ax;
  const dy = by - ay;
  const segLen = Math.hypot(dx, dy);
  if (!(segLen > 1)) return null;

  const ux = dx / segLen;
  const uy = dy / segLen;
  const rawS = (px - ax) * ux + (py - ay) * uy;

  const clampedSegS = Math.max(0, Math.min(segLen, rawS));
  const distToWall = Math.hypot(px - (ax + ux * clampedSegS), py - (ay + uy * clampedSegS));

  const halfL = Math.max(0, Number(halfLenMm) || 0);
  const margin = segLen > 200 ? Math.min(halfL, segLen * 0.45) : 0;
  const minS = margin;
  const maxS = Math.max(minS, segLen - margin);

  let sAlong = Math.max(minS, Math.min(maxS, rawS));
  const step = Math.max(0, Number(stepMm) || 0);
  if (!altFree && step > 0) {
    sAlong = Math.max(minS, Math.min(maxS, snapToGrid(sAlong, step)));
  }

  const qx = ax + ux * sAlong;
  const qy = ay + uy * sAlong;
  const rawRot = normalizeDeg((Math.atan2(uy, ux) * 180) / Math.PI);
  const rotDeg = Math.round(rawRot * 1000) / 1000;

  return {
    x: Math.round(qx) || 0,
    y: Math.round(qy) || 0,
    rotDeg,
    distToWall: Math.round(distToWall * 100) / 100,
    distFromAMm: Math.round(sAlong) || 0,
    distFromBMm: Math.max(0, Math.round(segLen - sAlong)) || 0,
    segLenMm: Math.round(segLen) || 0,
    t: sAlong / segLen
  };
}

/**
 * Trích xuất các đoạn chắn vật lý trong không gian thế giới (đơn vị: mét - m)
 * cho Lan can (railing), Vách ngăn (partition / partition_door chừa ô cửa 0.94m),
 * và Tay vịn hai bên cầu thang + mép kín chiếu nghỉ (khớp hình học 3D scene3d.js).
 */
export function getBarrierWallSegmentsWorldM(part, lvElevMm = 0) {
  if (!part) return [];
  const segs = [];
  const rad = degToRad(part.rotDeg || 0);
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const cxM = (Number(part.x) || 0) * 0.001;
  const czM = (Number(part.y) || 0) * 0.001;
  const baseM = ((Number(lvElevMm) || 0) + (Number(part.z) || 0)) * 0.001;
  const partId = part.id || null;

  const pushLocalSegMm = (lx1, lz1, lx2, lz2, halfThkM, minY, maxY, isStairRail) => {
    if (Math.hypot(lx2 - lx1, lz2 - lz1) < 35) return;
    const x1 = cxM + (lx1 * cos - lz1 * sin) * 0.001;
    const z1 = czM + (lx1 * sin + lz1 * cos) * 0.001;
    const x2 = cxM + (lx2 * cos - lz2 * sin) * 0.001;
    const z2 = czM + (lx2 * sin + lz2 * cos) * 0.001;
    segs.push({
      x1,
      z1,
      x2,
      z2,
      halfThk: halfThkM,
      minY,
      maxY,
      isStairRail: Boolean(isStairRail),
      partId
    });
  };

  if (isRailingPart(part) || part.shape === 'partition') {
    const L = Math.max(200, Number(part.l) || 2000);
    const W = Math.max(40, Number(part.w) || 80);
    const H = Math.max(400, Number(part.h) || (part.shape === 'railing' ? 1050 : 2400));
    const halfThk = Math.max(0.05, W * 0.5 * 0.001);
    pushLocalSegMm(-L * 0.5, 0, L * 0.5, 0, halfThk, baseM, baseM + H * 0.001, false);
    return segs;
  }

  if (isPartitionDoorPart(part)) {
    const L = Math.max(1100, Number(part.l) || 2400);
    const W = Math.max(40, Number(part.w) || 80);
    const H = Math.max(1800, Number(part.h) || 2400);
    const halfThk = Math.max(0.05, W * 0.5 * 0.001);
    const maxY = baseM + H * 0.001;
    // Chừa thông thủy ô cửa mở 0.94m (940mm) tại lx thuộc [-L/2 + 80, -L/2 + 1020]
    const doorStartLx = -L * 0.5 + 80;
    const doorEndLx = Math.min(L * 0.5, -L * 0.5 + 1020);
    if (doorStartLx - (-L * 0.5) >= 40) {
      pushLocalSegMm(-L * 0.5, 0, doorStartLx, 0, halfThk, baseM, maxY, false);
    }
    if (L * 0.5 - doorEndLx >= 40) {
      pushLocalSegMm(doorEndLx, 0, L * 0.5, 0, halfThk, baseM, maxY, false);
    }
    return segs;
  }

  if (isStairPart(part)) {
    const sm = getStairGeometryMetrics(part);
    const hM = sm.H * 0.001;
    const railThk = 0.055;

    if (sm.shape === 'stairs_l') {
      const halfFw = sm.fw * 0.48;
      const midY = baseM + hM * 0.5;
      const topY = baseM + hM;
      // Tay vịn 2 bên vế thang dưới (mở lối vào tại lx = -L/2, lowLaneZ)
      pushLocalSegMm(-sm.L * 0.5, sm.lowLaneZ - halfFw, sm.L * 0.5 - sm.fw, sm.lowLaneZ - halfFw, railThk, baseM, midY + 1.0, true);
      pushLocalSegMm(-sm.L * 0.5, sm.lowLaneZ + halfFw, sm.L * 0.5 - sm.fw, sm.lowLaneZ + halfFw, railThk, baseM, midY + 1.0, true);
      // 2 cạnh ngoài đóng kín của chiếu nghỉ giữa
      pushLocalSegMm(sm.midLandingRect.lxMax, sm.midLandingRect.lzMin, sm.midLandingRect.lxMax, sm.midLandingRect.lzMax, railThk, midY, midY + 1.0, true);
      pushLocalSegMm(sm.midLandingRect.lxMin, sm.midLandingRect.lzMin, sm.midLandingRect.lxMax, sm.midLandingRect.lzMin, railThk, midY, midY + 1.0, true);
      // Tay vịn 2 bên vế thang trên
      pushLocalSegMm(sm.highLaneX - halfFw, -sm.W * 0.5 + sm.fw, sm.highLaneX - halfFw, sm.W * 0.5 - sm.topLand, railThk, midY, topY + 1.0, true);
      pushLocalSegMm(sm.highLaneX + halfFw, -sm.W * 0.5 + sm.fw, sm.highLaneX + halfFw, sm.W * 0.5 - sm.topLand, railThk, midY, topY + 1.0, true);
      // 2 cạnh bên chiếu nghỉ đỉnh (mở lối ra tại lz = +W/2, highLaneX)
      pushLocalSegMm(sm.landingRect.lxMin, sm.landingRect.lzMin, sm.landingRect.lxMin, sm.landingRect.lzMax, railThk, topY, topY + 1.0, true);
      pushLocalSegMm(sm.landingRect.lxMax, sm.landingRect.lzMin, sm.landingRect.lxMax, sm.landingRect.lzMax, railThk, topY, topY + 1.0, true);
      return segs;
    }

    if (sm.shape === 'stairs_u') {
      const halfFw = sm.fw * 0.48;
      const midY = baseM + hM * 0.5;
      const topY = baseM + hM;
      // Tay vịn 2 bên vế thang dưới (mở lối vào tại lx = -L/2, laneLowZ)
      pushLocalSegMm(-sm.L * 0.5, sm.laneLowZ - halfFw, sm.L * 0.5 - sm.midL, sm.laneLowZ - halfFw, railThk, baseM, midY + 1.0, true);
      pushLocalSegMm(-sm.L * 0.5, sm.laneLowZ + halfFw, sm.L * 0.5 - sm.midL, sm.laneLowZ + halfFw, railThk, baseM, midY + 1.0, true);
      // 3 cạnh đóng kín bao quanh chiếu nghỉ đảo chiều 180°
      pushLocalSegMm(sm.midLandingRect.lxMax, sm.midLandingRect.lzMin, sm.midLandingRect.lxMax, sm.midLandingRect.lzMax, railThk, midY, midY + 1.0, true);
      pushLocalSegMm(sm.midLandingRect.lxMin, sm.midLandingRect.lzMin, sm.midLandingRect.lxMax, sm.midLandingRect.lzMin, railThk, midY, midY + 1.0, true);
      pushLocalSegMm(sm.midLandingRect.lxMin, sm.midLandingRect.lzMax, sm.midLandingRect.lxMax, sm.midLandingRect.lzMax, railThk, midY, midY + 1.0, true);
      // Tay vịn 2 bên vế thang trên
      pushLocalSegMm(sm.L * 0.5 - sm.midL, sm.laneHighZ - halfFw, -sm.L * 0.5 + sm.topL, sm.laneHighZ - halfFw, railThk, midY, topY + 1.0, true);
      pushLocalSegMm(sm.L * 0.5 - sm.midL, sm.laneHighZ + halfFw, -sm.L * 0.5 + sm.topL, sm.laneHighZ + halfFw, railThk, midY, topY + 1.0, true);
      // 2 cạnh bên chiếu nghỉ đỉnh (mở lối ra -X tại lx = -L/2, laneHighZ)
      pushLocalSegMm(sm.landingRect.lxMin, sm.landingRect.lzMax, sm.landingRect.lxMax, sm.landingRect.lzMax, railThk, topY, topY + 1.0, true);
      pushLocalSegMm(sm.landingRect.lxMin, sm.landingRect.lzMin, sm.landingRect.lxMax, sm.landingRect.lzMin, railThk, topY, topY + 1.0, true);
      return segs;
    }

    // Cầu thang thẳng (stairs): 2 tay vịn dọc vế thang + 2 tay vịn dọc chiếu nghỉ đỉnh (mở 2 đầu -L/2 và +L/2)
    const halfW = sm.W * 0.48;
    const topY = baseM + hM;
    const runEndLx = sm.L * 0.5 - sm.landingL;
    pushLocalSegMm(-sm.L * 0.5, -halfW, runEndLx, -halfW, railThk, baseM, topY + 1.0, true);
    pushLocalSegMm(-sm.L * 0.5, halfW, runEndLx, halfW, railThk, baseM, topY + 1.0, true);
    pushLocalSegMm(sm.landingRect.lxMin, -halfW, sm.landingRect.lxMax, -halfW, railThk, topY, topY + 1.0, true);
    pushLocalSegMm(sm.landingRect.lxMin, halfW, sm.landingRect.lxMax, halfW, railThk, topY, topY + 1.0, true);
    return segs;
  }

  return segs;
}

/**
 * Bắt điểm nam châm kiến trúc tự động (đơn vị: mm):
 * 1. Cầu thang <-> Cầu thang (nối chiếu nghỉ 0° / ±90° / 180°, tự chỉnh cao độ z & chiều cao h còn lại)
 *    & Cầu thang <-> Mép sàn / Hành lang lửng (slab.z > 300)
 * 2. Lan can & Vách ngăn <-> Nối đầu 0°/180°, vuông góc ±90°, và hít dọc chu vi mép sàn / hành lang lửng
 * 3. Bàn làm việc / Cụm bàn văn phòng (FAC_OFFICE_DESK_01, FAC_OFFICE_CLUSTER_01) <-> Xếp dãy sát cạnh nhau
 */
export function findArchitecturalMagneticSnap(
  candidatePart,
  allParts = [],
  allSlabs = [],
  excludeIds = new Set(),
  snapRadiusMm = 850,
  opts = null
) {
  if (!candidatePart) return null;
  const isStair = isStairPart(candidatePart);
  const isRail = isRailingPart(candidatePart);
  const isPartWall = isPartitionPart(candidatePart);
  const isDeskRow = isOfficeDeskRowPart(candidatePart);
  if (!isStair && !isRail && !isPartWall && !isDeskRow) return null;

  const excludeSet = excludeIds instanceof Set ? excludeIds : new Set(excludeIds || []);
  const isVis = typeof opts?.isPartVisible === 'function' ? opts.isPartVisible : null;
  const levelHeightMm = Math.max(1200, Number(opts?.levelHeightMm) || 3600);
  const candLv = candidatePart.levelId || 'lv-1';
  const candX = Number(candidatePart.x) || 0;
  const candY = Number(candidatePart.y) || 0;
  const candZ = Number(candidatePart.z) || 0;
  const candRot = normalizeDeg(candidatePart.rotDeg || 0);

  const localOffsetToWorld = (lx, lz, rotDeg) => {
    const r = degToRad(rotDeg);
    const c = Math.cos(r);
    const s = Math.sin(r);
    return {
      ox: lx * c - lz * s,
      oy: lx * s + lz * c
    };
  };

  let best = null;
  let bestScore = Infinity;

  const considerCandidate = (score, payload) => {
    if (score < bestScore) {
      bestScore = score;
      best = payload;
    }
  };

  // ------------------------------------------------------------------------
  // 1. CẦU THANG (Stair-to-Stair & Stair-to-Slab / Raised Corridor)
  // ------------------------------------------------------------------------
  if (isStair) {
    const smCand = getStairGeometryMetrics(candidatePart);
    const candExitLocalAng = (Math.atan2(smCand.exitDirLocal.z, smCand.exitDirLocal.x) * 180) / Math.PI;
    const curEntryW = partLocalToWorld2D({ x: candX, y: candY, rotDeg: candRot }, smCand.entryLocal.lx, smCand.entryLocal.lz);
    const curExitW = partLocalToWorld2D({ x: candX, y: candY, rotDeg: candRot }, smCand.exitLocal.lx, smCand.exitLocal.lz);

    // 1a. Stair-to-Stair
    for (let i = 0; i < (allParts || []).length; i++) {
      const other = allParts[i];
      if (!other || other.id === candidatePart.id || excludeSet.has(other.id)) continue;
      if (!isStairPart(other)) continue;
      if ((other.levelId || 'lv-1') !== candLv) continue;
      if (isVis && !isVis(other)) continue;

      const smOther = getStairGeometryMetrics(other);
      const otherZ = Math.round(Number(other.z) || 0);
      const otherTopZ = Math.round(otherZ + smOther.H);
      const lr = smOther.landingRect;
      const lcx = (lr.lxMin + lr.lxMax) * 0.5;
      const lcz = (lr.lzMin + lr.lzMax) * 0.5;

      const landingEdges = [
        { dx: 1, dz: 0, lx: lr.lxMax, lz: lcz, g1: [lr.lxMax, lr.lzMin], g2: [lr.lxMax, lr.lzMax] },
        { dx: -1, dz: 0, lx: lr.lxMin, lz: lcz, g1: [lr.lxMin, lr.lzMin], g2: [lr.lxMin, lr.lzMax] },
        { dx: 0, dz: 1, lx: lcx, lz: lr.lzMax, g1: [lr.lxMin, lr.lzMax], g2: [lr.lxMax, lr.lzMax] },
        { dx: 0, dz: -1, lx: lcx, lz: lr.lzMin, g1: [lr.lxMin, lr.lzMin], g2: [lr.lxMax, lr.lzMin] }
      ];

      // Đặt chân thang mới lên các mép tự do của chiếu nghỉ đỉnh thang trước
      for (let ei = 0; ei < landingEdges.length; ei++) {
        const ed = landingEdges[ei];
        // Bỏ qua cạnh quay ngược xuống chính vế thang trên của other
        if (ed.dx === -smOther.exitDirLocal.x && ed.dz === -smOther.exitDirLocal.z) continue;

        const wp = partLocalToWorld2D(other, ed.lx, ed.lz);
        const localEdgeAng = (Math.atan2(ed.dz, ed.dx) * 180) / Math.PI;
        const targetRot = normalizeDeg((other.rotDeg || 0) + localEdgeAng);
        const off = localOffsetToWorld(smCand.entryLocal.lx, smCand.entryLocal.lz, targetRot);
        const snapX = Math.round(wp.x - off.ox);
        const snapY = Math.round(wp.y - off.oy);

        const distEntry = Math.hypot(curEntryW.x - wp.x, curEntryW.y - wp.y);
        const distCenter = Math.hypot(candX - snapX, candY - snapY);
        const dist = Math.min(distEntry, distCenter);
        if (dist > snapRadiusMm) continue;

        const angDiff = angleDiffDeg(candRot, targetRot);
        const remH = Math.round(levelHeightMm - otherTopZ);
        const candH = Number(candidatePart.h) || 3600;
        const nextH =
          remH >= 600 && (candH > remH + 50 || (candidatePart.preserveHeight && remH <= 2600))
            ? remH
            : undefined;

        const gw1 = partLocalToWorld2D(other, ed.g1[0], ed.g1[1]);
        const gw2 = partLocalToWorld2D(other, ed.g2[0], ed.g2[1]);
        const score = dist + angDiff * 2.1 - 35;

        considerCandidate(score, {
          x: snapX,
          y: snapY,
          z: otherTopZ,
          rotDeg: targetRot,
          ...(nextH !== undefined ? { h: nextH } : {}),
          snapKind: 'stair_to_stair',
          targetPartId: other.id,
          guides: [
            {
              kind: 'arch_snap',
              x1: Math.round(gw1.x),
              y1: Math.round(gw1.y),
              x2: Math.round(gw2.x),
              y2: Math.round(gw2.y)
            }
          ]
        });
      }

      // Đặt đỉnh thang mới nối khớp vào chân thang trên cao (other.z >= 600)
      if (otherZ >= 600) {
        const otherEntryW = partLocalToWorld2D(other, smOther.entryLocal.lx, smOther.entryLocal.lz);
        const otherInAng = normalizeDeg(
          (other.rotDeg || 0) + (Math.atan2(smOther.entryDirLocal.z, smOther.entryDirLocal.x) * 180) / Math.PI
        );
        const targetRot = normalizeDeg(otherInAng - candExitLocalAng);
        const off = localOffsetToWorld(smCand.exitLocal.lx, smCand.exitLocal.lz, targetRot);
        const snapX = Math.round(otherEntryW.x - off.ox);
        const snapY = Math.round(otherEntryW.y - off.oy);
        const dist = Math.min(
          Math.hypot(curExitW.x - otherEntryW.x, curExitW.y - otherEntryW.y),
          Math.hypot(candX - snapX, candY - snapY)
        );
        const baseZ = candZ >= otherZ ? 0 : Math.max(0, Math.round(candZ));
        const neededH = Math.round(otherZ - baseZ);
        if (dist <= snapRadiusMm && neededH >= 600) {
          const score = dist + angleDiffDeg(candRot, targetRot) * 2.1 - 25;
          considerCandidate(score, {
            x: snapX,
            y: snapY,
            z: baseZ,
            rotDeg: targetRot,
            h: neededH,
            snapKind: 'stair_to_upper_stair',
            targetPartId: other.id,
            guides: [
              {
                kind: 'arch_snap',
                x1: Math.round(otherEntryW.x - 450),
                y1: Math.round(otherEntryW.y),
                x2: Math.round(otherEntryW.x + 450),
                y2: Math.round(otherEntryW.y)
              }
            ]
          });
        }
      }
    }

    // 1b. Stair-to-Slab / Raised Corridor Edge
    for (let si = 0; si < (allSlabs || []).length; si++) {
      const slab = allSlabs[si];
      if (!slab || (slab.levelId || 'lv-1') !== candLv) continue;
      const slabZ = Math.round(Number(slab.z) || 0);
      if (slabZ <= 300) continue;
      const polys = getSlabPolys(slab);
      for (let pi = 0; pi < polys.length; pi++) {
        const ring = polys[pi].outer;
        const sign = _ringSignedArea2D(ring) >= 0 ? 1 : -1;
        const n = ring.length;
        for (let ei = 0; ei < n; ei++) {
          const [x1, y1] = ring[ei];
          const [x2, y2] = ring[(ei + 1) % n];
          const edgeLen = Math.hypot(x2 - x1, y2 - y1);
          if (edgeLen < 600) continue;
          const ux = (x2 - x1) / edgeLen;
          const uy = (y2 - y1) / edgeLen;
          const inX = -uy * sign;
          const inY = ux * sign;
          const outX = -inX;
          const outY = -inY;
          const inwardDeg = normalizeDeg((Math.atan2(inY, inX) * 180) / Math.PI);
          const outwardDeg = normalizeDeg((Math.atan2(outY, outX) * 180) / Math.PI);
          const marginAlong = Math.min(edgeLen * 0.45, smCand.fw * 0.5);

          // Phương án A: Đỉnh thang (exitLocal) nối phẳng lên mép hành lang lửng (thang vươn vuông góc ra ngoài hành lang)
          {
            const rotUpToSlab = normalizeDeg(inwardDeg - candExitLocalAng);
            const rawAlong = (curExitW.x - x1) * ux + (curExitW.y - y1) * uy;
            if (rawAlong >= -250 && rawAlong <= edgeLen + 250) {
              const clampedAlong = snapToGrid(
                Math.max(marginAlong, Math.min(edgeLen - marginAlong, rawAlong)),
                50
              );
              const qx = x1 + ux * clampedAlong;
              const qy = y1 + uy * clampedAlong;
              const off = localOffsetToWorld(smCand.exitLocal.lx, smCand.exitLocal.lz, rotUpToSlab);
              const snapX = Math.round(qx - off.ox);
              const snapY = Math.round(qy - off.oy);
              const dist = Math.min(
                Math.hypot(curExitW.x - qx, curExitW.y - qy),
                Math.hypot(candX - snapX, candY - snapY)
              );
              const baseZ = candZ >= slabZ ? 0 : Math.max(0, Math.round(candZ));
              const climbH = Math.round(slabZ - baseZ);
              if (dist <= snapRadiusMm && climbH >= 600) {
                const score = dist + angleDiffDeg(candRot, rotUpToSlab) * 1.8 - 20;
                considerCandidate(score, {
                  x: snapX,
                  y: snapY,
                  z: baseZ,
                  rotDeg: rotUpToSlab,
                  h: climbH,
                  snapKind: 'stair_exit_to_raised_slab',
                  targetSlabId: slab.id || null,
                  guides: [{ kind: 'arch_edge', x1: Math.round(x1), y1: Math.round(y1), x2: Math.round(x2), y2: Math.round(y2) }]
                });
              }
            }
          }

          // Phương án B: Chân thang (entryLocal) đặt trên mép hành lang lửng tại z = slabZ để leo tiếp lên tầng trên
          {
            const rotFromSlab = outwardDeg;
            const rawAlong = (curEntryW.x - x1) * ux + (curEntryW.y - y1) * uy;
            if (rawAlong >= -250 && rawAlong <= edgeLen + 250) {
              const clampedAlong = snapToGrid(
                Math.max(marginAlong, Math.min(edgeLen - marginAlong, rawAlong)),
                50
              );
              const qx = x1 + ux * clampedAlong;
              const qy = y1 + uy * clampedAlong;
              const off = localOffsetToWorld(smCand.entryLocal.lx, smCand.entryLocal.lz, rotFromSlab);
              const snapX = Math.round(qx - off.ox);
              const snapY = Math.round(qy - off.oy);
              const dist = Math.min(
                Math.hypot(curEntryW.x - qx, curEntryW.y - qy),
                Math.hypot(candX - snapX, candY - snapY)
              );
              if (dist <= snapRadiusMm) {
                const remH = Math.round(levelHeightMm - slabZ);
                const candH = Number(candidatePart.h) || 3600;
                const nextH =
                  remH >= 600 && (candH > remH + 50 || (candidatePart.preserveHeight && remH <= 2600))
                    ? remH
                    : undefined;
                // Ưu tiên phương án B khi candidate đã ở gần cao độ slabZ hoặc hướng quay khớp outwardDeg
                const elevBias = Math.abs(candZ - slabZ) <= 300 ? -30 : 25;
                const score = dist + angleDiffDeg(candRot, rotFromSlab) * 1.8 + elevBias;
                considerCandidate(score, {
                  x: snapX,
                  y: snapY,
                  z: slabZ,
                  rotDeg: rotFromSlab,
                  ...(nextH !== undefined ? { h: nextH } : {}),
                  snapKind: 'stair_entry_on_raised_slab',
                  targetSlabId: slab.id || null,
                  guides: [{ kind: 'arch_edge', x1: Math.round(x1), y1: Math.round(y1), x2: Math.round(x2), y2: Math.round(y2) }]
                });
              }
            }
          }
        }
      }
    }

    return best;
  }

  // ------------------------------------------------------------------------
  // 2. LAN CAN & VÁCH NGĂN VĂN PHÒNG (End-to-End 0°, Corner ±90°, Slab Perimeter)
  // ------------------------------------------------------------------------
  if (isRail || isPartWall) {
    const candL = Math.max(200, Number(candidatePart.l) || 2000);
    const candW = Math.max(40, Number(candidatePart.w) || 80);

    // 2a. Nối đầu 0°/180° và nối góc vuông ±90° với lan can / vách ngăn cùng nhóm
    for (let i = 0; i < (allParts || []).length; i++) {
      const other = allParts[i];
      if (!other || other.id === candidatePart.id || excludeSet.has(other.id)) continue;
      if ((other.levelId || 'lv-1') !== candLv) continue;
      if (isRail ? !isRailingPart(other) : !isPartitionPart(other)) continue;
      if (isVis && !isVis(other)) continue;

      const otherL = Math.max(200, Number(other.l) || 2000);
      const otherZ = Math.round(Number(other.z) || 0);
      const otherRot = normalizeDeg(other.rotDeg || 0);
      const otherEnds = [
        { sign: -1, pt: partLocalToWorld2D(other, -otherL * 0.5, 0) },
        { sign: 1, pt: partLocalToWorld2D(other, otherL * 0.5, 0) }
      ];
      const relAngles = [0, 180, 90, 270];

      for (let ei = 0; ei < otherEnds.length; ei++) {
        const oe = otherEnds[ei];
        for (let ai = 0; ai < relAngles.length; ai++) {
          const relA = relAngles[ai];
          const targetRot = normalizeDeg(otherRot + relA);
          const allowedSigns =
            relA === 0 ? [-oe.sign] : relA === 180 ? [oe.sign] : [-1, 1];

          for (let si = 0; si < allowedSigns.length; si++) {
            const mySign = allowedSigns[si];
            const myEndLx = mySign * candL * 0.5;
            const off = localOffsetToWorld(myEndLx, 0, targetRot);
            const snapX = Math.round(oe.pt.x - off.ox);
            const snapY = Math.round(oe.pt.y - off.oy);

            const curMyEnd = partLocalToWorld2D({ x: candX, y: candY, rotDeg: candRot }, myEndLx, 0);
            const dist = Math.min(
              Math.hypot(curMyEnd.x - oe.pt.x, curMyEnd.y - oe.pt.y),
              Math.hypot(candX - snapX, candY - snapY)
            );
            if (dist > snapRadiusMm) continue;

            const angDiff = angleDiffDeg(candRot, targetRot);
            const isCorner = relA === 90 || relA === 270;
            const score = dist + angDiff * 2.4 - (dist <= 360 ? 45 : 15);
            const otherEndOpp = otherEnds[1 - ei].pt;

            considerCandidate(score, {
              x: snapX,
              y: snapY,
              z: otherZ,
              rotDeg: targetRot,
              snapKind: isCorner ? 'barrier_corner_90' : 'barrier_end_align',
              targetPartId: other.id,
              guides: [
                {
                  kind: 'arch_snap',
                  x1: Math.round(otherEndOpp.x),
                  y1: Math.round(otherEndOpp.y),
                  x2: Math.round(oe.pt.x),
                  y2: Math.round(oe.pt.y)
                }
              ]
            });
          }
        }
      }
    }

    // 2b. Hít song song dọc chu vi mép sàn / hành lang lửng (inset vào trong mép sàn candW/2 + 25mm)
    const insetMm = candW * 0.5 + 25;
    for (let si = 0; si < (allSlabs || []).length; si++) {
      const slab = allSlabs[si];
      if (!slab || (slab.levelId || 'lv-1') !== candLv) continue;
      const slabZ = Math.round(Number(slab.z) || 0);
      const polys = getSlabPolys(slab);

      const testRingEdges = (ring) => {
        const sign = _ringSignedArea2D(ring) >= 0 ? 1 : -1;
        const n = ring.length;
        for (let ei = 0; ei < n; ei++) {
          const [x1, y1] = ring[ei];
          const [x2, y2] = ring[(ei + 1) % n];
          const edgeLen = Math.hypot(x2 - x1, y2 - y1);
          if (edgeLen < 400) continue;
          const ux = (x2 - x1) / edgeLen;
          const uy = (y2 - y1) / edgeLen;
          // Với cả outer (area > 0) và hole (area < 0), phía bên phải của cạnh có hướng là phần thịt sàn đặc!
          let inX = -uy * (ring === polys[0]?.outer ? sign : 1);
          let inY = ux * (ring === polys[0]?.outer ? sign : 1);
          const midX = (x1 + x2) * 0.5;
          const midY = (y1 + y2) * 0.5;
          if (!pointInSlab2D(midX + inX * 30, midY + inY * 30, slab) && pointInSlab2D(midX - inX * 30, midY - inY * 30, slab)) {
            inX = -inX;
            inY = -inY;
          }

          const rawAlong = (candX - x1) * ux + (candY - y1) * uy;
          if (rawAlong < -candL * 0.35 || rawAlong > edgeLen + candL * 0.35) continue;

          const minAlong = Math.min(edgeLen * 0.5, candL * 0.5);
          const maxAlong = Math.max(edgeLen * 0.5, edgeLen - candL * 0.5);
          let alongMm = Math.max(minAlong, Math.min(maxAlong, rawAlong));
          if (Math.abs(alongMm - minAlong) <= 130) alongMm = minAlong;
          else if (Math.abs(alongMm - maxAlong) <= 130) alongMm = maxAlong;
          else alongMm = snapToGrid(alongMm, 50);

          const snapX = Math.round(x1 + ux * alongMm + inX * insetMm);
          const snapY = Math.round(y1 + uy * alongMm + inY * insetMm);
          const dist = Math.hypot(candX - snapX, candY - snapY);
          if (dist > snapRadiusMm) continue;

          const edgeDeg0 = normalizeDeg((Math.atan2(uy, ux) * 180) / Math.PI);
          const edgeDeg180 = normalizeDeg(edgeDeg0 + 180);
          const targetRot =
            angleDiffDeg(candRot, edgeDeg0) <= angleDiffDeg(candRot, edgeDeg180)
              ? edgeDeg0
              : edgeDeg180;
          const angDiff = angleDiffDeg(candRot, targetRot);
          const raisedBonus = slabZ > 300 ? -110 : 0;
          const score = dist + angDiff * 1.5 + raisedBonus;

          considerCandidate(score, {
            x: snapX,
            y: snapY,
            z: slabZ,
            rotDeg: targetRot,
            snapKind: slabZ > 300 ? 'barrier_raised_slab_edge' : 'barrier_slab_edge',
            targetSlabId: slab.id || null,
            guides: [
              {
                kind: 'arch_edge',
                x1: Math.round(x1),
                y1: Math.round(y1),
                x2: Math.round(x2),
                y2: Math.round(y2)
              }
            ]
          });
        }
      };

      for (let pi = 0; pi < polys.length; pi++) {
        testRingEdges(polys[pi].outer);
        const holes = polys[pi].holes || [];
        for (let hi = 0; hi < holes.length; hi++) {
          testRingEdges(holes[hi]);
        }
      }
    }

    return best;
  }

  // ------------------------------------------------------------------------
  // 3. BÀN LÀM VIỆC & CỤM BÀN VĂN PHÒNG (Side-by-Side ±L Row Snap)
  // ------------------------------------------------------------------------
  if (isDeskRow) {
    const candL = Math.max(400, Number(candidatePart.l) || 1400);
    for (let i = 0; i < (allParts || []).length; i++) {
      const other = allParts[i];
      if (!other || other.id === candidatePart.id || excludeSet.has(other.id)) continue;
      if ((other.levelId || 'lv-1') !== candLv) continue;
      if (!isOfficeDeskRowPart(other)) continue;
      if (isVis && !isVis(other)) continue;
      const otherZ = Math.round(Number(other.z) || 0);
      if (Math.abs(candZ - otherZ) > 250) continue;

      const otherL = Math.max(400, Number(other.l) || 1400);
      const stepAlongX = (otherL + candL) * 0.5;
      const rot0 = normalizeDeg(other.rotDeg || 0);
      const rot180 = normalizeDeg(rot0 + 180);
      const targetRot =
        angleDiffDeg(candRot, rot0) <= angleDiffDeg(candRot, rot180) ? rot0 : rot180;

      for (const sideSign of [-1, 1]) {
        const wp = partLocalToWorld2D(other, sideSign * stepAlongX, 0);
        const dist = Math.hypot(candX - wp.x, candY - wp.y);
        if (dist > snapRadiusMm) continue;
        const score = dist + angleDiffDeg(candRot, targetRot) * 1.6;
        considerCandidate(score, {
          x: Math.round(wp.x),
          y: Math.round(wp.y),
          z: otherZ,
          rotDeg: targetRot,
          snapKind: 'office_desk_row',
          targetPartId: other.id,
          guides: [
            {
              kind: 'arch_snap',
              x1: Math.round(other.x),
              y1: Math.round(other.y),
              x2: Math.round(wp.x),
              y2: Math.round(wp.y)
            }
          ]
        });
      }
    }
    return best;
  }

  return null;
}

// ==========================================================================
// Wave 51 — AutoCAD Wall OSNAP (4-Type + Polar OTRACK) & Wall Overlap Clean-Up
// (Thuần toán học không gian 2D mm, không phụ thuộc Three.js)
// ==========================================================================

function _roundMm(v) {
  const r = Math.round(v);
  return r === 0 ? 0 : r;
}

function _readPt2DMm(pt) {
  if (!pt) return null;
  const x = Number(Array.isArray(pt) ? pt[0] : pt.x);
  const y = Number(Array.isArray(pt) ? pt[1] : pt.y);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  return { x, y };
}

function _extractWallSegmentsMm(paths, excludePathId = null, fromLower = false) {
  const segs = [];
  if (!Array.isArray(paths)) return segs;
  for (let pi = 0; pi < paths.length; pi++) {
    const path = paths[pi];
    if (!path) continue;
    if (path.kind && path.kind !== 'wall') continue;
    if (excludePathId != null && path.id != null && path.id === excludePathId) continue;
    const pts = Array.isArray(path.points) ? path.points : (Array.isArray(path) ? path : null);
    if (!pts || pts.length < 2) continue;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = _readPt2DMm(pts[i]);
      const b = _readPt2DMm(pts[i + 1]);
      if (!a || !b) continue;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy);
      if (len < 20) continue;
      segs.push({
        ax: a.x,
        ay: a.y,
        bx: b.x,
        by: b.y,
        len,
        ux: dx / len,
        uy: dy / len,
        fromLower: Boolean(fromLower)
      });
    }
  }
  return segs;
}

/**
 * Bắt điểm OSNAP 5 tầng chuẩn AutoCAD cho công cụ vẽ tường (đơn vị: mm):
 * 1. Corner / Endpoint / Interior Vertex (tol 260 mm, hỗ trợ closedLoop về đỉnh đầu draft)
 * 2. Wall-Wall Intersection (tol 220 mm)
 * 3. Midpoint (tol 210 mm)
 * 4. Perpendicular T-Junction (tol 250 mm) & Wall Body Edge (tol 210 mm)
 * 5. Polar Ortho Lock (14°) + OTRACK Corner Alignment (tol 180 mm)
 * Fallback: lưới `gridStep` (giữ khóa trực giao khi đang trong góc 14°).
 */
export function findWallOsnapPointMm(rawPt, opts = {}) {
  const raw = _readPt2DMm(rawPt);
  if (!raw) {
    return {
      x: 0,
      y: 0,
      snapped: false,
      kind: 'grid',
      fromLower: false,
      closedLoop: false,
      otrackGuides: []
    };
  }

  const {
    lastPt = null,
    draftPts = [],
    wallPaths = [],
    lowerWallPaths = [],
    slabRects = [],
    guideLines = [],
    underlaySnap = null,
    excludePathId = null,
    gridStep = 250,
    altFree = false
  } = opts || {};

  if (altFree) {
    return {
      x: _roundMm(Math.round(raw.x / 50) * 50),
      y: _roundMm(Math.round(raw.y / 50) * 50),
      snapped: false,
      kind: 'free',
      fromLower: false,
      closedLoop: false,
      otrackGuides: []
    };
  }

  const last = _readPt2DMm(lastPt);
  const step = Number.isFinite(Number(gridStep)) && Number(gridStep) > 0 ? Number(gridStep) : 250;

  const activeSegs = _extractWallSegmentsMm(wallPaths, excludePathId, false);
  const lowerSegs = _extractWallSegmentsMm(lowerWallPaths, null, true);

  // Chuẩn hóa guideLines [{ ax, ay, bx, by }]
  const guideSegs = [];
  if (Array.isArray(guideLines)) {
    for (let i = 0; i < guideLines.length; i++) {
      const g = guideLines[i];
      if (!g) continue;
      const ax = Number(g.ax ?? g.x1);
      const ay = Number(g.ay ?? g.y1);
      const bx = Number(g.bx ?? g.x2);
      const by = Number(g.by ?? g.y2);
      if (!Number.isFinite(ax) || !Number.isFinite(ay) || !Number.isFinite(bx) || !Number.isFinite(by)) continue;
      const len = Math.hypot(bx - ax, by - ay);
      guideSegs.push({
        ax,
        ay,
        bx,
        by,
        len,
        fromLower: Boolean(g.fromLower)
      });
    }
  }

  // Thu thập & khử trùng lặp các góc trong bán kính 10 mm (ưu tiên tầng đang hoạt động & isDraftStart)
  const corners = [];
  const pushCorner = (x, y, fromLower = false, isDraftStart = false) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    for (let i = 0; i < corners.length; i++) {
      const c = corners[i];
      if (Math.hypot(c.x - x, c.y - y) <= 10) {
        if (c.fromLower && !fromLower) {
          c.x = x;
          c.y = y;
          c.fromLower = false;
        }
        if (isDraftStart) {
          c.isDraftStart = true;
          if (c.fromLower) {
            c.x = x;
            c.y = y;
            c.fromLower = false;
          }
        }
        return;
      }
    }
    corners.push({
      x,
      y,
      fromLower: Boolean(fromLower),
      isDraftStart: Boolean(isDraftStart)
    });
  };

  for (let i = 0; i < activeSegs.length; i++) {
    const s = activeSegs[i];
    pushCorner(s.ax, s.ay, false, false);
    pushCorner(s.bx, s.by, false, false);
  }

  const validDraftPts = [];
  if (Array.isArray(draftPts)) {
    for (let i = 0; i < draftPts.length; i++) {
      const dp = _readPt2DMm(draftPts[i]);
      if (dp) validDraftPts.push(dp);
    }
  }
  for (let i = 0; i < validDraftPts.length; i++) {
    const dp = validDraftPts[i];
    pushCorner(dp.x, dp.y, false, i === 0 && validDraftPts.length >= 3);
  }

  for (let i = 0; i < guideSegs.length; i++) {
    const g = guideSegs[i];
    pushCorner(g.ax, g.ay, g.fromLower, false);
    pushCorner(g.bx, g.by, g.fromLower, false);
  }

  const uSnap = _readPt2DMm(underlaySnap);
  if (uSnap) {
    pushCorner(uSnap.x, uSnap.y, false, false);
  }

  if (Array.isArray(slabRects)) {
    for (let i = 0; i < slabRects.length; i++) {
      const sr = slabRects[i];
      if (!sr) continue;
      const sx = Number(sr.x);
      const sy = Number(sr.y);
      const sw = Number(sr.w);
      const sd = Number(sr.d);
      if (!Number.isFinite(sx) || !Number.isFinite(sy) || !Number.isFinite(sw) || !Number.isFinite(sd)) continue;
      const fl = Boolean(sr.fromLower);
      pushCorner(sx, sy, fl, false);
      pushCorner(sx + sw, sy, fl, false);
      pushCorner(sx + sw, sy + sd, fl, false);
      pushCorner(sx, sy + sd, fl, false);
    }
  }

  for (let i = 0; i < lowerSegs.length; i++) {
    const s = lowerSegs[i];
    pushCorner(s.ax, s.ay, true, false);
    pushCorner(s.bx, s.by, true, false);
  }

  // ------------------------------------------------------------------------
  // Priority 1 — Corner / Endpoint / Interior Vertex (tol 260 mm)
  // ------------------------------------------------------------------------
  let bestCorner = null;
  let bestCornerScore = Infinity;
  for (let i = 0; i < corners.length; i++) {
    const c = corners[i];
    if (last && !c.isDraftStart && Math.hypot(c.x - last.x, c.y - last.y) <= 10) continue;
    const d = Math.hypot(raw.x - c.x, raw.y - c.y);
    if (d > 260) continue;
    const score = d - (!c.fromLower ? 35 : 0) - (c.isDraftStart ? 35 : 0);
    if (score < bestCornerScore) {
      bestCornerScore = score;
      bestCorner = c;
    }
  }
  if (bestCorner) {
    return {
      x: _roundMm(bestCorner.x),
      y: _roundMm(bestCorner.y),
      snapped: true,
      kind: 'corner',
      fromLower: Boolean(bestCorner.fromLower),
      closedLoop: Boolean(bestCorner.isDraftStart),
      otrackGuides: []
    };
  }

  // ------------------------------------------------------------------------
  // Priority 2 — Exact Wall-Wall Intersection (tol 220 mm)
  // ------------------------------------------------------------------------
  let bestInter = null;
  let bestInterD = Infinity;
  for (let i = 0; i < activeSegs.length; i++) {
    const s1 = activeSegs[i];
    const rx = s1.bx - s1.ax;
    const ry = s1.by - s1.ay;
    const s1MinX = Math.min(s1.ax, s1.bx);
    const s1MaxX = Math.max(s1.ax, s1.bx);
    const s1MinY = Math.min(s1.ay, s1.by);
    const s1MaxY = Math.max(s1.ay, s1.by);
    for (let j = i + 1; j < activeSegs.length; j++) {
      const s2 = activeSegs[j];
      if (
        s1MaxX < Math.min(s2.ax, s2.bx) ||
        Math.max(s2.ax, s2.bx) < s1MinX ||
        s1MaxY < Math.min(s2.ay, s2.by) ||
        Math.max(s2.ay, s2.by) < s1MinY
      ) {
        continue;
      }
      const crossUnit = s1.ux * s2.uy - s1.uy * s2.ux;
      if (Math.abs(crossUnit) < 1e-4) continue;
      const sx = s2.bx - s2.ax;
      const sy = s2.by - s2.ay;
      const denom = rx * sy - ry * sx;
      if (Math.abs(denom) < 1e-6) continue;
      const qpx = s2.ax - s1.ax;
      const qpy = s2.ay - s1.ay;
      const t = (qpx * sy - qpy * sx) / denom;
      const u = (qpx * ry - qpy * rx) / denom;
      if (t <= 0.02 || t >= 0.98 || u <= 0.02 || u >= 0.98) continue;
      const ix = s1.ax + t * rx;
      const iy = s1.ay + t * ry;
      if (last && Math.hypot(ix - last.x, iy - last.y) <= 10) continue;
      const d = Math.hypot(raw.x - ix, raw.y - iy);
      if (d <= 220 && d < bestInterD) {
        bestInterD = d;
        bestInter = { x: ix, y: iy };
      }
    }
  }
  if (bestInter) {
    return {
      x: _roundMm(bestInter.x),
      y: _roundMm(bestInter.y),
      snapped: true,
      kind: 'intersection',
      fromLower: false,
      closedLoop: false,
      otrackGuides: []
    };
  }

  // ------------------------------------------------------------------------
  // Priority 3 — Midpoint (tol 210 mm)
  // ------------------------------------------------------------------------
  let bestMid = null;
  let bestMidScore = Infinity;
  const checkMidSegs = (list) => {
    for (let i = 0; i < list.length; i++) {
      const s = list[i];
      if (s.len < 20) continue;
      const mx = (s.ax + s.bx) * 0.5;
      const my = (s.ay + s.by) * 0.5;
      if (last && Math.hypot(mx - last.x, my - last.y) <= 10) continue;
      const d = Math.hypot(raw.x - mx, raw.y - my);
      if (d > 210) continue;
      const score = d - (!s.fromLower ? 25 : 0);
      if (score < bestMidScore) {
        bestMidScore = score;
        bestMid = { x: mx, y: my, fromLower: Boolean(s.fromLower) };
      }
    }
  };
  checkMidSegs(activeSegs);
  checkMidSegs(guideSegs);
  checkMidSegs(lowerSegs);
  if (bestMid) {
    return {
      x: _roundMm(bestMid.x),
      y: _roundMm(bestMid.y),
      snapped: true,
      kind: 'midpoint',
      fromLower: bestMid.fromLower,
      closedLoop: false,
      otrackGuides: []
    };
  }

  // ------------------------------------------------------------------------
  // Priority 4 — Perpendicular T-Junction (tol 250 mm) & Wall Body Edge (tol 210 mm)
  // ------------------------------------------------------------------------
  const allWallSegs = activeSegs.concat(lowerSegs);
  if (last) {
    let bestPerp = null;
    let bestPerpScore = Infinity;
    for (let i = 0; i < allWallSegs.length; i++) {
      const s = allWallSegs[i];
      const projS = (last.x - s.ax) * s.ux + (last.y - s.ay) * s.uy;
      const t = projS / s.len;
      if (t < 0.02 || t > 0.98) continue;
      const fx = s.ax + s.ux * projS;
      const fy = s.ay + s.uy * projS;
      if (Math.hypot(fx - last.x, fy - last.y) < 60) continue;
      const d = Math.hypot(raw.x - fx, raw.y - fy);
      if (d > 250) continue;
      const score = d - (!s.fromLower ? 25 : 0);
      if (score < bestPerpScore) {
        bestPerpScore = score;
        bestPerp = { x: fx, y: fy, fromLower: Boolean(s.fromLower) };
      }
    }
    if (bestPerp) {
      return {
        x: _roundMm(bestPerp.x),
        y: _roundMm(bestPerp.y),
        snapped: true,
        kind: 'perp',
        fromLower: bestPerp.fromLower,
        closedLoop: false,
        otrackGuides: []
      };
    }
  }

  let bestEdge = null;
  let bestEdgeScore = Infinity;
  for (let i = 0; i < allWallSegs.length; i++) {
    const s = allWallSegs[i];
    const projS = (raw.x - s.ax) * s.ux + (raw.y - s.ay) * s.uy;
    const t = projS / s.len;
    if (t < 0.02 || t > 0.98) continue;
    const px = s.ax + s.ux * projS;
    const py = s.ay + s.uy * projS;
    if (last && Math.hypot(px - last.x, py - last.y) <= 10) continue;
    const d = Math.hypot(raw.x - px, raw.y - py);
    if (d > 210) continue;
    const score = d - (!s.fromLower ? 25 : 0);
    if (score < bestEdgeScore) {
      bestEdgeScore = score;
      bestEdge = { x: px, y: py, fromLower: Boolean(s.fromLower) };
    }
  }
  if (bestEdge) {
    return {
      x: _roundMm(bestEdge.x),
      y: _roundMm(bestEdge.y),
      snapped: true,
      kind: 'edge',
      fromLower: bestEdge.fromLower,
      closedLoop: false,
      otrackGuides: []
    };
  }

  // ------------------------------------------------------------------------
  // Priority 5 — AutoCAD Polar / OTRACK Corner Alignment (tol 180 mm)
  // ------------------------------------------------------------------------
  let lockAxis = null; // 'h' | 'v' | null
  let baseX = snapToGrid(raw.x, step);
  let baseY = snapToGrid(raw.y, step);
  let probeX = raw.x;
  let probeY = raw.y;

  if (last) {
    const dx = raw.x - last.x;
    const dy = raw.y - last.y;
    const adx = Math.abs(dx);
    const ady = Math.abs(dy);
    if (adx >= ady && adx > 1e-6 && ady / adx <= 0.25) {
      lockAxis = 'h';
      baseX = snapToGrid(raw.x, step);
      baseY = last.y;
      probeX = raw.x;
      probeY = last.y;
    } else if (ady > adx && ady > 1e-6 && adx / ady <= 0.25) {
      lockAxis = 'v';
      baseX = last.x;
      baseY = snapToGrid(raw.y, step);
      probeX = last.x;
      probeY = raw.y;
    }
  }

  let bestCornerX = null;
  let bestScoreX = Infinity;
  let bestCornerY = null;
  let bestScoreY = Infinity;

  for (let i = 0; i < corners.length; i++) {
    const c = corners[i];
    if (!last || Math.abs(c.x - last.x) > 10) {
      const dxC = Math.abs(probeX - c.x);
      if (dxC <= 180) {
        const scX = dxC + (c.fromLower ? 20 : 0) + Math.abs(probeY - c.y) * 0.0001;
        if (scX < bestScoreX) {
          bestScoreX = scX;
          bestCornerX = c;
        }
      }
    }
    if (!last || Math.abs(c.y - last.y) > 10) {
      const dyC = Math.abs(probeY - c.y);
      if (dyC <= 180) {
        const scY = dyC + (c.fromLower ? 20 : 0) + Math.abs(probeX - c.x) * 0.0001;
        if (scY < bestScoreY) {
          bestScoreY = scY;
          bestCornerY = c;
        }
      }
    }
  }

  let useX = false;
  let useY = false;
  if (lockAxis === 'h') {
    useX = Boolean(bestCornerX);
  } else if (lockAxis === 'v') {
    useY = Boolean(bestCornerY);
  } else {
    useX = Boolean(bestCornerX);
    useY = Boolean(bestCornerY);
  }

  if (useX || useY) {
    const snapX = _roundMm(useX ? bestCornerX.x : baseX);
    const snapY = _roundMm(useY ? bestCornerY.y : baseY);
    const otrackGuides = [];
    if (useX) {
      otrackGuides.push({
        x1: _roundMm(bestCornerX.x),
        y1: _roundMm(bestCornerX.y),
        x2: snapX,
        y2: snapY,
        kind: 'otrack'
      });
    }
    if (useY) {
      otrackGuides.push({
        x1: _roundMm(bestCornerY.x),
        y1: _roundMm(bestCornerY.y),
        x2: snapX,
        y2: snapY,
        kind: 'otrack'
      });
    }
    const trackFromLower = Boolean(
      (useX && bestCornerX.fromLower) || (useY && bestCornerY.fromLower)
    );
    return {
      x: snapX,
      y: snapY,
      snapped: true,
      kind: 'otrack',
      fromLower: trackFromLower,
      closedLoop: false,
      otrackGuides
    };
  }

  // ------------------------------------------------------------------------
  // Fallback — Grid (giữ khóa trực giao 14° khi có lastPt)
  // ------------------------------------------------------------------------
  return {
    x: _roundMm(baseX),
    y: _roundMm(baseY),
    snapped: false,
    kind: 'grid',
    fromLower: false,
    closedLoop: false,
    otrackGuides: []
  };
}

/**
 * Làm sạch, khóa tâm nút giao L/T và cắt bỏ các đoạn tường trùng lặp (đơn vị: mm):
 * 1. Loại đỉnh rác, gộp trùng liên tiếp (< 25 mm), gộp đỉnh thẳng hàng (lệch <= 8 mm).
 * 2. Bắt đỉnh vào đầu tường hiện có (ưu tiên) hoặc hình chiếu vuông góc lên thân tường (<= tolMm).
 * 3. Cắt bỏ các khoảng trùng tuyến tính với tường có sẵn (|dot| >= 0.998, khoảng cách <= tolMm, chồng >= 30 mm).
 * 4. Nối lại các đoạn còn lại liên tục (<= 15 mm) thành mảng polyline sạch tọa độ nguyên mm.
 */
export function cleanAndMergeWallPathMm(newPoints = [], existingWallPaths = [], opts = {}) {
  const tolMm = Number.isFinite(Number(opts?.tolMm)) ? Math.max(0, Number(opts.tolMm)) : 60;
  const minSegMm = Number.isFinite(Number(opts?.minSegMm)) ? Math.max(1, Number(opts.minSegMm)) : 80;

  // 1. Làm sạch mảng đỉnh đầu vào
  const rawValid = [];
  if (Array.isArray(newPoints)) {
    for (let i = 0; i < newPoints.length; i++) {
      const p = _readPt2DMm(newPoints[i]);
      if (p) rawValid.push(p);
    }
  }
  if (rawValid.length < 2) {
    return { polylines: [], trimmedOverlapCount: 0, originalSegCount: 0, keptSegCount: 0 };
  }

  const dedup = [rawValid[0]];
  for (let i = 1; i < rawValid.length; i++) {
    const prev = dedup[dedup.length - 1];
    const cur = rawValid[i];
    if (Math.hypot(cur.x - prev.x, cur.y - prev.y) >= 25) {
      dedup.push(cur);
    }
  }
  if (dedup.length < 2) {
    return { polylines: [], trimmedOverlapCount: 0, originalSegCount: 0, keptSegCount: 0 };
  }

  const isClosed =
    dedup.length >= 4 &&
    Math.hypot(dedup[0].x - dedup[dedup.length - 1].x, dedup[0].y - dedup[dedup.length - 1].y) <= 25;
  if (isClosed) {
    dedup[dedup.length - 1] = { x: dedup[0].x, y: dedup[0].y };
  }

  const cleaned = [dedup[0]];
  for (let i = 1; i < dedup.length; i++) {
    const cur = dedup[i];
    while (cleaned.length >= 2) {
      if (isClosed && i === dedup.length - 1 && cleaned.length <= 3) break;
      const A = cleaned[cleaned.length - 2];
      const B = cleaned[cleaned.length - 1];
      const C = cur;
      const abx = B.x - A.x;
      const aby = B.y - A.y;
      const bcx = C.x - B.x;
      const bcy = C.y - B.y;
      const dot = abx * bcx + aby * bcy;
      const acx = C.x - A.x;
      const acy = C.y - A.y;
      const acLen = Math.hypot(acx, acy);
      const perpDist = acLen > 1e-6
        ? Math.abs(abx * acy - aby * acx) / acLen
        : Math.hypot(abx, aby);
      if (dot > 0 && perpDist <= 8) {
        cleaned.pop();
      } else {
        break;
      }
    }
    cleaned.push(cur);
  }
  if (cleaned.length < 2) {
    return { polylines: [], trimmedOverlapCount: 0, originalSegCount: 0, keptSegCount: 0 };
  }

  // 2. Thu thập các đoạn & đỉnh tường hiện có (len >= 20)
  const existSegs = _extractWallSegmentsMm(existingWallPaths, null, false);
  const existVerts = [];
  for (let i = 0; i < existSegs.length; i++) {
    const s = existSegs[i];
    existVerts.push({ x: s.ax, y: s.ay });
    existVerts.push({ x: s.bx, y: s.by });
  }

  // 3. Khóa đỉnh về đỉnh tường có sẵn (ưu tiên) hoặc hình chiếu vuông góc trên thân tường (<= tolMm)
  const snappedPts = cleaned.map((p) => {
    let bestVert = null;
    let bestVertD = tolMm + 1e-9;
    for (let i = 0; i < existVerts.length; i++) {
      const v = existVerts[i];
      const d = Math.hypot(p.x - v.x, p.y - v.y);
      if (d <= tolMm && d < bestVertD) {
        bestVertD = d;
        bestVert = v;
      }
    }
    if (bestVert) {
      return { x: bestVert.x, y: bestVert.y };
    }

    let bestProj = null;
    let bestProjD = tolMm + 1e-9;
    for (let i = 0; i < existSegs.length; i++) {
      const s = existSegs[i];
      const projS = Math.max(0, Math.min(s.len, (p.x - s.ax) * s.ux + (p.y - s.ay) * s.uy));
      const qx = s.ax + s.ux * projS;
      const qy = s.ay + s.uy * projS;
      const d = Math.hypot(p.x - qx, p.y - qy);
      if (d <= tolMm && d < bestProjD) {
        bestProjD = d;
        bestProj = { x: qx, y: qy };
      }
    }
    if (bestProj) {
      return bestProj;
    }

    return { x: p.x, y: p.y };
  });

  // 4. Lọc & cắt các đoạn chồng tuyến tính lên tường có sẵn
  const remainingSegs = [];
  let originalSegCount = 0;
  let keptSegCount = 0;
  let trimmedOverlapCount = 0;

  for (let i = 0; i < snappedPts.length - 1; i++) {
    const A = snappedPts[i];
    const B = snappedPts[i + 1];
    const dx = B.x - A.x;
    const dy = B.y - A.y;
    const segLen = Math.hypot(dx, dy);
    if (segLen < minSegMm) continue;

    originalSegCount += 1;
    const ux = dx / segLen;
    const uy = dy / segLen;
    const blocked = [];

    for (let j = 0; j < existSegs.length; j++) {
      const s = existSegs[j];
      const absDot = Math.abs(ux * s.ux + uy * s.uy);
      if (absDot < 0.998) continue;

      const distC = Math.abs((s.ax - A.x) * uy - (s.ay - A.y) * ux);
      const distD = Math.abs((s.bx - A.x) * uy - (s.by - A.y) * ux);
      if (distC > tolMm || distD > tolMm) continue;

      const tC = ((s.ax - A.x) * ux + (s.ay - A.y) * uy) / segLen;
      const tD = ((s.bx - A.x) * ux + (s.by - A.y) * uy) / segLen;
      const t0 = Math.max(0, Math.min(tC, tD));
      const t1 = Math.min(1, Math.max(tC, tD));
      if ((t1 - t0) * segLen >= 30) {
        blocked.push([t0, t1]);
      }
    }

    if (blocked.length === 0) {
      remainingSegs.push({ ax: A.x, ay: A.y, bx: B.x, by: B.y });
      keptSegCount += 1;
      continue;
    }

    blocked.sort((u, v) => u[0] - v[0]);
    const merged = [[blocked[0][0], blocked[0][1]]];
    const mergeGapT = 15 / segLen;
    for (let bi = 1; bi < blocked.length; bi++) {
      const prev = merged[merged.length - 1];
      const cur = blocked[bi];
      if (cur[0] <= prev[1] + mergeGapT) {
        if (cur[1] > prev[1]) prev[1] = cur[1];
      } else {
        merged.push([cur[0], cur[1]]);
      }
    }

    trimmedOverlapCount += merged.length;

    let cursorT = 0;
    for (let mi = 0; mi < merged.length; mi++) {
      const b0 = merged[mi][0];
      const b1 = merged[mi][1];
      if ((b0 - cursorT) * segLen >= minSegMm) {
        remainingSegs.push({
          ax: A.x + ux * (cursorT * segLen),
          ay: A.y + uy * (cursorT * segLen),
          bx: A.x + ux * (b0 * segLen),
          by: A.y + uy * (b0 * segLen)
        });
        keptSegCount += 1;
      }
      if (b1 > cursorT) cursorT = b1;
    }
    if ((1 - cursorT) * segLen >= minSegMm) {
      remainingSegs.push({
        ax: A.x + ux * (cursorT * segLen),
        ay: A.y + uy * (cursorT * segLen),
        bx: B.x,
        by: B.y
      });
      keptSegCount += 1;
    }
  }

  // 5. Nối lại các đoạn liên tiếp (khoảng cách <= 15 mm) thành mảng polyline nguyên mm
  const polylines = [];
  for (let i = 0; i < remainingSegs.length; i++) {
    const seg = remainingSegs[i];
    const aPt = { x: _roundMm(seg.ax), y: _roundMm(seg.ay) };
    const bPt = { x: _roundMm(seg.bx), y: _roundMm(seg.by) };
    if (Math.hypot(bPt.x - aPt.x, bPt.y - aPt.y) < 1) continue;
    const curPoly = polylines.length > 0 ? polylines[polylines.length - 1] : null;
    if (curPoly) {
      const prevEnd = curPoly[curPoly.length - 1];
      if (Math.hypot(prevEnd.x - aPt.x, prevEnd.y - aPt.y) <= 15) {
        curPoly.push(bPt);
        continue;
      }
    }
    polylines.push([aPt, bPt]);
  }

  if (polylines.length >= 2) {
    const firstPoly = polylines[0];
    const lastPoly = polylines[polylines.length - 1];
    const firstStart = firstPoly[0];
    const lastEnd = lastPoly[lastPoly.length - 1];
    if (Math.hypot(lastEnd.x - firstStart.x, lastEnd.y - firstStart.y) <= 15) {
      polylines[polylines.length - 1] = lastPoly.concat(firstPoly.slice(1));
      polylines.shift();
    }
  }

  return {
    polylines,
    trimmedOverlapCount,
    originalSegCount,
    keptSegCount
  };
}

// ==========================================================================
// Wave 52 — Unified Physical-Obstacle Helpers (Doors, Parked Vehicles, Chutes)
// ==========================================================================

/**
 * Kiểm tra đối tượng có phải cửa / cổng cho phép đi xuyên qua hay không.
 * Loại trừ `partition_door` (xử lý riêng bởi `getBarrierWallSegmentsWorldM`) và `window`.
 */
export function isDoorPassThroughPart(part) {
  if (!part) return false;
  const aid = String(part.assetId || '');
  const wallOpening = part.traits?.wall_opening || part.contract?.traits?.wall_opening;
  if (wallOpening === 'door') return true;
  if (part.shape === 'door' || part.shape === 'roller_door') return true;
  if (
    aid === 'FAC_HIGHSPEED_DOOR_01' ||
    aid === 'FAC_HIGH_SPEED_DOOR_01' ||
    aid === 'FAC_CLEANROOM_DOOR_01' ||
    aid === 'FAC_DOOR_STEEL_DBL_01' ||
    aid === 'FAC_DOOR_GLASS_FROST_DBL_01' ||
    aid === 'FAC_DOOR_WOOD_SIDELITE_01' ||
    aid === 'CNV_GATE_PASS_01'
  ) {
    return true;
  }
  return false;
}

/**
 * Nhận diện xe đỗ tĩnh trên mặt bằng (không được điều phối chạy động bởi `simEngine.agvs`),
 * gồm xe thuộc lớp kết cấu tĩnh (`line-struct`) hoặc ở chế độ đứng yên (`vehMode === 'idle'`).
 */
export function isStaticParkedVehiclePart(part) {
  if (!part) return false;
  const aid = String(part.assetId || '');
  if (aid.includes('ELEVATOR') || part.shape === 'elevator') return false;
  if (
    aid.startsWith('OPR_') ||
    part.shape === 'operator' ||
    part.shape === 'crowd_group' ||
    part.shape === 'multi_op_vehicle'
  ) {
    return false;
  }
  const isVeh = Boolean(
    aid.startsWith('VEH_') ||
    part.shape === 'agv' ||
    part.shape === 'forklift' ||
    part.shape === 'pallet_jack' ||
    part.shape === 'hand_dolly' ||
    part.vehMode != null ||
    part.traits?.locomotion != null ||
    part.contract?.traits?.locomotion != null
  );
  return isVeh && (part.lineId === 'line-struct' || part.vehMode === 'idle');
}

function _getDoorOpeningSpecM(part) {
  const aid = String(part.assetId || '');
  const isHighSpeed = aid === 'FAC_HIGHSPEED_DOOR_01' || aid === 'FAC_HIGH_SPEED_DOOR_01';
  const isDoubleDoor = aid === 'FAC_DOOR_STEEL_DBL_01' || aid === 'FAC_DOOR_GLASS_FROST_DBL_01';
  const isSideliteDoor = aid === 'FAC_DOOR_WOOD_SIDELITE_01';
  const isFacDoor = aid.startsWith('FAC_DOOR_');
  const phDims = part.contract?.placeholder?.dimensions_m || part.placeholder?.dimensions_m;
  const defL = isHighSpeed
    ? 3180
    : part.shape === 'roller_door'
      ? 3000
      : isDoubleDoor
        ? 1800
        : isSideliteDoor
          ? 1400
          : (aid === 'FAC_CLEANROOM_DOOR_01' || isFacDoor)
            ? 1200
            : 950;
  const defW = isHighSpeed ? 465 : 240;
  const defH = isHighSpeed ? 3400 : (isFacDoor ? 2200 : 2150);
  const phLmm = Array.isArray(phDims) && Number(phDims[0]) > 0 ? Number(phDims[0]) * 1000 : 0;
  const phHmm = Array.isArray(phDims) && Number(phDims[1]) > 0 ? Number(phDims[1]) * 1000 : 0;
  const phWmm = Array.isArray(phDims) && Number(phDims[2]) > 0 ? Number(phDims[2]) * 1000 : 0;
  const lM = Math.max(0.2, (Number(part.l) || phLmm || defL) * 0.001);
  const wM = Math.max(0.1, (Number(part.w) || phWmm || defW) * 0.001);
  const rad = degToRad(Number(part.rotDeg) || 0);
  const cosR = Math.cos(rad);
  const sinR = Math.sin(rad);
  const useLocalX = lM >= wM;
  const spanM = useLocalX ? lM : wM;
  const thkM = useLocalX ? wM : lM;
  const openAxisX = useLocalX ? cosR : -sinR;
  const openAxisZ = useLocalX ? sinR : cosR;
  const openHalfM = Math.max(0.42, spanM * 0.5 - 0.05);
  const hM = Math.max(1.8, (Number(part.h) || phHmm || defH) * 0.001);
  return {
    cx: (Number(part.x) || 0) * 0.001,
    cz: (Number(part.y) || 0) * 0.001,
    openAxisX,
    openAxisZ,
    openHalfM,
    thkHalfM: thkM * 0.5,
    hM
  };
}

/**
 * Tách bỏ các khoảng thông thủy cửa đi / cửa cuốn khỏi danh sách đoạn tường thế giới (đơn vị: mét).
 * Hỗ trợ đồng thời hai định dạng đoạn `{ ax, az, bx, bz, ... }` và `{ x1, z1, x2, z2, ... }`,
 * bảo toàn toàn bộ metadata và không cắt các đoạn tay vịn cầu thang / lan can / vách ngăn.
 */
export function subtractDoorOpeningsFromWallSegments(wallSegments, parts, levelId, lvElevMm = 0) {
  if (!Array.isArray(wallSegments) || wallSegments.length === 0) return [];
  const targetLv = levelId || 'lv-1';
  const baseElevMm = Number(lvElevMm) || 0;
  const doors = [];

  for (const p of parts || []) {
    if (!p || p.id === '__ghost__') continue;
    if ((p.levelId || 'lv-1') !== targetLv) continue;
    if (!isDoorPassThroughPart(p)) continue;
    if (String(p.assetId || '') === 'CNV_GATE_PASS_01') continue;
    if ((Number(p.z) || 0) >= 500) continue;
    const spec = _getDoorOpeningSpecM(p);
    const minY = (baseElevMm + (Number(p.z) || 0)) * 0.001;
    doors.push({
      ...spec,
      minY,
      maxY: minY + spec.hM
    });
  }

  if (doors.length === 0) {
    return wallSegments.slice();
  }

  const out = [];
  for (let si = 0; si < wallSegments.length; si++) {
    const seg = wallSegments[si];
    if (!seg) continue;
    if (seg.isStairRail === true || Boolean(seg.partId)) {
      out.push(seg);
      continue;
    }

    const useAX = seg.ax !== undefined;
    const ax = Number(useAX ? seg.ax : seg.x1);
    const az = Number(useAX ? seg.az : seg.z1);
    const bx = Number(useAX ? seg.bx : seg.x2);
    const bz = Number(useAX ? seg.bz : seg.z2);
    if (!Number.isFinite(ax) || !Number.isFinite(az) || !Number.isFinite(bx) || !Number.isFinite(bz)) {
      out.push(seg);
      continue;
    }

    const dx = bx - ax;
    const dz = bz - az;
    const len = Math.hypot(dx, dz);
    if (len <= 0.05) {
      out.push(seg);
      continue;
    }

    const ux = dx / len;
    const uz = dz / len;
    const maxPerp = Math.max(0.55, (Number(seg.halfThk ?? seg.r) || 0.15) + 0.35);
    const hasVertBounds =
      seg.minY !== undefined &&
      seg.maxY !== undefined &&
      Number.isFinite(Number(seg.minY)) &&
      Number.isFinite(Number(seg.maxY));
    const segMinY = hasVertBounds ? Number(seg.minY) : -Infinity;
    const segMaxY = hasVertBounds ? Number(seg.maxY) : Infinity;

    const cuts = [];
    for (let di = 0; di < doors.length; di++) {
      const d = doors[di];
      if (hasVertBounds && (segMaxY <= d.minY + 0.05 || segMinY >= d.maxY - 0.05)) continue;
      const relX = d.cx - ax;
      const relZ = d.cz - az;
      const projS = relX * ux + relZ * uz;
      const perpDist = Math.abs(relX * (-uz) + relZ * ux);
      if (perpDist > maxPerp) continue;

      const align = Math.abs(d.openAxisX * ux + d.openAxisZ * uz);
      if (align < 0.5 && perpDist > 0.12) continue;

      const t0 = Math.max(0, (projS - d.openHalfM) / len);
      const t1 = Math.min(1, (projS + d.openHalfM) / len);
      if (t1 - t0 > 1e-4) {
        cuts.push([t0, t1]);
      }
    }

    if (cuts.length === 0) {
      out.push(seg);
      continue;
    }

    cuts.sort((a, b) => a[0] - b[0]);
    const merged = [[cuts[0][0], cuts[0][1]]];
    for (let ci = 1; ci < cuts.length; ci++) {
      const prev = merged[merged.length - 1];
      const cur = cuts[ci];
      if (cur[0] <= prev[1] + 1e-6) {
        if (cur[1] > prev[1]) prev[1] = cur[1];
      } else {
        merged.push([cur[0], cur[1]]);
      }
    }

    const emitSub = (sT, eT) => {
      if ((eT - sT) * len < 0.05) return;
      const nax = ax + dx * sT;
      const naz = az + dz * sT;
      const nbx = ax + dx * eT;
      const nbz = az + dz * eT;
      if (useAX) {
        out.push({ ...seg, ax: nax, az: naz, bx: nbx, bz: nbz });
      } else {
        out.push({ ...seg, x1: nax, z1: naz, x2: nbx, z2: nbz });
      }
    };

    let cursor = 0;
    for (let mi = 0; mi < merged.length; mi++) {
      emitSub(cursor, merged[mi][0]);
      if (merged[mi][1] > cursor) cursor = merged[mi][1];
    }
    emitSub(cursor, 1);
  }

  return out;
}

/**
 * Chiếu các ô mở gắn tường (cửa sổ, cửa đi, cửa cuốn, cửa phòng sạch) thuộc `levelId`
 * lên đoạn tường `segA -> segB` trong hệ tọa độ mặt bằng milimet (mm).
 * Trả về danh sách vùng khoét `{ s0, s1, y0, y1, kind, partId }` đã sắp xếp theo `s0`.
 */
export function computeWallSegmentCutoutsMm(segA, segB, wallThkMm, wallHMm, parts, levelId = 'lv-1') {
  if (!segA || !segB) return [];
  const segAx = Number(Array.isArray(segA) ? segA[0] : segA.x);
  const segAy = Number(Array.isArray(segA) ? segA[1] : segA.y);
  const segBx = Number(Array.isArray(segB) ? segB[0] : segB.x);
  const segBy = Number(Array.isArray(segB) ? segB[1] : segB.y);
  if (
    !Number.isFinite(segAx) ||
    !Number.isFinite(segAy) ||
    !Number.isFinite(segBx) ||
    !Number.isFinite(segBy)
  ) {
    return [];
  }

  const wallH = Number(wallHMm);
  const dx = segBx - segAx;
  const dy = segBy - segAy;
  const lenMm = Math.hypot(dx, dy);
  if (!Number.isFinite(wallH) || lenMm < 40 || wallH < 100) return [];
  if (!Array.isArray(parts) || parts.length === 0) return [];

  const targetLv = levelId || 'lv-1';
  const ux = dx / lenMm;
  const uy = dy / lenMm;
  const thkHalfMm = (Number(wallThkMm) || 220) * 0.5;
  const cutouts = [];

  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (!p || p.id === '__ghost__') continue;
    if ((p.levelId || 'lv-1') !== targetLv) continue;

    const aid = String(p.assetId || '');
    const wallOpening = p.traits?.wall_opening || p.contract?.traits?.wall_opening;
    const isWindow =
      p.shape === 'window' ||
      aid === 'FAC_WINDOW_ALU_DARK_01' ||
      wallOpening === 'window';
    const isWallDoor =
      !isWindow &&
      (p.shape === 'door' ||
        p.shape === 'roller_door' ||
        aid === 'FAC_HIGHSPEED_DOOR_01' ||
        aid === 'FAC_HIGH_SPEED_DOOR_01' ||
        aid === 'FAC_CLEANROOM_DOOR_01' ||
        aid === 'FAC_DOOR_STEEL_DBL_01' ||
        aid === 'FAC_DOOR_GLASS_FROST_DBL_01' ||
        aid === 'FAC_DOOR_WOOD_SIDELITE_01' ||
        wallOpening === 'door') &&
      (Number(p.z) || 0) < 500;
    if (!isWindow && !isWallDoor) continue;

    const partL = Number(p.l) || (isWindow ? 1600 : 1000);
    const partW = Number(p.w) || 220;
    const useLocalX = partL >= partW;
    const openSpanMm = useLocalX ? partL : partW;
    const openThkMm = useLocalX ? partW : partL;

    const relX = (Number(p.x) || 0) - segAx;
    const relY = (Number(p.y) || 0) - segAy;
    const projS = relX * ux + relY * uy;
    const perpDist = Math.abs(relX * -uy + relY * ux);
    const maxPerp = Math.max(260, thkHalfMm + Math.max(openThkMm, 220) * 0.5 + 80);
    if (perpDist > maxPerp) continue;

    const rotRad = ((Number(p.rotDeg) || 0) * Math.PI) / 180;
    const cosR = Math.cos(rotRad);
    const sinR = Math.sin(rotRad);
    const ax = useLocalX ? cosR : -sinR;
    const ay = useLocalX ? sinR : cosR;
    if (Math.abs(ax * ux + ay * uy) < 0.72) continue;

    const halfOpen = Math.max(60, openSpanMm * 0.5 - 12);
    const s0 = Math.max(0, projS - halfOpen);
    const s1 = Math.min(lenMm, projS + halfOpen);
    if (s1 - s0 < 80) continue;

    let y0;
    let y1;
    if (isWindow) {
      const rawY0 = Math.max(0, Number(p.z) || 0);
      const rawY1 = Math.min(wallH, rawY0 + Math.max(120, Number(p.h) || 1200));
      y0 = rawY0 <= 18 ? 0 : Math.min(rawY1, rawY0 + 12);
      y1 = rawY1 >= wallH - 18 ? wallH : Math.max(y0, rawY1 - 12);
    } else {
      const rawY0 = Math.max(0, Number(p.z) || 0);
      const rawY1 = Math.min(wallH, rawY0 + Math.max(400, Number(p.h) || 2150));
      y0 = rawY0 <= 20 ? 0 : rawY0;
      y1 = rawY1 >= wallH - 18 ? wallH : Math.max(y0, rawY1 - 12);
    }

    if (y1 - y0 < 80) continue;

    cutouts.push({
      s0,
      s1,
      y0,
      y1,
      kind: isWindow ? 'window' : 'door',
      partId: p.id
    });
  }

  cutouts.sort((a, b) => a.s0 - b.s0 || a.y0 - b.y0);
  return cutouts;
}

/**
 * Phép trừ hình chữ nhật 2D theo dải đứng (mm) để tách thân tường đặc còn lại sau khi khoét các ô mở `cutouts`.
 * Hợp nhất các khối chữ nhật kề ngang có cùng biên cao độ `[y0, y1]` (sai số <= 1 mm) để tối thiểu hóa số khối hình học.
 */
export function computeSolidWallRectsMm(segLenMm, wallHMm, cutouts = []) {
  const len = Number(segLenMm);
  const wallH = Number(wallHMm);
  if (!Number.isFinite(len) || !Number.isFinite(wallH) || len <= 10 || wallH <= 10) {
    return [];
  }
  if (!Array.isArray(cutouts) || cutouts.length === 0) {
    return [{ x0: 0, x1: len, y0: 0, y1: wallH, hasBottom: true, hasTop: true }];
  }

  const validCutouts = [];
  const rawXs = [0, len];
  for (let i = 0; i < cutouts.length; i++) {
    const c = cutouts[i];
    if (!c) continue;
    const s0 = Math.max(0, Math.min(len, Number(c.s0)));
    const s1 = Math.max(0, Math.min(len, Number(c.s1)));
    const y0 = Math.max(0, Math.min(wallH, Number(c.y0)));
    const y1 = Math.max(0, Math.min(wallH, Number(c.y1)));
    if (!Number.isFinite(s0) || !Number.isFinite(s1) || !Number.isFinite(y0) || !Number.isFinite(y1)) {
      continue;
    }
    if (s1 <= s0 || y1 <= y0) continue;
    validCutouts.push({ s0, s1, y0, y1 });
    rawXs.push(s0, s1);
  }

  if (validCutouts.length === 0) {
    return [{ x0: 0, x1: len, y0: 0, y1: wallH, hasBottom: true, hasTop: true }];
  }

  rawXs.sort((a, b) => a - b);
  const xs = [rawXs[0]];
  for (let i = 1; i < rawXs.length; i++) {
    const v = rawXs[i];
    if (v - xs[xs.length - 1] > 2) {
      xs.push(v);
    }
  }
  if (len - xs[xs.length - 1] <= 2) {
    xs[xs.length - 1] = len;
  } else {
    xs.push(len);
  }

  const stripRects = [];
  for (let i = 0; i < xs.length - 1; i++) {
    const xa = xs[i];
    const xb = xs[i + 1];
    if (xb - xa < 10) continue;

    const midX = (xa + xb) * 0.5;
    const yCuts = [];
    for (let ci = 0; ci < validCutouts.length; ci++) {
      const c = validCutouts[ci];
      if (c.s0 <= midX && c.s1 >= midX) {
        yCuts.push([c.y0, c.y1]);
      }
    }

    if (yCuts.length === 0) {
      if (wallH >= 15) {
        stripRects.push({
          x0: xa,
          x1: xb,
          y0: 0,
          y1: wallH,
          hasBottom: true,
          hasTop: true
        });
      }
      continue;
    }

    yCuts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const mergedY = [[yCuts[0][0], yCuts[0][1]]];
    for (let yi = 1; yi < yCuts.length; yi++) {
      const prev = mergedY[mergedY.length - 1];
      const cur = yCuts[yi];
      if (cur[0] <= prev[1] + 1e-6) {
        if (cur[1] > prev[1]) prev[1] = cur[1];
      } else {
        mergedY.push([cur[0], cur[1]]);
      }
    }

    let cursorY = 0;
    for (let mi = 0; mi < mergedY.length; mi++) {
      const cutY0 = mergedY[mi][0];
      const cutY1 = mergedY[mi][1];
      if (cutY0 - cursorY >= 15) {
        stripRects.push({
          x0: xa,
          x1: xb,
          y0: cursorY,
          y1: cutY0,
          hasBottom: cursorY <= 2,
          hasTop: cutY0 >= wallH - 2
        });
      }
      if (cutY1 > cursorY) cursorY = cutY1;
    }
    if (wallH - cursorY >= 15) {
      stripRects.push({
        x0: xa,
        x1: xb,
        y0: cursorY,
        y1: wallH,
        hasBottom: cursorY <= 2,
        hasTop: true
      });
    }
  }

  const coalesced = [];
  for (let i = 0; i < stripRects.length; i++) {
    const r = stripRects[i];
    let merged = false;
    for (let j = coalesced.length - 1; j >= 0; j--) {
      const prev = coalesced[j];
      if (
        Math.abs(prev.x1 - r.x0) <= 1 &&
        Math.abs(prev.y0 - r.y0) <= 1 &&
        Math.abs(prev.y1 - r.y1) <= 1
      ) {
        prev.x1 = r.x1;
        prev.hasBottom = prev.hasBottom || r.hasBottom;
        prev.hasTop = prev.hasTop || r.hasTop;
        merged = true;
        break;
      }
    }
    if (!merged) {
      coalesced.push(r);
    }
  }

  return coalesced;
}

/**
 * Trích xuất các hộp OBB va chạm ở cao độ sàn (đơn vị: mét) cho ống trượt rác (`trash_chute`)
 * trên toàn bộ 11 kiểu dáng (C1–C7, O1–O4) và đa tuyến tùy biến `chutePath`.
 * Chỉ phát sinh vật cản với các đoạn ống / phễu / thùng đón giao khoảng `[lvElevM + 0.05, lvElevM + clearanceHeightM]`.
 */
export function getTrashChuteFloorFootprintBoxesM(part, lvElevMm = 0, clearanceHeightM = 1.90, levels = null) {
  if (!part || !isTrashChutePart(part)) return [];
  const lvElevM = (Number(lvElevMm) || 0) * 0.001;
  const clearH = Math.max(0.2, Number(clearanceHeightM) || 1.90);
  const yLow = lvElevM + 0.05;
  const yHigh = lvElevM + clearH;

  const levelsArr = Array.isArray(levels) ? levels : [];
  const span = resolveTrashChuteSpan(part, levelsArr);
  const baseElevM = (Number(span.baseElevMm) || 0) * 0.001;
  const totalH = Math.max(1.2, (Number(span.totalSpanMm) || Number(part.h) || 3600) * 0.001);
  const style = part.chuteStyle || 'inclined_tube';
  const L = Math.max(0.7, (Number(part.l) || 1400) * 0.001);
  const W = Math.max(0.7, (Number(part.w) || 1200) * 0.001);
  const hasCatchBin = part.hasCatchBin !== false;
  const defaultDiamMm = style === 'outdoor_canopy' ? 700 : (style === 'outdoor_box' ? 650 : 600);
  const diamM = Math.max(0.35, Math.min(1.20, (Number(part.chuteDiameterMm) || defaultDiamMm) * 0.001));
  const dischargePlanRad = degToRad(Number(part.dischargeDirDeg) || 0);
  const partRotRad = degToRad(Number(part.rotDeg) || 0);
  const partCos = Math.cos(partRotRad);
  const partSin = Math.sin(partRotRad);
  const partId = part.id || 'chute';

  const localToWorldM = (lxM, lzM) => {
    const wMm = partLocalToWorld2D(part, lxM * 1000, lzM * 1000);
    return { x: wMm.x * 0.001, z: wMm.y * 0.001 };
  };

  const boxes = [];

  const pushClippedSegmentBox = (id, aLocalM, bLocalM, halfW, halfThickY = halfW) => {
    const ay = baseElevM + aLocalM.y;
    const by = baseElevM + bLocalM.y;
    const rY = Math.max(0.05, Number(halfThickY) || halfW);
    const segMinY = Math.min(ay, by) - rY;
    const segMaxY = Math.max(ay, by) + rY;
    if (!(segMinY < yHigh && segMaxY > yLow)) return;

    const yMinAllowed = yLow - rY;
    const yMaxAllowed = yHigh + rY;
    let t0 = 0;
    let t1 = 1;
    const dy = by - ay;
    if (Math.abs(dy) > 1e-5) {
      const ta = (yMinAllowed - ay) / dy;
      const tb = (yMaxAllowed - ay) / dy;
      t0 = Math.max(0, Math.min(ta, tb));
      t1 = Math.min(1, Math.max(ta, tb));
      if (t1 < t0) return;
    }

    const q0Lx = aLocalM.x + (bLocalM.x - aLocalM.x) * t0;
    const q0Lz = aLocalM.z + (bLocalM.z - aLocalM.z) * t0;
    const q0Y = ay + dy * t0;
    const q1Lx = aLocalM.x + (bLocalM.x - aLocalM.x) * t1;
    const q1Lz = aLocalM.z + (bLocalM.z - aLocalM.z) * t1;
    const q1Y = ay + dy * t1;

    const w0 = localToWorldM(q0Lx, q0Lz);
    const w1 = localToWorldM(q1Lx, q1Lz);
    const hdx = w1.x - w0.x;
    const hdz = w1.z - w0.z;
    const hlen = Math.hypot(hdx, hdz);
    const rW = Math.max(0.16, Number(halfW) || 0.30);

    let ux = partCos;
    let uz = partSin;
    let hl = rW;
    let hw = rW;
    if (hlen > 1e-4) {
      ux = hdx / hlen;
      uz = hdz / hlen;
      hl = hlen * 0.5 + rW;
      hw = rW;
    }
    const minY = Math.min(q0Y, q1Y) - rY;
    const maxY = Math.max(q0Y, q1Y) + rY;
    if (!(minY < yHigh && maxY > yLow)) return;

    boxes.push({
      id,
      partId,
      cx: (w0.x + w1.x) * 0.5,
      cz: (w0.z + w1.z) * 0.5,
      ux,
      uz,
      vx: -uz,
      vz: ux,
      hl,
      hw,
      minY,
      maxY
    });
  };

  const pushLocalBinBox = (id, anchorLxM, anchorLzM, offX, offZ, localYawRad, binL, binW, binH, minYOffM = 0) => {
    const minY = baseElevM + minYOffM;
    const maxY = minY + Math.max(0.35, binH);
    if (!(minY < yHigh && maxY > yLow)) return;
    const cL = Math.cos(localYawRad);
    const sL = Math.sin(localYawRad);
    const lxM = anchorLxM + offX * cL - offZ * sL;
    const lzM = anchorLzM + offX * sL + offZ * cL;
    const wPos = localToWorldM(lxM, lzM);
    const totalRad = partRotRad + localYawRad;
    const ux = Math.cos(totalRad);
    const uz = Math.sin(totalRad);
    boxes.push({
      id,
      partId,
      cx: wPos.x,
      cz: wPos.z,
      ux,
      uz,
      vx: -uz,
      vz: ux,
      hl: Math.max(0.20, binL * 0.5),
      hw: Math.max(0.20, binW * 0.5),
      minY,
      maxY
    });
  };

  const hasCustomPath = Array.isArray(part.chutePath) && part.chutePath.length >= 2;
  if (hasCustomPath) {
    const ptsM = part.chutePath
      .filter(pt => pt && typeof pt === 'object' && !Array.isArray(pt))
      .map(pt => ({
        x: (Number(pt.dx ?? pt.x) || 0) * 0.001,
        z: (Number(pt.dy ?? pt.y) || 0) * 0.001,
        y: Math.max(0.28, (Number(pt.dz ?? pt.z) || 0) * 0.001)
      }));
    if (ptsM.length >= 2) {
      const halfTube = diamM * 0.5;
      for (let i = 0; i < ptsM.length - 1; i++) {
        pushClippedSegmentBox(`chute:${partId}:seg${i}`, ptsM[i], ptsM[i + 1], halfTube, halfTube);
      }
      if (hasCatchBin) {
        const pLast = ptsM[ptsM.length - 1];
        const pPrev = ptsM[ptsM.length - 2];
        const endPlanRad = Math.hypot(pLast.x - pPrev.x, pLast.z - pPrev.z) > 1e-4
          ? Math.atan2(pLast.z - pPrev.z, pLast.x - pPrev.x)
          : 0;
        const withCanopy = style !== 'outdoor_box';
        const binL = withCanopy ? 1.98 : 1.46;
        const binW = withCanopy ? 1.56 : 1.06;
        const binH = withCanopy ? 1.78 : 0.98;
        pushLocalBinBox(`chute:${partId}:bin`, pLast.x, pLast.z, 0.12, 0, endPlanRad + dischargePlanRad, binL, binW, binH);
      }
      return boxes;
    }
  }

  if (style === 'outdoor_round') {
    const topX = -L * 0.38;
    const botX = L * 0.24;
    const topY = totalH + 0.62;
    const botY = hasCatchBin ? 1.18 : 0.56;
    pushClippedSegmentBox(`chute:${partId}:seg0`, { x: topX, z: 0, y: topY }, { x: botX, z: 0, y: botY }, diamM * 0.5);
    if (hasCatchBin) {
      pushLocalBinBox(`chute:${partId}:bin`, botX, 0, 0.10, 0, dischargePlanRad, 1.98, 1.56, 1.78);
    }
  } else if (style === 'outdoor_box') {
    const topX = -L * 0.36;
    const botX = L * 0.26;
    const topY = totalH + 0.56;
    const botY = hasCatchBin ? 1.12 : 0.54;
    pushClippedSegmentBox(`chute:${partId}:seg0`, { x: topX, z: 0, y: topY }, { x: botX, z: 0, y: botY }, diamM * 0.5);
    if (hasCatchBin) {
      pushLocalBinBox(`chute:${partId}:bin`, botX, 0, 0.14, 0, dischargePlanRad, 1.46, 1.06, 0.98);
    }
  } else if (style === 'outdoor_canopy') {
    const topX = -L * 0.38;
    const botX = L * 0.26;
    const topY = totalH + 0.44;
    const botY = hasCatchBin ? 1.04 : 0.46;
    const tw = Math.max(0.55, diamM);
    pushClippedSegmentBox(`chute:${partId}:seg0`, { x: topX, z: 0, y: topY }, { x: botX, z: 0, y: botY }, tw * 0.5, tw * 0.45);
    if (hasCatchBin) {
      pushLocalBinBox(`chute:${partId}:bin`, botX, 0, 0.24, 0, dischargePlanRad, 1.36, 1.00, 0.95);
    }
  } else if (style === 'outdoor_facade') {
    const pipeZ = 0.24;
    const topX = -L * 0.36;
    const botX = L * 0.30;
    const topY = totalH + 0.68;
    const botY = hasCatchBin ? 1.16 : 0.54;
    pushClippedSegmentBox(`chute:${partId}:seg0`, { x: topX, z: pipeZ, y: topY }, { x: botX, z: pipeZ, y: botY }, diamM * 0.5);
    if (hasCatchBin) {
      pushLocalBinBox(`chute:${partId}:bin`, botX, pipeZ, 0.08, 0.12, dischargePlanRad, 1.98, 1.56, 1.78);
    }
  } else if (style === 'inclined_tube') {
    const topX = -L * 0.28;
    const botX = L * 0.24;
    const topY = totalH - 0.10;
    const botY = hasCatchBin ? 0.96 : 0.42;
    const tubeD = part.chuteDiameterMm ? diamM : Math.min(0.58, Math.max(0.42, W * 0.46));
    pushClippedSegmentBox(`chute:${partId}:seg0`, { x: topX, z: 0, y: topY }, { x: botX, z: 0, y: botY }, tubeD * 0.5);
    const hopS = Math.max(0.72, tubeD + 0.28);
    pushLocalBinBox(`chute:${partId}:intake`, topX, 0, 0, 0, 0, hopS + 0.14, hopS + 0.14, 0.85, totalH);
    if (hasCatchBin) {
      pushLocalBinBox(`chute:${partId}:bin`, botX + 0.14, 0, 0, 0, dischargePlanRad, 0.96, 0.76, 0.86);
    }
  } else if (style === 'open_u_trough') {
    const topX = -L * 0.30;
    const botX = L * 0.22;
    const topY = totalH + 0.04;
    const botY = hasCatchBin ? 1.02 : 0.40;
    const troughW = part.chuteDiameterMm ? diamM : Math.min(0.86, Math.max(0.56, W * 0.58));
    pushClippedSegmentBox(`chute:${partId}:seg0`, { x: topX, z: 0, y: topY }, { x: botX, z: 0, y: botY }, troughW * 0.5, 0.26);
    pushLocalBinBox(`chute:${partId}:intake`, topX - 0.16, 0, 0, 0, 0, 0.96, Math.min(W, troughW + 0.36), 0.96, totalH);
    if (hasCatchBin) {
      pushLocalBinBox(`chute:${partId}:bin`, botX + 0.42, 0, 0, 0, dischargePlanRad, 1.02, 0.88, 0.98);
    }
  } else if (style === 'vertical_duct') {
    const ductW = part.chuteDiameterMm ? diamM : Math.min(0.66, Math.max(0.44, Math.min(L, W) * 0.52));
    const shaftBotY = hasCatchBin ? 1.12 : 0.62;
    pushClippedSegmentBox(`chute:${partId}:seg0`, { x: 0, z: 0, y: totalH + 1.18 }, { x: 0, z: 0, y: shaftBotY }, ductW * 0.5);
    if (hasCatchBin) {
      pushLocalBinBox(`chute:${partId}:bin`, 0, 0, 0.36, 0, dischargePlanRad, 0.82, 0.74, 0.78);
    }
  } else if (style === 'spiral_chute') {
    const outerR = part.chuteDiameterMm
      ? Math.max(0.55, Math.min(1.18, 0.22 + diamM))
      : Math.min(0.86, Math.max(0.58, Math.min(L, W) * 0.43));
    const midR = (0.12 + outerR) * 0.5;
    const botY = hasCatchBin ? 0.96 : 0.35;
    pushClippedSegmentBox(`chute:${partId}:seg0`, { x: 0, z: 0, y: totalH + 0.96 }, { x: 0, z: 0, y: botY }, outerR, 0.15);
    if (hasCatchBin) {
      pushLocalBinBox(`chute:${partId}:bin`, 0, 0, midR + 0.16, 0.36, dischargePlanRad, 0.86, 0.72, 0.86);
    }
  } else if (style === 'modular_hdpe') {
    const topD = part.chuteDiameterMm ? diamM : Math.min(0.68, Math.max(0.48, Math.min(L, W) * 0.46));
    const segBotY = hasCatchBin ? 0.92 : 0.32;
    pushClippedSegmentBox(`chute:${partId}:seg0`, { x: 0, z: 0, y: totalH + 1.00 }, { x: 0, z: 0, y: segBotY }, topD * 0.5);
    if (hasCatchBin) {
      pushLocalBinBox(`chute:${partId}:bin`, 0, 0, 0, 0, dischargePlanRad, 1.12, 0.84, 0.90);
    }
  } else if (style === 'dual_sorted') {
    const ductW = part.chuteDiameterMm
      ? Math.max(0.30, Math.min(0.64, diamM * 0.72))
      : Math.min(0.48, Math.max(0.36, Math.min(0.46, Math.max(0.32, L * 0.24)) * 1.15));
    const sepX = Math.max(ductW * 0.62, Math.min(0.66, L * 0.24));
    const shaftBotY = hasCatchBin ? 0.92 : 0.38;
    pushClippedSegmentBox(`chute:${partId}:seg0`, { x: -sepX, z: 0, y: totalH + 1.12 }, { x: -sepX, z: 0, y: shaftBotY }, ductW * 0.5);
    pushClippedSegmentBox(`chute:${partId}:seg1`, { x: sepX, z: 0, y: totalH + 1.12 }, { x: sepX, z: 0, y: shaftBotY }, ductW * 0.5);
    if (hasCatchBin) {
      pushLocalBinBox(`chute:${partId}:bin0`, -sepX, 0, 0, 0, dischargePlanRad, 0.68, 0.66, 0.82);
      pushLocalBinBox(`chute:${partId}:bin1`, sepX, 0, 0, 0, dischargePlanRad, 0.68, 0.66, 0.82);
    }
  } else {
    // exterior_wall (C7) & fallback
    const ductW = part.chuteDiameterMm ? diamM : Math.min(0.62, Math.max(0.46, Math.min(L, W) * 0.48));
    const shaftZ = 0.22;
    const shaftBotY = hasCatchBin ? 1.08 : 0.48;
    pushClippedSegmentBox(`chute:${partId}:seg0`, { x: 0, z: shaftZ, y: totalH + 1.32 }, { x: 0, z: shaftZ, y: shaftBotY }, ductW * 0.5);
    if (hasCatchBin) {
      pushLocalBinBox(`chute:${partId}:bin`, 0, shaftZ, 0, 0.36, dischargePlanRad, 1.08, 0.86, 0.90);
    }
  }

  return boxes;
}
