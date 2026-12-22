// ==========================================================================
// Hệ Thống Vạch Kẻ Sàn 5S, Tìm Đường Tự Động A* & Điều Phối Flow Xe Có Điều Kiện
// - Quy chuẩn 7 loại vạch sàn 5S công nghiệp + Lối đi vạch vàng (1 chiều / 2 chiều)
// - Khớp nhãn Wildcard (VD: PX khớp P0, P1, P2... và tự chọn đường đi tối ưu nhất)
// - Tính toán nhu cầu số lượng xe thực tế (Fleet Sizing & Utilization KPI)
// ==========================================================================

import {
  normalizeLabelKey,
  parseLineZoneTag,
  splitLabelList,
  isVehicleCapablePart,
  isContainerCapablePart,
  isUnderrideLiftablePart,
  isElevatorPart,
  isMultiPurposeOpPart,
  getEffectiveContract
} from '../core/assetContract.js';
import {
  isRailingPart,
  isPartitionPart,
  isPartitionDoorPart,
  isStairPart,
  getBarrierWallSegmentsWorldM,
  getSlabPolys,
  pointInSlab2D,
  isDoorPassThroughPart,
  isStaticParkedVehiclePart,
  subtractDoorOpeningsFromWallSegments,
  getTrashChuteFloorFootprintBoxesM
} from '../core/snap.js';

export function isPalletLikePart(part) {
  if (!part) return false;
  const aid = String(part.assetId || '');
  // Xe AMR/AGV chở pallet, OP đa năng và Thang máy không phải Pallet
  if (aid.startsWith('VEH_') || isMultiPurposeOpPart(part) || isElevatorPart(part) || part.traits?.locomotion || part.vehMode) return false;
  return Boolean(
    aid.startsWith('CNT_PALLET_') ||
    part.shape === 'pallet' ||
    part.shape === 'pallet_empty'
  );
}

/**
 * Phân loại cơ cấu nâng thực tế của từng dòng xe:
 * - fork_mast: Xe nâng điện / AGV có càng & khung nâng cao -> Nâng Pallet, xếp chồng tối đa 2 tầng
 * - fork_low:  Xe nâng tay thấp (Pallet Jack) & OP đa năng kéo pallet -> Nâng Pallet sát sàn, chỉ đặt 1 tầng
 * - underride: Robot AGV / AMR không có tay càng nâng -> CẤM cưỡng ép nâng Pallet sát sàn; chỉ chui gầm nâng Bàn / Kệ đặc thù gầm thoáng (1 tầng)
 */
export function getVehicleLiftProfile(vehPart) {
  const aid = String(vehPart?.assetId || '');
  const shape = String(vehPart?.shape || '');

  if (isMultiPurposeOpPart(vehPart)) {
    return { kind: 'fork_low', hasForks: true, isMultiPurposeOp: true, maxStackTiers: 1, heightM: 0.10, widthM: 0.56, liftStrokeM: 0.11 };
  }
  if (aid === 'VEH_FLAT_DOLLY_01' || Boolean(vehPart?.traits?.requires_operator || vehPart?.contract?.traits?.requires_operator)) {
    return { kind: 'hand_dolly', hasForks: false, isFlatDolly: true, requiresOperator: true, maxStackTiers: 1, heightM: 0.19, widthM: 0.62, liftStrokeM: 0.0 };
  }
  if (aid === 'VEH_AGV_UNDERRIDE_01') {
    return { kind: 'underride', hasForks: false, maxStackTiers: 1, heightM: 0.28, widthM: 0.76, liftStrokeM: 0.08 };
  }
  if (aid === 'VEH_AMR_PALLET_01') {
    return { kind: 'underride', hasForks: false, maxStackTiers: 1, heightM: 0.31, widthM: 0.98, liftStrokeM: 0.08 };
  }
  if (aid === 'VEH_AMR_DECK_01') {
    return { kind: 'underride', hasForks: false, maxStackTiers: 1, heightM: 0.78, widthM: 0.74, liftStrokeM: 0.06 };
  }
  if (aid.includes('UNDERRIDE') || aid.startsWith('VEH_AMR_') || (shape === 'agv' && !aid.includes('FORK'))) {
    const hM = Math.max(0.22, Math.min(0.95, (vehPart?.h || 300) * 0.001));
    const wM = Math.max(0.50, Math.min(vehPart?.l || 900, vehPart?.w || 760) * 0.001);
    return { kind: 'underride', hasForks: false, maxStackTiers: 1, heightM: hM, widthM: wM, liftStrokeM: 0.08 };
  }
  if (aid === 'VEH_PALLET_JACK_01' || aid.includes('PALLET_JACK') || shape === 'pallet_jack') {
    return { kind: 'fork_low', hasForks: true, maxStackTiers: 1, heightM: 0.09, widthM: 0.68, liftStrokeM: 0.12 };
  }
  return { kind: 'fork_mast', hasForks: true, maxStackTiers: 2, heightM: 0.09, widthM: 0.85, liftStrokeM: 0.26 };
}

/**
 * Kiểm tra xe có tương thích cơ khí để nâng đối tượng mục tiêu hay không
 */
export function canVehicleLiftTarget(vehPart, targetPart) {
  if (!vehPart || !targetPart) return { ok: false, reason: 'Thiếu thông tin thiết bị' };
  const prof = getVehicleLiftProfile(vehPart);

  if (prof.kind === 'hand_dolly') {
    const tAid = String(targetPart.assetId || '');
    if (isPalletLikePart(targetPart) || tAid.startsWith('STN_') || tAid.startsWith('STR_PALLET_RACK')) {
      return { ok: false, reason: 'Xe đẩy tay 1 mặt chỉ chở Thùng / Khay / Kiện nhẹ' };
    }
    return { ok: true, mode: 'dolly' };
  }

  if (!prof.hasForks) {
    if (isPalletLikePart(targetPart)) {
      return { ok: false, reason: 'AGV không có tay nâng — không thể nâng Pallet' };
    }
    if (!isUnderrideLiftablePart(targetPart)) {
      return { ok: false, reason: 'AGV không tay nâng chỉ nâng Bàn/Kệ gầm thoáng' };
    }
    const hM = Math.max(0.25, (targetPart.h || 850) * 0.001);
    const isMultiShelfRack = String(targetPart.assetId || '').startsWith('STR_') || ['rack', 'shelf', 'cart'].includes(targetPart.shape);
    const underClearM = isMultiShelfRack ? Math.min(0.42, hM * 0.45) : Math.max(0.25, hM - 0.06);
    const maxSpanM = Math.max(targetPart.l || 1000, targetPart.w || 800) * 0.001 - 0.08;
    if (prof.heightM > underClearM + 0.02 || prof.widthM > maxSpanM + 0.16) {
      return { ok: false, reason: 'Gầm bàn/kệ thấp hoặc hẹp hơn thân AGV' };
    }
    return { ok: true, mode: 'underride' };
  }

  // Xe có càng nâng: nâng Pallet & các kiện/thùng kho, không nâng bàn lắp ráp cố định
  const tAid = String(targetPart.assetId || '');
  if (tAid.startsWith('STN_') || ['bench', 'table', 'workstation'].includes(targetPart.shape)) {
    return { ok: false, reason: 'Xe càng nâng chỉ nâng Pallet / Kiện hàng' };
  }
  return { ok: true, mode: 'fork' };
}

/**
 * Tính tổng sản phẩm thực tế mà 1 Pallet / Thùng / Xe đẩy đang mang:
 * - Nếu là Thùng/Khay đơn: bằng chính storedCount của nó.
 * - Nếu là Pallet (hoặc Kệ/Xe chứa nhiều thùng con bên trên): cộng ĐỆ QUY toàn bộ sản phẩm bên trong các thùng con đang xếp trên nó!
 */
export function getContainerEffectiveCount(cntOrId, containersMap) {
  const root = typeof cntOrId === 'string' ? containersMap?.get(cntOrId) : cntOrId;
  if (!root) return { totalStored: 0, directStored: 0, childCount: 0, descendantIds: [] };

  const visited = new Set([root.part.id]);
  const descendantIds = [];
  let directStored = Number(root.storedCount || 0);
  let childStored = 0;

  const walk = (node) => {
    for (const cid of node.childContainerIds || []) {
      if (visited.has(cid)) continue;
      visited.add(cid);
      const child = containersMap?.get(cid);
      if (!child) continue;
      descendantIds.push(cid);
      childStored += Number(child.storedCount || 0);
      walk(child);
    }
  };
  walk(root);

  return {
    totalStored: directStored + childStored,
    directStored,
    childCount: descendantIds.length,
    descendantIds
  };
}

export function isContainerEffectivelyFull(cntOrId, containersMap) {
  const root = typeof cntOrId === 'string' ? containersMap?.get(cntOrId) : cntOrId;
  if (!root) return false;
  return getContainerEffectiveCount(root, containersMap).totalStored >= Math.max(1, Number(root.capacity || 1));
}

export function isContainerEffectivelyEmpty(cntOrId, containersMap) {
  const root = typeof cntOrId === 'string' ? containersMap?.get(cntOrId) : cntOrId;
  if (!root) return true;
  return getContainerEffectiveCount(root, containersMap).totalStored <= 0;
}

/**
 * Dọn sạch / nạp lại đệ quy toàn bộ cây Pallet + Thùng con khi xe nhấc đi hoặc cấp liệu
 */
export function clearContainerTree(cntOrId, containersMap, mode = 'unload') {
  const root = typeof cntOrId === 'string' ? containersMap?.get(cntOrId) : cntOrId;
  if (!root) return { batchUnits: 0, cargoStage: 'OK', descendantIds: [] };

  const eff = getContainerEffectiveCount(root, containersMap);
  let cargoStage = root.packedItems?.[0]?.stage || '';
  if (!cargoStage) {
    for (const cid of eff.descendantIds) {
      const c = containersMap?.get(cid);
      if (c?.packedItems?.[0]?.stage) {
        cargoStage = c.packedItems[0].stage;
        break;
      }
    }
  }
  if (!cargoStage) cargoStage = root.role === 'ng' ? 'NG' : 'OK';

  const allNodes = [root, ...eff.descendantIds.map(id => containersMap?.get(id)).filter(Boolean)];
  if (mode === 'refill') {
    if (eff.descendantIds.length > 0) {
      let rem = Math.max(0, Number(root.capacity || 1));
      root.storedCount = 0;
      root.packedItems = [];
      for (const cid of eff.descendantIds) {
        const ch = containersMap?.get(cid);
        if (!ch) continue;
        const fill = Math.min(ch.capacity, rem);
        ch.storedCount = fill;
        rem = Math.max(0, rem - fill);
        ch.refillBatches = (ch.refillBatches || 0) + 1;
        ch.statusText = `Đã cấp (${ch.storedCount}/${ch.capacity})`;
      }
      root.refillBatches = (root.refillBatches || 0) + 1;
      root.statusText = `Đã cấp (${eff.descendantIds.length} thùng)`;
    } else {
      root.storedCount = root.capacity;
      root.refillBatches = (root.refillBatches || 0) + 1;
      root.statusText = `Đã cấp đầy (${root.capacity}/${root.capacity})`;
    }
  } else {
    for (const c of allNodes) {
      c.storedCount = 0;
      c.packedItems = [];
      c.statusText = `Xe đã lấy · Sẵn sàng (0/${c.capacity})`;
    }
  }

  return {
    batchUnits: Math.max(1, eff.totalStored),
    cargoStage,
    descendantIds: eff.descendantIds
  };
}

export const FLOOR_MARKING_TYPES = [
  {
    id: 'yellow_zone',
    name: 'Vạch Vàng — Thiết bị / Xe / Pallet / Bàn / Kệ / Ghế',
    short: 'Vàng (Thiết bị/Xe)',
    borderColor: '#facc15',
    fillColor: '#facc15',
    fillAlpha: 0.08,
    stripe: null,
    keepClear: false,
    stepCost: 0.55,
    badgePrefix: ''
  },
  {
    id: 'yellow_esd',
    name: 'Vạch Vàng ESD — Khu kiểm soát tĩnh điện ⚡ ESD',
    short: 'Vàng ⚡ ESD',
    borderColor: '#eab308',
    fillColor: '#facc15',
    fillAlpha: 0.10,
    stripe: 'esd_border',
    keepClear: false,
    stepCost: 0.72,
    badgePrefix: '⚡ ESD'
  },
  {
    id: 'red_white_keepclear',
    name: 'Đỏ-Trắng xen kẽ — Cấm chắn (Tủ điện, PCCC, Vòi khẩn cấp)',
    short: 'Đỏ-Trắng (Giữ trống)',
    borderColor: '#ef4444',
    fillColor: '#ef4444',
    fillAlpha: 0.24,
    stripe: 'red_white',
    keepClear: true, // CẤM xe đi xuyên qua!
    stepCost: Infinity,
    badgePrefix: '🚫 PCCC / GIỮ TRỐNG'
  },
  {
    id: 'yellow_black_hazard',
    name: 'Vàng-Đen xen kẽ — Khu vực Nguy hiểm',
    short: 'Vàng-Đen (Nguy hiểm)',
    borderColor: '#f59e0b',
    fillColor: '#eab308',
    fillAlpha: 0.24,
    stripe: 'yellow_black',
    keepClear: true, // CẤM xe tự động cắt ngang vùng nguy hiểm!
    stepCost: Infinity,
    badgePrefix: '⚠️ NGUY HIỂM'
  },
  {
    id: 'green_ok_wip_fg',
    name: 'Vạch Xanh lá — Khu OK / WIP / Thành phẩm (FG)',
    short: 'Xanh lá (OK/WIP/FG)',
    borderColor: '#22c55e',
    fillColor: '#22c55e',
    fillAlpha: 0.14,
    stripe: null,
    keepClear: false,
    stepCost: 0.85,
    badgePrefix: '✓ OK/FG'
  },
  {
    id: 'red_ng',
    name: 'Vạch Đỏ — Khu NG / Phế phẩm / Gia công lại',
    short: 'Đỏ (NG/Phế phẩm)',
    borderColor: '#ef4444',
    fillColor: '#ef4444',
    fillAlpha: 0.15,
    stripe: null,
    keepClear: false,
    stepCost: 0.95,
    badgePrefix: '✕ NG/RW'
  },
  {
    id: 'orange_hold_qc',
    name: 'Vạch Cam — Khu Chờ kiểm tra (Hold / QC)',
    short: 'Cam (Chờ kiểm tra)',
    borderColor: '#f97316',
    fillColor: '#f97316',
    fillAlpha: 0.14,
    stripe: null,
    keepClear: false,
    stepCost: 0.90,
    badgePrefix: '⏳ CHỜ KT'
  },
  {
    id: 'rubber_mat',
    name: 'Thảm chống trượt — Cao su ESD viền vàng',
    short: 'Thảm chống trượt',
    borderColor: '#facc15',
    fillColor: '#1e242c',
    fillAlpha: 0.94,
    stripe: 'rubber_mat',
    keepClear: false,
    stepCost: 0.60,
    badgePrefix: ''
  }
];

export const FLOOR_MARKING_BY_ID = Object.fromEntries(FLOOR_MARKING_TYPES.map(m => [m.id, m]));

/**
 * Khớp nhãn có hỗ trợ Wildcard "X" hoặc "*" ở hậu tố:
 * - "P1" khớp đúng "P1"
 * - "PX" hoặc "P*" khớp tất cả "P0", "P1", "P2", "P10", "P-A"...
 * - "PX, B1" khớp cả họ P* lẫn B1
 */
export function matchesFlowLabelPattern(patternRaw, candidateLabelRaw) {
  const cand = normalizeLabelKey(candidateLabelRaw);
  if (!cand) return false;
  const patterns = splitLabelList(patternRaw);
  if (!patterns.length) return false;

  for (const rawPat of patterns) {
    const pat = normalizeLabelKey(rawPat);
    if (!pat) continue;
    if (pat === '*' || pat === 'ALL' || pat === 'ANY') return true;
    if (pat === cand) return true;

    // Hậu tố X (VD: PX -> khớp P0, P1, P2...; VX -> khớp V1, V2...)
    if (pat.length >= 2 && (pat.endsWith('X') || pat.endsWith('*'))) {
      const prefix = pat.slice(0, -1);
      if (cand.startsWith(prefix) && cand.length > prefix.length) {
        const rest = cand.slice(prefix.length).replace(/^[-_\s]+/, '');
        if (/^[0-9A-Z]+$/.test(rest)) return true;
      }
    } else if (pat.includes('*')) {
      const esc = pat.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
      if (new RegExp(`^${esc}$`).test(cand)) return true;
    }
  }
  return false;
}

export function createDefaultVehicleRouting() {
  return {
    enabled: true,
    autoSync: true,
    preferYellowAisles: true,
    nodes: [
      {
        id: 'vn-veh-1',
        type: 'veh_actor',
        partId: null,
        x: 36,
        y: 128,
        vehLabels: 'VX',
        title: 'Đội xe tự hành',
        shape: 'actor',
        color: '#06b6d4'
      },
      {
        id: 'vn-trig-1',
        type: 'veh_trigger',
        partId: null,
        x: 255,
        y: 128,
        vehLabels: 'VX',
        targetPattern: 'PX',
        condition: 'full',       // 'full' | 'threshold' | 'empty'
        thresholdCount: 1,
        title: 'Tất cả Pallet PX',
        shape: 'pill',
        color: '#eab308'
      },
      {
        id: 'vn-drop-1',
        type: 'veh_dropoff',
        markingId: null,
        x: 475,
        y: 128,
        targetPattern: 'C',
        action: 'move_only',     // 'move_only' (mặc định nhấc hẳn Pallet đi) | 'unload_reset' | 'refill' | 'pass'
        dwellSec: 2.5,
        shape: 'rect',
        color: '#22c55e'
      },
      {
        id: 'vn-home-1',
        type: 'veh_return',
        x: 695,
        y: 128,
        targetPattern: 'HOME',
        action: 'park',
        dwellSec: 0.5,
        shape: 'pill',
        color: '#38bdf8'
      }
    ],
    edges: [
      { id: 've-0', from: 'vn-veh-1', fromPort: 'right', to: 'vn-trig-1', toPort: 'left', branch: 'ok' },
      { id: 've-1', from: 'vn-trig-1', fromPort: 'right', to: 'vn-drop-1', toPort: 'left', branch: 'ok' },
      { id: 've-2', from: 'vn-drop-1', fromPort: 'right', to: 'vn-home-1', toPort: 'left', branch: 'ok' }
    ]
  };
}

export function ensureVehicleRoutingGraph(vr) {
  if (!vr || !Array.isArray(vr.nodes) || !vr.nodes.length) {
    return createDefaultVehicleRouting();
  }
  return {
    enabled: vr.enabled !== false,
    autoSync: vr.autoSync !== false,
    preferYellowAisles: vr.preferYellowAisles !== false,
    nodes: vr.nodes.map((n, idx) => ({
      id: n.id || `vn-${idx + 1}`,
      type: n.type || 'veh_dropoff',
      partId: n.partId || null,
      markingId: n.markingId || null,
      targetLevelId: String(n.targetLevelId ?? ''),
      x: Number(n.x ?? (36 + idx * 220)),
      y: Number(n.y ?? 128),
      vehLabels: String(n.vehLabels ?? (n.type === 'veh_actor' ? 'V1' : 'VX')),
      targetPattern: String(n.targetPattern ?? (n.type === 'veh_trigger' ? 'PX' : n.type === 'veh_return' ? 'HOME' : n.type === 'veh_elevator' ? 'E1' : 'C')),
      condition: n.condition || 'full',
      thresholdCount: Math.max(1, Math.round(Number(n.thresholdCount || 1))),
      action: n.action || (n.type === 'veh_return' ? 'park' : n.type === 'veh_elevator' ? 'transit' : 'move_only'),
      dwellSec: Math.max(0.2, Number(n.dwellSec ?? (n.type === 'veh_elevator' ? 1.0 : 2.0))),
      title: String(n.title ?? ''),
      shape: n.shape || (n.type === 'veh_actor' ? 'actor' : (n.type === 'veh_dropoff' || n.type === 'veh_elevator') ? 'rect' : 'pill'),
      color: n.color || (n.type === 'veh_actor' ? '#06b6d4' : n.type === 'veh_trigger' ? '#eab308' : n.type === 'veh_return' ? '#38bdf8' : n.type === 'veh_elevator' ? '#8b5cf6' : '#22c55e')
    })),
    edges: Array.isArray(vr.edges)
      ? vr.edges.map((e, idx) => ({
          id: e.id || `ve-${idx + 1}`,
          from: e.from,
          fromPort: e.fromPort || 'right',
          to: e.to,
          toPort: e.toPort || 'left',
          branch: e.branch || 'ok'
        }))
      : []
  };
}

/**
 * Tự động đồng bộ mỗi Xe mới (veh_actor) & mỗi Pallet / Thùng gắn nhãn mới (veh_trigger)
 * thành 1 khối tương ứng trong Lưu trình Flow Xe.
 */
export function buildVehicleRoutingFromScene(factory, prevVr = null, forceRebuild = false) {
  const parts = factory?.parts || [];
  const markings = factory?.floorMarkings || [];
  const vehicles = parts.filter(p => isVehicleCapablePart(p) && p.lineId !== 'line-struct');
  const elevators = parts.filter(p => isElevatorPart(p) && p.lineId !== 'line-struct');
  const pallets = parts.filter(p =>
    !isVehicleCapablePart(p) &&
    !isElevatorPart(p) &&
    (isPalletLikePart(p) || ((isContainerCapablePart(p) || isUnderrideLiftablePart(p)) && Boolean(p.flowLabel))) &&
    p.lineId !== 'line-struct'
  );
  const dropZones = markings.filter(m =>
    !m.excludeFromVehicleFlow &&
    String(m.label || '').trim() &&
    ['green_ok_wip_fg', 'red_ng', 'orange_hold_qc'].includes(m.markingType)
  );

  const makeEdgeId = (pfx, i) => `${pfx}-${Date.now().toString(36).slice(-3)}-${i}`;

  if (forceRebuild || !prevVr || !Array.isArray(prevVr.nodes) || !prevVr.nodes.length) {
    const nodes = [];
    const edges = [];

    const vehNodes = vehicles.length
      ? vehicles.map((v, i) => ({
          id: `vn-v-${v.id}`,
          type: 'veh_actor',
          partId: v.id,
          x: 36,
          y: 60 + i * 112,
          vehLabels: String(v.flowLabel || v.code || `V${i + 1}`).trim(),
          title: v.name || 'Xe vận chuyển',
          shape: 'actor',
          color: '#06b6d4'
        }))
      : [{
          id: 'vn-veh-1',
          type: 'veh_actor',
          partId: null,
          x: 36,
          y: 120,
          vehLabels: 'VX',
          title: 'Đội xe tự hành',
          shape: 'actor',
          color: '#06b6d4'
        }];

    const palNodes = pallets.length
      ? pallets.map((p, i) => ({
          id: `vn-p-${p.id}`,
          type: 'veh_trigger',
          partId: p.id,
          x: 256,
          y: 60 + i * 112,
          vehLabels: 'VX',
          targetPattern: String(p.flowLabel || p.code || `P${i + 1}`).trim(),
          condition: p.containerKind === 'input' ? 'empty' : 'full',
          thresholdCount: 1,
          title: p.name || 'Pallet',
          shape: 'pill',
          color: '#eab308'
        }))
      : [{
          id: 'vn-trig-1',
          type: 'veh_trigger',
          partId: null,
          x: 256,
          y: 120,
          vehLabels: 'VX',
          targetPattern: 'PX',
          condition: 'full',
          thresholdCount: 1,
          title: 'Tất cả Pallet PX',
          shape: 'pill',
          color: '#eab308'
        }];

    const elevNodes = elevators.map((ev, i) => ({
      id: `vn-e-${ev.id}`,
      type: 'veh_elevator',
      partId: ev.id,
      x: 466,
      y: 60 + i * 112,
      targetPattern: String(ev.flowLabel || ev.code || `E${i + 1}`).trim(),
      targetLevelId: '',
      action: 'transit',
      dwellSec: Math.max(0.2, Math.min(30, Number(ev.elevDoorSec ?? 1.0) || 1.0)),
      title: ev.name || 'Thang máy tải hàng',
      shape: 'rect',
      color: '#8b5cf6'
    }));

    const dropX = elevNodes.length ? 676 : 476;
    const dropNodes = dropZones.length
      ? dropZones.map((m, i) => ({
          id: `vn-d-${m.id}`,
          type: 'veh_dropoff',
          markingId: m.id,
          x: dropX,
          y: 60 + i * 112,
          targetPattern: String(m.label || 'C').trim(),
          action: 'move_only',
          dwellSec: 2.5,
          title: m.name || 'Khu tập kết 5S',
          shape: 'rect',
          color: m.markingType === 'red_ng' ? '#ef4444' : m.markingType === 'orange_hold_qc' ? '#f97316' : '#22c55e'
        }))
      : [{
          id: 'vn-drop-1',
          type: 'veh_dropoff',
          markingId: null,
          x: dropX,
          y: 120,
          targetPattern: 'C',
          action: 'move_only',
          dwellSec: 2.5,
          title: 'Khu tập kết C',
          shape: 'rect',
          color: '#22c55e'
        }];

    const homeNode = {
      id: 'vn-home-1',
      type: 'veh_return',
      x: elevNodes.length ? 896 : 696,
      y: 120,
      targetPattern: 'HOME',
      action: 'park',
      dwellSec: 0.5,
      title: 'HOME',
      shape: 'pill',
      color: '#38bdf8'
    };

    nodes.push(...vehNodes, ...palNodes, ...elevNodes, ...dropNodes, homeNode);
    let ei = 1;
    for (const vn of vehNodes) {
      for (const pn of palNodes) {
        edges.push({ id: makeEdgeId('ve', ei++), from: vn.id, fromPort: 'right', to: pn.id, toPort: 'left', branch: 'ok' });
      }
    }
    const mainDrop = dropNodes[0];
    const mainDropMark = mainDrop?.markingId ? dropZones.find(z => z.id === mainDrop.markingId) : null;
    const mainElev = elevNodes[0] || null;
    let wiredElev = false;
    for (const pn of palNodes) {
      if (!mainDrop) continue;
      const palPart = pn.partId ? pallets.find(x => x.id === pn.partId) : null;
      const crossFloor = Boolean(
        mainElev &&
        palPart &&
        mainDropMark &&
        (palPart.levelId || 'lv-1') !== (mainDropMark.levelId || 'lv-1')
      );
      if (crossFloor) {
        edges.push({ id: makeEdgeId('ve', ei++), from: pn.id, fromPort: 'right', to: mainElev.id, toPort: 'left', branch: 'ok' });
        wiredElev = true;
      } else {
        edges.push({ id: makeEdgeId('ve', ei++), from: pn.id, fromPort: 'right', to: mainDrop.id, toPort: 'left', branch: 'ok' });
      }
    }
    if (wiredElev && mainElev && mainDrop) {
      edges.push({ id: makeEdgeId('ve', ei++), from: mainElev.id, fromPort: 'right', to: mainDrop.id, toPort: 'left', branch: 'ok' });
    }
    for (const dn of dropNodes) {
      edges.push({ id: makeEdgeId('ve', ei++), from: dn.id, fromPort: 'right', to: homeNode.id, toPort: 'left', branch: 'ok' });
    }
    return ensureVehicleRoutingGraph({ enabled: true, autoSync: true, preferYellowAisles: true, nodes, edges });
  }

  // Đồng bộ tăng dần không làm mất vị trí / dây nối tay đã chỉnh
  const vr = ensureVehicleRoutingGraph(prevVr);
  const vehById = new Map(vehicles.map(v => [v.id, v]));
  const elevById = new Map(elevators.map(ev => [ev.id, ev]));
  const palById = new Map(pallets.map(p => [p.id, p]));
  const zoneById = new Map(dropZones.map(m => [m.id, m]));

  // Loại bỏ các khối gắn partId không còn tồn tại trên mặt bằng
  let nodes = vr.nodes.filter(n => {
    if (n.type === 'veh_actor' && n.partId) return vehById.has(n.partId);
    if (n.type === 'veh_elevator' && n.partId) return elevById.has(n.partId);
    if (n.type === 'veh_trigger' && n.partId) return palById.has(n.partId);
    if (n.type === 'veh_dropoff' && n.markingId) return zoneById.has(n.markingId);
    return true;
  });

  // Cập nhật nhãn đồng bộ cho các khối đang gắn với part 3D
  for (const n of nodes) {
    if (n.type === 'veh_actor' && n.partId && vehById.has(n.partId)) {
      const v = vehById.get(n.partId);
      n.vehLabels = String(v.flowLabel || v.code || n.vehLabels || 'V1').trim();
      n.title = v.name || n.title;
    } else if (n.type === 'veh_elevator' && n.partId && elevById.has(n.partId)) {
      const ev = elevById.get(n.partId);
      n.targetPattern = String(ev.flowLabel || ev.code || n.targetPattern || 'E1').trim();
      n.title = ev.name || n.title;
      if (Number(ev.elevDoorSec) > 0) {
        n.dwellSec = Math.max(0.2, Math.min(30, Number(ev.elevDoorSec)));
      }
    } else if (n.type === 'veh_trigger' && n.partId && palById.has(n.partId)) {
      const p = palById.get(n.partId);
      n.targetPattern = String(p.flowLabel || p.code || n.targetPattern || 'P1').trim();
      n.title = p.name || n.title;
    } else if (n.type === 'veh_dropoff' && n.markingId && zoneById.has(n.markingId)) {
      const m = zoneById.get(n.markingId);
      n.targetPattern = String(m.label || n.targetPattern || 'C').trim();
      n.title = m.name || n.title;
    }
  }

  let edges = [...vr.edges];
  let ei = edges.length + 1;

  // Thêm khối cho Xe mới chưa có trong flowchart (bỏ qua nếu đã được phủ bởi khối mẫu ký tự đại diện V3X / VFX...)
  const existingVehIds = new Set(nodes.filter(n => n.type === 'veh_actor' && n.partId).map(n => n.partId));
  const missingVehs = vehicles.filter(v =>
    !existingVehIds.has(v.id) &&
    !nodes.some(n =>
      n.type === 'veh_actor' &&
      !n.partId &&
      normalizeLabelKey(n.vehLabels) !== 'VX' &&
      matchesFlowLabelPattern(n.vehLabels, v.flowLabel || v.code || '')
    )
  );
  if (missingVehs.length) {
    const placeholderActor = nodes.find(n => n.type === 'veh_actor' && !n.partId && normalizeLabelKey(n.vehLabels) === 'VX');
    for (const v of missingVehs) {
      if (placeholderActor && missingVehs.length === 1 && existingVehIds.size === 0) {
        placeholderActor.partId = v.id;
        placeholderActor.vehLabels = String(v.flowLabel || v.code || 'V1').trim();
        placeholderActor.title = v.name || 'Xe vận chuyển';
        existingVehIds.add(v.id);
      } else {
        const yPos = 60 + nodes.filter(n => n.type === 'veh_actor').length * 108;
        const newActor = {
          id: `vn-v-${v.id}`,
          type: 'veh_actor',
          partId: v.id,
          x: 36,
          y: yPos,
          vehLabels: String(v.flowLabel || v.code || 'V1').trim(),
          title: v.name || 'Xe vận chuyển',
          shape: 'actor',
          color: '#06b6d4'
        };
        nodes.push(newActor);
        // Tự nối xe mới tới các khối Pallet chưa có xe phụ trách (hoặc khối PX)
        const trigs = nodes.filter(n => n.type === 'veh_trigger');
        for (const tr of trigs) {
          edges.push({ id: makeEdgeId('ve', ei++), from: newActor.id, fromPort: 'right', to: tr.id, toPort: 'left', branch: 'ok' });
        }
      }
    }
  }

  // Thêm khối cho Pallet mới chưa có trong flowchart (bỏ qua nếu đã được phủ bởi khối mẫu ký tự đại diện PSX / PFX / IPX...)
  const existingPalIds = new Set(nodes.filter(n => n.type === 'veh_trigger' && n.partId).map(n => n.partId));
  const missingPals = pallets.filter(p =>
    !existingPalIds.has(p.id) &&
    !nodes.some(n =>
      (n.type === 'veh_trigger' || n.type === 'veh_dropoff') &&
      !n.partId &&
      !['PX', 'C'].includes(normalizeLabelKey(n.targetPattern)) &&
      matchesFlowLabelPattern(n.targetPattern, p.flowLabel || p.code || '')
    )
  );
  if (missingPals.length) {
    const dropNode = nodes.find(n => n.type === 'veh_dropoff');
    const actors = nodes.filter(n => n.type === 'veh_actor');
    const placeholderTrig = nodes.find(n => n.type === 'veh_trigger' && !n.partId && normalizeLabelKey(n.targetPattern) === 'PX');
    for (const p of missingPals) {
      if (placeholderTrig && missingPals.length === 1 && existingPalIds.size === 0 && pallets.length === 1) {
        placeholderTrig.partId = p.id;
        placeholderTrig.targetPattern = String(p.flowLabel || p.code || 'P1').trim();
        placeholderTrig.condition = p.containerKind === 'input' ? 'empty' : 'full';
        placeholderTrig.title = p.name || 'Pallet';
        existingPalIds.add(p.id);
      } else {
        const yPos = 60 + nodes.filter(n => n.type === 'veh_trigger').length * 108;
        const newTrig = {
          id: `vn-p-${p.id}`,
          type: 'veh_trigger',
          partId: p.id,
          x: 256,
          y: yPos,
          vehLabels: 'VX',
          targetPattern: String(p.flowLabel || p.code || 'P1').trim(),
          condition: p.containerKind === 'input' ? 'empty' : 'full',
          thresholdCount: 1,
          title: p.name || 'Pallet',
          shape: 'pill',
          color: '#eab308'
        };
        nodes.push(newTrig);
        for (const ac of actors) {
          edges.push({ id: makeEdgeId('ve', ei++), from: ac.id, fromPort: 'right', to: newTrig.id, toPort: 'left', branch: 'ok' });
        }
        if (dropNode) {
          edges.push({ id: makeEdgeId('ve', ei++), from: newTrig.id, fromPort: 'right', to: dropNode.id, toPort: 'left', branch: 'ok' });
        }
      }
    }
  }

  // Thêm khối điểm tập kết 5S mới nếu chưa có (bỏ qua nếu đã được phủ bởi khối mẫu ký tự đại diện WHX...)
  const existingZoneIds = new Set(nodes.filter(n => n.type === 'veh_dropoff' && n.markingId).map(n => n.markingId));
  const missingZones = dropZones.filter(m =>
    !existingZoneIds.has(m.id) &&
    !nodes.some(n =>
      n.type === 'veh_dropoff' &&
      !n.markingId &&
      normalizeLabelKey(n.targetPattern) !== 'C' &&
      matchesFlowLabelPattern(n.targetPattern, m.label || '')
    )
  );
  if (missingZones.length) {
    const placeholderDrop = nodes.find(n => n.type === 'veh_dropoff' && !n.markingId && normalizeLabelKey(n.targetPattern) === 'C');
    const homeNode = nodes.find(n => n.type === 'veh_return');
    for (const m of missingZones) {
      if (placeholderDrop && missingZones.length === 1 && existingZoneIds.size === 0 && normalizeLabelKey(m.label) === 'C') {
        placeholderDrop.markingId = m.id;
        placeholderDrop.title = m.name || 'Khu tập kết 5S';
        existingZoneIds.add(m.id);
      } else {
        const yPos = 60 + nodes.filter(n => n.type === 'veh_dropoff').length * 108;
        const newDrop = {
          id: `vn-d-${m.id}`,
          type: 'veh_dropoff',
          markingId: m.id,
          x: 476,
          y: yPos,
          targetPattern: String(m.label || 'C').trim(),
          action: 'move_only',
          dwellSec: 2.5,
          title: m.name || 'Khu tập kết 5S',
          shape: 'rect',
          color: m.markingType === 'red_ng' ? '#ef4444' : m.markingType === 'orange_hold_qc' ? '#f97316' : '#22c55e'
        };
        nodes.push(newDrop);
        if (homeNode) {
          edges.push({ id: makeEdgeId('ve', ei++), from: newDrop.id, fromPort: 'right', to: homeNode.id, toPort: 'left', branch: 'ok' });
        }
      }
    }
  }

  // Thêm khối Thang máy mới nếu trên mặt bằng vừa đặt Thang máy chưa có trong flowchart
  const existingElevIds = new Set(nodes.filter(n => n.type === 'veh_elevator' && n.partId).map(n => n.partId));
  const missingElevs = elevators.filter(ev =>
    !existingElevIds.has(ev.id) &&
    !nodes.some(n =>
      n.type === 'veh_elevator' &&
      !n.partId &&
      matchesFlowLabelPattern(n.targetPattern, ev.flowLabel || ev.code || '')
    )
  );
  if (missingElevs.length) {
    for (const ev of missingElevs) {
      const evCode = String(ev.flowLabel || ev.code || 'E1').trim();
      const unlinkedElevNode = nodes.find(n => n.type === 'veh_elevator' && !n.partId && normalizeLabelKey(n.targetPattern) === normalizeLabelKey(evCode));
      if (unlinkedElevNode) {
        unlinkedElevNode.partId = ev.id;
        unlinkedElevNode.title = ev.name || 'Thang máy tải hàng';
        if (Number(ev.elevDoorSec) > 0) {
          unlinkedElevNode.dwellSec = Math.max(0.2, Math.min(30, Number(ev.elevDoorSec)));
        }
        existingElevIds.add(ev.id);
      } else {
        const yPos = 236 + nodes.filter(n => n.type === 'veh_elevator').length * 104;
        nodes.push({
          id: `vn-e-${ev.id}`,
          type: 'veh_elevator',
          partId: ev.id,
          x: 366,
          y: yPos,
          targetPattern: evCode,
          targetLevelId: '',
          action: 'transit',
          dwellSec: Math.max(0.2, Math.min(30, Number(ev.elevDoorSec ?? 1.0) || 1.0)),
          title: ev.name || 'Thang máy tải hàng',
          shape: 'rect',
          color: '#8b5cf6'
        });
      }
    }
  }

  const nodeIds = new Set(nodes.map(n => n.id));
  edges = edges.filter(e => nodeIds.has(e.from) && nodeIds.has(e.to));
  return ensureVehicleRoutingGraph({ ...vr, nodes, edges });
}

