// ==========================================================================
// PHỤ KIỆN LẮP KÈM BĂNG TẢI (ghép tùy chọn từng mặt Trái / Phải)
// Trái / Phải tính theo chiều băng chạy (mũi tên). Động cơ nằm ở mặt Phải.
// Mọi phụ kiện dựng theo chiều dài L hiện tại -> kéo dài băng tải là phụ kiện tự giãn & tự rải thêm.
// ==========================================================================

import { getMechanicalMaterials } from './materials.js';
import { getStudioPbrTextures, createGlowHaloSprite } from '../view3d/pbrStudioTextures.js';

export const LINE_JIG_TYPES = [
  {
    id: 'JIG_ASM_TRAY_01',
    name: 'Khay đen ESD',
    shortName: 'Khay đen ESD',
    dimsM: [0.42, 0.052, 0.34],
    color: '#181c22',
    accentColor: '#eab308',
    desc: 'Khay đen lắp ráp'
  },
  {
    id: 'JIG_CARRIER_01',
    name: 'Jig lò hàn nhỏ',
    shortName: 'Jig lò nhỏ',
    dimsM: [0.38, 0.048, 0.30],
    color: '#334155',
    accentColor: '#94a3b8',
    desc: 'Jig nhỏ hồi gầm'
  },
  {
    id: 'JIG_SMT_OVEN_01',
    name: 'Jig lò lớn SMT',
    shortName: 'Jig lò SMT',
    dimsM: [0.52, 0.048, 0.42],
    color: '#2e3c34',
    accentColor: '#f59e0b',
    desc: 'Jig SMT hồi vòng chữ nhật'
  },
  {
    id: 'JIG_TEST_FIXTURE_01',
    name: 'Jig Test ICT/FCT',
    shortName: 'Jig Test',
    dimsM: [0.48, 0.088, 0.40],
    color: '#475569',
    accentColor: '#dc2626',
    desc: 'Jig qua máy Test'
  }
];

export const LINE_JIG_BY_ID = Object.fromEntries(LINE_JIG_TYPES.map(j => [j.id, j]));

export const RAIL_DEVICE_TYPES = [
  { id: 'start_button',   name: 'Nút ấn START',     shortName: 'Nút START', color: '#22c55e', desc: 'OP đặt phôi lên Jig xong bấm START để thả chạy' },
  { id: 'stop_sensor',    name: 'Cảm biến dừng',    shortName: 'CB Dừng',   color: '#ef4444', desc: 'Chạm cảm biến để dừng Jig hoặc dừng đoạn băng' },
  { id: 'trigger_sensor', name: 'Cảm biến kích chạy', shortName: 'CB Chạy', color: '#06b6d4', desc: 'Chạm cảm biến tự kích chạy băng tải / thả chốt' }
];
export const RAIL_DEVICE_BY_ID = Object.fromEntries(RAIL_DEVICE_TYPES.map(r => [r.id, r]));

export function normalizeRailDevices(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (let i = 0; i < list.length; i++) {
    const d = list[i];
    if (!d || typeof d !== 'object') continue;
    const kind = RAIL_DEVICE_BY_ID[d.kind] ? d.kind : 'stop_sensor';
    const posFrac = Math.max(0.05, Math.min(0.95, Number(d.posFrac ?? 0.5) || 0.5));
    const side = d.side === 'left' ? 'left' : 'right';
    const scope = d.scope === 'belt' ? 'belt' : 'jig';
    out.push({
      id: String(d.id || `rd-${i + 1}`),
      kind,
      posFrac: Math.round(posFrac * 1000) / 1000,
      side,
      scope
    });
  }
  return out;
}

export const MOUNTED_ACC_TYPES = [
  { id: 'screw',        name: 'Máy bắt vít treo',   shortName: 'Máy vít',    sided: true,  needsGantry: true,  dragElevOffsetM: 0.44, defaultPosFrac: 0.24, maxCount: 20, color: '#f59e0b', desc: 'Máy bắt vít treo cân bằng — kéo trượt dọc băng tải trên 3D' },
  { id: 'esd_bin',      name: 'Hộp linh kiện ESD',  shortName: 'Hộp ESD',    sided: true,  needsGantry: true,  dragElevOffsetM: 0.38, defaultPosFrac: 0.37, maxCount: 24, color: '#38bdf8', desc: 'Hộp ESD gắn kẹp đơn — kéo trượt dọc băng tải trên 3D' },
  { id: 'tray',         name: 'Khay liệu',          shortName: 'Khay liệu',  sided: true,  needsGantry: false, dragElevOffsetM: 0.04, defaultPosFrac: 0.63, maxCount: 24, color: '#10b981', desc: 'Khay nhựa đựng liệu gắn cạnh — kéo trượt dọc băng tải trên 3D' },
  { id: 'ionizer_bar',  name: 'Quạt Ion dài',       shortName: 'Ion dài',    sided: false, needsGantry: true,  dragElevOffsetM: 0.86, defaultPosFrac: 0.50, maxCount: 10, color: '#06b6d4', desc: 'Thanh quạt Ion 3 cánh treo cao — kéo trượt dọc chuyền trên 3D' },
  { id: 'ionizer_mini', name: 'Quạt Ion nhỏ',       shortName: 'Ion nhỏ',    sided: true,  needsGantry: false, dragElevOffsetM: 0.16, defaultPosFrac: 0.76, maxCount: 12, color: '#14b8a6', desc: 'Quạt Ion khử tĩnh điện loại nhỏ gắn cạnh băng — kéo trượt dọc chuyền trên 3D' }
];
export const MOUNTED_ACC_BY_ID = Object.fromEntries(MOUNTED_ACC_TYPES.map(m => [m.id, m]));

export function normalizeMountedItems(list, legacyAcc = null) {
  const out = [];
  if (Array.isArray(list)) {
    for (let i = 0; i < list.length; i++) {
      const it = list[i];
      if (!it || typeof it !== 'object') continue;
      const meta = MOUNTED_ACC_BY_ID[it.kind];
      if (!meta) continue;
      const posFrac = Math.max(0.05, Math.min(0.95, Number(it.posFrac ?? 0.5) || 0.5));
      const side = meta.sided ? (it.side === 'left' ? 'left' : 'right') : 'center';
      out.push({
        id: String(it.id || `ma-${meta.id}-${i + 1}`),
        kind: meta.id,
        posFrac: Math.round(posFrac * 1000) / 1000,
        side
      });
    }
    return out;
  }
  // Tương thích ngược nhẹ cho file lưu cũ (tuyệt đối KHÔNG sinh hàng loạt!)
  if (legacyAcc && typeof legacyAcc === 'object') {
    const pushCount = (kind, count, side) => {
      const n = Math.max(0, Math.min(12, Math.round(Number(count) || 0)));
      for (let i = 0; i < n; i++) {
        const frac = n === 1 ? 0.5 : (0.14 + (i / (n - 1)) * 0.72);
        out.push({ id: `ma-${kind}-${side}-${i + 1}`, kind, posFrac: Math.round(frac * 1000) / 1000, side });
      }
    };
    if (legacyAcc.ionizer?.on) pushCount('ionizer_bar', 1, 'center');
    for (const side of ['left', 'right']) {
      if (legacyAcc.screw?.[side]) pushCount('screw', legacyAcc.screw.count > 0 ? legacyAcc.screw.count : 1, side);
      if (legacyAcc.bins?.[side]) pushCount('esd_bin', legacyAcc.bins.count > 0 ? legacyAcc.bins.count : 1, side);
      if (legacyAcc.trays?.[side]) pushCount('tray', legacyAcc.trays.count > 0 ? legacyAcc.trays.count : 1, side);
    }
  }
  return out;
}

/**
 * Đổi số lượng cho 1 loại phụ kiện kéo trượt dọc chuyền (screw / esd_bin / tray / ionizer_bar / ionizer_mini).
 * Giữ nguyên vị trí người dùng đã kéo của các thiết bị đang có, chỉ thêm mới vào khoảng trống rộng nhất hoặc cắt bớt từ cuối!
 */
