// ==========================================================================
// Smart Operator Placement & Duplication Engine (Wave 18)
// 1. Nhân bản OP thông minh: tự tìm vị trí xuôi dòng băng tải (chỗ trống tiếp theo)
//    và tăng mã trạm +1 từ OP gốc (A3 -> A4, không bao giờ quay lại A1).
// 2. Rải hàng loạt Nhiều OP (OPR_BATCH_MULTI_01): chọn điểm bắt đầu trên băng tải,
//    hệ thống tự chia đều N công nhân dọc chuỗi băng tải, quay mặt vào chuyền,
//    đánh số tiếp nối +1 và thừa hưởng Takt Time theo UPH của chuyền.
// ==========================================================================

import {
  buildLineZonesIndex,
  computeTaktSecFromUph,
  normalizeLabelKey
} from '../core/assetContract.js';
import { degToRad, worldToPartLocal2D, partLocalToWorld2D } from '../core/snap.js';

export function isOpLikePart(p) {
  return Boolean(p && (p.shape === 'operator' || String(p.assetId || '').startsWith('OPR_') || p.traits?.operator));
}

export function isFlowConveyorForOp(p) {
  if (!p || p.lineId === 'line-struct') return false;
  const aid = String(p.assetId || '');
  if (aid === 'CNV_JIG_RETURN_01' || aid === 'CNV_JIG_RETURN_HORIZ_01' || aid === 'CNV_JIG_XFER_CROSS_01' || aid === 'JIG_LIFTER_01') {
    return false;
  }
  if (p.deckPos === 'lower') return false;
  if (aid.includes('CURVE')) return false;
  return Boolean(aid.startsWith('CNV_') || p.shape === 'conveyor' || p.moduleId === 'belt_conveyor_1m');
}

function normAngleDeg(deg) {
  return ((Math.round(Number(deg) || 0) % 360) + 360) % 360;
}

function parseCodeParts(rawCode, fallbackPrefix = 'A') {
  const s = String(rawCode || '').trim();
  const m = s.match(/^([A-Za-zÀ-ỹ_-]+?)(\d+)$/);
  if (m) {
    return { prefix: m[1].toUpperCase(), num: parseInt(m[2], 10) };
  }
  const letters = s.match(/^([A-Za-zÀ-ỹ_-]+)$/);
  if (letters) {
    return { prefix: letters[1].toUpperCase(), num: null };
  }
  return { prefix: String(fallbackPrefix || 'A').toUpperCase(), num: null };
}

/**
 * Sinh mã trạm +1 kế tiếp từ OP gốc (VD: A3 -> A4, T1 -> T2, OP5 -> OP6).
 * Tuyệt đối KHÔNG nhảy ngược về A1 nếu các số nhỏ hơn bị trống.
 */
export function nextSequentialOpCode(sourceOp, existingParts = [], floorMarkings = [], targetPoint = null, fallbackPrefix = 'A') {
  const rolePrefixMap = { input: 'IN', station: 'A', test: 'T', output: 'OUT', packing: 'PK' };
  const defPref = rolePrefixMap[sourceOp?.opRole || 'station'] || fallbackPrefix || 'A';
  const parsed = parseCodeParts(sourceOp?.stationCode || '', defPref);
  const pref = parsed.prefix || defPref;

  const lineIdx = buildLineZonesIndex(floorMarkings || [], existingParts || []);
  const probe = targetPoint || sourceOp;
  const targetLvId = probe?.levelId || sourceOp?.levelId || 'lv-1';
  const targetLineKey = probe
    ? (lineIdx.resolvePointLine(probe.x, probe.y, targetLvId, 120)?.lineKey || '')
    : '';

  const used = new Set();
  let maxInLine = 0;
  for (const p of existingParts || []) {
    if (!isOpLikePart(p) || !p.stationCode) continue;
    if (!targetLineKey && (p.levelId || 'lv-1') !== targetLvId) continue;
    const pLk = lineIdx.resolvePartLine(p, 120)?.lineKey || '';
    if (pLk !== targetLineKey) continue;
    const norm = normalizeLabelKey(p.stationCode);
    used.add(norm);
    const pm = parseCodeParts(p.stationCode, pref);
    if (pm.prefix === pref && pm.num !== null && pm.num > maxInLine) {
      maxInLine = pm.num;
    }
  }

  let candidateNum;
  if (parsed.num !== null) {
    candidateNum = parsed.num + 1;
  } else {
    candidateNum = Math.max(1, maxInLine + 1);
  }
  while (used.has(normalizeLabelKey(`${pref}${candidateNum}`))) {
    candidateNum += 1;
  }
  return `${pref}${candidateNum}`;
}