/**
 * Trích xuất các chuỗi nhiệm vụ từ sơ đồ Flowchart Flow Xe:
 * - Hỗ trợ khối Xe (veh_actor) nối phân nhánh tới nhiều khối Pallet (veh_trigger)
 * - Mỗi khối Trigger (VD: P1 hoặc PX) dẫn qua chuỗi các chặng nối tiếp nhau (VD: -> C -> HOME)
 */
export function extractVehicleFlowChains(vrRaw) {
  const vr = ensureVehicleRoutingGraph(vrRaw);
  if (vr.enabled === false) return [];
  const byId = new Map(vr.nodes.map(n => [n.id, n]));
  const outgoing = new Map();
  const incomingActorsByTrig = new Map();

  for (const e of vr.edges) {
    if (!byId.has(e.from) || !byId.has(e.to)) continue;
    if (!outgoing.has(e.from)) outgoing.set(e.from, []);
    outgoing.get(e.from).push(e.to);

    const src = byId.get(e.from);
    const dst = byId.get(e.to);
    if (src?.type === 'veh_actor' && dst?.type === 'veh_trigger') {
      if (!incomingActorsByTrig.has(dst.id)) incomingActorsByTrig.set(dst.id, []);
      incomingActorsByTrig.get(dst.id).push(src);
    }
  }

  const hasAnyActor = vr.nodes.some(n => n.type === 'veh_actor');
  const chains = [];
  for (const nd of vr.nodes) {
    if (nd.type !== 'veh_trigger') continue;
    const steps = [];
    let curId = (outgoing.get(nd.id) || [])[0];
    const seen = new Set([nd.id]);
    while (curId && !seen.has(curId) && steps.length < 16) {
      seen.add(curId);
      const stepNd = byId.get(curId);
      if (stepNd && stepNd.type !== 'veh_actor' && stepNd.type !== 'veh_trigger') {
        steps.push(stepNd);
      }
      curId = (outgoing.get(curId) || [])[0];
    }

    const actors = incomingActorsByTrig.get(nd.id) || [];
    const allowedVehPartIds = new Set(actors.map(a => a.partId).filter(Boolean));
    const allowedVehLabels = actors.length
      ? actors.map(a => a.vehLabels).filter(Boolean).join(', ')
      : (hasAnyActor ? (nd.vehLabels || '') : (nd.vehLabels || 'VX'));

    chains.push({
      trigger: nd,
      actors,
      allowedVehPartIds,
      allowedVehLabels,
      steps
    });
  }
  return chains;
}

// ==========================================================================
// LƯỚI TÌM ĐƯỜNG TỰ ĐỘNG A* THEO VẠCH KẺ SÀN 5S (SI: mét)
// ==========================================================================
function distPointToSeg2D(px, pz, ax, az, bx, bz) {
  const dx = bx - ax;
  const dz = bz - az;
  const l2 = dx * dx + dz * dz;
  if (l2 < 1e-8) return { d: Math.hypot(px - ax, pz - az), tx: 1, tz: 0 };
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / l2));
  const qx = ax + t * dx;
  const qz = az + t * dz;
  const len = Math.sqrt(l2);
  return { d: Math.hypot(px - qx, pz - qz), tx: dx / len, tz: dz / len };
}

function pointInRotatedPart(wxM, wzM, part, marginM = 0.28) {
  const cx = part.x * 0.001;
  const cz = part.y * 0.001;
  const dx = wxM - cx;
  const dz = wzM - cz;
  const th = -((part.rotDeg || 0) * Math.PI) / 180;
  const c = Math.cos(th);
  const s = Math.sin(th);
  const lx = dx * c - dz * s;
  const lz = dx * s + dz * c;
  const hl = (part.l || 1000) * 0.0005 + marginM;
  const hw = (part.w || 800) * 0.0005 + marginM;
  return Math.abs(lx) <= hl && Math.abs(lz) <= hw;
}

export function resolveElevatorConnectedLevelIds(factory, elevPart) {
  const sorted = [...(factory?.levels || [{ id: 'lv-1', elevation: 0 }])].sort((a, b) => (a.elevation || 0) - (b.elevation || 0));
  if (!sorted.length) {
    return {
      fromLvId: 'lv-1',
      toLvId: null,
      lowerLvId: 'lv-1',
      upperLvId: null,
      servedLevelIds: ['lv-1'],
      servedLevels: [{ id: 'lv-1', elevation: 0 }]
    };
  }
  const fromLvId = elevPart?.levelId || sorted[0].id || 'lv-1';
  const fromIdx = Math.max(0, sorted.findIndex(l => l.id === fromLvId));
  let toLv = elevPart?.targetLevelId
    ? sorted.find(l => l.id === elevPart.targetLevelId && l.id !== fromLvId) || null
    : null;
  if (!toLv && sorted.length > 1) {
    toLv = sorted[fromIdx + 1] || sorted[fromIdx - 1] || null;
  }
  const toIdx = toLv ? sorted.findIndex(l => l.id === toLv.id) : fromIdx;
  const lowIdx = Math.min(fromIdx, toIdx >= 0 ? toIdx : fromIdx);
  const highIdx = Math.max(fromIdx, toIdx >= 0 ? toIdx : fromIdx);
  const servedLevels = (toLv && highIdx >= lowIdx)
    ? sorted.slice(lowIdx, highIdx + 1)
    : [sorted[fromIdx] || { id: fromLvId, elevation: 0 }];
  const servedLevelIds = servedLevels.map(l => l.id);
  return {
    fromLvId,
    toLvId: toLv ? toLv.id : null,
    lowerLvId: sorted[lowIdx]?.id || fromLvId,
    upperLvId: sorted[highIdx]?.id || (toLv ? toLv.id : null),
    servedLevelIds,
    servedLevels
  };
}

export function computeVehicleGridSpec(spanX, spanZ, baseCellM = 0.40, maxCells = 180000) {
  const sx = Math.max(12, Number(spanX) || 12);
  const sz = Math.max(12, Number(spanZ) || 12);
  const exceeds = sx > 130 || sz > 90;
  let cellM = exceeds
    ? Math.max(Number(baseCellM) || 0.40, 0.5)
    : Math.max(0.25, Number(baseCellM) || 0.40);
  const areaCapCell = Math.sqrt((sx * sz) / (maxCells * 0.96));
  if (areaCapCell > cellM) {
    cellM = Math.ceil(areaCapCell * 100) / 100;
  }
  let cols = Math.max(12, Math.ceil(sx / cellM));
  let rows = Math.max(12, Math.ceil(sz / cellM));
  while (cols * rows > maxCells) {
    cellM = Math.round((cellM + 0.05) * 100) / 100;
    cols = Math.max(12, Math.ceil(sx / cellM));
    rows = Math.max(12, Math.ceil(sz / cellM));
  }
  return { cellM, cols, rows, totalCells: cols * rows, spanX: sx, spanZ: sz };
}

const ORTHO_DIRS = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1]
];

export class Pathfinder5S {
  constructor(factory, levelId = 'lv-1', cellSizeM = 0.40) {
    this.cellM = cellSizeM;
    this.levelId = levelId;
    this.solidParts = [];
    this._solidBuckets = new Map();
    this._solidBucketCount = 0;
    this.wallSegments = [];
    this.keepOutRects = [];
    this.levelSlabs = [];
    this.connectedElevatorDecks = [];
    this.enforceSlabBounds = false;
    this._gScore = null;
    this._fScore = null;
    this._parent = null;
    this._dirOf = null;
    this._closedGen = null;
    this._seenGen = null;
    this._searchGen = 0;
    this._heap = [];
    this._slabIsland = null;
    this._slabIslandCount = 0;
    this._buildGrid(factory);
  }

  _isRawPointOnLevelFloor(px, pz) {
    if (!this.enforceSlabBounds) return true;
    for (let i = 0; i < this.levelSlabs.length; i++) {
      const s = this.levelSlabs[i];
      if (px >= s.x0 - 0.02 && px <= s.x1 + 0.02 && pz >= s.z0 - 0.02 && pz <= s.z1 + 0.02) {
        if (s.hasPolys) {
          if (pointInSlab2D(px * 1000, pz * 1000, s.slabRef)) return true;
        } else {
          return true;
        }
      }
    }
    for (let i = 0; i < this.connectedElevatorDecks.length; i++) {
      const ev = this.connectedElevatorDecks[i];
      const dx = px - ev.cx;
      const dz = pz - ev.cz;
      const lx = dx * ev.cosT + dz * ev.sinT;
      const lz = -dx * ev.sinT + dz * ev.cosT;
      if (Math.abs(lx) <= ev.clearHalfX + 0.02 && Math.abs(lz) <= ev.halfW + 0.22) {
        return true;
      }
    }
    return false;
  }

  isOnWalkableSlab(wxM, wzM, marginM = 0.22) {
    if (!this.enforceSlabBounds) return true;
    if (!this._isRawPointOnLevelFloor(wxM, wzM)) return false;
    const m = Math.max(0, Number(marginM) || 0);
    if (m <= 1e-4) return true;
    const d = m * 0.70710678;
    return (
      this._isRawPointOnLevelFloor(wxM + m, wzM) &&
      this._isRawPointOnLevelFloor(wxM - m, wzM) &&
      this._isRawPointOnLevelFloor(wxM, wzM + m) &&
      this._isRawPointOnLevelFloor(wxM, wzM - m) &&
      this._isRawPointOnLevelFloor(wxM + d, wzM + d) &&
      this._isRawPointOnLevelFloor(wxM + d, wzM - d) &&
      this._isRawPointOnLevelFloor(wxM - d, wzM + d) &&
      this._isRawPointOnLevelFloor(wxM - d, wzM - d)
    );
  }

  _buildGrid(factory) {
    const allParts = factory?.parts || [];
    const parts = allParts.filter(p => p && p.id !== '__ghost__' && (p.levelId || 'lv-1') === this.levelId);
    const connectedElevators = allParts.filter(p => {
      if (!p || p.id === '__ghost__' || !isElevatorPart(p)) return false;
      const { servedLevelIds } = resolveElevatorConnectedLevelIds(factory, p);
      return servedLevelIds.includes(this.levelId);
    });
    const paths = (factory?.paths || []).filter(p => (p.levelId || 'lv-1') === this.levelId);
    const markings = (factory?.floorMarkings || []).filter(m => (m.levelId || 'lv-1') === this.levelId);
    const rawSlabs = Array.isArray(factory?.slabs) ? factory.slabs : [];
    this.levelSlabs = rawSlabs
      .filter(s => s && (s.levelId || 'lv-1') === this.levelId && (Number(s.z) || 0) <= 350 && Number(s.w) > 0 && Number(s.d) > 0)
      .map(s => ({
        id: s.id,
        slabRef: s,
        hasPolys: Array.isArray(s.polys) && s.polys.length > 0 && getSlabPolys(s).length > 0,
        x0: Number(s.x || 0) * 0.001,
        z0: Number(s.y || 0) * 0.001,
        x1: (Number(s.x || 0) + Number(s.w || 0)) * 0.001,
        z1: (Number(s.y || 0) + Number(s.d || 0)) * 0.001
      }));
    this.connectedElevatorDecks = connectedElevators.map(ev => {
      const cx = (ev.x || 0) * 0.001;
      const cz = (ev.y || 0) * 0.001;
      const th = ((ev.rotDeg || 0) * Math.PI) / 180;
      const halfL = Math.max(1.10, (ev.l || 2580) * 0.0005);
      const halfW = Math.max(1.20, (ev.w || 2822) * 0.0005);
      const clearHalfX = Math.min(0.76, halfL - 0.32);
      return {
        id: ev.id,
        cx,
        cz,
        cosT: Math.cos(th),
        sinT: Math.sin(th),
        clearHalfX,
        halfW
      };
    });
    const hasCustomPolyFloor = this.levelSlabs.some(s => s.hasPolys);
    this.enforceSlabBounds = (this.levelId !== 'lv-1' || hasCustomPolyFloor) && this.levelSlabs.length > 0;

    // Resolve level elevations for multi-floor barriers, wall door cutouts, and waste chutes
    const elevByLvMm = new Map();
    const facLevels = Array.isArray(factory?.levels) && factory.levels.length
      ? factory.levels
      : [{ id: 'lv-1', elevation: 0 }];
    for (let li = 0; li < facLevels.length; li++) {
      const lv = facLevels[li];
      if (lv && lv.id) {
        elevByLvMm.set(lv.id, Number(lv.elevation ?? li * 3600) || 0);
      }
    }
    const thisLvElevMm = elevByLvMm.get(this.levelId) ?? 0;
    const thisLvElevM = thisLvElevMm * 0.001;

    // Pre-collect architectural barriers (railings, partitions, stair handrails) and trash chutes intersecting this level
    const barrierWallSegs = [];
    const chuteBoxes = [];
    for (let i = 0; i < allParts.length; i++) {
      const p = allParts[i];
      if (!p || p.id === '__ghost__') continue;
      const pIsStair = isStairPart(p);
      const pIsBarrier = !pIsStair && (p.levelId || 'lv-1') === this.levelId && (isRailingPart(p) || isPartitionPart(p));
      if (pIsStair || pIsBarrier) {
        const pLvElevMm = elevByLvMm.get(p.levelId || 'lv-1') ?? 0;
        const bSegs = getBarrierWallSegmentsWorldM(p, pLvElevMm);
        for (let si = 0; si < bSegs.length; si++) {
          const seg = bSegs[si];
          if (!(seg.minY < thisLvElevM + 1.95 && seg.maxY > thisLvElevM + 0.12)) continue;
          barrierWallSegs.push({
            ax: seg.x1,
            az: seg.z1,
            bx: seg.x2,
            bz: seg.z2,
            halfThk: seg.isStairRail ? 0.055 : Math.max(0.05, seg.halfThk || 0.05),
            partId: seg.partId || null,
            isStairRail: Boolean(seg.isStairRail)
          });
        }
      }
      if (p.shape === 'trash_chute') {
        const boxes = getTrashChuteFloorFootprintBoxesM(p, thisLvElevMm, 2.20, factory?.levels);
        for (let bi = 0; bi < boxes.length; bi++) {
          chuteBoxes.push(boxes[bi]);
        }
      }
    }

    let minX, minZ, maxX, maxZ;
    if (this.enforceSlabBounds) {
      minX = Infinity;
      minZ = Infinity;
      maxX = -Infinity;
      maxZ = -Infinity;
      for (const s of this.levelSlabs) {
        minX = Math.min(minX, s.x0 - 3.5);
        minZ = Math.min(minZ, s.z0 - 3.5);
        maxX = Math.max(maxX, s.x1 + 3.5);
        maxZ = Math.max(maxZ, s.z1 + 3.5);
      }
    } else {
      minX = 0;
      minZ = 0;
      maxX = Math.max(16, (factory?.meta?.width || 36000) * 0.001);
      maxZ = Math.max(12, (factory?.meta?.depth || 24000) * 0.001);
      for (const s of this.levelSlabs) {
        minX = Math.min(minX, s.x0 - 2.5);
        minZ = Math.min(minZ, s.z0 - 2.5);
        maxX = Math.max(maxX, s.x1 + 2.5);
        maxZ = Math.max(maxZ, s.z1 + 2.5);
      }
    }

    for (const p of [...parts, ...connectedElevators]) {
      const px = p.x * 0.001, pz = p.y * 0.001;
      minX = Math.min(minX, px - 4); minZ = Math.min(minZ, pz - 4);
      maxX = Math.max(maxX, px + 4); maxZ = Math.max(maxZ, pz + 4);
    }
    for (const seg of barrierWallSegs) {
      minX = Math.min(minX, seg.ax - 3, seg.bx - 3);
      minZ = Math.min(minZ, seg.az - 3, seg.bz - 3);
      maxX = Math.max(maxX, seg.ax + 3, seg.bx + 3);
      maxZ = Math.max(maxZ, seg.az + 3, seg.bz + 3);
    }
    for (const box of chuteBoxes) {
      const bSpan = Math.hypot(box.hl, box.hw) + 3;
      minX = Math.min(minX, box.cx - bSpan);
      minZ = Math.min(minZ, box.cz - bSpan);
      maxX = Math.max(maxX, box.cx + bSpan);
      maxZ = Math.max(maxZ, box.cz + bSpan);
    }
    for (const m of markings) {
      minX = Math.min(minX, m.x * 0.001 - 3);
      minZ = Math.min(minZ, m.y * 0.001 - 3);
      maxX = Math.max(maxX, (m.x + m.w) * 0.001 + 3);
      maxZ = Math.max(maxZ, (m.y + m.d) * 0.001 + 3);
    }
    for (const path of paths) {
      for (const pt of path.points || []) {
        const px = pt.x * 0.001, pz = pt.y * 0.001;
        minX = Math.min(minX, px - 3); minZ = Math.min(minZ, pz - 3);
        maxX = Math.max(maxX, px + 3); maxZ = Math.max(maxZ, pz + 3);
      }
    }
    if (!Number.isFinite(minX) || !Number.isFinite(maxX)) {
      minX = 0;
      maxX = Math.max(16, (factory?.meta?.width || 36000) * 0.001);
    }
    if (!Number.isFinite(minZ) || !Number.isFinite(maxZ)) {
      minZ = 0;
      maxZ = Math.max(12, (factory?.meta?.depth || 24000) * 0.001);
    }
    if (maxX - minX < 12) {
      const cx = (minX + maxX) * 0.5;
      minX = cx - 6;
      maxX = cx + 6;
    }
    if (maxZ - minZ < 12) {
      const cz = (minZ + maxZ) * 0.5;
      minZ = cz - 6;
      maxZ = cz + 6;
    }
    // Tự động co giãn kích thước ô lưới (>= 0.5m khi > 130m x 90m) giữ tổng số ô <= 180,000 không cắt xén mặt bằng lớn
    const spec = computeVehicleGridSpec(maxX - minX, maxZ - minZ, this.cellM, 180000);
    this.cellM = spec.cellM;
    this.originX = minX;
    this.originZ = minZ;
    this.cols = spec.cols;
    this.rows = spec.rows;
    const nCells = spec.totalCells;

    this.blocked = new Uint8Array(nCells);     // 1 = tường / thiết bị / ô Đỏ-Trắng PCCC / ô Vàng-Đen Nguy hiểm / khoảng không ngoài tấm sàn tầng trên
    this.hardKeepOut = new Uint8Array(nCells); // 1 = tường, khoảng không ngoài sàn tầng trên hoặc ô cấm Đỏ-Trắng / Vàng-Đen
    this.isMainAisle = new Uint8Array(nCells); // 1 = trục đường chính (Lối đi vạch vàng aisle_5s / yellow_aisle)
    this.baseCost = new Float32Array(nCells);
    this.aisleDirX = new Float32Array(nCells); // Vector hướng 1 chiều của Lối đi vạch vàng (nếu có)
    this.aisleDirZ = new Float32Array(nCells);
    // Bộ đệm A* cấp phát trước theo thế hệ (Generation-Counter Scratchpad — 0 cấp phát TypedArray mỗi lần gọi findPath)
    this._gScore = new Float32Array(nCells);
    this._fScore = new Float32Array(nCells);
    this._parent = new Int32Array(nCells);
    this._dirOf = new Int8Array(nCells);
    this._closedGen = new Uint32Array(nCells);
    this._seenGen = new Uint32Array(nCells);
    this._searchGen = 0;
    this._heap = [];
    this._slabIsland = new Uint32Array(nCells);
    this._slabIslandCount = 0;
    // Mặt sàn trần chưa kẻ vạch có chi phí cao hơn (1.65) để xe ưu tiên tuyệt đối bám theo các vạch 5S cho phép!
    this.baseCost.fill(1.65);

    // 0. Trên các tầng có tấm sàn tùy biến hoặc tầng trên (enforceSlabBounds): khóa cứng toàn bộ khoảng không ngoài phạm vi đa giác tấm sàn!
    if (this.enforceSlabBounds) {
      for (let r = 0; r < this.rows; r++) {
        const wz = this.originZ + (r + 0.5) * this.cellM;
        const rowOff = r * this.cols;
        for (let c = 0; c < this.cols; c++) {
          const wx = this.originX + (c + 0.5) * this.cellM;
          if (!this.isOnWalkableSlab(wx, wz, 0.22)) {
            const idx = rowOff + c;
            this.blocked[idx] = 1;
            this.hardKeepOut[idx] = 1;
          }
        }
      }
    }

    // 1. Vạch kẻ sàn 5S dạng Ô khu vực (Đỏ-Trắng PCCC, Vàng-Đen Nguy hiểm = CẤM XE; Xanh/Đỏ/Cam/Vàng = vùng chức năng cho phép ưu tiên)
    for (const m of markings) {
      const isAisleMark = m.markingType === 'yellow_aisle';
      const spec = FLOOR_MARKING_BY_ID[m.markingType] || FLOOR_MARKING_TYPES[0];
      const x0 = m.x * 0.001, z0 = m.y * 0.001;
      const x1 = (m.x + m.w) * 0.001, z1 = (m.y + m.d) * 0.001;
      if (spec.keepClear) {
        this.keepOutRects.push({ x0, z0, x1, z1 });
      }
      const c0 = Math.max(0, Math.floor((x0 - this.originX) / this.cellM));
      const c1 = Math.min(this.cols - 1, Math.ceil((x1 - this.originX) / this.cellM));
      const r0 = Math.max(0, Math.floor((z0 - this.originZ) / this.cellM));
      const r1 = Math.min(this.rows - 1, Math.ceil((z1 - this.originZ) / this.cellM));
      for (let r = r0; r <= r1; r++) {
        for (let c = c0; c <= c1; c++) {
          const wx = this.originX + (c + 0.5) * this.cellM;
          const wz = this.originZ + (r + 0.5) * this.cellM;
          if (wx >= x0 - 0.12 && wx <= x1 + 0.12 && wz >= z0 - 0.12 && wz <= z1 + 0.12) {
            const idx = r * this.cols + c;
            if (spec.keepClear) {
              this.blocked[idx] = 1;
              this.hardKeepOut[idx] = 1;
            } else if (!this.hardKeepOut[idx]) {
              if (isAisleMark) {
                this.isMainAisle[idx] = 1;
                this.baseCost[idx] = Math.min(this.baseCost[idx], 0.24);
              } else {
                // Vùng lòng chuyền (yellow_zone) có chi phí cao hơn rõ rệt so với đường chính (0.24) nhưng vẫn thấp hơn sàn trần (1.65)
                const effStepCost = m.markingType === 'yellow_zone' ? 0.92 : (m.markingType === 'yellow_esd' ? 1.02 : (spec.stepCost || 0.85));
                this.baseCost[idx] = Math.min(this.baseCost[idx], effStepCost);
              }
            }
          }
        }
      }
    }

    // 2. Tường bao (đã tách ô cửa thông thủy) & Lối đi Vạch vàng (aisle_5s / walkway)
    const rawWallSegs = [];
    for (const path of paths) {
      const pts = path.points || [];
      if (pts.length < 2) continue;
      const isAisle = path.kind === 'aisle_5s' || path.kind === 'walkway';
      if (!isAisle) {
        const halfThk = Math.max(0.11, (path.width || 220) * 0.0005);
        for (let i = 0; i < pts.length - 1; i++) {
          rawWallSegs.push({
            ax: pts[i].x * 0.001,
            az: pts[i].y * 0.001,
            bx: pts[i + 1].x * 0.001,
            bz: pts[i + 1].y * 0.001,
            halfThk
          });
        }
        continue;
      }

      const halfW = ((path.width || 1500) * 0.0005) + 0.05;
      for (let i = 0; i < pts.length - 1; i++) {
        const ax = pts[i].x * 0.001, az = pts[i].y * 0.001;
        const bx = pts[i + 1].x * 0.001, bz = pts[i + 1].y * 0.001;
        const c0 = Math.max(0, Math.floor((Math.min(ax, bx) - halfW - this.originX) / this.cellM));
        const c1 = Math.min(this.cols - 1, Math.ceil((Math.max(ax, bx) + halfW - this.originX) / this.cellM));
        const r0 = Math.max(0, Math.floor((Math.min(az, bz) - halfW - this.originZ) / this.cellM));
        const r1 = Math.min(this.rows - 1, Math.ceil((Math.max(az, bz) + halfW - this.originZ) / this.cellM));

        for (let r = r0; r <= r1; r++) {
          for (let c = c0; c <= c1; c++) {
            const wx = this.originX + (c + 0.5) * this.cellM;
            const wz = this.originZ + (r + 0.5) * this.cellM;
            const seg = distPointToSeg2D(wx, wz, ax, az, bx, bz);
            if (seg.d <= halfW) {
              const idx = r * this.cols + c;
              if (!this.hardKeepOut[idx]) {
                // Lối đi vạch vàng là trục đường chính ưu tiên số 1 cho xe chạy!
                this.isMainAisle[idx] = 1;
                this.baseCost[idx] = 0.24;
                if (path.flowDir === 'forward') {
                  this.aisleDirX[idx] = seg.tx;
                  this.aisleDirZ[idx] = seg.tz;
                }
              }
            }
          }
        }
      }
    }

    const rasterizeWallSeg = (ws) => {
      this.wallSegments.push(ws);
      const halfW = (ws.halfThk || 0.11) + 0.30;
      const c0 = Math.max(0, Math.floor((Math.min(ws.ax, ws.bx) - halfW - this.originX) / this.cellM));
      const c1 = Math.min(this.cols - 1, Math.ceil((Math.max(ws.ax, ws.bx) + halfW - this.originX) / this.cellM));
      const r0 = Math.max(0, Math.floor((Math.min(ws.az, ws.bz) - halfW - this.originZ) / this.cellM));
      const r1 = Math.min(this.rows - 1, Math.ceil((Math.max(ws.az, ws.bz) + halfW - this.originZ) / this.cellM));
      for (let r = r0; r <= r1; r++) {
        for (let c = c0; c <= c1; c++) {
          const wx = this.originX + (c + 0.5) * this.cellM;
          const wz = this.originZ + (r + 0.5) * this.cellM;
          const seg = distPointToSeg2D(wx, wz, ws.ax, ws.az, ws.bx, ws.bz);
          if (seg.d <= halfW) {
            const idx = r * this.cols + c;
            this.blocked[idx] = 1;
            this.hardKeepOut[idx] = 1;
          }
        }
      }
    };

    const carvedWallSegs = subtractDoorOpeningsFromWallSegments(rawWallSegs, parts, this.levelId, thisLvElevMm);
    for (let i = 0; i < carvedWallSegs.length; i++) {
      rasterizeWallSeg(carvedWallSegs[i]);
    }
    // 2a. Lan can an toàn, vách ngăn văn phòng (railing / partition / partition_door) & tay vịn cầu thang
    for (let i = 0; i < barrierWallSegs.length; i++) {
      rasterizeWallSeg(barrierWallSegs[i]);
    }

    // 2b. Thang máy tải hàng đa tầng (FAC_FREIGHT_ELEVATOR_01):
    // Khóa cứng 2 vách kính/khung thép hai bên (±X cục bộ) trên tất cả các tầng kết nối, đồng thời mở thông hành lang xuyên tâm (±Z cục bộ) để xe ra/vào thẳng cửa thang!
    for (const ev of connectedElevators) {
      const cx = ev.x * 0.001;
      const cz = ev.y * 0.001;
      const th = ((ev.rotDeg || 0) * Math.PI) / 180;
      const cosT = Math.cos(th);
      const sinT = Math.sin(th);
      const halfL = Math.max(1.10, (ev.l || 2580) * 0.0005);
      const halfW = Math.max(1.20, (ev.w || 2822) * 0.0005);
      const clearHalfX = Math.min(0.76, halfL - 0.32);
      const wallX = (clearHalfX + halfL) * 0.5;
      for (const sx of [-wallX, wallX]) {
        const ax = cx + (sx * cosT - (-halfW) * sinT);
        const az = cz + (sx * sinT + (-halfW) * cosT);
        const bx = cx + (sx * cosT - halfW * sinT);
        const bz = cz + (sx * sinT + halfW * cosT);
        this.wallSegments.push({ ax, az, bx, bz, halfThk: Math.max(0.14, (halfL - clearHalfX) * 0.5) });
      }
      const radM = Math.hypot(halfL, halfW) + 0.50;
      const c0 = Math.max(0, Math.floor((cx - radM - this.originX) / this.cellM));
      const c1 = Math.min(this.cols - 1, Math.ceil((cx + radM - this.originX) / this.cellM));
      const r0 = Math.max(0, Math.floor((cz - radM - this.originZ) / this.cellM));
      const r1 = Math.min(this.rows - 1, Math.ceil((cz + radM - this.originZ) / this.cellM));
      for (let r = r0; r <= r1; r++) {
        for (let c = c0; c <= c1; c++) {
          const wx = this.originX + (c + 0.5) * this.cellM;
          const wz = this.originZ + (r + 0.5) * this.cellM;
          const dx = wx - cx;
          const dz = wz - cz;
          const lx = dx * cosT + dz * sinT;
          const lz = -dx * sinT + dz * cosT;
          const idx = r * this.cols + c;
          if (Math.abs(lz) <= halfW + 0.28 && Math.abs(lx) >= clearHalfX && Math.abs(lx) <= halfL + 0.32) {
            this.blocked[idx] = 1;
            this.hardKeepOut[idx] = 1;
          } else if (Math.abs(lz) <= halfW + 0.08 && Math.abs(lx) <= halfL + 0.08) {
            // Khóa kín lòng giếng thang đối với lưu thông A* thông thường trên mọi tầng kết nối (cửa chờ ở halfW + 0.90m vẫn thông thoáng 100%)
            this.blocked[idx] = 1;
          }
        }
      }
    }

    // 2c. Đánh nhãn thành phần liên thông mặt sàn (_slabIsland) TRƯỚC khi đóng dấu máy móc (Step 3),
    // giúp hai lối đi trên cùng một tấm sàn (ngăn bởi máy/băng tải) vẫn chung ID đảo, còn hai tấm sàn rời tách nhau bởi khoảng không có ID đảo khác nhau (ngắt A* trong O(1))!
    this._buildSlabIslands();

    // 3. Thiết bị cố định trên sàn (Băng tải, Máy, Bàn, Cột, Kệ, Cầu thang, Xe đỗ tĩnh...)
    // LƯU Ý QUAN TRỌNG:
    // - Người (OPR_*) là thực thể động có thể chủ động tránh xe trên đường chính -> KHÔNG khóa cứng thành tường tĩnh trong lưới!
    // - Pallet / Thùng chứa (CNT_*) di chuyển vị trí trong mô phỏng -> xử lý bằng vật cản tọa độ sống curWorldPosM để xe KHÔNG BAO GIỜ đi đè lên Pallet cũ tại điểm tập kết!
    for (const p of parts) {
      if (!p || p.id === '__ghost__') continue;
      if ((p.z || 0) > 450) continue; // Vật treo trên cao hoặc đặt trên mặt bàn không chặn dưới sàn
      const isStaticParkedVeh = isStaticParkedVehiclePart(p);
      if (isVehicleCapablePart(p) && !isStaticParkedVeh) continue;
      if (isElevatorPart(p)) {
        const ex = p.x * 0.001, ez = p.y * 0.001;
        const eRadM = Math.hypot(p.l || 2580, p.w || 2822) * 0.0005 + 0.20;
        const ec0 = Math.max(0, Math.floor((ex - eRadM - this.originX) / this.cellM));
        const ec1 = Math.min(this.cols - 1, Math.ceil((ex + eRadM - this.originX) / this.cellM));
        const er0 = Math.max(0, Math.floor((ez - eRadM - this.originZ) / this.cellM));
        const er1 = Math.min(this.rows - 1, Math.ceil((ez + eRadM - this.originZ) / this.cellM));
        for (let r = er0; r <= er1; r++) {
          for (let c = ec0; c <= ec1; c++) {
            const wx = this.originX + (c + 0.5) * this.cellM;
            const wz = this.originZ + (r + 0.5) * this.cellM;
            if (pointInRotatedPart(wx, wz, p, 0.08)) {
              this.blocked[r * this.cols + c] = 1;
            }
          }
        }
        continue;
      }
      const aid = String(p.assetId || '');
      if (aid.startsWith('OPR_') || p.shape === 'operator' || p.shape === 'crowd_group' || aid === 'LGC_WAYPOINT_PIN_01') continue;
      if (
        isDoorPassThroughPart(p) ||
        p.shape === 'window' ||
        isRailingPart(p) ||
        isPartitionPart(p) ||
        isPartitionDoorPart(p) ||
        p.shape === 'trash_chute'
      ) {
        continue;
      }
      if (Number(p.h || 800) < 140) continue; // Thảm sàn mỏng không chặn bánh xe
      const isMovablePod = !isStaticParkedVeh && (
        isPalletLikePart(p) ||
        aid.startsWith('CNT_') ||
        aid === 'STR_AGV_RACK_01' ||
        Boolean(p.flowLabel && (aid.startsWith('STN_') || aid.startsWith('STR_')))
      );
      if (isMovablePod) continue;

      const px = p.x * 0.001, pz = p.y * 0.001;
      const radM = Math.hypot(p.l || 1000, p.w || 800) * 0.0005 + 0.45;
      const c0 = Math.max(0, Math.floor((px - radM - this.originX) / this.cellM));
      const c1 = Math.min(this.cols - 1, Math.ceil((px + radM - this.originX) / this.cellM));
      const r0 = Math.max(0, Math.floor((pz - radM - this.originZ) / this.cellM));
      const r1 = Math.min(this.rows - 1, Math.ceil((pz + radM - this.originZ) / this.cellM));
      const isHardFixed =
        isStaticParkedVeh ||
        isStairPart(p) ||
        p.lineId === 'line-struct' ||
        p.shape === 'column' ||
        p.hasInOutPorts ||
        aid.startsWith('MCH_') ||
        aid.startsWith('CNV_') ||
        aid.startsWith('STN_') ||
        aid.startsWith('STR_');
      if (isHardFixed) {
        this.solidParts.push(p);
      }
      const inflateM = isHardFixed ? 0.38 : 0.28;

      for (let r = r0; r <= r1; r++) {
        for (let c = c0; c <= c1; c++) {
          const wx = this.originX + (c + 0.5) * this.cellM;
          const wz = this.originZ + (r + 0.5) * this.cellM;
          if (pointInRotatedPart(wx, wz, p, inflateM)) {
            const idx = r * this.cols + c;
            this.blocked[idx] = 1;
            if (isHardFixed) this.hardKeepOut[idx] = 1;
          }
        }
      }
    }

    // 3b. Ống trượt rác / Thùng đón tầng thấp (< 2.20m so với mặt sàn tầng hiện tại)
    for (let bi = 0; bi < chuteBoxes.length; bi++) {
      const box = chuteBoxes[bi];
      const chuteDesc = {
        id: box.id,
        partId: box.partId,
        x: box.cx * 1000,
        y: box.cz * 1000,
        l: box.hl * 2000,
        w: box.hw * 2000,
        rotDeg: (Math.atan2(box.uz, box.ux) * 180) / Math.PI
      };
      this.solidParts.push(chuteDesc);
      const radM = Math.hypot(box.hl, box.hw) + 0.45;
      const c0 = Math.max(0, Math.floor((box.cx - radM - this.originX) / this.cellM));
      const c1 = Math.min(this.cols - 1, Math.ceil((box.cx + radM - this.originX) / this.cellM));
      const r0 = Math.max(0, Math.floor((box.cz - radM - this.originZ) / this.cellM));
      const r1 = Math.min(this.rows - 1, Math.ceil((box.cz + radM - this.originZ) / this.cellM));
      for (let r = r0; r <= r1; r++) {
        for (let c = c0; c <= c1; c++) {
          const wx = this.originX + (c + 0.5) * this.cellM;
          const wz = this.originZ + (r + 0.5) * this.cellM;
          if (pointInRotatedPart(wx, wz, chuteDesc, 0.38)) {
            const idx = r * this.cols + c;
            this.blocked[idx] = 1;
            this.hardKeepOut[idx] = 1;
          }
        }
      }
    }
    this._rebuildSolidSpatialBuckets();
  }