export function setMountedItemCount(acc, kind, targetCount, defaultSide = 'right') {
  const meta = MOUNTED_ACC_BY_ID[kind];
  if (!meta) return acc;
  const maxN = meta.maxCount || 20;
  const want = Math.max(0, Math.min(maxN, Math.round(Number(targetCount) || 0)));
  const all = normalizeMountedItems(acc?.mountedItems || []);
  const others = all.filter(it => it.kind !== kind);
  const mine = all.filter(it => it.kind === kind);

  if (want === 0) {
    acc.mountedItems = others;
    return acc;
  }
  if (want < mine.length) {
    acc.mountedItems = [...others, ...mine.slice(0, want)];
    return acc;
  }
  const nextMine = [...mine];
  const sideUse = meta.sided ? (defaultSide === 'left' ? 'left' : 'right') : 'center';
  while (nextMine.length < want) {
    // Món đầu tiên dùng vị trí khởi tạo lệch nhau theo từng loại (tránh chồng 5 món vào chung 50%!)
    // Các món tiếp theo tự tìm khoảng trống rộng nhất dọc [0.08 .. 0.92]
    let nextFrac = meta.defaultPosFrac ?? 0.5;
    if (nextMine.length > 0) {
      const fracs = [0.05, ...nextMine.map(m => m.posFrac).sort((a, b) => a - b), 0.95];
      let bestGap = -1;
      for (let i = 0; i < fracs.length - 1; i++) {
        const gap = fracs[i + 1] - fracs[i];
        if (gap > bestGap) {
          bestGap = gap;
          nextFrac = (fracs[i] + fracs[i + 1]) * 0.5;
        }
      }
    } else if (others.some(o => Math.abs(o.posFrac - nextFrac) < 0.05)) {
      const fracs = [0.05, ...others.map(m => m.posFrac).sort((a, b) => a - b), 0.95];
      let bestGap = -1;
      for (let i = 0; i < fracs.length - 1; i++) {
        const gap = fracs[i + 1] - fracs[i];
        if (gap > bestGap) {
          bestGap = gap;
          nextFrac = (fracs[i] + fracs[i + 1]) * 0.5;
        }
      }
    }
    nextMine.push({
      id: `ma-${kind}-${Date.now().toString(36).slice(-4)}${nextMine.length + 1}`,
      kind,
      posFrac: Math.max(0.08, Math.min(0.92, Math.round(nextFrac * 1000) / 1000)),
      side: sideUse
    });
  }
  acc.mountedItems = [...others, ...nextMine];
  return acc;
}

export const DEFAULT_ACCESSORIES = {
  endSensor:  { on: true },
  jigLoop:    { enabled: false, jigType: 'JIG_ASM_TRAY_01', count: 8 },
  railDevices: [],
  mountedItems: [],
  guide:      { left: false, right: false },
  shelf:      { left: false, right: false, width: 300 },
  trough:     { left: false, right: false, width: 100 },
  lamp:       { on: false },
  andon:      { on: false },
  coolingFan: { on: false },
  sop:        { left: false, right: false }
};

export const ACCESSORY_ROWS = [
  { key: 'shelf',      label: 'Thái bản thao tác', sides: true, num: { field: 'width', unit: 'cm', scale: 10, min: 15, max: 60 } },
  { key: 'trough',     label: 'Rãnh 10cm',         sides: true, num: { field: 'width', unit: 'cm', scale: 10, min: 6, max: 25 } },
  { key: 'guide',      label: 'Thanh chắn',        sides: true },
  { key: 'sop',        label: 'Thanh SOP',         sides: true },
  { key: 'endSensor',  label: 'CB cuối băng',      toggle: 'on' },
  { key: 'lamp',       label: 'Đèn LED',           toggle: 'on' },
  { key: 'andon',      label: 'Đèn báo',           toggle: 'on' },
  { key: 'coolingFan', label: 'Quạt hạ nhiệt',     toggle: 'on', pthOnly: true }
];

const CURVED_OR_JUNCTION_CNV_IDS = new Set([
  'CNV_CURVE_90_01',
  'CNV_CURVE_180_01',
  'CNV_TRANSFER_T_01'
]);

/**
 * Nhận diện mọi loại băng tải DẠNG THẲNG (Belt, PTH 2 dây xích, Bánh xe đen, Bi lăn, Con lăn, Hồi Jig dọc/ngang, Nâng lối đi...)
 * Loại trừ băng tải cong (90°/180°), ngã ba chữ T và Lifter.
 */
export function isStraightConveyorPart(part) {
  if (!part) return false;
  const aid = String(part.assetId || '');
  if (CURVED_OR_JUNCTION_CNV_IDS.has(aid) || part.moduleId === 'curved_conveyor') return false;
  if (aid.startsWith('JIG_LIFTER') || part.traits?.lifter) return false;
  return Boolean(
    part.moduleId === 'belt_conveyor_1m' ||
    part.moduleId === 'roller_2m_conveyor' ||
    part.moduleId === 'pth_chain_conveyor' ||
    part.moduleId === 'wheel_manual_conveyor' ||
    part.moduleId === 'jig_return_horiz_conveyor' ||
    part.moduleId === 'jig_xfer_cross_conveyor' ||
    part.moduleId === 'ball_transfer_table' ||
    part.shape === 'conveyor' ||
    aid.startsWith('CNV_')
  );
}

const NON_SLOPED_CNV_ASSET_IDS = new Set([
  'CNV_BALL_TRANSFER_01',
  'CNV_TRANSFER_T_01',
  'CNV_GATE_PASS_01',
  'CNV_JIG_XFER_CROSS_01',
  'CNV_CURVE_90_01',
  'CNV_CURVE_180_01'
]);

const NON_SLOPED_CNV_MODULE_IDS = new Set([
  'curved_conveyor',
  'ball_transfer_table',
  'gate_pass_conveyor',
  'transfer_t_conveyor',
  'jig_xfer_cross_conveyor'
]);

const SLOPED_CNV_ASSET_IDS = new Set([
  'CNV_BELT_1M_01',
  'CNV_JIG_RETURN_01',
  'CNV_ROLLER_2M_01',
  'CNV_PTH_CHAIN_01',
  'CNV_WHEEL_MANUAL_01',
  'CNV_JIG_RETURN_HORIZ_01'
]);

const SLOPED_CNV_MODULE_IDS = new Set([
  'belt_conveyor_1m',
  'roller_2m_conveyor',
  'pth_chain_conveyor',
  'wheel_manual_conveyor',
  'jig_return_horiz_conveyor'
]);

/**
 * Kiểm tra băng tải có hỗ trợ chế độ nghiêng 2 đầu (part.h tại -X và part.hEnd tại +X, tối đa ~28°) hay không.
 */
export function supportsSlopedConveyorPart(part) {
  if (!part) return false;
  if (part.deckPos === 'upper' || part.deckPos === 'lower' || Boolean(part.upperDeck)) return false;
  const aid = String(part.assetId || '');
  const mid = String(part.moduleId || '');
  if (aid.startsWith('JIG_LIFTER') || Boolean(part.traits?.lifter)) return false;
  if (NON_SLOPED_CNV_ASSET_IDS.has(aid) || NON_SLOPED_CNV_MODULE_IDS.has(mid)) return false;
  return Boolean(
    SLOPED_CNV_ASSET_IDS.has(aid) ||
    SLOPED_CNV_MODULE_IDS.has(mid) ||
    (part.shape === 'conveyor' && !aid)
  );
}

/**
 * Tính toán đầy đủ thông số hình học băng tải nghiêng 2 đầu (hStartMm tại -X, hEndMm tại +X, giới hạn độ dốc ~28°).
 */
export function getConveyorSlopeMetrics(part) {
  const Lmm = Math.max(450, Number(part?.l) || 1000);
  const deckPos = part?.deckPos || (part?.upperDeck ? 'upper' : 'floor');
  const isSlimAux = deckPos === 'upper' || deckPos === 'lower';
  const baseH = isSlimAux
    ? Math.max(90, Math.round(Number(part?.h) || 110))
    : Math.max(200, Math.min(1800, Math.round(Number(part?.h) || 800)));
  const canSlope = supportsSlopedConveyorPart(part);
  const rawEnd = (canSlope && part?.hEnd != null && part.hEnd !== '' && typeof part.hEnd !== 'boolean' && Number.isFinite(Number(part.hEnd)))
    ? Math.max(200, Math.min(1800, Math.round(Number(part.hEnd))))
    : baseH;
  const maxDeltaMm = Math.round(Lmm * 0.53);
  const clampedDeltaMm = Math.max(-maxDeltaMm, Math.min(maxDeltaMm, rawEnd - baseH));
  const hStartMm = baseH;
  const hEndMm = baseH + clampedDeltaMm;
  const isSloped = canSlope && Math.abs(hEndMm - hStartMm) >= 5;
  const h1M = hStartMm * 0.001;
  const h2M = hEndMm * 0.001;
  const Lm = Lmm * 0.001;
  const dHM = h2M - h1M;
  const slopeAngleRad = isSloped ? Math.atan2(dHM, Lm) : 0;
  const slopeDeg = (slopeAngleRad * 180) / Math.PI;
  const slopeLenM = isSloped ? Math.hypot(Lm, dHM) : Lm;
  const midHM = (h1M + h2M) * 0.5;
  const maxHM = Math.max(h1M, h2M);
  const minHM = Math.min(h1M, h2M);
  const heightAtFracM = (frac) => h1M + dHM * Math.max(0, Math.min(1, Number(frac) || 0));
  const heightAtLocalXM = (lxM) => heightAtFracM((lxM + Lm * 0.5) / Math.max(0.05, Lm));
  return {
    Lmm,
    Lm,
    deckPos,
    isSlimAux,
    canSlope,
    hStartMm,
    hEndMm,
    maxDeltaMm,
    clampedDeltaMm,
    isSloped,
    h1M,
    h2M,
    dHM,
    slopeAngleRad,
    slopeDeg,
    slopeLenM,
    midHM,
    maxHM,
    minHM,
    heightAtFracM,
    heightAtLocalXM
  };
}

