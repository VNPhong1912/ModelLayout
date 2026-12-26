// ==========================================================================
// Asset Contract Engine (SI: m, rad, kg) & 10-Group Taxonomy + Clearance OBB
// ==========================================================================

import { degToRad } from './snap.js';
import { normalizeAccessories, LINE_JIG_BY_ID, getConveyorSlopeMetrics } from '../parts/conveyorAccessories.js';
import { computeCurvedConveyorSpec } from '../parts/specializedConveyors.js';
import {
  t,
  formatLineLabel,
  getLocalizedConvGroup,
  getLocalizedAssetName,
  getLocalizedJigType
} from './i18n.js';

export const ASSET_GROUPS = [
  { id: 1,  prefix: 'CNT_', short: 'Containers',   name: 'Containers & Input',     icon: '📦', color: '#0e7490', layer: '6_STORAGE',     polyBudget: 5000 },
  { id: 2,  prefix: 'VEH_', short: 'Vehicles',     name: 'Vehicles & AGV',         icon: '🚜', color: '#eab308', layer: '6_STORAGE',     polyBudget: 30000 },
  { id: 3,  prefix: 'PRD_', short: 'Products',     name: 'Products & Parts',       icon: '🧩', color: '#22c55e', layer: '3_CONVEYOR',    polyBudget: 5000 },
  { id: 4,  prefix: 'JIG_', short: 'Jigs',         name: 'Jigs & Lifters',         icon: '🔧', color: '#f97316', layer: '4_MACHINE',     polyBudget: 5000 },
  { id: 5,  prefix: 'CNV_', short: 'Conveyors',    name: 'Conveyors',              icon: '🛤️', color: '#10b981', layer: '3_CONVEYOR',    polyBudget: 15000 },
  { id: 6,  prefix: 'STN_', short: 'Workstations', name: 'Workstations & Machines',icon: '⚙️', color: '#0ea5e9', layer: '4_MACHINE',     polyBudget: 15000 },
  { id: 7,  prefix: 'OPR_', short: 'Operators',    name: 'Operators',              icon: '👷', color: '#2563eb', layer: '5_WORKSTATION', polyBudget: 30000 },
  { id: 8,  prefix: 'STR_', short: 'Storage',      name: 'Storage & Racks',        icon: '🗄️', color: '#a855f7', layer: '6_STORAGE',     polyBudget: 15000 },
  { id: 9,  prefix: 'LGC_', short: 'Controls',     name: 'Controls & Sensors',     icon: '🛑', color: '#ef4444', layer: '4_MACHINE',     polyBudget: 5000 },
  { id: 10, prefix: 'FAC_', short: 'Facility',     name: 'Facility Structure',     icon: '🏛️', color: '#94a3b8', layer: '1_COLUMN_WALL', polyBudget: 15000 }
];

export const GROUP_BY_ID = Object.fromEntries(ASSET_GROUPS.map(g => [g.id, g]));

export function getConveyorPitchSpec(part, contractTraits = null) {
  const path = contractTraits?.conveyor_path;
  const pitchCm = Math.max(10, Math.min(200, Number(part?.pitchCm) || Number(path?.pitch_cm) || 30));
  const pitchM = pitchCm * 0.01;
  let pitchSec = 0;
  let speedM_s = 0;

  if (Number(part?.pitchSec) > 0) {
    pitchSec = Math.max(0.2, Math.min(120, Number(part.pitchSec)));
    speedM_s = pitchM / pitchSec;
  } else if (Number(part?.speedM_s) > 0) {
    speedM_s = Math.max(0.02, Math.min(3.0, Number(part.speedM_s)));
    pitchSec = pitchM / speedM_s;
  } else if (Number(path?.pitch_sec) > 0) {
    pitchSec = Math.max(0.2, Math.min(120, Number(path.pitch_sec)));
    speedM_s = pitchM / pitchSec;
  } else {
    speedM_s = Math.max(0.02, Math.min(3.0, Number(path?.speed_m_s || 0.20)));
    pitchSec = pitchM / speedM_s;
  }

  return { pitchCm, pitchM, pitchSec, speedM_s };
}

export function normalizeLabelKey(raw = '') {
  return String(raw || '').trim().replace(/\s+/g, ' ').toUpperCase();
}

export function normalizeStreamCode(raw = '') {
  return String(raw || '').trim().replace(/[:]+/g, '-').replace(/\s+/g, ' ').toUpperCase();
}

export function extractBaseLineKey(scopeKey = '') {
  const s = String(scopeKey || '').trim();
  const idx = s.indexOf('::');
  return idx >= 0 ? s.slice(0, idx) : s;
}

export function normalizeTestCode(raw = '') {
  return String(raw || '').trim();
}

export function splitLabelList(raw = '') {
  return String(raw || '')
    .split(/[,;|]+/)
    .map(s => s.trim())
    .filter(Boolean);
}

/**
 * Phân tích nhãn vạch 5S theo quy tắc phân biệt chuyền: XXX hoặc XXX-AAA
 * - XXX: Tên/Mã chuyền sản xuất (các ô vạch cùng XXX thuộc chung 1 chuyền độc lập!)
 * - AAA: Chú thích đoạn chuyền / khu vực con (tùy chọn, có thể có hoặc không)
 */
export function parseLineZoneTag(rawLabel = '') {
  const raw = String(rawLabel || '').trim();
  if (!raw) return null;
  let head = raw;
  let slashModel = '';
  const slashIdx = raw.indexOf('/');
  if (slashIdx >= 0) {
    head = raw.slice(0, slashIdx).trim();
    slashModel = raw.slice(slashIdx + 1).trim();
  }
  if (!head) return null;
  // Giữ nguyên số thứ tự chuyền cho mã dạng chữ-số (VD: SMT-01..SMT-10, ASM-01..ASM-05, SMT-01-IN),
  // đồng thời giữ nguyên quy tắc tách đoạn cho mã đã có số từ gốc (VD: L1-ASM -> lineCode='L1', segmentNote='ASM')
  const numberedLine = head.match(/^([A-Za-zÀ-ỹ]+-\d+)(?:-(.+))?$/);
  let lineCode;
  let segmentNote;
  if (numberedLine) {
    lineCode = numberedLine[1].trim();
    segmentNote = (numberedLine[2] || '').trim();
  } else {
    const dashIdx = head.indexOf('-');
    lineCode = (dashIdx >= 0 ? head.slice(0, dashIdx) : head).trim();
    segmentNote = (dashIdx >= 0 ? head.slice(dashIdx + 1) : '').trim();
  }
  const lineKey = normalizeLabelKey(lineCode);
  if (!lineKey) return null;
  return {
    raw,
    lineCode,
    segmentNote,
    modelName: slashModel,
    lineKey,
    hasSegment: Boolean(segmentNote)
  };
}

const KEEPOUT_MARKING_TYPES = new Set(['red_white_keep_clear', 'red_white_keepclear', 'yellow_black_hazard']);
const PROD_ZONE_MARKING_TYPES = new Set(['yellow_zone', 'yellow_esd']);
export const DEFAULT_LINE_KEY = '__DEFAULT__';

/**
 * Xây dựng chỉ mục không gian các Chuyền theo Vạch kẻ sàn 5S (XXX / XXX-AAA)
 * - Các vạch có cùng mã XXX được gộp chung vào 1 chuyền.
 * - Các khung vạch 5S (vàng / ESD) CHƯA ĐẶT TÊN vẫn được tự động cách ly thành từng chuyền độc lập!
 */
export function computeTaktSecFromUph(targetUph) {
  const uph = Number(targetUph) || 0;
  if (!(uph > 0)) return null;
  return Math.max(0.2, Math.min(3600, Math.round((3600 / uph) * 10) / 10));
}

export function isCrowdGroupPart(part, contract = null) {
  if (!part) return false;
  const aid = String(part.assetId || contract?.asset_id || '');
  const tr = contract?.traits || part.traits || part.contract?.traits || {};
  return Boolean(aid === 'OPR_CROWD_GROUP_01' || part.shape === 'crowd_group' || tr.crowd_group);
}

export function isMultiPurposeOpPart(part, contract = null) {
  if (!part) return false;
  const aid = String(part.assetId || contract?.asset_id || '');
  const tr = contract?.traits || part.traits || part.contract?.traits || {};
  return Boolean(
    aid === 'OPR_MULTI_LOGISTICS_01' ||
    part.shape === 'multi_op_vehicle' ||
    tr.multi_purpose_op
  );
}

export function isElevatorPart(part, contract = null) {
  if (!part) return false;
  const aid = String(part.assetId || contract?.asset_id || '');
  const tr = contract?.traits || part.traits || part.contract?.traits || {};
  return Boolean(aid === 'FAC_FREIGHT_ELEVATOR_01' || part.shape === 'elevator' || tr.elevator);
}

export function isWaypointPinPart(part, contract = null) {
  if (!part) return false;
  const aid = String(part.assetId || contract?.asset_id || '');
  const tr = contract?.traits || part.traits || part.contract?.traits || {};
  return Boolean(aid === 'LGC_WAYPOINT_PIN_01' || part.shape === 'waypoint_pin' || tr.waypoint_pin);
}

export function isSemiAutoGlueDispenserPart(part, contract = null) {
  if (!part) return false;
  const aid = String(part.assetId || contract?.asset_id || '');
  const tr = contract?.traits || part.traits || part.contract?.traits || {};
  return Boolean(
    aid === 'MCH_GLUE_SEMI_DUAL_01' ||
    aid === 'MCH_GLUE_SEMI_SINGLE_01' ||
    tr.glue_dispenser
  );
}

export function isCycleTimeControllablePart(part) {
  if (!part || isCrowdGroupPart(part) || isMultiPurposeOpPart(part) || isWaypointPinPart(part) || isElevatorPart(part)) return false;
  const aid = String(part.assetId || '');
  if (part.shape === 'operator' || aid.startsWith('OPR_') || Boolean(part.traits?.operator)) return true;
  if (isTestLikeMachinePart(part)) return true;
  if (isFlexibleMachinePart(part)) return true;
  const eff = getEffectiveContract(part);
  return Boolean(eff?.traits?.processor && !aid.startsWith('CNV_'));
}

export function buildLineZonesIndex(floorMarkings = [], parts = [], levels = null) {
  const linesByKey = new Map();
  let unnamedSeq = 0;
  const levelLabelById = new Map();
  if (Array.isArray(levels)) {
    const sortedLvs = [...levels].sort((a, b) => (a?.elevation || 0) - (b?.elevation || 0));
    sortedLvs.forEach((lv, idx) => {
      if (!lv?.id) return;
      const rawName = String(lv.name || '').trim();
      levelLabelById.set(lv.id, rawName || `T${idx + 1}`);
    });
  }

  // Phát hiện trường hợp hai tầng khác nhau dùng trùng mã vạch chuyền sản xuất (VD: Tầng 2 và Tầng 3 cùng có vạch 'SMT-01'):
  // chỉ gắn hậu tố '@<levelId>' cho các mã bị trùng xuyên tầng, giữ nguyên 100% mã chuẩn khi mỗi chuyền nằm gọn trên một tầng.
  const prodLevelsByRawKey = new Map();
  for (const fm of floorMarkings || []) {
    if (!fm || KEEPOUT_MARKING_TYPES.has(fm.markingType)) continue;
    const mType = fm.markingType || 'yellow_zone';
    if (!PROD_ZONE_MARKING_TYPES.has(mType)) continue;
    const preTag = parseLineZoneTag(fm.label);
    if (!preTag) continue;
    const lvId = fm.levelId || 'lv-1';
    let lvSet = prodLevelsByRawKey.get(preTag.lineKey);
    if (!lvSet) {
      lvSet = new Set();
      prodLevelsByRawKey.set(preTag.lineKey, lvSet);
    }
    lvSet.add(lvId);
  }
  const multiFloorProdKeys = new Set();
  for (const [rk, lvSet] of prodLevelsByRawKey.entries()) {
    if (lvSet.size > 1) multiFloorProdKeys.add(rk);
  }

  for (const fm of floorMarkings || []) {
    if (!fm || KEEPOUT_MARKING_TYPES.has(fm.markingType)) continue;
    const mType = fm.markingType || 'yellow_zone';
    let tag = parseLineZoneTag(fm.label);
    let isAutoUnnamed = false;

    if (!tag) {
      if (!PROD_ZONE_MARKING_TYPES.has(mType)) continue;
      unnamedSeq += 1;
      const autoKey = normalizeLabelKey(`ZONE_${fm.id || unnamedSeq}`);
      tag = {
        raw: `Vùng ${unnamedSeq}`,
        lineCode: `Vùng ${unnamedSeq}`,
        segmentNote: '',
        lineKey: autoKey,
        hasSegment: false
      };
      isAutoUnnamed = true;
    }

    const lvId = fm.levelId || 'lv-1';
    const needFloorQualify = !isAutoUnnamed && multiFloorProdKeys.has(tag.lineKey);
    const effLineKey = needFloorQualify ? normalizeLabelKey(`${tag.lineKey}@${lvId}`) : tag.lineKey;
    const effLineCode = needFloorQualify ? `${tag.lineCode}@${lvId.toUpperCase()}` : tag.lineCode;
    const floorTagReadable = levelLabelById.get(lvId) || lvId.replace(/^lv-/i, 'T').toUpperCase();
    const displayLineCode = needFloorQualify ? `${tag.lineCode} (${floorTagReadable})` : tag.lineCode;
    const fmModel = String(fm.modelName || fm.floorLabel || tag.modelName || '').trim();
    const fmUph = Math.max(0, Math.round(Number(fm.targetUph) || 0));
    let entry = linesByKey.get(effLineKey);
    if (!entry) {
      entry = {
        lineKey: effLineKey,
        lineCode: effLineCode,
        displayLineCode,
        baseLineCode: tag.lineCode,
        modelName: fmModel,
        isAutoUnnamed,
        targetUph: fmUph,
        taktSec: computeTaktSecFromUph(fmUph),
        segments: [],
        markingIds: [],
        rectsByLevel: new Map(),
        yellowLengthM: 0,
        hasOperators: false,
        hasProductionParts: false
      };
      linesByKey.set(effLineKey, entry);
    } else {
      if (fmUph > 0 && !entry.targetUph) {
        entry.targetUph = fmUph;
        entry.taktSec = computeTaktSecFromUph(fmUph);
      }
      if (fmModel && !entry.modelName) {
        entry.modelName = fmModel;
      }
    }
    if (tag.segmentNote && !entry.segments.includes(tag.segmentNote)) {
      entry.segments.push(tag.segmentNote);
    }
    entry.markingIds.push(fm.id);

    if (!entry.rectsByLevel.has(lvId)) entry.rectsByLevel.set(lvId, []);
    entry.rectsByLevel.get(lvId).push({
      id: fm.id,
      levelId: lvId,
      markingType: mType,
      label: fm.label || effLineCode,
      lineKey: effLineKey,
      lineCode: effLineCode,
      segmentNote: tag.segmentNote,
      isAutoUnnamed,
      targetUph: fmUph || entry.targetUph || 0,
      x: fm.x,
      y: fm.y,
      w: fm.w,
      d: fm.d,
      areaMm2: (fm.w || 1) * (fm.d || 1),
      x0M: fm.x * 0.001,
      z0M: fm.y * 0.001,
      x1M: (fm.x + fm.w) * 0.001,
      z1M: (fm.y + fm.d) * 0.001,
      entryRef: entry
    });
  }

  // Lưới băm không gian 8m x 8m (8000mm) theo từng tầng cho các ô vạch 5S (tra cứu O(1) khi quy mô x4..x10)
  const ZONE_CELL_MM = 8000;
  const ZONE_MAX_PAD_MM = 120;
  const rectCellsByLevel = new Map();
  let rectRegSeq = 0;
  for (const entry of linesByKey.values()) {
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const [lvId, rects] of entry.rectsByLevel.entries()) {
      let cellMap = rectCellsByLevel.get(lvId);
      if (!cellMap) {
        cellMap = new Map();
        rectCellsByLevel.set(lvId, cellMap);
      }
      for (let i = 0; i < rects.length; i++) {
        const r = rects[i];
        if (PROD_ZONE_MARKING_TYPES.has(r.markingType)) {
          minX = Math.min(minX, Number(r.x) || 0);
          maxX = Math.max(maxX, (Number(r.x) || 0) + (Number(r.w) || 0));
          minY = Math.min(minY, Number(r.y) || 0);
          maxY = Math.max(maxY, (Number(r.y) || 0) + (Number(r.d) || 0));
        }
        r._regSeq = rectRegSeq++;
        const gx0 = Math.floor((r.x - ZONE_MAX_PAD_MM) / ZONE_CELL_MM);
        const gx1 = Math.floor((r.x + r.w + ZONE_MAX_PAD_MM) / ZONE_CELL_MM);
        const gy0 = Math.floor((r.y - ZONE_MAX_PAD_MM) / ZONE_CELL_MM);
        const gy1 = Math.floor((r.y + r.d + ZONE_MAX_PAD_MM) / ZONE_CELL_MM);
        for (let gx = gx0; gx <= gx1; gx++) {
          for (let gy = gy0; gy <= gy1; gy++) {
            const ck = `${gx},${gy}`;
            let bucket = cellMap.get(ck);
            if (!bucket) { bucket = []; cellMap.set(ck, bucket); }
            bucket.push(r);
          }
        }
      }
    }
    if (Number.isFinite(minX) && Number.isFinite(maxX) && Number.isFinite(minY) && Number.isFinite(maxY)) {
      entry.yellowLengthM = Math.round(Math.max(maxX - minX, maxY - minY) * 0.01) / 10;
    }
  }

  const findEnclosingRect = (xMm, yMm, lvId = 'lv-1', padMm = 120, onlyProdLines = false) => {
    const cellMap = rectCellsByLevel.get(lvId);
    if (!cellMap) return null;
    const bucket = cellMap.get(`${Math.floor(xMm / ZONE_CELL_MM)},${Math.floor(yMm / ZONE_CELL_MM)}`);
    if (!bucket || !bucket.length) return null;
    const scan = (tol) => {
      let best = null;
      let bestRank = Infinity;
      for (let i = 0; i < bucket.length; i++) {
        const r = bucket[i];
        const entry = r.entryRef;
        if (onlyProdLines && !entry.hasOperators && !entry.hasProductionParts) continue;
        if (xMm >= r.x - tol && xMm <= r.x + r.w + tol && yMm >= r.y - tol && yMm <= r.y + r.d + tol) {
          // Ưu tiên vạch vàng sản xuất / ESD trước, sau đó đến ô vạch bao gọn nhất
          const typeBonus = PROD_ZONE_MARKING_TYPES.has(r.markingType) ? 0 : 1e12;
          const rank = typeBonus + r.areaMm2;
          if (rank < bestRank || (rank === bestRank && best && r._regSeq < best._regSeq)) {
            bestRank = rank;
            best = r;
          }
        }
      }
      return best;
    };
    // Ưu tiên nằm lọt hẳn bên trong vạch (tol = 0) trước để 2 vạch sát nhau không bao giờ nhận nhầm!
    return scan(0) || (padMm > 0 ? scan(Math.min(120, padMm)) : null);
  };

  for (const p of parts || []) {
    if (!p || p.lineId === 'line-struct') continue;
    const hit = findEnclosingRect(p.x, p.y, p.levelId || 'lv-1', 100, false);
    if (!hit) continue;
    const entry = linesByKey.get(hit.lineKey);
    if (!entry) continue;
    const isOp = !isCrowdGroupPart(p) && !isMultiPurposeOpPart(p) && (p.shape === 'operator' || String(p.assetId || '').startsWith('OPR_') || Boolean(p.traits?.operator));
    if (isOp) {
      entry.hasOperators = true;
      entry.hasProductionParts = true;
    } else if (
      p.shape === 'conveyor' || p.shape === 'machine' || p.shape === 'oven' || p.shape === 'workstation' ||
      String(p.assetId || '').startsWith('CNV_') || String(p.assetId || '').startsWith('MCH_') || String(p.assetId || '').startsWith('STN_')
    ) {
      entry.hasProductionParts = true;
    }
  }

  const productionLines = Array.from(linesByKey.values()).filter(e => e.hasOperators || e.hasProductionParts);

  const resolvePartLine = (part, padMm = 100) => {
    if (!part) return null;
    const lvId = part.levelId || 'lv-1';
    const hit = findEnclosingRect(part.x, part.y, lvId, padMm, true) ||
      findEnclosingRect(part.x, part.y, lvId, padMm, false);
    if (!hit) return null;
    const entry = linesByKey.get(hit.lineKey);
    const uph = entry?.targetUph || hit.targetUph || 0;
    return {
      lineKey: hit.lineKey,
      lineCode: entry?.lineCode || hit.lineCode,
      segmentNote: hit.segmentNote,
      markingId: hit.id,
      targetUph: uph,
      taktSec: computeTaktSecFromUph(uph),
      isAutoUnnamed: Boolean(entry?.isAutoUnnamed),
      isProductionLine: Boolean(entry?.hasOperators || entry?.hasProductionParts)
    };
  };

  const resolvePointLine = (xMm, yMm, lvId = 'lv-1', padMm = 100) => {
    const hit = findEnclosingRect(xMm, yMm, lvId, padMm, true) ||
      findEnclosingRect(xMm, yMm, lvId, padMm, false);
    if (!hit) return null;
    const entry = linesByKey.get(hit.lineKey);
    const uph = entry?.targetUph || hit.targetUph || 0;
    return {
      lineKey: hit.lineKey,
      lineCode: entry?.lineCode || hit.lineCode,
      segmentNote: hit.segmentNote,
      markingId: hit.id,
      targetUph: uph,
      taktSec: computeTaktSecFromUph(uph),
      isAutoUnnamed: Boolean(entry?.isAutoUnnamed),
      isProductionLine: Boolean(entry?.hasOperators || entry?.hasProductionParts)
    };
  };

  const getLineKeyAtWorldPos = (wxM, wzM, lvId = 'lv-1', tolM = 0.04) => {
    const hit = findEnclosingRect(wxM * 1000, wzM * 1000, lvId, Math.round(tolM * 1000), true) ||
      findEnclosingRect(wxM * 1000, wzM * 1000, lvId, Math.round(tolM * 1000), false);
    return hit ? hit.lineKey : '';
  };

  const isWorldPosInsideLine = (wxM, wzM, lineKey, lvId = 'lv-1', tolM = 0.08) => {
    const normLk = normalizeLabelKey(lineKey);
    const entry = linesByKey.get(normLk);
    const rects = entry?.rectsByLevel.get(lvId);
    if (!rects || !rects.length) return false;
    for (const r of rects) {
      if (wxM >= r.x0M - tolM && wxM <= r.x1M + tolM && wzM >= r.z0M - tolM && wzM <= r.z1M + tolM) {
        return true;
      }
    }
    return false;
  };

  const clampWorldPosToLine = (posM, lineKey, lvId = 'lv-1', insetM = 0.14) => {
    if (!posM || !lineKey) return posM;
    const entry = linesByKey.get(normalizeLabelKey(lineKey));
    const rects = entry?.rectsByLevel.get(lvId);
    if (!rects || !rects.length) return posM;

    for (const r of rects) {
      const ix = Math.min(insetM, (r.x1M - r.x0M) * 0.25);
      const iz = Math.min(insetM, (r.z1M - r.z0M) * 0.25);
      if (posM.x >= r.x0M + ix - 0.04 && posM.x <= r.x1M - ix + 0.04 &&
          posM.z >= r.z0M + iz - 0.04 && posM.z <= r.z1M - iz + 0.04) {
        return posM;
      }
    }

    let bestPt = posM;
    let bestD2 = Infinity;
    for (const r of rects) {
      const ix = Math.min(insetM, (r.x1M - r.x0M) * 0.25);
      const iz = Math.min(insetM, (r.z1M - r.z0M) * 0.25);
      const cx = Math.max(r.x0M + ix, Math.min(r.x1M - ix, posM.x));
      const cz = Math.max(r.z0M + iz, Math.min(r.z1M - iz, posM.z));
      const d2 = (cx - posM.x) * (cx - posM.x) + (cz - posM.z) * (cz - posM.z);
      if (d2 < bestD2) {
        bestD2 = d2;
        bestPt = { x: cx, y: posM.y, z: cz };
      }
    }
    return bestPt;
  };

  return {
    linesByKey,
    productionLines,
    resolvePartLine,
    resolvePointLine,
    getLineKeyAtWorldPos,
    isWorldPosInsideLine,
    clampWorldPosToLine
  };
}