/**
 * Cấp phát liên tiếp `count` mã trạm nối tiếp số lớn nhất hiện có trong chuyền (prevMax + 1 .. prevMax + count).
 */
export function allocateBatchOpCodes(role = 'station', count = 1, existingParts = [], floorMarkings = [], targetPoint = null) {
  const rolePrefixMap = { input: 'IN', station: 'A', test: 'T', output: 'OUT', packing: 'PK' };
  const pref = rolePrefixMap[role] || 'A';
  const lineIdx = buildLineZonesIndex(floorMarkings || [], existingParts || []);
  const targetLvId = targetPoint?.levelId || 'lv-1';
  const targetLineKey = targetPoint
    ? (lineIdx.resolvePointLine(targetPoint.x, targetPoint.y, targetLvId, 120)?.lineKey || '')
    : '';

  const used = new Set();
  let maxNum = 0;
  for (const p of existingParts || []) {
    if (!isOpLikePart(p) || !p.stationCode) continue;
    if (!targetLineKey && (p.levelId || 'lv-1') !== targetLvId) continue;
    const pLk = lineIdx.resolvePartLine(p, 120)?.lineKey || '';
    if (pLk !== targetLineKey) continue;
    used.add(normalizeLabelKey(p.stationCode));
    const pm = parseCodeParts(p.stationCode, pref);
    if (pm.prefix === pref && pm.num !== null && pm.num > maxNum) {
      maxNum = pm.num;
    }
  }

  const out = [];
  let nextNum = maxNum + 1;
  for (let i = 0; i < count; i++) {
    while (used.has(normalizeLabelKey(`${pref}${nextNum}`))) nextNum += 1;
    const code = `${pref}${nextNum}`;
    used.add(normalizeLabelKey(code));
    out.push(code);
    nextNum += 1;
  }
  return out;
}

/**
 * Tìm băng tải gần nhất với 1 điểm (x, y) và gom toàn bộ các đoạn băng tải thẳng nối tiếp thẳng hàng.
 */