/**
 * Toàn bộ băng tải dạng thẳng đều hỗ trợ đầy đủ phụ kiện (Thái bản, Rãnh 10cm, Thanh treo SOP/Đèn/Vít/Hộp ESD, Cảm biến, Bộ Jig, Nút START trượt).
 * Riêng băng tải hồi Jig chạy thấp sát sàn dưới gầm (<45cm & z<40cm) giữ bộ phụ kiện gọn tránh cấn khung trên.
 */
export function supportsFullStraightAccessories(part) {
  if (!isStraightConveyorPart(part)) return false;
  const aid = String(part.assetId || '');
  const isLowUnderBelt = (aid === 'CNV_JIG_RETURN_01' || Boolean(part.traits?.is_return_conveyor)) &&
    !part.upperDeck && (part.z || 0) < 400 && (part.h || 800) < 450;
  return !isLowUnderBelt;
}

const SIDES = [['left', -1], ['right', 1]];

export function normalizeAccessories(acc, isReturn = false) {
  const out = JSON.parse(JSON.stringify(DEFAULT_ACCESSORIES));
  if (isReturn) out.endSensor = { on: false };
  if (!acc) return out;
  for (const k of Object.keys(out)) {
    if (k === 'railDevices') {
      out.railDevices = normalizeRailDevices(acc.railDevices);
    } else if (k === 'mountedItems') {
      out.mountedItems = normalizeMountedItems(acc.mountedItems, acc);
    } else if (acc[k]) {
      out[k] = { ...out[k], ...acc[k] };
    }
  }
  return out;
}

/**
 * Số công nhân tự tính: mỗi mặt có thái bản -> ~1 người mỗi 1.2m
 */
export function estimateOperators(acc, lengthMm) {
  let n = 0;
  for (const [side] of SIDES) {
    if (acc.shelf?.[side]) {
      n += Math.max(1, Math.floor(lengthMm / 1200));
    }
  }
  return n;
}

/**
 * Kích thước cơ khí chung (mm) — khớp với beltConveyor1m.js
 */
export function computeConveyorDims(part) {
  const L = Math.max(450, part.l || 1000);
  const W = Math.max(280, part.w || 600);
  const H = Math.max(90, part.h || 800);
  const slope = getConveyorSlopeMetrics(part);
  const effMaxH = slope.isSloped ? Math.max(H, slope.hEndMm) : H;
  const isLow = effMaxH < 450 || part.assetId === 'CNV_JIG_RETURN_01' || Boolean(part.traits?.is_return_conveyor);
  const endMargin = isLow ? 42 : 62;
  const frameT = isLow ? 28 : 36;
  const drumSpan = Math.max(200, L - endMargin * 2);
  const halfSpan = drumSpan * 0.5;
  const railZ = W * 0.5 - frameT * 0.5;
  const outer = W * 0.5;
  const beltW = Math.max(180, W - frameT * 2);
  const legInset = Math.min(200, L * 0.2);
  const legSpan = Math.max(120, L - legInset * 2);
  const numStands = Math.max(2, Math.ceil(legSpan / 1850) + 1);
  const standXs = [];
  for (let s = 0; s < numStands; s++) {
    standXs.push(-legSpan * 0.5 + (s / (numStands - 1)) * legSpan);
  }
  return { L, W, H, beltW, isLow, halfSpan, drumSpan, railZ, outer, frameT, standXs, legSpan };
}

// Động cơ lắp dưới gầm -> cả hai mặt Trái & Phải đều dùng trọn chiều dài băng tải
function sideRangeMm(d, side) {
  const xa = -d.halfSpan + 10;
  const xb = d.halfSpan - 10;
  return xb - xa >= 150 ? [xa, xb] : null;
}

function spread(n, a, b) {
  if (n <= 0) return [];
  if (n === 1) return [(a + b) * 0.5];
  const step = (b - a) / n;
  return Array.from({ length: n }, (_, i) => a + step * (i + 0.5));
}

let _accMats = null;
function accessoryMaterials(THREE) {
  if (_accMats && _accMats.THREE === THREE) return _accMats;
  const pbr = getStudioPbrTextures(THREE);
  const std = (c, m, r, extra = {}) => new THREE.MeshStandardMaterial({ color: new THREE.Color(c), metalness: m, roughness: r, ...extra });
  _accMats = {
    THREE,
    esdBoard: std('#0b6245', 0.04, 0.56, {
      envMapIntensity: 0.26,
      ...(pbr.esdBeltBumpMap ? { bumpMap: pbr.esdBeltBumpMap, bumpScale: 0.002 } : {})
    }),
    ledBody: std('#e2e8f0', 0.62, 0.26, pbr.brushedRoughMap ? { roughnessMap: pbr.brushedRoughMap } : {}),
    ledDiffuser: std('#ffffff', 0, 0.22, { emissive: new THREE.Color('#f0f9ff'), emissiveIntensity: 1.45 }),
    ledWash: pbr.ledWashTex ? new THREE.MeshBasicMaterial({
      map: pbr.ledWashTex,
      color: 0xf0f9ff,
      transparent: true,
      opacity: 0.075,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide
    }) : null,
    binEsd: std('#1a1d22', 0.05, 0.56),
    binInner: std('#262a31', 0.05, 0.62),
    label: std('#f8fafc', 0, 0.65),
    trayPlastic: std('#1f242c', 0.06, 0.48),
    sopPaper: std('#ffffff', 0, 0.52, pbr.sopSheetMap ? { map: pbr.sopSheetMap } : {}),
    sopBorder: std('#cbd5e1', 0.25, 0.36),
    sopHeader: std('#0f766e', 0.05, 0.42),
    balancerRed: std('#dc2626', 0.25, 0.36),
    balancerTrim: std('#1e293b', 0.30, 0.44),
    driverYellow: std('#facc15', 0.15, 0.40),
    andonRed: std('#ef4444', 0.10, 0.26, { emissive: new THREE.Color('#dc2626'), emissiveIntensity: 0.25 }),
    andonAmber: std('#f59e0b', 0.10, 0.26, { emissive: new THREE.Color('#d97706'), emissiveIntensity: 0.25 }),
    andonGreen: std('#22c55e', 0.10, 0.26, { emissive: new THREE.Color('#16a34a'), emissiveIntensity: 1.4 }),
    estopOrange: std('#f97316', 0.12, 0.40),
    ionizerBody: std('#eef2f6', 0.14, 0.36, pbr.powderRoughMap ? { roughnessMap: pbr.powderRoughMap } : {}),
    cable: std('#111827', 0.1, 0.6),
    sensorBody: std('#1e293b', 0.2, 0.4),
    sensorBeam: new THREE.MeshBasicMaterial({ color: 0xef4444, transparent: true, opacity: 0.45 }),
    trigBeam: new THREE.MeshBasicMaterial({ color: 0x06b6d4, transparent: true, opacity: 0.45 }),
    hitInvisible: new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.001, depthWrite: false }),
    miniIonLed: std('#22c55e', 0.0, 0.25, { emissive: new THREE.Color('#16a34a'), emissiveIntensity: 1.4 }),
    ribbonGreen: std('#22c55e', 0.0, 0.65),
    endSensorLedBase: std('#22c55e', 0.0, 0.25, { emissive: new THREE.Color('#16a34a'), emissiveIntensity: 1.4 }),
    startBtnBase: std('#22c55e', 0.0, 0.25, { emissive: new THREE.Color('#15803d'), emissiveIntensity: 1.35 }),
    stopLedBase: std('#ef4444', 0.0, 0.28, { emissive: new THREE.Color('#b91c1c'), emissiveIntensity: 1.3 }),
    trigLedBase: std('#06b6d4', 0.0, 0.25, { emissive: new THREE.Color('#0e7490'), emissiveIntensity: 1.4 })
  };
  const texKeys = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'bumpMap', 'emissiveMap', 'alphaMap', 'aoMap'];
  for (const [k, mat] of Object.entries(_accMats)) {
    if (k === 'THREE' || !mat) continue;
    mat.userData = { ...(mat.userData || {}), _sharedCached: true };
    for (const tk of texKeys) {
      if (mat[tk]) {
        mat[tk].userData = { ...(mat[tk].userData || {}), _sharedCached: true };
      }
    }
  }
  return _accMats;
}

/**
 * Dựng toàn bộ phụ kiện 3D. h = bộ hàm vẽ khối từ beltConveyor1m (addBox, addCylX, addCylZ, root, geos)
 */