export function getLineTargetUphAtPoint(floorMarkings = [], xMm = 0, yMm = 0, levelId = 'lv-1', parts = []) {
  const idx = buildLineZonesIndex(floorMarkings, parts);
  const info = idx.resolvePointLine(xMm, yMm, levelId, 100);
  if (!info || !(info.targetUph > 0)) return { lineKey: info?.lineKey || '', targetUph: 0, taktSec: null };
  return { lineKey: info.lineKey, targetUph: info.targetUph, taktSec: computeTaktSecFromUph(info.targetUph) };
}

/**
 * Áp dụng Takt Time (= 3600 / targetUph) cho toàn bộ OP & Máy nằm bên trong vạch chuyền `lineKey`
 * chưa bị người dùng sửa C.T thủ công (manualCycleTime !== true).
 */
export function applyLineTargetUphToParts(parts = [], floorMarkings = [], lineKey = '', targetUph = 0, forceAll = false) {
  const normKey = normalizeLabelKey(lineKey);
  const taktSec = computeTaktSecFromUph(targetUph);
  if (!normKey || !taktSec) return 0;
  const idx = buildLineZonesIndex(floorMarkings, parts);
  let updated = 0;
  for (const p of parts || []) {
    if (!isCycleTimeControllablePart(p)) continue;
    if (!forceAll && p.manualCycleTime) continue;
    const info = idx.resolvePartLine(p, 100);
    if (!info || normalizeLabelKey(info.lineKey) !== normKey) continue;
    const isOp = !isCrowdGroupPart(p) && !isMultiPurposeOpPart(p) && (p.shape === 'operator' || String(p.assetId || '').startsWith('OPR_') || Boolean(p.traits?.operator));
    if (isOp) {
      p.cycleTimeSec = taktSec;
      p.manualCycleTime = false;
      updated += 1;
    } else if (isTestLikeMachinePart(p)) {
      const hSec = Number(p.handlingTimeSec ?? 1.0);
      p.testTimeSec = Math.max(0.4, Math.round(Math.max(0.4, taktSec - Math.min(hSec, taktSec * 0.35)) * 10) / 10);
      p.cycleTimeSec = taktSec;
      p.manualCycleTime = false;
      updated += 1;
    } else {
      p.cycleTimeSec = taktSec;
      p.manualCycleTime = false;
      updated += 1;
    }
  }
  return updated;
}

export function createDefaultRouting() {
  return {
    initialLabel: 'A0',
    autoSync: true,
    nodes: [
      { id: 'fn-in', type: 'input', x: 40, y: 130, opLabels: 'IN', outputLabel: 'A0', ngOutputLabel: '', passRatePct: 100, shape: 'pill', color: '#06b6d4' },
      { id: 'fn-a1', type: 'process', x: 230, y: 130, opLabels: 'A1', outputLabel: 'A1', ngOutputLabel: '', passRatePct: 100, shape: 'rect', color: '#22c55e' },
      { id: 'fn-a2', type: 'process', x: 420, y: 130, opLabels: 'A2', outputLabel: 'A2', ngOutputLabel: '', passRatePct: 100, shape: 'rect', color: '#38bdf8' },
      { id: 'fn-a3', type: 'process', x: 610, y: 130, opLabels: 'A3', outputLabel: 'A3', ngOutputLabel: '', passRatePct: 100, shape: 'rect', color: '#a855f7' },
      { id: 'fn-t1', type: 'decision', x: 810, y: 118, opLabels: 'T1, T2', outputLabel: 'OK', ngOutputLabel: 'NG', passRatePct: 100, shape: 'diamond', color: '#f59e0b' },
      { id: 'fn-ok', type: 'output', x: 1030, y: 80, opLabels: 'OUT', outputLabel: 'OK', ngOutputLabel: '', passRatePct: 100, shape: 'pill', color: '#10b981' },
      { id: 'fn-ng', type: 'output', x: 1030, y: 220, opLabels: 'NG', outputLabel: 'NG', ngOutputLabel: '', passRatePct: 100, shape: 'pill', color: '#f43f5e' }
    ],
    edges: [
      { id: 'fe-1', from: 'fn-in', fromPort: 'right', to: 'fn-a1', toPort: 'left', branch: 'ok' },
      { id: 'fe-2', from: 'fn-a1', fromPort: 'right', to: 'fn-a2', toPort: 'left', branch: 'ok' },
      { id: 'fe-3', from: 'fn-a2', fromPort: 'right', to: 'fn-a3', toPort: 'left', branch: 'ok' },
      { id: 'fe-4', from: 'fn-a3', fromPort: 'right', to: 'fn-t1', toPort: 'left', branch: 'ok' },
      { id: 'fe-5', from: 'fn-t1', fromPort: 'right', to: 'fn-ok', toPort: 'left', branch: 'ok' },
      { id: 'fe-6', from: 'fn-t1', fromPort: 'bottom', to: 'fn-ng', toPort: 'left', branch: 'ng' }
    ]
  };
}

export function isOpPartContract(p) {
  return Boolean(
    p &&
    !isCrowdGroupPart(p) &&
    !isMultiPurposeOpPart(p) &&
    !p.isBatchOp &&
    (p.shape === 'operator' || String(p.assetId || '').startsWith('OPR_') || p.traits?.operator)
  );
}

export function isFlexibleMachinePart(part, contract = null) {
  if (!part) return false;
  const aid = String(part.assetId || contract?.asset_id || '');
  const traits = contract?.traits || part.traits || {};
  // Exclude pure conveyors, lifters, stoppers, feeders/unloaders, operators, containers, vehicles, facility, chairs/aux tables
  if (
    aid.startsWith('CNV_') ||
    aid.startsWith('JIG_') ||
    aid.startsWith('LGC_') ||
    aid.startsWith('OPR_') ||
    aid.startsWith('CNT_') ||
    aid.startsWith('STR_') ||
    aid.startsWith('VEH_') ||
    aid.startsWith('FAC_') ||
    aid === 'MCH_LOADER_IN_01' ||
    aid === 'MCH_UNLOADER_OUT_01' ||
    aid === 'MCH_PALLETIZER_01' ||
    aid === 'MCH_PALLET_WRAPPER_01' ||
    traits.auto_input ||
    traits.lifter ||
    traits.stopper ||
    traits.operator ||
    traits.locomotion ||
    traits.is_return_conveyor
  ) {
    return false;
  }
  if (['conveyor', 'operator', 'forklift', 'agv', 'tote', 'box', 'carton', 'pallet', 'pallet_empty', 'cart', 'rack', 'shelf', 'stool', 'chair', 'aux_table', 'accessory', 'column', 'stairs', 'stairs_l', 'stairs_u', 'railing', 'partition', 'partition_door', 'door', 'roller_door', 'window'].includes(part.shape)) {
    return false;
  }
  if (aid.startsWith('MCH_')) return true;
  if (aid === 'STN_SOLDER_HAND_01' || aid === 'STN_QC_MICROSCOPE_01') return true;
  if (part.shape === 'machine' || part.shape === 'oven') return true;
  if (traits.processor) return true;
  if (normalizeLabelKey(part.testCode)) return true;
  return false;
}

export function isTestLikeMachinePart(part, contract = null) {
  if (!part) return false;
  const aid = String(part.assetId || contract?.asset_id || '').toUpperCase();
  const nm = String(part.name || '').toUpperCase();
  return Boolean(
    part.traits?.test_machine ||
    contract?.traits?.test_machine ||
    /TEST|AOI|ICT|FCT|XRAY|INSPECT|CHECKWEIGH|BURNIN|QC_MICROSCOPE|SPI_INLINE|RF_SHIELD|ATE_RACK|CLAMSHELL|MANUAL_JIG_BENCH/.test(aid) ||
    /TEST|AOI|ICT|FCT|X-RAY|SPI|KIỂM TRA/.test(nm)
  );
}

export function buildRoutingFromOperators(parts = [], existingRouting = null, floorMarkings = null) {
  const opsWithIdx = (parts || [])
    .map((p, idx) => ({ p, idx, isMachine: false }))
    .filter(({ p }) => isOpPartContract(p));

  const codedMachinesWithIdx = (parts || [])
    .map((p, idx) => ({ p, idx, isMachine: true }))
    .filter(({ p }) => {
      if (!isFlexibleMachinePart(p)) return false;
      const code = String(p.testCode || p.stationCode || '').trim();
      return Boolean(normalizeLabelKey(code));
    });

  const actorsWithIdx = [...opsWithIdx, ...codedMachinesWithIdx]
    .sort((a, b) => (a.p.createdOrder ?? a.idx) - (b.p.createdOrder ?? b.idx));

  if (!actorsWithIdx.length) {
    return createDefaultRouting();
  }

  const prevByKeyAndCode = new Map();
  const prevByCode = new Map();
  if (existingRouting && Array.isArray(existingRouting.nodes)) {
    for (const nd of existingRouting.nodes) {
      const lKey = normalizeLabelKey(nd.lineKey || '');
      for (const lbl of splitLabelList(nd.opLabels || '')) {
        const k = normalizeLabelKey(lbl);
        if (!k) continue;
        if (!prevByCode.has(k)) prevByCode.set(k, nd);
        const lk = `${lKey}::${k}`;
        if (!prevByKeyAndCode.has(lk)) prevByKeyAndCode.set(lk, nd);
      }
    }
  }

  const lineIdx = Array.isArray(floorMarkings) && floorMarkings.length
    ? buildLineZonesIndex(floorMarkings, parts)
    : null;

  // Nhóm các OP & Máy có mã công đoạn theo mã chuyền XXX (nếu có >= 2 chuyền khác nhau trên mặt bằng -> tách thành các nhánh lưu trình song song độc lập!)
  const groupsOrder = [];
  const groupsMap = new Map();
  for (const item of actorsWithIdx) {
    const lInfo = lineIdx ? lineIdx.resolvePartLine(item.p) : null;
    const gKey = lInfo?.lineKey || '';
    if (!groupsMap.has(gKey)) {
      const grp = { lineKey: gKey, lineCode: lInfo?.lineCode || '', ops: [] };
      groupsMap.set(gKey, grp);
      groupsOrder.push(grp);
    }
    groupsMap.get(gKey).ops.push(item);
  }

  const multiLine = groupsOrder.length > 1;
  const initLbl = String(existingRouting?.initialLabel || 'A0').trim() || 'A0';
  const nodes = [];
  const edges = [];

  const inPrev = prevByCode.get('IN');
  const inOutLbl = String(inPrev?.outputLabel || initLbl).trim() || initLbl;
  const midY = multiLine ? Math.round(110 + ((groupsOrder.length - 1) * 150) * 0.5) : 140;

  nodes.push({
    id: 'fn-in',
    type: 'input',
    lineKey: '',
    x: 36,
    y: midY,
    opLabels: 'IN',
    outputLabel: inOutLbl,
    ngOutputLabel: '',
    passRatePct: 100,
    shape: 'pill',
    color: inPrev?.color || '#06b6d4'
  });

  const decisionIds = [];
  const branchEndIds = [];
  const branchLastLabels = [];
  let maxCol = 1;
  let edgeSeq = 1;

  groupsOrder.forEach((grp, gIdx) => {
    const rowY = multiLine ? (110 + gIdx * 150) : 140;
    const middleOps = [];
    const seenCodes = new Set();
    let autoStep = 1;
    // Collect explicit OP codes first so an offline machine sharing an OP's code won't alter the OP's position
    const opExplicitCodeSet = new Set();
    for (const item of grp.ops) {
      if (item.isMachine) continue;
      const role = item.p.opRole || 'station';
      if (role === 'input' || role === 'output' || role === 'packing') continue;
      for (const lbl of splitLabelList(item.p.stationCode || '')) {
        const k = normalizeLabelKey(lbl);
        if (k) opExplicitCodeSet.add(k);
      }
    }
    for (const item of grp.ops) {
      const { p, isMachine } = item;
      if (isMachine) {
        const rawCode = String(p.testCode || p.stationCode || '').trim();
        const key = normalizeLabelKey(rawCode);
        if (!key || seenCodes.has(key) || opExplicitCodeSet.has(key)) continue;
        seenCodes.add(key);
        const isDecisionMch = isTestLikeMachinePart(p) || Number(p.failRatePct || 0) > 0;
        middleOps.push({ code: rawCode, key, role: isDecisionMch ? 'test' : 'station' });
        continue;
      }
      const role = p.opRole || 'station';
      if (role === 'input' || role === 'output' || role === 'packing') continue;
      const fallbackCode = role === 'test' ? `T${autoStep}` : `A${autoStep}`;
      const code = String(p.stationCode || fallbackCode).trim() || fallbackCode;
      autoStep += 1;
      const key = normalizeLabelKey(code);
      if (!key || seenCodes.has(key)) continue;
      seenCodes.add(key);
      middleOps.push({ code, key, role });
    }

    let prevId = 'fn-in';
    let col = 1;
    middleOps.forEach((op, idx) => {
      const prevNd = prevByKeyAndCode.get(`${grp.lineKey}::${op.key}`) || (!multiLine ? prevByCode.get(op.key) : null);
      const isDec = op.role === 'test';
      const isLast = idx === middleOps.length - 1;
      const slugCode = op.key.toLowerCase().replace(/[^a-z0-9_-]/g, '') || `s${idx + 1}`;
      const slugLine = grp.lineKey ? `${grp.lineKey.toLowerCase().replace(/[^a-z0-9_-]/g, '')}-` : '';
      const id = multiLine ? `fn-${slugLine || `g${gIdx + 1}-`}${slugCode}` : `fn-${slugCode}`;
      const defaultCol = isDec ? '#f59e0b' : STEP_PALETTE[((idx + gIdx) % (STEP_PALETTE.length - 1)) + 1];
      const outLabel = isDec ? (isLast ? 'OK' : op.code) : op.code;

      const prevOut = String(prevNd?.outputLabel || '').trim();
      const useCustomOut = prevOut && !(!isLast && normalizeLabelKey(prevOut) === 'OK');
      const finalOutLabel = useCustomOut ? prevOut : outLabel;

      nodes.push({
        id,
        type: isDec ? 'decision' : 'process',
        lineKey: grp.lineKey,
        x: 36 + col * 190,
        y: isDec ? (rowY - 14) : rowY,
        opLabels: op.code,
        outputLabel: finalOutLabel,
        ngOutputLabel: isDec ? (String(prevNd?.ngOutputLabel || 'NG').trim() || 'NG') : '',
        passRatePct: isDec ? Math.max(0, Math.min(100, Number(prevNd?.passRatePct ?? 100))) : 100,
        shape: isDec ? (prevNd?.shape || 'diamond') : 'rect',
        color: prevNd?.color || defaultCol
      });

      edges.push({
        id: `fe-${edgeSeq++}`,
        from: prevId,
        fromPort: 'right',
        to: id,
        toPort: 'left',
        branch: 'ok'
      });

      if (isDec) decisionIds.push(id);
      prevId = id;
      col += 1;
    });

    if (col > maxCol) maxCol = col;
    branchEndIds.push(prevId);
    if (middleOps.length) {
      branchLastLabels.push(nodes[nodes.length - 1]?.outputLabel || inOutLbl);
    } else {
      branchLastLabels.push(inOutLbl);
    }
  });

  const lastMidOut = branchLastLabels[0] || inOutLbl;
  const okPrev = prevByCode.get('OUT');
  const outX = 36 + maxCol * 190;
  nodes.push({
    id: 'fn-ok',
    type: 'output',
    lineKey: '',
    x: outX,
    y: decisionIds.length ? Math.max(70, midY - 45) : midY,
    opLabels: 'OUT',
    outputLabel: branchLastLabels.some(l => l !== inOutLbl)
      ? (lastMidOut === 'OK' ? 'OK' : (okPrev?.outputLabel || lastMidOut || 'OK'))
      : inOutLbl,
    ngOutputLabel: '',
    passRatePct: 100,
    shape: 'pill',
    color: okPrev?.color || '#10b981'
  });

  const uniqueEnds = [...new Set(branchEndIds)];
  uniqueEnds.forEach((endId, idx) => {
    edges.push({
      id: idx === 0 ? 'fe-out' : `fe-out-${idx + 1}`,
      from: endId,
      fromPort: 'right',
      to: 'fn-ok',
      toPort: 'left',
      branch: 'ok'
    });
  });

  if (decisionIds.length) {
    nodes.push({
      id: 'fn-ng',
      type: 'output',
      x: outX,
      y: 265,
      opLabels: 'NG',
      outputLabel: 'NG',
      ngOutputLabel: '',
      passRatePct: 100,
      shape: 'pill',
      color: '#f43f5e'
    });
    decisionIds.forEach((did, i) => {
      edges.push({
        id: `fe-ng-${i + 1}`,
        from: did,
        fromPort: 'bottom',
        to: 'fn-ng',
        toPort: 'left',
        branch: 'ng'
      });
    });
  }

  return {
    initialLabel: inOutLbl,
    autoSync: true,
    nodes,
    edges
  };
}