function findConveyorChainNearPoint(pt, existingParts = [], maxLateralDistMm = 1750, opts = null) {
  const lvId = pt.levelId || 'lv-1';
  const isVis = typeof opts?.isPartVisible === 'function' ? opts.isPartVisible : null;
  const conveyors = (existingParts || []).filter(
    p => isFlowConveyorForOp(p) && (p.levelId || 'lv-1') === lvId && (!isVis || isVis(p))
  );
  if (!conveyors.length) return null;

  let best = null;
  let bestScore = Infinity;
  for (const cv of conveyors) {
    const { lx, lz } = worldToPartLocal2D(cv, pt.x, pt.y);
    const halfL = (cv.l || 1000) * 0.5;
    const halfW = (cv.w || 600) * 0.5;
    const dxOut = Math.max(0, Math.abs(lx) - (halfL + 350));
    const dyEdge = Math.max(0, Math.abs(lz) - halfW);
    if (dxOut > 650 || dyEdge > maxLateralDistMm) continue;
    const score = dxOut * 2 + dyEdge;
    if (score < bestScore) {
      bestScore = score;
      best = { conv: cv, lx, lz };
    }
  }
  if (!best) return null;

  const anchor = best.conv;
  const anchorRot = normAngleDeg(anchor.rotDeg || 0);
  const flowSign = anchor.reverseBelt ? -1 : 1;

  // Gom toàn bộ các đoạn băng tải thẳng cùng hướng & cùng trục dọc với đoạn neo
  const chainSegs = [anchor];
  for (const cv of conveyors) {
    if (cv.id === anchor.id) continue;
    const rDiff = Math.abs(normAngleDeg((cv.rotDeg || 0) - anchorRot));
    if (rDiff > 10 && Math.abs(rDiff - 360) > 10) continue;
    const locC = worldToPartLocal2D(anchor, cv.x, cv.y);
    if (Math.abs(locC.lz) > Math.max(260, (anchor.w || 600) * 0.45)) continue;
    chainSegs.push(cv);
  }

  // Chuyển các đoạn về khoảng tọa độ [minX, maxX] trong hệ trục cục bộ của anchor và lọc thành chuỗi liên thông
  const intervals = chainSegs.map(cv => {
    const locC = worldToPartLocal2D(anchor, cv.x, cv.y);
    const hl = (cv.l || 1000) * 0.5;
    return { cv, minX: locC.lx - hl, maxX: locC.lx + hl };
  }).sort((a, b) => a.minX - b.minX);

  const anchorIdx = intervals.findIndex(it => it.cv.id === anchor.id);
  let minChainX = intervals[anchorIdx].minX;
  let maxChainX = intervals[anchorIdx].maxX;
  let maxHalfW = (anchor.w || 600) * 0.5;
  let maxShelf = 0;

  const checkShelf = (cv, sideSign) => {
    const sh = cv.accessories?.shelf;
    if (!sh) return 0;
    const hasSide = sideSign > 0 ? Boolean(sh.right) : Boolean(sh.left);
    return hasSide ? Math.max(0, Number(sh.width || sh.depthMm || 280)) : 0;
  };

  for (let i = anchorIdx + 1; i < intervals.length; i++) {
    if (intervals[i].minX <= maxChainX + 420) {
      maxChainX = Math.max(maxChainX, intervals[i].maxX);
      maxHalfW = Math.max(maxHalfW, (intervals[i].cv.w || 600) * 0.5);
    } else break;
  }
  for (let i = anchorIdx - 1; i >= 0; i--) {
    if (intervals[i].maxX >= minChainX - 420) {
      minChainX = Math.min(minChainX, intervals[i].minX);
      maxHalfW = Math.max(maxHalfW, (intervals[i].cv.w || 600) * 0.5);
    } else break;
  }

  const sideSign = best.lz >= 0 ? 1 : -1;
  for (const it of intervals) {
    if (it.minX >= minChainX - 10 && it.maxX <= maxChainX + 10) {
      maxShelf = Math.max(maxShelf, checkShelf(it.cv, sideSign));
    }
  }

  const facingRotDeg = sideSign > 0
    ? normAngleDeg(anchorRot + 180)
    : anchorRot;

  return {
    anchor,
    anchorRot,
    flowSign,
    lx: best.lx,
    lz: best.lz,
    sideSign,
    minChainX,
    maxChainX,
    halfW: maxHalfW,
    shelfAllowance: maxShelf,
    facingRotDeg
  };
}

function isSpotOccupiedForOp(x, y, levelId, existingParts = [], ignoreIds = new Set(), opts = null) {
  const lvId = levelId || 'lv-1';
  const isVis = typeof opts?.isPartVisible === 'function' ? opts.isPartVisible : null;
  for (const p of existingParts || []) {
    if (!p || ignoreIds.has(p.id) || p.lineId === 'line-struct') continue;
    if ((p.levelId || 'lv-1') !== lvId) continue;
    if (isVis && !isVis(p)) continue;
    if ((p.z || 0) > 120) continue; // Vật đặt trên mặt bàn / tầng trên không chặn vị trí đứng sàn
    if (isOpLikePart(p)) {
      if (Math.hypot(p.x - x, p.y - y) < 580) return true;
      continue;
    }
    if (p.shape === 'stool' || p.shape === 'chair' || String(p.assetId || '').includes('CHAIR') || String(p.assetId || '').includes('STOOL')) {
      continue;
    }
    const loc = worldToPartLocal2D(p, x, y);
    const tolL = (p.l || 600) * 0.5 + 210;
    const tolW = (p.w || 500) * 0.5 + 190;
    if (Math.abs(loc.lx) < tolL && Math.abs(loc.lz) < tolW) return true;
  }
  return false;
}