export function buildConveyorAccessories3D(THREE, part, acc, h) {
  const MM = 0.001;
  const mats = getMechanicalMaterials(THREE);
  const am = accessoryMaterials(THREE);
  const d = computeConveyorDims(part);
  const slope = getConveyorSlopeMetrics(part);
  const isSloped = slope.isSloped;
  const H = d.H * MM;
  const railZ = d.railZ * MM;
  const outer = d.outer * MM;
  const drumDrop = d.isLow ? 0.031 : 0.054;
  const drumY = H - drumDrop;
  const { addBox, addCylX, addCylZ, root, geos } = h;

  const boxRot = (sx, sy, sz, px, py, pz, rotX, mat, parent = root) => {
    const m = addBox(sx, sy, sz, px, py, pz, mat, parent);
    m.rotation.x = rotX;
    return m;
  };

  const shelfInfo = {}; // side -> { zIn, zc, sw, yTop, xa, xb }

  for (const [side, s] of SIDES) {
    const range = sideRangeMm(d, side);
    if (!range) continue;
    const xa = range[0] * MM;
    const xb = range[1] * MM;
    const len = xb - xa;
    const xc = (xa + xb) * 0.5;
    const bracketXs = spread(Math.max(2, Math.round(len / 0.8)), xa, xb);

    // ---------------- RÃNH HỘP DỌC BĂNG (U-channel ~10cm) — ẩn khi băng tải đang đặt nghiêng ----------------
    let troughW = 0;
    if (!isSloped && acc.trough[side]) {
      troughW = Math.min(250, Math.max(60, acc.trough.width)) * MM;
      const depth = 0.06;
      const zIn = s * (outer + 0.035);
      const zc = zIn + s * troughW * 0.5;
      const yTop = Math.max(0.06, H - 0.012);
      const yBot = Math.max(0.030, yTop - depth);
      const effDepth = Math.max(0.020, yTop - yBot);
      addBox(len, 0.003, troughW, xc, yBot, zc, mats.galvanizedSteel);
      addBox(len, effDepth, 0.003, xc, yBot + effDepth * 0.5, zIn, mats.galvanizedSteel);
      addBox(len, effDepth, 0.003, xc, yBot + effDepth * 0.5, zIn + s * troughW, mats.galvanizedSteel);
      addBox(0.003, effDepth, troughW, xa, yBot + effDepth * 0.5, zc, mats.galvanizedSteel);
      addBox(0.003, effDepth, troughW, xb, yBot + effDepth * 0.5, zc, mats.galvanizedSteel);
      addCylX(0.004, len, xc, yTop, zIn + s * troughW, mats.stainless);
      const span = 0.035 + troughW;
      for (const bx of bracketXs) {
        addBox(0.03, 0.006, span, bx, Math.max(0.025, yBot - 0.005), s * (outer + span * 0.5), mats.castAluminum);
      }
    }

    // ---------------- THÁI BẢN THAO TÁC (~30cm) — ẩn khi băng tải đang đặt nghiêng ----------------
    const shelfOn = !isSloped && Boolean(acc.shelf?.[side]);
    if (shelfOn) {
      const sw = Math.min(600, Math.max(150, Number(acc.shelf.width) || 300)) * MM;
      const thick = 0.025;
      const zIn = s * (outer + 0.035 + (troughW ? troughW + 0.012 : 0));
      const zc = zIn + s * sw * 0.5;
      const yTop = Math.max(0.075, H - 0.025);
      const underBeamY = Math.max(0.040, yTop - thick - 0.02);
      addBox(len, thick, sw, xc, yTop - thick * 0.5, zc, am.esdBoard);
      // Nẹp nhôm mép trước + 2 thanh nhôm đỡ bụng (giới hạn >= 0.02m trên sàn)
      addBox(len, 0.035, 0.006, xc, Math.max(0.038, yTop - 0.014), zIn + s * sw, mats.aluminum);
      addBox(len, 0.04, 0.02, xc, underBeamY, zIn + s * 0.03, mats.aluminum);
      addBox(len, 0.04, 0.02, xc, underBeamY, zIn + s * (sw - 0.03), mats.aluminum);
      // Tay đỡ tam giác bắt vào sườn khung (giới hạn an toàn >= 0.02m khi băng tải hạ thấp 220–350mm)
      const armSpan = Math.abs(zIn + s * sw - s * outer);
      for (const bx of bracketXs) {
        const armY = Math.max(0.033, yTop - thick - 0.045);
        addBox(0.025, 0.025, armSpan, bx, armY, s * outer + s * armSpan * 0.5, mats.aluminum);
        const z0 = s * outer;
        const y0 = Math.max(0.032, drumY - 0.12);
        const z1 = zIn + s * sw * 0.75;
        const y1 = armY;
        if (y1 - y0 >= 0.015) {
          const dz = z1 - z0, dy = y1 - y0;
          const dl = Math.hypot(dz, dy);
          boxRot(0.022, 0.022, dl, bx, (y0 + y1) * 0.5, (z0 + z1) * 0.5, Math.atan2(-dy, dz), mats.castAluminum);
        }
      }
      shelfInfo[side] = { zIn, zc, sw, yTop, xa, xb };
    }

    // ---------------- THANH CHẮN DẪN HƯỚNG BÊN SƯỜN (cho băng tải PTH / Con lăn / Bánh xe / Bi lăn / Hồi Jig) ----------------
    if (!h.hasOwnGuide && acc.guide?.[side]) {
      const guideZ = s * (outer - 0.018);
      if (isSloped) {
        const guideLen = Math.max(0.24, slope.slopeLenM - 0.08);
        const rail = addCylX(0.006, guideLen, 0, slope.midHM + 0.046, guideZ, mats.stainless);
        rail.rotation.z = Math.PI * 0.5 + slope.slopeAngleRad;
        for (const bx of bracketXs) {
          const by = slope.heightAtLocalXM(bx);
          addBox(0.024, 0.056, 0.016, bx, by + 0.016, s * (outer - 0.004), mats.plasticBlack);
        }
      } else {
        const guideY = H + 0.044;
        addCylX(0.006, len, xc, guideY, guideZ, mats.stainless);
        for (const bx of bracketXs) {
          addBox(0.024, 0.056, 0.016, bx, H + 0.016, s * (outer - 0.004), mats.plasticBlack);
        }
      }
    }
  }

  // ---------------- CẢM BIẾN DỪNG CUỐI BĂNG (Mặc định BẬT ở đầu +X) ----------------
  if (acc.endSensor?.on) {
    const sx = d.halfSpan * MM - 0.055;
    const endRefH = isSloped ? slope.h2M : H;
    const endDrumY = endRefH - drumDrop;
    const sy = endRefH + 0.042;
    for (const s of [-1, 1]) {
      const sz = s * (outer - 0.012);
      addBox(0.014, 0.052, 0.008, sx, endDrumY + 0.042, s * (outer - 0.004), mats.stainless);
      addBox(0.026, 0.028, 0.024, sx, sy, sz, am.sensorBody);
    }
    const ledMat = am.endSensorLedBase.clone();
    ledMat.userData = { ...(ledMat.userData || {}), _sharedCached: false };
    const led = addBox(0.014, 0.014, 0.014, sx, sy + 0.019, -(outer - 0.012), ledMat);
    led.name = 'end_sensor_led';
    const beam = addBox(0.003, 0.003, (outer - 0.024) * 2, sx, sy, 0, am.sensorBeam);
    beam.name = 'end_sensor_beam';
  }

  // ---------------- CẢM BIẾN & NÚT ẤN START TRƯỢT TỰ DO DỌC RAY BĂNG TẢI ----------------
  const railDevs = normalizeRailDevices(acc.railDevices);
  if (railDevs.length) {
    const hitMat = am.hitInvisible;
    const startBtnMat = am.startBtnBase;
    const stopLedMat = am.stopLedBase;
    const trigLedMat = am.trigLedBase;
    const trigBeamMat = am.trigBeam;

    const tagRailMesh = (mesh, dev) => {
      if (!mesh) return mesh;
      mesh.userData = mesh.userData || {};
      mesh.userData.railDevice = { partId: part.id, deviceId: dev.id, kind: dev.kind };
      return mesh;
    };

    const spanM = d.drumSpan * MM;
    const xStartM = -d.halfSpan * MM;
    for (const dev of railDevs) {
      const dx = xStartM + dev.posFrac * spanM;
      const devY = isSloped ? slope.heightAtLocalXM(dx) : H;
      const devDrumY = devY - drumDrop;
      const sideSign = dev.side === 'left' ? -1 : 1;
      const zSide = sideSign * (outer + 0.036);

      if (dev.kind === 'start_button') {
        // Hộp nút ấn START công nghiệp trượt trên ray (vỏ vàng an toàn + nút bấm xanh lá phát sáng!)
        tagRailMesh(addBox(0.064, 0.048, 0.056, dx, devY - 0.015, zSide, mats.safetyYellow), dev);
        tagRailMesh(addBox(0.022, 0.028, 0.044, dx, devY - 0.025, sideSign * (outer + 0.008), mats.aluminum), dev);
        const capMat = startBtnMat.clone();
        capMat.userData = { ...(capMat.userData || {}), _sharedCached: false };
        const cap = addBox(0.036, 0.020, 0.036, dx, devY + 0.019, zSide, capMat);
        cap.name = `rail_dev_led_${dev.id}`;
        tagRailMesh(cap, dev);
        // Vùng kéo trượt lớn dễ nắm chuột trên 3D
        const hit = addBox(0.18, 0.16, 0.18, dx, devY + 0.02, zSide, hitMat);
        hit.name = `rail_dev_hit_${dev.id}`;
        tagRailMesh(hit, dev);
      } else {
        // Cụm cảm biến quang (Dừng: đỏ | Kích chạy: xanh cyan) trượt dọc ray + tia laser cắt ngang băng
        const sy = devY + 0.044;
        const isTrig = dev.kind === 'trigger_sensor';
        for (const s of [-1, 1]) {
          tagRailMesh(addBox(0.016, 0.056, 0.010, dx, devDrumY + 0.044, s * (outer - 0.004), mats.stainless), dev);
          tagRailMesh(addBox(0.030, 0.032, 0.028, dx, sy, s * (outer - 0.012), am.sensorBody), dev);
        }
        const ledDevMat = (isTrig ? trigLedMat : stopLedMat).clone();
        ledDevMat.userData = { ...(ledDevMat.userData || {}), _sharedCached: false };
        const led = addBox(0.018, 0.018, 0.018, dx, sy + 0.022, sideSign * (outer - 0.012), ledDevMat);
        led.name = `rail_dev_led_${dev.id}`;
        tagRailMesh(led, dev);
        const bMesh = addBox(0.004, 0.004, (outer - 0.024) * 2, dx, sy, 0, isTrig ? trigBeamMat : am.sensorBeam);
        bMesh.name = `rail_dev_beam_${dev.id}`;
        tagRailMesh(bMesh, dev);
        const hit = addBox(0.18, 0.16, outer * 2 + 0.12, dx, sy, 0, hitMat);
        hit.name = `rail_dev_hit_${dev.id}`;
        tagRailMesh(hit, dev);
      }
    }
  }

  // ---------------- PHỤ KIỆN TRẠM ĐƠN LẺ KÉO TRƯỢT DỌC CHUYỀN (KHÔNG SINH HÀNG LOẠT!) ----------------
  // Bao gồm: Khay liệu (tray), Quạt Ion nhỏ (ionizer_mini), Máy bắt vít (screw), Hộp ESD (esd_bin), Quạt Ion dài (ionizer_bar)
  const mountedList = normalizeMountedItems(acc.mountedItems, acc);
  const hitMatMounted = am.hitInvisible;
  const miniIonLedMat = am.miniIonLed;
  const ribbonGreenMat = am.ribbonGreen;

  const tagMountedMesh = (mesh, item) => {
    if (!mesh) return mesh;
    const meta = MOUNTED_ACC_BY_ID[item.kind] || {};
    mesh.userData = mesh.userData || {};
    mesh.userData.railDevice = {
      partId: part.id,
      deviceId: item.id,
      kind: item.kind,
      isMountedAcc: true,
      sided: Boolean(meta.sided),
      elevOffsetM: meta.dragElevOffsetM || 0.2
    };
    return mesh;
  };

  const spanMAll = d.drumSpan * MM;
  const xStartAll = -d.halfSpan * MM;

  // 1) Phụ kiện trượt gắn cạnh băng tải (không cần khung trên đầu): Khay liệu & Quạt Ion nhỏ
  for (const item of mountedList) {
    if (item.kind !== 'tray' && item.kind !== 'ionizer_mini') continue;
    const ix = xStartAll + item.posFrac * spanMAll;
    const itemH = isSloped ? slope.heightAtLocalXM(ix) : H;
    const side = item.side === 'left' ? 'left' : 'right';
    const s = side === 'left' ? -1 : 1;
    const sh = shelfInfo[side];

    if (item.kind === 'tray') {
      const tz = sh ? Math.min(0.22, sh.sw - 0.03) : 0.20;
      const tx = 0.30, ty = 0.048, wt = 0.005;
      const zc = sh ? sh.zc : s * (outer + 0.035 + tz * 0.5);
      const yBase = sh ? sh.yTop : (itemH - 0.022);
      if (!sh) {
        // Kẹp bát nhôm gọn gắn riêng 1 khay vào sườn băng tải
        tagMountedMesh(addBox(0.22, 0.012, tz + 0.04, ix, yBase - 0.006, s * (outer + tz * 0.5 + 0.015), mats.aluminum), item);
      }
      tagMountedMesh(addBox(tx, wt, tz, ix, yBase + wt * 0.5, zc, am.trayPlastic), item);
      tagMountedMesh(addBox(tx, ty, wt, ix, yBase + ty * 0.5, zc - tz * 0.5, am.trayPlastic), item);
      tagMountedMesh(addBox(tx, ty, wt, ix, yBase + ty * 0.5, zc + tz * 0.5, am.trayPlastic), item);
      tagMountedMesh(addBox(wt, ty, tz, ix - tx * 0.5, yBase + ty * 0.5, zc, am.trayPlastic), item);
      tagMountedMesh(addBox(wt, ty, tz, ix + tx * 0.5, yBase + ty * 0.5, zc, am.trayPlastic), item);
      const hit = addBox(tx + 0.14, ty + 0.18, tz + 0.14, ix, yBase + ty * 0.5 + 0.04, zc, hitMatMounted);
      hit.name = `rail_dev_hit_${item.id}`;
      tagMountedMesh(hit, item);
    } else if (item.kind === 'ionizer_mini') {
      // Quạt Ion khử tĩnh điện loại nhỏ gắn kẹp cạnh băng tải / thái bản (nghiêng hướng vào vùng thao tác!)
      const zc = sh ? (sh.zIn + s * 0.085) : s * (outer + 0.095);
      const yBase = sh ? sh.yTop : (itemH - 0.018);
      // Chân đế chữ U + kẹp vào sườn băng
      tagMountedMesh(addBox(0.16, 0.014, 0.12, ix, yBase + 0.007, zc, mats.castAluminum), item);
      if (!sh) {
        tagMountedMesh(addBox(0.06, 0.022, 0.11, ix, yBase - 0.006, s * (outer + 0.045), mats.aluminum), item);
      }
      // Hai tai đỡ đứng hai bên thân quạt
      tagMountedMesh(addBox(0.012, 0.11, 0.024, ix - 0.082, yBase + 0.068, zc, mats.aluminum), item);
      tagMountedMesh(addBox(0.012, 0.11, 0.024, ix + 0.082, yBase + 0.068, zc, mats.aluminum), item);
      // Thân quạt nghiêng hướng về phía mặt băng tải
      const fanG = new THREE.Group();
      fanG.position.set(ix, yBase + 0.125, zc);
      fanG.rotation.x = -s * 0.24;
      root.add(fanG);
      tagMountedMesh(addBox(0.155, 0.155, 0.092, 0, 0, 0, am.ionizerBody, fanG), item);
      // Lưới bảo vệ quạt tròn tối màu mặt thổi
      tagMountedMesh(addCylZ(0.062, 0.012, 0, 0, -s * 0.048, mats.plasticBlack, fanG), item);
      tagMountedMesh(addCylZ(0.022, 0.016, 0, 0, -s * 0.050, mats.stainless, fanG), item);
      // Đèn LED xanh báo hoạt động + núm chỉnh tốc độ
      tagMountedMesh(addBox(0.016, 0.010, 0.010, 0.052, 0.058, -s * 0.048, miniIonLedMat, fanG), item);
      const hit = addBox(0.32, 0.32, 0.30, ix, yBase + 0.12, zc, hitMatMounted);
      hit.name = `rail_dev_hit_${item.id}`;
      tagMountedMesh(hit, item);
    }
  }

  // ---------------- GIÀN QUẠT HẠ NHIỆT CƯỠNG BỨC (Băng tải xích PTH: CNV_PTH_CHAIN_01) ----------------
  // Đặt độc lập trên trụ nhôm 40x40 của riêng giàn quạt (không phụ thuộc khung treo đèn Gantry!)
  const isPthChain = part?.assetId === 'CNV_PTH_CHAIN_01' || part?.moduleId === 'pth_chain_conveyor';
  if (isPthChain && acc.coolingFan?.on) {
    buildPthCoolingFanHood3D(THREE, d, H, railZ, mats, geos, addBox, root, slope);
  }

  // ---------------- KHUNG TREO TRÊN ĐẦU (đèn LED, andon đỏ, SOP, và phụ kiện treo trượt: Ion dài, Máy vít, Hộp ESD) ----------------
  const anySide = (k) => Boolean(acc[k]?.left || acc[k]?.right);
  const needGantryForMounted = mountedList.some(m => MOUNTED_ACC_BY_ID[m.kind]?.needsGantry);
  const needTop = Boolean(acc.lamp?.on || acc.andon?.on || anySide('sop') || needGantryForMounted);
  if (!needTop) return;

  const topY = isSloped ? (slope.maxHM + 1.02) : (H + 1.24);
  let postXs = d.standXs.map(x => x * MM);
  if (postXs.length < 2) postXs = [-d.halfSpan * MM + 0.06, d.halfSpan * MM - 0.06];
  const px0 = postXs[0];
  const px1 = postXs[postXs.length - 1];
  const pspan = px1 - px0;
  const pxc = (px0 + px1) * 0.5;

  for (const x of postXs) {
    const postBase = isSloped ? Math.max(0.05, slope.heightAtLocalXM(x) - 0.05) : (drumY + 0.04);
    const postH = Math.max(0.24, topY - postBase);
    for (const s of [-1, 1]) {
      addBox(0.04, postH, 0.04, x, postBase + postH * 0.5, s * railZ, mats.aluminum);
      addBox(0.006, Math.max(0.04, postH - 0.04), 0.003, x, postBase + postH * 0.5, s * (railZ + 0.021), mats.tSlot);
    }
    addBox(0.04, 0.04, railZ * 2 + 0.04, x, topY - 0.02, 0, mats.aluminum);
  }
  for (const s of [-1, 1]) {
    addBox(pspan + 0.04, 0.04, 0.04, pxc, topY - 0.02, s * railZ, mats.aluminum);
  }

  // Hộp nút dừng khẩn cấp màu cam gắn trên cột trụ phía thao tác
  const estopSide = (acc.sop?.left || acc.shelf?.left) ? -1 : 1;
  for (const x of postXs) {
    const ez = estopSide * (railZ + 0.036);
    const ey = isSloped ? Math.min(topY - 0.16, slope.heightAtLocalXM(x) + 0.42) : (H + 0.42);
    addBox(0.062, 0.068, 0.046, x, ey, ez, am.estopOrange);
    addCylZ(0.015, 0.016, x, ey, ez + estopSide * 0.028, mats.estopRed);
  }

  // Tháp đèn Andon 3 tầng sống trên đỉnh mỗi cột trụ gantry
  if (acc.andon?.on) {
    for (const x of postXs) {
      for (const s of [-1, 1]) {
        const bz = s * railZ;
        // Đế trụ nhôm + Tháp đèn Andon 3 tầng sống (Xanh · Vàng · Đỏ + Quầng sáng mềm theo trạng thái mô phỏng)
        const stem = new THREE.Mesh(geos.unitCylX, mats.stainless);
        stem.scale.set(0.012, 0.040, 0.012);
        stem.position.set(x, topY + 0.020, bz);
        root.add(stem);

        const cap = new THREE.Mesh(geos.unitCylX, mats.plasticBlack);
        cap.scale.set(0.028, 0.014, 0.028);
        cap.position.set(x, topY + 0.044, bz);
        root.add(cap);

        const gMat = am.andonGreen.clone();
        gMat.userData = { ...(gMat.userData || {}), _sharedCached: false };
        const aMat = am.andonAmber.clone();
        aMat.userData = { ...(aMat.userData || {}), _sharedCached: false };
        const rMat = am.andonRed.clone();
        rMat.userData = { ...(rMat.userData || {}), _sharedCached: false };
        const gTier = new THREE.Mesh(geos.unitCylX, gMat);
        gTier.name = 'andon_green';
        gTier.scale.set(0.026, 0.032, 0.026);
        gTier.position.set(x, topY + 0.067, bz);
        const aTier = new THREE.Mesh(geos.unitCylX, aMat);
        aTier.name = 'andon_amber';
        aTier.scale.set(0.026, 0.032, 0.026);
        aTier.position.set(x, topY + 0.099, bz);
        const rTier = new THREE.Mesh(geos.unitCylX, rMat);
        rTier.name = 'andon_red';
        rTier.scale.set(0.026, 0.032, 0.026);
        rTier.position.set(x, topY + 0.131, bz);
        const topCap = new THREE.Mesh(geos.unitCylX, mats.plasticBlack);
        topCap.scale.set(0.028, 0.010, 0.028);
        topCap.position.set(x, topY + 0.152, bz);
        root.add(gTier, aTier, rTier, topCap);

        const halo = createGlowHaloSprite(THREE, '#22c55e', 0.24, 0.42);
        halo.name = 'andon_halo';
        if (halo.material) {
          halo.material.userData = { ...(halo.material.userData || {}), _sharedCached: false };
        }
        halo.position.set(x, topY + 0.098, bz);
        root.add(halo);
      }
    }
  }

  // Hai dãy đèn LED tuýp công nghiệp nhô hẳn ra phía trước mặt thao tác + dải ánh sáng tỏa dịu xuống bàn
  if (acc.lamp?.on) {
    const lx0 = px0 + 0.04;
    const lx1 = px1 - 0.04;
    const segs = Math.max(1, Math.ceil((lx1 - lx0) / 1.25));
    const segL = (lx1 - lx0) / segs;
    const armOut = 0.145;
    for (const s of [-1, 1]) {
      const lampZ = s * (railZ + armOut);
      const lampY = topY - 0.04;
      for (const x of postXs) {
        addBox(0.03, 0.028, armOut, x, topY - 0.02, s * (railZ + armOut * 0.5), mats.aluminum);
      }
      for (let i = 0; i < segs; i++) {
        const cx = lx0 + segL * (i + 0.5);
        const lg = new THREE.Group();
        lg.position.set(cx, lampY, lampZ);
        lg.rotation.x = s * 0.31;
        root.add(lg);
        addBox(segL - 0.03, 0.030, 0.068, 0, 0, 0, am.ledBody, lg);
        addBox(segL - 0.05, 0.008, 0.052, 0, -0.016, 0, am.ledDiffuser, lg);
        if (am.ledWash) {
          const wash = new THREE.Mesh(new THREE.PlaneGeometry(segL - 0.06, 0.24), am.ledWash);
          wash.name = `led_wash_${i}`;
          wash.position.set(0, -0.14, 0);
          lg.add(wash);
        }
      }
    }
  }

  // Thanh nhôm ngang tầm mắt treo phiếu hướng dẫn công việc SOP
  if (anySide('sop')) {
    const sopY = isSloped ? Math.min(topY - 0.28, slope.maxHM + 0.56) : (H + 0.68);
    for (const [side, s] of SIDES) {
      if (!acc.sop[side]) continue;
      const beamZ = s * (railZ - 0.008);
      addBox(pspan, 0.028, 0.028, pxc, sopY, beamZ, mats.aluminum);
      const nFrames = Math.max(1, Math.floor(pspan / 0.85));
      for (const fx of spread(nFrames, px0 + 0.06, px1 - 0.06)) {
        const fg = new THREE.Group();
        fg.position.set(fx, sopY + 0.02, beamZ + s * 0.024);
        fg.rotation.x = -s * 0.08;
        root.add(fg);
        addBox(0.295, 0.215, 0.004, 0, 0, 0, am.sopBorder, fg);
        addBox(0.280, 0.200, 0.002, 0, -0.003, s * 0.003, am.sopPaper, fg);
        addBox(0.280, 0.028, 0.0025, 0, 0.082, s * 0.004, am.sopHeader, fg);
      }
    }
  }

  // 2) Phụ kiện treo khung trên đầu kéo trượt từng cái dọc chuyền: Quạt Ion dài, Máy bắt vít, Hộp ESD
  const hasAnyEsdBinSide = { left: false, right: false };
  for (const item of mountedList) {
    if (item.kind === 'esd_bin') hasAnyEsdBinSide[item.side === 'left' ? 'left' : 'right'] = true;
  }
  const esdRailY = isSloped ? (slope.maxHM + 0.30) : (H + 0.36);
  // Thanh ray trượt nhôm mảnh chạy dọc phía có Hộp ESD (không tạo kệ bản lớn che băng!)
  for (const [side, s] of SIDES) {
    if (!hasAnyEsdBinSide[side]) continue;
    addBox(pspan, 0.024, 0.024, pxc, esdRailY, s * railZ, mats.aluminum);
  }

  for (const item of mountedList) {
    const ix = Math.max(px0 + 0.06, Math.min(px1 - 0.06, xStartAll + item.posFrac * spanMAll));
    const s = item.side === 'left' ? -1 : 1;

    if (item.kind === 'ionizer_bar') {
      // Quạt Ion dài (3 quạt treo giữa băng tải + dải ruy-băng xanh báo gió + đèn LED xanh)
      const ionY = isSloped ? (topY - 0.18) : (H + 0.86);
      const barLen = Math.min(0.78, Math.max(0.46, pspan * 0.72));
      tagMountedMesh(addBox(0.024, 0.024, railZ * 1.9, ix, ionY + 0.09, 0, mats.aluminum), item);
      tagMountedMesh(addCylX(0.010, 0.12, ix - barLen * 0.32, ionY + 0.055, 0, mats.stainless), item);
      tagMountedMesh(addCylX(0.010, 0.12, ix + barLen * 0.32, ionY + 0.055, 0, mats.stainless), item);
      const barG = new THREE.Group();
      barG.position.set(ix, ionY, 0);
      barG.rotation.x = 0.18;
      root.add(barG);
      tagMountedMesh(addBox(barLen, 0.095, 0.145, 0, 0, 0, am.ionizerBody, barG), item);
      for (const fOff of [-barLen * 0.30, 0, barLen * 0.30]) {
        tagMountedMesh(addCylZ(0.044, 0.012, fOff, -0.006, 0.072, mats.plasticBlack, barG), item);
        tagMountedMesh(addBox(0.012, 0.085, 0.002, fOff, -0.058, 0.078, ribbonGreenMat, barG), item);
      }
      tagMountedMesh(addBox(0.018, 0.012, 0.008, barLen * 0.44, 0.024, 0.075, miniIonLedMat, barG), item);
      const hitBar = addBox(barLen + 0.24, 0.36, 0.44, ix, ionY, 0, hitMatMounted);
      hitBar.name = `rail_dev_hit_${item.id}`;
      tagMountedMesh(hitBar, item);
    } else if (item.kind === 'screw') {
      // Máy bắt vít treo đơn lẻ (Balancer đỏ-đen + dây cáp + súng bắn vít điện)
      const bz = s * (railZ + 0.045);
      const balY = topY - 0.11;
      const screwRefH = isSloped ? slope.heightAtLocalXM(ix) : H;
      tagMountedMesh(addBox(0.026, 0.026, 0.068, ix, topY - 0.03, s * (railZ + 0.02), mats.aluminum), item);
      tagMountedMesh(addCylZ(0.068, 0.042, ix, balY, bz, am.balancerRed), item);
      tagMountedMesh(addCylZ(0.046, 0.048, ix, balY, bz, am.balancerTrim), item);

      const cableTop = balY - 0.065;
      const cableBot = screwRefH + 0.44;
      const cab = new THREE.Mesh(geos.unitCylX, am.cable);
      cab.scale.set(0.003, Math.max(0.08, cableTop - cableBot), 0.003);
      cab.position.set(ix, (cableTop + cableBot) * 0.5, bz);
      root.add(cab);
      tagMountedMesh(cab, item);

      const body = new THREE.Mesh(geos.unitCylX, mats.motorBody);
      body.scale.set(0.034, 0.16, 0.034);
      body.position.set(ix, screwRefH + 0.36, bz);
      root.add(body);
      tagMountedMesh(body, item);
      tagMountedMesh(addBox(0.024, 0.055, 0.024, ix, screwRefH + 0.39, bz + s * 0.022, am.driverYellow), item);
      const bit = new THREE.Mesh(geos.unitCylX, mats.stainless);
      bit.scale.set(0.005, 0.065, 0.005);
      bit.position.set(ix, screwRefH + 0.255, bz);
      root.add(bit);
      tagMountedMesh(bit, item);
      const hitScrew = addBox(0.32, 0.96, 0.32, ix, screwRefH + 0.68, bz, hitMatMounted);
      hitScrew.name = `rail_dev_hit_${item.id}`;
      tagMountedMesh(hitScrew, item);
    } else if (item.kind === 'esd_bin') {
      // Hộp linh kiện ESD đơn lẻ có kẹp bát trượt trên thanh ray ngang (kéo di chuyển tự do!)
      const bx = 0.16, by = 0.095, bz = 0.22;
      const binY = esdRailY + 0.03;
      const binZc = s * (railZ + 0.03 + bz * 0.42);
      const binG = new THREE.Group();
      binG.position.set(ix, binY, binZc);
      binG.rotation.x = s * 0.18;
      root.add(binG);
      // Tai đỡ kẹp đơn gọn gàng cho riêng hộp này
      tagMountedMesh(addBox(bx + 0.02, 0.014, bz + 0.03, 0, -0.008, -s * 0.01, mats.aluminum, binG), item);
      tagMountedMesh(addBox(bx, by, bz, 0, by * 0.5, -s * 0.006, am.binEsd, binG), item);
      tagMountedMesh(addBox(bx * 0.84, 0.005, bz * 0.76, 0, by + 0.002, -s * 0.006, am.binInner, binG), item);
      tagMountedMesh(addBox(bx * 0.55, 0.028, 0.003, 0, by * 0.56, s * (bz * 0.5 - 0.006), am.label, binG), item);
      const hitBin = addBox(bx + 0.18, by + 0.22, bz + 0.18, ix, binY + 0.05, binZc, hitMatMounted);
      hitBin.name = `rail_dev_hit_${item.id}`;
      tagMountedMesh(hitBin, item);
    }
  }
}