/**
 * Xây dựng chỉ mục Luồng Input (Input-Stream Index) bên trong từng khu vạch 5S:
 * - Nếu 1 khu vạch 5S (VD: L1) chỉ có 1 làn Input (hoặc nhiều OP Input đứng chung 1 làn băng tải liên thông)
 *   -> Giữ nguyên 1 Lưu trình chung với key = lineKey ('L1'), tương thích ngược 100%.
 * - Nếu 1 khu vạch 5S chứa >= 2 nguồn Input nằm trên các làn băng tải độc lập (hoặc được gán `flowStream` khác nhau)
 *   -> Tự động tách thành các Lưu trình độc lập 'L1::IN1', 'L1::IN2' (hoặc 'L1::<flowStream>').
 */
export function buildInputStreamsIndex(parts = [], floorMarkings = [], existingLineIdx = null) {
  const lineIdx = existingLineIdx || buildLineZonesIndex(floorMarkings || [], parts || []);
  const activeParts = (parts || []).filter(p => p && p.lineId !== 'line-struct' && p.id !== '__ghost__');

  const distPointToSegXZ = (px, pz, ax, az, bx, bz) => {
    const dx = bx - ax;
    const dz = bz - az;
    const l2 = dx * dx + dz * dz;
    if (l2 < 1e-8) return Math.hypot(px - ax, pz - az);
    const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / l2));
    return Math.hypot(px - (ax + t * dx), pz - (az + t * dz));
  };

  const distPointToPolyXZ = (px, pz, pts) => {
    if (!pts || !pts.length) return Infinity;
    if (pts.length === 1) return Math.hypot(px - pts[0].x, pz - pts[0].z);
    let best = Infinity;
    for (let i = 1; i < pts.length; i++) {
      const d = distPointToSegXZ(px, pz, pts[i - 1].x, pts[i - 1].z, pts[i].x, pts[i].z);
      if (d < best) best = d;
    }
    return best;
  };

  // 1. Trích xuất các đoạn băng tải / máy inline có đường chạy (conveyor_path) để gom thành các làn liên thông
  const flowItems = [];
  const flowByPartId = new Map();
  const partLineCache = new Map();

  for (let idx = 0; idx < activeParts.length; idx++) {
    const p = activeParts[idx];
    const lInfo = lineIdx.resolvePartLine(p);
    partLineCache.set(p.id, lInfo);

    if (p.machineMode === 'offline') continue;
    const c = getEffectiveContract(p);
    const wps = c?.traits?.conveyor_path?.waypoints_m;
    if (!Array.isArray(wps) || wps.length < 2) continue;

    // Loại bỏ máy test/gia công ngoài chuyền không phải băng tải thực sự nếu nó đứng cô lập
    const aid = String(c.asset_id || p.assetId || '');
    const isReturn = Boolean(c.traits?.is_return_conveyor || aid === 'CNV_JIG_RETURN_01' || aid === 'CNV_JIG_RETURN_HORIZ_01');
    const isPureFlexMachine = isFlexibleMachinePart(p, c) && !aid.startsWith('CNV_') && p.shape !== 'conveyor';
    const r = degToRad(p.rotDeg || 0);
    const cos = Math.cos(r);
    const sin = Math.sin(r);
    const pts = wps.map(([lx, _ly, lz]) => ({
      x: p.x * 0.001 + (lx * cos - lz * sin),
      z: p.y * 0.001 + (lx * sin + lz * cos)
    }));
    const item = {
      idx: flowItems.length,
      part: p,
      lineKey: lInfo?.lineKey || DEFAULT_LINE_KEY,
      levelId: p.levelId || 'lv-1',
      pts,
      head: pts[0],
      tail: pts[pts.length - 1],
      isReturn,
      isPureFlexMachine,
      compId: ''
    };
    flowItems.push(item);
    flowByPartId.set(p.id, item);
  }

  // Union-Find gom các đoạn băng tải nối tiếp / góc vuông / hồi Jig cùng 1 làn
  const parent = flowItems.map((_, i) => i);
  const findRoot = (i) => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  };
  const unionIdx = (a, b) => {
    const ra = findRoot(a);
    const rb = findRoot(b);
    if (ra !== rb) parent[ra] = rb;
  };

  const flowGroupsByScope = new Map();
  for (let i = 0; i < flowItems.length; i++) {
    const fi = flowItems[i];
    const scopeKey = `${fi.levelId}|${fi.lineKey}`;
    let grp = flowGroupsByScope.get(scopeKey);
    if (!grp) {
      grp = [];
      flowGroupsByScope.set(scopeKey, grp);
    }
    grp.push(i);
  }

  for (const grp of flowGroupsByScope.values()) {
    const gLen = grp.length;
    for (let gi = 0; gi < gLen; gi++) {
      const i = grp[gi];
      const A = flowItems[i];
      for (let gj = gi + 1; gj < gLen; gj++) {
        const j = grp[gj];
        const B = flowItems[j];
        // Hai máy ngoài chuyền đặt sát cạnh nhau (không có băng tải) không tự ghép thành 1 làn băng tải
        if (A.isPureFlexMachine && B.isPureFlexMachine) continue;
        const endConnected =
          Math.hypot(A.head.x - B.head.x, A.head.z - B.head.z) <= 0.62 ||
          Math.hypot(A.head.x - B.tail.x, A.head.z - B.tail.z) <= 0.62 ||
          Math.hypot(A.tail.x - B.head.x, A.tail.z - B.head.z) <= 0.62 ||
          Math.hypot(A.tail.x - B.tail.x, A.tail.z - B.tail.z) <= 0.62;
        if (endConnected) {
          unionIdx(i, j);
          continue;
        }
        const teeConnected =
          distPointToPolyXZ(A.head.x, A.head.z, B.pts) <= 0.52 ||
          distPointToPolyXZ(A.tail.x, A.tail.z, B.pts) <= 0.52 ||
          distPointToPolyXZ(B.head.x, B.head.z, A.pts) <= 0.52 ||
          distPointToPolyXZ(B.tail.x, B.tail.z, A.pts) <= 0.52;
        if (teeConnected) {
          unionIdx(i, j);
        }
      }
    }
  }

  const flowByLine = new Map();
  const polysByComp = new Map();
  for (let i = 0; i < flowItems.length; i++) {
    const fi = flowItems[i];
    fi.compId = `${fi.lineKey}::${fi.levelId}::c${findRoot(i)}`;
    if (!flowByLine.has(fi.lineKey)) flowByLine.set(fi.lineKey, []);
    flowByLine.get(fi.lineKey).push(fi);
    if (!polysByComp.has(fi.compId)) polysByComp.set(fi.compId, []);
    polysByComp.get(fi.compId).push(fi);
  }

  const findNearestLaneComp = (wxM, wzM, lineKey, levelId, maxDistM = 2.6, allowedCompIds = null) => {
    const list = flowByLine.get(lineKey) || [];
    let bestComp = null;
    let bestDist = maxDistM;
    for (const fi of list) {
      if (fi.levelId !== levelId) continue;
      if (fi.isReturn || fi.isPureFlexMachine) continue;
      if (allowedCompIds && !allowedCompIds.has(fi.compId)) continue;
      const d = distPointToPolyXZ(wxM, wzM, fi.pts);
      if (d < bestDist) {
        bestDist = d;
        bestComp = fi.compId;
      }
    }
    return bestComp ? { compId: bestComp, distM: bestDist } : null;
  };

  // 2. Gom toàn bộ nguồn Input và các phần tử có gắn nhãn `flowStream` thủ công theo từng khu vạch 5S (lineKey)
  const isInputSourcePart = (p) => {
    if (!p) return false;
    if (isOpPartContract(p) && (p.opRole === 'input')) return true;
    const aid = String(p.assetId || '');
    return aid === 'MCH_LOADER_IN_01' || Boolean(p.traits?.auto_input);
  };

  const orderedLineKeys = [];
  const seenLineKeys = new Set();
  const addLineKey = (lk) => {
    if (!seenLineKeys.has(lk)) {
      seenLineKeys.add(lk);
      orderedLineKeys.push(lk);
    }
  };
  for (const pl of lineIdx.productionLines) addLineKey(pl.lineKey);

  const inputsByLine = new Map();
  const explicitTagsByLine = new Map();
  const hasActorsByLine = new Map();

  const sortedActive = activeParts
    .map((p, idx) => ({ p, idx }))
    .sort((a, b) => (a.p.createdOrder ?? a.idx) - (b.p.createdOrder ?? b.idx));

  for (const { p } of sortedActive) {
    const lInfo = partLineCache.get(p.id);
    const lk = lInfo?.lineKey || DEFAULT_LINE_KEY;
    const isOp = isOpPartContract(p);
    const isIn = isInputSourcePart(p);
    const isCodedMch = isFlexibleMachinePart(p) && Boolean(normalizeLabelKey(p.testCode || p.stationCode));
    if (isOp || isIn || isCodedMch) {
      addLineKey(lk);
      hasActorsByLine.set(lk, true);
    }
    if (isIn) {
      if (!inputsByLine.has(lk)) inputsByLine.set(lk, []);
      inputsByLine.get(lk).push(p);
    }
    const rawFs = String(p.flowStream || '').trim();
    const normFs = normalizeStreamCode(rawFs);
    if (normFs && (isOp || isIn || isCodedMch)) {
      if (!explicitTagsByLine.has(lk)) explicitTagsByLine.set(lk, []);
      explicitTagsByLine.get(lk).push({ part: p, raw: rawFs, norm: normFs });
    }
  }

  if (!orderedLineKeys.length) addLineKey(DEFAULT_LINE_KEY);

  // 3. Dựng danh sách Luồng (streams) cho từng khu vạch 5S
  const streamsByLine = new Map();
  const streamByKey = new Map();
  const allStreams = [];

  for (const lk of orderedLineKeys) {
    const lineEntry = lineIdx.linesByKey.get(lk) || null;
    const lineCode = lk === DEFAULT_LINE_KEY ? 'Chuyền chung' : (lineEntry?.lineCode || lk);
    const isAutoUnnamed = Boolean(lineEntry?.isAutoUnnamed);
    const lineInputs = inputsByLine.get(lk) || [];
    const lineExplicit = explicitTagsByLine.get(lk) || [];

    const clusters = [];
    const clusterByKey = new Map();
    const usedCodes = new Set();

    const getOrCreateCluster = (clusterKey, explicitRaw = '', levelId = '') => {
      let cl = clusterByKey.get(clusterKey);
      if (!cl) {
        cl = {
          clusterKey,
          levelId: levelId || '',
          explicitCode: explicitRaw ? String(explicitRaw).trim() : '',
          explicitNorm: normalizeStreamCode(explicitRaw),
          laneCompIds: new Set(),
          inputPartIds: [],
          anchors: []
        };
        clusterByKey.set(clusterKey, cl);
        clusters.push(cl);
      } else if (explicitRaw && !cl.explicitCode) {
        cl.explicitCode = String(explicitRaw).trim();
        cl.explicitNorm = normalizeStreamCode(explicitRaw);
      }
      if (cl.explicitNorm) usedCodes.add(cl.explicitNorm);
      return cl;
    };

    for (const inp of lineInputs) {
      const lvId = inp.levelId || 'lv-1';
      const wxM = inp.x * 0.001;
      const wzM = inp.y * 0.001;
      const rawFs = String(inp.flowStream || '').trim();
      const normFs = normalizeStreamCode(rawFs);
      const ownFlow = flowByPartId.get(inp.id);
      const nearLane = ownFlow
        ? { compId: ownFlow.compId, distM: 0 }
        : findNearestLaneComp(wxM, wzM, lk, lvId, 2.8);

      let cl = null;
      if (normFs) {
        cl = getOrCreateCluster(`EXPLICIT:${lvId}:${normFs}`, rawFs, lvId);
      } else if (nearLane) {
        cl = getOrCreateCluster(`LANE:${nearLane.compId}`, '', lvId);
      } else {
        // Input thao tác trên bàn (không có băng tải): gộp nếu đứng sát nhau <= 2.6m cùng tầng
        cl = clusters.find(c =>
          c.clusterKey.startsWith('BENCH:') &&
          c.anchors.some(a => a.levelId === lvId && Math.hypot(a.xM - wxM, a.zM - wzM) <= 2.6)
        ) || getOrCreateCluster(`BENCH:${inp.id}`, '', lvId);
      }
      if (nearLane) cl.laneCompIds.add(nearLane.compId);
      cl.inputPartIds.push(inp.id);
      cl.anchors.push({ xM: wxM, zM: wzM, levelId: lvId });
    }

    // Bổ sung các luồng có nhãn `flowStream` thủ công trên OP/Máy kể cả khi chưa gắn lên Input (tách theo tầng)
    for (const ex of lineExplicit) {
      const lvId = ex.part.levelId || 'lv-1';
      const existingByCode = clusters.find(c => c.explicitNorm === ex.norm && (!c.levelId || c.levelId === lvId));
      const cl = existingByCode || getOrCreateCluster(`EXPLICIT:${lvId}:${ex.norm}`, ex.raw, lvId);
      const wxM = ex.part.x * 0.001;
      const wzM = ex.part.y * 0.001;
      const ownFlow = flowByPartId.get(ex.part.id);
      const nearLane = ownFlow
        ? { compId: ownFlow.compId, distM: 0 }
        : findNearestLaneComp(wxM, wzM, lk, lvId, 2.4);
      if (nearLane && !clusters.some(o => o !== cl && o.laneCompIds.has(nearLane.compId))) {
        cl.laneCompIds.add(nearLane.compId);
      }
      cl.anchors.push({ xM: wxM, zM: wzM, levelId: lvId });
    }

    const multiStream = clusters.length >= 2;
    const baseLabel = lk === DEFAULT_LINE_KEY
      ? t('common_line')
      : formatLineLabel(lineCode, isAutoUnnamed);

    const builtStreams = [];
    if (!multiStream) {
      const only = clusters[0] || null;
      const singleRectLv = lineEntry?.rectsByLevel?.size === 1 ? [...lineEntry.rectsByLevel.keys()][0] : '';
      const sObj = {
        streamKey: lk,
        lineKey: lk,
        simLineKey: lk === DEFAULT_LINE_KEY ? '' : lk,
        lineCode,
        levelId: only?.levelId || only?.anchors?.[0]?.levelId || singleRectLv || '',
        streamCode: only?.explicitCode || '',
        normStreamCode: only?.explicitNorm || '',
        label: baseLabel,
        isMultiStream: false,
        isAutoUnnamed,
        laneCompIds: only ? new Set(only.laneCompIds) : new Set(),
        inputPartIds: only ? [...only.inputPartIds] : [],
        anchors: only ? [...only.anchors] : []
      };
      builtStreams.push(sObj);
      streamByKey.set(sObj.streamKey, sObj);
      allStreams.push(sObj);
    } else {
      let autoSeq = 1;
      for (const cl of clusters) {
        let code = cl.explicitCode;
        if (!code) {
          while (usedCodes.has(`IN${autoSeq}`)) autoSeq += 1;
          code = `IN${autoSeq}`;
          usedCodes.add(code);
          autoSeq += 1;
        }
        const normCode = normalizeStreamCode(code);
        const clLv = cl.levelId || cl.anchors?.[0]?.levelId || '';
        let sKey = `${lk}::${normCode}`;
        if (streamByKey.has(sKey) && clLv) {
          sKey = `${lk}::${normCode}@${normalizeStreamCode(clLv)}`;
        }
        const label = lk === DEFAULT_LINE_KEY
          ? `${t('stream_prefix')} ${code}`
          : `${baseLabel} · ${code}`;
        const sObj = {
          streamKey: sKey,
          lineKey: lk,
          simLineKey: lk === DEFAULT_LINE_KEY ? '' : lk,
          lineCode,
          levelId: clLv,
          streamCode: code,
          normStreamCode: normCode,
          label,
          isMultiStream: true,
          isAutoUnnamed,
          laneCompIds: new Set(cl.laneCompIds),
          inputPartIds: [...cl.inputPartIds],
          anchors: [...cl.anchors]
        };
        builtStreams.push(sObj);
        streamByKey.set(sObj.streamKey, sObj);
        allStreams.push(sObj);
      }
    }
    streamsByLine.set(lk, builtStreams);

    // 3b. Gán cả cụm làn băng tải nối tiếp (VD: Chặng 2 Multi-Jig đứng thẳng hàng sau Chặng 1) vào đúng luồng sở hữu cùng tầng
    // để không bao giờ bị xé đôi 1 cụm băng tải sang luồng song song ở làn bên cạnh hoặc nhảy nhầm tầng!
    if (builtStreams.length >= 2) {
      const lineFlows = flowByLine.get(lk) || [];
      const ownedComps = new Set();
      for (const s of builtStreams) {
        for (const cid of s.laneCompIds) ownedComps.add(cid);
      }
      const unownedCompIds = [...new Set(lineFlows.map(fi => fi.compId))].filter(cid => !ownedComps.has(cid));
      for (const uCid of unownedCompIds) {
        const uFlows = (polysByComp.get(uCid) || []).filter(fi => !fi.isReturn && !fi.isPureFlexMachine);
        const uList = uFlows.length ? uFlows : (polysByComp.get(uCid) || []);
        if (!uList.length) continue;
        // Tìm điểm đầu (head) của cụm chưa sở hữu cùng levelId: đầu có tọa độ xa/gần đuôi các làn đã có nhất
        let bestS = null;
        let bestScore = Infinity;
        for (const s of builtStreams) {
          let score = Infinity;
          for (const ownedCid of s.laneCompIds) {
            const oList = (polysByComp.get(ownedCid) || []).filter(fi => !fi.isReturn && !fi.isPureFlexMachine);
            for (const ofi of oList) {
              const oHead = ofi.head;
              const oTail = ofi.tail;
              const dx = oTail.x - oHead.x;
              const dz = oTail.z - oHead.z;
              const oLen = Math.hypot(dx, dz) || 1;
              const tx = dx / oLen;
              const tz = dz / oLen;
              const nx = -tz;
              const nz = tx;
              for (const ufi of uList) {
                if (ofi.levelId !== ufi.levelId) continue;
                const dTailToHead = Math.hypot(ufi.head.x - oTail.x, ufi.head.z - oTail.z);
                const relX = ufi.head.x - oTail.x;
                const relZ = ufi.head.z - oTail.z;
                const fwdProj = relX * tx + relZ * tz;
                const latOff = Math.abs(relX * nx + relZ * nz);
                // Ưu tiên cực mạnh đoạn băng tải nối tiếp thẳng hàng ngay phía trước đuôi luồng (VD: chặng 2 Multi-Jig!)
                const alignedBonus = (fwdProj >= -0.35 && fwdProj <= 4.5 && latOff <= 1.25) ? -6.0 : 0;
                const dPoly = Math.min(
                  dTailToHead,
                  distPointToPolyXZ(ufi.head.x, ufi.head.z, ofi.pts),
                  distPointToPolyXZ(ufi.tail.x, ufi.tail.z, ofi.pts)
                );
                const candScore = dPoly + alignedBonus;
                if (candScore < score) score = candScore;
              }
            }
          }
          if (score < bestScore) {
            bestScore = score;
            bestS = s;
          }
        }
        if (bestS) {
          bestS.laneCompIds.add(uCid);
        }
      }
    }
  }

  const resolvePartStream = (part) => {
    if (!part) return null;
    const lInfo = partLineCache.has(part.id) ? partLineCache.get(part.id) : lineIdx.resolvePartLine(part);
    const lk = lInfo?.lineKey || DEFAULT_LINE_KEY;
    const lineStreams = streamsByLine.get(lk);
    if (!lineStreams || !lineStreams.length) {
      return {
        streamKey: lk,
        lineKey: lk,
        simLineKey: lInfo?.lineKey || '',
        lineCode: lInfo?.lineCode || (lk === DEFAULT_LINE_KEY ? t('common_line') : lk),
        streamCode: '',
        normStreamCode: '',
        label: lInfo?.lineCode ? formatLineLabel(lInfo.lineCode, lInfo.isAutoUnnamed) : t('common_line'),
        isMultiStream: false
      };
    }
    if (lineStreams.length === 1) return lineStreams[0];

    // 1. Ưu tiên tuyệt đối nhãn `flowStream` khớp tầng trước, rồi mới tới nhãn cùng tên
    const lvId = part.levelId || 'lv-1';
    const normFs = normalizeStreamCode(part.flowStream || '');
    if (normFs) {
      const exactSameLevel = lineStreams.find(s => s.normStreamCode === normFs && (!s.levelId || s.levelId === lvId));
      if (exactSameLevel) return exactSameLevel;
      const exact = lineStreams.find(s => s.normStreamCode === normFs);
      if (exact) return exact;
    }

    // 2. Nếu chính thiết bị thuộc 1 làn băng tải đã gắn với 1 luồng duy nhất
    const ownFlow = flowByPartId.get(part.id);
    if (ownFlow) {
      const owners = lineStreams.filter(s => s.laneCompIds.has(ownFlow.compId));
      if (owners.length === 1) return owners[0];
    }

    // 3. Tìm làn băng tải gần nhất (<= 2.6m) cùng tầng có chủ sở hữu duy nhất
    const wxM = (part.x || 0) * 0.001;
    const wzM = (part.y || 0) * 0.001;
    const nearLane = findNearestLaneComp(wxM, wzM, lk, lvId, 2.6);
    if (nearLane) {
      const owners = lineStreams.filter(s => s.laneCompIds.has(nearLane.compId));
      if (owners.length === 1) return owners[0];
    }

    // 4. Fallback hình học: gần nhất với đường băng tải thuộc luồng hoặc điểm Input của luồng
    let bestStream = lineStreams[0];
    let bestDist = Infinity;
    for (const s of lineStreams) {
      let dMin = Infinity;
      for (const compId of s.laneCompIds) {
        const fis = polysByComp.get(compId) || [];
        for (const fi of fis) {
          if (fi.levelId !== lvId) continue;
          const d = distPointToPolyXZ(wxM, wzM, fi.pts);
          if (d < dMin) dMin = d;
        }
      }
      for (const a of s.anchors) {
        if (a.levelId !== lvId) continue;
        const d = Math.hypot(wxM - a.xM, wzM - a.zM);
        if (d < dMin) dMin = d;
      }
      if (dMin < bestDist) {
        bestDist = dMin;
        bestStream = s;
      }
    }
    return bestStream;
  };

  return {
    lineIdx,
    streamsByLine,
    streamByKey,
    streams: allStreams,
    resolvePartStream
  };
}