/**
 * Nhân bản 1 OP thông minh:
 * Ưu tiên sinh OP mới XUÔI THEO CHIỀU BĂNG TẢI TRỐNG kế bên (downstream +X local),
 * giữ nguyên khoảng cách đứng chuẩn & quay mặt vào băng tải.
 */
export function computeSmartDuplicateOpPose(sourceOp, existingParts = [], opts = {}) {
  const lvId = sourceOp.levelId || 'lv-1';
  const stepMm = Math.max(700, Math.round(opts.stepMm || ((sourceOp.l || 560) + 340)));
  const chain = findConveyorChainNearPoint(sourceOp, existingParts, 1800, opts);

  if (chain) {
    const standLocalZ = Math.abs(chain.lz) >= chain.halfW + 180
      ? chain.lz
      : chain.sideSign * (chain.halfW + chain.shelfAllowance + 320);

    // 1. Ưu tiên XUÔI DÒNG (downstream: +flowSign) dọc băng tải trống!
    const maxDownSteps = Math.max(4, Math.ceil((chain.maxChainX - chain.minChainX) / stepMm) + 2);
    for (let s = 1; s <= maxDownSteps; s++) {
      const candLocalX = chain.lx + chain.flowSign * s * stepMm;
      if (chain.flowSign > 0 && candLocalX > chain.maxChainX + 400) break;
      if (chain.flowSign < 0 && candLocalX < chain.minChainX - 400) break;
      const wp = partLocalToWorld2D(chain.anchor, candLocalX, standLocalZ);
      const rx = Math.round(wp.x);
      const ry = Math.round(wp.y);
      if (!isSpotOccupiedForOp(rx, ry, lvId, existingParts, new Set(), opts)) {
        return {
          x: rx,
          y: ry,
          z: 0,
          rotDeg: chain.facingRotDeg,
          conveyorId: chain.anchor.id,
          direction: 'downstream'
        };
      }
    }

    // 2. Nếu xuôi dòng tới hết băng đã kín -> thử ngược dòng (-flowSign) trên cùng băng tải
    for (let s = 1; s <= maxDownSteps; s++) {
      const candLocalX = chain.lx - chain.flowSign * s * stepMm;
      if (chain.flowSign > 0 && candLocalX < chain.minChainX - 400) break;
      if (chain.flowSign < 0 && candLocalX > chain.maxChainX + 400) break;
      const wp = partLocalToWorld2D(chain.anchor, candLocalX, standLocalZ);
      const rx = Math.round(wp.x);
      const ry = Math.round(wp.y);
      if (!isSpotOccupiedForOp(rx, ry, lvId, existingParts, new Set(), opts)) {
        return {
          x: rx,
          y: ry,
          z: 0,
          rotDeg: chain.facingRotDeg,
          conveyorId: chain.anchor.id,
          direction: 'upstream'
        };
      }
    }

    // 3. Thử phía đối diện băng tải
    const oppLocalZ = -Math.sign(standLocalZ || 1) * Math.max(Math.abs(standLocalZ), chain.halfW + 320);
    const oppRot = normAngleDeg(chain.facingRotDeg + 180);
    const wpOpp = partLocalToWorld2D(chain.anchor, chain.lx, oppLocalZ);
    if (!isSpotOccupiedForOp(Math.round(wpOpp.x), Math.round(wpOpp.y), lvId, existingParts, new Set(), opts)) {
      return {
        x: Math.round(wpOpp.x),
        y: Math.round(wpOpp.y),
        z: 0,
        rotDeg: oppRot,
        conveyorId: chain.anchor.id,
        direction: 'opposite'
      };
    }
  }

  // Fallback khi OP đứng độc lập không gần băng tải nào
  const r = degToRad(sourceOp.rotDeg || 0);
  const rightVec = { x: Math.cos(r), y: Math.sin(r) };
  const fwdVec = { x: -Math.sin(r), y: Math.cos(r) };
  const dirs = [
    rightVec,
    { x: -rightVec.x, y: -rightVec.y },
    fwdVec,
    { x: -fwdVec.x, y: -fwdVec.y }
  ];
  for (const d of dirs) {
    const rx = Math.round(sourceOp.x + d.x * stepMm);
    const ry = Math.round(sourceOp.y + d.y * stepMm);
    if (!isSpotOccupiedForOp(rx, ry, lvId, existingParts, new Set(), opts)) {
      return {
        x: rx,
        y: ry,
        z: sourceOp.z || 0,
        rotDeg: sourceOp.rotDeg || 0,
        conveyorId: null,
        direction: 'fallback'
      };
    }
  }
  return null;
}