let _pthFanCache = null;
function getPthFanShared(THREE) {
  if (_pthFanCache && _pthFanCache.THREE === THREE) return _pthFanCache;
  const mark = (o) => { o.userData = { ...(o.userData || {}), _sharedCached: true }; return o; };
  const hoodNavy = mark(new THREE.MeshStandardMaterial({ color: 0x263750, metalness: 0.28, roughness: 0.36 }));
  const shroudDark = mark(new THREE.MeshStandardMaterial({ color: 0x161a22, metalness: 0.22, roughness: 0.50 }));
  const bladeMat = mark(new THREE.MeshStandardMaterial({ color: 0x1e2430, metalness: 0.26, roughness: 0.42 }));
  const ringGeos = [0.106, 0.080, 0.054, 0.028].map(r => mark(new THREE.TorusGeometry(r, 0.0022, 8, 24)));
  const boreRingGeo = mark(new THREE.TorusGeometry(0.112, 0.009, 10, 24));
  const bladeGeo = mark(new THREE.BoxGeometry(0.072, 0.005, 0.026));
  _pthFanCache = { THREE, hoodNavy, shroudDark, bladeMat, ringGeos, boreRingGeo, bladeGeo };
  return _pthFanCache;
}

function buildPthCoolingFanHood3D(THREE, d, H, railZ, mats, geos, addBox, root, slope = null) {
  const sh = getPthFanShared(THREE);
  const isSloped = Boolean(slope?.isSloped);
  const Lm = d.L * 0.001;
  const Wm = d.W * 0.001;
  const hoodLen = Math.max(0.46, Lm - 0.08);
  const hoodDepth = Math.max(0.44, Wm + 0.02);
  const hoodCy = (isSloped ? slope.maxHM : H) + 0.43;
  const tiltRad = 8.5 * Math.PI / 180; // Gentle forward tilt toward +Z operator view
  const halfD = hoodDepth * 0.5;
  const sinT = Math.sin(tiltRad);

  // Riser posts along PTH side rails (40x40 T-slot brushed aluminum)
  const bayCount = Math.max(2, Math.min(8, Math.round(hoodLen / 1.35) + 1));
  const postSpan = Math.max(0.28, hoodLen - 0.12);
  for (let i = 0; i < bayCount; i++) {
    const t = bayCount === 1 ? 0.5 : i / (bayCount - 1);
    const px = -postSpan * 0.5 + postSpan * t;
    const basePostY = (isSloped ? slope.heightAtLocalXM(px) : H) - 0.01;
    for (const s of [-1, 1]) {
      // s = -1 is rear (-Z, higher), s = +1 is front (+Z, slightly lower)
      const topPostY = hoodCy - s * railZ * sinT;
      const postH = Math.max(0.24, topPostY - basePostY);
      addBox(0.038, postH, 0.038, px, basePostY + postH * 0.5, s * railZ, mats.aluminum, root);
    }
  }

  const hoodG = new THREE.Group();
  hoodG.position.set(0, hoodCy, 0);
  hoodG.rotation.x = tiltRad;
  root.add(hoodG);

  // Slate-navy fan manifold body + brushed-aluminum framing trim
  addBox(hoodLen, 0.048, hoodDepth - 0.02, 0, 0, 0, sh.hoodNavy, hoodG);
  addBox(hoodLen + 0.02, 0.064, 0.030, 0, 0, -halfD, mats.aluminum, hoodG);
  addBox(hoodLen + 0.02, 0.064, 0.030, 0, 0,  halfD, mats.aluminum, hoodG);
  addBox(0.026, 0.074, hoodDepth + 0.03, -hoodLen * 0.5, -0.004, 0, mats.aluminum, hoodG);
  addBox(0.026, 0.074, hoodDepth + 0.03,  hoodLen * 0.5, -0.004, 0, mats.aluminum, hoodG);

  const fanCount = Math.max(2, Math.min(16, Math.round(hoodLen / 0.305)));
  const fanStep = hoodLen / fanCount;
  for (let fi = 0; fi < fanCount; fi++) {
    const fx = -hoodLen * 0.5 + fanStep * (fi + 0.5);
    // Square die-cast fan flange + circular venturi shroud
    addBox(Math.min(0.265, fanStep - 0.02), 0.058, Math.min(0.265, hoodDepth - 0.08), fx, 0.003, 0, sh.shroudDark, hoodG);
    const bore = new THREE.Mesh(sh.boreRingGeo, mats.rubberBlack);
    bore.rotation.x = Math.PI * 0.5;
    bore.position.set(fx, 0.033, 0);
    hoodG.add(bore);

    // Pivoted 7-blade axial fan rotor (spins around local Y!)
    const rotor = new THREE.Group();
    rotor.name = `pth_cooling_fan_${fi}`;
    rotor.position.set(fx, 0.018, 0);
    const hub = new THREE.Mesh(geos.unitCylX, sh.bladeMat);
    hub.scale.set(0.032, 0.034, 0.032);
    rotor.add(hub);
    for (let bi = 0; bi < 7; bi++) {
      const ang = (bi * Math.PI * 2) / 7;
      const bWrap = new THREE.Group();
      bWrap.rotation.y = ang;
      const bl = new THREE.Mesh(sh.bladeGeo, sh.bladeMat);
      bl.position.set(0.064, 0, 0);
      bl.rotation.x = 0.46;
      bWrap.add(bl);
      rotor.add(bWrap);
    }
    hoodG.add(rotor);

    // Concentric 4-ring chrome wire finger-guard grille + cross struts
    for (const rg of sh.ringGeos) {
      const ring = new THREE.Mesh(rg, mats.stainless);
      ring.rotation.x = Math.PI * 0.5;
      ring.position.set(fx, 0.038, 0);
      hoodG.add(ring);
    }
    for (const cAng of [Math.PI * 0.25, -Math.PI * 0.25]) {
      const strut = new THREE.Mesh(geos.unitCylX, mats.stainless);
      strut.scale.set(0.0022, 0.225, 0.0022);
      strut.rotation.z = Math.PI * 0.5;
      strut.rotation.y = cAng;
      strut.position.set(fx, 0.038, 0);
      hoodG.add(strut);
    }
  }
}