/**
 * Tách riêng hoàn toàn Lưu trình cho từng Luồng Input / Chuyền (factory.lineRoutings[streamKey]).
 * - Chuyền có 1 làn Input giữ nguyên key = lineKey ('L1').
 * - Chuyền có >= 2 làn Input độc lập trong cùng 1 vạch 5S tự tách thành 'L1::IN1', 'L1::IN2'...
 * KHÔNG gộp nhiều chuyền hay nhiều luồng độc lập vào 1 đồ thị chung!
 */
export function buildLineRoutingsFromOperators(
  parts = [],
  existingLineRoutings = null,
  floorMarkings = null,
  legacyRouting = null,
  forceTargetKey = null
) {
  const lineIdx = buildLineZonesIndex(floorMarkings || [], parts || []);
  const streamIdx = buildInputStreamsIndex(parts || [], floorMarkings || [], lineIdx);
  const prevMap = (existingLineRoutings && typeof existingLineRoutings === 'object') ? existingLineRoutings : {};
  const actorsByStream = new Map();
  const metaByStream = new Map();

  for (const s of streamIdx.streams) {
    actorsByStream.set(s.streamKey, []);
    metaByStream.set(s.streamKey, s);
  }

  for (const p of parts || []) {
    if (!p || p.lineId === 'line-struct' || p.id === '__ghost__') continue;
    const isOp = isOpPartContract(p);
    const isCodedMch = !isOp && isFlexibleMachinePart(p) && Boolean(normalizeLabelKey(p.testCode || p.stationCode));
    if (!isOp && !isCodedMch) continue;
    const sInfo = streamIdx.resolvePartStream(p);
    const sk = sInfo?.streamKey || DEFAULT_LINE_KEY;
    if (!actorsByStream.has(sk)) actorsByStream.set(sk, []);
    actorsByStream.get(sk).push(p);
    if (sInfo && !metaByStream.has(sk)) metaByStream.set(sk, sInfo);
  }

  if (!actorsByStream.size) {
    actorsByStream.set(DEFAULT_LINE_KEY, []);
  }

  const nextMap = {};
  for (const [sk, streamActors] of actorsByStream.entries()) {
    const meta = metaByStream.get(sk) || null;
    const baseLineKey = meta?.lineKey || extractBaseLineKey(sk) || DEFAULT_LINE_KEY;
    const existing = prevMap[sk] ? ensureRoutingGraph(prevMap[sk]) : null;
    const forceThis = forceTargetKey === 'ALL' || forceTargetKey === sk || forceTargetKey === baseLineKey;
    if (existing && existing.autoSync === false && !forceThis) {
      nextMap[sk] = {
        ...existing,
        lineKey: sk,
        baseLineKey,
        lineCode: meta?.lineCode || existing.lineCode || baseLineKey,
        streamCode: meta?.streamCode || existing.streamCode || '',
        streamLabel: meta?.label || existing.streamLabel || sk
      };
      continue;
    }
    // Khi tách 1 chuyền L1 thành L1::IN1 / L1::IN2, chỉ kế thừa seed của đúng streamKey (hoặc legacyRouting nếu chỉ có 1 stream)
    const seed = existing || (actorsByStream.size === 1 && legacyRouting ? ensureRoutingGraph(legacyRouting) : null);
    const built = streamActors.length
      ? buildRoutingFromOperators(streamActors, seed, null)
      : (existing || createDefaultRouting());
    built.lineKey = sk;
    built.baseLineKey = baseLineKey;
    built.lineCode = meta?.lineCode || baseLineKey;
    built.streamCode = meta?.streamCode || '';
    built.streamLabel = meta?.label || (meta?.lineCode ? `Chuyền ${meta.lineCode}` : sk);
    for (const nd of built.nodes || []) {
      nd.lineKey = sk;
    }
    nextMap[sk] = built;
  }

  // Giữ lại các lưu trình tùy chỉnh thủ công (autoSync === false) của những chuyền/luồng vẫn còn tồn tại trên vạch sàn
  for (const [sk, rt] of Object.entries(prevMap)) {
    const baseLk = extractBaseLineKey(sk);
    const stillValid = sk === DEFAULT_LINE_KEY || streamIdx.streamByKey.has(sk) ||
      (!sk.includes('::') && lineIdx.linesByKey.has(sk) && !streamIdx.streams.some(s => s.lineKey === sk && s.isMultiStream)) ||
      (sk.includes('::') && lineIdx.linesByKey.has(baseLk) && streamIdx.streamByKey.has(sk));
    if (!nextMap[sk] && rt && rt.autoSync === false && stillValid) {
      nextMap[sk] = ensureRoutingGraph(rt);
      nextMap[sk].lineKey = sk;
    }
  }

  return nextMap;
}

export function ensureLineRoutings(factory) {
  if (!factory) return { [DEFAULT_LINE_KEY]: createDefaultRouting() };
  if (!factory.lineRoutings || typeof factory.lineRoutings !== 'object' || !Object.keys(factory.lineRoutings).length) {
    factory.lineRoutings = buildLineRoutingsFromOperators(
      factory.parts || [],
      null,
      factory.floorMarkings || [],
      factory.routing || null,
      null
    );
  } else {
    for (const [lk, rt] of Object.entries(factory.lineRoutings)) {
      const clean = ensureRoutingGraph(rt);
      clean.lineKey = lk;
      clean.baseLineKey = rt?.baseLineKey || extractBaseLineKey(lk);
      clean.lineCode = rt?.lineCode || clean.baseLineKey || lk;
      clean.streamCode = rt?.streamCode || '';
      clean.streamLabel = rt?.streamLabel || '';
      factory.lineRoutings[lk] = clean;
    }
  }
  return factory.lineRoutings;
}

export function getRoutingForLine(factory, lineKey = '') {
  const map = factory?.lineRoutings;
  const k = lineKey ? normalizeLabelKey(lineKey) : DEFAULT_LINE_KEY;
  if (map && typeof map === 'object') {
    if (map[k]) return ensureRoutingGraph(map[k]);
    if (lineKey && map[lineKey]) return ensureRoutingGraph(map[lineKey]);
    if (k.includes('::')) {
      const baseK = extractBaseLineKey(k);
      if (baseK && map[baseK]) return ensureRoutingGraph(map[baseK]);
    }
    // Wave 45D (C1): tương thích ngược khi mã chuyền chuyển đổi giữa dạng đơn tầng (CODE) và đa tầng (CODE@LV-x) hoặc tên chứa dấu '/' cũ
    if (k.includes('@')) {
      const plainK = k.split('@')[0];
      if (plainK && map[plainK]) return ensureRoutingGraph(map[plainK]);
    } else if (k && k !== DEFAULT_LINE_KEY) {
      const slashPrefix = `${k}/`;
      const atPrefix = `${k}@`;
      const matchedAt = [];
      for (const mk of Object.keys(map)) {
        const nmk = normalizeLabelKey(mk);
        if (nmk.startsWith(slashPrefix) && map[mk]) return ensureRoutingGraph(map[mk]);
        if (nmk.startsWith(atPrefix) && map[mk]) matchedAt.push(map[mk]);
      }
      if (matchedAt.length === 1) return ensureRoutingGraph(matchedAt[0]);
    }
    if (!lineKey && map[DEFAULT_LINE_KEY]) return ensureRoutingGraph(map[DEFAULT_LINE_KEY]);
    // Tuyệt đối không lấy nhầm lưu trình của chuyền khác!
    return createDefaultRouting();
  }
  return ensureRoutingGraph(factory?.routing);
}

/**
 * Thống kê toàn bộ tài nguyên sử dụng của 1 chuyền (hoặc Toàn xưởng / Ngoài chuyền):
 * - Tổng số mét từng loại băng tải + phụ kiện đã lắp
 * - Tổng số OP & phân tách theo vai trò (Input / Công đoạn / Test / Output / Xếp Pallet)
 * - Số lượng từng loại máy, bàn thao tác, xe vận chuyển, pallet & thùng liệu
 */
export function computeLineResourceSummary(parts = [], floorMarkings = [], scopeKey = 'ALL') {
  const lineIdx = buildLineZonesIndex(floorMarkings || [], parts || []);
  const activeParts = (parts || []).filter(p => p && p.lineId !== 'line-struct' && p.id !== '__ghost__');
  const normScope = scopeKey && scopeKey !== 'ALL' && scopeKey !== '__OUTSIDE__'
    ? normalizeLabelKey(scopeKey)
    : scopeKey;

  const lineCountMap = new Map();
  let outsideCount = 0;
  const partLineMap = new Map();

  for (const p of activeParts) {
    const isVeh = isVehicleCapablePart(p);
    const info = isVeh ? null : lineIdx.resolvePartLine(p);
    const lk = info?.lineKey || '__OUTSIDE__';
    partLineMap.set(p.id, lk);
    if (lk === '__OUTSIDE__') {
      outsideCount += 1;
    } else {
      lineCountMap.set(lk, (lineCountMap.get(lk) || 0) + 1);
    }
  }

  const lineTabs = [{ key: 'ALL', label: t('all_factory'), count: activeParts.length, targetUph: 0, taktSec: null }];
  const seenTabKeys = new Set();
  for (const pl of lineIdx.productionLines) {
    seenTabKeys.add(pl.lineKey);
    lineTabs.push({
      key: pl.lineKey,
      label: formatLineLabel(pl.lineCode, pl.isAutoUnnamed),
      code: pl.lineCode,
      count: lineCountMap.get(pl.lineKey) || 0,
      targetUph: pl.targetUph || 0,
      taktSec: pl.taktSec || null
    });
  }
  for (const entry of lineIdx.linesByKey.values()) {
    if (seenTabKeys.has(entry.lineKey)) continue;
    if (!entry.isAutoUnnamed || entry.targetUph > 0) {
      seenTabKeys.add(entry.lineKey);
      lineTabs.push({
        key: entry.lineKey,
        label: formatLineLabel(entry.lineCode, entry.isAutoUnnamed),
        code: entry.lineCode,
        count: lineCountMap.get(entry.lineKey) || 0,
        targetUph: entry.targetUph || 0,
        taktSec: entry.taktSec || null
      });
    }
  }
  if (outsideCount > 0 || lineTabs.length > 1) {
    lineTabs.push({ key: '__OUTSIDE__', label: t('outside_line'), count: outsideCount, targetUph: 0, taktSec: null });
  }

  const scopedParts = normScope === 'ALL'
    ? activeParts
    : activeParts.filter(p => partLineMap.get(p.id) === normScope);

  const convMap = new Map();
  const mchMap = new Map();
  const wsMap = new Map();
  const vehMap = new Map();
  const cntMap = new Map();
  const jigMap = new Map();
  const opByRole = { input: 0, station: 0, test: 0, output: 0, packing: 0 };
  const opStationCodes = [];
  let totalConveyorMeters = 0;
  let totalOperators = 0;

  const classifyConveyor = (p) => {
    const aid = String(p.assetId || '');
    const nm = String(p.name || '').toLowerCase();
    if (aid === 'CNV_JIG_XFER_CROSS_01') return { key: 'cnv_jig_xfer_cross', name: getLocalizedConvGroup('cnv_jig_xfer_cross', 'Băng tải chuyển Jig ngang 90°') };
    if (aid === 'CNV_JIG_RETURN_HORIZ_01') return { key: 'cnv_jig_return_horiz', name: getLocalizedConvGroup('cnv_jig_return_horiz', 'Băng tải hồi Jig dọc (SMT)') };
    if (aid === 'CNV_JIG_RETURN_01' || nm.includes('hồi jig')) return { key: 'cnv_jig_return', name: getLocalizedConvGroup('cnv_jig_return', 'Băng tải hồi Jig') };
    if (aid === 'CNV_PTH_CHAIN_01') return { key: 'cnv_pth_chain', name: getLocalizedConvGroup('cnv_pth_chain', 'Băng tải PTH 2 dây xích') };
    if (aid === 'CNV_WHEEL_MANUAL_01') return { key: 'cnv_wheel_manual', name: getLocalizedConvGroup('cnv_wheel_manual', 'Băng tải bánh xe đen (Đẩy tay)') };
    if (aid === 'CNV_BALL_TRANSFER_01') return { key: 'cnv_ball_transfer', name: getLocalizedConvGroup('cnv_ball_transfer', 'Bàn băng tải bi lăn (Đẩy tay)') };
    if (aid === 'JIG_LIFTER_01' || p.lifterMode) return { key: 'jig_lifter', name: getLocalizedConvGroup('jig_lifter', 'Bàn nâng hạ Lifter Jig'), isUnitOnly: true };
    if (aid.includes('CURVE') || nm.includes('cong') || nm.includes('cua')) return { key: 'cnv_curve', name: getLocalizedConvGroup('cnv_curve', 'Băng tải cong') };
    if (aid.includes('ROLLER') || nm.includes('con lăn')) return { key: 'cnv_roller', name: getLocalizedConvGroup('cnv_roller', 'Băng tải con lăn') };
    if (aid.includes('DOUBLE') || nm.includes('2 tầng')) return { key: 'cnv_double', name: getLocalizedConvGroup('cnv_double', 'Băng tải 2 tầng') };
    if (aid.includes('MESH') || nm.includes('lưới')) return { key: 'cnv_mesh', name: getLocalizedConvGroup('cnv_mesh', 'Băng tải lưới') };
    return { key: 'cnv_belt', name: getLocalizedConvGroup('cnv_belt', 'Băng tải phẳng') };
  };

  const cleanGroupName = (p, fallback) => {
    if (p.assetId) {
      const loc = getLocalizedAssetName(p, false);
      if (loc) return loc;
    }
    const raw = String(p.name || p.tplId || fallback).trim();
    // Gộp các bản sao có đuôi "-C", "#1", "#2" thành cùng 1 loại thiết bị gọn gàng
    return raw.replace(/\s*(#\d+|-\s*C\d*|\(\d+m.*\))$/i, '').trim() || fallback;
  };

  const bumpMap = (map, key, name, extra = {}) => {
    let row = map.get(key);
    if (!row) {
      row = { key, name, count: 0, totalCapacity: 0, roofLabels: [] };
      map.set(key, row);
    }
    row.count += 1;
    if (extra.capacity) row.totalCapacity += extra.capacity;
    if (extra.roofLabel && !row.roofLabels.includes(extra.roofLabel)) row.roofLabels.push(extra.roofLabel);
  };

  for (const p of scopedParts) {
    const aid = String(p.assetId || '');
    if (isCrowdGroupPart(p) || isWaypointPinPart(p)) continue;
    const isOp = isOpPartContract(p);
    if (isOp) {
      totalOperators += 1;
      const r = p.opRole || 'station';
      if (r in opByRole) opByRole[r] += 1;
      else opByRole.station += 1;
      if (p.stationCode) opStationCodes.push(String(p.stationCode).trim());
      continue;
    }

    if (isVehicleCapablePart(p) || isElevatorPart(p)) {
      const gName = cleanGroupName(p, isElevatorPart(p) ? 'Thang máy chở hàng' : 'Xe vận chuyển');
      bumpMap(vehMap, `${aid || p.tplId || gName}`, gName);
      continue;
    }

    const isConv = aid.startsWith('CNV_') || aid === 'JIG_LIFTER_01' || p.shape === 'conveyor' || p.moduleId === 'belt_conveyor_1m';
    if (isConv) {
      const cInfo = classifyConveyor(p);
      let row = convMap.get(cInfo.key);
      if (!row) {
        row = {
          key: cInfo.key,
          name: cInfo.name,
          isUnitOnly: Boolean(cInfo.isUnitOnly),
          totalMeters: 0,
          count: 0,
          accessories: { shelf: 0, trough: 0, lamp: 0, sop: 0, guide: 0, endSensor: 0 }
        };
        convMap.set(cInfo.key, row);
      }
      row.count += 1;
      if (!cInfo.isUnitOnly) {
        const lenM = Math.max(0, Number(p.l || 1000) * 0.001);
        row.totalMeters += lenM;
        totalConveyorMeters += lenM;
      }
      const acc = p.accessories;
      if (acc) {
        if (acc.shelf?.left || acc.shelf?.right) row.accessories.shelf += (acc.shelf.left ? 1 : 0) + (acc.shelf.right ? 1 : 0);
        if (acc.trough?.left || acc.trough?.right) row.accessories.trough += (acc.trough.left ? 1 : 0) + (acc.trough.right ? 1 : 0);
        if (acc.lamp?.on) row.accessories.lamp += 1;
        if (acc.sopBar?.on || acc.sop?.left || acc.sop?.right) row.accessories.sop += 1;
        if (acc.guide?.left || acc.guide?.right) row.accessories.guide += 1;
        if (acc.endSensor?.on) row.accessories.endSensor += 1;
        if (acc.jigLoop?.enabled && Number(acc.jigLoop.count) > 0) {
          const jId = acc.jigLoop.jigType || 'JIG_ASM_TRAY_01';
          const jMeta = LINE_JIG_BY_ID[jId];
          const jCount = Math.max(1, Math.round(Number(acc.jigLoop.count) || 8));
          const jName = getLocalizedJigType(jId, jMeta)?.name || jId;
          let jRow = jigMap.get(jId);
          if (!jRow) {
            jRow = { key: jId, name: jName, count: 0, totalCapacity: 0, roofLabels: [] };
            jigMap.set(jId, jRow);
          }
          jRow.count += jCount;
        }
      }
      continue;
    }

    if (aid.startsWith('JIG_') && !aid.includes('LIFTER') && !aid.includes('INVERTER')) {
      const jMeta = LINE_JIG_BY_ID[aid];
      const gName = jMeta ? jMeta.name : cleanGroupName(p, 'Jig / Khay mang');
      bumpMap(jigMap, aid, gName);
      continue;
    }

    const isMch = aid.startsWith('MCH_') || aid.startsWith('LGC_') || p.shape === 'machine' || p.shape === 'oven' || p.shape === 'robot' || Boolean(p.testCode);
    if (isMch) {
      const gName = cleanGroupName(p, 'Máy sản xuất');
      bumpMap(mchMap, `${aid || p.tplId || gName}`, gName, { roofLabel: String(p.roofLabel || '').trim() });
      continue;
    }

    const isWs = aid.startsWith('STN_') || p.shape === 'workstation' || p.shape === 'chair' || p.shape === 'stool';
    if (isWs) {
      const gName = cleanGroupName(p, 'Bàn thao tác');
      bumpMap(wsMap, `${aid || p.tplId || gName}`, gName, { roofLabel: String(p.roofLabel || '').trim() });
      continue;
    }

    if (isContainerCapablePart(p) || aid.startsWith('CNT_') || aid.startsWith('STR_')) {
      const gName = cleanGroupName(p, 'Vật chứa / Pallet');
      bumpMap(cntMap, `${aid || p.tplId || gName}`, gName, { capacity: Number(p.capacity || 0) });
      continue;
    }

    const gName = cleanGroupName(p, 'Thiết bị khác');
    bumpMap(mchMap, `${aid || p.tplId || gName}`, gName, { roofLabel: String(p.roofLabel || '').trim() });
  }

  const conveyors = Array.from(convMap.values()).map(r => ({
    ...r,
    totalMeters: Math.round(r.totalMeters * 100) / 100
  }));
  const machines = Array.from(mchMap.values()).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  const workstations = Array.from(wsMap.values()).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  const vehicles = Array.from(vehMap.values()).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  const containers = Array.from(cntMap.values()).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  const jigs = Array.from(jigMap.values()).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));

  return {
    scopeKey: normScope || 'ALL',
    lineTabs,
    conveyors,
    jigs,
    operators: {
      total: totalOperators,
      byRole: opByRole,
      stationCodes: opStationCodes
    },
    machines,
    workstations,
    vehicles,
    containers,
    totals: {
      totalConveyorMeters: Math.round(totalConveyorMeters * 100) / 100,
      totalOperators,
      totalMachines: machines.reduce((s, x) => s + x.count, 0),
      totalWorkstations: workstations.reduce((s, x) => s + x.count, 0),
      totalVehicles: vehicles.reduce((s, x) => s + x.count, 0),
      totalContainers: containers.reduce((s, x) => s + x.count, 0),
      totalParts: scopedParts.length
    },
    _scopedParts: scopedParts,
    _partLineMap: partLineMap,
    _lineIndex: lineIdx
  };
}