/**
 * Tính toàn bộ vị trí cho công cụ "Nhiều OP (Hàng loạt)" từ điểm bắt đầu con trỏ:
 * - Nếu di chuột cạnh băng tải: tự căn đều N công nhân từ điểm bắt đầu tới hết chuỗi băng tải
 *   (hoặc theo bước cố định `stepMm` nếu > 0), quay mặt chuẩn vào băng tải, tự đánh số +1,
 *   và thừa hưởng C.T = 3600 / UPH nếu nằm trong vạch vàng có đặt UPH.
 */
export function computeBatchOpPlacements(startWorldMm, count = 4, stepMm = 0, existingParts = [], floorMarkings = [], opts = {}) {
  const n = Math.max(1, Math.min(30, Math.round(Number(count) || 4)));
  const lvId = opts.levelId || 'lv-1';
  const role = opts.opRole || 'station';
  const ghostRotDeg = normAngleDeg(opts.ghostRotDeg || 0);
  const manualStep = Math.max(0, Math.round(Number(stepMm) || 0));

  const chain = findConveyorChainNearPoint({ x: startWorldMm.x, y: startWorldMm.y, levelId: lvId }, existingParts, 1850, opts);
  const rawPositions = [];
  let spacingUsedMm = manualStep || 900;
  let conveyorId = null;

  if (chain) {
    conveyorId = chain.anchor.id;
    const marginMm = 340;
    const minU = chain.minChainX + marginMm;
    const maxU = chain.maxChainX - marginMm;
    const totalSpan = Math.max(0, maxU - minU);
    const standLocalZ = chain.sideSign * (chain.halfW + chain.shelfAllowance + 320);

    const clampedClickX = Math.max(minU, Math.min(maxU, chain.lx));
    const endX = chain.flowSign > 0 ? maxU : minU;
    const availDown = Math.abs(endX - clampedClickX);

    if (n === 1) {
      const wp = partLocalToWorld2D(chain.anchor, clampedClickX, standLocalZ);
      rawPositions.push({ x: Math.round(wp.x), y: Math.round(wp.y), rotDeg: chain.facingRotDeg });
      spacingUsedMm = 0;
    } else if (manualStep >= 550) {
      spacingUsedMm = manualStep;
      for (let i = 0; i < n; i++) {
        const u = clampedClickX + chain.flowSign * i * spacingUsedMm;
        const wp = partLocalToWorld2D(chain.anchor, u, standLocalZ);
        rawPositions.push({ x: Math.round(wp.x), y: Math.round(wp.y), rotDeg: chain.facingRotDeg });
      }
    } else {
      let originX = clampedClickX;
      let spanToUse = availDown;
      if (spanToUse < (n - 1) * 600 && totalSpan >= (n - 1) * 600) {
        spanToUse = Math.min(totalSpan, Math.max(spanToUse, (n - 1) * 720));
        originX = endX - chain.flowSign * spanToUse;
      }
      spacingUsedMm = Math.max(620, Math.round(spanToUse / (n - 1)));
      for (let i = 0; i < n; i++) {
        const u = originX + chain.flowSign * (spanToUse >= (n - 1) * 620 ? (spanToUse * i / (n - 1)) : (i * spacingUsedMm));
        const wp = partLocalToWorld2D(chain.anchor, u, standLocalZ);
        rawPositions.push({ x: Math.round(wp.x), y: Math.round(wp.y), rotDeg: chain.facingRotDeg });
      }
    }
  } else {
    spacingUsedMm = manualStep >= 550 ? manualStep : 900;
    const r = degToRad(ghostRotDeg);
    const dirX = Math.cos(r);
    const dirY = Math.sin(r);
    for (let i = 0; i < n; i++) {
      rawPositions.push({
        x: Math.round(startWorldMm.x + dirX * i * spacingUsedMm),
        y: Math.round(startWorldMm.y + dirY * i * spacingUsedMm),
        rotDeg: ghostRotDeg
      });
    }
  }

  const probePt = rawPositions[0]
    ? { x: rawPositions[0].x, y: rawPositions[0].y, levelId: lvId }
    : { x: startWorldMm.x, y: startWorldMm.y, levelId: lvId };
  const codes = allocateBatchOpCodes(role, n, existingParts, floorMarkings, probePt);
  const lineIdx = buildLineZonesIndex(floorMarkings || [], existingParts || []);
  const lineHit = lineIdx.resolvePointLine(probePt.x, probePt.y, lvId, 120);
  const targetUph = Number(lineHit?.targetUph || 0);
  const taktSec = computeTaktSecFromUph(targetUph);
  const defaultCt = taktSec || Number(opts.defaultCycleTimeSec || 5);

  const placements = rawPositions.map((pos, idx) => {
    const code = codes[idx];
    const blocked = isSpotOccupiedForOp(pos.x, pos.y, lvId, existingParts, new Set(), opts);
    return {
      x: pos.x,
      y: pos.y,
      z: 0,
      rotDeg: pos.rotDeg,
      levelId: lvId,
      opRole: role,
      stationCode: code,
      name: `OP ${code}`,
      cycleTimeSec: defaultCt,
      manualCycleTime: false,
      blocked
    };
  });

  return {
    placements,
    conveyorId,
    lineKey: lineHit?.lineKey || '',
    targetUph,
    taktSec,
    spacingMm: spacingUsedMm
  };
}