/**
 * Nét 2D mặt bằng của phụ kiện (mm, mặt Trái = -Y, mặt Phải = +Y theo mặt bằng)
 */
export function buildConveyorAccessories2D(part, acc) {
  const d = computeConveyorDims(part);
  const slope = getConveyorSlopeMetrics(part);
  const polylines = [];
  const circles = [];
  const rect = (x0, y0, x1, y1) => polylines.push({ pts: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], closed: true });

  if (!slope.isSloped) {
    for (const [side, s] of SIDES) {
      const range = sideRangeMm(d, side);
      if (!range) continue;
      const [xa, xb] = range;
      let tw = 0;
      if (acc.trough?.[side]) {
        tw = Math.min(250, Math.max(60, acc.trough.width));
        const y0 = s * (d.outer + 35);
        rect(xa, y0, xb, y0 + s * tw);
      }
      if (acc.shelf?.[side]) {
        const sw = Math.min(600, Math.max(150, acc.shelf.width));
        const y0 = s * (d.outer + 35 + (tw ? tw + 12 : 0));
        rect(xa, y0, xb, y0 + s * sw);
      }
    }
  }

  const mountedList = normalizeMountedItems(acc.mountedItems, acc);
  const anySide = (k) => Boolean(acc[k]?.left || acc[k]?.right);
  const needGantry = mountedList.some(m => MOUNTED_ACC_BY_ID[m.kind]?.needsGantry);
  if (acc.lamp?.on || acc.andon?.on || anySide('sop') || needGantry) {
    const px0 = d.standXs[0];
    const px1 = d.standXs[d.standXs.length - 1];
    for (const x of d.standXs) {
      for (const s of [-1, 1]) rect(x - 20, s * d.railZ - 20, x + 20, s * d.railZ + 20);
    }
    if (acc.lamp?.on) {
      for (const s of [-1, 1]) {
        const yc = s * (d.railZ + 145);
        rect(px0 + 40, yc - 34, px1 - 40, yc + 34);
      }
    }
  }

  for (const item of mountedList) {
    const ix = -d.halfSpan + item.posFrac * d.drumSpan;
    const s = item.side === 'left' ? -1 : 1;
    if (item.kind === 'ionizer_bar') {
      rect(ix - 360, -72, ix + 360, 72);
    } else if (item.kind === 'ionizer_mini') {
      rect(ix - 80, s * (d.outer + 20), ix + 80, s * (d.outer + 150));
    } else if (item.kind === 'screw') {
      circles.push([ix, s * (d.railZ + 45), 35]);
    } else if (item.kind === 'esd_bin') {
      rect(ix - 80, s * (d.railZ + 20), ix + 80, s * (d.railZ + 240));
    } else if (item.kind === 'tray') {
      rect(ix - 150, s * (d.outer + 40), ix + 150, s * (d.outer + 240));
    }
  }

  if (acc.endSensor?.on) {
    const sx = d.halfSpan - 55;
    rect(sx - 15, -d.outer - 6, sx + 15, -d.outer + 20);
    rect(sx - 15, d.outer - 20, sx + 15, d.outer + 6);
    polylines.push({ pts: [[sx, -d.outer + 20], [sx, d.outer - 20]], closed: false });
  }
  for (const dev of normalizeRailDevices(acc.railDevices)) {
    const dx = -d.halfSpan + dev.posFrac * d.drumSpan;
    const s = dev.side === 'left' ? -1 : 1;
    if (dev.kind === 'start_button') {
      circles.push([dx, s * (d.outer + 36), 28]);
    } else {
      rect(dx - 15, -d.outer - 6, dx + 15, -d.outer + 20);
      rect(dx - 15, d.outer - 20, dx + 15, d.outer + 6);
      polylines.push({ pts: [[dx, -d.outer + 20], [dx, d.outer - 20]], closed: false });
    }
  }
  const isPthChain2d = part?.assetId === 'CNV_PTH_CHAIN_01' || part?.moduleId === 'pth_chain_conveyor';
  if (isPthChain2d && acc.coolingFan?.on) {
    const hoodHalfL = Math.max(230, d.L * 0.5 - 40);
    const hoodHalfW = Math.max(220, d.W * 0.5 + 10);
    rect(-hoodHalfL, -hoodHalfW, hoodHalfL, hoodHalfW);
    const fanCount = Math.max(2, Math.min(16, Math.round((hoodHalfL * 2) / 305)));
    const fanStep = (hoodHalfL * 2) / fanCount;
    for (let fi = 0; fi < fanCount; fi++) {
      const fx = -hoodHalfL + fanStep * (fi + 0.5);
      circles.push([fx, 0, 108]);
    }
  }

  return { polylines, circles };
}