/**
 * Tính toán Cân bằng chuyền (Line Balance — LBE %, Takt Time, Nút thắt Yamazumi)
 * cùng danh sách thực thể chỉnh sửa trực tiếp (Băng tải, OP, Máy, Xe, Pallet/Thùng)
 * cho Control Panel trung tâm (tối ưu O(N) cho xưởng 100+ chuyền).
 */
export function computeLineBalanceData(parts = [], floorMarkings = [], scopeKey = 'ALL', precomputedSummary = null) {
  const wantedScope = scopeKey && scopeKey !== 'ALL' && scopeKey !== '__OUTSIDE__'
    ? normalizeLabelKey(scopeKey)
    : (scopeKey || 'ALL');
  const summary = (precomputedSummary && precomputedSummary.scopeKey === wantedScope)
    ? precomputedSummary
    : computeLineResourceSummary(parts, floorMarkings, wantedScope);
  const normScope = summary.scopeKey || 'ALL';
  const lineIdx = summary._lineIndex || buildLineZonesIndex(floorMarkings || [], parts || []);
  const scopedParts = summary._scopedParts || [];
  const partLineMap = summary._partLineMap || new Map();

  let targetUph = 0;
  if (normScope !== 'ALL' && normScope !== '__OUTSIDE__') {
    const lineEntry = lineIdx.linesByKey.get(normScope);
    targetUph = Number(lineEntry?.targetUph || 0);
  } else if (normScope === 'ALL') {
    // Nếu toàn xưởng có duy nhất 1 chuyền hoặc nhiều chuyền cùng UPH, gợi ý UPH của chuyền đầu tiên có thiết lập
    const withUph = Array.from(lineIdx.linesByKey.values()).filter(e => e.targetUph > 0);
    if (withUph.length === 1) targetUph = withUph[0].targetUph;
  }
  const taktSec = computeTaktSecFromUph(targetUph);

  const conveyorParts = [];
  const operatorParts = [];
  const machineParts = [];
  const vehicleParts = [];
  const containerParts = [];
  const stations = [];

  const ROLE_ORDER = { input: 0, station: 1, machine: 2, test: 3, output: 4, packing: 5 };

  for (const p of scopedParts) {
    if (isCrowdGroupPart(p) || isWaypointPinPart(p)) continue;
    const aid = String(p.assetId || '');
    const lk = partLineMap.get(p.id) || '__OUTSIDE__';
    if (isOpPartContract(p)) {
      operatorParts.push(p);
      const rawCt = Math.max(0.2, Number(p.cycleTimeSec || 5));
      const effPct = Math.max(10, Math.min(200, Number(p.efficiencyPct ?? 100)));
      const failPct = Math.max(0, Math.min(100, Number(p.failRatePct ?? 0)));
      const effCt = Math.round((rawCt * 100 / effPct) * 100) / 100;
      const role = p.opRole || 'station';
      const code = String(p.stationCode || (role === 'input' ? 'IN' : role === 'output' ? 'OUT' : role === 'packing' ? 'PK' : 'OP')).trim();
      stations.push({
        partId: p.id,
        kind: 'op',
        code,
        name: String(p.name || 'Công nhân').trim(),
        role,
        rawCtSec: rawCt,
        ctSec: effCt,
        effPct,
        failPct,
        manualCycleTime: Boolean(p.manualCycleTime),
        machineMode: null,
        lineKey: lk,
        x: Number(p.x || 0),
        y: Number(p.y || 0),
        _order: ROLE_ORDER[role] ?? 1
      });
      continue;
    }
    if (isVehicleCapablePart(p)) {
      vehicleParts.push(p);
      continue;
    }
    const isConv = aid.startsWith('CNV_') || aid === 'JIG_LIFTER_01' || p.shape === 'conveyor' || p.moduleId === 'belt_conveyor_1m';
    if (isConv) {
      conveyorParts.push(p);
      continue;
    }
    if (isFlexibleMachinePart(p) || aid.startsWith('MCH_') || p.shape === 'machine' || p.shape === 'oven' || Boolean(p.testCode)) {
      machineParts.push(p);
      if (isFlexibleMachinePart(p) || isCycleTimeControllablePart(p)) {
        const testLike = isTestLikeMachinePart(p);
        const mMode = p.machineMode || 'inline';
        const defaultHandling = mMode === 'offline' ? 1 : 0;
        const baseCt = testLike
          ? Math.max(0.2, Number(p.testTimeSec ?? p.cycleTimeSec ?? 3) + Number(p.handlingTimeSec ?? defaultHandling))
          : Math.max(0.2, Number(p.cycleTimeSec ?? p.testTimeSec ?? 4));
        const effPct = Math.max(10, Math.min(200, Number(p.efficiencyPct ?? 100)));
        const failPct = Math.max(0, Math.min(100, Number(p.failRatePct ?? 0)));
        const effCt = Math.round((baseCt * 100 / effPct) * 100) / 100;
        const code = String(p.testCode || p.roofLabel || p.stationCode || p.name || 'MCH').trim().slice(0, 14);
        stations.push({
          partId: p.id,
          kind: 'machine',
          code,
          name: String(p.name || 'Máy tự động').trim(),
          role: testLike ? 'test' : 'machine',
          rawCtSec: Math.round(baseCt * 100) / 100,
          ctSec: effCt,
          effPct,
          failPct,
          manualCycleTime: Boolean(p.manualCycleTime),
          machineMode: mMode,
          lineKey: lk,
          x: Number(p.x || 0),
          y: Number(p.y || 0),
          _order: testLike ? 3 : 2
        });
      }
      continue;
    }
    if (isContainerCapablePart(p) || aid.startsWith('CNT_') || aid.startsWith('STR_')) {
      containerParts.push(p);
    }
  }

  stations.sort((a, b) => (a._order - b._order) || (a.x - b.x) || (a.y - b.y) || a.code.localeCompare(b.code));
  conveyorParts.sort((a, b) => ((partLineMap.get(a.id) || '').localeCompare(partLineMap.get(b.id) || '')) || (Number(a.x || 0) - Number(b.x || 0)));
  operatorParts.sort((a, b) => ((ROLE_ORDER[a.opRole || 'station'] ?? 1) - (ROLE_ORDER[b.opRole || 'station'] ?? 1)) || (Number(a.x || 0) - Number(b.x || 0)));
  machineParts.sort((a, b) => (Number(a.x || 0) - Number(b.x || 0)) || String(a.name || '').localeCompare(String(b.name || '')));

  // Chia tải chu kỳ hiệu dụng cho các cụm máy Offline song song dùng chung mã trạm (VD: 2 máy Test T1 chạy song song -> C.T hiệu dụng giảm còn 1/2)
  const parallelOfflineCounts = new Map();
  for (const st of stations) {
    if (st.kind === 'machine' && st.machineMode === 'offline' && st.code && st.lineKey && st.lineKey !== '__OUTSIDE__') {
      const pKey = `${st.lineKey}::${normalizeLabelKey(st.code)}`;
      parallelOfflineCounts.set(pKey, (parallelOfflineCounts.get(pKey) || 0) + 1);
    }
  }
  for (const st of stations) {
    if (st.kind === 'machine' && st.machineMode === 'offline' && st.code && st.lineKey && st.lineKey !== '__OUTSIDE__') {
      const pKey = `${st.lineKey}::${normalizeLabelKey(st.code)}`;
      const nPar = parallelOfflineCounts.get(pKey) || 1;
      if (nPar > 1) {
        st.parallelCount = nPar;
        st.ctSec = Math.max(0.2, Math.round((st.ctSec / nPar) * 100) / 100);
      }
    }
  }

  const stationCount = stations.length;
  let sumCtSec = 0;
  let maxCtSec = 0;
  let bottleneck = null;
  for (const st of stations) {
    sumCtSec += st.ctSec;
    if (st.ctSec > maxCtSec) {
      maxCtSec = st.ctSec;
      bottleneck = st;
    }
  }
  for (const st of stations) {
    st.isBottleneck = Boolean(bottleneck && maxCtSec > 0 && Math.abs(st.ctSec - maxCtSec) < 0.01);
    st.overTakt = Boolean(taktSec && st.ctSec > taktSec + 0.02);
  }
  const avgCtSec = stationCount > 0 ? Math.round((sumCtSec / stationCount) * 100) / 100 : 0;
  const lbePct = (stationCount > 0 && maxCtSec > 0)
    ? Math.round((sumCtSec / (stationCount * maxCtSec)) * 1000) / 10
    : 0;
  const theoreticalUph = maxCtSec > 0 ? Math.round(3600 / maxCtSec) : 0;

  return {
    scopeKey: normScope,
    targetUph,
    taktSec,
    stations,
    stationCount,
    sumCtSec: Math.round(sumCtSec * 100) / 100,
    maxCtSec: Math.round(maxCtSec * 100) / 100,
    avgCtSec,
    lbePct,
    theoreticalUph,
    bottleneck,
    conveyorParts,
    operatorParts,
    machineParts,
    vehicleParts,
    containerParts
  };
}

export function ensureRoutingGraph(routing) {
  if (!routing) return createDefaultRouting();
  if (Array.isArray(routing.nodes) && routing.nodes.length) {
    const inNode = routing.nodes.find(n => n.type === 'input');
    const out = {
      initialLabel: String(inNode?.outputLabel || routing.initialLabel || 'A0').trim() || 'A0',
      autoSync: routing.autoSync !== false,
      nodes: routing.nodes.map((n, idx) => ({
        id: n.id || `fn-${idx + 1}`,
        type: n.type || 'process',
        lineKey: String(n.lineKey ?? ''),
        x: Number(n.x ?? (40 + idx * 190)),
        y: Number(n.y ?? 130),
        opLabels: String(n.opLabels ?? ''),
        outputLabel: String(n.outputLabel ?? ''),
        ngOutputLabel: String(n.ngOutputLabel ?? 'NG'),
        passRatePct: Math.max(0, Math.min(100, Number(n.passRatePct ?? 100))),
        shape: n.shape || (n.type === 'decision' ? 'diamond' : n.type === 'input' || n.type === 'output' ? 'pill' : 'rect'),
        color: n.color || STEP_PALETTE[(idx % (STEP_PALETTE.length - 1)) + 1]
      })),
      edges: Array.isArray(routing.edges) ? routing.edges.map((e, i) => ({
        id: e.id || `fe-${i + 1}`,
        from: e.from,
        fromPort: e.fromPort || 'right',
        to: e.to,
        toPort: e.toPort || 'left',
        branch: e.branch === 'ng' ? 'ng' : 'ok'
      })) : []
    };
    if (routing.lineKey !== undefined) out.lineKey = routing.lineKey;
    if (routing.baseLineKey !== undefined) out.baseLineKey = routing.baseLineKey;
    if (routing.lineCode !== undefined) out.lineCode = routing.lineCode;
    if (routing.streamCode !== undefined) out.streamCode = routing.streamCode;
    if (routing.streamLabel !== undefined) out.streamLabel = routing.streamLabel;
    return out;
  }
  if (Array.isArray(routing.steps) && routing.steps.length) {
    const initLbl = String(routing.initialLabel || 'A0').trim() || 'A0';
    const nodes = [
      { id: 'fn-in', type: 'input', x: 40, y: 130, opLabels: 'IN', outputLabel: initLbl, ngOutputLabel: '', passRatePct: 100, shape: 'pill', color: '#06b6d4' }
    ];
    const edges = [];
    let prevId = 'fn-in';
    routing.steps.forEach((st, idx) => {
      const id = st.id || `fn-step-${idx + 1}`;
      const isDec = /test|^t\d/i.test(String(st.opLabels || '')) || idx === routing.steps.length - 1;
      nodes.push({
        id,
        type: isDec ? 'decision' : 'process',
        x: 230 + idx * 195,
        y: isDec ? 118 : 130,
        opLabels: String(st.opLabels || `B${idx + 1}`),
        outputLabel: String(st.outputLabel || `S${idx + 1}`),
        ngOutputLabel: isDec ? 'NG' : '',
        passRatePct: 100,
        shape: isDec ? 'diamond' : 'rect',
        color: st.color || STEP_PALETTE[(idx % (STEP_PALETTE.length - 1)) + 1]
      });
      edges.push({ id: `fe-${idx + 1}`, from: prevId, fromPort: 'right', to: id, toPort: 'left', branch: 'ok' });
      prevId = id;
    });
    const lastOut = String(routing.steps[routing.steps.length - 1]?.outputLabel || 'OK').trim() || 'OK';
    nodes.push({ id: 'fn-ok', type: 'output', x: 230 + routing.steps.length * 195, y: 130, opLabels: 'OUT', outputLabel: lastOut, ngOutputLabel: '', passRatePct: 100, shape: 'pill', color: '#10b981' });
    edges.push({ id: `fe-end`, from: prevId, fromPort: 'right', to: 'fn-ok', toPort: 'left', branch: 'ok' });
    return { initialLabel: initLbl, autoSync: false, nodes, edges };
  }
  return createDefaultRouting();
}