  _rebuildSolidSpatialBuckets() {
    this._solidBuckets.clear();
    for (let i = 0; i < this.solidParts.length; i++) {
      const sp = this.solidParts[i];
      if (!sp) continue;
      const cx = (sp.x || 0) * 0.001;
      const cz = (sp.y || 0) * 0.001;
      const hl = (sp.l || 1000) * 0.0005;
      const hw = (sp.w || 800) * 0.0005;
      const th = ((sp.rotDeg || 0) * Math.PI) / 180;
      const absC = Math.abs(Math.cos(th));
      const absS = Math.abs(Math.sin(th));
      const halfSpanX = hl * absC + hw * absS;
      const halfSpanZ = hl * absS + hw * absC;
      const bx0 = Math.floor((cx - halfSpanX) * 0.5);
      const bx1 = Math.floor((cx + halfSpanX) * 0.5);
      const bz0 = Math.floor((cz - halfSpanZ) * 0.5);
      const bz1 = Math.floor((cz + halfSpanZ) * 0.5);
      for (let bx = bx0; bx <= bx1; bx++) {
        for (let bz = bz0; bz <= bz1; bz++) {
          const bKey = (bx << 16) ^ (bz & 0xffff);
          let bucket = this._solidBuckets.get(bKey);
          if (!bucket) {
            bucket = [];
            this._solidBuckets.set(bKey, bucket);
          }
          bucket.push(sp);
        }
      }
    }
    this._solidBucketCount = this.solidParts.length;
  }

  _buildSlabIslands() {
    const cols = this.cols;
    const rows = this.rows;
    const nCells = cols * rows;
    const islands = this._slabIsland;
    if (!islands) return;
    islands.fill(0);
    const keepOut = this.hardKeepOut;
    const queue = this._parent;
    let nextIslandId = 0;

    for (let i = 0; i < nCells; i++) {
      if (keepOut[i] || islands[i] !== 0) continue;
      nextIslandId += 1;
      islands[i] = nextIslandId;
      let qHead = 0;
      let qTail = 0;
      queue[qTail++] = i;

      while (qHead < qTail) {
        const cur = queue[qHead++];
        const r = Math.floor(cur / cols);
        const c = cur - r * cols;

        if (c + 1 < cols) {
          const ni = cur + 1;
          if (!keepOut[ni] && islands[ni] === 0) {
            islands[ni] = nextIslandId;
            queue[qTail++] = ni;
          }
        }
        if (c > 0) {
          const ni = cur - 1;
          if (!keepOut[ni] && islands[ni] === 0) {
            islands[ni] = nextIslandId;
            queue[qTail++] = ni;
          }
        }
        if (r + 1 < rows) {
          const ni = cur + cols;
          if (!keepOut[ni] && islands[ni] === 0) {
            islands[ni] = nextIslandId;
            queue[qTail++] = ni;
          }
        }
        if (r > 0) {
          const ni = cur - cols;
          if (!keepOut[ni] && islands[ni] === 0) {
            islands[ni] = nextIslandId;
            queue[qTail++] = ni;
          }
        }
      }
    }
    this._slabIslandCount = nextIslandId;
  }

  /**
   * Kiểm tra va chạm vật lý thực tế của thân xe (bán kính radiusM) với Tường, Ô Cấm 5S (PCCC/Nguy hiểm), Thiết bị cố định và biên Tấm sàn tầng trên
   */
  isFootprintBlocked(wxM, wzM, radiusM = 0.42, excludePartId = null) {
    const r = Math.max(0.24, radiusM);
    if (this.enforceSlabBounds) {
      const slabMargin = Math.min(0.26, Math.max(0.16, r * 0.55));
      if (!this.isOnWalkableSlab(wxM, wzM, slabMargin)) {
        return { blocked: true, reason: 'off_slab' };
      }
    }
    for (const kr of this.keepOutRects) {
      if (wxM >= kr.x0 - r * 0.72 && wxM <= kr.x1 + r * 0.72 && wzM >= kr.z0 - r * 0.72 && wzM <= kr.z1 + r * 0.72) {
        return { blocked: true, reason: 'keepout' };
      }
    }
    for (const w of this.wallSegments) {
      const seg = distPointToSeg2D(wxM, wzM, w.ax, w.az, w.bx, w.bz);
      if (seg.d < w.halfThk + r * 0.82) {
        return { blocked: true, reason: 'wall' };
      }
    }
    if (this.solidParts.length > 0) {
      if (this._solidBucketCount !== this.solidParts.length) {
        this._rebuildSolidSpatialBuckets();
      }
      const marginM = r * 0.72;
      const padM = marginM * 1.42 + 0.02;
      const qx0 = Math.floor((wxM - padM) * 0.5);
      const qx1 = Math.floor((wxM + padM) * 0.5);
      const qz0 = Math.floor((wzM - padM) * 0.5);
      const qz1 = Math.floor((wzM + padM) * 0.5);
      for (let bx = qx0; bx <= qx1; bx++) {
        for (let bz = qz0; bz <= qz1; bz++) {
          const bucket = this._solidBuckets.get((bx << 16) ^ (bz & 0xffff));
          if (!bucket) continue;
          for (let i = 0; i < bucket.length; i++) {
            const sp = bucket[i];
            if (excludePartId && (sp.id === excludePartId || sp.partId === excludePartId)) continue;
            if (pointInRotatedPart(wxM, wzM, sp, marginM)) {
              return { blocked: true, reason: 'obstacle', partId: sp.partId || sp.id };
            }
          }
        }
      }
    }
    return { blocked: false };
  }

  isBlockedAt(wxM, wzM, radiusM = 0.36, excludePartId = null) {
    if (this.isFootprintBlocked(wxM, wzM, radiusM, excludePartId).blocked) return true;
    const cell = this._toCell(wxM, wzM);
    const idx = cell.r * this.cols + cell.c;
    return Boolean(this.hardKeepOut[idx] || this.blocked[idx]);
  }

  _toCell(wxM, wzM) {
    return {
      c: Math.max(0, Math.min(this.cols - 1, Math.floor((wxM - this.originX) / this.cellM))),
      r: Math.max(0, Math.min(this.rows - 1, Math.floor((wzM - this.originZ) / this.cellM)))
    };
  }

  _toWorld(c, r, yM = 0) {
    return {
      x: this.originX + (c + 0.5) * this.cellM,
      y: yM,
      z: this.originZ + (r + 0.5) * this.cellM
    };
  }

  _isDynamicBlocked(wx, wz, dynamicAvoidPts, refStartM = null) {
    if (!dynamicAvoidPts || !dynamicAvoidPts.length) return false;
    const cell = this._toCell(wx, wz);
    const onMainAisle = Boolean(this.isMainAisle?.[cell.r * this.cols + cell.c]);
    for (const pt of dynamicAvoidPts) {
      // Trên đường chính (yellow_aisle / aisle_5s), người chủ động lách tránh xe nên KHÔNG ép A* rẽ bỏ đường chính vào khu máy!
      if (pt.isHuman && onMainAisle) continue;
      if (pt.part) {
        const inf = pt.inflateM ?? 0.34;
        if (pointInRotatedPart(wx, wz, pt.part, inf)) {
          if (refStartM && pointInRotatedPart(refStartM.x, refStartM.z, pt.part, inf)) {
            const pcx = pt.part.x * 0.001, pcz = pt.part.y * 0.001;
            if (Math.hypot(wx - pcx, wz - pcz) > Math.hypot(refStartM.x - pcx, refStartM.z - pcz) + 0.04) continue;
          }
          return true;
        }
        continue;
      }
      const rad = pt.radiusM || 0.90;
      const dCell = Math.hypot(wx - pt.x, wz - pt.z);
      if (dCell <= rad) {
        if (refStartM) {
          const dStart = Math.hypot(refStartM.x - pt.x, refStartM.z - pt.z);
          if (dStart < rad && dCell > dStart + 0.04 && dCell >= 0.62) continue;
        }
        return true;
      }
    }
    return false;
  }

  isSegmentClear(ax, az, bx, bz, dynamicAvoidPts = [], targetPart = null) {
    const dist = Math.hypot(bx - ax, bz - az);
    const steps = Math.max(2, Math.ceil(dist / 0.22));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const wx = ax + (bx - ax) * t;
      const wz = az + (bz - az) * t;
      const insideTarget = targetPart && pointInRotatedPart(wx, wz, targetPart, 0.48);
      if (insideTarget) continue;
      if (this._isDynamicBlocked(wx, wz, dynamicAvoidPts)) return false;
      const cell = this._toCell(wx, wz);
      const idx = cell.r * this.cols + cell.c;
      if (this.hardKeepOut[idx]) return false;
      if (this.blocked[idx] && i < steps - 1) return false;
    }
    return true;
  }

  _nearestFreeCell(startC, startR, allowSoftClearRadius = 0, dynamicAvoidPts = []) {
    const startIdx = startR * this.cols + startC;
    const sw = this._toWorld(startC, startR, 0);
    if (!this.blocked[startIdx] && !this._isDynamicBlocked(sw.x, sw.z, dynamicAvoidPts)) {
      return { c: startC, r: startR, valid: true };
    }
    for (let rad = 1; rad <= 6; rad++) {
      let best = null;
      let bestCost = Infinity;
      for (let dr = -rad; dr <= rad; dr++) {
        for (let dc = -rad; dc <= rad; dc++) {
          if (Math.abs(dr) !== rad && Math.abs(dc) !== rad) continue;
          const nc = startC + dc, nr = startR + dr;
          if (nc < 0 || nc >= this.cols || nr < 0 || nr >= this.rows) continue;
          const idx = nr * this.cols + nc;
          const wPos = this._toWorld(nc, nr, 0);
          if (this._isDynamicBlocked(wPos.x, wPos.z, dynamicAvoidPts)) continue;
          const ok = !this.blocked[idx] || (rad <= allowSoftClearRadius && !this.hardKeepOut[idx]);
          if (ok && this.baseCost[idx] < bestCost) {
            bestCost = this.baseCost[idx];
            best = { c: nc, r: nr, valid: !this.blocked[idx] };
          }
        }
      }
      if (best) return best;
    }
    return { c: startC, r: startR, valid: !this.blocked[startIdx] };
  }

  _pickOrthogonalElbow(a, b, yM = 0, dynamicAvoidPts = []) {
    const e1 = { x: b.x, y: yM, z: a.z };
    const e2 = { x: a.x, y: yM, z: b.z };
    const scoreElbow = (e) => {
      const c = this._toCell(e.x, e.z);
      const idx = c.r * this.cols + c.c;
      const clear1 = this.isSegmentClear(a.x, a.z, e.x, e.z, dynamicAvoidPts);
      const clear2 = this.isSegmentClear(e.x, e.z, b.x, b.z, dynamicAvoidPts);
      const ok = !this.hardKeepOut[idx] && !this.blocked[idx] && clear1 && clear2;
      const pen = (this.hardKeepOut[idx] ? 1000 : 0) + (this.blocked[idx] ? 100 : 0) + ((!clear1 || !clear2) ? 50 : 0);
      return { pt: e, ok, score: pen + this.baseCost[idx] };
    };
    const r1 = scoreElbow(e1);
    const r2 = scoreElbow(e2);
    if (r1.ok && r2.ok) return r1.score <= r2.score ? r1.pt : r2.pt;
    if (r1.ok) return r1.pt;
    if (r2.ok) return r2.pt;
    return r1.score <= r2.score ? r1.pt : r2.pt;
  }

  _orthogonalizeWorldPath(pts, yM = 0, dynamicAvoidPts = []) {
    if (!pts || pts.length <= 1) return pts || [];
    const ortho = [{ x: pts[0].x, y: yM, z: pts[0].z }];
    for (let i = 1; i < pts.length; i++) {
      const prev = ortho[ortho.length - 1];
      const next = { x: pts[i].x, y: yM, z: pts[i].z };
      const dx = Math.abs(next.x - prev.x);
      const dz = Math.abs(next.z - prev.z);
      if (dx > 1e-4 && dz > 1e-4) {
        ortho.push(this._pickOrthogonalElbow(prev, next, yM, dynamicAvoidPts));
      }
      if (dx > 1e-4 || dz > 1e-4) {
        ortho.push(next);
      }
    }
    if (ortho.length <= 2) return ortho;
    const clean = [ortho[0]];
    for (let i = 1; i < ortho.length - 1; i++) {
      const a = clean[clean.length - 1];
      const b = ortho[i];
      const c = ortho[i + 1];
      const sameX = Math.abs(b.x - a.x) < 1e-3 && Math.abs(c.x - b.x) < 1e-3;
      const sameZ = Math.abs(b.z - a.z) < 1e-3 && Math.abs(c.z - b.z) < 1e-3;
      if (sameX || sameZ) continue;
      clean.push(b);
    }
    clean.push(ortho[ortho.length - 1]);
    return clean;
  }

  findPath(startM, goalM, yM = 0, dynamicAvoidPts = [], maxExpansionsCap = 0) {
    if (this.enforceSlabBounds) {
      const startSupported = this.isOnWalkableSlab(startM.x, startM.z, 0) ||
        this._isRawPointOnLevelFloor(startM.x + 0.14, startM.z) ||
        this._isRawPointOnLevelFloor(startM.x - 0.14, startM.z) ||
        this._isRawPointOnLevelFloor(startM.x, startM.z + 0.14) ||
        this._isRawPointOnLevelFloor(startM.x, startM.z - 0.14);
      if (!startSupported || !this.isOnWalkableSlab(goalM.x, goalM.z, 0.04)) {
        return { ptsWorldM: [{ x: startM.x, y: yM, z: startM.z }], lengthM: 0.1, cost: 9999, found: false };
      }
    }
    const rawS = this._toCell(startM.x, startM.z);
    const rawG = this._toCell(goalM.x, goalM.z);
    const sCell = this._nearestFreeCell(rawS.c, rawS.r, 1, []);
    const gCell = this._nearestFreeCell(rawG.c, rawG.r, 0, dynamicAvoidPts);
    const startIdx = sCell.r * this.cols + sCell.c;
    const goalIdx = gCell.r * this.cols + gCell.c;
    if (this.hardKeepOut[goalIdx] || this.blocked[goalIdx]) {
      return { ptsWorldM: [{ x: startM.x, y: yM, z: startM.z }], lengthM: 0.1, cost: 9999, found: false };
    }
    if (this.enforceSlabBounds && this._slabIsland) {
      const sIsl = this._slabIsland[startIdx];
      const gIsl = this._slabIsland[goalIdx];
      if (sIsl > 0 && gIsl > 0 && sIsl !== gIsl) {
        return { ptsWorldM: [{ x: startM.x, y: yM, z: startM.z }], lengthM: 0.1, cost: 9999, found: false };
      }
    }

    if (startIdx === goalIdx) {
      const pts = this._orthogonalizeWorldPath([
        { x: startM.x, y: yM, z: startM.z },
        { x: goalM.x, y: yM, z: goalM.z }
      ], yM, dynamicAvoidPts);
      let len = 0;
      for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
      len = Math.max(0.05, len);
      return { ptsWorldM: pts, lengthM: len, cost: len, found: true };
    }

    const n = this.cols * this.rows;
    let gen = (this._searchGen + 1) >>> 0;
    if (gen === 0) {
      this._closedGen.fill(0);
      this._seenGen.fill(0);
      gen = 1;
    }
    this._searchGen = gen;

    const gScore = this._gScore;
    const fScore = this._fScore;
    const parent = this._parent;
    const dirOf = this._dirOf;
    const closedGen = this._closedGen;
    const seenGen = this._seenGen;
    const heap = this._heap;
    heap.length = 0;

    // Min-heap [idx] theo fScore (tái sử dụng bộ đệm cấp phát sẵn)
    const pushHeap = (idx) => {
      heap.push(idx);
      let i = heap.length - 1;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (fScore[heap[p]] <= fScore[heap[i]]) break;
        const tmp = heap[p]; heap[p] = heap[i]; heap[i] = tmp;
        i = p;
      }
    };
    const popHeap = () => {
      const top = heap[0];
      const last = heap.pop();
      if (heap.length > 0) {
        heap[0] = last;
        let i = 0;
        while (true) {
          let l = i * 2 + 1, r = l + 1, sm = i;
          if (l < heap.length && fScore[heap[l]] < fScore[heap[sm]]) sm = l;
          if (r < heap.length && fScore[heap[r]] < fScore[heap[sm]]) sm = r;
          if (sm === i) break;
          const tmp = heap[i]; heap[i] = heap[sm]; heap[sm] = tmp;
          i = sm;
        }
      }
      return top;
    };

    const heuristic = (c, r) => {
      const dx = Math.abs(c - gCell.c);
      const dz = Math.abs(r - gCell.r);
      // Khoảng cách Manhattan chuẩn vuông góc nhân 0.26 (admissible cho vạch vàng 0.30)
      return (dx + dz) * this.cellM * 0.26;
    };

    seenGen[startIdx] = gen;
    gScore[startIdx] = 0;
    fScore[startIdx] = heuristic(sCell.c, sCell.r);
    parent[startIdx] = -1;
    dirOf[startIdx] = -1;
    pushHeap(startIdx);

    let reached = false;
    let expansions = 0;
    const defaultMaxExp = Math.max(22000, Math.min(180000, n));
    const maxExpansions = maxExpansionsCap > 0 ? Math.min(defaultMaxExp, maxExpansionsCap) : defaultMaxExp;
    while (heap.length > 0 && expansions < maxExpansions) {
      const cur = popHeap();
      if (closedGen[cur] === gen) continue;
      if (cur === goalIdx) { reached = true; break; }
      closedGen[cur] = gen;
      expansions += 1;

      const cr = Math.floor(cur / this.cols);
      const cc = cur - cr * this.cols;
      const curDir = dirOf[cur];

      for (let dIdx = 0; dIdx < 4; dIdx++) {
        const dc = ORTHO_DIRS[dIdx][0];
        const dr = ORTHO_DIRS[dIdx][1];
        const nc = cc + dc;
        const nr = cr + dr;
        if (nc < 0 || nc >= this.cols || nr < 0 || nr >= this.rows) continue;
        const nIdx = nr * this.cols + nc;
        if (closedGen[nIdx] === gen) continue;
        if (nIdx !== goalIdx && this.blocked[nIdx]) continue;
        if (nIdx !== goalIdx && nIdx !== startIdx && dynamicAvoidPts?.length) {
          const nw = this._toWorld(nc, nr, yM);
          if (this._isDynamicBlocked(nw.x, nw.z, dynamicAvoidPts, startM)) continue;
        }

        let w = this.baseCost[nIdx];
        // Kiểm tra chiều mũi tên Lối đi vạch vàng 1 chiều (nếu có)
        const ax = this.aisleDirX[nIdx];
        const az = this.aisleDirZ[nIdx];
        if (ax !== 0 || az !== 0) {
          const dot = dc * ax + dr * az;
          if (dot < -0.25) w = 4.6;
          else if (dot > 0.25) w = 0.28;
        }

        // Ưu tiên giữ thẳng hàng (phạt nhẹ mỗi lần ngoặt góc 90° để đường đi thẳng băng, không lượn bậc thang!)
        const turnPenalty = (curDir !== -1 && curDir !== dIdx) ? (0.18 * this.cellM * w) : 0;
        const tentativeG = gScore[cur] + this.cellM * w + turnPenalty;
        const prevG = seenGen[nIdx] === gen ? gScore[nIdx] : Infinity;
        if (tentativeG < prevG) {
          seenGen[nIdx] = gen;
          parent[nIdx] = cur;
          dirOf[nIdx] = dIdx;
          gScore[nIdx] = tentativeG;
          fScore[nIdx] = tentativeG + heuristic(nc, nr);
          pushHeap(nIdx);
        }
      }
    }

    if (!reached) {
      const pts = this._orthogonalizeWorldPath([
        { x: startM.x, y: yM, z: startM.z },
        { x: goalM.x, y: yM, z: goalM.z }
      ], yM, dynamicAvoidPts);
      let len = 0;
      for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
      len = Math.max(0.1, len);
      return { ptsWorldM: pts, lengthM: len, cost: len * 5, found: false };
    }

    const rawCells = [];
    let cur = goalIdx;
    while (cur !== -1) {
      const r = Math.floor(cur / this.cols);
      const c = cur - r * this.cols;
      rawCells.push({ c, r, idx: cur });
      if (cur === startIdx) break;
      cur = parent[cur];
    }
    rawCells.reverse();

    // Rút gọn các ô thẳng hàng liên tiếp thành 1 đoạn thẳng vuông góc duy nhất
    const simplified = [rawCells[0]];
    for (let i = 1; i < rawCells.length - 1; i++) {
      const prev = simplified[simplified.length - 1];
      const curr = rawCells[i];
      const next = rawCells[i + 1];
      const dx1 = Math.sign(curr.c - prev.c), dz1 = Math.sign(curr.r - prev.r);
      const dx2 = Math.sign(next.c - curr.c), dz2 = Math.sign(next.r - curr.r);
      if (dx1 !== dx2 || dz1 !== dz2) {
        simplified.push(curr);
      }
    }
    if (rawCells.length > 1) simplified.push(rawCells[rawCells.length - 1]);

    const rawWorld = [];
    const firstCellW = this._toWorld(simplified[0].c, simplified[0].r, yM);
    if (this.isSegmentClear(startM.x, startM.z, firstCellW.x, firstCellW.z, [])) {
      rawWorld.push({ x: startM.x, y: yM, z: startM.z });
    }
    for (let i = 0; i < simplified.length; i++) {
      rawWorld.push(this._toWorld(simplified[i].c, simplified[i].r, yM));
    }
    const lastCellW = rawWorld[rawWorld.length - 1];
    if (lastCellW && this.isSegmentClear(lastCellW.x, lastCellW.z, goalM.x, goalM.z, dynamicAvoidPts)) {
      rawWorld.push({ x: goalM.x, y: yM, z: goalM.z });
    }

    const ptsWorldM = this._orthogonalizeWorldPath(rawWorld, yM, dynamicAvoidPts);

    let lengthM = 0;
    for (let i = 1; i < ptsWorldM.length; i++) {
      lengthM += Math.hypot(ptsWorldM[i].x - ptsWorldM[i - 1].x, ptsWorldM[i].z - ptsWorldM[i - 1].z);
    }

    return {
      ptsWorldM,
      lengthM: Math.max(0.05, lengthM),
      cost: gScore[goalIdx],
      found: true
    };
  }

  /**
   * Khi Pallet bị máy móc / vật cản chắn kín không có khe vào an toàn:
   * Tìm điểm đứng chờ hợp lệ TRÊN ĐƯỜNG CHÍNH (yellow_aisle / aisle_5s) gần mục tiêu nhất mà xe đi tới được!
   */
  findNearestReachableMainAislePoint(startM, targetM, yM = 0, dynamicAvoidPts = []) {
    const candidates = [];
    for (let r = 0; r < this.rows; r++) {
      for (let c = 0; c < this.cols; c++) {
        const idx = r * this.cols + c;
        if (!this.isMainAisle[idx] || this.blocked[idx] || this.hardKeepOut[idx]) continue;
        const w = this._toWorld(c, r, yM);
        if (this._isDynamicBlocked(w.x, w.z, dynamicAvoidPts)) continue;
        if (this.isFootprintBlocked(w.x, w.z, 0.42).blocked) continue;
        const dTarget = Math.hypot(w.x - targetM.x, w.z - targetM.z);
        candidates.push({ c, r, w, dTarget });
      }
    }
    // Nếu mặt bằng chưa vẽ lối đi riêng (chỉ có vùng 5S chung), cho phép dừng chờ tại ô thoáng ngoài vùng máy gần nhất (>1.6m khỏi mục tiêu)
    if (!candidates.length) {
      for (let r = 0; r < this.rows; r += 2) {
        for (let c = 0; c < this.cols; c += 2) {
          const idx = r * this.cols + c;
          if (this.blocked[idx] || this.hardKeepOut[idx] || this.baseCost[idx] >= 1.60) continue;
          const w = this._toWorld(c, r, yM);
          if (this._isDynamicBlocked(w.x, w.z, dynamicAvoidPts)) continue;
          if (this.isFootprintBlocked(w.x, w.z, 0.48).blocked) continue;
          const dTarget = Math.hypot(w.x - targetM.x, w.z - targetM.z);
          if (dTarget >= 1.5 && dTarget <= 12.0) candidates.push({ c, r, w, dTarget });
        }
      }
    }
    candidates.sort((a, b) => a.dTarget - b.dTarget);
    const probeLimit = Math.min(candidates.length, 10);
    for (let i = 0; i < probeLimit; i++) {
      const cand = candidates[i];
      const pathRes = this.findPath(startM, cand.w, yM, dynamicAvoidPts);
      if (pathRes.found) {
        return { waitPosM: cand.w, pathRes };
      }
    }
    return null;
  }
}

export function computePalletDockPlan(
  agv,
  cnt,
  pf,
  liveOps = [],
  computePathLengths = null,
  livePalletObs = [],
  startPosOverride = null,
  levelIdOverride = null,
  baseYOverride = null
) {
  const livePos = cnt.curWorldPosM || cnt.worldCenter;
  const cx = livePos.x;
  const cz = livePos.z;
  const agvLvId = levelIdOverride || agv.currentLevelId || agv.part?.levelId || 'lv-1';
  const baseY = baseYOverride ?? agv.baseY ?? 0;
  const startPosM = startPosOverride || agv.curPosM;

  const prof = getVehicleLiftProfile(agv.part);
  const isUnderrideOrDeck = !prof.hasForks;
  const effC = getEffectiveContract(agv.part);
  const slotPosZ = Number(effC?.traits?.slots?.[0]?.pos_m?.[2]);
  const forkDistM = isUnderrideOrDeck
    ? 0.0
    : (agv.frontAxis === '+X' ? 0.85 : (!Number.isNaN(slotPosZ) && slotPosZ > 0.05 ? slotPosZ : 0.58));
  const vehHalfLenM = Math.max(agv.part.l || 1000, agv.part.w || 900) * 0.0005;
  const vehHalfWidM = Math.min(agv.part.l || 900, agv.part.w || 900) * 0.0005;
  const vehClearRadM = Math.max(0.36, vehHalfWidM * 0.85);

  const th = (cnt.curRotY !== undefined && cnt.curRotY !== null)
    ? -cnt.curRotY
    : ((cnt.part.rotDeg || 0) * Math.PI) / 180;
  const liveTargetPart = {
    ...cnt.part,
    x: cx * 1000,
    y: cz * 1000,
    rotDeg: (th * 180) / Math.PI
  };
  const cos = Math.cos(th);
  const sin = Math.sin(th);
  const halfL = Math.max(0.35, (cnt.part.l || 1000) * 0.0005);
  const halfW = Math.max(0.35, (cnt.part.w || 800) * 0.0005);

  const axes = [
    { nx: cos, nz: sin, halfSpan: halfL },
    { nx: -cos, nz: -sin, halfSpan: halfL },
    { nx: -sin, nz: cos, halfSpan: halfW },
    { nx: sin, nz: -cos, halfSpan: halfW }
  ];

  // LƯU Ý: Trên đường chính (isMainAisle), _isDynamicBlocked tự bỏ qua isHuman nên xe luôn bám đường chính;
  // còn trong lòng chuyền (yellow_zone), truyền dynOps để xe ưu tiên chọn hướng xúc Pallet thông thoáng không vướng lưng OP đang đứng máy!
  const filteredPalObs = (livePalletObs || []).filter(po => po.id !== cnt.part.id);
  const slimDockPalObs = filteredPalObs.map(po => ({ ...po, inflateM: Math.min(po.inflateM ?? 0.34, 0.34) }));
  const dockAvoidObs = [
    ...filteredPalObs,
    ...(liveOps || [])
      .filter(op => op?.curPos && (op.currentLevelId || op.part?.levelId || 'lv-1') === agvLvId)
      .map(op => ({ x: op.curPos.x, z: op.curPos.z, radiusM: 1.38, isHuman: true }))
  ];

  let bestPlan = null;
  let bestScore = Infinity;

  for (const ax of axes) {
    const dockPosM = {
      x: cx + ax.nx * forkDistM,
      y: baseY,
      z: cz + ax.nz * forkDistM
    };
    const stagingDistM = ax.halfSpan + Math.max(0.75, vehHalfLenM + 0.30);
    const stagingPosM = {
      x: cx + ax.nx * stagingDistM,
      y: baseY,
      z: cz + ax.nz * stagingDistM
    };
    const entryYawRad = Math.atan2(-ax.nx, -ax.nz);

    if (pf) {
      if (pf.isFootprintBlocked(stagingPosM.x, stagingPosM.z, vehClearRadM, cnt.part.id).blocked) continue;
      if (pf.isFootprintBlocked(dockPosM.x, dockPosM.z, vehClearRadM * 0.90, cnt.part.id).blocked) continue;
      if (!pf.isSegmentClear(stagingPosM.x, stagingPosM.z, dockPosM.x, dockPosM.z, slimDockPalObs, liveTargetPart)) {
        continue;
      }
    }

    const pathRes = pf ? pf.findPath(startPosM, stagingPosM, baseY, dockAvoidObs) : null;
    if (pf && pathRes && !pathRes.found) continue;

    // Phạt nhẹ nếu điểm đứng lùi càng (stagingPosM) đè sát lưng OP đang thao tác trên chuyền để xe ưu tiên mặt thoáng đối diện
    let opProxPen = 0;
    for (const op of liveOps || []) {
      if (!op?.curPos || (op.currentLevelId || op.part?.levelId || 'lv-1') !== agvLvId) continue;
      const dOp = Math.hypot(stagingPosM.x - op.curPos.x, stagingPosM.z - op.curPos.z);
      if (dOp < 1.25) opProxPen += (1.25 - dOp) * 4.5;
    }

    const cost = (pathRes
      ? pathRes.cost
      : Math.hypot(stagingPosM.x - startPosM.x, stagingPosM.z - startPosM.z)) + opProxPen;

    if (cost < bestScore) {
      bestScore = cost;
      bestPlan = {
        noClearEntry: false,
        stagingPosM,
        dockPosM,
        entryYawRad,
        outwardX: ax.nx,
        outwardZ: ax.nz,
        forkDistM,
        isUnderrideOrDeck,
        pathRes,
        cost
      };
    }
  }

  if (!bestPlan) {
    // QUY TẮC CỨNG: Khi cả 4 hướng vào Pallet đều bị máy / tường / Pallet khác chặn kín,
    // TUYỆT ĐỐI KHÔNG chọn mù đường tắt đâm vào máy! Xe chỉ đi dọc ĐƯỜNG CHÍNH tới điểm gần nhất rồi ĐỨNG CHỜ!
    const waitAisle = pf ? pf.findNearestReachableMainAislePoint(startPosM, { x: cx, z: cz }, baseY, filteredPalObs) : null;
    return {
      noClearEntry: true,
      waitPosM: waitAisle ? waitAisle.waitPosM : { ...startPosM, y: baseY },
      pathRes: waitAisle ? waitAisle.pathRes : { ptsWorldM: [{ ...startPosM, y: baseY }], lengthM: 0.05, cost: 9999, found: false },
      cost: (waitAisle?.pathRes?.cost ?? 999) + 500
    };
  }
  return bestPlan;
}

// ==========================================================================
// BỘ ĐIỀU PHỐI XE ĐA MỤC TIÊU (PX -> C -> ...) & BÁO CÁO NHU CẦU XE THỰC TẾ
// ==========================================================================
export class VehicleFlowCoordinator {
  constructor() {
    this.pathfindersByLevel = new Map();
    this.elevators = new Map();           // partId -> runtime elevator state (cabinY, doorOpen, occupantAgvId, queue)
    this.claimedContainerIds = new Set();
    this.containerWaitStart = new Map(); // containerId -> simTime khi bắt đầu Đầy chờ xe
    this.zoneDeliveredCounts = new Map(); // floorMarkingId -> số chuyến đã giao
    this.zoneStacks = new Map();          // floorMarkingId -> lưới các ô xếp Pallet không chồng chéo (tối đa 2 tầng)
    this.deliveredVisuals = [];           // Bộ đệm bản sao đã giao (giới hạn tối đa 64 mục)
    this.maxDeliveredVisuals = 64;
    this.chains = [];
    this._indexedChainsRef = null;
    this._chainsByPartId = new Map();
    this._chainsByPrefix = new Map();
    this._wildcardFallbackChains = [];
    this._unreachableUntilByKey = new Map();
    this._agvsById = new Map();
    this.totalTrips = 0;
    this.totalWaitSamples = 0;
    this.totalWaitSec = 0;
    this.maxWaitSec = 0;
  }

  _clearDeliveredVisuals() {
    for (const entry of this.deliveredVisuals) {
      if (typeof entry?.dispose === 'function') {
        try { entry.dispose(); } catch (_) {}
      }
    }
    this.deliveredVisuals = [];
  }

  _recordDeliveredVisual(entry) {
    if (!entry) return;
    while (this.deliveredVisuals.length >= this.maxDeliveredVisuals) {
      const oldest = this.deliveredVisuals.shift();
      if (typeof oldest?.dispose === 'function') {
        try { oldest.dispose(); } catch (_) {}
      }
    }
    this.deliveredVisuals.push(entry);
  }