let _standaloneGeos = null;
function getStandaloneGeos(THREE) {
  if (_standaloneGeos && _standaloneGeos.THREE === THREE) return _standaloneGeos;
  const unitBox = new THREE.BoxGeometry(1, 1, 1);
  const unitCylX = new THREE.CylinderGeometry(1, 1, 1, 16);
  unitBox.userData = { ...(unitBox.userData || {}), _sharedCached: true };
  unitCylX.userData = { ...(unitCylX.userData || {}), _sharedCached: true };
  _standaloneGeos = {
    THREE,
    unitBox,
    unitCylX
  };
  return _standaloneGeos;
}

/**
 * Helper độc lập dựng toàn bộ phụ kiện băng tải 3D lên MỌI loại băng tải thẳng
 * (PTH 2 dây xích, Bánh xe đen, Bi lăn, Con lăn, Hồi Jig ngang/dọc, Nâng lối đi...)
 */
export function buildConveyorAccessoriesStandalone(THREE, part, acc = null) {
  const isRet = String(part?.assetId || '') === 'CNV_JIG_RETURN_01' || Boolean(part?.traits?.is_return_conveyor);
  const norm = acc || normalizeAccessories(part?.accessories, isRet);
  const geos = getStandaloneGeos(THREE);
  const root = new THREE.Group();
  root.name = 'conveyor_accessories_root';

  const addBox = (sx, sy, sz, px, py, pz, mat, parent = root) => {
    const m = new THREE.Mesh(geos.unitBox, mat);
    m.scale.set(sx, sy, sz);
    m.position.set(px, py, pz);
    m.castShadow = true;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  };
  const addCylX = (r, len, px, py, pz, mat, parent = root) => {
    const m = new THREE.Mesh(geos.unitCylX, mat);
    m.scale.set(r, len, r);
    m.rotation.z = Math.PI * 0.5;
    m.position.set(px, py, pz);
    m.castShadow = true;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  };
  const addCylZ = (r, len, px, py, pz, mat, parent = root) => {
    const m = new THREE.Mesh(geos.unitCylX, mat);
    m.scale.set(r, len, r);
    m.rotation.x = Math.PI * 0.5;
    m.position.set(px, py, pz);
    m.castShadow = true;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  };

  buildConveyorAccessories3D(THREE, part, norm, { addBox, addCylX, addCylZ, root, geos, hasOwnGuide: false });
  return root;
}