export function getFinalRoutingLabels(routing, lineKey = '') {
  const rt = ensureRoutingGraph(routing);
  const normLine = normalizeLabelKey(lineKey);
  const normBase = normLine.includes('::') ? normalizeLabelKey(extractBaseLineKey(normLine)) : '';
  const outNode = rt.nodes.find(n => n.type === 'output' && normalizeLabelKey(n.opLabels) === 'OUT')
    || rt.nodes.find(n => n.type === 'output');
  const labels = [];
  const addUniq = (s) => {
    const clean = String(s || '').trim();
    if (clean && !labels.some(x => normalizeLabelKey(x) === normalizeLabelKey(clean))) {
      labels.push(clean);
    }
  };
  if (outNode) {
    const incs = rt.edges.filter(e => e.to === outNode.id);
    for (const inc of incs) {
      const src = rt.nodes.find(n => n.id === inc.from);
      if (!src) continue;
      const srcLk = normalizeLabelKey(src.lineKey);
      if (normLine && srcLk && srcLk !== normLine && (!normBase || srcLk !== normBase)) continue;
      addUniq(inc.branch === 'ng' ? (src.ngOutputLabel || 'NG') : (src.outputLabel || outNode.outputLabel || 'OK'));
    }
    if (!labels.length) {
      for (const inc of incs) {
        const src = rt.nodes.find(n => n.id === inc.from);
        if (src) addUniq(inc.branch === 'ng' ? (src.ngOutputLabel || 'NG') : (src.outputLabel || outNode.outputLabel || 'OK'));
      }
    }
    if (!labels.length && outNode.outputLabel) addUniq(outNode.outputLabel);
  }
  if (!labels.length) {
    for (let i = rt.nodes.length - 1; i >= 0; i--) {
      const out = String(rt.nodes[i]?.outputLabel || '').trim();
      if (out) { addUniq(out); break; }
    }
  }
  if (!labels.length) addUniq(rt.initialLabel || 'A0');
  return labels;
}

export function getFinalRoutingLabel(routing, lineKey = '') {
  return getFinalRoutingLabels(routing, lineKey)[0] || 'A0';
}

export function resolveOpRoutingRule(routing, opCode = '', lineKey = '') {
  const rt = ensureRoutingGraph(routing);
  const key = normalizeLabelKey(opCode);
  const normLine = normalizeLabelKey(lineKey);
  const normBase = normLine.includes('::') ? normalizeLabelKey(extractBaseLineKey(normLine)) : '';
  const initLabel = rt.initialLabel || 'A0';
  if (!key) {
    return {
      matched: false, nodeId: null, nodeType: 'process',
      inputStage: initLabel, inputStages: [initLabel],
      outputStage: initLabel, ngOutputStage: 'NG', passRatePct: 100, color: '#cbd5e1', opLabel: ''
    };
  }
  const matchesCode = (n) => splitLabelList(n.opLabels || '').some(l => normalizeLabelKey(l) === key);
  const hasTaggedLines = normLine && rt.nodes.some(n => Boolean(normalizeLabelKey(n.lineKey)));
  const nd = normLine
    ? (rt.nodes.find(n => normalizeLabelKey(n.lineKey) === normLine && matchesCode(n))
       || (normBase ? rt.nodes.find(n => normalizeLabelKey(n.lineKey) === normBase && matchesCode(n)) : null)
       || (!hasTaggedLines ? rt.nodes.find(matchesCode) : null))
    : rt.nodes.find(matchesCode);
  if (!nd) {
    return {
      matched: false, nodeId: null, nodeType: 'process',
      inputStage: '', inputStages: [], outputStage: '', ngOutputStage: 'NG', passRatePct: 100, color: '#94a3b8', opLabel: String(opCode).trim()
    };
  }
  const inEdges = rt.edges.filter(e => e.to === nd.id);
  const inputStages = [];
  const seen = new Set();
  for (const e of inEdges) {
    const src = rt.nodes.find(n => n.id === e.from);
    if (!src) continue;
    const rawLbl = e.branch === 'ng' ? (src.ngOutputLabel || 'NG') : (src.outputLabel || initLabel);
    const clean = String(rawLbl || '').trim();
    const k = normalizeLabelKey(clean);
    if (clean && !seen.has(k)) {
      seen.add(k);
      inputStages.push(clean);
    }
  }
  if (!inputStages.length) {
    inputStages.push(nd.type === 'output' ? getFinalRoutingLabel(rt) : initLabel);
  }
  const outStage = String(nd.outputLabel || inputStages[0] || '').trim() || inputStages[0];
  return {
    matched: true,
    nodeId: nd.id,
    nodeType: nd.type,
    inputStage: inputStages[0],
    inputStages,
    outputStage: outStage,
    ngOutputStage: String(nd.ngOutputLabel || 'NG').trim() || 'NG',
    passRatePct: Math.max(0, Math.min(100, Number(nd.passRatePct ?? 100))),
    color: nd.color || '#22c55e',
    opLabel: String(opCode).trim()
  };
}

const CONTAINER_SHAPES = new Set(['tote', 'pallet', 'pallet_empty', 'rack', 'shelf', 'cart', 'box', 'carton', 'forklift']);
const UNDERRIDE_SHAPES = new Set(['bench', 'table', 'workstation', 'rack', 'shelf', 'cart']);

/**
 * Kiểm tra thiết bị dạng Bàn / Kệ / Xe kệ có gầm thoáng cho phép Robot AGV không tay nâng (Underride) chui xuống gầm nhấc cả bàn/kệ đi
 */
export function isUnderrideLiftablePart(part) {
  if (!part) return false;
  const aid = String(part.assetId || '');
  if (aid.startsWith('VEH_') || aid.startsWith('CNV_') || aid.startsWith('MCH_') || aid.startsWith('OPR_')) return false;
  if (aid.includes('STOOL') || aid.includes('CHAIR') || aid.includes('IONIZER') || aid.includes('SOLDER') || aid.startsWith('STN_LINE_LEADER')) return false;
  if (part.traits?.conveyor_path || part.shape === 'machine' || part.shape === 'oven') return false;
  if (aid.startsWith('STN_BENCH_') || aid.startsWith('STN_ESD_TABLE_') || aid.startsWith('STR_')) return true;
  if (UNDERRIDE_SHAPES.has(part.shape)) return true;
  return false;
}

export function isContainerCapablePart(part) {
  if (!part) return false;
  const aid = String(part.assetId || '');
  const gid = Number(part.groupId || 0);
  if (gid === 1 || gid === 2 || gid === 8) return true;
  if (aid.startsWith('CNT_') || aid.startsWith('STR_') || aid.startsWith('VEH_')) return true;
  if (aid === 'MCH_LOADER_IN_01' || aid === 'MCH_UNLOADER_OUT_01') return true;
  if (CONTAINER_SHAPES.has(part.shape)) return true;
  if (part.category === 'logistics' || part.layer === '6_STORAGE') return true;
  return false;
}

export function getDefaultContainerCapacity(part) {
  if (!part) return 8;
  if (part.containerKind === 'jig' || part.traits?.container_kind === 'jig') {
    return (part.shape === 'cart' || String(part.assetId || '').includes('_CART_')) ? 20 : 10;
  }
  const aid = String(part.assetId || '');
  if (aid === 'CNT_SMT_MAGAZINE_01') return 50;
  if (aid === 'STR_PALLET_RACK_01') return 72;
  if (aid === 'STR_DRY_CABINET_01') return 40;
  if (aid === 'MCH_LOADER_IN_01' || aid === 'MCH_UNLOADER_OUT_01') return 40;
  if (aid.includes('PALLET_CAGE')) return 36;
  if (aid.startsWith('CNT_PALLET_')) return 24;
  if (aid.startsWith('STR_') || part.shape === 'rack' || part.shape === 'shelf') return 24;
  if (part.shape === 'pallet' || part.shape === 'pallet_empty') return 16;
  if (aid.startsWith('VEH_') || part.shape === 'forklift' || part.shape === 'agv' || part.shape === 'cart') return 12;
  if (part.tplId === 'lg-carton' || aid.startsWith('CNT_CARTON_') || part.shape === 'carton') return 10;
  return 8;
}

/**
 * Phân tích nhãn công đoạn tuần tự (VD: "A1" -> vào A0, ra A1; "A2" -> vào A1, ra A2)
 */
export function parseStationSequence(code = 'A1') {
  const clean = String(code || 'A1').trim().toUpperCase().replace(/\s+/g, '');
  const m = clean.match(/^([A-Z]+)(\d+)$/);
  if (!m) {
    return { code: clean || 'A1', prefix: 'A', step: 1, inputStage: 'A0', outputStage: clean || 'A1' };
  }
  const prefix = m[1];
  const step = Math.max(1, parseInt(m[2], 10));
  return {
    code: `${prefix}${step}`,
    prefix,
    step,
    inputStage: `${prefix}${step - 1}`,
    outputStage: `${prefix}${step}`
  };
}

const STEP_PALETTE = ['#cbd5e1', '#22c55e', '#38bdf8', '#a855f7', '#f472b6', '#fb7185'];

export function stageColorHex(stage) {
  const s = String(stage || 'A0').trim().toUpperCase();
  if (s === 'JIG') return '#475569';
  if (s === 'TESTED') return '#f59e0b';
  if (s === 'RAW' || s === 'A0') return '#cbd5e1';
  if (s === 'PCBA') return '#22c55e';
  if (s === 'ASSEMBLED') return '#38bdf8';
  const m = s.match(/^[A-Z]+(\d+)$/);
  if (m) {
    const idx = parseInt(m[1], 10);
    if (idx <= 0) return '#cbd5e1';
    return STEP_PALETTE[((idx - 1) % (STEP_PALETTE.length - 1)) + 1];
  }
  return '#22c55e';
}

export function resolveStageColor(routing, stage) {
  const key = normalizeLabelKey(stage);
  if (key === 'JIG') return '#475569';
  if (key === 'NG') return '#f43f5e';
  const rt = ensureRoutingGraph(routing);
  if (key && key === normalizeLabelKey(rt.initialLabel || 'A0')) return '#cbd5e1';
  for (let i = 0; i < rt.nodes.length; i++) {
    const nd = rt.nodes[i];
    if (key && nd.ngOutputLabel && normalizeLabelKey(nd.ngOutputLabel) === key) {
      return '#f43f5e';
    }
    if (key && normalizeLabelKey(nd.outputLabel || '') === key) {
      return nd.color || STEP_PALETTE[(i % (STEP_PALETTE.length - 1)) + 1];
    }
    const labels = splitLabelList(nd.opLabels || '');
    if (key && labels.some(l => normalizeLabelKey(l) === key)) {
      return nd.color || STEP_PALETTE[(i % (STEP_PALETTE.length - 1)) + 1];
    }
  }
  return stageColorHex(stage);
}