  reset() {
    this.claimedContainerIds.clear();
    this.containerWaitStart.clear();
    this.zoneDeliveredCounts.clear();
    this.zoneStacks.clear();
    this._unreachableUntilByKey.clear();
    this._agvsById.clear();
    this._clearDeliveredVisuals();
    for (const elev of this.elevators.values()) {
      elev.cabinY = elev.partBaseY;
      elev.currentLevelId = elev.fromLevelId;
      elev.doorOpen = 1.0;
      elev.occupantAgvId = null;
      elev._sameFloorStreak = 0;
      elev.queue = [];
    }
    this.totalTrips = 0;
    this.totalWaitSamples = 0;
    this.totalWaitSec = 0;
    this.maxWaitSec = 0;
  }

  _getAgvLevelId(agv) {
    return agv?.currentLevelId || agv?.part?.levelId || 'lv-1';
  }

  _getAgvHomeLevelId(agv) {
    return agv?.homeLevelId || agv?.part?.levelId || 'lv-1';
  }

  _getCntLevelId(cnt) {
    return cnt?.currentLevelId || cnt?.part?.levelId || 'lv-1';
  }

  _getLevelElevationM(factory, levelId) {
    const levels = factory?.levels || [];
    const lv = levels.find(l => l.id === levelId) || levels[0];
    return Number(lv?.elevation || 0) * 0.001;
  }

  _resolveLevelAtElevationM(factory, yM, fallbackLevelId = 'lv-1') {
    const sorted = [...(factory?.levels || [{ id: 'lv-1', elevation: 0 }])].sort(
      (a, b) => (Number(a.elevation) || 0) - (Number(b.elevation) || 0)
    );
    let best = sorted[0] || { id: fallbackLevelId, elevation: 0 };
    let idx = 0;
    for (let i = 1; i < sorted.length; i++) {
      const midM = ((Number(sorted[i - 1].elevation || 0) + Number(sorted[i].elevation || 0)) * 0.5) * 0.001;
      if (yM >= midM) {
        best = sorted[i];
        idx = i;
      }
    }
    return {
      id: best?.id || fallbackLevelId,
      orderNum: idx + 1,
      elevationM: Number(best?.elevation || 0) * 0.001
    };
  }

  _buildElevatorsFromFactory(factory) {
    const prevMap = new Map(this.elevators);
    this.elevators.clear();
    const sortedLevels = [...(factory?.levels || [{ id: 'lv-1', elevation: 0 }])].sort(
      (a, b) => (a.elevation || 0) - (b.elevation || 0)
    );
    for (const p of factory?.parts || []) {
      if (!isElevatorPart(p) || p.lineId === 'line-struct') continue;
      const { fromLvId, toLvId, servedLevelIds, servedLevels } = resolveElevatorConnectedLevelIds(factory, p);
      const fromLv = sortedLevels.find(l => l.id === fromLvId) || sortedLevels[0] || { id: 'lv-1', elevation: 0 };
      const toLv = toLvId ? sortedLevels.find(l => l.id === toLvId) || null : null;
      const fromY = (Number(fromLv?.elevation || 0) + Number(p.z || 0)) * 0.001;
      const toY = toLv ? Number(toLv.elevation || 0) * 0.001 : fromY;
      const lowerLv = (!toLv || fromY <= toY) ? fromLv : toLv;
      const upperLv = (!toLv || fromY <= toY) ? toLv : fromLv;
      const th = ((p.rotDeg || 0) * Math.PI) / 180;
      const prev = prevMap.get(p.id);
      this.elevators.set(p.id, {
        id: p.id,
        part: p,
        label: String(p.flowLabel || p.code || 'E1').trim() || 'E1',
        fromLevelId: fromLv.id,
        toLevelId: toLv ? toLv.id : null,
        lowerLevelId: lowerLv.id,
        upperLevelId: upperLv ? upperLv.id : null,
        servedLevelIds,
        servedLevels,
        currentLevelId: (prev?.currentLevelId && servedLevelIds.includes(prev.currentLevelId)) ? prev.currentLevelId : fromLv.id,
        partBaseY: fromY,
        lowerY: Math.min(fromY, toY),
        upperY: Math.max(fromY, toY),
        centerXZ: { x: p.x * 0.001, z: p.y * 0.001 },
        // Trục cửa thông cabin theo local ±Z của GLB: world (+Z_local) = (-sin(th), +cos(th))
        axisZ: { x: -Math.sin(th), z: Math.cos(th) },
        axisX: { x: Math.cos(th), z: Math.sin(th) },
        halfL: Math.max(1.10, (p.l || 2580) * 0.0005),
        halfW: Math.max(1.20, (p.w || 2822) * 0.0005),
        speedM_s: Math.max(0.2, Math.min(4.0, Number(p.elevSpeedM_s ?? 0.9) || 0.9)),
        doorDelaySec: Math.max(0.2, Math.min(30.0, Number(p.elevDoorSec ?? p.traits?.elevator?.door_time_s ?? 1.0) || 1.0)),
        doorRate: 1 / Math.max(0.2, Math.min(30.0, Number(p.elevDoorSec ?? p.traits?.elevator?.door_time_s ?? 1.0) || 1.0)),
        cabinY: prev && Number.isFinite(prev.cabinY) ? prev.cabinY : fromY,
        doorOpen: prev && Number.isFinite(prev.doorOpen) ? prev.doorOpen : 1.0,
        occupantAgvId: prev?.occupantAgvId || null,
        _sameFloorStreak: prev?._sameFloorStreak || 0,
        queue: Array.isArray(prev?.queue) ? [...prev.queue] : []
      });
    }
  }

  rebuild(factory, liveAgvs = []) {
    this.pathfindersByLevel.clear();
    this._unreachableUntilByKey.clear();
    const validMarkingIds = new Set((factory?.floorMarkings || []).filter(Boolean).map(m => m.id));
    const validPartIds = new Set((factory?.parts || []).filter(Boolean).map(p => p.id));

    for (const [zId, grid] of this.zoneStacks.entries()) {
      if (!validMarkingIds.has(zId)) {
        this.zoneStacks.delete(zId);
        continue;
      }
      for (const cell of grid.cells || []) {
        if (!Array.isArray(cell.tiers)) continue;
        for (let i = cell.tiers.length - 1; i >= 0; i--) {
          const tier = cell.tiers[i];
          const refCntId = tier?.rootContainerId || tier?.containerId || null;
          const refAgvId = tier?.reservedByAgvId || tier?.agvId || null;
          const cntDeleted = Boolean(refCntId && !validPartIds.has(refCntId));
          const agvDeleted = Boolean(!tier?.placed && refAgvId && !validPartIds.has(refAgvId));
          if (cntDeleted || agvDeleted) {
            if (tier) {
              tier.placed = false;
              tier.agvId = null;
              tier.reservedByAgvId = null;
            }
            cell.tiers.splice(i, 1);
          }
        }
      }
    }
    for (const zId of Array.from(this.zoneDeliveredCounts.keys())) {
      if (!validMarkingIds.has(zId)) this.zoneDeliveredCounts.delete(zId);
    }
    for (const cid of Array.from(this.containerWaitStart.keys())) {
      if (!validPartIds.has(cid)) this.containerWaitStart.delete(cid);
    }

    this.claimedContainerIds.clear();
    for (const agv of liveAgvs || []) {
      if (!agv) continue;
      const carryId = agv.carryingCargo?.rootContainerId;
      if (carryId && !validPartIds.has(carryId)) {
        agv.carryingCargo = null;
        agv.liftAction = 0;
      }
      const srcId = agv.mission?.sourceContainerId;
      if (srcId && validPartIds.has(srcId)) {
        this.claimedContainerIds.add(srcId);
      }
      if (agv.carryingCargo?.rootContainerId && validPartIds.has(agv.carryingCargo.rootContainerId)) {
        this.claimedContainerIds.add(agv.carryingCargo.rootContainerId);
      }
      if (agv.currentStepDest?.kind === 'zone_5s' && agv.currentStepDest.id && !validMarkingIds.has(agv.currentStepDest.id)) {
        agv.currentStepDest = null;
      }
      if (Array.isArray(agv.pendingDeliveredClones) && agv.pendingDeliveredClones.length) {
        agv.pendingDeliveredClones = agv.pendingDeliveredClones.filter(
          e => !e?.rootContainerId || validPartIds.has(e.rootContainerId)
        );
      }
      agv._waitClearBackoff = 0.75;
      agv._detourBackoffSec = 0;
      agv._detourBackoffUntil = 0;
      agv._detourProgressAnchorM = null;
      if (agv.flowState === 'WAIT_CLEAR_ENTRY') {
        agv.waitTimer = Math.min(agv.waitTimer || 0.75, 0.75);
      }
    }
    const levelIds = new Set((factory.levels || [{ id: 'lv-1' }]).map(l => l.id));
    for (const lvId of levelIds) {
      this.pathfindersByLevel.set(lvId, new Pathfinder5S(factory, lvId));
    }
    this._buildElevatorsFromFactory(factory);
    this.chains = extractVehicleFlowChains(factory.vehicleRouting);
    this._buildChainTriggerIndex(this.chains);
  }

  _buildChainTriggerIndex(chains) {
    const byPartId = new Map();
    const byPrefix = new Map();
    const wildcardFallback = [];
    const wildcardSet = new Set();

    for (const ch of chains || []) {
      const trig = ch?.trigger;
      if (!trig) continue;
      if (trig.partId) {
        let arr = byPartId.get(trig.partId);
        if (!arr) {
          arr = [];
          byPartId.set(trig.partId, arr);
        }
        if (!arr.includes(ch)) arr.push(ch);
      }
      const patterns = splitLabelList(trig.targetPattern);
      for (const rawPat of patterns) {
        const pat = normalizeLabelKey(rawPat);
        if (!pat) continue;
        if (pat === '*' || pat === 'ALL' || pat === 'ANY') {
          if (!wildcardSet.has(ch)) {
            wildcardSet.add(ch);
            wildcardFallback.push(ch);
          }
          continue;
        }
        let litPrefix = pat;
        if (pat.length >= 2 && (pat.endsWith('X') || pat.endsWith('*'))) {
          litPrefix = pat.slice(0, -1);
        }
        if (litPrefix.includes('*')) {
          litPrefix = litPrefix.slice(0, litPrefix.indexOf('*'));
        }
        if (litPrefix.length < 2) {
          if (!wildcardSet.has(ch)) {
            wildcardSet.add(ch);
            wildcardFallback.push(ch);
          }
        } else {
          const pfx2 = litPrefix.slice(0, 2);
          let arr = byPrefix.get(pfx2);
          if (!arr) {
            arr = [];
            byPrefix.set(pfx2, arr);
          }
          if (!arr.includes(ch)) arr.push(ch);
        }
      }
    }

    this._indexedChainsRef = chains;
    this._chainsByPartId = byPartId;
    this._chainsByPrefix = byPrefix;
    this._wildcardFallbackChains = wildcardFallback;
  }

  _isContainerTriggered(cid, cnt, lbl, containersMap) {
    if (!cnt || cnt.carriedByAgvId || cnt.carriedByOpId || cnt.movedAway || cnt.parentContainerId) return false;
    if (this._indexedChainsRef !== this.chains) {
      this._buildChainTriggerIndex(this.chains || []);
    }
    const byId = this._chainsByPartId.get(cid);
    if (byId) {
      for (let i = 0; i < byId.length; i++) {
        const ch = byId[i];
        if ((ch.trigger.partId === cid || matchesFlowLabelPattern(ch.trigger.targetPattern, lbl)) &&
            this._matchesTriggerCondition(cnt, ch.trigger, containersMap)) {
          return true;
        }
      }
    }
    const normLbl = normalizeLabelKey(lbl);
    if (normLbl.length >= 2) {
      const byPfx = this._chainsByPrefix.get(normLbl.slice(0, 2));
      if (byPfx) {
        for (let i = 0; i < byPfx.length; i++) {
          const ch = byPfx[i];
          if ((ch.trigger.partId === cid || matchesFlowLabelPattern(ch.trigger.targetPattern, lbl)) &&
              this._matchesTriggerCondition(cnt, ch.trigger, containersMap)) {
            return true;
          }
        }
      }
    }
    const fb = this._wildcardFallbackChains;
    for (let i = 0; i < fb.length; i++) {
      const ch = fb[i];
      if ((ch.trigger.partId === cid || matchesFlowLabelPattern(ch.trigger.targetPattern, lbl)) &&
          this._matchesTriggerCondition(cnt, ch.trigger, containersMap)) {
        return true;
      }
    }
    return false;
  }

  getPathfinder(levelId = 'lv-1') {
    if (!this.pathfindersByLevel.has(levelId)) return null;
    return this.pathfindersByLevel.get(levelId);
  }

  _getContainerFlowLabel(cnt) {
    return String(cnt.part.flowLabel || cnt.part.stationCode || cnt.part.testCode || cnt.part.code || '').trim();
  }

  _matchesTriggerCondition(cnt, trigNode, containersMap) {
    if (!cnt || cnt.carriedByAgvId || cnt.carriedByOpId || cnt.movedAway || cnt.parentContainerId) return false;
    const eff = getContainerEffectiveCount(cnt, containersMap);
    const cond = trigNode.condition || 'full';
    if (cond === 'full') return eff.totalStored >= Math.max(1, Number(cnt.capacity || 1));
    if (cond === 'threshold') return eff.totalStored >= Math.max(1, Number(trigNode.thresholdCount || 1));
    if (cond === 'empty') return eff.totalStored <= 0;
    return eff.totalStored > 0;
  }

  _vehicleMatchesRule(agv, chainOrTrig) {
    const allowedIds = chainOrTrig?.allowedVehPartIds;
    if (allowedIds && allowedIds.size > 0 && allowedIds.has(agv.part.id)) return true;

    const trigNode = chainOrTrig?.trigger || chainOrTrig;
    const vPat = String(chainOrTrig?.allowedVehLabels ?? trigNode?.vehLabels ?? '').trim();
    if (!vPat) {
      // Nếu đồ thị có gắn khối Xe riêng nhưng khối Pallet này chưa nối với Xe nào -> chờ người dùng nối dây hoặc điền nhãn
      return !(allowedIds === undefined ? false : Boolean(chainOrTrig?.actors?.length === 0));
    }
    if (normalizeLabelKey(vPat) === 'VX' || normalizeLabelKey(vPat) === 'ALL' || vPat === '*') return true;
    const vLbl = String(agv.part.flowLabel || agv.part.code || '').trim();
    return matchesFlowLabelPattern(vPat, vLbl);
  }

  _getDynAvoidOps(operators, levelId, excludeOpId = null) {
    const pts = [];
    for (const op of operators || []) {
      if ((op.currentLevelId || op.part?.levelId || 'lv-1') !== levelId) continue;
      if (excludeOpId && op.part.id === excludeOpId) continue;
      pts.push({ x: op.curPos.x, z: op.curPos.z, radiusM: 1.38, isHuman: true });
    }
    return pts;
  }

  /**
   * Thu thập tọa độ sống (curWorldPosM) của toàn bộ Pallet đang nằm trên sàn (kể cả Pallet cũ đã tập kết tại C
   * hoặc Pallet bên cạnh trên chuyền) làm vật cản OBB thực tế để xe TUYỆT ĐỐI KHÔNG đi đè xuyên qua Pallet cũ!
   */
  _getLivePalletObstacles(containersMap, levelId, baseY = 0, excludeIds = null) {
    const obs = [];
    const srcMap = this._allContainersRef || containersMap;
    const coveredCellCenters = [];
    if (srcMap) {
      for (const [cid, cnt] of srcMap.entries()) {
        if (!cnt) continue;
        const aid = String(cnt.part?.assetId || '');
        const isFloorPod = isPalletLikePart(cnt.part) || aid === 'STR_AGV_RACK_01' || Boolean(cnt.part?.flowLabel && (aid.startsWith('STN_') || aid.startsWith('STR_')));
        if (!isFloorPod) continue;
        if (this._getCntLevelId(cnt) !== levelId) continue;
        if (cnt.carriedByAgvId || cnt.carriedByOpId || cnt.parentContainerId) continue;
        if (excludeIds && (excludeIds === cid || (excludeIds instanceof Set && excludeIds.has(cid)))) continue;
        const pos = cnt.curWorldPosM || cnt.homePosM;
        if (!pos) continue;
        // Chỉ tính các Pallet nằm dưới sàn (hoặc tầng 1 bãi tập kết); Pallet tầng 2 có cùng (x,z) với tầng 1
        if ((pos.y - baseY) > 0.48) continue;
        const rotY = cnt.curRotY ?? cnt.homeRotY ?? -(((cnt.part.rotDeg || 0) * Math.PI) / 180);
        coveredCellCenters.push({ x: pos.x, z: pos.z });
        obs.push({
          isPallet: true,
          id: cid,
          x: pos.x,
          z: pos.z,
          part: {
            ...cnt.part,
            x: pos.x * 1000,
            y: pos.z * 1000,
            rotDeg: -(rotY * 180) / Math.PI
          },
          inflateM: 0.45,
          radiusM: Math.max(cnt.part.l || 1000, cnt.part.w || 800) * 0.0005 + 0.42
        });
      }
    }
    // Bao phủ cả các chồng Pallet bản sao đã hạ tại Zone 5S trong chế độ unload_reset
    for (const [zId, grid] of this.zoneStacks.entries()) {
      if (grid.levelId && grid.levelId !== levelId) continue;
      for (const cell of grid.cells || []) {
        if (Math.abs((cell.baseY || 0) - baseY) > 0.5) continue;
        if (!cell.tiers?.some(t => t.placed)) continue;
        if (coveredCellCenters.some(p => Math.hypot(p.x - cell.x, p.z - cell.z) < 0.25)) continue;
        const vid = `zstack_${zId}_${cell.idx}`;
        if (excludeIds && (excludeIds === vid || (excludeIds instanceof Set && excludeIds.has(vid)))) continue;
        obs.push({
          isPallet: true,
          id: vid,
          x: cell.x,
          z: cell.z,
          part: {
            id: vid,
            x: cell.x * 1000,
            y: cell.z * 1000,
            l: (cell.spanX || 1.2) * 1000,
            w: (cell.spanZ || 1.0) * 1000,
            rotDeg: 0
          },
          inflateM: 0.45,
          radiusM: Math.max(cell.spanX || 1.2, cell.spanZ || 1.0) * 0.5 + 0.42
        });
      }
    }
    return obs;
  }

  _checkSafetyClearance(agv, nextPosM, moveDirX, moveDirZ, agvs, operators, docking = false, pf = null, excludeTargetPartId = null, livePalletObs = null) {
    const lvId = this._getAgvLevelId(agv);
    const vehHalfW = Math.min(agv.part.l || 900, agv.part.w || 900) * 0.0005;
    const vehHalfL = Math.max(agv.part.l || 900, agv.part.w || 900) * 0.0005;
    const vehRad = Math.max(0.36, vehHalfW * 0.85);
    const minSafeOp = Math.max(0.88, vehHalfW + 0.40);

    // 1. Va chạm vật cản tĩnh (Tường, vùng cấm PCCC / Nguy hiểm, Máy móc, Băng tải, Cột) — áp dụng cả chạy Tự động lẫn Tuyến vẽ tay!
    if (pf && !docking) {
      const curHit = pf.isFootprintBlocked(agv.curPosM.x, agv.curPosM.z, vehRad, excludeTargetPartId);
      const nextHit = pf.isFootprintBlocked(nextPosM.x, nextPosM.z, vehRad, excludeTargetPartId);
      if (nextHit.blocked && !curHit.blocked) {
        return { blocked: true, reason: nextHit.reason || 'obstacle' };
      }
    }

    // 1b. Va chạm với các Pallet cũ / Pallet khác đang nằm trên sàn (tuyệt đối không chạy đè lên Pallet!)
    if (!docking && Array.isArray(livePalletObs) && livePalletObs.length) {
      const palClearM = Math.min(0.23, vehRad * 0.48);
      for (const po of livePalletObs) {
        if (excludeTargetPartId && po.id === excludeTargetPartId) continue;
        if (!po.part) continue;
        const curIn = pointInRotatedPart(agv.curPosM.x, agv.curPosM.z, po.part, palClearM);
        const nextIn = pointInRotatedPart(nextPosM.x, nextPosM.z, po.part, palClearM);
        if (nextIn && !curIn) {
          return { blocked: true, reason: 'obstacle', partId: po.id };
        }
      }
    }

    // 2. An toàn tuyệt đối với Công nhân (OP)
    for (const op of operators || []) {
      if ((op.currentLevelId || op.part?.levelId || 'lv-1') !== lvId) continue;
      if (agv.pusherOpId && op.part.id === agv.pusherOpId) continue;
      const dxNow = op.curPos.x - agv.curPosM.x;
      const dzNow = op.curPos.z - agv.curPosM.z;
      const dNow = Math.hypot(dxNow, dzNow);
      const dNext = Math.hypot(op.curPos.x - nextPosM.x, op.curPos.z - nextPosM.z);
      if (docking) {
        const relX = op.curPos.x - nextPosM.x;
        const relZ = op.curPos.z - nextPosM.z;
        const along = relX * moveDirX + relZ * moveDirZ;
        const lateral = Math.abs(relX * moveDirZ - relZ * moveDirX);
        const inCorridor = along > 0 && along < 0.9 && lateral < vehHalfW + 0.14;
        if ((dNext < 0.62 || inCorridor) && dNext <= dNow + 0.01) {
          return { blocked: true, reason: 'op', blocker: op };
        }
        continue;
      }
      const fwdDot = dNow > 0.01 ? (dxNow * moveDirX + dzNow * moveDirZ) / dNow : 1;
      const latOp = Math.abs(dxNow * moveDirZ - dzNow * moveDirX);
      if ((dNext < minSafeOp || (dNow < minSafeOp + 0.36 && fwdDot > 0.45 && latOp < vehHalfW + 0.34)) && dNext <= dNow + 0.01) {
        return { blocked: true, reason: 'op', blocker: op };
      }
    }

    // 3. Va chạm OBB 2D & nhường đường giữa các Xe AGV / Xe nâng (tuyệt đối KHÔNG đi xuyên qua nhau, KHÔNG khóa chết khi tránh nhau!)
    if (!docking) {
      const rightX = -moveDirZ;
      const rightZ = moveDirX;
      const bodyHalfL = Math.min(0.86, Math.max(0.42, vehHalfL * 0.78));
      const bodyHalfW = Math.min(0.56, Math.max(0.32, vehHalfW * 0.92));
      for (const other of agvs || []) {
        if (other === agv || this._getAgvLevelId(other) !== lvId) continue;
        if (other.flowState === 'ELEV_RIDE') continue;
        const oRawW = Math.min(other.part.l || 900, other.part.w || 900) * 0.0005;
        const oRawL = Math.max(other.part.l || 900, other.part.w || 900) * 0.0005;
        const oHalfW = Math.min(0.56, Math.max(0.32, oRawW * 0.92));
        const oHalfL = Math.min(0.86, Math.max(0.42, oRawL * 0.78));
        const oYaw = Number(other.yawRad || 0);
        const oFwdX = Math.sin(oYaw);
        const oFwdZ = Math.cos(oYaw);
        const oRightX = -oFwdZ;
        const oRightZ = oFwdX;

        const oExtAlong = Math.abs(oFwdX * moveDirX + oFwdZ * moveDirZ) * oHalfL +
          Math.abs(oRightX * moveDirX + oRightZ * moveDirZ) * oHalfW;
        const oExtLat = Math.abs(oFwdX * rightX + oFwdZ * rightZ) * oHalfL +
          Math.abs(oRightX * rightX + oRightZ * rightZ) * oHalfW;

        const dxNow = other.curPosM.x - agv.curPosM.x;
        const dzNow = other.curPosM.z - agv.curPosM.z;
        const dNow = Math.hypot(dxNow, dzNow);
        const dxNext = other.curPosM.x - nextPosM.x;
        const dzNext = other.curPosM.z - nextPosM.z;
        const dNext = Math.hypot(dxNext, dzNext);

        const alongNext = dxNext * moveDirX + dzNext * moveDirZ;
        const latNext = Math.abs(dxNext * rightX + dzNext * rightZ);

        const minAlong = Math.max(0.85, bodyHalfL + oExtAlong + 0.08);
        const minLat = Math.max(0.50, bodyHalfW + oExtLat + 0.06);

        // Dừng cứng vật lý nếu thân xe sắp chạm khung xe kia trên cùng làn (bất kể ưu tiên -> 0% xuyên thân xe!)
        if (latNext < minLat && alongNext > -bodyHalfL * 0.35 && alongNext < minAlong && dNext < dNow - 1e-4) {
          return { blocked: true, reason: 'vehicle', blocker: other };
        }
        // Nhường đường có ưu tiên khi 2 xe tiến vào cùng hành lang phía trước
        if (latNext < minLat + 0.16 && alongNext > 0 && alongNext < minAlong + 0.45 && dNext < dNow - 1e-4) {
          let waiterYieldsToExiting = false;
          if (other.flowState === 'ELEV_WAIT_CABIN') {
            if (agv.flowState === 'ELEV_ALIGHT') {
              waiterYieldsToExiting = true;
            } else {
              const oAp = other.elevRide?.entryApronM;
              if (oAp && Math.hypot(agv.curPosM.x - oAp.x, agv.curPosM.z - oAp.z) < 2.2) {
                waiterYieldsToExiting = true;
              } else {
                for (const ev of this.elevators.values()) {
                  if (Math.hypot(agv.curPosM.x - ev.centerXZ.x, agv.curPosM.z - ev.centerXZ.z) < ev.halfW + 2.2) {
                    waiterYieldsToExiting = true;
                    break;
                  }
                }
              }
            }
          }
          const otherPriority = !waiterYieldsToExiting && (
            (other.carryingCargo && !agv.carryingCargo) ||
            ((Boolean(other.carryingCargo) === Boolean(agv.carryingCargo)) && String(other.part.id) < String(agv.part.id))
          );
          if (otherPriority) {
            return { blocked: true, reason: 'vehicle', blocker: other };
          }
        }
      }
    }
    return { blocked: false };
  }

  _measureCargoHeightM(cnt, containersMap) {
    if (!cnt) return 0.40;
    const rootH = Math.max(0.14, (cnt.part.h || 150) * 0.001);
    const eff = getContainerEffectiveCount(cnt, containersMap);
    const rootBaseY = cnt.curWorldPosM?.y ?? cnt.homePosM?.y ?? 0;

    if (eff.descendantIds.length > 0) {
      let maxTop = rootH;
      for (const cid of eff.descendantIds) {
        const ch = containersMap.get(cid);
        if (!ch) continue;
        const chY = ch.curWorldPosM?.y ?? ch.homePosM?.y ?? rootH;
        const relY = Math.max(rootH * 0.85, chY - rootBaseY);
        const chH = Math.max(0.14, (ch.part.h || 280) * 0.001);
        maxTop = Math.max(maxTop, relY + chH);
      }
      return maxTop + 0.015;
    }

    // Pallet phẳng mang trực tiếp các kiện thành phẩm (không qua thùng con) cần cộng chiều cao lớp hàng để tầng 2 không đè xuyên hàng tầng 1
    if (isPalletLikePart(cnt.part) && rootH < 0.32 && cnt.storedCount > 0) {
      return rootH + 0.24;
    }
    return rootH + 0.015;
  }

  _ensureZoneGrid(fm, samplePart, baseY) {
    const fmLvId = fm.levelId || 'lv-1';
    const geomKey = `${fmLvId},${Math.round((baseY || 0) * 1000)},${fm.x},${fm.y},${fm.w},${fm.d}`;
    const existing = this.zoneStacks.get(fm.id);
    if (existing && existing.geomKey === geomKey) return existing;

    const itemL = Math.max(0.60, (samplePart?.l || 1200) * 0.001);
    const itemW = Math.max(0.50, (samplePart?.w || 1000) * 0.001);
    const zoneW = Math.max(0.8, fm.w * 0.001);
    const zoneD = Math.max(0.8, fm.d * 0.001);
    const GAP = 0.08; // Khe hở 8cm giữa các chồng Pallet để tuyệt đối không bao giờ chạm hay đè chéo nhau

    const calcFit = (sx, sz, rotY) => {
      const cols = Math.max(1, Math.floor((zoneW + 0.14) / (sx + GAP)));
      const rows = Math.max(1, Math.floor((zoneD + 0.14) / (sz + GAP)));
      return { cols, rows, count: cols * rows, spanX: sx, spanZ: sz, rotY };
    };
    const fit0 = calcFit(itemL, itemW, 0);
    const fit90 = calcFit(itemW, itemL, Math.PI * 0.5);
    const best = fit90.count > fit0.count ? fit90 : fit0;

    const totalGridW = best.cols * best.spanX + (best.cols - 1) * GAP;
    const totalGridD = best.rows * best.spanZ + (best.rows - 1) * GAP;
    const centerZoneX = (fm.x + fm.w * 0.5) * 0.001;
    const centerZoneZ = (fm.y + fm.d * 0.5) * 0.001;
    const startX = centerZoneX - totalGridW * 0.5 + best.spanX * 0.5;
    const startZ = centerZoneZ - totalGridD * 0.5 + best.spanZ * 0.5;

    const cells = [];
    for (let r = 0; r < best.rows; r++) {
      for (let c = 0; c < best.cols; c++) {
        cells.push({
          idx: cells.length,
          col: c,
          row: r,
          x: startX + c * (best.spanX + GAP),
          z: startZ + r * (best.spanZ + GAP),
          baseY,
          rotY: best.rotY,
          spanX: best.spanX,
          spanZ: best.spanZ,
          tiers: [] // tối đa 2 phần tử: [tier0, tier1]
        });
      }
    }

    const grid = { geomKey, levelId: fmLvId, cols: best.cols, rows: best.rows, cells };
    this.zoneStacks.set(fm.id, grid);
    return grid;
  }

  _reserveZoneStagingSlot(fm, agv, cargo, containersMap) {
    const rootCnt = cargo?.rootContainerId ? containersMap.get(cargo.rootContainerId) : null;
    const grid = this._ensureZoneGrid(fm, rootCnt?.part, agv.baseY);

    // Nếu xe này đã giữ chỗ sẵn 1 slot trên ô fm thì trả về luôn
    for (const cell of grid.cells) {
      for (let t = 0; t < cell.tiers.length; t++) {
        const te = cell.tiers[t];
        if (!te.placed && te.agvId === agv.part.id) {
          return te.slotDescriptor;
        }
      }
    }

    const prof = getVehicleLiftProfile(agv.part);
    const isStackablePallet = rootCnt ? isPalletLikePart(rootCnt.part) : true;
    // Chỉ xe nâng có càng & khung nâng (fork_mast) mới xếp chồng tối đa 2 tầng; xe thấp / OP đa năng / AGV chui gầm bàn kệ chỉ đặt 1 tầng!
    const allowedMaxTiers = (prof.maxStackTiers >= 2 && isStackablePallet) ? 2 : 1;
    const cargoH = this._measureCargoHeightM(rootCnt, containersMap);

    const fDist = cargo?.forkDistM || 0;
    const yawOff = cargo?.liftYawOffset || 0;
    const lvId = fm.levelId || this._getAgvLevelId(agv);
    const pf = this.getPathfinder(lvId);
    const livePalObs = this._getLivePalletObstacles(containersMap, lvId, agv.baseY);

    const evaluateCandidateCells = (candCells, targetTierIdx, checkReachable = true) => {
      const scored = [];
      for (let ci = 0; ci < candCells.length; ci++) {
        const cell = candCells[ci];
        const cellDropY = targetTierIdx === 1 ? cell.tiers[0].topY : agv.baseY;
        const baseT1Id = targetTierIdx === 1 ? (cell.tiers[0]?.containerId || null) : null;
        const baseZId = targetTierIdx === 1 ? `zstack_${fm.id}_${cell.idx}` : null;
        const yawCands = fDist > 0.05
          ? [
              { yaw: cell.rotY - yawOff, palRot: cell.rotY },
              { yaw: cell.rotY + Math.PI - yawOff, palRot: cell.rotY + Math.PI },
              { yaw: cell.rotY + Math.PI * 0.5 - yawOff, palRot: cell.rotY + Math.PI * 0.5 },
              { yaw: cell.rotY - Math.PI * 0.5 - yawOff, palRot: cell.rotY - Math.PI * 0.5 }
            ]
          : [
              { yaw: 0, palRot: cell.rotY },
              { yaw: Math.PI * 0.5, palRot: cell.rotY },
              { yaw: Math.PI, palRot: cell.rotY },
              { yaw: -Math.PI * 0.5, palRot: cell.rotY }
            ];
        for (let k = 0; k < yawCands.length; k++) {
          const yc = yawCands[k];
          const stopX = cell.x - Math.sin(yc.yaw) * fDist;
          const stopZ = cell.z - Math.cos(yc.yaw) * fDist;
          const backX = stopX - Math.sin(yc.yaw) * (fDist > 0.05 ? 0.85 : 0);
          const backZ = stopZ - Math.cos(yc.yaw) * (fDist > 0.05 ? 0.85 : 0);
          const midX = (stopX + backX) * 0.5;
          const midZ = (stopZ + backZ) * 0.5;
          // Kiểm tra cả điểm đứng hạ càng lẫn đoạn lùi rút càng 0.85m KHÔNG BAO GIỜ chạm vào Pallet cũ nào (biên an toàn >= 0.52m > A* 0.45m)!
          const overlapsOldCell = grid.cells.some(oc =>
            oc !== cell &&
            oc.tiers.length > 0 &&
            (
              (Math.abs(stopX - oc.x) < (oc.spanX * 0.5 + 0.52) && Math.abs(stopZ - oc.z) < (oc.spanZ * 0.5 + 0.52)) ||
              (Math.abs(midX - oc.x) < (oc.spanX * 0.5 + 0.48) && Math.abs(midZ - oc.z) < (oc.spanZ * 0.5 + 0.48)) ||
              (Math.abs(backX - oc.x) < (oc.spanX * 0.5 + 0.48) && Math.abs(backZ - oc.z) < (oc.spanZ * 0.5 + 0.48))
            )
          );
          const overlapsLivePal = livePalObs.some(po =>
            po.id !== baseT1Id && po.id !== baseZId && po.part && (
              pointInRotatedPart(stopX, stopZ, po.part, 0.48) ||
              pointInRotatedPart(midX, midZ, po.part, 0.46) ||
              pointInRotatedPart(backX, backZ, po.part, 0.46)
            )
          );
          const hitsObstacle = pf
            ? (pf.isFootprintBlocked(stopX, stopZ, 0.38).blocked || pf.isFootprintBlocked(backX, backZ, 0.36).blocked)
            : false;
          const alignPen = k >= 2 && fDist > 0.05 ? 4.0 : 0;
          // Ưu tiên Back-to-Front (ci nhỏ được cộng điểm lợi thế nhẹ 0.9m/bậc) NHƯNG tuyệt đối né các ô bị Pallet cũ chắn lối rút càng (+800)!
          const pen = ((overlapsOldCell || overlapsLivePal) ? 800 : 0) + (hitsObstacle ? 1200 : 0) + alignPen + ci * 0.9;
          const d = Math.hypot(stopX - agv.curPosM.x, stopZ - agv.curPosM.z) * 0.15 + pen;
          scored.push({
            score: d,
            baseT1Id,
            cell,
            tierIdx: targetTierIdx,
            dropY: cellDropY,
            pose: {
              vehStopPosM: { x: stopX, y: agv.baseY, z: stopZ },
              dropYawRad: yc.yaw,
              slotRotY: yc.palRot
            }
          });
        }
      }
      if (!scored.length) return null;
      scored.sort((a, b) => a.score - b.score);
      if (!checkReachable || !pf) return scored[0];
      const testedCells = new Set();
      for (const cand of scored) {
        if (cand.score >= 700) break;
        const cKey = `${cand.cell.idx}_${Math.round(cand.pose.dropYawRad * 100)}`;
        if (testedCells.has(cKey)) continue;
        testedCells.add(cKey);
        const baseZStackId = targetTierIdx === 1 ? `zstack_${fm.id}_${cand.cell.idx}` : null;
        const exclSet = new Set([fm.id, cand.baseT1Id, baseZStackId].filter(Boolean));
        const stepPalObs = livePalObs.filter(po => !exclSet.has(po.id));
        const path = pf.findPath(agv.curPosM, cand.pose.vehStopPosM, agv.baseY, stepPalObs);
        if (!path || path.found) return cand;
      }
      return null;
    };

    // Ưu tiên lấp mặt sàn Tầng 1 theo nguyên tắc kho thực tế TỪ TRONG RA NGOÀI (Back-to-Front: ô xa hướng xe đi tới lấp trước)
    // để các Pallet đặt ở chuyến trước KHÔNG BAO GIỜ nằm chắn ngay cửa vào của các chuyến sau!
    let picked = null;
    const emptyCells = grid.cells.filter(c => c.tiers.length === 0);
    if (emptyCells.length > 0) {
      emptyCells.sort((a, b) => {
        const da = Math.hypot(a.x - agv.curPosM.x, a.z - agv.curPosM.z);
        const db = Math.hypot(b.x - agv.curPosM.x, b.z - agv.curPosM.z);
        return db - da;
      });
      picked = evaluateCandidateCells(emptyCells, 0);
    }

    // Khi Tầng 1 đã kín và xe là Xe nâng (allowedMaxTiers === 2) -> xếp chồng ngay ngắn lên Tầng 2 (tối đa 2 chồng, từ trong ra ngoài!)
    if (!picked && allowedMaxTiers >= 2) {
      const tier1Cells = grid.cells.filter(c => c.tiers.length === 1 && c.tiers[0].placed && c.tiers[0].stackableTop);
      if (tier1Cells.length > 0) {
        tier1Cells.sort((a, b) => {
          const da = Math.hypot(a.x - agv.curPosM.x, a.z - agv.curPosM.z);
          const db = Math.hypot(b.x - agv.curPosM.x, b.z - agv.curPosM.z);
          return db - da;
        });
        picked = evaluateCandidateCells(tier1Cells, 1);
      }
    }

    if (!picked) return null; // Đã đạt trần 2 tầng của toàn bộ ô vạch 5S này!
    const chosenCell = picked.cell;
    const tierIdx = picked.tierIdx;
    const dropY = picked.dropY;
    const bestPose = picked.pose;

    const tierEntry = {
      agvId: agv.part.id,
      containerId: cargo?.rootContainerId || null,
      tierIdx,
      dropY,
      heightM: cargoH,
      topY: dropY + cargoH,
      placed: false,
      stackableTop: isStackablePallet,
      slotDescriptor: null
    };
    const desc = {
      zoneId: fm.id,
      cellIdx: chosenCell.idx,
      tierIdx,
      slotX: chosenCell.x,
      slotZ: chosenCell.z,
      dropY,
      slotRotY: bestPose.slotRotY,
      vehStopPosM: bestPose.vehStopPosM,
      dropYawRad: bestPose.dropYawRad,
      tierEntry
    };
    tierEntry.slotDescriptor = desc;
    chosenCell.tiers.push(tierEntry);
    return desc;
  }