/**
 * Tìm vị trí xếp chồng tự động theo lưới 2D (Layer 1 trước -> Layer 2 sau) trên các Pallet đã link với OP.
 */
export function computeAutoStackSlotOnLinkedPallets(candTpl, linkedPallets = [], allParts = [], excludeIds = new Set()) {
  if (!candTpl || !Array.isArray(linkedPallets) || !linkedPallets.length) return null;
  const rawL = Math.max(120, Number(candTpl.l) || 600);
  const rawW = Math.max(120, Number(candTpl.w) || 400);
  const candH = Math.max(80, Number(candTpl.h) || 280);

  const hasAncestralPallet = (partId, targetPalId) => {
    let curId = partId;
    let guard = 0;
    while (curId && guard < 12) {
      if (curId === targetPalId) return true;
      const sup = (allParts || []).find(p => p && p.id === curId);
      curId = sup?.supportPartId || null;
      guard += 1;
    }
    return false;
  };

  for (const pal of linkedPallets) {
    if (!pal || pal.assetId === 'CNT_PALLET_CAGE_01') continue;
    const lvId = pal.levelId || 'lv-1';
    const palL = Math.max(400, Number(pal.l) || 1200);
    const palW = Math.max(400, Number(pal.w) || 1000);
    const palH = Math.max(50, Number(pal.h) || 150);
    const palZ = Number(pal.z) || 0;
    const palTopZ = palZ + palH;
    const palRot = normAngleDeg(pal.rotDeg || 0);
    const maxTopZ = palTopZ + 1250;

    const siblingsOnLv = (allParts || []).filter(p =>
      p &&
      p.id !== pal.id &&
      !excludeIds.has(p.id) &&
      (p.levelId || 'lv-1') === lvId
    );

    const overlapsExistingAt = (wx, wy, wz, rotCand, bL, bW) => {
      const locCand = worldToPartLocal2D(pal, wx, wy);
      const cHx = bL * 0.5 - 3;
      const cHy = bW * 0.5 - 3;
      for (const other of siblingsOnLv) {
        const oz0 = Number(other.z) || 0;
        const oz1 = oz0 + Math.max(40, Number(other.h) || 200);
        if (wz + candH <= oz0 + 2 || oz1 <= wz + 2) continue;
        const locO = worldToPartLocal2D(pal, other.x, other.y);
        const oSwap = Math.abs(((normAngleDeg(other.rotDeg || 0) - palRot) % 180 + 180) % 180 - 90) < 15;
        const oHx = (oSwap ? (Number(other.w) || 400) : (Number(other.l) || 600)) * 0.5 - 3;
        const oHy = (oSwap ? (Number(other.l) || 600) : (Number(other.w) || 400)) * 0.5 - 3;
        if (Math.abs(locCand.lx - locO.lx) < (cHx + oHx) && Math.abs(locCand.lz - locO.lz) < (cHy + oHy)) {
          return true;
        }
      }
      return false;
    };

    // Chọn hướng xoay trên mặt Pallet cho số ô Layer-1 nhiều nhất (VD: 2x2 = 4 thùng Carton/KLT hoặc 2x3 = 6 hộp ESD)
    const orientCandidates = [
      { swap: false, rotDeg: palRot, bL: rawL, bW: rawW },
      { swap: true, rotDeg: normAngleDeg(palRot + 90), bL: rawW, bW: rawL }
    ].map(o => {
      const cols = Math.max(1, Math.min(2, Math.floor((palL + 8) / (o.bL + 4))));
      const rows = Math.max(1, Math.min(2, Math.floor((palW + 8) / (o.bW + 4))));
      const fitsInside = (cols * o.bL <= palL + 12) && (rows * o.bW <= palW + 12);
      return { ...o, cols, rows, count: fitsInside ? (cols * rows) : 1 };
    }).sort((a, b) => b.count - a.count);

    // 1. Ưu tiên lấp đầy toàn bộ các ô Layer 1 trực tiếp trên mặt Pallet trước khi lên Layer 2
    for (const oc of orientCandidates) {
      const gapX = oc.cols > 1 ? Math.max(4, Math.min(28, Math.floor((palL - oc.cols * oc.bL) / oc.cols))) : 0;
      const gapY = oc.rows > 1 ? Math.max(4, Math.min(28, Math.floor((palW - oc.rows * oc.bW) / oc.rows))) : 0;
      const pitchX = oc.bL + gapX;
      const pitchY = oc.bW + gapY;

      for (let r = 0; r < oc.rows; r++) {
        for (let c = 0; c < oc.cols; c++) {
          const lx = Math.round((c - (oc.cols - 1) * 0.5) * pitchX);
          const lz = Math.round((r - (oc.rows - 1) * 0.5) * pitchY);
          if (Math.abs(lx) + oc.bL * 0.5 > palL * 0.5 + 20) continue;
          if (Math.abs(lz) + oc.bW * 0.5 > palW * 0.5 + 20) continue;
          const wp = partLocalToWorld2D(pal, lx, lz);
          const wx = Math.round(wp.x);
          const wy = Math.round(wp.y);
          if (!overlapsExistingAt(wx, wy, palTopZ, oc.rotDeg, oc.bL, oc.bW)) {
            return {
              x: wx,
              y: wy,
              z: palTopZ,
              rotDeg: oc.rotDeg,
              supportPartId: pal.id,
              surfaceLabel: pal.name || 'Pallet',
              tier: 1
            };
          }
        }
      }
    }

    // 2. Khi Layer 1 đã kín: xếp chồng lên đỉnh các thùng/khay đang nằm trên Pallet này (Layer 2 -> Layer 3)
    const stackedOnPal = siblingsOnLv
      .filter(p => p.canSupportTop !== false && hasAncestralPallet(p.supportPartId, pal.id))
      .sort((a, b) => (Number(a.z) || 0) - (Number(b.z) || 0));

    for (const baseBox of stackedOnPal) {
      const topZ = (Number(baseBox.z) || 0) + Math.max(80, Number(baseBox.h) || 240);
      if (topZ > maxTopZ) continue;
      const bRot = normAngleDeg(baseBox.rotDeg ?? palRot);
      const isSwap = Math.abs(((bRot - palRot) % 180 + 180) % 180 - 90) < 15;
      const bL = isSwap ? rawW : rawL;
      const bW = isSwap ? rawL : rawW;
      if (!overlapsExistingAt(baseBox.x, baseBox.y, topZ, bRot, bL, bW)) {
        return {
          x: Math.round(baseBox.x),
          y: Math.round(baseBox.y),
          z: topZ,
          rotDeg: bRot,
          supportPartId: baseBox.id,
          surfaceLabel: pal.name || 'Pallet',
          tier: 2
        };
      }
    }
  }
  return null;
}