export async function loadAssetContracts(store) {
  const isLocalCompanion = typeof window !== 'undefined' &&
    (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1');
  const urls = isLocalCompanion
    ? ['/api/assets', './assets/manifest.json']
    : ['./assets/manifest.json', '/api/assets'];
  for (const url of urls) {
    try {
      const resp = await fetch(url, { cache: 'no-store' });
      const ct = resp.headers.get('content-type') || '';
      if (!resp.ok) continue;
      if (!url.endsWith('.json') && !ct.includes('application/json')) continue;
      const data = await resp.json();
      const assets = data.assets || [];
      store.setAssetContracts(assets);
      return assets;
    } catch (_) {
      // Thử nguồn kế tiếp (static manifest fallback)
    }
  }
  store.setAssetContracts([]);
  return [];
}

function shapeHintFromContract(c) {
  if (c.parametric?.moduleId) return 'parametric_module';
  const id = String(c.asset_id || '');
  if (c.traits?.wall_opening === 'window' || id === 'FAC_WINDOW_ALU_DARK_01') return 'window';
  if (
    c.traits?.wall_opening === 'door' ||
    id === 'FAC_DOOR_STEEL_DBL_01' ||
    id === 'FAC_DOOR_GLASS_FROST_DBL_01' ||
    id === 'FAC_DOOR_WOOD_SIDELITE_01'
  ) return 'door';
  if (id === 'OPR_CROWD_GROUP_01' || c.traits?.crowd_group) return 'crowd_group';
  if (id === 'FAC_FREIGHT_ELEVATOR_01' || c.traits?.elevator) return 'elevator';
  if (id === 'OPR_MULTI_LOGISTICS_01' || c.traits?.multi_purpose_op) return 'forklift';
  if (id === 'LGC_WAYPOINT_PIN_01' || c.traits?.waypoint_pin) return 'waypoint_pin';
  if (id.startsWith('VEH_AMR_') || id.includes('UNDERRIDE')) return 'agv';
  if (id.startsWith('VEH_')) return 'forklift';
  if (id.startsWith('OPR_')) return 'operator';
  if (id.startsWith('CNT_PALLET_')) return 'pallet';
  if (id.startsWith('CNT_CARTON_')) return 'carton';
  if (id.startsWith('CNT_')) return 'tote';
  if (id.startsWith('STR_') && id.includes('_CART_')) return 'cart';
  if (id.startsWith('STR_')) return 'rack';
  if (id.includes('STOOL') || id.includes('CHAIR')) return 'stool';
  if (id.startsWith('STN_ESD_TABLE') || id === 'STN_SMALL_ESD_TABLE_01' || id === 'STN_LOW_ESD_STAND_01') return 'aux_table';
  if (id.startsWith('STN_IONIZER')) return 'accessory';
  if (id.startsWith('STN_')) return 'workstation';
  if (id.includes('REFLOW') || id.includes('CURING') || id.includes('BURNIN') || id.includes('WAVE_SOLDER')) return 'oven';
  if (id.includes('SCREW_ROBOT') || id.includes('PALLETIZER')) return 'robot';
  if (id.startsWith('MCH_')) return 'machine';
  return 'model';
}

export function isVehicleCapablePart(part, contract = null) {
  if (!part) return false;
  const aid = String(part.assetId || contract?.asset_id || '');
  if (isMultiPurposeOpPart(part, contract)) return true;
  return Boolean(
    aid.startsWith('VEH_') ||
    part.groupId === 2 ||
    contract?.group_id === 2 ||
    part.shape === 'forklift' ||
    part.shape === 'agv' ||
    part.traits?.locomotion ||
    contract?.traits?.locomotion
  );
}

export function isManualPushConveyor(part, contract = null) {
  if (!part) return false;
  const aid = String(part.assetId || contract?.asset_id || '');
  const tr = contract?.traits || part.traits || part.contract?.traits || {};
  return Boolean(tr.manual_push || aid === 'CNV_WHEEL_MANUAL_01' || aid === 'CNV_BALL_TRANSFER_01');
}

export function isCurvedConveyorPart(part, contract = null) {
  if (!part) return false;
  const aid = String(part.assetId || contract?.asset_id || '');
  const tr = contract?.traits || part.traits || part.contract?.traits || {};
  return Boolean(
    tr.curved ||
    part.moduleId === 'curved_conveyor' ||
    aid === 'CNV_CURVE_90_01' ||
    aid === 'CNV_CURVE_180_01'
  );
}

export function isFixedNonStretchConveyor(part, contract = null) {
  if (!part) return false;
  const aid = String(part.assetId || contract?.asset_id || '');
  const tr = contract?.traits || part.traits || part.contract?.traits || {};
  if (tr.stretchable === false && !isCurvedConveyorPart(part, contract)) return true;
  return (
    aid === 'CNV_TRANSFER_T_01' ||
    aid === 'CNV_GATE_PASS_01' ||
    aid === 'JIG_LIFTER_01' ||
    aid === 'JIG_INVERTER_01'
  );
}

export function isHorizontalReturnConveyor(part, contract = null) {
  if (!part) return false;
  const aid = String(part.assetId || contract?.asset_id || '');
  const tr = contract?.traits || part.traits || part.contract?.traits || {};
  return Boolean(
    aid === 'CNV_JIG_RETURN_HORIZ_01' ||
    aid === 'CNV_JIG_XFER_CROSS_01' ||
    (tr.is_return_conveyor && (tr.return_style === 'horizontal' || tr.return_style === 'cross_90'))
  );
}

export function isSemiAutoMachinePart(part, contract = null) {
  if (!part) return false;
  if (part.semiAuto === false) return false;
  if (part.semiAuto === true) return true;
  const aid = String(part.assetId || contract?.asset_id || '');
  const tr = contract?.traits || part.traits || part.contract?.traits || {};
  if (tr.semi_auto || tr.glue_dispenser || tr.processor?.requires_operator === true) return true;
  return (
    aid === 'MCH_GLUE_SEMI_DUAL_01' ||
    aid === 'MCH_GLUE_SEMI_SINGLE_01' ||
    aid === 'MCH_PRESS_PNEU_01' ||
    aid === 'MCH_PALLET_WRAPPER_01' ||
    aid === 'MCH_BURNIN_CHAMBER_01' ||
    aid === 'STN_SOLDER_HAND_01'
  );
}

export function isOperatorPushedVehicle(part, contract = null) {
  if (!part) return false;
  const aid = String(part.assetId || contract?.asset_id || '');
  const tr = contract?.traits || part.traits || part.contract?.traits || {};
  return Boolean(aid === 'VEH_FLAT_DOLLY_01' || tr.requires_operator || tr.locomotion?.requires_operator);
}

export function isChairPart(part, contract = null) {
  if (!part) return false;
  const aid = String(part.assetId || contract?.asset_id || '');
  const tr = contract?.traits || part.traits || part.contract?.traits || {};
  if (tr.seat?.accepts_operators) return true;
  return Boolean(
    aid === 'STN_ESD_STOOL_01' ||
    aid === 'STN_ESD_CHAIR_01' ||
    aid.includes('STOOL') ||
    aid.includes('CHAIR') ||
    part.shape === 'stool' ||
    part.shape === 'chair'
  );
}

/**
 * Xác định đối tượng cho phép nhập tay kích thước Dài × Rộng ('lw') hoặc Dài × Rộng × Cao ('lwh'):
 * - Tất cả các loại Bàn (STN_BENCH, STN_ESD_TABLE, STN_SOLDER, STN_PACKING, STN_QC, STN_LINE_LEADER, legacy workstation) & Bàn bi lăn -> 'lw'
 * - Tất cả Sản phẩm (PRD_*) & Đế Jig / Khay Jig (JIG_CARRIER_01, JIG_ASM_TRAY_01, JIG_SMT_OVEN_01, JIG_TEST_FIXTURE_01) -> 'lwh'
 */
export function getEditableSizeMode(part, contract = null) {
  if (!part) return null;
  const aid = String(part.assetId || contract?.asset_id || '');
  const tr = contract?.traits || part.traits || part.contract?.traits || {};
  if (aid === 'CNV_BALL_TRANSFER_01') return 'lwh';
  if (tr.editable_size === 'lw' || tr.editable_size === 'lwh') return tr.editable_size;
  if (['railing', 'partition', 'partition_door', 'stairs', 'stairs_l', 'stairs_u', 'window', 'door'].includes(part.shape)) return 'lwh';
  if (aid.startsWith('PRD_') || (aid.startsWith('JIG_') && !aid.includes('LIFTER') && !aid.includes('INVERTER'))) return 'lwh';
  if (aid === 'STR_MAT_SHELF_01' || part.moduleId === 'material_shelf_rack') return 'lw';
  if (
    aid.startsWith('STN_BENCH') ||
    aid.startsWith('STN_ESD_TABLE') ||
    aid.startsWith('STN_SOLDER') ||
    aid.startsWith('STN_PACKING') ||
    aid.startsWith('STN_QC_') ||
    aid.startsWith('STN_LINE_LEADER') ||
    part.shape === 'workstation' ||
    part.shape === 'aux_table'
  ) {
    return 'lw';
  }
  return null;
}

/**
 * Chỉ Bàn thao tác lắp ráp / Bàn hàn tay thật sự mới trả về true.
 * Tuyệt đối loại trừ: Ghế ESD (STN_ESD_STOOL_01), Bàn phụ 2 tầng để khay (STN_ESD_TABLE_01),
 * Quạt Ionizer, Khay/Thùng liệu/Pallet/Xe đẩy/Kệ kho, Băng tải và Máy tự động!
 */
export function isTrueWorkbenchPart(part, contract = null) {
  if (!part) return false;
  const aid = String(part.assetId || contract?.asset_id || '');
  const nm = String(part.name || '');
  if (
    aid.includes('STOOL') ||
    aid.includes('CHAIR') ||
    aid.startsWith('STN_ESD_TABLE') ||
    aid.startsWith('STN_IONIZER') ||
    aid.startsWith('STN_LINE_LEADER') ||
    (aid.startsWith('MCH_') && aid !== 'MCH_DEPANEL_V_CUT_01') ||
    aid.startsWith('CNV_') ||
    aid.startsWith('CNT_') ||
    aid.startsWith('STR_') ||
    aid.startsWith('VEH_') ||
    aid.startsWith('OPR_') ||
    aid.startsWith('JIG_') ||
    aid.startsWith('LGC_') ||
    aid.startsWith('FAC_')
  ) {
    return false;
  }
  if (aid !== 'MCH_DEPANEL_V_CUT_01' && ['stool', 'chair', 'aux_table', 'accessory', 'tote', 'pallet', 'pallet_empty', 'cart', 'rack', 'shelf', 'conveyor', 'machine', 'oven', 'robot', 'forklift', 'agv', 'operator', 'column', 'stairs', 'stairs_l', 'stairs_u', 'door', 'roller_door', 'window'].includes(part.shape)) {
    return false;
  }
  if (/ghế|stool|chair|bàn phụ|ionizer/i.test(nm)) {
    return false;
  }
  if (isContainerCapablePart(part) || isVehicleCapablePart(part, contract)) return false;
  if (contract?.traits?.conveyor_path || part.traits?.conveyor_path || contract?.traits?.operator) return false;

  return Boolean(
    aid.startsWith('STN_BENCH') ||
    aid.startsWith('STN_SOLDER') ||
    aid === 'STN_SOLDER_FUME_HOOD_01' ||
    aid === 'MCH_DEPANEL_V_CUT_01' ||
    aid.startsWith('STN_PACKING') ||
    aid.startsWith('STN_QC_') ||
    part.shape === 'workstation'
  );
}

export function contractToTemplate(contract) {
  const grp = GROUP_BY_ID[contract.group_id] || GROUP_BY_ID[6];
  const dims = contract.placeholder?.dimensions_m || [1.0, 0.85, 0.8];
  const l = Math.max(50, Math.round(Number(dims[0]) * 1000));
  const h = Math.max(40, Math.round(Number(dims[1]) * 1000));
  const w = Math.max(50, Math.round(Number(dims[2]) * 1000));
  const traits = contract.traits || {};
  const ports = traits.snap_ports || [];

  const isOffice = Boolean(traits.office || String(contract.asset_id || '').startsWith('FAC_OFFICE_'));
  const wallOpening = traits.wall_opening || null;
  const mount = wallOpening ? 'wall' : 'floor';
  const elevation = wallOpening
    ? Math.max(0, Math.round((Number(traits.default_elevation_m) || (wallOpening === 'window' ? 1.0 : 0)) * 1000))
    : 0;
  const domain = isOffice
    ? 'office'
    : (contract.group_id === 1 || contract.group_id === 2 || contract.group_id === 8)
      ? 'warehouse'
      : 'factory';

  return {
    tplId: `asset:${contract.asset_id}`,
    assetId: contract.asset_id,
    groupId: contract.group_id,
    isContractAsset: true,
    domain,
    ...(isOffice ? { officeTag: true } : {}),
    category: 'contract',
    shape: shapeHintFromContract(contract),
    moduleId: contract.parametric?.moduleId || null,
    meshUrl: contract.mesh_url || null,
    placeholder: contract.placeholder ? JSON.parse(JSON.stringify(contract.placeholder)) : null,
    clearance_m: contract.clearance_m ? { ...contract.clearance_m } : { front: 0, back: 0, left: 0, right: 0 },
    movableNodes: Array.isArray(contract.movable_nodes) ? [...contract.movable_nodes] : [],
    traits: JSON.parse(JSON.stringify(traits)),
    contract: JSON.parse(JSON.stringify(contract)),
    name: contract.name || contract.display_name || contract.asset_id,
    codePrefix: contract.asset_id.split('_')[0] || 'EQ',
    layer: isOffice && !wallOpening ? '9_OFFICE' : grp.layer,
    color: contract.placeholder?.color || grp.color,
    l,
    w,
    h,
    mount,
    elevation,
    hasInOutPorts: ports.length > 0,
    containerKind: traits.container_kind || (traits.auto_input ? 'input' : undefined),
    autoInput: false,
    inputCycleSec: traits.auto_input?.cycle_time_s || undefined,
    stackable: Boolean(traits.stackable),
    canSupportTop: Boolean(traits.stackable || traits.workbench || (traits.slots && traits.slots.length > 0)),
    cutsUpperSlab: Boolean(traits.elevator),
    tags: [
      contract.asset_id.toLowerCase(),
      grp.prefix.toLowerCase(),
      grp.name.toLowerCase(),
      ...(traits.stopper ? ['stopper', 'sensor'] : []),
      ...(traits.locomotion ? ['agv', 'amr', 'xe nang', 'xe keo', 'forklift'] : []),
      ...(traits.multi_purpose_op ? ['op da nang', 'keo pallet', 'xe nang tay', 'pallet jack'] : []),
      ...(traits.elevator ? ['thang may', 'elevator', 'lift', 'da tang', 'nang ha'] : []),
      ...(traits.container_kind === 'jig' ? ['jig', 'khay jig', 'xe jig'] : []),
      ...(isOffice ? ['van phong', 'ban', 'may tinh', 'office', 'desk', 'pc'] : []),
      ...(wallOpening === 'window' ? ['cua so', 'window', 'kinh'] : []),
      ...(wallOpening === 'door' ? ['cua di', 'door', 'cua'] : []),
      ...(contract.group_id === 10 ? ['ha tang', 'nha xuong', 'phong sach', 'cua', 'dock'] : []),
      ...(contract.group_id === 9 ? ['5s', 'an toan', 'pccc', 'andon', 'plc', 'sac'] : [])
    ],
    workers:
      contract.group_id === 6 &&
      contract.asset_id.startsWith('STN_') &&
      !contract.asset_id.includes('TABLE') &&
      !contract.asset_id.includes('STAND') &&
      !contract.asset_id.includes('STOOL') &&
      !contract.asset_id.includes('CHAIR') &&
      !contract.asset_id.includes('IONIZER') &&
      !contract.asset_id.includes('HOOD')
        ? 1
        : 0,
    cycle: traits.processor?.cycle_time_s ?? 0,
    power: 0.5
  };
}

/**
 * Danh sách kiểu thân / vỏ tùy chọn không phình danh mục (Wave 58) cho băng tải và bàn test.
 * Trả về mảng `[{ value, i18nKey }]` hoặc `null` nếu thiết bị không có biến thể vỏ.
 */
export function getBodyStyleOptionsForPart(part) {
  if (!part) return null;
  const aid = String(part.assetId || '');
  if (aid === 'CNV_CURVE_90_01' || aid === 'CNV_CURVE_180_01' || part.moduleId === 'curved_conveyor') {
    return [
      { value: 'default', i18nKey: 'style_conv_curve_belt' },
      { value: 'curve_roller', i18nKey: 'style_conv_curve_roller' }
    ];
  }
  if (
    aid === 'CNV_JIG_XFER_CROSS_01' ||
    aid === 'CNV_JIG_RETURN_HORIZ_01' ||
    aid === 'CNV_TRANSFER_T_01' ||
    aid === 'CNV_BELT_1M_01' ||
    aid === 'CNV_PTH_CHAIN_01' ||
    aid === 'CNV_ROLLER_2M_01' ||
    part.moduleId === 'belt_conveyor_1m' ||
    part.moduleId === 'jig_xfer_cross_conveyor' ||
    part.moduleId === 'jig_return_horiz_conveyor' ||
    part.moduleId === 'pth_chain_conveyor'
  ) {
    return [
      { value: 'default', i18nKey: 'style_conv_default' },
      { value: 'enclosure_closed', i18nKey: 'style_conv_enclosure_closed' },
      { value: 'enclosure_open_hmi', i18nKey: 'style_conv_enclosure_open_hmi' },
      { value: 'chain_track', i18nKey: 'style_conv_chain_track' }
    ];
  }
  if (
    aid === 'STN_BENCH_ASM_01' ||
    aid === 'STN_ESD_TABLE_01' ||
    aid === 'STN_PACKING_BENCH_01' ||
    aid === 'STN_QC_MICROSCOPE_01' ||
    aid === 'STN_SOLDER_HAND_01'
  ) {
    return [
      { value: 'default', i18nKey: 'style_bench_default' },
      { value: 'test_bench_light', i18nKey: 'style_bench_test_light' },
      { value: 'test_bench_dark', i18nKey: 'style_bench_test_dark' }
    ];
  }
  return null;
}

const _NO_AUTO_RISER_IDS = new Set([
  'MCH_LABEL_PRINTER_01',
  'MCH_CLAMSHELL_ICT_01',
  'MCH_DEPANEL_V_CUT_01',
  'MCH_MANUAL_JIG_BENCH_01',
  'MCH_RF_SHIELD_BOX_01',
  'MCH_PRESS_PNEU_01',
  'STN_IONIZER_01',
  'STN_SOLDER_FUME_HOOD_01',
  'STN_ESD_STOOL_01',
  'STN_ESD_CHAIR_01',
  'STN_LOW_ESD_STAND_01',
  'CNV_CHAIN_TRACK_01'
]);

const _NO_AUTO_RISER_SHAPES = new Set([
  'door', 'roller_door', 'window', 'column',
  'stairs', 'stairs_l', 'stairs_u', 'railing',
  'partition', 'partition_door', 'trash_chute', 'elevator',
  'operator', 'crowd_group', 'multi_op_vehicle', 'waypoint_pin',
  'forklift', 'agv', 'pallet', 'pallet_empty', 'carton', 'tote',
  'stool', 'chair', 'accessory'
]);

/**
 * Xác định thiết bị đặt sàn có hỗ trợ tự động kê 4 trụ thép nâng cao độ khi `z >= 20 mm`.
 */
export function supportsAutoRiserPillars(part) {
  if (!part) return false;
  if (part.mount === 'wall' || part.mount === 'ceiling') return false;
  if (part.supportPartId || part.upperDeck || part.deckPos === 'upper') return false;
  if (_NO_AUTO_RISER_SHAPES.has(String(part.shape || ''))) return false;
  const aid = String(part.assetId || '');
  if (_NO_AUTO_RISER_IDS.has(aid)) return false;
  if (
    aid.startsWith('PRD_') ||
    aid.startsWith('CNT_') ||
    aid.startsWith('JIG_') ||
    aid.startsWith('OPR_') ||
    aid.startsWith('VEH_') ||
    aid.startsWith('LGC_') ||
    aid.startsWith('FAC_')
  ) {
    return false;
  }
  if (Math.max(Number(part.l) || 0, Number(part.w) || 0) < 500) return false;
  return Boolean(
    aid.startsWith('MCH_') ||
    aid.startsWith('STN_') ||
    aid.startsWith('STR_') ||
    aid.startsWith('CNV_') ||
    part.shape === 'machine' ||
    part.shape === 'oven' ||
    part.shape === 'robot' ||
    part.shape === 'workstation' ||
    part.shape === 'conveyor' ||
    part.shape === 'parametric_module'
  );
}

const _effContractMemo = new WeakMap();

function _buildEffContractSig(part) {
  const acc = part.accessories;
  const accBits = acc
    ? `${acc.shelf?.left ? 1 : 0}${acc.shelf?.right ? 1 : 0}${acc.bins?.left ? 1 : 0}${acc.bins?.right ? 1 : 0}`
    : '0';
  return (
    `${part.assetId || ''}|${part.tplId || ''}|${part.moduleId || ''}|${part.shape || ''}|${part.groupId || ''}|` +
    `${part.l || 0}|${part.w || 0}|${part.h || 0}|${part.hEnd ?? ''}|${part.color || ''}|${part.meshUrl || ''}|` +
    `${part.bodyStyle || ''}|${part.autoRiserPillars ?? ''}|` +
    `${part.pitchCm ?? ''}|${part.pitchSec ?? ''}|${part.speedM_s ?? ''}|` +
    `${part.curveAngleDeg ?? ''}|${part.curveRadiusMm ?? ''}|${part.curveDir ?? ''}|${part.manualPush ?? ''}|` +
    `${part.hasInOutPorts ?? ''}|${part.cycle ?? ''}|${part.cycleTimeSec ?? ''}|${part.inputCycleSec ?? ''}|` +
    `${part.opRole || ''}|${part.stationCode || ''}|${part.pickTimeSec ?? ''}|${part.placeTimeSec ?? ''}|${part.walkSpeedM_s ?? ''}|` +
    `${part.vehSpeedM_s ?? ''}|${part.vehLoadSec ?? ''}|${part.testCode || ''}|${part.handlingTimeSec ?? ''}|${part.testTimeSec ?? ''}|${accBits}`
  );
}

/**
 * Returns the live SI Asset Contract for any placed part (respecting conveyor stretching
 * and synthesizing fallback contracts for legacy parts).
 */
export function getEffectiveContract(part) {
  if (!part || typeof part !== 'object') {
    return _computeEffectiveContractUncached(part || {});
  }
  const sig = _buildEffContractSig(part);
  const hit = _effContractMemo.get(part);
  if (
    hit &&
    hit.sig === sig &&
    hit.contractRef === part.contract &&
    hit.traitsRef === part.traits &&
    hit.clrRef === part.clearance_m &&
    hit.movRef === part.movableNodes
  ) {
    return hit.value;
  }
  const value = _computeEffectiveContractUncached(part);
  _effContractMemo.set(part, {
    sig,
    contractRef: part.contract,
    traitsRef: part.traits,
    clrRef: part.clearance_m,
    movRef: part.movableNodes,
    value
  });
  return value;
}

function _computeEffectiveContractUncached(part) {
  const Lm = Math.max(0.05, (part.l || 1000) * 0.001);
  const Hm = Math.max(0.04, (part.h || 800) * 0.001);
  const Wm = Math.max(0.05, (part.w || 600) * 0.001);
  const base = part.contract ? JSON.parse(JSON.stringify(part.contract)) : null;

  const isCrossReturn = part.assetId === 'CNV_JIG_XFER_CROSS_01' || base?.traits?.return_style === 'cross_90';
  const isHorizReturn = isCrossReturn || part.assetId === 'CNV_JIG_RETURN_HORIZ_01' || (Boolean(base?.traits?.is_return_conveyor) && base?.traits?.return_style === 'horizontal');
  const isReturnConveyor = part.assetId === 'CNV_JIG_RETURN_01' || isHorizReturn || Boolean(base?.traits?.is_return_conveyor);
  if (isReturnConveyor) {
    const retBaseHm = isHorizReturn ? Math.max(0.22, (part.h || 800) * 0.001) : Math.max(0.20, (part.h || 250) * 0.001);
    const slope = !isCrossReturn
      ? getConveyorSlopeMetrics({ ...part, h: Math.round(retBaseHm * 1000) })
      : null;
    const h1M = slope ? slope.h1M : retBaseHm;
    const h2M = slope ? slope.h2M : retBaseHm;
    const maxHM = slope ? slope.maxHM : retBaseHm;
    const { pitchCm, pitchSec, speedM_s } = getConveyorPitchSpec(part, base?.traits);
    const fallbackAid = isCrossReturn ? 'CNV_JIG_XFER_CROSS_01' : (isHorizReturn ? 'CNV_JIG_RETURN_HORIZ_01' : 'CNV_JIG_RETURN_01');
    return {
      asset_id: part.assetId || base?.asset_id || fallbackAid,
      group_id: 5,
      mesh_url: part.meshUrl || base?.mesh_url || `./assets/glb/${fallbackAid}.glb`,
      placeholder: { shape: 'box', dimensions_m: [Lm, maxHM, Wm], color: part.color || (isCrossReturn ? '#ea580c' : (isHorizReturn ? '#f59e0b' : '#0d7a5f')) },
      clearance_m: isHorizReturn ? { front: 0.25, back: 0.25, left: 0, right: 0 } : { front: 0, back: 0, left: 0, right: 0 },
      movable_nodes: base?.movable_nodes || ['roller_group'],
      traits: {
        ...(base?.traits || {}),
        stretchable: true,
        is_return_conveyor: true,
        return_style: isCrossReturn ? 'cross_90' : (isHorizReturn ? 'horizontal' : 'underbelt'),
        snap_ports: [
          { id: 'in_1', type: 'inlet', pos_m: [-Lm * 0.5, h1M, 0], dir: [-1, 0, 0] },
          { id: 'out_1', type: 'outlet', pos_m: [Lm * 0.5, h2M, 0], dir: [1, 0, 0] }
        ],
        conveyor_path: {
          waypoints_m: [[-Lm * 0.5, h1M, 0], [Lm * 0.5, h2M, 0]],
          speed_m_s: speedM_s,
          pitch_cm: pitchCm,
          pitch_sec: pitchSec
        }
      }
    };
  }

  // Băng tải cong tham số (CNV_CURVE_90_01 / CNV_CURVE_180_01 — hỗ trợ chỉnh góc cong 30°–180° & bán kính động!)
  if (isCurvedConveyorPart(part, base)) {
    const spec = computeCurvedConveyorSpec(part);
    const { pitchCm, pitchSec, speedM_s } = getConveyorPitchSpec(part, base?.traits);
    return {
      asset_id: part.assetId || base?.asset_id || 'CNV_CURVE_90_01',
      group_id: 5,
      mesh_url: part.meshUrl || base?.mesh_url || './assets/glb/CNV_CURVE_90_01.glb',
      placeholder: { shape: 'box', dimensions_m: [spec.sizeX, spec.hM, spec.sizeZ], color: part.color || '#10b981' },
      clearance_m: base?.clearance_m || { front: 0.25, back: 0.25, left: 0, right: 0 },
      movable_nodes: [],
      traits: {
        ...(base?.traits || {}),
        stretchable: false,
        curved: {
          curve_angle_deg: spec.angleDeg,
          curve_radius_m: spec.radiusM,
          belt_width_m: spec.beltW
        },
        snap_ports: spec.snapPorts,
        conveyor_path: {
          waypoints_m: spec.waypoints,
          speed_m_s: speedM_s,
          pitch_cm: pitchCm,
          pitch_sec: pitchSec
        }
      }
    };
  }

  // Băng tải chuyên dụng co giãn thẳng (PTH 2 dây xích, Bánh xe đen thủ công, Con lăn 2m, Bàn bi lăn)
  const aidCur = String(part.assetId || base?.asset_id || '');
  const isDynamicStraightConv =
    aidCur === 'CNV_PTH_CHAIN_01' ||
    aidCur === 'CNV_WHEEL_MANUAL_01' ||
    aidCur === 'CNV_ROLLER_2M_01' ||
    aidCur === 'CNV_BALL_TRANSFER_01';
  if (isDynamicStraightConv) {
    const { pitchCm, pitchSec, speedM_s } = getConveyorPitchSpec(part, base?.traits);
    const isBall = aidCur === 'CNV_BALL_TRANSFER_01';
    const isManual = isManualPushConveyor(part, base);
    const slope = !isBall ? getConveyorSlopeMetrics(part) : null;
    const h1M = slope ? slope.h1M : Hm;
    const h2M = slope ? slope.h2M : Hm;
    const maxHM = slope ? slope.maxHM : Hm;
    const ports = [
      { id: 'in_1', type: 'inlet', pos_m: [-Lm * 0.5, h1M, 0], dir: [-1, 0, 0] },
      { id: 'out_1', type: 'outlet', pos_m: [Lm * 0.5, h2M, 0], dir: [1, 0, 0] },
      ...(isBall ? [
        { id: 'side_1', type: 'bidirectional', pos_m: [0, Hm, Wm * 0.5], dir: [0, 0, 1] },
        { id: 'side_2', type: 'bidirectional', pos_m: [0, Hm, -Wm * 0.5], dir: [0, 0, -1] }
      ] : [])
    ];
    return {
      asset_id: aidCur,
      group_id: 5,
      mesh_url: part.meshUrl || base?.mesh_url || `./assets/glb/${aidCur}.glb`,
      placeholder: { shape: 'box', dimensions_m: [Lm, maxHM, Wm], color: part.color || '#0284c7' },
      clearance_m: base?.clearance_m || { front: 0.45, back: 0.45, left: 0, right: 0 },
      movable_nodes: base?.movable_nodes || (aidCur === 'CNV_PTH_CHAIN_01' || aidCur === 'CNV_ROLLER_2M_01' ? ['roller_group'] : []),
      traits: {
        ...(base?.traits || {}),
        stretchable: true,
        manual_push: isManual,
        ...(isBall ? { editable_size: 'lwh' } : {}),
        snap_ports: ports,
        conveyor_path: {
          waypoints_m: [[-Lm * 0.5, h1M, 0], [Lm * 0.5, h2M, 0]],
          speed_m_s: speedM_s,
          pitch_cm: pitchCm,
          pitch_sec: pitchSec
        }
      }
    };
  }

  const isStretchConveyor = part.moduleId === 'belt_conveyor_1m' || (part.shape === 'conveyor' && !part.assetId);
  if (isStretchConveyor) {
    const slope = getConveyorSlopeMetrics(part);
    const h1M = slope.isSlimAux ? Hm : slope.h1M;
    const h2M = slope.isSlimAux ? Hm : slope.h2M;
    const maxHM = slope.isSlimAux ? Hm : slope.maxHM;
    const clr = base?.clearance_m
      ? { ...base.clearance_m }
      : { front: 0.35, back: 0.35, left: 0.0, right: 0.0 };

    if (part.accessories) {
      const acc = normalizeAccessories(part.accessories, false);
      const hasRightShelf = !slope.isSloped && Boolean(acc.shelf?.right);
      const hasLeftShelf = !slope.isSloped && Boolean(acc.shelf?.left);
      if (hasRightShelf || acc.bins?.right) {
        clr.front = Math.max(clr.front, 0.85);
      }
      if (hasLeftShelf || acc.bins?.left) {
        clr.back = Math.max(clr.back, 0.85);
      }
    }

    const { pitchCm, pitchSec, speedM_s } = getConveyorPitchSpec(part, base?.traits);
    return {
      asset_id: part.assetId || base?.asset_id || 'CNV_BELT_1M_01',
      group_id: part.groupId || base?.group_id || 5,
      mesh_url: part.meshUrl || base?.mesh_url || null,
      placeholder: {
        shape: 'box',
        dimensions_m: [Lm, maxHM, Wm],
        color: part.color || '#0d7a5f'
      },
      clearance_m: clr,
      movable_nodes: base?.movable_nodes || ['roller_group'],
      traits: {
        ...(base?.traits || {}),
        snap_ports: [
          { id: 'in_1', type: 'inlet', pos_m: [-Lm * 0.5, h1M, 0], dir: [-1, 0, 0] },
          { id: 'out_1', type: 'outlet', pos_m: [Lm * 0.5, h2M, 0], dir: [1, 0, 0] }
        ],
        conveyor_path: {
          waypoints_m: [[-Lm * 0.5, h1M, 0], [Lm * 0.5, h2M, 0]],
          speed_m_s: speedM_s,
          pitch_cm: pitchCm,
          pitch_sec: pitchSec
        }
      }
    };
  }

  if (base) {
    // Keep dimensions, conveyor height/speed, and OP station sequence/C.T/role synced
    const basePh = base.placeholder || { shape: 'box', dimensions_m: [Lm, Hm, Wm], color: part.color || '#0ea5e9' };
    const ph = {
      ...basePh,
      dimensions_m: Array.isArray(basePh.dimensions_m) ? [...basePh.dimensions_m] : [Lm, Hm, Wm]
    };
    const traits = part.traits
      ? JSON.parse(JSON.stringify({ ...base.traits, ...part.traits }))
      : JSON.parse(JSON.stringify(base.traits || {}));
    const baseAid = String(base.asset_id || part.assetId || '');
    const isBaseConv = baseAid.startsWith('CNV_');
    const isChainTrack = baseAid === 'CNV_CHAIN_TRACK_01';
    if (isBaseConv) {
      ph.dimensions_m[1] = Hm;
      if (isChainTrack) {
        ph.dimensions_m[0] = Lm;
        ph.dimensions_m[2] = Wm;
      }
      const effPortY = isChainTrack ? Math.max(0.05, Hm - 0.005) : Hm;
      if (Array.isArray(traits.snap_ports)) {
        for (const sp of traits.snap_ports) {
          if (sp && Array.isArray(sp.pos_m) && sp.pos_m.length >= 2) {
            sp.pos_m[1] = effPortY;
            if (isChainTrack) {
              const sgn = (sp.dir?.[0] || 0) < 0 ? -1 : 1;
              sp.pos_m[0] = Number((sgn * Lm * 0.5).toFixed(4));
            }
          }
        }
      }
      if (Array.isArray(traits.conveyor_path?.waypoints_m)) {
        const wps = traits.conveyor_path.waypoints_m;
        for (let wi = 0; wi < wps.length; wi++) {
          const wp = wps[wi];
          if (Array.isArray(wp) && wp.length >= 2) {
            wp[1] = effPortY;
            if (isChainTrack && wps.length === 2) {
              wp[0] = Number(((wi === 0 ? -0.5 : 0.5) * Lm).toFixed(4));
            }
          }
        }
      }
    }

    if (traits.conveyor_path) {
      const { pitchCm, pitchSec, speedM_s } = getConveyorPitchSpec(part, traits);
      traits.conveyor_path.speed_m_s = speedM_s;
      traits.conveyor_path.pitch_cm = pitchCm;
      traits.conveyor_path.pitch_sec = pitchSec;
    }
    if (traits.processor && Number(part.cycleTimeSec) > 0) {
      traits.processor.cycle_time_s = Number(part.cycleTimeSec);
    }
    if (traits.auto_input && Number(part.inputCycleSec) > 0) {
      traits.auto_input.cycle_time_s = Number(part.inputCycleSec);
    }
    if (traits.operator) {
      const role = part.opRole || 'station';
      traits.operator.role = role;
      if (Number(part.cycleTimeSec) > 0) {
        traits.operator.cycle_time_s = Number(part.cycleTimeSec);
      }
      traits.operator.pick_time_s = Number(part.pickTimeSec) > 0 ? Number(part.pickTimeSec) : Number(traits.operator.pick_time_s || 1.0);
      traits.operator.place_time_s = Number(part.placeTimeSec) > 0 ? Number(part.placeTimeSec) : Number(traits.operator.place_time_s || 1.0);
      traits.operator.walk_speed_m_s = Number(part.walkSpeedM_s) > 0 ? Number(part.walkSpeedM_s) : Number(traits.operator.walk_speed_m_s || 1.25);
      traits.operator.reach_m = Number(traits.operator.reach_m || 1.15);
      if (role === 'output') {
        traits.operator.station_code = 'OUT';
      } else if (role === 'input') {
        traits.operator.station_code = 'IN';
      } else if (role === 'test') {
        traits.operator.station_code = String(part.stationCode || 'T1').trim() || 'T1';
      } else if (part.stationCode) {
        const cleanCode = String(part.stationCode).trim();
        traits.operator.station_code = cleanCode;
        traits.operator.input_stages = [cleanCode];
        traits.operator.output_stage = cleanCode;
      }
    }
    if (traits.locomotion || isVehicleCapablePart(part, base)) {
      const spd = Number(part.vehSpeedM_s ?? part.speedM_s ?? traits.locomotion?.speed_m_s ?? 1.1);
      traits.locomotion = {
        ...(traits.locomotion || {}),
        speed_m_s: Math.max(0.15, Math.min(8.0, spd > 0 ? spd : 1.1)),
        load_time_s: Math.max(0.4, Number(part.vehLoadSec ?? traits.locomotion?.load_time_s ?? 2.8))
      };
    }
    if (part.testCode) {
      traits.test_code = String(part.testCode).trim();
    }
    if (Number(part.handlingTimeSec) > 0) {
      traits.test_handling_s = Number(part.handlingTimeSec);
    }
    if (Number(part.testTimeSec) > 0) {
      traits.test_time_s = Number(part.testTimeSec);
    }
    return {
      ...base,
      clearance_m: part.clearance_m || base.clearance_m || { front: 0, back: 0, left: 0, right: 0 },
      movable_nodes: part.movableNodes || base.movable_nodes || [],
      traits,
      placeholder: { ...ph, dimensions_m: [Lm, Hm, Wm] }
    };
  }

  // Fallback synthetic contract for legacy catalog / imported items
  const portY = Math.min(Hm, 0.80);
  const isTurn90 = part.tplId === 'cv-turn-1m';
  const ports = part.hasInOutPorts
    ? (isTurn90
        ? [
            { id: 'in_1', type: 'inlet', pos_m: [-Lm * 0.5, portY, 0], dir: [-1, 0, 0] },
            { id: 'out_1', type: 'outlet', pos_m: [0, portY, Wm * 0.5], dir: [0, 0, 1] }
          ]
        : [
            { id: 'in_1', type: 'inlet', pos_m: [-Lm * 0.5, portY, 0], dir: [-1, 0, 0] },
            { id: 'out_1', type: 'outlet', pos_m: [Lm * 0.5, portY, 0], dir: [1, 0, 0] }
          ])
    : [];

  const clr = part.clearance_m || (
    part.shape === 'workstation'
      ? { front: 0.85, back: 0.25, left: 0.15, right: 0.15 }
      : part.shape === 'machine' || part.shape === 'robot'
        ? { front: 0.8, back: 0.4, left: 0.2, right: 0.2 }
        : { front: 0, back: 0, left: 0, right: 0 }
  );

  const fallbackPitch = part.hasInOutPorts ? getConveyorPitchSpec(part, null) : null;
  const fallbackWaypoints = part.hasInOutPorts
    ? (isTurn90
        ? [[-Lm * 0.5, portY, 0], [0, portY, 0], [0, portY, Wm * 0.5]]
        : [[-Lm * 0.5, portY, 0], [Lm * 0.5, portY, 0]])
    : null;
  const procCycle = Number(part.cycleTimeSec) > 0
    ? Number(part.cycleTimeSec)
    : (part.cycle > 0 ? Math.max(1, part.cycle * 0.2) : 0);

  const isFallbackVeh = isVehicleCapablePart(part, null);
  return {
    asset_id: part.assetId || part.tplId || 'LEGACY_PART',
    group_id: part.groupId || (isFallbackVeh ? 2 : 6),
    mesh_url: part.meshUrl || null,
    placeholder: { shape: 'box', dimensions_m: [Lm, Hm, Wm], color: part.color || '#0ea5e9' },
    clearance_m: clr,
    movable_nodes: part.movableNodes || [],
    traits: {
      snap_ports: ports,
      ...(fallbackWaypoints ? {
        conveyor_path: {
          waypoints_m: fallbackWaypoints,
          speed_m_s: fallbackPitch.speedM_s,
          pitch_cm: fallbackPitch.pitchCm,
          pitch_sec: fallbackPitch.pitchSec
        }
      } : {}),
      ...(procCycle > 0 && !isFallbackVeh ? { processor: { cycle_time_s: procCycle } } : {}),
      ...(isFallbackVeh ? {
        locomotion: {
          speed_m_s: Math.max(0.15, Math.min(8.0, Number(part.vehSpeedM_s ?? part.speedM_s ?? 1.2) || 1.2)),
          load_time_s: Math.max(0.4, Number(part.vehLoadSec ?? 2.8) || 2.8)
        }
      } : {})
    }
  };
}

// ==================== CLEARANCE ZONES & CLASH DETECTION (SAT OBB 2D) ====================
function rectPolyWorld(cx, cy, rotDeg, lxMin, lxMax, lzMin, lzMax) {
  const r = degToRad(rotDeg || 0);
  const c = Math.cos(r);
  const s = Math.sin(r);
  return [
    [lxMin, lzMin],
    [lxMax, lzMin],
    [lxMax, lzMax],
    [lxMin, lzMax]
  ].map(([lx, lz]) => ({
    x: cx + lx * c - lz * s,
    y: cy + lx * s + lz * c
  }));
}

function satOverlap(A, B) {
  for (const poly of [A, B]) {
    for (let i = 0; i < 4; i++) {
      const p1 = poly[i];
      const p2 = poly[(i + 1) % 4];
      const nx = p2.y - p1.y;
      const ny = p1.x - p2.x;
      let minA = Infinity, maxA = -Infinity, minB = Infinity, maxB = -Infinity;
      for (const q of A) {
        const d = q.x * nx + q.y * ny;
        if (d < minA) minA = d;
        if (d > maxA) maxA = d;
      }
      for (const q of B) {
        const d = q.x * nx + q.y * ny;
        if (d < minB) minB = d;
        if (d > maxB) maxB = d;
      }
      if (maxA <= minB + 15 || maxB <= minA + 15) return false;
    }
  }
  return true;
}

function distSegmentToPoly(ax, ay, bx, by, poly) {
  // Approximate wall segment as thin OBB rectangle for fast clash check
  const dx = bx - ax;
  const dy = by - ay;
  const len = Math.hypot(dx, dy);
  if (len < 10) return false;
  const angDeg = (Math.atan2(dy, dx) * 180) / Math.PI;
  const wallPoly = rectPolyWorld((ax + bx) * 0.5, (ay + by) * 0.5, angDeg, -len * 0.5, len * 0.5, -80, 80);
  return satOverlap(wallPoly, poly);
}

export function computeClearanceZonesAndClashes(parts, paths = [], filterLevelId = null) {
  const zones = [];
  const clashes = [];
  const bodyById = new Map();

  for (const p of parts) {
    if (filterLevelId && (p.levelId || 'lv-1') !== filterLevelId) continue;
    if (p.lineId === 'line-struct') continue;
    const ec = getEffectiveContract(p);
    // Nhân sự (OPR_*), Đoàn người, Ghim định vị và băng tải hồi Jig dưới gầm không tính là vật cản đâm vùng an toàn
    if (ec.group_id === 7 || p.groupId === 7 || isCrowdGroupPart(p, ec) || isWaypointPinPart(p, ec) || ec.traits?.is_return_conveyor) continue;
    bodyById.set(p.id, rectPolyWorld(p.x, p.y, p.rotDeg, -p.l * 0.5 + 15, p.l * 0.5 - 15, -p.w * 0.5 + 15, p.w * 0.5 - 15));
  }

  const partsList = parts.filter(p => bodyById.has(p.id) || p.groupId === 7);

  for (const p of partsList) {
    if (p.groupId === 7) continue; // OPR_ tự đứng trong vùng thao tác
    const c = getEffectiveContract(p);
    const clr = c.clearance_m || {};
    const hl = p.l * 0.5;
    const hw = p.w * 0.5;
    const sides = [
      { key: 'front', valM: Number(clr.front || 0), lx0: -hl, lx1: hl, lz0: hw, lz1: hw + Number(clr.front || 0) * 1000 },
      { key: 'back',  valM: Number(clr.back || 0),  lx0: -hl, lx1: hl, lz0: -hw - Number(clr.back || 0) * 1000, lz1: -hw },
      { key: 'left',  valM: Number(clr.left || 0),  lx0: -hl - Number(clr.left || 0) * 1000, lx1: -hl, lz0: -hw, lz1: hw },
      { key: 'right', valM: Number(clr.right || 0), lx0: hl, lx1: hl + Number(clr.right || 0) * 1000, lz0: -hw, lz1: hw }
    ];

    for (const s of sides) {
      if (s.valM <= 0.02) continue;
      const poly = rectPolyWorld(p.x, p.y, p.rotDeg, s.lx0, s.lx1, s.lz0, s.lz1);
      let clashingWith = null;

      // Check against other parts on same level
      for (const other of partsList) {
        if (other.id === p.id) continue;
        if (!bodyById.has(other.id)) continue;
        if ((other.levelId || 'lv-1') !== (p.levelId || 'lv-1')) continue;
        // Skip vertically stacked items
        const pz0 = p.z || 0, pz1 = pz0 + p.h;
        const oz0 = other.z || 0, oz1 = oz0 + other.h;
        if (oz0 >= pz1 - 30 || pz0 >= oz1 - 30) continue;

        // Skip straddle-conveyor inspection machines (e.g. MCH_PREFLUX_AOI_01) spanning over a conveyor
        const pStraddle = String(p.assetId || '') === 'MCH_PREFLUX_AOI_01' || Boolean(c.traits?.straddle_conveyor);
        const oContract = getEffectiveContract(other);
        const oStraddle = String(other.assetId || '') === 'MCH_PREFLUX_AOI_01' || Boolean(oContract.traits?.straddle_conveyor);
        const pIsConv = String(p.assetId || '').startsWith('CNV_') || Boolean(c.traits?.conveyor_path && p.groupId === 5);
        const oIsConv = String(other.assetId || '').startsWith('CNV_') || Boolean(oContract.traits?.conveyor_path && other.groupId === 5);
        if ((pStraddle && oIsConv) || (oStraddle && pIsConv)) continue;

        // Skip mated port neighbor on the side where a snap_port faces them
        const ports = c.traits?.snap_ports || [];
        let isPortMatedOnSide = false;
        if (ports.length && getEffectiveContract(other).traits?.snap_ports?.length) {
          const r = degToRad(p.rotDeg || 0);
          const sideVec = s.key === 'front' ? [0, 1] : s.key === 'back' ? [0, -1] : s.key === 'left' ? [-1, 0] : [1, 0];
          const portOnSide = ports.some(sp => (sp.dir?.[0] || 0) * sideVec[0] + (sp.dir?.[2] || 0) * sideVec[1] > 0.5);
          if (portOnSide) {
            const dist = Math.hypot(other.x - p.x, other.y - p.y);
            if (dist <= (p.l + other.l + p.w + other.w) * 0.55) {
              // Check if other actually sits close to the side port
              const wdx = other.x - p.x;
              const wdy = other.y - p.y;
              const wx = sideVec[0] * Math.cos(r) - sideVec[1] * Math.sin(r);
              const wy = sideVec[0] * Math.sin(r) + sideVec[1] * Math.cos(r);
              if (wdx * wx + wdy * wy > 0) isPortMatedOnSide = true;
            }
          }
        }
        if (isPortMatedOnSide) continue;

        if (satOverlap(poly, bodyById.get(other.id))) {
          clashingWith = other.name || other.id;
          break;
        }
      }

      // Check against walls if not yet clashing
      if (!clashingWith) {
        for (const path of paths) {
          if (path.kind === 'walkway' || path.kind === 'aisle_5s') continue;
          if ((path.levelId || 'lv-1') !== (p.levelId || 'lv-1')) continue;
          const pts = path.points || [];
          for (let i = 0; i < pts.length - 1; i++) {
            if (distSegmentToPoly(pts[i].x, pts[i].y, pts[i + 1].x, pts[i + 1].y, poly)) {
              clashingWith = 'Tường bao';
              break;
            }
          }
          if (clashingWith) break;
        }
      }

      const zone = {
        partId: p.id,
        partName: p.name,
        levelId: p.levelId || 'lv-1',
        elevZ: p.z || 0,
        side: s.key,
        depthM: s.valM,
        poly,
        clashing: Boolean(clashingWith),
        clashingWith
      };
      zones.push(zone);
      if (clashingWith) clashes.push(zone);
    }
  }

  return { zones, clashes };
}