  _findElevatorHop(fromLevelId, targetLevelId, preferPartId = null, preferPattern = '', refPosM = null) {
    if (!fromLevelId || !targetLevelId || fromLevelId === targetLevelId || !this.elevators.size) return null;
    const allElevs = Array.from(this.elevators.values()).filter(ev => ev.fromLevelId && ev.toLevelId && ev.fromLevelId !== ev.toLevelId);
    if (!allElevs.length) return null;

    const matchesPref = (ev) => {
      if (preferPartId && ev.id === preferPartId) return true;
      if (preferPattern && matchesFlowLabelPattern(preferPattern, ev.label)) return true;
      return !preferPartId && !preferPattern;
    };

    const scoreElev = (ev) => {
      const d = refPosM ? Math.hypot(ev.centerXZ.x - refPosM.x, ev.centerXZ.z - refPosM.z) : 0;
      const qPen = (ev.queue?.length || 0) * 3.5 + (ev.occupantAgvId ? 2.5 : 0);
      const prefBonus = matchesPref(ev) ? 0 : 25.0;
      return d + qPen + prefBonus;
    };

    // 1. Kết nối trực tiếp 1 chặng trong cùng giếng thang đa tầng (VD: Tầng 1 ⇅ Tầng 2..4 hoặc Tầng 2 ⇅ Tầng 4)
    const direct = allElevs.filter(ev =>
      Array.isArray(ev.servedLevelIds)
        ? (ev.servedLevelIds.includes(fromLevelId) && ev.servedLevelIds.includes(targetLevelId))
        : ((ev.lowerLevelId === fromLevelId && ev.upperLevelId === targetLevelId) ||
           (ev.upperLevelId === fromLevelId && ev.lowerLevelId === targetLevelId))
    );
    if (direct.length) {
      direct.sort((a, b) => scoreElev(a) - scoreElev(b));
      return { elevator: direct[0], nextLevelId: targetLevelId, totalHops: 1 };
    }

    // 2. BFS đa tầng chuyển tiếp qua nhiều giếng thang (VD: E1 phục vụ T1..T2, E2 phục vụ T2..T4)
    const visited = new Set([fromLevelId]);
    const bfs = [{ lvId: fromLevelId, firstElev: null, firstNextLv: null, hops: 0 }];
    while (bfs.length) {
      const cur = bfs.shift();
      const outgoing = allElevs
        .filter(ev => Array.isArray(ev.servedLevelIds) ? ev.servedLevelIds.includes(cur.lvId) : (ev.lowerLevelId === cur.lvId || ev.upperLevelId === cur.lvId))
        .sort((a, b) => scoreElev(a) - scoreElev(b));
      for (const ev of outgoing) {
        const served = ev.servedLevelIds?.length ? ev.servedLevelIds : [ev.lowerLevelId, ev.upperLevelId];
        for (const nxtLv of served) {
          if (!nxtLv || nxtLv === cur.lvId || visited.has(nxtLv)) continue;
          visited.add(nxtLv);
          const firstElev = cur.firstElev || ev;
          const firstNextLv = cur.firstNextLv || nxtLv;
          if (nxtLv === targetLevelId) {
            return { elevator: firstElev, nextLevelId: firstNextLv, totalHops: cur.hops + 1 };
          }
          bfs.push({ lvId: nxtLv, firstElev, firstNextLv, hops: cur.hops + 1 });
        }
      }
    }
    return null;
  }

  _pickElevatorPortalApron(elev, levelId, yM, refPosM = null, dynAvoid = [], preferSide = 0, opts = null) {
    const pf = this.getPathfinder(levelId);
    const apronDistM = elev.halfW + 0.90;
    const sides = preferSide === 1 ? [1, -1] : (preferSide === -1 ? [-1, 1] : [1, -1]);
    const forExit = Boolean(opts?.forExit);
    const pathAvoid = Array.isArray(opts?.pathAvoid) ? opts.pathAvoid : dynAvoid;

    const evalSides = (avoidPts) => {
      let best = null;
      let bestScore = Infinity;
      for (const side of sides) {
        const posM = {
          x: elev.centerXZ.x + elev.axisZ.x * side * apronDistM,
          y: yM,
          z: elev.centerXZ.z + elev.axisZ.z * side * apronDistM
        };
        const blocked = pf ? pf.isBlockedAt(posM.x, posM.z, 0.36, elev.id) : false;
        if (blocked) continue;
        const dynCrowded = (pf && dynAvoid?.length) ? pf._isDynamicBlocked(posM.x, posM.z, dynAvoid) : false;
        const path = (pf && refPosM)
          ? (forExit ? pf.findPath(posM, refPosM, yM, avoidPts) : pf.findPath(refPosM, posM, yM, avoidPts))
          : null;
        if (pf && refPosM && path && !path.found) continue;
        const baseCost = path
          ? path.cost
          : (refPosM ? Math.hypot(posM.x - refPosM.x, posM.z - refPosM.z) : 0);
        const sideBias = (preferSide !== 0 && side === preferSide) ? -0.35 : 0;
        const crowdPen = dynCrowded ? (path ? 3.5 : 8.0) : 0;
        const score = baseCost + sideBias + crowdPen;
        if (score < bestScore) {
          bestScore = score;
          best = { side, posM, path, cost: baseCost };
        }
      }
      return best;
    };

    let best = evalSides(pathAvoid);
    if (!best && pf && refPosM && pathAvoid?.length) {
      // Dự phòng liên thông hình học tĩnh: vẫn loại bỏ hốc cụt sau lưng thang máy ngay cả khi có vật cản tạm thời trên lối đi
      best = evalSides([]);
    }

    if (!best) {
      let fallbackSide = preferSide || 1;
      if (pf) {
        for (const side of sides) {
          const tx = elev.centerXZ.x + elev.axisZ.x * side * apronDistM;
          const tz = elev.centerXZ.z + elev.axisZ.z * side * apronDistM;
          if (!pf.isBlockedAt(tx, tz, 0.36, elev.id)) {
            fallbackSide = side;
            break;
          }
        }
      }
      const posM = {
        x: elev.centerXZ.x + elev.axisZ.x * fallbackSide * apronDistM,
        y: yM,
        z: elev.centerXZ.z + elev.axisZ.z * fallbackSide * apronDistM
      };
      const unreachablePath = (pf && refPosM)
        ? { ptsWorldM: [{ x: refPosM.x, y: yM, z: refPosM.z }], lengthM: 0.1, cost: 9999, found: false }
        : null;
      return { side: fallbackSide, posM, path: unreachablePath, cost: refPosM ? Math.hypot(posM.x - refPosM.x, posM.z - refPosM.z) : 1.0 };
    }
    return best;
  }

  _resolveAlightTargetAnchor(agv, er, elev, factory, containersMap) {
    const destLvId = er?.toLevelId || this._getAgvLevelId(agv);
    const destY = er?.toY ?? this._getLevelElevationM(factory, destLvId);
    const excludeIds = new Set();

    if (er?.resumeKind === 'pickup') {
      const srcId = agv.mission?.sourceContainerId;
      const cnt = srcId ? containersMap?.get(srcId) : null;
      if (cnt) {
        const cntLv = this._getCntLevelId(cnt);
        if (cntLv === destLvId) {
          excludeIds.add(srcId);
          const cp = cnt.curWorldPosM || cnt.homePosM || cnt.worldCenter;
          if (cp) return { refPosM: { x: cp.x, y: destY, z: cp.z }, excludeIds };
        } else {
          const nh = this._findElevatorHop(destLvId, cntLv, null, '', elev.centerXZ);
          if (nh?.elevator) {
            return { refPosM: { x: nh.elevator.centerXZ.x, y: destY, z: nh.elevator.centerXZ.z }, excludeIds };
          }
        }
      }
    } else if (er?.resumeKind === 'return_home') {
      const homeLv = this._getAgvHomeLevelId(agv);
      if (homeLv === destLvId && agv.homePosM) {
        return { refPosM: { x: agv.homePosM.x, y: destY, z: agv.homePosM.z }, excludeIds };
      }
      const nh = this._findElevatorHop(destLvId, homeLv, null, '', elev.centerXZ);
      if (nh?.elevator) {
        return { refPosM: { x: nh.elevator.centerXZ.x, y: destY, z: nh.elevator.centerXZ.z }, excludeIds };
      }
    }

    const steps = agv.mission?.chain?.steps || [];
    const startIdx = er?.resumeKind === 'explicit_step'
      ? ((agv.mission?.stepIndex ?? 0) + 1)
      : (agv.mission?.stepIndex ?? 0);
    for (let si = startIdx; si < steps.length; si++) {
      const s = steps[si];
      if (!s || s.type === 'veh_elevator') continue;
      const pat = String(s.targetPattern || 'HOME').trim();
      const patKey = normalizeLabelKey(pat);
      if (!pat || patKey === 'HOME' || patKey === 'PARK') {
        if (this._getAgvHomeLevelId(agv) === destLvId && agv.homePosM) {
          return { refPosM: { x: agv.homePosM.x, y: destY, z: agv.homePosM.z }, excludeIds };
        }
        break;
      }

      let bestAnchor = null;
      let bestDist = Infinity;
      const considerPt = (px, pz, exId = null) => {
        const d = Math.hypot(px - elev.centerXZ.x, pz - elev.centerXZ.z);
        if (d < bestDist) {
          bestDist = d;
          bestAnchor = { x: px, y: destY, z: pz, exId };
        }
      };

      for (const m of factory?.floorMarkings || []) {
        if ((m.levelId || 'lv-1') !== destLvId) continue;
        const rawLbl = m.label || m.name || '';
        const parsedMark = parseLineZoneTag(rawLbl);
        const matched = matchesFlowLabelPattern(pat, rawLbl) ||
          (Boolean(parsedMark?.segmentNote) && matchesFlowLabelPattern(pat, parsedMark.segmentNote));
        if (matched) {
          considerPt((m.x + m.w * 0.5) * 0.001, (m.y + m.d * 0.5) * 0.001, m.id);
        }
      }
      if (!bestAnchor && containersMap) {
        for (const [cid, cnt] of containersMap.entries()) {
          if (this._getCntLevelId(cnt) !== destLvId || cnt.carriedByAgvId || cnt.carriedByOpId || cnt.movedAway) continue;
          const lbl = this._getContainerFlowLabel(cnt);
          if (lbl && matchesFlowLabelPattern(pat, lbl)) {
            const cp = cnt.curWorldPosM || cnt.homePosM || cnt.worldCenter;
            if (cp) considerPt(cp.x, cp.z, cid);
          }
        }
      }
      if (!bestAnchor) {
        for (const p of factory?.parts || []) {
          if ((p.levelId || 'lv-1') !== destLvId || isVehicleCapablePart(p) || isElevatorPart(p)) continue;
          if (p.flowLabel && matchesFlowLabelPattern(pat, p.flowLabel)) {
            considerPt(p.x * 0.001, p.y * 0.001, p.id);
          }
        }
      }
      if (bestAnchor) {
        if (bestAnchor.exId) excludeIds.add(bestAnchor.exId);
        return { refPosM: { x: bestAnchor.x, y: destY, z: bestAnchor.z }, excludeIds };
      }
      break;
    }

    if (this._getAgvHomeLevelId(agv) === destLvId && agv.homePosM) {
      return { refPosM: { x: agv.homePosM.x, y: destY, z: agv.homePosM.z }, excludeIds };
    }
    return { refPosM: null, excludeIds };
  }

  _nudgeWaiterClearOfPortal(agv, er, elev, pf, activeVeh, isExitingOrAlighting, dt) {
    if (!agv || !er || !elev || !activeVeh) return;
    const dActive = Math.hypot(activeVeh.curPosM.x - agv.curPosM.x, activeVeh.curPosM.z - agv.curPosM.z);
    const curLat = (agv.curPosM.x - elev.centerXZ.x) * elev.axisX.x + (agv.curPosM.z - elev.centerXZ.z) * elev.axisX.z;
    const dApron = Math.hypot(er.entryApronM.x - agv.curPosM.x, er.entryApronM.z - agv.curPosM.z);
    const actYielding = Boolean((activeVeh.yieldTimer || 0) > 0.25 || (activeVeh._detourBackoffUntil && activeVeh._detourBackoffUntil > 0));
    const needsClearance = isExitingOrAlighting
      ? (dActive < (actYielding ? 3.0 : 2.70) || (Math.abs(curLat) < 1.95 && dApron < 3.4))
      : ((Math.abs(curLat) < 1.25 && dApron < 2.6) || dActive < 1.75);
    if (!needsClearance) return;

    const actLat = (activeVeh.curPosM.x - elev.centerXZ.x) * elev.axisX.x + (activeVeh.curPosM.z - elev.centerXZ.z) * elev.axisX.z;
    const latDiffFromAct = curLat - actLat;
    const prefSign = Math.abs(latDiffFromAct) > 0.12
      ? Math.sign(latDiffFromAct)
      : (Math.abs(curLat) > 0.12 ? Math.sign(curLat) : (er.entrySide || 1));
    const nudgeM = 1.05 * dt;
    let nudged = false;
    if (Math.abs(curLat) < 2.35 || isExitingOrAlighting) {
      for (const sgn of [prefSign, -prefSign]) {
        if (sgn !== prefSign && Math.abs(curLat) >= 0.35 && !actYielding) break;
        const nx = agv.curPosM.x + elev.axisX.x * sgn * nudgeM;
        const nz = agv.curPosM.z + elev.axisX.z * sgn * nudgeM;
        if (!pf || !pf.isBlockedAt(nx, nz, 0.34, elev.id)) {
          agv.curPosM.x = nx;
          agv.curPosM.z = nz;
          nudged = true;
          break;
        }
      }
    }
    if (!nudged) {
      // Lùi trực tiếp khỏi xe đang thoát cửa thang hoặc lùi ra khỏi cửa thang
      const rx = agv.curPosM.x - activeVeh.curPosM.x;
      const rz = agv.curPosM.z - activeVeh.curPosM.z;
      const rLen = Math.hypot(rx, rz);
      if (rLen > 0.05) {
        const bx = agv.curPosM.x + (rx / rLen) * nudgeM;
        const bz = agv.curPosM.z + (rz / rLen) * nudgeM;
        if (!pf || !pf.isBlockedAt(bx, bz, 0.34, elev.id)) {
          agv.curPosM.x = bx;
          agv.curPosM.z = bz;
          nudged = true;
        }
      }
    }
    if (!nudged) {
      const bx = agv.curPosM.x + elev.axisZ.x * (er.entrySide || 1) * nudgeM;
      const bz = agv.curPosM.z + elev.axisZ.z * (er.entrySide || 1) * nudgeM;
      if (!pf || !pf.isBlockedAt(bx, bz, 0.34, elev.id)) {
        agv.curPosM.x = bx;
        agv.curPosM.z = bz;
      }
    }
  }

  _cleanupAgvFromElevators(agvId) {
    if (!agvId) return;
    const a = this._agvsById?.get(agvId);
    if (a) a.elevReadyToBoard = false;
    for (const elev of this.elevators.values()) {
      if (elev.occupantAgvId === agvId) elev.occupantAgvId = null;
      if (elev.queue.length) {
        elev.queue = elev.queue.filter(id => id !== agvId);
      }
    }
  }

  _snapAgvToCurrentLevelFloor(agv, factory, containersMap = null) {
    if (!agv) return;
    const lvId = this._getAgvLevelId(agv);
    const floorY = this._getLevelElevationM(factory, lvId);
    agv.baseY = floorY;
    if (agv.curPosM) agv.curPosM.y = floorY;
    agv.elevReadyToBoard = false;
    if (agv.carryingCargo?.isPhysicalPallet) {
      agv.carryingCargo.deckBaseY = floorY;
      if (containersMap && agv.carryingCargo.rootContainerId) {
        const rCnt = containersMap.get(agv.carryingCargo.rootContainerId);
        if (rCnt) rCnt.currentLevelId = lvId;
        for (const ch of agv.carryingCargo.carriedChildren || []) {
          const cNode = containersMap.get(ch.id);
          if (cNode) cNode.currentLevelId = lvId;
        }
      }
    }
  }

  _selectNextElevatorOccupant(elev) {
    if (!elev || elev.occupantAgvId || !elev.queue.length) return;
    const waiters = [];
    for (let i = 0; i < elev.queue.length; i++) {
      const a = this._agvsById?.get(elev.queue[i]);
      if (a && a.flowState === 'ELEV_WAIT_CABIN' && a.elevRide?.elevId === elev.id) {
        waiters.push(a);
      }
    }
    if (!waiters.length) return;

    const distToApron = (cand) => {
      const ap = cand.elevRide?.entryApronM || elev.centerXZ;
      return Math.hypot(cand.curPosM.x - ap.x, cand.curPosM.z - ap.z);
    };
    const pickClosestOnFloor = (floorId) => {
      let best = null;
      let bestD = Infinity;
      for (let i = 0; i < waiters.length; i++) {
        const w = waiters[i];
        const wLv = w.elevRide?.fromLevelId || this._getAgvLevelId(w);
        if (wLv !== floorId) continue;
        const d = distToApron(w);
        if (d < bestD - 1e-4) {
          bestD = d;
          best = w;
        }
      }
      return best;
    };

    const oldestWaiter = waiters[0];
    const oldestFloorId = oldestWaiter.elevRide?.fromLevelId || this._getAgvLevelId(oldestWaiter);
    const oldestFloorFrontWaiter = pickClosestOnFloor(oldestFloorId) || oldestWaiter;
    const sameFloorFrontWaiter = pickClosestOnFloor(elev.currentLevelId);
    const hasCrossFloorWaiter = waiters.some(
      a => (a.elevRide?.fromLevelId || this._getAgvLevelId(a)) !== elev.currentLevelId
    );

    if (sameFloorFrontWaiter && elev.currentLevelId !== oldestFloorId && (elev._sameFloorStreak || 0) < 3) {
      elev.occupantAgvId = sameFloorFrontWaiter.part.id;
      elev._sameFloorStreak = (elev._sameFloorStreak || 0) + 1;
      return;
    }

    if (sameFloorFrontWaiter && elev.currentLevelId === oldestFloorId) {
      elev.occupantAgvId = sameFloorFrontWaiter.part.id;
      elev._sameFloorStreak = hasCrossFloorWaiter ? Math.min(3, (elev._sameFloorStreak || 0) + 1) : 0;
      return;
    }

    elev.occupantAgvId = oldestFloorFrontWaiter.part.id;
    elev._sameFloorStreak = 0;
  }

  _stepElevatorsHousekeeping(agvs) {
    this._agvsById.clear();
    for (const a of agvs || []) {
      if (a?.part?.id) this._agvsById.set(a.part.id, a);
    }
    if (!this.elevators.size) return;
    const byId = this._agvsById;
    const isElevState = (st) => typeof st === 'string' && st.startsWith('ELEV_');
    for (const elev of this.elevators.values()) {
      elev.speedM_s = Math.max(0.2, Math.min(4.0, Number(elev.part?.elevSpeedM_s ?? elev.speedM_s ?? 0.9) || 0.9));
      elev.doorDelaySec = Math.max(0.2, Math.min(30.0, Number(elev.part?.elevDoorSec ?? elev.doorDelaySec ?? 1.0) || 1.0));
      elev.doorRate = 1 / elev.doorDelaySec;
      elev.queue = elev.queue.filter(id => {
        const a = byId.get(id);
        return Boolean(a && isElevState(a.flowState) && a.elevRide?.elevId === elev.id);
      });
      if (elev.occupantAgvId) {
        const occ = byId.get(elev.occupantAgvId);
        if (!occ || !isElevState(occ.flowState) || occ.elevRide?.elevId !== elev.id) {
          elev.occupantAgvId = null;
        }
      }
      if (!elev.occupantAgvId && elev.queue.length) {
        this._selectNextElevatorOccupant(elev);
      }
    }
  }

  _beginElevatorTransit(agv, elev, destLevelId, resumeCtx, factory, containersMap, computePathLengths, operators = []) {
    const fromLevelId = this._getAgvLevelId(agv);
    const fromY = agv.baseY ?? this._getLevelElevationM(factory, fromLevelId);
    const toY = this._getLevelElevationM(factory, destLevelId);
    const dynOps = this._getDynAvoidOps(operators, fromLevelId, agv?.pusherOpId || null);
    const livePalObs = this._getLivePalletObstacles(containersMap, fromLevelId, fromY);
    const entry = this._pickElevatorPortalApron(elev, fromLevelId, fromY, agv.curPosM, [...dynOps, ...livePalObs], 0);

    if (!elev.queue.includes(agv.part.id)) {
      elev.queue.push(agv.part.id);
    }
    let sameFloorWaiting = 0;
    const otherWaitSpots = [];
    for (const qId of elev.queue) {
      if (qId === agv.part.id) continue;
      const qAgv = this._agvsById?.get(qId);
      if (qAgv && (qAgv.elevRide?.fromLevelId || this._getAgvLevelId(qAgv)) === fromLevelId) {
        sameFloorWaiting += 1;
        if (qAgv.elevRide?.waitSpotM) {
          otherWaitSpots.push(qAgv.elevRide.waitSpotM);
        }
      }
    }
    const qSlot = Math.max(0, sameFloorWaiting);
    const sideLat = Math.max(1.25, elev.halfL * 0.52 + 0.45);
    const waitZDist = elev.halfW + 1.05 + qSlot * 1.45;
    const defaultSideSpot = {
      x: elev.centerXZ.x + elev.axisZ.x * entry.side * waitZDist + elev.axisX.x * (sideLat * entry.side),
      y: fromY,
      z: elev.centerXZ.z + elev.axisZ.z * entry.side * waitZDist + elev.axisX.z * (sideLat * entry.side)
    };

    // Điểm đứng xếp hàng chờ cabin nằm lệch hẳn ra ngoài chiều rộng cửa cabin (sideLat >= 1.25m)
    // giúp xe từ trong cabin đi thẳng ra tâm cửa (lx = 0) KHÔNG BAO GIỜ chạm mặt hay giao cắt với xe đang đứng chờ bên ngoài!
    const pfFrom = this.getPathfinder(fromLevelId);
    const avoidFrom = [...dynOps, ...livePalObs];
    let waitTarget = { posM: pfFrom ? { ...entry.posM } : defaultSideSpot, path: entry.path };
    if (pfFrom) {
      const pocketOffsets = [
        sideLat * entry.side,
        -sideLat * entry.side,
        (sideLat + 0.75) * entry.side,
        -(sideLat + 0.75) * entry.side,
        0
      ];
      let pickedWait = null;
      for (const enforceSpotSep of [true, false]) {
        if (pickedWait) break;
        for (const latOff of pocketOffsets) {
          const zDist = latOff === 0 ? (elev.halfW + 2.45 + qSlot * 1.50) : waitZDist;
          const candPos = {
            x: elev.centerXZ.x + elev.axisZ.x * entry.side * zDist + elev.axisX.x * latOff,
            y: fromY,
            z: elev.centerXZ.z + elev.axisZ.z * entry.side * zDist + elev.axisX.z * latOff
          };
          if (enforceSpotSep && otherWaitSpots.some(ws => Math.hypot(ws.x - candPos.x, ws.z - candPos.z) < 1.02)) {
            continue;
          }
          if (pfFrom.isFootprintBlocked(candPos.x, candPos.z, 0.38, elev.id).blocked) continue;
          const candPath = pfFrom.findPath(agv.curPosM, candPos, fromY, avoidFrom);
          if (candPath.found) {
            pickedWait = { posM: candPos, path: candPath };
            break;
          }
        }
      }
      if (pickedWait) {
        waitTarget = pickedWait;
      }
    }

    const inDir = {
      x: -elev.axisZ.x * entry.side,
      z: -elev.axisZ.z * entry.side
    };
    const boardYawRad = Math.atan2(inDir.x, inDir.z);
    const shiftBackM = agv.carryingCargo ? Math.min(0.32, (agv.carryingCargo.forkDistM || 0) * 0.5) : 0;
    const cabinStopXZ = {
      x: elev.centerXZ.x - inDir.x * shiftBackM,
      z: elev.centerXZ.z - inDir.z * shiftBackM
    };

    const resolvedDoorDelaySec = Math.max(
      0.2,
      Math.min(
        30.0,
        Number(
          resumeCtx?.explicitDoorSec ??
          elev.part?.elevDoorSec ??
          elev.doorDelaySec ??
          resumeCtx?.dwellSec ??
          1.0
        ) || 1.0
      )
    );

    agv.elevRide = {
      elevId: elev.id,
      elevLabel: elev.label,
      fromLevelId,
      toLevelId: destLevelId,
      fromY,
      toY,
      entrySide: entry.side,
      entryApronM: { ...entry.posM },
      waitSpotM: { ...waitTarget.posM },
      inDir,
      boardYawRad,
      cabinStopXZ,
      boardPhase: 'to_apron',
      exitSide: -entry.side,
      exitApronM: null,
      doorDelaySec: resolvedDoorDelaySec,
      doorHoldSec: resolvedDoorDelaySec,
      ...resumeCtx
    };

    const dWait = Math.hypot(waitTarget.posM.x - agv.curPosM.x, waitTarget.posM.z - agv.curPosM.z);
    if (dWait <= 0.18) {
      agv.activeRoute = null;
      agv.elevReadyToBoard = true;
      agv.flowState = 'ELEV_WAIT_CABIN';
      agv.statusText = `⏳ Chờ thang máy ${elev.label}`;
      return true;
    }

    if (pfFrom && waitTarget.path && !waitTarget.path.found) {
      elev.queue = elev.queue.filter(id => id !== agv.part.id);
      agv.elevRide = null;
      agv.elevReadyToBoard = false;
      agv.activeRoute = null;
      agv.flowState = 'WAIT_DROP_SPACE';
      agv.waitTimer = 0.8;
      agv.statusText = `⛔ Bị chặn đường tới thang máy ${elev.label}`;
      return false;
    }

    const pts = waitTarget.path?.ptsWorldM || [{ ...agv.curPosM }, { ...waitTarget.posM }];
    const { cum, total } = computePathLengths(pts);
    agv.activeRoute = { pts, cum, total };
    agv.distM = 0;
    agv.yieldTimer = 0;
    agv.elevReadyToBoard = Math.hypot(entry.posM.x - agv.curPosM.x, entry.posM.z - agv.curPosM.z) <= 3.2;
    agv.flowState = 'ELEV_APPROACH';
    agv.statusText = `Đến thang máy ${elev.label}`;
    return true;
  }

  _peekNextStepTargetLevel(agv, fromStepIdx, factory, containersMap) {
    const steps = agv.mission?.chain?.steps || [];
    for (let i = fromStepIdx; i < steps.length; i++) {
      const s = steps[i];
      if (!s || s.type === 'veh_elevator') continue;
      const pat = String(s.targetPattern || 'HOME').trim();
      const patKey = normalizeLabelKey(pat);
      if (!pat || patKey === 'HOME' || patKey === 'PARK') {
        return this._getAgvHomeLevelId(agv);
      }
      for (const m of factory.floorMarkings || []) {
        const rawMarkLbl = m.label || m.name || '';
        if (matchesFlowLabelPattern(pat, rawMarkLbl)) return m.levelId || 'lv-1';
      }
      for (const cnt of containersMap.values()) {
        if (cnt.carriedByAgvId || cnt.carriedByOpId || cnt.movedAway) continue;
        const lbl = this._getContainerFlowLabel(cnt);
        if (lbl && matchesFlowLabelPattern(pat, lbl)) return this._getCntLevelId(cnt);
      }
      for (const p of factory.parts || []) {
        if (isVehicleCapablePart(p) || isElevatorPart(p)) continue;
        if (p.flowLabel && matchesFlowLabelPattern(pat, p.flowLabel)) return p.levelId || 'lv-1';
      }
    }
    return null;
  }

  _resolveStepDestination(agv, stepNode, factory, containersMap, curPosM, operators = []) {
    const lvId = this._getAgvLevelId(agv);
    const pf = this.getPathfinder(lvId);
    const dynOps = this._getDynAvoidOps(operators, lvId, agv?.pusherOpId || null);
    const livePalObs = this._getLivePalletObstacles(containersMap, lvId, agv.baseY);

    // Khối Thang máy tường minh (veh_elevator) được kéo vào Lưu trình Flow Xe
    if (stepNode.type === 'veh_elevator') {
      let chosenElev = stepNode.partId ? (this.elevators.get(stepNode.partId) || null) : null;
      if (!chosenElev) {
        const ePat = String(stepNode.targetPattern || 'EX').trim();
        const matching = Array.from(this.elevators.values()).filter(ev =>
          (Array.isArray(ev.servedLevelIds) ? ev.servedLevelIds.includes(lvId) : (ev.lowerLevelId === lvId || ev.upperLevelId === lvId)) &&
          (!ePat || matchesFlowLabelPattern(ePat, ev.label))
        );
        const elevLoadScore = (ev) =>
          Math.hypot(ev.centerXZ.x - curPosM.x, ev.centerXZ.z - curPosM.z) +
          (ev.queue?.length || 0) * 12.0 +
          (ev.occupantAgvId ? 8.0 : 0);
        matching.sort((a, b) => elevLoadScore(a) - elevLoadScore(b));
        chosenElev = matching[0] || Array.from(this.elevators.values()).find(ev => !ePat || matchesFlowLabelPattern(ePat, ev.label)) || null;
      }
      if (!chosenElev || !chosenElev.toLevelId) {
        return { kind: 'no_elevator', label: String(stepNode.targetPattern || chosenElev?.label || 'E1').trim(), targetLevelId: stepNode.targetLevelId || null };
      }

      let destLvId = stepNode.targetLevelId && (factory.levels || []).some(l => l.id === stepNode.targetLevelId)
        ? stepNode.targetLevelId
        : null;
      if (!destLvId) {
        const peekLv = this._peekNextStepTargetLevel(agv, (agv.mission?.stepIndex ?? 0) + 1, factory, containersMap);
        if (peekLv && peekLv !== lvId) {
          destLvId = peekLv;
        }
      }
      if (!destLvId) {
        destLvId = lvId === chosenElev.upperLevelId ? chosenElev.lowerLevelId : chosenElev.upperLevelId;
      }
      if (!destLvId || destLvId === lvId) {
        return { kind: 'elevator_noop', label: chosenElev.label };
      }
      const chosenServesBoth = Array.isArray(chosenElev.servedLevelIds)
        ? (chosenElev.servedLevelIds.includes(lvId) && chosenElev.servedLevelIds.includes(destLvId))
        : ((chosenElev.lowerLevelId === lvId || chosenElev.upperLevelId === lvId) &&
           (chosenElev.lowerLevelId === destLvId || chosenElev.upperLevelId === destLvId));
      const hop = chosenServesBoth
        ? { elevator: chosenElev, nextLevelId: destLvId }
        : this._findElevatorHop(lvId, destLvId, chosenElev.id, stepNode.targetPattern || '', curPosM);
      if (!hop) {
        return { kind: 'no_elevator', label: String(stepNode.targetPattern || chosenElev.label || 'E1').trim(), targetLevelId: destLvId };
      }
      return {
        kind: 'explicit_elevator',
        elevator: hop.elevator,
        targetLevelId: hop.nextLevelId,
        dwellSec: stepNode.dwellSec,
        explicitDoorSec: (!stepNode.partId && Number(stepNode.dwellSec) > 0)
          ? Math.max(0.2, Math.min(30.0, Number(stepNode.dwellSec)))
          : undefined,
        label: hop.elevator.label
      };
    }

    const pat = String(stepNode.targetPattern || 'HOME').trim();
    const patKey = normalizeLabelKey(pat);

    if (!pat || patKey === 'HOME' || patKey === 'PARK') {
      const homeLvId = this._getAgvHomeLevelId(agv);
      if (homeLvId !== lvId) {
        const hop = this._findElevatorHop(lvId, homeLvId, null, '', curPosM);
        if (hop) {
          return {
            kind: 'cross_floor_bridge',
            elevator: hop.elevator,
            targetLevelId: hop.nextLevelId,
            resumeKind: 'step_dest',
            label: 'HOME'
          };
        }
        return { kind: 'no_elevator', label: 'HOME', targetLevelId: homeLvId };
      }
      const path = pf ? pf.findPath(curPosM, agv.homePosM, agv.baseY, [...dynOps, ...livePalObs]) : null;
      return {
        kind: 'home',
        label: 'HOME',
        posM: { ...agv.homePosM },
        path
      };
    }

    const matchesMark = (m) => {
      const rawMarkLbl = m.label || m.name || '';
      const parsedMark = parseLineZoneTag(rawMarkLbl);
      const directMatch = matchesFlowLabelPattern(pat, rawMarkLbl);
      const segMatch = !directMatch && Boolean(parsedMark?.segmentNote) &&
        (!agv.simLineKey || !parsedMark.lineKey || normalizeLabelKey(agv.simLineKey) === parsedMark.lineKey) &&
        matchesFlowLabelPattern(pat, parsedMark.segmentNote);
      return directMatch || segMatch;
    };

    const candidates = [];
    let sawFullZoneLabel = null;
    // 1. Tìm trong các Ô Vạch Sàn 5S trên tầng hiện tại
    for (const m of factory.floorMarkings || []) {
      if ((m.levelId || 'lv-1') !== lvId) continue;
      if (matchesMark(m)) {
        if (stepNode.action !== 'pass' && agv.carryingCargo) {
          const slot = this._reserveZoneStagingSlot(m, agv, agv.carryingCargo, containersMap);
          if (!slot) {
            sawFullZoneLabel = m.label || m.name || pat;
            continue;
          }
          candidates.push({
            kind: 'zone_5s',
            id: m.id,
            label: m.label || m.name,
            posM: slot.vehStopPosM,
            slot,
            ref: m
          });
        } else {
          const posM = { x: (m.x + m.w * 0.5) * 0.001, y: agv.baseY, z: (m.y + m.d * 0.5) * 0.001 };
          candidates.push({ kind: 'zone_5s', id: m.id, label: m.label || m.name, posM, ref: m });
        }
      }
    }

    // 2. Tìm trong các Kệ kho / Pallet tập kết / Thiết bị trên tầng hiện tại
    for (const [cid, cnt] of containersMap.entries()) {
      if (this._getCntLevelId(cnt) !== lvId || cnt.carriedByAgvId || cnt.carriedByOpId || cnt.movedAway) continue;
      const lbl = this._getContainerFlowLabel(cnt);
      const liveP = cnt.curWorldPosM || cnt.worldCenter;
      if (lbl && matchesFlowLabelPattern(pat, lbl)) {
        if (agv.carryingCargo && stepNode.action !== 'pass' && cnt.capacity > 0 && (cnt.storedCount || 0) >= cnt.capacity) {
          sawFullZoneLabel = sawFullZoneLabel || lbl;
          continue;
        }
        let posM = { x: liveP.x, y: agv.baseY, z: liveP.z };
        if (agv.carryingCargo && stepNode.action !== 'pass') {
          const cardinal = [[-1.05, 0], [1.05, 0], [0, -1.05], [0, 1.05]];
          if (curPosM) {
            cardinal.sort(
              (a, b) =>
                Math.hypot((liveP.x + a[0]) - curPosM.x, (liveP.z + a[1]) - curPosM.z) -
                Math.hypot((liveP.x + b[0]) - curPosM.x, (liveP.z + b[1]) - curPosM.z)
            );
          }
          for (const [ox, oz] of cardinal) {
            const px = liveP.x + ox;
            const pz = liveP.z + oz;
            if (!pf || !pf.isBlockedAt(px, pz)) {
              posM = { x: px, y: agv.baseY, z: pz };
              break;
            }
          }
        }
        candidates.push({
          kind: 'container',
          id: cid,
          label: lbl,
          posM,
          ref: cnt
        });
      }
    }
    for (const p of factory.parts || []) {
      if ((p.levelId || 'lv-1') !== lvId || containersMap.has(p.id) || isVehicleCapablePart(p) || isElevatorPart(p)) continue;
      if (p.flowLabel && matchesFlowLabelPattern(pat, p.flowLabel)) {
        candidates.push({
          kind: 'part',
          id: p.id,
          label: p.flowLabel,
          posM: { x: p.x * 0.001, y: agv.baseY, z: p.y * 0.001 },
          ref: p
        });
      }
    }

    // 3. Nếu tầng hiện tại không có đích khớp (hoặc đã đầy), tự động tìm đích trên các tầng khác có Thang máy kết nối;
    //    nếu đích tồn tại ở tầng khác nhưng không có thang máy kết nối thì giữ chờ tại tầng hiện tại (không bỏ qua / không dịch chuyển sai tầng).
    if (!candidates.length) {
      let bestBridge = null;
      let bestBridgeHops = Infinity;
      let unreachableCrossFloorLabel = null;
      const tryBridgeTo = (candLvId, lbl) => {
        if (!candLvId || candLvId === lvId) return;
        const hop = this.elevators.size > 0
          ? this._findElevatorHop(lvId, candLvId, null, '', curPosM)
          : null;
        if (hop && hop.totalHops < bestBridgeHops) {
          bestBridgeHops = hop.totalHops;
          bestBridge = {
            kind: 'cross_floor_bridge',
            elevator: hop.elevator,
            targetLevelId: hop.nextLevelId,
            resumeKind: 'step_dest',
            label: lbl || pat
          };
        } else if (!hop && !unreachableCrossFloorLabel) {
          unreachableCrossFloorLabel = lbl || pat;
        }
      };
      for (const m of factory.floorMarkings || []) {
        const mLv = m.levelId || 'lv-1';
        if (mLv === lvId || !matchesMark(m)) continue;
        if (stepNode.action !== 'pass' && agv.carryingCargo) {
          const mElevY = this._getLevelElevationM(factory, mLv);
          const rootCnt = agv.carryingCargo?.rootContainerId ? containersMap.get(agv.carryingCargo.rootContainerId) : null;
          const grid = this._ensureZoneGrid(m, rootCnt?.part, mElevY);
          const prof = getVehicleLiftProfile(agv.part);
          const maxTiers = (prof.maxStackTiers >= 2 && (!rootCnt || isPalletLikePart(rootCnt.part))) ? 2 : 1;
          const hasSpace = grid.cells.some(c => c.tiers.length === 0 || (maxTiers >= 2 && c.tiers.length === 1 && c.tiers[0].placed && c.tiers[0].stackableTop));
          if (!hasSpace) {
            sawFullZoneLabel = m.label || m.name || pat;
            continue;
          }
        }
        tryBridgeTo(mLv, m.label || m.name);
      }
      if (!bestBridge) {
        for (const cnt of containersMap.values()) {
          const cLv = this._getCntLevelId(cnt);
          if (cLv === lvId || cnt.carriedByAgvId || cnt.carriedByOpId || cnt.movedAway) continue;
          const lbl = this._getContainerFlowLabel(cnt);
          if (lbl && matchesFlowLabelPattern(pat, lbl)) {
            if (agv.carryingCargo && stepNode.action !== 'pass' && cnt.capacity > 0 && (cnt.storedCount || 0) >= cnt.capacity) {
              sawFullZoneLabel = sawFullZoneLabel || lbl;
              continue;
            }
            tryBridgeTo(cLv, lbl);
          }
        }
      }
      if (!bestBridge) {
        for (const p of factory.parts || []) {
          const pLv = p.levelId || 'lv-1';
          if (pLv === lvId || containersMap.has(p.id) || isVehicleCapablePart(p) || isElevatorPart(p)) continue;
          if (p.flowLabel && matchesFlowLabelPattern(pat, p.flowLabel)) tryBridgeTo(pLv, p.flowLabel);
        }
      }
      if (bestBridge) return bestBridge;
      if (unreachableCrossFloorLabel) {
        return { kind: 'no_elevator', label: unreachableCrossFloorLabel };
      }
    }

    if (!candidates.length) {
      if (sawFullZoneLabel) {
        return { kind: 'zone_full', label: sawFullZoneLabel };
      }
      return null;
    }

    // Chọn điểm đích có đường đi A* ngắn nhất kết hợp cân bằng tải tồn kho cho vùng nhận phôi (tránh mọi Pallet cũ đang nằm trên sàn!)
    let best = null;
    let bestCost = Infinity;
    let firstBlockedCand = null;
    let firstBlockedPath = null;
    for (const cand of candidates) {
      const baseTier1Id = cand.slot?.tierIdx === 1
        ? (this.zoneStacks.get(cand.id)?.cells?.[cand.slot.cellIdx]?.tiers?.[0]?.containerId || null)
        : null;
      const baseZStackId = cand.slot?.tierIdx === 1 ? `zstack_${cand.id}_${cand.slot.cellIdx}` : null;
      const exclSet = new Set([cand.id, baseTier1Id, baseZStackId].filter(Boolean));
      const stepPalObs = livePalObs.filter(po => !exclSet.has(po.id));
      const path = pf ? pf.findPath(curPosM, cand.posM, agv.baseY, [...dynOps, ...stepPalObs]) : null;
      if (pf && path && !path.found) {
        if (!firstBlockedCand) {
          firstBlockedCand = { ...cand, baseTier1Id };
          firstBlockedPath = path;
        }
        continue;
      }
      const baseCost = path ? path.cost : Math.hypot(cand.posM.x - curPosM.x, cand.posM.z - curPosM.z);
      const fillPenalty = (cand.kind === 'container' && agv.carryingCargo && stepNode.action !== 'pass' && cand.ref)
        ? (Math.max(0, Number(cand.ref.storedCount || 0)) / Math.max(1, Number(cand.ref.capacity || 1))) * 28.0
        : 0;
      const cost = baseCost + fillPenalty;
      if (cost < bestCost) {
        bestCost = cost;
        best = { ...cand, path, baseTier1Id };
      }
    }
    if (!best && firstBlockedCand) {
      best = { ...firstBlockedCand, path: firstBlockedPath };
    }
    for (const cand of candidates) {
      if (cand.id !== best?.id && cand.slot && !cand.slot.tierEntry.placed) {
        const g = this.zoneStacks.get(cand.id);
        const cell = g?.cells?.[cand.slot.cellIdx];
        if (cell) cell.tiers = cell.tiers.filter(te => te !== cand.slot.tierEntry);
      }
    }
    return best;
  }

  _beginPhysicalPalletLift(agv, cnt, srcId, dockPlan, containersMap, simTime) {
    if (!agv || agv.carryingCargo || !cnt || cnt.carriedByAgvId || cnt.carriedByOpId || cnt.movedAway) {
      return false;
    }
    const eff = getContainerEffectiveCount(cnt, containersMap);
    const palletCurRotY = cnt.curRotY ?? cnt.homeRotY ?? -(((cnt.part.rotDeg || 0) * Math.PI) / 180);
    const entryYaw = dockPlan?.entryYawRad ?? agv.yawRad;
    const liftYawOffset = palletCurRotY - entryYaw;
    const cosP = Math.cos(palletCurRotY);
    const sinP = Math.sin(palletCurRotY);
    const rootPos = cnt.curWorldPosM || cnt.homePosM || { x: cnt.part.x * 0.001, y: agv.baseY, z: cnt.part.y * 0.001 };

    // Lưu vị trí tương đối của tất cả thùng/hộp con xếp trên Pallet để nhấc đi nguyên cụm (KHÔNG BAO GIỜ nhấc kèm Pallet khác đứng sát cạnh)!
    const carriedChildren = [];
    for (const cid of eff.descendantIds) {
      const ch = containersMap.get(cid);
      if (!ch || isPalletLikePart(ch.part)) continue;
      const cPos = ch.curWorldPosM || ch.homePosM || { x: ch.part.x * 0.001, y: ch.worldCenter.y, z: ch.part.y * 0.001 };
      const dx = cPos.x - rootPos.x;
      const dz = cPos.z - rootPos.z;
      // Quy đổi offset sang hệ tọa độ xoay theo group.rotation.y (= palletCurRotY) của Three.js
      const relX = dx * cosP - dz * sinP;
      const relZ = dx * sinP + dz * cosP;
      carriedChildren.push({
        id: cid,
        relX,
        relY: cPos.y - rootPos.y,
        relZ,
        relRotY: (ch.curRotY ?? ch.homeRotY ?? 0) - palletCurRotY
      });
      ch.carriedByAgvId = agv.part.id;
    }

    cnt.carriedByAgvId = agv.part.id;

    let cargoStage = cnt.packedItems?.[0]?.stage || '';
    if (!cargoStage) {
      for (const cid of eff.descendantIds) {
        const ch = containersMap.get(cid);
        if (ch?.packedItems?.[0]?.stage) {
          cargoStage = ch.packedItems[0].stage;
          break;
        }
      }
    }
    if (!cargoStage) cargoStage = cnt.role === 'ng' ? 'NG' : 'OK';

    agv.carryingCargo = {
      isPhysicalPallet: true,
      rootContainerId: srcId,
      carriedChildren,
      liftYawOffset,
      forkDistM: dockPlan?.forkDistM ?? 0,
      deckBaseY: rootPos.y,
      units: Math.max(1, eff.totalStored),
      stage: cargoStage,
      fromLabel: agv.mission?.sourceLabel || cnt.part.flowLabel || 'P1',
      color: cnt.part.color || '#d97706'
    };

    if (this.containerWaitStart.has(srcId)) {
      const waited = Math.max(0, simTime - this.containerWaitStart.get(srcId));
      this.totalWaitSec += waited;
      this.totalWaitSamples += 1;
      if (waited > this.maxWaitSec) this.maxWaitSec = waited;
      this.containerWaitStart.delete(srcId);
    }
    return true;
  }

  /**
   * Cập nhật toàn bộ điều phối Flow Xe, né OP tuyệt đối, vào đúng khe gầm Pallet & di chuyển theo dt (giây)
   */
  step(dt, simTime, factory, agvs, containersMap, computePathLengths, sampleSpline, operators = [], allContainersMap = null) {
    this._allContainersRef = allContainersMap || containersMap;
    this._stepElevatorsHousekeeping(agvs);
    // 1. Theo dõi thời gian các Pallet/Thùng có nhãn Flow đang ĐẦY (cộng đệ quy thùng con) chờ xe (chỉ mục O(1) theo partId & tiền tố nhãn 2 ký tự)
    for (const [cid, cnt] of containersMap.entries()) {
      const lbl = this._getContainerFlowLabel(cnt);
      if (!lbl || cnt.carriedByAgvId || cnt.carriedByOpId || cnt.movedAway) {
        this.containerWaitStart.delete(cid);
        continue;
      }
      const isTriggered = this._isContainerTriggered(cid, cnt, lbl, containersMap);
      if (isTriggered) {
        if (!this.containerWaitStart.has(cid)) {
          this.containerWaitStart.set(cid, simTime);
        } else {
          const curWait = simTime - this.containerWaitStart.get(cid);
          if (curWait > this.maxWaitSec) this.maxWaitSec = curWait;
        }
      } else {
        this.containerWaitStart.delete(cid);
      }
    }

    // Phân nhóm trước OP và AGV theo tầng (1 lần mỗi tick) & tạo bộ đệm vật cản Pallet / OP lười (lazy per levelId)
    const operatorsByLv = new Map();
    for (let i = 0; i < operators.length; i++) {
      const op = operators[i];
      const opLv = op?.currentLevelId || op?.part?.levelId || 'lv-1';
      let bucket = operatorsByLv.get(opLv);
      if (!bucket) {
        bucket = [];
        operatorsByLv.set(opLv, bucket);
      }
      bucket.push(op);
    }

    const agvsByLv = new Map();
    for (let i = 0; i < agvs.length; i++) {
      const a = agvs[i];
      if (!a.homeLevelId) a.homeLevelId = a.part.levelId || 'lv-1';
      if (!a.currentLevelId) a.currentLevelId = a.homeLevelId;
      const aLv = this._getAgvLevelId(a);
      let bucket = agvsByLv.get(aLv);
      if (!bucket) {
        bucket = [];
        agvsByLv.set(aLv, bucket);
      }
      bucket.push(a);
    }
    const syncAgvLevelBucket = (a, prevLv, nextLv) => {
      if (prevLv === nextLv) return;
      const oldB = agvsByLv.get(prevLv);
      if (oldB) {
        const idx = oldB.indexOf(a);
        if (idx >= 0) oldB.splice(idx, 1);
      }
      let newB = agvsByLv.get(nextLv);
      if (!newB) {
        newB = [];
        agvsByLv.set(nextLv, newB);
      }
      if (!newB.includes(a)) newB.push(a);
    };

    const livePalObsByLv = new Map();
    const getLivePalObs = (lv, bY) => {
      const hit = livePalObsByLv.get(lv);
      if (hit && Math.abs((hit.baseY || 0) - (bY || 0)) < 0.05) return hit.obs;
      const obs = this._getLivePalletObstacles(containersMap, lv, bY);
      livePalObsByLv.set(lv, { baseY: bY || 0, obs });
      return obs;
    };

    const dynOpsByLv = new Map();
    const getDynOps = (lv, excludeOpId = null) => {
      const lvOps = operatorsByLv.get(lv) || [];
      if (!excludeOpId) {
        let cached = dynOpsByLv.get(lv);
        if (!cached) {
          cached = this._getDynAvoidOps(lvOps, lv, null);
          dynOpsByLv.set(lv, cached);
        }
        return cached;
      }
      return this._getDynAvoidOps(lvOps, lv, excludeOpId);
    };

    // 2. Điều phối từng xe (Manual Waypoints HOẶC Auto Flow 5S theo Flowchart!)
    for (const agv of agvs) {
      agv.isMovingNow = false;
      const mode = agv.part.vehMode || (agv.part.waypoints?.length >= 2 ? 'manual' : 'auto_flow');
      agv.mode = mode;

      if (mode === 'manual') {
        if (!agv.manualRoute) continue;
        const rt = agv.manualRoute;
        agv.busyTimeSec += dt;
        if (agv.waitTimer > 0) {
          agv.waitTimer -= dt;
          agv.liftAction = Math.sin((1 - Math.max(0, agv.waitTimer)) * Math.PI) * 0.28;
        } else {
          agv.liftAction = 0;
          const stepM = agv.speed * dt;
          const nextDist = agv.distM + agv.dir * stepM;
          const clampedNext = rt.closed
            ? ((nextDist % rt.total) + rt.total) % rt.total
            : Math.max(0, Math.min(rt.total, nextDist));
          const candPos = sampleSpline(rt.pts, rt.cum, clampedNext);
          const ahead = sampleSpline(rt.pts, rt.cum, Math.min(rt.total, Math.max(0, clampedNext + agv.dir * 0.25)));
          const mdx = (ahead.x - candPos.x) * (agv.dir >= 0 ? 1 : -1);
          const mdz = (ahead.z - candPos.z) * (agv.dir >= 0 ? 1 : -1);
          const mLen = Math.hypot(mdx, mdz) || 1;
          const manLvId = this._getAgvLevelId(agv);
          const pfMan = this.getPathfinder(manLvId);
          const livePalMan = getLivePalObs(manLvId, agv.baseY);
          const safety = this._checkSafetyClearance(
            agv,
            candPos,
            mdx / mLen,
            mdz / mLen,
            agvsByLv.get(manLvId) || [],
            operatorsByLv.get(manLvId) || [],
            false,
            pfMan,
            null,
            livePalMan
          );
          if (safety.blocked) {
            agv.statusText = safety.reason === 'op'
              ? '⚠️ Nhường đường OP'
              : safety.reason === 'vehicle'
                ? '⚠️ Nhường xe khác'
                : '⛔ Dừng: Vướng vật cản / Tường';
            continue;
          }

          agv.isMovingNow = true;
          agv.distanceM += stepM;
          agv.distM += agv.dir * stepM;
          if (rt.closed) {
            if (agv.distM >= rt.total) { agv.distM -= rt.total; agv.trips += 1; }
          } else if (agv.distM >= rt.total) {
            agv.distM = rt.total;
            agv.dir = -1;
            agv.waitTimer = 0.85;
            agv.trips += 1;
          } else if (agv.distM <= 0) {
            agv.distM = 0;
            agv.dir = 1;
            agv.waitTimer = 0.85;
          }
        }
        const pos = sampleSpline(rt.pts, rt.cum, agv.distM);
        const ahead = sampleSpline(rt.pts, rt.cum, Math.min(rt.total, Math.max(0, agv.distM + agv.dir * 0.15)));
        agv.curPosM = { ...pos };
        const dx = (ahead.x - pos.x) * (agv.dir >= 0 ? 1 : -1);
        const dz = (ahead.z - pos.z) * (agv.dir >= 0 ? 1 : -1);
        if (Math.hypot(dx, dz) > 1e-4) agv.yawRad = Math.atan2(dx, dz);
        continue;
      }

      // ---- CHẾ ĐỘ AUTO FLOW 5S CÓ ĐIỀU KIỆN (Xe -> Pallet -> [Thang máy] -> C -> [Thang máy] -> HOME) ----
      const lvId = this._getAgvLevelId(agv);
      const pf = this.getPathfinder(lvId);

      // Khi xe đang IDLE (hoặc đang chạy không tải về HOME mà có Pallet/Bàn kệ mới báo ĐẦY!), quét tìm nhiệm vụ tương thích cơ khí tối ưu nhất!
      if (!agv.carryingCargo &&
          (agv.flowState === 'IDLE' || agv.flowState === 'RETURNING_HOME') &&
          this.containerWaitStart.size > 0 &&
          !(agv._dispatchBackoffUntil && simTime < agv._dispatchBackoffUntil)) {
        let bestJob = null;
        let bestScore = Infinity;
        let incompatReason = '';
        const lvOpsCur = operatorsByLv.get(lvId) || [];
        let unclaimedWaitingCount = 0;
        for (const wCid of this.containerWaitStart.keys()) {
          if (!this.claimedContainerIds.has(wCid)) unclaimedWaitingCount += 1;
        }

        for (const chain of this.chains || []) {
          if (!this._vehicleMatchesRule(agv, chain)) continue;
          const pat = chain.trigger.targetPattern;

          for (const cid of this.containerWaitStart.keys()) {
            const uKey = `${agv.part.id}::${cid}`;
            if ((this._unreachableUntilByKey.get(uKey) || 0) > simTime) continue;
            const cnt = containersMap.get(cid);
            if (!cnt) continue;
            const cntLvId = this._getCntLevelId(cnt);
            let crossHop = null;
            if (cntLvId !== lvId) {
              crossHop = this._findElevatorHop(lvId, cntLvId, null, '', agv.curPosM);
              if (!crossHop) continue;
            }
            if (this.claimedContainerIds.has(cid)) continue;
            const lbl = this._getContainerFlowLabel(cnt);
            const matchesTarget = (chain.trigger.partId && chain.trigger.partId === cid) ||
              Boolean(lbl && matchesFlowLabelPattern(pat, lbl));
            if (!matchesTarget) continue;
            if (!this._matchesTriggerCondition(cnt, chain.trigger, containersMap)) continue;

            // Kiểm tra tương thích cơ khí: AGV không tay nâng chỉ chui gầm nâng Bàn/Kệ thoáng, tuyệt đối không cưỡng ép nâng Pallet sát sàn!
            const compat = canVehicleLiftTarget(agv.part, cnt.part);
            if (!compat.ok) {
              incompatReason = compat.reason;
              continue;
            }

            // Điều phối đội xe thông minh: Nếu có 1 xe IDLE cùng tầng với Pallet đứng gần hơn rõ rệt (> 0.85m), nhường cho xe gần hơn nhận trước!
            const cntLivePos = cnt.curWorldPosM || cnt.worldCenter;
            const selfManh = Math.abs(cntLivePos.x - agv.curPosM.x) + Math.abs(cntLivePos.z - agv.curPosM.z) + (crossHop ? 18.0 : 0);
            const hasCloserInBucket = (bucket) => {
              if (!bucket) return false;
              for (let bi = 0; bi < bucket.length; bi++) {
                const other = bucket[bi];
                if (other === agv) continue;
                const oLvId = this._getAgvLevelId(other);
                if (oLvId !== cntLvId && oLvId !== lvId) continue;
                const oMode = other.part.vehMode || (other.part.waypoints?.length >= 2 ? 'manual' : 'auto_flow');
                if (oMode === 'manual' || other.flowState !== 'IDLE') continue;
                if (other._dispatchBackoffUntil && simTime < other._dispatchBackoffUntil) continue;
                if ((this._unreachableUntilByKey.get(`${other.part.id}::${cid}`) || 0) > simTime) continue;
                if (!this._vehicleMatchesRule(other, chain)) continue;
                if (!canVehicleLiftTarget(other.part, cnt.part).ok) continue;
                const oManh = Math.abs(cntLivePos.x - other.curPosM.x) + Math.abs(cntLivePos.z - other.curPosM.z) + (oLvId !== cntLvId ? 18.0 : 0);
                if (oManh + 0.85 < selfManh) return true;
              }
              return false;
            };
            const closerIdlePeer = hasCloserInBucket(agvsByLv.get(cntLvId)) ||
              (cntLvId !== lvId && hasCloserInBucket(agvsByLv.get(lvId)));
            if (closerIdlePeer) continue;

            const curPalObs = getLivePalObs(lvId, agv.baseY);
            let dockPlan = null;
            let extraElevCost = 0;
            if (!crossHop) {
              dockPlan = computePalletDockPlan(agv, cnt, pf, lvOpsCur, computePathLengths, curPalObs);
              if (pf && dockPlan.noClearEntry && (!dockPlan.pathRes || !dockPlan.pathRes.found) && unclaimedWaitingCount > 1) {
                this._unreachableUntilByKey.set(uKey, simTime + 5.0);
                continue;
              }
            } else {
              const targetY = this._getLevelElevationM(factory, cntLvId);
              const pfTarget = this.getPathfinder(cntLvId);
              const targetPalObs = getLivePalObs(cntLvId, targetY);
              const exitApron = this._pickElevatorPortalApron(
                crossHop.elevator,
                cntLvId,
                targetY,
                cntLivePos ? { x: cntLivePos.x, y: targetY, z: cntLivePos.z } : null,
                targetPalObs,
                0,
                { forExit: true, pathAvoid: targetPalObs.filter(po => po.id !== cid) }
              );
              dockPlan = computePalletDockPlan(
                agv,
                cnt,
                pfTarget,
                operatorsByLv.get(cntLvId) || [],
                computePathLengths,
                targetPalObs,
                exitApron.posM,
                cntLvId,
                targetY
              );
              if (pfTarget && dockPlan.noClearEntry && (!dockPlan.pathRes || !dockPlan.pathRes.found)) {
                this._unreachableUntilByKey.set(uKey, simTime + 5.0);
                continue;
              }
              const curDynOps = getDynOps(lvId, agv?.pusherOpId || null);
              const entryApron = this._pickElevatorPortalApron(crossHop.elevator, lvId, agv.baseY, agv.curPosM, [...curDynOps, ...curPalObs], 0);
              if (pf && entryApron.path && !entryApron.path.found) {
                this._unreachableUntilByKey.set(uKey, simTime + 5.0);
                continue;
              }
              extraElevCost = (entryApron.cost || 4.0) + crossHop.totalHops * 12.0;
            }
            const waitSec = this.containerWaitStart.has(cid) ? (simTime - this.containerWaitStart.get(cid)) : 0;
            const score = dockPlan.cost + extraElevCost - waitSec * 0.14;
            if (score < bestScore) {
              bestScore = score;
              bestJob = {
                chain,
                containerId: cid,
                container: cnt,
                label: lbl,
                dockPlan,
                crossHop
              };
            }
          }
        }

        if (bestJob) {
          agv._waitClearBackoff = 0.75;
          agv._detourBackoffSec = 0;
          agv._detourBackoffUntil = 0;
          agv._detourProgressAnchorM = null;
          agv.dockBlockedSec = 0;
          if (bestJob.crossHop) {
            agv._dispatchBackoffUntil = 0;
            this.claimedContainerIds.add(bestJob.containerId);
            agv.mission = {
              chain: bestJob.chain,
              sourceContainerId: bestJob.containerId,
              sourceLabel: bestJob.label,
              condition: bestJob.chain.trigger.condition || 'full',
              dockPlan: bestJob.dockPlan,
              stepIndex: 0
            };
            this._beginElevatorTransit(
              agv,
              bestJob.crossHop.elevator,
              bestJob.crossHop.nextLevelId,
              { resumeKind: 'pickup' },
              factory,
              containersMap,
              computePathLengths,
              operators
            );
          } else if (bestJob.dockPlan?.noClearEntry) {
            // Không có lối vào Pallet (bị máy bít kín): xe vẫn chạy dọc ĐƯỜNG CHÍNH tới điểm gần nhất rồi ĐỨNG CHỜ (tuyệt đối không lao tắt vào máy!)
            agv._dispatchBackoffUntil = 0;
            this.claimedContainerIds.add(bestJob.containerId);
            agv.mission = {
              chain: bestJob.chain,
              sourceContainerId: bestJob.containerId,
              sourceLabel: bestJob.label,
              condition: bestJob.chain.trigger.condition || 'full',
              dockPlan: bestJob.dockPlan,
              stepIndex: 0
            };
            const waitPts = bestJob.dockPlan.pathRes?.found ? bestJob.dockPlan.pathRes.ptsWorldM : null;
            const dWait = bestJob.dockPlan.waitPosM
              ? Math.hypot(bestJob.dockPlan.waitPosM.x - agv.curPosM.x, bestJob.dockPlan.waitPosM.z - agv.curPosM.z)
              : 0;
            if (waitPts && waitPts.length >= 2 && dWait > 0.22) {
              const { cum, total } = computePathLengths(waitPts);
              agv.activeRoute = { pts: waitPts, cum, total };
              agv.distM = 0;
              agv.yieldTimer = 0;
              agv.flowState = 'DRIVE_TO_WAIT_AISLE';
              agv.statusText = `Đi đường chính tới gần ${bestJob.label}`;
            } else {
              agv.activeRoute = null;
              agv._waitClearBackoff = 0.75;
              agv.waitTimer = 0.75;
              agv.flowState = 'WAIT_CLEAR_ENTRY';
              agv.statusText = `⏸ Đứng chờ trên đường chính (Không có lối vào ${bestJob.label})`;
            }
          } else {
            if (pf && bestJob.dockPlan?.pathRes && !bestJob.dockPlan.pathRes.found) {
              agv.statusText = '⛔ Bị chặn lối đi tới Pallet';
              agv._dispatchBackoffUntil = simTime + 0.65;
              continue;
            }
            agv._dispatchBackoffUntil = 0;
            this.claimedContainerIds.add(bestJob.containerId);
            const staging = bestJob.dockPlan.stagingPosM;
            const pts = bestJob.dockPlan.pathRes?.ptsWorldM || [{ ...agv.curPosM }, { ...staging }];
            const { cum, total } = computePathLengths(pts);
            agv.activeRoute = { pts, cum, total };
            agv.distM = 0;
            agv.yieldTimer = 0;
            agv.mission = {
              chain: bestJob.chain,
              sourceContainerId: bestJob.containerId,
              sourceLabel: bestJob.label,
              condition: bestJob.chain.trigger.condition || 'full',
              dockPlan: bestJob.dockPlan,
              stepIndex: 0
            };
            agv.flowState = 'DRIVE_TO_PICK';
            const prof = getVehicleLiftProfile(agv.part);
            agv.statusText = prof.hasForks ? `Đến khe ${bestJob.label}` : `Đến gầm bàn/kệ ${bestJob.label}`;
          }
        } else if (agv.flowState === 'IDLE' && incompatReason) {
          agv.liftAction = 0;
          agv.yieldTimer = 0;
          agv.statusText = `⚠️ ${incompatReason}`;
          continue;
        }
      }

      if (agv.flowState === 'IDLE') {
        agv.liftAction = 0;
        agv.yieldTimer = 0;
        agv.statusText = 'Chờ lệnh Flow';
        continue;
      }

      if (agv.flowState !== 'RETURNING_HOME') {
        agv.busyTimeSec += dt;
      }
      if (agv.carryingCargo) {
        agv.loadedTimeSec += dt;
      }

      if (agv.flowState === 'DRIVE_TO_PICK' || agv.flowState === 'DRIVE_TO_WAIT_AISLE' || agv.flowState === 'DRIVE_TO_STEP' || agv.flowState === 'RETURNING_HOME' || agv.flowState === 'ELEV_APPROACH') {
        const rt = agv.activeRoute;
        if (!rt) { agv.flowState = 'IDLE'; continue; }
        const stepM = agv.speed * dt;
        const candDist = Math.min(rt.total, agv.distM + stepM);
        const candPos = sampleSpline(rt.pts, rt.cum, candDist);
        const ahead = sampleSpline(rt.pts, rt.cum, Math.min(rt.total, candDist + 0.24));
        const dx = ahead.x - agv.curPosM.x;
        const dz = ahead.z - agv.curPosM.z;
        const dLen = Math.hypot(dx, dz) || 1;

        const excludeTargetId = agv.flowState === 'DRIVE_TO_PICK'
          ? (agv.mission?.sourceContainerId || null)
          : (agv.flowState === 'DRIVE_TO_STEP' ? (agv.currentStepDest?.baseTier1Id || null) : null);
        const livePalObs = getLivePalObs(lvId, agv.baseY);
        const lvAgvs = agvsByLv.get(lvId) || [];
        const lvOps = operatorsByLv.get(lvId) || [];
        const safety = this._checkSafetyClearance(agv, candPos, dx / dLen, dz / dLen, lvAgvs, lvOps, false, pf, excludeTargetId, livePalObs);
        if (safety.blocked) {
          // Nếu đang tiến tới cửa thang máy mà gặp xe phía trước đang xếp hàng chờ cùng thang đó -> chỉ chuyển sang xếp hàng khi đã nằm ngoài hành lang cửa ra (lat >= 0.95m hoặc dPortal >= 1.65m)!
          if (agv.flowState === 'ELEV_APPROACH' && safety.reason === 'vehicle' && safety.blocker && agv.elevRide) {
            const elevQ = this.elevators.get(agv.elevRide.elevId);
            const dPortal = Math.hypot(agv.elevRide.entryApronM.x - agv.curPosM.x, agv.elevRide.entryApronM.z - agv.curPosM.z);
            const latFromDoor = elevQ
              ? Math.abs((agv.curPosM.x - elevQ.centerXZ.x) * elevQ.axisX.x + (agv.curPosM.z - elevQ.centerXZ.z) * elevQ.axisX.z)
              : 0;
            if (elevQ && elevQ.queue.includes(safety.blocker.part.id) && dPortal <= 4.2 && (latFromDoor >= 0.95 || dPortal >= 1.65)) {
              agv.activeRoute = null;
              agv.yieldTimer = 0;
              agv.elevReadyToBoard = true;
              agv.flowState = 'ELEV_WAIT_CABIN';
              agv.statusText = `⏳ Xếp hàng chờ thang ${elevQ.label}`;
              continue;
            }
          }
          agv.statusText = safety.reason === 'op'
            ? '⚠️ Nhường đường OP'
            : safety.reason === 'vehicle'
              ? '⚠️ Nhường xe khác'
              : '⛔ Vướng vật cản · Đang tìm đường vòng';
          agv.yieldTimer = (agv.yieldTimer || 0) + dt;

          // Phá livelock đối đầu 2 xe AGV bằng ưu tiên xác định: Xe đang chở hàng > Xe không tải > ID nhỏ hơn.
          // Xe ưu tiên thấp chủ động né sớm (0.30s); xe ưu tiên cao giữ làn chờ tới 1.15s mới né!
          let yieldThreshold = 0.55;
          let lowerPriorityYield = false;
          if (safety.reason === 'vehicle' && safety.blocker) {
            const agvLoaded = Boolean(agv.carryingCargo);
            const blkLoaded = Boolean(safety.blocker.carryingCargo);
            const agvHasPriority = (agvLoaded !== blkLoaded)
              ? agvLoaded
              : (String(agv.part?.id || '') < String(safety.blocker.part?.id || ''));
            if (agvHasPriority) {
              yieldThreshold = 1.15;
              agv.statusText = '⏸ Giữ làn ưu tiên · Chờ xe đối diện tránh';
            } else {
              yieldThreshold = 0.30;
              lowerPriorityYield = true;
              agv.statusText = '↪️ Nhường ưu tiên · Tránh xe đối diện';
            }
          }

          if (
            (safety.reason === 'op' || safety.reason === 'vehicle' || safety.reason === 'obstacle' || safety.reason === 'wall' || safety.reason === 'keepout') &&
            agv.yieldTimer >= yieldThreshold &&
            !(agv._detourBackoffUntil && simTime < agv._detourBackoffUntil) &&
            pf
          ) {
            const goalPt = rt.pts[rt.pts.length - 1];
            const dynOps = getDynOps(lvId, agv?.pusherOpId || null);
            const filteredLivePal = excludeTargetId ? livePalObs.filter(po => po.id !== excludeTargetId) : livePalObs;
            const dynAvoid = [...dynOps, ...filteredLivePal];
            if (safety.reason === 'vehicle' && safety.blocker?.curPosM) {
              dynAvoid.push({ x: safety.blocker.curPosM.x, z: safety.blocker.curPosM.z, radiusM: 1.75 });
            } else if (safety.reason === 'op' && safety.blocker?.curPos) {
              // Khi đã dừng nhường quá ngưỡng mà OP đang bận thao tác chưa tránh kịp -> cho phép lách vòng qua OP với biên an toàn >= minSafeOp
              dynAvoid.push({ x: safety.blocker.curPos.x, z: safety.blocker.curPos.z, radiusM: 1.48 });
            }
            const routeStartsBlocked = (pts) => {
              if (!pts || pts.length < 2) return true;
              let pNext = null;
              for (let pi = 1; pi < pts.length; pi++) {
                if (Math.hypot(pts[pi].x - agv.curPosM.x, pts[pi].z - agv.curPosM.z) > 0.04) {
                  pNext = pts[pi];
                  break;
                }
              }
              if (!pNext) return true;
              const sdx = pNext.x - agv.curPosM.x;
              const sdz = pNext.z - agv.curPosM.z;
              const sl = Math.hypot(sdx, sdz) || 1;
              const probeLen = Math.min(0.45, sl);
              const probe = { x: agv.curPosM.x + (sdx / sl) * probeLen, y: agv.baseY, z: agv.curPosM.z + (sdz / sl) * probeLen };
              return this._checkSafetyClearance(agv, probe, sdx / sl, sdz / sl, lvAgvs, lvOps, false, pf, excludeTargetId, livePalObs).blocked;
            };

            let detour = pf.findPath(agv.curPosM, goalPt, agv.baseY, dynAvoid, 30000);
            // Nếu né trực tiếp không tìm được hoặc bước đầu vẫn đi đâm vào hướng bị chặn -> xóa ngay detour bị chặn trước khi thử bước né ngang vuông góc
            const detourStartsBlocked = Boolean(detour?.found && routeStartsBlocked(detour.ptsWorldM));
            if (!detour?.found || detourStartsBlocked) {
              detour = null;
              if (safety.reason === 'vehicle' || safety.reason === 'op' || safety.reason === 'obstacle') {
                const perpX = -(dz / dLen);
                const perpZ = dx / dLen;
                const sideOrder = lowerPriorityYield ? [1.25, -1.25, 1.85, -1.85] : [-1.25, 1.25, -1.85, 1.85];
                for (const lat of sideOrder) {
                  const sidePt = {
                    x: agv.curPosM.x + perpX * lat,
                    y: agv.baseY,
                    z: agv.curPosM.z + perpZ * lat
                  };
                  const leg1 = pf.findPath(agv.curPosM, sidePt, agv.baseY, dynAvoid, 12000);
                  if (!leg1?.found) continue;
                  const leg2 = pf.findPath(sidePt, goalPt, agv.baseY, dynAvoid, 30000);
                  if (leg2?.found) {
                    detour = { found: true, ptsWorldM: [...leg1.ptsWorldM, ...leg2.ptsWorldM.slice(1)] };
                    break;
                  }
                }
              }
            }
            if (detour && detour.found) {
              const newComp = computePathLengths(detour.ptsWorldM);
              agv.activeRoute = { pts: detour.ptsWorldM, cum: newComp.cum, total: newComp.total };
              agv.distM = 0;
              agv.yieldTimer = 0;
              agv._detourBackoffSec = 0;
              agv._detourBackoffUntil = 0;
              agv._detourProgressAnchorM = { x: agv.curPosM.x, z: agv.curPosM.z };
              agv.statusText = '↪️ Đi vòng tránh vật cản';
            } else {
              // Giãn nhịp cấp số nhân (0.8 -> 1.6 -> 3.2 -> 6.0s) để triệt tiêu gai CPU A* khi lối đi đang bị kẹt hoàn toàn
              const nextBackoff = agv._detourBackoffSec ? Math.min(6.0, agv._detourBackoffSec * 2) : 0.8;
              agv._detourBackoffSec = nextBackoff;
              agv._detourBackoffUntil = simTime + nextBackoff;
              agv._detourProgressAnchorM = { x: agv.curPosM.x, z: agv.curPosM.z };
              agv.yieldTimer = 0;
            }
          }
          continue;
        }
        agv.yieldTimer = 0;

        agv.isMovingNow = true;
        agv.distM = candDist;
        agv.distanceM += stepM;
        const pos = sampleSpline(rt.pts, rt.cum, agv.distM);
        agv.curPosM = { ...pos };
        if (agv._detourBackoffSec > 0 || agv._detourBackoffUntil > 0) {
          const anc = agv._detourProgressAnchorM;
          if (!anc || Math.hypot(agv.curPosM.x - anc.x, agv.curPosM.z - anc.z) > 0.15) {
            agv._detourBackoffSec = 0;
            agv._detourBackoffUntil = 0;
            agv._detourProgressAnchorM = null;
          }
        }
        if (Math.hypot(dx, dz) > 1e-4) agv.yawRad = Math.atan2(dx, dz);
        if (agv.flowState === 'ELEV_APPROACH' && agv.elevRide) {
          const dApron = Math.hypot(agv.elevRide.entryApronM.x - agv.curPosM.x, agv.elevRide.entryApronM.z - agv.curPosM.z);
          agv.elevReadyToBoard = dApron <= 3.2;
        }

        if (agv.distM >= rt.total - 1e-3) {
          if (agv.flowState === 'ELEV_APPROACH') {
            agv.activeRoute = null;
            agv.elevReadyToBoard = true;
            agv.flowState = 'ELEV_WAIT_CABIN';
            agv.statusText = `⏳ Chờ thang máy ${agv.elevRide?.elevLabel || 'E1'}`;
          } else if (agv.flowState === 'DRIVE_TO_WAIT_AISLE') {
            agv.activeRoute = null;
            agv.liftAction = 0;
            agv._waitClearBackoff = 0.75;
            agv.waitTimer = 0.75;
            agv.flowState = 'WAIT_CLEAR_ENTRY';
            agv.statusText = `⏸ Đứng chờ trên đường chính (Không có lối vào ${agv.mission?.sourceLabel || 'Pallet'})`;
          } else if (agv.flowState === 'DRIVE_TO_PICK') {
            agv.liftAction = 0;
            agv.dockBlockedSec = 0;
            agv.flowState = 'DOCK_IN_PICK';
            agv.statusText = `Căn càng vào gầm ${agv.mission?.sourceLabel || ''}`;
          } else if (agv.flowState === 'RETURNING_HOME') {
            agv.activeRoute = null;
            agv.flowState = 'IDLE';
            agv.statusText = 'Đỗ tại HOME';
          } else {
            const stepNd = agv.mission?.chain?.steps?.[agv.mission.stepIndex];
            if (agv.currentStepDest?.slot) {
              agv.curPosM.x = agv.currentStepDest.slot.vehStopPosM.x;
              agv.curPosM.z = agv.currentStepDest.slot.vehStopPosM.z;
              agv.yawRad = agv.currentStepDest.slot.dropYawRad;
            }
            const tierNum = (agv.currentStepDest?.slot?.tierIdx ?? 0) + 1;
            agv.flowState = 'STEP_ACTION';
            agv.stepTotalWaitSec = Math.max(0.3, Number(stepNd?.dwellSec ?? agv.loadTimeSec));
            agv.waitTimer = agv.stepTotalWaitSec;
            agv.statusText = tierNum === 2
              ? `Nâng chồng tầng 2 tại ${agv.currentTargetLabel || 'Đích'}`
              : `Hạ tại ${agv.currentTargetLabel || 'Đích'}`;
          }
        }
      } else if (agv.flowState === 'DOCK_IN_PICK') {
        const dp = agv.mission?.dockPlan;
        if (!dp) {
          agv.flowState = 'LOADING';
          agv.waitTimer = agv.loadTimeSec;
          continue;
        }
        // 1. Xoay thẳng góc vuông vào đúng cửa khe Pallet
        let yawDiff = dp.entryYawRad - agv.yawRad;
        while (yawDiff > Math.PI) yawDiff -= Math.PI * 2;
        while (yawDiff < -Math.PI) yawDiff += Math.PI * 2;
        if (Math.abs(yawDiff) > 0.05) {
          const turnStep = Math.sign(yawDiff) * Math.min(Math.abs(yawDiff), 3.6 * dt);
          agv.yawRad += turnStep;
          continue;
        }
        agv.yawRad = dp.entryYawRad;

        // 2. Tiến thẳng chậm rãi đưa càng / bàn nâng chui vào đúng khe gầm Pallet!
        const dx = dp.dockPosM.x - agv.curPosM.x;
        const dz = dp.dockPosM.z - agv.curPosM.z;
        const rem = Math.hypot(dx, dz);
        const creepSpd = Math.min(0.65, Math.max(0.35, agv.speed * 0.50));
        const stepM = creepSpd * dt;
        const safety = this._checkSafetyClearance(
          agv,
          { x: agv.curPosM.x + (rem > 1e-4 ? (dx / rem) * Math.min(rem, stepM) : 0), y: agv.baseY, z: agv.curPosM.z + (rem > 1e-4 ? (dz / rem) * Math.min(rem, stepM) : 0) },
          -dp.outwardX,
          -dp.outwardZ,
          agvsByLv.get(lvId) || [],
          operatorsByLv.get(lvId) || [],
          true
        );
        if (safety.blocked) {
          agv.dockBlockedSec = (agv.dockBlockedSec || 0) + dt;
          if (agv.dockBlockedSec >= 6.0) {
            agv.dockBlockedSec = 0;
            const srcId = agv.mission?.sourceContainerId;
            if (srcId) {
              if (!agv.carryingCargo) this.claimedContainerIds.delete(srcId);
              this._unreachableUntilByKey.set(`${agv.part.id}::${srcId}`, simTime + 5.0);
            }
            if (dp?.stagingPosM && (!pf || !pf.isFootprintBlocked(dp.stagingPosM.x, dp.stagingPosM.z, 0.36, srcId).blocked)) {
              agv.curPosM.x = dp.stagingPosM.x;
              agv.curPosM.z = dp.stagingPosM.z;
            }
            if (!agv.carryingCargo) {
              agv.liftAction = 0;
              agv.mission = null;
              agv.activeRoute = null;
              agv.flowState = 'IDLE';
              agv.statusText = 'Chờ lệnh Flow';
            } else {
              agv.flowState = 'BACK_OUT_PICK';
            }
            continue;
          }
          agv.statusText = '⚠️ Nhường OP trước khi vào khe';
          continue;
        }
        agv.dockBlockedSec = 0;
        if (rem <= stepM + 0.015) {
          agv.curPosM.x = dp.dockPosM.x;
          agv.curPosM.z = dp.dockPosM.z;
          const srcId = agv.mission?.sourceContainerId;
          const cnt = srcId ? containersMap.get(srcId) : null;
          const trigSpec = agv.mission?.chain?.trigger || { condition: agv.mission?.condition || 'full' };
          const stillReady = Boolean(cnt && this._matchesTriggerCondition(cnt, trigSpec, containersMap));
          if (!stillReady || agv.carryingCargo) {
            if (srcId && !agv.carryingCargo) this.claimedContainerIds.delete(srcId);
            if (!agv.carryingCargo) {
              agv.mission = null;
              agv.activeRoute = null;
              agv.flowState = 'IDLE';
              agv.statusText = 'Chờ lệnh Flow';
              continue;
            }
          }
          if (cnt && agv.mission.condition !== 'empty') {
            // Bắt đầu nhấc toàn bộ CẢ PALLET + CÁC THÙNG CON đi cùng xe!
            const lifted = this._beginPhysicalPalletLift(agv, cnt, srcId, dp, containersMap, simTime);
            if (!lifted) {
              if (srcId) this.claimedContainerIds.delete(srcId);
              agv.mission = null;
              agv.activeRoute = null;
              agv.flowState = 'IDLE';
              agv.statusText = 'Chờ lệnh Flow';
              continue;
            }
            livePalObsByLv.delete(lvId);
          }
          agv.flowState = 'LOADING';
          agv.waitTimer = agv.loadTimeSec;
          agv.statusText = `Đang nâng cả ${agv.mission?.sourceLabel || 'Pallet'}`;
        } else {
          agv.isMovingNow = true;
          agv.curPosM.x += (dx / rem) * stepM;
          agv.curPosM.z += (dz / rem) * stepM;
          agv.distanceM += stepM;
        }
      } else if (agv.flowState === 'LOADING') {
        const prof = getVehicleLiftProfile(agv.part);
        const strokeM = prof.liftStrokeM;
        agv.waitTimer -= dt;
        const p = 1 - Math.max(0, agv.waitTimer / Math.max(0.2, agv.loadTimeSec));
        agv.liftAction = p * strokeM;
        if (agv.waitTimer <= 0) {
          agv.liftAction = strokeM;
          const srcId = agv.mission?.sourceContainerId;
          const cnt = srcId ? containersMap.get(srcId) : null;
          if (cnt && agv.mission.condition === 'empty') {
            if (this.containerWaitStart.has(srcId)) {
              const waited = Math.max(0, simTime - this.containerWaitStart.get(srcId));
              this.totalWaitSec += waited;
              this.totalWaitSamples += 1;
              if (waited > this.maxWaitSec) this.maxWaitSec = waited;
              this.containerWaitStart.delete(srcId);
            }
            clearContainerTree(srcId, containersMap, 'refill');
            agv.carryingCargo = null;
            agv.liftAction = 0;
          }
          if (agv.mission?.dockPlan) {
            agv.dockBlockedSec = 0;
            agv.flowState = 'BACK_OUT_PICK';
            agv.statusText = `Lùi ra cùng ${agv.mission?.sourceLabel || 'Pallet'}`;
          } else {
            if (srcId && !agv.carryingCargo) this.claimedContainerIds.delete(srcId);
            this._advanceVehicleToNextStep(agv, factory, containersMap, computePathLengths, operators);
          }
        }
      } else if (agv.flowState === 'BACK_OUT_PICK') {
        const dp = agv.mission?.dockPlan;
        if (!dp) {
          if (agv.mission?.sourceContainerId && !agv.carryingCargo) this.claimedContainerIds.delete(agv.mission.sourceContainerId);
          this._advanceVehicleToNextStep(agv, factory, containersMap, computePathLengths, operators);
          continue;
        }
        // Giữ nguyên hướng mặt nhìn vào Pallet trong khi lùi thẳng khỏi khe ra lối đi!
        agv.yawRad = dp.entryYawRad;
        const dx = dp.stagingPosM.x - agv.curPosM.x;
        const dz = dp.stagingPosM.z - agv.curPosM.z;
        const rem = Math.hypot(dx, dz);
        const backSpd = Math.min(0.65, Math.max(0.35, agv.speed * 0.50));
        const stepM = backSpd * dt;
        if (rem <= stepM + 0.015) {
          agv.dockBlockedSec = 0;
          agv.curPosM.x = dp.stagingPosM.x;
          agv.curPosM.z = dp.stagingPosM.z;
          if (agv.mission?.sourceContainerId && !agv.carryingCargo) this.claimedContainerIds.delete(agv.mission.sourceContainerId);
          this._advanceVehicleToNextStep(agv, factory, containersMap, computePathLengths, operators);
        } else {
          const nextPt = { x: agv.curPosM.x + (dx / rem) * stepM, y: agv.baseY, z: agv.curPosM.z + (dz / rem) * stepM };
          const lvAgvsBack = agvsByLv.get(lvId) || [];
          const lvOpsBack = operatorsByLv.get(lvId) || [];
          const safety = this._checkSafetyClearance(agv, nextPt, dp.outwardX, dp.outwardZ, lvAgvsBack, lvOpsBack, true);
          if (safety.blocked) {
            agv.dockBlockedSec = (agv.dockBlockedSec || 0) + dt;
            if (agv.dockBlockedSec >= 6.0) {
              agv.dockBlockedSec = 0;
              const srcId = agv.mission?.sourceContainerId;
              if (srcId) {
                this._unreachableUntilByKey.set(`${agv.part.id}::${srcId}`, simTime + 5.0);
              }
              let escapePos = { x: dp.stagingPosM.x, z: dp.stagingPosM.z };
              const latX = -dp.outwardZ;
              const latZ = dp.outwardX;
              for (const latOff of [0, 0.75, -0.75, 1.25, -1.25]) {
                const cx = dp.stagingPosM.x + latX * latOff;
                const cz = dp.stagingPosM.z + latZ * latOff;
                if (pf && pf.isBlockedAt(cx, cz, 0.36, srcId)) continue;
                const opHit = lvOpsBack.some(o => o?.curPos && Math.hypot(o.curPos.x - cx, o.curPos.z - cz) < 0.65);
                const agvHit = lvAgvsBack.some(o => o !== agv && Math.hypot(o.curPosM.x - cx, o.curPosM.z - cz) < 0.85);
                if (!opHit && !agvHit) {
                  escapePos = { x: cx, z: cz };
                  break;
                }
              }
              agv.curPosM.x = escapePos.x;
              agv.curPosM.z = escapePos.z;
              if (!agv.carryingCargo) {
                if (srcId) this.claimedContainerIds.delete(srcId);
                agv.liftAction = 0;
                agv.mission = null;
                agv.activeRoute = null;
                agv.flowState = 'IDLE';
                agv.statusText = 'Chờ lệnh Flow';
              } else {
                this._advanceVehicleToNextStep(agv, factory, containersMap, computePathLengths, operators);
              }
              continue;
            }
            agv.statusText = '⚠️ Nhường đường OP khi lùi';
            continue;
          }
          agv.dockBlockedSec = 0;
          agv.isMovingNow = true;
          agv.curPosM.x = nextPt.x;
          agv.curPosM.z = nextPt.z;
          agv.distanceM += stepM;
        }
      } else if (agv.flowState === 'WAIT_DROP_SPACE') {
        agv.waitTimer = (agv.waitTimer || 0) - dt;
        if (agv.waitTimer <= 0) {
          this._advanceVehicleToNextStep(agv, factory, containersMap, computePathLengths, operators);
        }
      } else if (agv.flowState === 'STEP_ACTION') {
        const prof = getVehicleLiftProfile(agv.part);
        const slot = agv.currentStepDest?.slot || null;
        const targetDropLiftM = slot ? Math.max(0, slot.dropY - agv.baseY) : 0;
        const transitLiftM = prof.liftStrokeM;
        const totalW = Math.max(0.3, agv.stepTotalWaitSec || agv.loadTimeSec || 1.2);
        agv.waitTimer -= dt;
        const prog = 1 - Math.max(0, agv.waitTimer / totalW);
        if (agv.carryingCargo) {
          if (targetDropLiftM > transitLiftM) {
            // Xe nâng nâng khung lên cao để chồng sang Tầng 2 rồi hạ nhẹ lên mặt Tầng 1!
            const peakM = targetDropLiftM + 0.04;
            agv.liftAction = prog < 0.55
              ? transitLiftM + (peakM - transitLiftM) * (prog / 0.55)
              : peakM - (peakM - targetDropLiftM) * ((prog - 0.55) / 0.45);
          } else {
            agv.liftAction = transitLiftM * (1 - prog) + targetDropLiftM * prog;
          }
        } else {
          agv.liftAction = 0;
        }

        if (agv.waitTimer <= 0) {
          const stepNd = agv.mission?.chain?.steps?.[agv.mission.stepIndex];
          const dest = agv.currentStepDest;
          if (stepNd?.action !== 'pass' && agv.carryingCargo) {
            const cargo = agv.carryingCargo;
            const rootCnt = cargo.rootContainerId ? containersMap.get(cargo.rootContainerId) : null;
            const dropPosM = slot
              ? { x: slot.slotX, y: slot.dropY, z: slot.slotZ }
              : (rootCnt?.curWorldPosM ? { ...rootCnt.curWorldPosM, y: cargo.deckBaseY ?? agv.baseY } : { ...agv.curPosM });
            const dropRotY = slot ? slot.slotRotY : (rootCnt?.curRotY ?? 0);

            if (slot?.tierEntry && (rootCnt || !cargo.rootContainerId)) {
              slot.tierEntry.placed = true;
              livePalObsByLv.delete(lvId);
            } else if (slot?.tierEntry) {
              slot.tierEntry.placed = false;
              this._releaseReservedZoneSlots(agv.part.id);
            }
            const isContainerTransfer = dest?.kind === 'container' && Boolean(dest.ref);
            if (dest?.kind === 'zone_5s' && dest.id) {
              this.zoneDeliveredCounts.set(dest.id, (this.zoneDeliveredCounts.get(dest.id) || 0) + 1);
            } else if (isContainerTransfer) {
              const availCap = dest.ref.capacity > 0
                ? Math.max(0, dest.ref.capacity - (dest.ref.storedCount || 0))
                : cargo.units;
              const addedUnits = Math.min(cargo.units, availCap > 0 ? availCap : cargo.units);
              dest.ref.storedCount = dest.ref.capacity > 0
                ? Math.min(dest.ref.capacity, (dest.ref.storedCount || 0) + addedUnits)
                : ((dest.ref.storedCount || 0) + addedUnits);
              dest.ref.fullBatches = (dest.ref.fullBatches || 0) + 1;
              dest.ref.statusText = dest.ref.capacity > 0
                ? `Nhận từ xe (${dest.ref.storedCount}/${dest.ref.capacity})`
                : `Nhận từ xe (${dest.ref.storedCount})`;
            }

            if (stepNd?.action !== 'unload_reset' && !isContainerTransfer && rootCnt) {
              // Mặc định ('move_only'): Pallet / Bàn kệ rời hẳn khỏi vị trí chuyền và đặt cố định, ngay ngắn (tối đa 2 tầng) tại điểm tập kết!
              const dropLvId = this._getAgvLevelId(agv);
              this.claimedContainerIds.delete(cargo.rootContainerId);
              if (agv.mission?.sourceContainerId) this.claimedContainerIds.delete(agv.mission.sourceContainerId);
              this.containerWaitStart.delete(cargo.rootContainerId);
              rootCnt.carriedByAgvId = null;
              rootCnt.movedAway = true;
              rootCnt.currentLevelId = dropLvId;
              rootCnt.curWorldPosM = { ...dropPosM };
              rootCnt.curRotY = dropRotY;
              rootCnt.worldCenter = { x: dropPosM.x, y: dropPosM.y + (rootCnt.localItemY || 0.12), z: dropPosM.z };
              const tierTxt = slot && slot.tierIdx === 1 ? ' · Tầng 2' : '';
              rootCnt.statusText = `Tại ${dest?.label || 'Đích'}${tierTxt} (${cargo.units} sp)`;
              const cosD = Math.cos(dropRotY);
              const sinD = Math.sin(dropRotY);
              for (const ch of cargo.carriedChildren || []) {
                const cNode = containersMap.get(ch.id);
                if (cNode) {
                  cNode.carriedByAgvId = null;
                  cNode.movedAway = true;
                  cNode.currentLevelId = dropLvId;
                  cNode.curWorldPosM = {
                    x: dropPosM.x + (ch.relX * cosD + ch.relZ * sinD),
                    y: dropPosM.y + ch.relY,
                    z: dropPosM.z + (-ch.relX * sinD + ch.relZ * cosD)
                  };
                  cNode.curRotY = dropRotY + ch.relRotY;
                  cNode.worldCenter = { x: cNode.curWorldPosM.x, y: cNode.curWorldPosM.y + (cNode.localItemY || 0.12), z: cNode.curWorldPosM.z };
                }
              }
              agv.pendingPlacedCargo = {
                rootContainerId: cargo.rootContainerId,
                carriedChildren: cargo.carriedChildren || [],
                dropPosM: { ...dropPosM },
                dropRotY,
                levelId: dropLvId
              };
              livePalObsByLv.delete(dropLvId);
            } else if (rootCnt) {
              // Chế độ tùy chọn 'unload_reset': Để lại bản sao 3D ngay ngắn (hỗ trợ 2 tầng) & cấp lại Pallet rỗng tại chuyền
              if (dest?.kind === 'zone_5s' || dest?.kind === 'part') {
                const cloneEntry = {
                  rootContainerId: cargo.rootContainerId,
                  carriedChildren: cargo.carriedChildren || [],
                  dropPosM: { ...dropPosM },
                  dropRotY,
                  levelId: this._getAgvLevelId(agv)
                };
                agv.pendingDeliveredClone = cloneEntry;
                if (!Array.isArray(agv.pendingDeliveredClones)) {
                  agv.pendingDeliveredClones = [];
                }
                while (agv.pendingDeliveredClones.length >= this.maxDeliveredVisuals) {
                  agv.pendingDeliveredClones.shift();
                }
                agv.pendingDeliveredClones.push(cloneEntry);
                this._recordDeliveredVisual(cloneEntry);
              }
              clearContainerTree(cargo.rootContainerId, containersMap, 'unload');
              this.claimedContainerIds.delete(cargo.rootContainerId);
              if (agv.mission?.sourceContainerId) this.claimedContainerIds.delete(agv.mission.sourceContainerId);
              this.containerWaitStart.delete(cargo.rootContainerId);
              const restoreLvId = rootCnt.part.levelId || 'lv-1';
              const restorePos = this._resolveNonOverlappingRestorePos(rootCnt, containersMap, restoreLvId);
              if (rootCnt.homePosM && (restorePos.x !== rootCnt.homePosM.x || restorePos.z !== rootCnt.homePosM.z)) {
                rootCnt.linkedOpId = null;
              }
              rootCnt.carriedByAgvId = null;
              rootCnt.movedAway = false;
              rootCnt.placedByPacker = false;
              rootCnt.replenishedByPacker = false;
              rootCnt.currentLevelId = restoreLvId;
              rootCnt.curWorldPosM = { ...restorePos };
              rootCnt.curRotY = rootCnt.homeRotY;
              rootCnt.worldCenter = { x: restorePos.x, y: restorePos.y + (rootCnt.localItemY || 0.12), z: restorePos.z };
              const restoredCartons = [];
              for (const ch of cargo.carriedChildren || []) {
                const cNode = containersMap.get(ch.id);
                if (cNode) {
                  cNode.carriedByAgvId = null;
                  cNode.movedAway = false;
                  cNode.currentLevelId = cNode.part.levelId || 'lv-1';
                  cNode.curWorldPosM = { ...cNode.homePosM };
                  cNode.curRotY = cNode.homeRotY;
                  cNode.worldCenter = { x: cNode.homePosM.x, y: cNode.homePosM.y + (cNode.localItemY || 0.12), z: cNode.homePosM.z };
                  if (cNode.unlinkedByPacker) {
                    cNode.unlinkedByPacker = false;
                    cNode.placedByPacker = false;
                    cNode.parentContainerId = null;
                    if (Array.isArray(rootCnt.childContainerIds)) {
                      rootCnt.childContainerIds = rootCnt.childContainerIds.filter(x => x !== ch.id);
                    }
                    if (cNode._packerPrevOutOpId) {
                      cNode.part.linkedOpId = cNode._packerPrevOutOpId;
                      cNode.linkedOpId = cNode._packerPrevOutOpId;
                      restoredCartons.push({ cid: ch.id, outOpId: cNode._packerPrevOutOpId });
                    }
                  }
                }
              }
              agv.pendingRestoreStationPallet = {
                rootContainerId: cargo.rootContainerId,
                carriedChildren: cargo.carriedChildren || [],
                restoredCartons,
                restorePos: { ...restorePos }
              };
              livePalObsByLv.delete(lvId);
              livePalObsByLv.delete(restoreLvId);
            } else {
              if (cargo.rootContainerId) {
                this.claimedContainerIds.delete(cargo.rootContainerId);
                this.containerWaitStart.delete(cargo.rootContainerId);
              }
              if (agv.mission?.sourceContainerId) {
                this.claimedContainerIds.delete(agv.mission.sourceContainerId);
              }
            }
            agv.carryingCargo = null;
            agv.liftAction = 0;
            // Nếu xe có càng vừa hạ Pallet xuống ô tập kết -> lùi thẳng rút càng ra khỏi gầm Pallet mới đặt trước khi quay đầu chạy đi!
            const usedForkSlot = Boolean(slot && getVehicleLiftProfile(agv.part).hasForks);
            if (!agv.mission) {
              agv.flowState = 'IDLE';
              agv.activeRoute = null;
              continue;
            }
            agv.mission.stepIndex += 1;
            if (usedForkSlot) {
              const outDist = 0.85;
              agv.backOutDropGoal = {
                x: agv.curPosM.x - Math.sin(slot.dropYawRad) * outDist,
                y: agv.baseY,
                z: agv.curPosM.z - Math.cos(slot.dropYawRad) * outDist,
                yawRad: slot.dropYawRad
              };
              agv.flowState = 'BACK_OUT_DROP';
              agv.statusText = `Rút càng khỏi ${dest?.label || 'Pallet'}`;
              continue;
            }
            this._advanceVehicleToNextStep(agv, factory, containersMap, computePathLengths, operators);
            continue;
          }
          if (!agv.mission) {
            agv.flowState = 'IDLE';
            agv.activeRoute = null;
            continue;
          }
          agv.mission.stepIndex += 1;
          this._advanceVehicleToNextStep(agv, factory, containersMap, computePathLengths, operators);
        }
      } else if (agv.flowState === 'BACK_OUT_DROP') {
        const bg = agv.backOutDropGoal;
        if (!bg) {
          this._advanceVehicleToNextStep(agv, factory, containersMap, computePathLengths, operators);
          continue;
        }
        agv.yawRad = bg.yawRad;
        const dx = bg.x - agv.curPosM.x;
        const dz = bg.z - agv.curPosM.z;
        const rem = Math.hypot(dx, dz);
        const backSpd = Math.min(0.65, Math.max(0.35, agv.speed * 0.50));
        const stepM = backSpd * dt;
        if (rem <= stepM + 0.015) {
          agv.curPosM.x = bg.x;
          agv.curPosM.z = bg.z;
          agv.backOutDropGoal = null;
          this._advanceVehicleToNextStep(agv, factory, containersMap, computePathLengths, operators);
        } else {
          const nextPt = { x: agv.curPosM.x + (dx / rem) * stepM, y: agv.baseY, z: agv.curPosM.z + (dz / rem) * stepM };
          const safety = this._checkSafetyClearance(agv, nextPt, dx / rem, dz / rem, agvsByLv.get(lvId) || [], operatorsByLv.get(lvId) || [], true);
          if (safety.blocked) {
            agv.statusText = '⚠️ Nhường đường khi rút càng';
            continue;
          }
          agv.isMovingNow = true;
          agv.curPosM.x = nextPt.x;
          agv.curPosM.z = nextPt.z;
          agv.distanceM += stepM;
        }
      } else if (agv.flowState === 'ELEV_WAIT_CABIN') {
        const er = agv.elevRide;
        const elev = er ? this.elevators.get(er.elevId) : null;
        if (!er || !elev) {
          this._snapAgvToCurrentLevelFloor(agv, factory, containersMap);
          this._cleanupAgvFromElevators(agv.part.id);
          agv.elevRide = null;
          this._advanceVehicleToNextStep(agv, factory, containersMap, computePathLengths, operators);
          continue;
        }
        agv.elevReadyToBoard = true;
        if (!elev.queue.includes(agv.part.id)) elev.queue.push(agv.part.id);
        if (!elev.occupantAgvId) {
          this._selectNextElevatorOccupant(elev);
        }
        if (elev.occupantAgvId === agv.part.id) {
          const activeDoorSec = Math.max(0.2, Number(er.explicitDoorSec ?? elev.doorDelaySec ?? er.doorDelaySec ?? 1.0));
          const activeDoorRate = 1 / activeDoorSec;
          const dy = er.fromY - elev.cabinY;
          if (Math.abs(dy) > 0.008) {
            if (elev.doorOpen > 1e-3) {
              elev.doorOpen = Math.max(0, elev.doorOpen - activeDoorRate * dt);
              const remSec = Math.max(0, elev.doorOpen * activeDoorSec);
              agv.statusText = `🛗 Đang đóng cửa thang ${elev.label} (${remSec.toFixed(1)}s)`;
            } else {
              elev.doorOpen = 0;
              const moveY = Math.sign(dy) * Math.min(Math.abs(dy), elev.speedM_s * dt);
              elev.cabinY += moveY;
              const passLv = this._resolveLevelAtElevationM(factory, elev.cabinY, elev.fromLevelId);
              elev.currentLevelId = passLv.id;
              agv.statusText = `⏳ Thang ${elev.label} đang đón · T${passLv.orderNum} (+${elev.cabinY.toFixed(1)}m)`;
            }
          } else {
            elev.cabinY = er.fromY;
            elev.currentLevelId = er.fromLevelId;
            if (elev.doorOpen < 1 - 1e-3) {
              elev.doorOpen = Math.min(1, elev.doorOpen + activeDoorRate * dt);
              const remSec = Math.max(0, (1 - elev.doorOpen) * activeDoorSec);
              agv.statusText = `🛗 Đang mở cửa thang ${elev.label} (${remSec.toFixed(1)}s)`;
            }
            if (elev.doorOpen >= 1 - 1e-3) {
              elev.doorOpen = 1;
              let exitingDoorwayVeh = null;
              for (const other of agvsByLv.get(er.fromLevelId) || []) {
                if (other === agv || other.flowState === 'ELEV_WAIT_CABIN' || other.flowState === 'ELEV_APPROACH' || other.flowState === 'ELEV_RIDE') {
                  continue;
                }
                const dAp = Math.hypot(other.curPosM.x - er.entryApronM.x, other.curPosM.z - er.entryApronM.z);
                const relX = other.curPosM.x - elev.centerXZ.x;
                const relZ = other.curPosM.z - elev.centerXZ.z;
                const lx = Math.abs(relX * elev.axisX.x + relZ * elev.axisX.z);
                const lz = Math.abs(relX * elev.axisZ.x + relZ * elev.axisZ.z);
                if (dAp < 1.65 || (lx < 1.12 && lz < elev.halfW + 1.55)) {
                  exitingDoorwayVeh = other;
                  break;
                }
              }
              if (exitingDoorwayVeh) {
                this._nudgeWaiterClearOfPortal(agv, er, elev, pf, exitingDoorwayVeh, true, dt);
                agv.statusText = `⏳ Chờ cửa thang ${elev.label} thông thoáng`;
                continue;
              }
              const dSelfApron = Math.hypot(er.entryApronM.x - agv.curPosM.x, er.entryApronM.z - agv.curPosM.z);
              let closerFrontWaiter = null;
              let closerDist = dSelfApron - 0.15;
              for (const other of agvsByLv.get(er.fromLevelId) || []) {
                if (other === agv || other.flowState !== 'ELEV_WAIT_CABIN') continue;
                if (other.elevRide?.elevId !== er.elevId || other.elevRide?.fromLevelId !== er.fromLevelId) continue;
                const oAp = other.elevRide.entryApronM || er.entryApronM;
                const dO = Math.hypot(oAp.x - other.curPosM.x, oAp.z - other.curPosM.z);
                if (dO < closerDist) {
                  closerDist = dO;
                  closerFrontWaiter = other;
                }
              }
              if (closerFrontWaiter) {
                if (!elev.queue.includes(agv.part.id)) elev.queue.push(agv.part.id);
                if (!elev.queue.includes(closerFrontWaiter.part.id)) elev.queue.push(closerFrontWaiter.part.id);
                elev.occupantAgvId = closerFrontWaiter.part.id;
                const cfEr = closerFrontWaiter.elevRide;
                cfEr.boardPhase = Math.hypot(cfEr.entryApronM.x - closerFrontWaiter.curPosM.x, cfEr.entryApronM.z - closerFrontWaiter.curPosM.z) > 0.14
                  ? 'to_apron'
                  : 'in_cabin';
                closerFrontWaiter.flowState = 'ELEV_BOARD';
                const qPos = elev.queue.indexOf(agv.part.id) + 1;
                agv.statusText = `⏳ Nhường xe hàng trước vào thang ${elev.label} (#${qPos})`;
              } else {
                er.boardPhase = dSelfApron > 0.14 ? 'to_apron' : 'in_cabin';
                er.boardBlockedSec = 0;
                agv.flowState = 'ELEV_BOARD';
              }
            }
          }
        } else {
          if (elev.occupantAgvId && elev.occupantAgvId !== agv.part.id) {
            const occ = this._agvsById?.get(elev.occupantAgvId);
            const occLvId = occ ? (occ.currentLevelId || occ.part?.levelId || 'lv-1') : null;
            const occIsAlightingHere = Boolean(occ && occ.flowState === 'ELEV_ALIGHT' && er.fromLevelId === occ.elevRide?.toLevelId);
            const occIsBoardingHere = Boolean(occ && occ.flowState === 'ELEV_BOARD' && occLvId === er.fromLevelId);
            if (occIsAlightingHere || occIsBoardingHere) {
              this._nudgeWaiterClearOfPortal(agv, er, elev, pf, occ, occIsAlightingHere, dt);
            }
          } else {
            for (const other of agvsByLv.get(er.fromLevelId) || []) {
              if (other === agv || other.flowState === 'ELEV_WAIT_CABIN' || other.flowState === 'ELEV_APPROACH' || other.flowState === 'ELEV_RIDE') continue;
              if (Math.hypot(other.curPosM.x - er.entryApronM.x, other.curPosM.z - er.entryApronM.z) < 1.85) {
                this._nudgeWaiterClearOfPortal(agv, er, elev, pf, other, true, dt);
                break;
              }
            }
          }
          const qPos = elev.queue.indexOf(agv.part.id) + 1;
          agv.statusText = `⏳ Xếp hàng #${qPos} chờ thang ${elev.label}`;
        }
      } else if (agv.flowState === 'ELEV_BOARD') {
        const er = agv.elevRide;
        const elev = er ? this.elevators.get(er.elevId) : null;
        if (!er || !elev) {
          this._snapAgvToCurrentLevelFloor(agv, factory, containersMap);
          this._cleanupAgvFromElevators(agv.part.id);
          agv.elevRide = null;
          if (agv.mission || agv.carryingCargo) {
            this._advanceVehicleToNextStep(agv, factory, containersMap, computePathLengths, operators);
          } else {
            agv.flowState = 'IDLE';
          }
          continue;
        }
        elev.occupantAgvId = agv.part.id;
        elev.cabinY = er.fromY;
        elev.currentLevelId = er.fromLevelId;
        elev.doorOpen = 1;

        const targetXZ = er.boardPhase === 'to_apron' ? er.entryApronM : er.cabinStopXZ;
        const dx = targetXZ.x - agv.curPosM.x;
        const dz = targetXZ.z - agv.curPosM.z;
        const rem = Math.hypot(dx, dz);
        const desiredYaw = er.boardPhase === 'to_apron' && rem > 0.05
          ? Math.atan2(dx, dz)
          : er.boardYawRad;
        let yawDiff = desiredYaw - agv.yawRad;
        while (yawDiff > Math.PI) yawDiff -= Math.PI * 2;
        while (yawDiff < -Math.PI) yawDiff += Math.PI * 2;
        if (Math.abs(yawDiff) > 0.06) {
          agv.yawRad += Math.sign(yawDiff) * Math.min(Math.abs(yawDiff), 3.8 * dt);
          continue;
        }
        agv.yawRad = desiredYaw;

        const boardSpd = er.boardPhase === 'to_apron'
          ? agv.speed
          : Math.min(0.85, Math.max(0.42, agv.speed * 0.65));
        const stepM = boardSpd * dt;
        const candNext = {
          x: rem <= stepM + 0.015 ? targetXZ.x : (agv.curPosM.x + (dx / rem) * stepM),
          y: agv.baseY,
          z: rem <= stepM + 0.015 ? targetXZ.z : (agv.curPosM.z + (dz / rem) * stepM)
        };
        const boardLvId = this._getAgvLevelId(agv);
        let frontWaiterHandoff = null;
        let blockedByVeh = false;
        const dSelfApronBoard = Math.hypot(er.entryApronM.x - agv.curPosM.x, er.entryApronM.z - agv.curPosM.z);
        for (const other of agvsByLv.get(boardLvId) || []) {
          if (other === agv || this._getAgvLevelId(other) !== boardLvId || other.flowState === 'ELEV_RIDE') continue;
          const dNow = Math.hypot(other.curPosM.x - agv.curPosM.x, other.curPosM.z - agv.curPosM.z);
          const dNext = Math.hypot(other.curPosM.x - candNext.x, other.curPosM.z - candNext.z);
          if (dNext < 0.92 && dNext < dNow - 1e-4) {
            blockedByVeh = true;
            if (
              er.boardPhase === 'to_apron' &&
              other.flowState === 'ELEV_WAIT_CABIN' &&
              other.elevRide?.elevId === er.elevId &&
              other.elevRide?.fromLevelId === er.fromLevelId
            ) {
              const oAp = other.elevRide.entryApronM || er.entryApronM;
              const dOtherApron = Math.hypot(oAp.x - other.curPosM.x, oAp.z - other.curPosM.z);
              if (dOtherApron + 0.05 < dSelfApronBoard) {
                frontWaiterHandoff = other;
                break;
              }
            }
          }
        }
        if (frontWaiterHandoff) {
          if (!elev.queue.includes(agv.part.id)) elev.queue.push(agv.part.id);
          if (!elev.queue.includes(frontWaiterHandoff.part.id)) elev.queue.push(frontWaiterHandoff.part.id);
          elev.occupantAgvId = frontWaiterHandoff.part.id;
          er.boardPhase = 'to_apron';
          agv.elevReadyToBoard = true;
          agv.flowState = 'ELEV_WAIT_CABIN';
          const fbEr = frontWaiterHandoff.elevRide;
          fbEr.boardPhase = Math.hypot(fbEr.entryApronM.x - frontWaiterHandoff.curPosM.x, fbEr.entryApronM.z - frontWaiterHandoff.curPosM.z) > 0.14
            ? 'to_apron'
            : 'in_cabin';
          frontWaiterHandoff.flowState = 'ELEV_BOARD';
          agv.statusText = `⏳ Nhường xe hàng trước vào thang ${elev.label}`;
          continue;
        }
        if (blockedByVeh) {
          er.boardBlockedSec = (er.boardBlockedSec || 0) + dt;
          if (er.boardPhase === 'to_apron' && er.boardBlockedSec >= 0.45 && er.waitSpotM) {
            const bdx = er.waitSpotM.x - agv.curPosM.x;
            const bdz = er.waitSpotM.z - agv.curPosM.z;
            const bLen = Math.hypot(bdx, bdz);
            if (bLen > 0.08) {
              const retreatM = Math.min(bLen, 0.90 * dt);
              const rx = agv.curPosM.x + (bdx / bLen) * retreatM;
              const rz = agv.curPosM.z + (bdz / bLen) * retreatM;
              if (!pf || !pf.isBlockedAt(rx, rz, 0.34, elev.id)) {
                agv.curPosM.x = rx;
                agv.curPosM.z = rz;
              }
            }
          }
          agv.statusText = `⚠️ Chờ xe trước rời cửa thang ${elev.label}`;
          continue;
        }
        er.boardBlockedSec = 0;
        if (rem <= stepM + 0.015) {
          agv.curPosM.x = targetXZ.x;
          agv.curPosM.z = targetXZ.z;
          if (er.boardPhase === 'to_apron') {
            er.boardPhase = 'in_cabin';
          } else {
            agv.yawRad = er.boardYawRad;
            er.ridePhase = 'closing';
            agv.flowState = 'ELEV_RIDE';
            agv.statusText = `🛗 Đóng cửa thang ${elev.label}`;
          }
        } else {
          agv.isMovingNow = true;
          agv.curPosM.x = candNext.x;
          agv.curPosM.z = candNext.z;
          agv.distanceM += stepM;
          agv.statusText = `🛗 Đi vào cabin ${elev.label}`;
        }
      } else if (agv.flowState === 'ELEV_RIDE') {
        const er = agv.elevRide;
        const elev = er ? this.elevators.get(er.elevId) : null;
        if (!er || !elev) {
          this._snapAgvToCurrentLevelFloor(agv, factory, containersMap);
          this._cleanupAgvFromElevators(agv.part.id);
          agv.elevRide = null;
          if (agv.mission || agv.carryingCargo) {
            this._advanceVehicleToNextStep(agv, factory, containersMap, computePathLengths, operators);
          } else {
            agv.flowState = 'IDLE';
          }
          continue;
        }
        elev.occupantAgvId = agv.part.id;
        agv.curPosM.x = er.cabinStopXZ.x;
        agv.curPosM.z = er.cabinStopXZ.z;
        agv.yawRad = er.boardYawRad;

        const activeDoorSec = Math.max(0.2, Number(er.explicitDoorSec ?? elev.doorDelaySec ?? er.doorDelaySec ?? 1.0));
        const activeDoorRate = 1 / activeDoorSec;

        if (er.ridePhase === 'closing') {
          elev.doorOpen = Math.max(0, elev.doorOpen - activeDoorRate * dt);
          const remSec = Math.max(0, elev.doorOpen * activeDoorSec);
          agv.statusText = `🛗 Đang đóng cửa thang ${elev.label} (${remSec.toFixed(1)}s)`;
          if (elev.doorOpen <= 1e-3) {
            elev.doorOpen = 0;
            er.ridePhase = 'moving';
          }
        } else if (er.ridePhase === 'moving') {
          elev.doorOpen = 0;
          const dy = er.toY - elev.cabinY;
          const stepY = Math.sign(dy) * Math.min(Math.abs(dy), elev.speedM_s * dt);
          elev.cabinY += stepY;
          agv.curPosM.y = elev.cabinY;
          agv.baseY = elev.cabinY;
          if (agv.carryingCargo?.isPhysicalPallet) {
            agv.carryingCargo.deckBaseY = elev.cabinY;
          }
          const passLv = this._resolveLevelAtElevationM(factory, elev.cabinY, er.fromLevelId);
          elev.currentLevelId = passLv.id;
          if (agv.currentLevelId !== passLv.id) {
            const prevRideLv = agv.currentLevelId;
            agv.currentLevelId = passLv.id;
            syncAgvLevelBucket(agv, prevRideLv, passLv.id);
            if (agv.carryingCargo?.isPhysicalPallet) {
              const rCnt = containersMap.get(agv.carryingCargo.rootContainerId);
              if (rCnt) rCnt.currentLevelId = passLv.id;
              for (const ch of agv.carryingCargo.carriedChildren || []) {
                const cNode = containersMap.get(ch.id);
                if (cNode) cNode.currentLevelId = passLv.id;
              }
            }
          }
          agv.statusText = er.toY >= er.fromY
            ? `🛗 Thang ${elev.label} đang nâng · T${passLv.orderNum} (+${elev.cabinY.toFixed(1)}m)`
            : `🛗 Thang ${elev.label} đang hạ · T${passLv.orderNum} (+${elev.cabinY.toFixed(1)}m)`;
          if (Math.abs(er.toY - elev.cabinY) <= 0.006) {
            elev.cabinY = er.toY;
            elev.currentLevelId = er.toLevelId;
            agv.curPosM.y = er.toY;
            agv.baseY = er.toY;
            const prevSnapLv = agv.currentLevelId;
            agv.currentLevelId = er.toLevelId;
            syncAgvLevelBucket(agv, prevSnapLv, er.toLevelId);
            if (agv.carryingCargo?.isPhysicalPallet) {
              agv.carryingCargo.deckBaseY = er.toY;
              const rCnt = containersMap.get(agv.carryingCargo.rootContainerId);
              if (rCnt) rCnt.currentLevelId = er.toLevelId;
              for (const ch of agv.carryingCargo.carriedChildren || []) {
                const cNode = containersMap.get(ch.id);
                if (cNode) cNode.currentLevelId = er.toLevelId;
              }
            }
            er.ridePhase = 'opening';
          }
        } else {
          elev.cabinY = er.toY;
          elev.currentLevelId = er.toLevelId;
          agv.curPosM.y = er.toY;
          agv.baseY = er.toY;
          elev.doorOpen = Math.min(1, elev.doorOpen + activeDoorRate * dt);
          const remSec = Math.max(0, (1 - elev.doorOpen) * activeDoorSec);
          agv.statusText = `🛗 Đang mở cửa tầng đích ${elev.label} (${remSec.toFixed(1)}s)`;
          if (elev.doorOpen >= 1 - 1e-3) {
            elev.doorOpen = 1;
            const destDynOps = getDynOps(er.toLevelId, agv?.pusherOpId || null);
            const destPalObs = getLivePalObs(er.toLevelId, er.toY);
            const destVehObs = (agvsByLv.get(er.toLevelId) || [])
              .filter(o => o !== agv && this._getAgvLevelId(o) === er.toLevelId && o.flowState !== 'ELEV_RIDE')
              .map(o => ({ x: o.curPosM.x, z: o.curPosM.z, radiusM: 2.15 }));
            const { refPosM: destRefPosM, excludeIds: destExclIds } = this._resolveAlightTargetAnchor(
              agv,
              er,
              elev,
              factory,
              containersMap
            );
            const alightPathAvoid = [
              ...destDynOps,
              ...destPalObs.filter(po => !destExclIds.has(po.id))
            ];
            // Xác thực liên thông A* tới mục tiêu thực tế trên tầng đích để xe không bao giờ bước ra hốc cụt sau lưng thang máy
            const exitPick = this._pickElevatorPortalApron(
              elev,
              er.toLevelId,
              er.toY,
              destRefPosM,
              [...destDynOps, ...destPalObs, ...destVehObs],
              -er.entrySide,
              { forExit: true, pathAvoid: alightPathAvoid }
            );
            er.exitSide = exitPick.side;
            er.exitApronM = { ...exitPick.posM, y: er.toY };
            agv.flowState = 'ELEV_ALIGHT';
          }
        }
      } else if (agv.flowState === 'ELEV_ALIGHT') {
        const er = agv.elevRide;
        const elev = er ? this.elevators.get(er.elevId) : null;
        if (!er || !elev || !er.exitApronM) {
          this._snapAgvToCurrentLevelFloor(agv, factory, containersMap);
          this._cleanupAgvFromElevators(agv.part.id);
          agv.elevRide = null;
          this._advanceVehicleToNextStep(agv, factory, containersMap, computePathLengths, operators);
          continue;
        }
        elev.cabinY = er.toY;
        elev.currentLevelId = er.toLevelId;
        elev.doorOpen = 1;
        agv.curPosM.y = er.toY;
        agv.baseY = er.toY;
        // Giữ nguyên hướng thân xe dọc trục cửa cabin (tiến thẳng qua cửa đối diện hoặc lùi thẳng ra cửa vào — không xoay trong lòng cabin!)
        agv.yawRad = er.boardYawRad;
        const dx = er.exitApronM.x - agv.curPosM.x;
        const dz = er.exitApronM.z - agv.curPosM.z;
        const rem = Math.hypot(dx, dz);
        const outSpd = Math.min(0.88, Math.max(0.45, agv.speed * 0.70));
        const stepM = outSpd * dt;
        const nextPt = {
          x: agv.curPosM.x + (rem > 1e-4 ? (dx / rem) * Math.min(rem, stepM) : 0),
          y: er.toY,
          z: agv.curPosM.z + (rem > 1e-4 ? (dz / rem) * Math.min(rem, stepM) : 0)
        };
        const destLvAgvs = agvsByLv.get(er.toLevelId) || [];
        const destLvOps = operatorsByLv.get(er.toLevelId) || [];
        const safety = this._checkSafetyClearance(agv, nextPt, rem > 1e-4 ? dx / rem : 0, rem > 1e-4 ? dz / rem : 1, destLvAgvs, destLvOps, true);
        const blockedByVehOut = destLvAgvs.some(other => {
          if (other === agv || this._getAgvLevelId(other) !== er.toLevelId || other.flowState === 'ELEV_RIDE') return false;
          const dNow = Math.hypot(other.curPosM.x - agv.curPosM.x, other.curPosM.z - agv.curPosM.z);
          const dNext = Math.hypot(other.curPosM.x - nextPt.x, other.curPosM.z - nextPt.z);
          return dNext < 0.88 && dNext < dNow - 1e-4;
        });
        if (safety.blocked || blockedByVehOut) {
          agv.statusText = `⚠️ Nhường đường trước cửa thang ${elev.label}`;
          continue;
        }
        if (rem <= stepM + 0.015) {
          agv.curPosM.x = er.exitApronM.x;
          agv.curPosM.z = er.exitApronM.z;
          agv.curPosM.y = er.toY;
          agv.baseY = er.toY;
          const prevAlLv = agv.currentLevelId;
          agv.currentLevelId = er.toLevelId;
          syncAgvLevelBucket(agv, prevAlLv, er.toLevelId);
          this._cleanupAgvFromElevators(agv.part.id);
          const resumeKind = er.resumeKind;
          agv.elevRide = null;

          if (resumeKind === 'pickup') {
            const srcId = agv.mission?.sourceContainerId;
            const cnt = srcId ? containersMap.get(srcId) : null;
            if (!cnt || cnt.movedAway || cnt.carriedByAgvId) {
              if (srcId) this.claimedContainerIds.delete(srcId);
              agv.mission = null;
              this._advanceVehicleToNextStep(agv, factory, containersMap, computePathLengths, operators);
              continue;
            }
            const curLv = this._getAgvLevelId(agv);
            if (this._getCntLevelId(cnt) !== curLv) {
              const nextHop = this._findElevatorHop(curLv, this._getCntLevelId(cnt), null, '', agv.curPosM);
              if (nextHop) {
                this._beginElevatorTransit(agv, nextHop.elevator, nextHop.nextLevelId, { resumeKind: 'pickup' }, factory, containersMap, computePathLengths, operators);
                continue;
              }
              // Không có thang máy kết nối tới tầng chứa Pallet -> nhả claim và chờ an toàn trên tầng hiện tại
              if (srcId) this.claimedContainerIds.delete(srcId);
              agv.mission = null;
              this._startReturnHomeOrBridge(agv, factory, containersMap, computePathLengths, operators);
              continue;
            }
            const pfCur = this.getPathfinder(curLv);
            const palObsCur = getLivePalObs(curLv, agv.baseY);
            const freshPlan = computePalletDockPlan(agv, cnt, pfCur, operatorsByLv.get(curLv) || [], computePathLengths, palObsCur);
            agv.mission.dockPlan = freshPlan;
            if (freshPlan.noClearEntry) {
              agv.activeRoute = null;
              agv._waitClearBackoff = 0.75;
              agv.waitTimer = 0.75;
              agv.flowState = 'WAIT_CLEAR_ENTRY';
              agv.statusText = `⏸ Đứng chờ trên đường chính (${agv.mission.sourceLabel})`;
            } else {
              const pts = freshPlan.pathRes?.ptsWorldM || [{ ...agv.curPosM }, { ...freshPlan.stagingPosM }];
              const { cum, total } = computePathLengths(pts);
              agv.activeRoute = { pts, cum, total };
              agv.distM = 0;
              agv.yieldTimer = 0;
              agv._waitClearBackoff = 0.75;
              agv.flowState = 'DRIVE_TO_PICK';
              agv.statusText = `Đến khe ${agv.mission.sourceLabel}`;
            }
          } else if (resumeKind === 'explicit_step') {
            if (agv.mission) agv.mission.stepIndex += 1;
            this._advanceVehicleToNextStep(agv, factory, containersMap, computePathLengths, operators);
          } else if (resumeKind === 'return_home') {
            this._startReturnHomeOrBridge(agv, factory, containersMap, computePathLengths, operators);
          } else {
            this._advanceVehicleToNextStep(agv, factory, containersMap, computePathLengths, operators);
          }
        } else {
          agv.isMovingNow = true;
          agv.curPosM.x = nextPt.x;
          agv.curPosM.z = nextPt.z;
          agv.distanceM += stepM;
          agv.statusText = `🛗 Rời thang ${elev.label}`;
        }
      } else if (agv.flowState === 'WAIT_CLEAR_ENTRY') {
        agv.liftAction = 0;
        agv.waitTimer = (agv.waitTimer || 0) - dt;
        agv.statusText = `⏸ Đứng chờ trên đường chính (Không có lối vào ${agv.mission?.sourceLabel || 'Pallet'})`;
        if (agv.waitTimer <= 0) {
          const srcId = agv.mission?.sourceContainerId;
          const cnt = srcId ? containersMap.get(srcId) : null;
          if (!cnt || cnt.movedAway || cnt.carriedByAgvId) {
            if (srcId) this.claimedContainerIds.delete(srcId);
            agv._waitClearBackoff = 0.75;
            agv.mission = null;
            agv.flowState = 'IDLE';
            continue;
          }
          const waitPalObs = getLivePalObs(lvId, agv.baseY);
          const lvOpsWait = operatorsByLv.get(lvId) || [];
          const freshPlan = computePalletDockPlan(agv, cnt, pf, lvOpsWait, computePathLengths, waitPalObs);
          if (freshPlan && !freshPlan.noClearEntry && (!pf || !freshPlan.pathRes || freshPlan.pathRes.found)) {
            agv.mission.dockPlan = freshPlan;
            const pts = freshPlan.pathRes?.ptsWorldM || [{ ...agv.curPosM }, { ...freshPlan.stagingPosM }];
            const { cum, total } = computePathLengths(pts);
            agv.activeRoute = { pts, cum, total };
            agv.distM = 0;
            agv.yieldTimer = 0;
            agv._waitClearBackoff = 0.75;
            agv.flowState = 'DRIVE_TO_PICK';
            agv.statusText = `Đến khe ${agv.mission.sourceLabel}`;
          } else {
            // Nếu trong lúc chờ có một Pallet khác ĐẦY và CÓ LỐI VÀO thông thoáng -> nhả Pallet bị bít lối để đi phục vụ Pallet thoáng trước!
            let hasOtherAccessible = false;
            for (const otherCid of this.containerWaitStart.keys()) {
              if (otherCid === srcId || this.claimedContainerIds.has(otherCid)) continue;
              const oc = containersMap.get(otherCid);
              if (!oc || this._getCntLevelId(oc) !== lvId) continue;
              if (!canVehicleLiftTarget(agv.part, oc.part).ok) continue;
              const opPlan = computePalletDockPlan(agv, oc, pf, lvOpsWait, computePathLengths, waitPalObs);
              if (opPlan && !opPlan.noClearEntry && (!pf || !opPlan.pathRes || opPlan.pathRes.found)) {
                hasOtherAccessible = true;
                break;
              }
            }
            if (hasOtherAccessible) {
              if (srcId) this.claimedContainerIds.delete(srcId);
              agv._waitClearBackoff = 0.75;
              agv.mission = null;
              agv.flowState = 'IDLE';
            } else {
              const nextWait = Math.min(6.0, Math.max(0.75, (agv._waitClearBackoff || 0.75) * 2));
              agv._waitClearBackoff = nextWait;
              agv.waitTimer = nextWait;
            }
          }
        }
      }
    }
  }

  _resolveNonOverlappingRestorePos(rootCnt, containersMap, restoreLvId) {
    const home = rootCnt?.homePosM || { x: (rootCnt?.part?.x || 0) * 0.001, y: 0, z: (rootCnt?.part?.y || 0) * 0.001 };
    const srcMap = this._allContainersRef || containersMap;
    const activePeers = [];
    if (srcMap) {
      for (const [cid, other] of srcMap.entries()) {
        if (!other || cid === rootCnt.part.id) continue;
        if (!isPalletLikePart(other.part)) continue;
        if (other.movedAway || other.carriedByAgvId || other.carriedByOpId || other.parentContainerId) continue;
        if (this._getCntLevelId(other) !== restoreLvId) continue;
        const pos = other.curWorldPosM || other.homePosM;
        if (!pos || Math.abs(pos.y - home.y) > 0.28) continue;
        activePeers.push(pos);
      }
    }
    const hasConflict = (x, z, minD = 0.72) => activePeers.some(p => Math.hypot(p.x - x, p.z - z) < minD);
    if (!hasConflict(home.x, home.z, 0.72)) {
      return { ...home };
    }
    const pf = this.getPathfinder(restoreLvId);
    for (const r of [1.45, 2.0, 2.6, 3.2]) {
      for (let i = 0; i < 8; i++) {
        const ang = (i * Math.PI) / 4;
        const cx = home.x + Math.cos(ang) * r;
        const cz = home.z + Math.sin(ang) * r;
        if (hasConflict(cx, cz, 0.95)) continue;
        if (pf && pf.isFootprintBlocked(cx, cz, 0.45, rootCnt.part.id).blocked) continue;
        return { x: cx, y: home.y, z: cz };
      }
    }
    return { ...home };
  }

  _releaseReservedZoneSlots(agvId) {
    if (!agvId || !this.zoneStacks) return;
    for (const grid of this.zoneStacks.values()) {
      for (const cell of grid.cells || []) {
        for (let i = cell.tiers.length - 1; i >= 0; i--) {
          if (!cell.tiers[i].placed && cell.tiers[i].agvId === agvId) {
            cell.tiers.splice(i, 1);
          }
        }
      }
    }
  }

  _startReturnHomeOrBridge(agv, factory, containersMap, computePathLengths, operators = []) {
    const curLvId = this._getAgvLevelId(agv);
    const homeLvId = this._getAgvHomeLevelId(agv);
    if (curLvId !== homeLvId) {
      const hop = this._findElevatorHop(curLvId, homeLvId, null, '', agv.curPosM);
      if (hop) {
        this._beginElevatorTransit(
          agv,
          hop.elevator,
          hop.nextLevelId,
          { resumeKind: 'return_home' },
          factory,
          containersMap,
          computePathLengths,
          operators
        );
        return;
      }
      // Không có thang máy kết nối về tầng gốc -> giữ trạng thái chờ an toàn trên tầng hiện tại (không dịch chuyển sai tầng)
      agv.activeRoute = null;
      agv.flowState = 'WAIT_DROP_SPACE';
      agv.waitTimer = 1.0;
      agv.statusText = '⏸ Chờ thang máy về tầng gốc';
      return;
    }
    const pf = this.getPathfinder(curLvId);
    const dynOps = this._getDynAvoidOps(operators, curLvId, agv?.pusherOpId || null);
    const livePalObs = this._getLivePalletObstacles(containersMap, curLvId, agv.baseY);
    const dHome = Math.hypot(agv.homePosM.x - agv.curPosM.x, agv.homePosM.z - agv.curPosM.z);
    if (dHome > 0.25) {
      const homePath = pf ? pf.findPath(agv.curPosM, agv.homePosM, agv.baseY, [...dynOps, ...livePalObs]) : null;
      if (homePath && !homePath.found) {
        agv.activeRoute = null;
        agv.flowState = 'WAIT_DROP_SPACE';
        agv.waitTimer = 0.8;
        agv.statusText = '⛔ Bị chặn đường về HOME';
        return;
      }
      const pts = homePath?.ptsWorldM || [{ ...agv.curPosM }, { ...agv.homePosM }];
      const { cum, total } = computePathLengths(pts);
      agv.activeRoute = { pts, cum, total };
      agv.distM = 0;
      agv.yieldTimer = 0;
      agv._detourBackoffSec = 0;
      agv._detourBackoffUntil = 0;
      agv._detourProgressAnchorM = null;
      agv.flowState = 'RETURNING_HOME';
      agv.statusText = 'Quay về HOME';
    } else {
      agv.activeRoute = null;
      agv.flowState = 'IDLE';
      agv.statusText = 'Chờ lệnh Flow';
    }
  }

  _advanceVehicleToNextStep(agv, factory, containersMap, computePathLengths, operators = []) {
    const steps = agv.mission?.chain?.steps || [];
    if (agv.mission && agv.mission.stepIndex < steps.length) {
      const stepNd = steps[agv.mission.stepIndex];
      const dest = this._resolveStepDestination(agv, stepNd, factory, containersMap, agv.curPosM, operators);
      if (dest?.kind === 'elevator_noop') {
        agv.mission.stepIndex += 1;
        this._advanceVehicleToNextStep(agv, factory, containersMap, computePathLengths, operators);
        return;
      }
      if (dest?.kind === 'no_elevator') {
        this._releaseReservedZoneSlots(agv.part.id);
        agv.activeRoute = null;
        agv.flowState = 'WAIT_DROP_SPACE';
        agv.waitTimer = 1.0;
        agv.statusText = `⏸ Chờ thang máy kết nối ${dest.label || ''}`.trim();
        return;
      }
      if (dest?.kind === 'explicit_elevator') {
        this._beginElevatorTransit(
          agv,
          dest.elevator,
          dest.targetLevelId,
          { resumeKind: 'explicit_step', dwellSec: dest.dwellSec, explicitDoorSec: dest.explicitDoorSec },
          factory,
          containersMap,
          computePathLengths,
          operators
        );
        return;
      }
      if (dest?.kind === 'cross_floor_bridge') {
        this._beginElevatorTransit(
          agv,
          dest.elevator,
          dest.targetLevelId,
          { resumeKind: dest.resumeKind || 'step_dest' },
          factory,
          containersMap,
          computePathLengths,
          operators
        );
        return;
      }
      if (dest?.kind === 'zone_full') {
        this._releaseReservedZoneSlots(agv.part.id);
        agv.activeRoute = null;
        agv.flowState = 'WAIT_DROP_SPACE';
        agv.waitTimer = 0.6;
        const maxT = getVehicleLiftProfile(agv.part).maxStackTiers;
        agv.statusText = `⚠️ Khu ${dest.label} đã đầy (Tối đa ${maxT} tầng)`;
        return;
      }
      if (dest) {
        if (dest.path && !dest.path.found) {
          this._releaseReservedZoneSlots(agv.part.id);
          agv.activeRoute = null;
          agv.flowState = 'WAIT_DROP_SPACE';
          agv.waitTimer = 0.8;
          agv.statusText = `⛔ Bị chặn đường tới ${dest.label}`;
          return;
        }
        const pts = dest.path?.ptsWorldM || [{ ...agv.curPosM }, { ...dest.posM }];
        const { cum, total } = computePathLengths(pts);
        agv.activeRoute = { pts, cum, total };
        agv.distM = 0;
        agv.yieldTimer = 0;
        agv._detourBackoffSec = 0;
        agv._detourBackoffUntil = 0;
        agv._detourProgressAnchorM = null;
        agv.currentStepDest = dest;
        agv.currentTargetLabel = dest.label;
        if (!agv.carryingCargo && dest.kind === 'home' && stepNd.type === 'veh_return' && agv.mission.stepIndex === steps.length - 1) {
          agv.trips += 1;
          this.totalTrips += 1;
          agv.mission = null;
          agv.flowState = 'RETURNING_HOME';
          agv.statusText = 'Quay về HOME';
        } else if (agv.carryingCargo && dest.kind === 'home') {
          this._releaseReservedZoneSlots(agv.part.id);
          agv.activeRoute = null;
          agv.flowState = 'WAIT_DROP_SPACE';
          agv.waitTimer = 0.8;
          agv.statusText = '⚠️ Chờ ô vạch đích tập kết';
        } else {
          agv.flowState = 'DRIVE_TO_STEP';
          agv.statusText = `Chở Pallet tới ${dest.label}`;
        }
        return;
      }
      // Nếu nhãn đích chưa được gắn trên sàn -> bỏ qua chặng đó sang chặng tiếp theo
      agv.mission.stepIndex += 1;
      this._advanceVehicleToNextStep(agv, factory, containersMap, computePathLengths, operators);
      return;
    }

    // Nếu xe vẫn đang nâng Pallet thật mà không có bất kỳ điểm tập kết nào tồn tại -> chờ an toàn (KHÔNG bỏ rơi carriedByAgvId lơ lửng!)
    if (agv.carryingCargo && agv.carryingCargo.isPhysicalPallet) {
      this._releaseReservedZoneSlots(agv.part.id);
      agv.activeRoute = null;
      agv.flowState = 'WAIT_DROP_SPACE';
      agv.waitTimer = 1.0;
      agv.statusText = '⚠️ Chưa có ô vạch đích tập kết';
      return;
    }

    // Hoàn tất toàn bộ chuỗi nhiệm vụ -> tăng số chuyến & quay về HOME (tự động đi Thang máy về tầng gốc nếu đang ở tầng khác!)
    agv.trips += 1;
    this.totalTrips += 1;
    agv.carryingCargo = null;
    agv.mission = null;
    this._startReturnHomeOrBridge(agv, factory, containersMap, computePathLengths, operators);
  }

  /**
   * Báo cáo Nhu cầu Thiết bị & Đội xe thực tế (Fleet Sizing Analytics cho Kỹ sư IE)
   */
  getFleetReport(simTime, agvs, containersMap) {
    const t = Math.max(1, simTime);
    const vehicles = agvs.map(agv => {
      const utilPct = Math.min(100, Math.round((agv.busyTimeSec / t) * 100));
      return {
        id: agv.part.id,
        name: agv.part.name || 'Xe vận chuyển',
        label: agv.part.flowLabel || agv.part.code || 'VEH',
        mode: agv.mode || 'auto_flow',
        speedM_s: Math.round(agv.speed * 100) / 100,
        trips: agv.trips || 0,
        distanceM: Math.round(agv.distanceM || 0),
        utilizationPct: utilPct,
        carrying: Boolean(agv.carryingCargo),
        status: agv.statusText || (agv.mode === 'manual' ? 'Chạy tuyến vẽ tay' : 'Chờ lệnh Flow')
      };
    });

    const waitingNow = this.containerWaitStart.size;
    let totalTriggeredBatches = this.totalTrips + waitingNow;
    for (const agv of agvs) {
      if (
        agv.carryingCargo ||
        agv.flowState === 'DRIVE_TO_PICK' ||
        agv.flowState === 'DOCK_IN_PICK' ||
        agv.flowState === 'LOADING' ||
        agv.flowState === 'BACK_OUT_PICK' ||
        (agv.mission && typeof agv.flowState === 'string' && agv.flowState.startsWith('ELEV_'))
      ) {
        totalTriggeredBatches += 1;
      }
    }

    const totalBusySec = agvs.reduce((s, a) => s + (a.busyTimeSec || 0), 0);
    const completedTrips = Math.max(1, agvs.reduce((s, a) => s + (a.trips || 0), 0));
    const avgTripCycleSec = totalBusySec > 1
      ? Math.round((totalBusySec / completedTrips) * 10) / 10
      : 28.0;
    const demandTripsPerHour = simTime >= 3
      ? Math.round((totalTriggeredBatches / simTime) * 3600 * 10) / 10
      : 0;
    // Công thức tính số lượng xe thực tế chuẩn IE (ở hệ số khả dụng an toàn 85% để không ùn tắc Pallet Output):
    // N_xe = ceil((Số_chuyến_yêu_cầu_mỗi_giờ * Chu_kỳ_1_chuyến_giây) / (3600 * 0.85))
    const rawRequired = (demandTripsPerHour * avgTripCycleSec) / (3600 * 0.85);
    const recommendedVehicles = totalTriggeredBatches > 0
      ? Math.max(1, Math.ceil(rawRequired))
      : 0;
    const avgFleetUtilPct = agvs.length
      ? Math.min(100, Math.round((totalBusySec / (agvs.length * t)) * 100))
      : 0;
    const avgWaitSec = this.totalWaitSamples > 0
      ? Math.round((this.totalWaitSec / this.totalWaitSamples) * 10) / 10
      : 0;

    return {
      vehicleCount: agvs.length,
      recommendedVehicles,
      avgFleetUtilPct,
      avgTripCycleSec,
      demandTripsPerHour,
      waitingContainersNow: waitingNow,
      avgWaitSec,
      maxWaitSec: Math.round(this.maxWaitSec * 10) / 10,
      zoneDelivered: Object.fromEntries(this.zoneDeliveredCounts.entries()),
      vehicles
    };
  }
}
