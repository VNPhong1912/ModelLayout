// ==========================================================================
// Cấu trúc Dữ liệu Toàn Nhà Máy (Đơn vị chuẩn: mm)
// Bao gồm Bộ sinh Mô hình "Nhà Máy Điện Tử 3 Tầng (10 Chuyền SMT)"
// ==========================================================================
import {
  buildRoutingFromOperators,
  buildLineRoutingsFromOperators,
  createDefaultRouting,
  ensureRoutingGraph,
  isOpPartContract
} from './assetContract.js';
import { createDefaultVehicleRouting, ensureVehicleRoutingGraph } from '../sim/vehicleFlow.js';
import { createDefaultCrowdRouting, ensureCrowdRoutingGraph } from '../sim/crowdFlow.js';

let _uidSeq = 1000;
export function uid(prefix = 'id') {
  _uidSeq += 1;
  return `${prefix}-${Date.now().toString(36).slice(-4)}${_uidSeq}`;
}

/**
 * Bảo toàn gọn nhẹ siêu dữ liệu tham chiếu MOI trên `part.moiRef`
 * (chỉ giữ 8 trường vô hướng, loại bỏ hoàn toàn ảnh/mảng phình to).
 */
export function sanitizeMoiRef(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const lineCode = String(raw.lineCode ?? '').trim().slice(0, 64);
  const stationCode = String(raw.stationCode ?? '').trim().slice(0, 48);
  const stationId = String(raw.stationId ?? '').trim().slice(0, 64);
  const family = String(raw.family ?? '').trim().slice(0, 32);
  const bomSummary = String(raw.bomSummary ?? '').trim().slice(0, 240);
  const syncedAt = String(raw.syncedAt ?? '').trim().slice(0, 40);
  const bomCountNum = Number(raw.bomCount);
  const bomCount = Number.isFinite(bomCountNum) && bomCountNum >= 0 ? Math.round(bomCountNum) : 0;
  const ctNum = Number(raw.ctMoiSec);
  const ctMoiSec = Number.isFinite(ctNum) && ctNum >= 0 ? Number(ctNum.toFixed(2)) : 0;
  if (!lineCode && !stationCode && !stationId) return null;
  return {
    lineCode,
    stationCode,
    stationId,
    family,
    bomCount,
    bomSummary,
    ctMoiSec,
    syncedAt
  };
}

/**
 * Chuẩn hóa đường dẫn đa tuyến 3D của ống trượt rác (`part.chutePath`, đơn vị mm).
 * Chỉ giữ mảng có từ 2 nút tọa độ hợp lệ trở lên, sao chép sâu thành `{ dx, dy, dz }`.
 */
export function sanitizeChutePath(raw) {
  if (!Array.isArray(raw) || raw.length < 2) return null;
  const clean = [];
  for (const pt of raw) {
    if (!pt || typeof pt !== 'object' || Array.isArray(pt)) continue;
    const hasDx = pt.dx !== undefined && pt.dx !== null && Number.isFinite(Number(pt.dx));
    const hasDy = pt.dy !== undefined && pt.dy !== null && Number.isFinite(Number(pt.dy));
    const hasDz = pt.dz !== undefined && pt.dz !== null && Number.isFinite(Number(pt.dz));
    if (!hasDx && !hasDy && !hasDz) continue;
    clean.push({
      dx: Math.round(Number(pt.dx) || 0),
      dy: Math.round(Number(pt.dy) || 0),
      dz: Math.max(0, Math.round(Number(pt.dz) || 0))
    });
  }
  return clean.length >= 2 ? clean : null;
}

export function createPartFromTemplate(tpl, overrides = {}) {
  const id = overrides.id || uid('part');
  const seqNum = overrides.seqNum || Math.floor(10 + Math.random() * 89);
  const cleanMoiRef = sanitizeMoiRef(overrides.moiRef ?? tpl?.moiRef);
  const cleanChutePath = sanitizeChutePath(overrides.chutePath ?? tpl?.chutePath);
  const rawBodyStyle = overrides.bodyStyle !== undefined ? overrides.bodyStyle : tpl?.bodyStyle;
  const cleanBodyStyle =
    rawBodyStyle !== undefined && rawBodyStyle !== null
      ? String(rawBodyStyle).trim().slice(0, 48)
      : '';
  const rawAutoRiser =
    overrides.autoRiserPillars !== undefined ? overrides.autoRiserPillars : tpl?.autoRiserPillars;
  const rawHEnd = overrides.hEnd !== undefined ? overrides.hEnd : tpl?.hEnd;
  const hEndNum =
    rawHEnd !== undefined && rawHEnd !== null && rawHEnd !== '' && typeof rawHEnd !== 'boolean'
      ? Number(rawHEnd)
      : NaN;
  const cleanHEnd =
    Number.isFinite(hEndNum) && hEndNum >= 200
      ? Math.max(200, Math.min(1800, Math.round(hEndNum)))
      : null;
  return {
    id,
    tplId: tpl.tplId || 'custom',
    shape: overrides.shape || tpl.shape || 'machine',
    name: overrides.name || tpl.name,
    code: overrides.code || `${tpl.codePrefix || 'EQ'}-${seqNum}`,
    zoneId: overrides.zoneId || 'zone-a',
    lineId: overrides.lineId || 'line-01',
    layer: overrides.layer || tpl.layer || '4_MACHINE',
    color: overrides.color || tpl.color || '#0ea5e9',
    // Tọa độ tâm của Part theo mm (dễ xoay quanh tâm chuẩn CAD)
    x: overrides.x ?? 3000,
    y: overrides.y ?? 3000,
    z: overrides.z ?? tpl.elevation ?? 0,
    l: overrides.l ?? tpl.l ?? 2000,
    w: overrides.w ?? tpl.w ?? 1200,
    h: overrides.h ?? tpl.h ?? 1500,
    ...(cleanHEnd !== null ? { hEnd: cleanHEnd } : {}),
    rotDeg: overrides.rotDeg ?? 0,
    hasInOutPorts: overrides.hasInOutPorts ?? tpl.hasInOutPorts ?? false,
    moduleId: overrides.moduleId ?? tpl.moduleId ?? null,
    assetId: overrides.assetId ?? tpl.assetId ?? null,
    groupId: overrides.groupId ?? tpl.groupId ?? null,
    isContractAsset: overrides.isContractAsset ?? tpl.isContractAsset ?? false,
    meshUrl: overrides.meshUrl ?? tpl.meshUrl ?? null,
    placeholder: overrides.placeholder
      ? JSON.parse(JSON.stringify(overrides.placeholder))
      : (tpl.placeholder ? JSON.parse(JSON.stringify(tpl.placeholder)) : undefined),
    clearance_m: overrides.clearance_m
      ? { ...overrides.clearance_m }
      : (tpl.clearance_m ? { ...tpl.clearance_m } : undefined),
    movableNodes: overrides.movableNodes
      ? [...overrides.movableNodes]
      : (tpl.movableNodes ? [...tpl.movableNodes] : undefined),
    traits: overrides.traits
      ? JSON.parse(JSON.stringify(overrides.traits))
      : (tpl.traits ? JSON.parse(JSON.stringify(tpl.traits)) : undefined),
    contract: overrides.contract
      ? JSON.parse(JSON.stringify(overrides.contract))
      : (tpl.contract ? JSON.parse(JSON.stringify(tpl.contract)) : undefined),
    accessories: overrides.accessories
      ? JSON.parse(JSON.stringify(overrides.accessories))
      : (tpl.accessories ? JSON.parse(JSON.stringify(tpl.accessories)) : undefined),
    lifterMode: overrides.lifterMode ?? tpl.lifterMode ?? tpl.traits?.lifter?.default_mode ?? null,
    waypoints: overrides.waypoints
      ? JSON.parse(JSON.stringify(overrides.waypoints))
      : (tpl.waypoints ? JSON.parse(JSON.stringify(tpl.waypoints)) : undefined),
    routeLoop: Boolean(overrides.routeLoop ?? tpl.routeLoop ?? false),
    vehMode: overrides.vehMode ?? tpl.vehMode ?? (tpl.traits?.locomotion || tpl.shape === 'forklift' ? 'auto_flow' : null),
    vehSpeedM_s: overrides.vehSpeedM_s !== undefined
      ? overrides.vehSpeedM_s
      : (tpl.vehSpeedM_s ?? tpl.traits?.locomotion?.speed_m_s ?? (tpl.shape === 'forklift' ? 1.2 : null)),
    vehLoadSec: overrides.vehLoadSec !== undefined
      ? overrides.vehLoadSec
      : (tpl.vehLoadSec ?? tpl.traits?.locomotion?.load_time_s ?? (tpl.shape === 'forklift' ? 2.8 : null)),
    flowLabel: overrides.flowLabel ?? tpl.flowLabel ?? null,
    flowStream: overrides.flowStream ?? tpl.flowStream ?? '',
    roofLabel: overrides.roofLabel ?? tpl.roofLabel ?? '',
    roofLabelRot: overrides.roofLabelRot !== undefined ? Number(overrides.roofLabelRot) : (tpl.roofLabelRot ?? 0),
    speedM_s: overrides.speedM_s !== undefined
      ? overrides.speedM_s
      : (tpl.speedM_s ?? tpl.traits?.conveyor_path?.speed_m_s ?? null),
    pitchCm: overrides.pitchCm ?? tpl.pitchCm ?? tpl.traits?.conveyor_path?.pitch_cm ?? 30,
    pitchSec: overrides.pitchSec !== undefined
      ? overrides.pitchSec
      : (tpl.pitchSec ?? tpl.traits?.conveyor_path?.pitch_sec ?? null),
    opRole: overrides.opRole ?? tpl.opRole ?? (tpl.traits?.operator ? 'station' : null),
    stationCode: overrides.stationCode ?? tpl.stationCode ?? (tpl.traits?.operator ? 'A1' : null),
    cycleTimeSec: overrides.cycleTimeSec ?? tpl.cycleTimeSec ?? tpl.traits?.operator?.cycle_time_s ?? null,
    manualCycleTime: Boolean(overrides.manualCycleTime ?? tpl.manualCycleTime ?? false),
    pickTimeSec: overrides.pickTimeSec !== undefined ? overrides.pickTimeSec : (tpl.pickTimeSec ?? (tpl.traits?.operator ? 1.0 : null)),
    placeTimeSec: overrides.placeTimeSec !== undefined ? overrides.placeTimeSec : (tpl.placeTimeSec ?? (tpl.traits?.operator ? 1.0 : null)),
    walkSpeedM_s: overrides.walkSpeedM_s ?? tpl.walkSpeedM_s ?? tpl.traits?.operator?.walk_speed_m_s ?? null,
    autoInput: false,
    inputCycleSec: overrides.inputCycleSec ?? tpl.inputCycleSec ?? 2.5,
    testCode: overrides.testCode ?? tpl.testCode ?? null,
    machineMode: overrides.machineMode ?? tpl.machineMode ?? 'auto',
    handlingTimeSec: overrides.handlingTimeSec !== undefined ? overrides.handlingTimeSec : (tpl.handlingTimeSec ?? null),
    testTimeSec: overrides.testTimeSec !== undefined ? overrides.testTimeSec : (tpl.testTimeSec ?? null),
    efficiencyPct: overrides.efficiencyPct !== undefined ? Number(overrides.efficiencyPct) : (tpl.efficiencyPct ?? 100),
    failRatePct: overrides.failRatePct !== undefined ? Number(overrides.failRatePct) : (tpl.failRatePct ?? 0),
    containerKind: overrides.containerKind ?? tpl.containerKind ?? null,
    capacity: overrides.capacity !== undefined ? overrides.capacity : (tpl.capacity ?? null),
    linkedOpId: overrides.linkedOpId ?? tpl.linkedOpId ?? null,
    seatPartId: overrides.seatPartId ?? tpl.seatPartId ?? null,
    seated: overrides.seated !== undefined ? Boolean(overrides.seated) : Boolean(tpl.seated || tpl.assetId === 'OPR_OPERATOR_SEATED_01'),
    semiAuto: overrides.semiAuto !== undefined ? overrides.semiAuto : (tpl.semiAuto !== undefined ? tpl.semiAuto : undefined),
    glueTankOn: overrides.glueTankOn !== undefined ? Boolean(overrides.glueTankOn) : Boolean(tpl.glueTankOn ?? false),
    glueTankSide: overrides.glueTankSide ?? tpl.glueTankSide ?? 'right',
    crowdCode: overrides.crowdCode ?? tpl.crowdCode ?? null,
    crowdCount: overrides.crowdCount !== undefined ? Number(overrides.crowdCount) : (tpl.crowdCount ?? tpl.traits?.crowd_group?.default_count ?? undefined),
    crowdSpeedM_s: overrides.crowdSpeedM_s !== undefined ? Number(overrides.crowdSpeedM_s) : (tpl.crowdSpeedM_s ?? tpl.traits?.crowd_group?.speed_m_s ?? undefined),
    crowdGapSec: overrides.crowdGapSec !== undefined ? Number(overrides.crowdGapSec) : (tpl.crowdGapSec ?? tpl.traits?.crowd_group?.spawn_gap_s ?? undefined),
    crowdLoop: overrides.crowdLoop !== undefined ? Boolean(overrides.crowdLoop) : Boolean(tpl.crowdLoop ?? tpl.traits?.crowd_group?.loop ?? false),
    pinCode: overrides.pinCode ?? tpl.pinCode ?? null,
    pinRadiusM: overrides.pinRadiusM !== undefined ? Number(overrides.pinRadiusM) : (tpl.pinRadiusM ?? tpl.traits?.waypoint_pin?.default_radius_m ?? undefined),
    pinDwellSec: overrides.pinDwellSec !== undefined ? Number(overrides.pinDwellSec) : (tpl.pinDwellSec ?? tpl.traits?.waypoint_pin?.default_dwell_s ?? undefined),
    curveAngleDeg: overrides.curveAngleDeg !== undefined ? overrides.curveAngleDeg : (tpl.curveAngleDeg ?? tpl.traits?.curved?.curve_angle_deg ?? undefined),
    curveRadiusM: overrides.curveRadiusM !== undefined ? overrides.curveRadiusM : (tpl.curveRadiusM ?? tpl.traits?.curved?.curve_radius_m ?? undefined),
    curveBeltWidthM: overrides.curveBeltWidthM !== undefined ? overrides.curveBeltWidthM : (tpl.curveBeltWidthM ?? tpl.traits?.curved?.belt_width_m ?? undefined),
    supportPartId: overrides.supportPartId ?? tpl.supportPartId ?? null,
    deckPos: overrides.deckPos ?? tpl.deckPos ?? (overrides.upperDeck || tpl.upperDeck ? 'upper' : 'floor'),
    upperDeck: Boolean(overrides.upperDeck ?? tpl.upperDeck ?? (overrides.deckPos === 'upper' || tpl.deckPos === 'upper')),
    shelfTiers: overrides.shelfTiers !== undefined ? Number(overrides.shelfTiers) : (tpl.shelfTiers !== undefined ? Number(tpl.shelfTiers) : undefined),
    shelfTilt: overrides.shelfTilt ?? tpl.shelfTilt ?? undefined,
    shelfFaces: overrides.shelfFaces !== undefined ? Number(overrides.shelfFaces) : (tpl.shelfFaces !== undefined ? Number(tpl.shelfFaces) : undefined),
    createdOrder: overrides.createdOrder ?? tpl.createdOrder ?? null,
    useJig: Boolean(overrides.useJig ?? tpl.useJig ?? false),
    releaseJig: Boolean(overrides.releaseJig ?? tpl.releaseJig ?? false),
    libId: overrides.libId ?? tpl.libId ?? null,
    mount: overrides.mount ?? tpl.mount ?? 'floor',
    levelId: overrides.levelId ?? tpl.levelId ?? 'lv-1',
    targetLevelId: overrides.targetLevelId ?? tpl.targetLevelId ?? null,
    elevSpeedM_s: overrides.elevSpeedM_s !== undefined
      ? Number(overrides.elevSpeedM_s)
      : (tpl.elevSpeedM_s ?? tpl.traits?.elevator?.speed_m_s ?? undefined),
    elevDoorSec: overrides.elevDoorSec !== undefined
      ? Number(overrides.elevDoorSec)
      : (tpl.elevDoorSec ?? tpl.traits?.elevator?.door_time_s ?? undefined),
    stackable: overrides.stackable ?? tpl.stackable ?? false,
    canSupportTop: overrides.canSupportTop ?? tpl.canSupportTop ?? false,
    cutsUpperSlab: overrides.cutsUpperSlab ?? tpl.cutsUpperSlab ?? false,
    ...(Boolean(overrides.preserveHeight ?? tpl.preserveHeight) ? { preserveHeight: true } : {}),
    ...((overrides.stairStyle || tpl.stairStyle) ? { stairStyle: overrides.stairStyle || tpl.stairStyle } : {}),
    ...((overrides.railingStyle || tpl.railingStyle) ? { railingStyle: overrides.railingStyle || tpl.railingStyle } : {}),
    ...((overrides.partitionStyle || tpl.partitionStyle) ? { partitionStyle: overrides.partitionStyle || tpl.partitionStyle } : {}),
    ...((overrides.chuteStyle || tpl.chuteStyle) ? { chuteStyle: overrides.chuteStyle || tpl.chuteStyle } : {}),
    ...((overrides.chuteDiameterMm !== undefined || tpl.chuteDiameterMm !== undefined)
      ? { chuteDiameterMm: Math.max(350, Math.min(1200, Math.round(Number(overrides.chuteDiameterMm ?? tpl.chuteDiameterMm) || 600))) }
      : {}),
    ...((overrides.autoSupports !== undefined || tpl.autoSupports !== undefined)
      ? { autoSupports: (overrides.autoSupports ?? tpl.autoSupports) !== false }
      : {}),
    ...(cleanChutePath ? { chutePath: cleanChutePath } : {}),
    ...((overrides.intakeDirDeg !== undefined || tpl.intakeDirDeg !== undefined) ? { intakeDirDeg: Number(overrides.intakeDirDeg ?? tpl.intakeDirDeg) || 0 } : {}),
    ...((overrides.dischargeDirDeg !== undefined || tpl.dischargeDirDeg !== undefined) ? { dischargeDirDeg: Number(overrides.dischargeDirDeg ?? tpl.dischargeDirDeg) || 0 } : {}),
    ...((overrides.hasCatchBin !== undefined || tpl.hasCatchBin !== undefined) ? { hasCatchBin: (overrides.hasCatchBin ?? tpl.hasCatchBin) !== false } : {}),
    ...((overrides.chuteAutoDrop !== undefined || tpl.chuteAutoDrop !== undefined) ? { chuteAutoDrop: Boolean(overrides.chuteAutoDrop ?? tpl.chuteAutoDrop) } : {}),
    ...((overrides.chuteXray !== undefined || tpl.chuteXray !== undefined) ? { chuteXray: Boolean(overrides.chuteXray ?? tpl.chuteXray) } : {}),
    ...((overrides.chuteTrashDiamMm !== undefined || tpl.chuteTrashDiamMm !== undefined)
      ? { chuteTrashDiamMm: Math.max(150, Math.min(1000, Math.round(Number(overrides.chuteTrashDiamMm ?? tpl.chuteTrashDiamMm) || 350))) }
      : {}),
    ...((overrides.chuteTrashType !== undefined || tpl.chuteTrashType !== undefined)
      ? {
          chuteTrashType: ['mixed', 'bag', 'carton'].includes(String(overrides.chuteTrashType ?? tpl.chuteTrashType).trim())
            ? String(overrides.chuteTrashType ?? tpl.chuteTrashType).trim()
            : 'mixed'
        }
      : {}),
    ...((overrides.domain || tpl.domain) ? { domain: overrides.domain || tpl.domain } : {}),
    ...(cleanBodyStyle ? { bodyStyle: cleanBodyStyle } : {}),
    ...(typeof rawAutoRiser === 'boolean' ? { autoRiserPillars: rawAutoRiser } : {}),
    ...(Boolean(overrides.officeTag ?? tpl.officeTag) ? { officeTag: true } : {}),
    workers: overrides.workers ?? tpl.workers ?? 0,
    cycle: overrides.cycle ?? tpl.cycle ?? 0,
    power: overrides.power ?? tpl.power ?? 0,
    note: overrides.note || '',
    ...(cleanMoiRef ? { moiRef: cleanMoiRef } : {})
  };
}

export function createBlankFactory() {
  return {
    version: '1.0',
    meta: {
      name: 'Nhà Máy Mới',
      width: 108000,   // 108m
      depth: 56000,    // 56m
      gridStepX: 6000, // Bước cột dọc 6m
      gridStepY: 8000  // Bước cột ngang 8m
    },
    zones: [
      { id: 'zone-a', name: 'Xưởng Chính A', x: 0, y: 0, w: 102000, d: 24000, color: '#0ea5e9', visible: true }
    ],
    lines: [
      { id: 'line-01', zoneId: 'zone-a', name: 'Chuyền Sản Xuất 01', color: '#10b981', visible: true }
    ],
    parts: [],
    paths: [],          // { id, kind: 'wall'|'walkway'|'aisle_5s', flowDir?: 'bi'|'forward', layer, zoneId, width, points: [{x,y}, ...] }
    floorMarkings: [],  // { id, levelId, markingType, label, name, x, y, w, d } — Hệ thống vạch kẻ sàn 5S
    floorTiles: [],     // { id, name, x, y, w, h, dataUrl, opacity }
    assemblies: [],     // { id, name, items: [relative part specs] }
    customCatalog: [],
    routing: createDefaultRouting(),
    vehicleRouting: createDefaultVehicleRouting(),
    crowdRouting: createDefaultCrowdRouting(),
    bookmarks: [
      {
        id: 'bm-all',
        name: '1. Toàn cảnh Nhà máy',
        isolateTarget: null,
        camPos: { x: 52000, y: 75000, z: 48000 },
        camTarget: { x: 52000, y: 16000, z: 0 }
      }
    ]
  };
}

// ==========================================================================
// Chuẩn hóa Đa Tầng (Levels) & Phân Loại Mặt Sàn (Slabs) cho mọi dự án cũ/mới
// ==========================================================================
export function ensureMultiFloorSchema(project) {
  if (!project.levels || !project.levels.length) {
    const lv0Walls = (project.paths || []).filter(pt => pt && pt.kind === 'wall' && (!pt.levelId || pt.levelId === 'lv-1'));
    const maxWallH = lv0Walls.length
      ? Math.max(2400, Math.round(Math.max(...lv0Walls.map(w => Number(w.height || 3600)))))
      : 3600;
    project.levels = [
      { id: 'lv-1', name: 'Tầng 1', elevation: 0, height: maxWallH, visible: true }
    ];
  }
  const validLevelIds = new Set();
  for (const lv of project.levels) {
    if (lv && typeof lv === 'object' && typeof lv.id === 'string' && lv.id.trim()) {
      validLevelIds.add(lv.id);
    }
  }
  for (const lv of project.levels) {
    if (!lv || typeof lv !== 'object') continue;
    if ('storyIndex' in lv) {
      const rawStory = lv.storyIndex;
      const storyNum =
        typeof rawStory === 'number' || (typeof rawStory === 'string' && rawStory.trim() !== '')
          ? Number(rawStory)
          : NaN;
      if (Number.isFinite(storyNum) && storyNum >= 1) {
        lv.storyIndex = Math.round(storyNum);
      } else {
        delete lv.storyIndex;
      }
    }
    if ('parentLevelId' in lv) {
      const pLv = typeof lv.parentLevelId === 'string' ? lv.parentLevelId.trim() : '';
      if (pLv && pLv !== lv.id && validLevelIds.has(pLv)) {
        lv.parentLevelId = pLv;
      } else {
        delete lv.parentLevelId;
      }
    }
    if ('parentWorkshopId' in lv) {
      const pWs = typeof lv.parentWorkshopId === 'string' ? lv.parentWorkshopId.trim() : '';
      if (pWs) {
        lv.parentWorkshopId = pWs;
      } else {
        delete lv.parentWorkshopId;
      }
    }
  }
  if (!Array.isArray(project.slabs)) {
    const surfCycle = ['epoxy_esd', 'tile', 'concrete'];
    const colorCycle = ['#1d6b52', '#cbd5e1', '#334155'];
    project.slabs = (project.zones || []).map((z, idx) => ({
      id: `slab-${z.id}`,
      levelId: 'lv-1',
      name: z.name.split('—')[0].trim(),
      x: z.x,
      y: z.y,
      w: z.w,
      d: z.d,
      surface: surfCycle[idx % surfCycle.length],
      tileW: 600,
      tileL: 600,
      color: colorCycle[idx % colorCycle.length],
      thickness: 160
    }));
  }
  const lv0 = project.levels[0].id;
  for (const s of project.slabs) {
    if (!s || typeof s !== 'object') continue;
    if (!s.levelId) s.levelId = lv0;
    const zVal = Number(s.z);
    if (Number.isFinite(zVal) && Math.round(zVal) > 0) {
      s.z = Math.round(zVal);
    } else if ('z' in s) {
      delete s.z;
    }
    if (s.roofEnabled === true) {
      s.roofEnabled = true;
    } else if ('roofEnabled' in s) {
      delete s.roofEnabled;
    }
    if ('roofStyle' in s) {
      const rawRoofStyle = typeof s.roofStyle === 'string' ? s.roofStyle.trim() : '';
      if (rawRoofStyle === 'flat' || rawRoofStyle === 'metal') {
        s.roofStyle = rawRoofStyle;
      } else if (s.roofEnabled === true) {
        s.roofStyle = 'flat';
      } else {
        delete s.roofStyle;
      }
    }
    if ('roofColor' in s) {
      const cleanRoofColor = typeof s.roofColor === 'string' ? s.roofColor.trim() : '';
      if (cleanRoofColor) {
        s.roofColor = cleanRoofColor;
      } else {
        delete s.roofColor;
      }
    }
    if (Array.isArray(s.polys)) {
      const cleanPolys = [];
      for (const poly of s.polys) {
        if (!poly || !Array.isArray(poly.outer) || poly.outer.length < 3) continue;
        const outer = poly.outer
          .filter(pt => Array.isArray(pt) && pt.length >= 2 && Number.isFinite(Number(pt[0])) && Number.isFinite(Number(pt[1])))
          .map(pt => [Math.round(Number(pt[0])), Math.round(Number(pt[1]))]);
        if (outer.length < 3) continue;
        const holes = Array.isArray(poly.holes)
          ? poly.holes
              .filter(h => Array.isArray(h) && h.length >= 3)
              .map(h =>
                h
                  .filter(pt => Array.isArray(pt) && pt.length >= 2 && Number.isFinite(Number(pt[0])) && Number.isFinite(Number(pt[1])))
                  .map(pt => [Math.round(Number(pt[0])), Math.round(Number(pt[1]))])
              )
              .filter(h => h.length >= 3)
          : [];
        cleanPolys.push({ outer, holes });
      }
      if (cleanPolys.length > 0) {
        s.polys = cleanPolys;
      } else {
        delete s.polys;
      }
    } else if ('polys' in s) {
      delete s.polys;
    }
  }
  let maxOrder = Number(project._partSeq || 0);
  (project.parts || []).forEach((p, idx) => {
    if (!p.levelId) p.levelId = lv0;
    if (!Number.isFinite(p.createdOrder)) p.createdOrder = idx + 1;
    if (p.createdOrder > maxOrder) maxOrder = p.createdOrder;
    if (p.moiRef !== undefined) {
      const cleanMoi = sanitizeMoiRef(p.moiRef);
      if (cleanMoi) p.moiRef = cleanMoi;
      else delete p.moiRef;
    }
    if (p.hEnd !== undefined) {
      if (
        p.hEnd === null ||
        p.hEnd === '' ||
        typeof p.hEnd === 'boolean' ||
        !Number.isFinite(Number(p.hEnd))
      ) {
        delete p.hEnd;
      } else {
        p.hEnd = Math.max(200, Math.min(1800, Math.round(Number(p.hEnd))));
      }
    }
    if (p.bodyStyle !== undefined) {
      const cleanStyle = typeof p.bodyStyle === 'string' ? p.bodyStyle.trim().slice(0, 48) : '';
      if (cleanStyle) p.bodyStyle = cleanStyle;
      else delete p.bodyStyle;
    }
    if (p.autoRiserPillars !== undefined && typeof p.autoRiserPillars !== 'boolean') {
      delete p.autoRiserPillars;
    }
    if (
      p.shape === 'trash_chute' ||
      p.chuteStyle !== undefined ||
      p.chutePath !== undefined ||
      p.chuteTrashDiamMm !== undefined ||
      p.chuteTrashType !== undefined
    ) {
      if (typeof p.chuteStyle === 'string') {
        const cleanStyle = p.chuteStyle.trim();
        if (cleanStyle) p.chuteStyle = cleanStyle;
      }
      if (p.chuteDiameterMm !== undefined) {
        p.chuteDiameterMm = Math.max(350, Math.min(1200, Math.round(Number(p.chuteDiameterMm) || 600)));
      }
      if (p.autoSupports !== undefined) {
        p.autoSupports = p.autoSupports !== false;
      }
      if (p.hasCatchBin !== undefined) {
        p.hasCatchBin = p.hasCatchBin !== false;
      }
      if (p.chuteAutoDrop !== undefined) {
        p.chuteAutoDrop = Boolean(p.chuteAutoDrop);
      }
      if (p.chuteXray !== undefined) {
        p.chuteXray = Boolean(p.chuteXray);
      }
      if (p.chuteTrashDiamMm !== undefined) {
        p.chuteTrashDiamMm = Math.max(150, Math.min(1000, Math.round(Number(p.chuteTrashDiamMm) || 350)));
      }
      if (p.chuteTrashType !== undefined) {
        const rawTrashType = typeof p.chuteTrashType === 'string' ? p.chuteTrashType.trim() : '';
        p.chuteTrashType = (rawTrashType === 'mixed' || rawTrashType === 'bag' || rawTrashType === 'carton')
          ? rawTrashType
          : 'mixed';
      }
      if (p.intakeDirDeg !== undefined) {
        p.intakeDirDeg = Number(p.intakeDirDeg) || 0;
      }
      if (p.dischargeDirDeg !== undefined) {
        p.dischargeDirDeg = Number(p.dischargeDirDeg) || 0;
      }
      if (p.chutePath !== undefined) {
        const cleanPath = sanitizeChutePath(p.chutePath);
        if (cleanPath) p.chutePath = cleanPath;
        else delete p.chutePath;
      }
    }
    if (p.shape === 'pallet' || p.shape === 'pallet_empty' || p.shape === 'tote') {
      p.stackable = true;
      p.canSupportTop = true;
    } else if (p.shape === 'workstation' || p.shape === 'rack') {
      p.canSupportTop = true;
    } else if (p.shape === 'stairs' || p.shape === 'stairs_l' || p.shape === 'stairs_u') {
      p.cutsUpperSlab = true;
    }
  });
  project._partSeq = maxOrder;
  for (const pt of project.paths || []) {
    if (!pt.levelId) pt.levelId = lv0;
  }
  if (!Array.isArray(project.floorMarkings)) {
    project.floorMarkings = [];
  }
  for (const fm of project.floorMarkings) {
    if (!fm.levelId) fm.levelId = lv0;
    if (!fm.markingType) fm.markingType = 'yellow_zone';
  }
  const hasOps = (project.parts || []).some(p => isOpPartContract(p));
  if (hasOps && (!project.routing || project.routing.autoSync !== false)) {
    project.routing = buildRoutingFromOperators(project.parts, project.routing, project.floorMarkings || []);
  } else {
    project.routing = ensureRoutingGraph(project.routing);
  }
  project.lineRoutings = buildLineRoutingsFromOperators(
    project.parts || [],
    project.lineRoutings || null,
    project.floorMarkings || [],
    project.routing,
    null
  );
  project.vehicleRouting = ensureVehicleRoutingGraph(project.vehicleRouting);
  project.crowdRouting = ensureCrowdRoutingGraph(project.crowdRouting);
  return project;
}

// ==========================================================================
// Danh mục Mẫu Dự Án (2 mẫu chuẩn: Nhà máy EMS 3 Tầng 10 SMT & Tự xây từ số 0)
// ==========================================================================
export const PROJECT_TEMPLATES = [
  {
    id: 'ems-3floor-megafactory',
    name: 'Nhà Máy Điện Tử 3 Tầng (10 Chuyền SMT)',
    icon: '🏭',
    desc: 'Tầng 3: 10 chuyền SMT hồi Jig ngang 90° · Tầng 2: 5 đại chuyền PTH → Hàn sóng → AS → Điểm keo → Test 2 máy → Đóng gói Carton/Pallet · Tầng 1: Kho kệ Selective & 4 cửa Dock'
  },
  {
    id: 'custom-free',
    name: 'Tự xây mặt bằng từ số 0',
    icon: '✏️',
    desc: 'Đất trống hoàn toàn — tự kéo vẽ sàn gạch/epoxy/tôn nhám, xây tường, thêm tầng'
  }
];

// Kích thước vật lý chuẩn từ Asset Contracts (mm) để khởi tạo chính xác ngay cả khi gọi với DEFAULT_PART_CATALOG
const FALLBACK_ASSET_SPECS = {
  FAC_FREIGHT_ELEVATOR_01: { l: 2580, w: 2822, h: 3880, shape: 'elevator', hasInOutPorts: false, layer: '1_COLUMN_WALL' },
  CNV_BELT_1M_01:          { l: 1000, w: 600,  h: 800,  shape: 'parametric_module', hasInOutPorts: true, layer: '3_CONVEYOR', moduleId: 'belt_conveyor_1m' },
  MCH_STENCIL_PRINT_01:    { l: 1300, w: 1250, h: 1650, shape: 'machine', hasInOutPorts: true,  layer: '4_MACHINE' },
  MCH_PICK_PLACE_01:       { l: 1800, w: 1400, h: 1620, shape: 'machine', hasInOutPorts: true,  layer: '4_MACHINE' },
  MCH_REFLOW_OVEN_01:      { l: 3600, w: 1350, h: 1550, shape: 'oven',    hasInOutPorts: true,  layer: '4_MACHINE' },
  MCH_AOI_INLINE_01:       { l: 1200, w: 1250, h: 1820, shape: 'machine', hasInOutPorts: true,  layer: '4_MACHINE' },
  CNV_JIG_XFER_CROSS_01:   { l: 1200, w: 570,  h: 800,  shape: 'parametric_module', hasInOutPorts: true, layer: '3_CONVEYOR' },
  CNV_JIG_RETURN_HORIZ_01: { l: 1490, w: 428,  h: 800,  shape: 'parametric_module', hasInOutPorts: true, layer: '3_CONVEYOR' },
  OPR_OPERATOR_01:         { l: 508,  w: 399,  h: 1676, shape: 'operator', hasInOutPorts: false, layer: '5_WORKSTATION' },
  OPR_OPERATOR_SEATED_01:  { l: 508,  w: 519,  h: 1336, shape: 'operator', hasInOutPorts: false, layer: '5_WORKSTATION' },
  CNT_SMT_MAGAZINE_01:     { l: 458,  w: 401,  h: 560,  shape: 'tote',     hasInOutPorts: false, layer: '6_STORAGE' },
  CNT_TOTE_KLT_01:         { l: 600,  w: 400,  h: 280,  shape: 'tote',     hasInOutPorts: false, layer: '6_STORAGE' },
  CNT_PALLET_ESD_01:       { l: 1100, w: 1100, h: 140,  shape: 'pallet',   hasInOutPorts: false, layer: '6_STORAGE' },
  CNT_PALLET_PLASTIC_01:   { l: 1200, w: 1000, h: 150,  shape: 'pallet',   hasInOutPorts: false, layer: '6_STORAGE' },
  CNT_PALLET_WOOD_01:      { l: 1200, w: 1000, h: 150,  shape: 'pallet',   hasInOutPorts: false, layer: '6_STORAGE' },
  CNT_CARTON_BOX_01:       { l: 506,  w: 403,  h: 360,  shape: 'carton',   hasInOutPorts: false, layer: '6_STORAGE' },
  VEH_AGV_FORK_01:         { l: 900,  w: 1600, h: 1350, shape: 'forklift', hasInOutPorts: false, layer: '6_STORAGE' },
  VEH_FORKLIFT_ELEC_01:    { l: 1120, w: 2240, h: 2090, shape: 'forklift', hasInOutPorts: false, layer: '6_STORAGE' },
  VEH_REACH_TRUCK_01:      { l: 1130, w: 2229, h: 2540, shape: 'forklift', hasInOutPorts: false, layer: '6_STORAGE' },
  STR_DRY_CABINET_01:      { l: 1190, w: 707,  h: 1844, shape: 'rack',     hasInOutPorts: false, layer: '6_STORAGE' },
  LGC_PLC_CABINET_01:      { l: 990,  w: 674,  h: 1920, shape: 'model',    hasInOutPorts: false, layer: '4_MACHINE' },
  LGC_ANDON_BOARD_01:      { l: 1580, w: 520,  h: 2148, shape: 'model',    hasInOutPorts: false, layer: '4_MACHINE' },
  JIG_LIFTER_01:           { l: 1000, w: 800,  h: 850,  shape: 'model',    hasInOutPorts: true,  layer: '4_MACHINE' },
  STN_ESD_CHAIR_01:        { l: 501,  w: 527,  h: 980,  shape: 'stool',    hasInOutPorts: false, layer: '4_MACHINE' },
  STR_SHELF_MEDIUM_01:     { l: 2000, w: 660,  h: 1998, shape: 'rack',     hasInOutPorts: false, layer: '6_STORAGE' },
  STR_MAT_SHELF_01:        { l: 1400, w: 620,  h: 1580, shape: 'parametric_module', hasInOutPorts: false, layer: '6_STORAGE', moduleId: 'material_shelf_rack' },
  MCH_FLUX_SPRAY_01:       { l: 1100, w: 1050, h: 1700, shape: 'machine', hasInOutPorts: true,  layer: '4_MACHINE' },
  MCH_WAVE_SOLDER_PTH_01:  { l: 2580, w: 1374, h: 1760, shape: 'oven',    hasInOutPorts: true,  layer: '4_MACHINE' },
  CNV_PTH_CHAIN_01:        { l: 1496, w: 562,  h: 800,  shape: 'parametric_module', hasInOutPorts: true, layer: '3_CONVEYOR' },
  CNV_JIG_RETURN_01:       { l: 1000, w: 420,  h: 250,  shape: 'parametric_module', hasInOutPorts: true, layer: '3_CONVEYOR', moduleId: 'belt_conveyor_1m' },
  MCH_GLUE_SEMI_DUAL_01:   { l: 1116, w: 1041, h: 1461, shape: 'machine', hasInOutPorts: false, layer: '4_MACHINE' },
  MCH_SCREW_XY_01:         { l: 1100, w: 950,  h: 1720, shape: 'machine', hasInOutPorts: true,  layer: '4_MACHINE' },
  MCH_TEST_AUTO_01:        { l: 1600, w: 1200, h: 1850, shape: 'machine', hasInOutPorts: true,  layer: '4_MACHINE' },
  STN_QC_MICROSCOPE_01:    { l: 1390, w: 790,  h: 1502, shape: 'workstation', hasInOutPorts: false, layer: '4_MACHINE' },
  MCH_LASER_MARK_01:       { l: 950,  w: 950,  h: 1750, shape: 'machine', hasInOutPorts: true,  layer: '4_MACHINE' },
  STN_PACKING_BENCH_01:    { l: 1790, w: 880,  h: 1742, shape: 'workstation', hasInOutPorts: false, layer: '4_MACHINE' },
  STR_PALLET_RACK_01:      { l: 2740, w: 1120, h: 3782, shape: 'rack',     hasInOutPorts: false, layer: '6_STORAGE' },
  MCH_PALLET_WRAPPER_01:   { l: 2529, w: 1580, h: 2350, shape: 'machine', hasInOutPorts: false, layer: '4_MACHINE' },
  FAC_HIGHSPEED_DOOR_01:   { l: 3180, w: 465,  h: 3400, shape: 'model',    hasInOutPorts: false, layer: '1_COLUMN_WALL' },
  FAC_DOCK_LEVELER_01:     { l: 2800, w: 2320, h: 3180, shape: 'model',    hasInOutPorts: false, layer: '1_COLUMN_WALL' },
  LGC_AGV_CHARGER_01:      { l: 580,  w: 465,  h: 876,  shape: 'model',    hasInOutPorts: false, layer: '4_MACHINE' },
  FAC_OFFICE_BOOTH_01:     { l: 3210, w: 2410, h: 2600, shape: 'model',    hasInOutPorts: false, layer: '1_COLUMN_WALL' },
  FAC_AIR_SHOWER_01:       { l: 1800, w: 1501, h: 2340, shape: 'model',    hasInOutPorts: false, layer: '1_COLUMN_WALL' },
  FAC_ESD_TURNSTILE_01:    { l: 1284, w: 889,  h: 1176, shape: 'model',    hasInOutPorts: false, layer: '1_COLUMN_WALL' },
  FAC_AIR_COMPRESSOR_01:   { l: 2180, w: 1060, h: 1940, shape: 'model',    hasInOutPorts: false, layer: '1_COLUMN_WALL' },
  LGC_FIRE_STATION_01:     { l: 840,  w: 350,  h: 1448, shape: 'model',    hasInOutPorts: false, layer: '4_MACHINE' },
  OPR_CROWD_GROUP_01:      { l: 1240, w: 1240, h: 1676, shape: 'crowd_group',  hasInOutPorts: false, layer: '5_WORKSTATION' },
  LGC_WAYPOINT_PIN_01:     { l: 480,  w: 480,  h: 1078, shape: 'waypoint_pin', hasInOutPorts: false, layer: '4_MACHINE' }
};

export function createEms3FloorMegafactoryProject(catalog = []) {
  const safeCatalog = Array.isArray(catalog) ? catalog : [];
  const byAsset = Object.fromEntries(safeCatalog.filter(c => c && c.assetId).map(c => [c.assetId, c]));
  const byTpl = Object.fromEntries(safeCatalog.filter(c => c && c.tplId).map(c => [c.tplId, c]));

  const p = createBlankFactory();
  p.meta = {
    name: 'Nhà Máy Điện Tử 3 Tầng (10 Chuyền SMT)',
    width: 58000,
    depth: 40000,
    gridStepX: 6000,
    gridStepY: 6000
  };
  p.levels = [
    { id: 'lv-1', name: 'Tầng 1', elevation: 0,    height: 4500, visible: true },
    { id: 'lv-2', name: 'Tầng 2', elevation: 4500, height: 3900, visible: true },
    { id: 'lv-3', name: 'Tầng 3', elevation: 8400, height: 3900, visible: true }
  ];
  p.slabs = [
    {
      id: 'slab-lv1-dock',
      levelId: 'lv-1',
      name: 'Sân Bãi Cửa Dock Xuất Hàng',
      x: 0, y: 0, w: 3000, d: 40000,
      surface: 'concrete',
      tileW: 4000, tileL: 4000,
      color: '#475569',
      thickness: 220,
      floorLabel: 'SHIPPING DOCK'
    },
    {
      id: 'slab-lv1-wh',
      levelId: 'lv-1',
      name: 'Sàn Kho Kệ Selective & Tập Kết Thành Phẩm',
      x: 3000, y: 0, w: 55000, d: 40000,
      surface: 'tile',
      tileW: 800, tileL: 800,
      color: '#d6cfc2',
      thickness: 220,
      floorLabel: 'F1 · SELECTIVE WAREHOUSE & FG STAGING'
    },
    {
      id: 'slab-lv2-asm',
      levelId: 'lv-2',
      name: 'Sàn Phòng Sạch Tầng 2 (5 Đại Chuyền PTH · AS · Test · PK)',
      x: 0, y: 0, w: 58000, d: 40000,
      surface: 'epoxy_esd',
      tileW: 3000, tileL: 3000,
      color: '#2c3b4d',
      thickness: 220,
      floorLabel: 'F2 · PTH · WAVE SOLDER · ASSEMBLY · TEST · PACKING'
    },
    {
      id: 'slab-lv3-smt',
      levelId: 'lv-3',
      name: 'Sàn Phòng Sạch Tầng 3 (10 Chuyền SMT Hồi Jig Ngang)',
      x: 0, y: 0, w: 58000, d: 40000,
      surface: 'epoxy_esd',
      tileW: 3000, tileL: 3000,
      color: '#2b4644',
      thickness: 220,
      floorLabel: 'F3 · 10 HIGH-SPEED SMT CLEANROOM LINES'
    }
  ];

  p.zones = [
    { id: 'zone-f3-smt', name: 'Tầng 3 — Phòng sạch 10 Chuyền SMT', x: 0, y: 0, w: 58000, d: 40000, color: '#0d9488', visible: true },
    { id: 'zone-f2-asm', name: 'Tầng 2 — 5 Đại chuyền PTH · AS · Test · PK', x: 0, y: 0, w: 58000, d: 40000, color: '#2563eb', visible: true },
    { id: 'zone-f1-wh',  name: 'Tầng 1 — Kho Kệ Selective & 4 Cửa Dock', x: 0, y: 0, w: 58000, d: 40000, color: '#d97706', visible: true }
  ];

  const smtLineDefs = Array.from({ length: 10 }, (_, idx) => {
    const code = `SMT-${String(idx + 1).padStart(2, '0')}`;
    return {
      id: `line-smt-${String(idx + 1).padStart(2, '0')}`,
      zoneId: 'zone-f3-smt',
      name: `${code} (Hồi Jig Ngang 90°)`,
      color: idx < 5 ? '#0d9488' : '#14b8a6',
      visible: true
    };
  });
  const asmLineDefs = Array.from({ length: 5 }, (_, idx) => {
    const code = `ASM-${String(idx + 1).padStart(2, '0')}`;
    return {
      id: `line-asm-${String(idx + 1).padStart(2, '0')}`,
      zoneId: 'zone-f2-asm',
      name: `${code} (PTH → Hàn sóng → AS → Test → PK)`,
      color: '#2563eb',
      visible: true
    };
  });
  p.lines = [
    ...smtLineDefs,
    ...asmLineDefs,
    { id: 'line-log',    zoneId: 'zone-f1-wh', name: 'Đội Xe AGV & Thang Máy Đa Tầng', color: '#f59e0b', visible: true },
    { id: 'line-struct', zoneId: 'zone-f1-wh', name: 'Kết Cấu Kho & Hạ Tầng Phòng Sạch', color: '#64748b', visible: true }
  ];

  // ==========================================================================
  // TƯỜNG BAO 3 TẦNG (CHỪA 4 CỬA DOCK TẦNG 1) & ĐẠI LỘ VẠCH VÀNG 5S ĐA TẦNG
  // ==========================================================================
  p.paths = [
    // --- Tường bao & Đại lộ 5S Tầng 3 (lv-3) ---
    {
      id: 'wall-lv3-perimeter',
      kind: 'wall',
      levelId: 'lv-3',
      layer: '1_COLUMN_WALL',
      zoneId: 'zone-f3-smt',
      width: 220,
      height: 3900,
      points: [{ x: 0, y: 0 }, { x: 58000, y: 0 }, { x: 58000, y: 40000 }, { x: 0, y: 40000 }, { x: 0, y: 0 }]
    },
    {
      id: 'aisle-lv3-central',
      kind: 'aisle_5s',
      flowDir: 'bi',
      levelId: 'lv-3',
      layer: '2_WALKWAY',
      zoneId: 'zone-f3-smt',
      width: 2800,
      floorLabel: 'ĐẠI LỘ AGV SMT TRUNG TÂM · 5S',
      points: [{ x: 25000, y: 1700 }, { x: 25000, y: 38100 }]
    },
    {
      id: 'aisle-lv3-east-elev',
      kind: 'aisle_5s',
      flowDir: 'bi',
      levelId: 'lv-3',
      layer: '2_WALKWAY',
      zoneId: 'zone-f3-smt',
      width: 3000,
      floorLabel: 'TRỤC THANG MÁY E1/E2 · 5S',
      points: [{ x: 50200, y: 1700 }, { x: 50200, y: 38100 }]
    },
    {
      id: 'aisle-lv3-north-cross',
      kind: 'aisle_5s',
      flowDir: 'bi',
      levelId: 'lv-3',
      layer: '2_WALKWAY',
      zoneId: 'zone-f3-smt',
      width: 2200,
      points: [{ x: 25000, y: 1700 }, { x: 50200, y: 1700 }]
    },
    {
      id: 'aisle-lv3-south-cross',
      kind: 'aisle_5s',
      flowDir: 'bi',
      levelId: 'lv-3',
      layer: '2_WALKWAY',
      zoneId: 'zone-f3-smt',
      width: 2400,
      points: [{ x: 25000, y: 38100 }, { x: 50200, y: 38100 }]
    },
    {
      id: 'aisle-lv3-e1-spur',
      kind: 'aisle_5s',
      flowDir: 'bi',
      levelId: 'lv-3',
      layer: '2_WALKWAY',
      zoneId: 'zone-f3-smt',
      width: 2600,
      points: [{ x: 50200, y: 12000 }, { x: 52200, y: 12000 }]
    },
    {
      id: 'aisle-lv3-e2-spur',
      kind: 'aisle_5s',
      flowDir: 'bi',
      levelId: 'lv-3',
      layer: '2_WALKWAY',
      zoneId: 'zone-f3-smt',
      width: 2600,
      points: [{ x: 50200, y: 28000 }, { x: 52200, y: 28000 }]
    },

    // --- Tường bao & Vành đai 5S Tầng 2 (lv-2) ---
    {
      id: 'wall-lv2-perimeter',
      kind: 'wall',
      levelId: 'lv-2',
      layer: '1_COLUMN_WALL',
      zoneId: 'zone-f2-asm',
      width: 220,
      height: 3900,
      points: [{ x: 0, y: 0 }, { x: 58000, y: 0 }, { x: 58000, y: 40000 }, { x: 0, y: 40000 }, { x: 0, y: 0 }]
    },
    {
      id: 'aisle-lv2-west-feed',
      kind: 'aisle_5s',
      flowDir: 'bi',
      levelId: 'lv-2',
      layer: '2_WALKWAY',
      zoneId: 'zone-f2-asm',
      width: 2600,
      floorLabel: 'TRỤC CẤP PHÔI PTH IP1–IP5 · 5S',
      points: [{ x: 2400, y: 2000 }, { x: 2400, y: 37800 }]
    },
    {
      id: 'aisle-lv2-north',
      kind: 'aisle_5s',
      flowDir: 'bi',
      levelId: 'lv-2',
      layer: '2_WALKWAY',
      zoneId: 'zone-f2-asm',
      width: 2400,
      points: [{ x: 2400, y: 2000 }, { x: 50200, y: 2000 }]
    },
    {
      id: 'aisle-lv2-south',
      kind: 'aisle_5s',
      flowDir: 'bi',
      levelId: 'lv-2',
      layer: '2_WALKWAY',
      zoneId: 'zone-f2-asm',
      width: 2400,
      points: [{ x: 2400, y: 37800 }, { x: 50200, y: 37800 }]
    },
    {
      id: 'aisle-lv2-east-elev',
      kind: 'aisle_5s',
      flowDir: 'bi',
      levelId: 'lv-2',
      layer: '2_WALKWAY',
      zoneId: 'zone-f2-asm',
      width: 3000,
      floorLabel: 'ĐẠI LỘ THANG MÁY E1–E4 · 5S',
      points: [{ x: 50200, y: 2000 }, { x: 50200, y: 37800 }]
    },
    {
      id: 'aisle-lv2-e3-spur',
      kind: 'aisle_5s',
      flowDir: 'bi',
      levelId: 'lv-2',
      layer: '2_WALKWAY',
      zoneId: 'zone-f2-asm',
      width: 2600,
      points: [{ x: 50200, y: 6000 }, { x: 52200, y: 6000 }]
    },
    {
      id: 'aisle-lv2-e1-spur',
      kind: 'aisle_5s',
      flowDir: 'bi',
      levelId: 'lv-2',
      layer: '2_WALKWAY',
      zoneId: 'zone-f2-asm',
      width: 2600,
      points: [{ x: 50200, y: 12000 }, { x: 52200, y: 12000 }]
    },
    {
      id: 'aisle-lv2-e2-spur',
      kind: 'aisle_5s',
      flowDir: 'bi',
      levelId: 'lv-2',
      layer: '2_WALKWAY',
      zoneId: 'zone-f2-asm',
      width: 2600,
      points: [{ x: 50200, y: 28000 }, { x: 52200, y: 28000 }]
    },
    {
      id: 'aisle-lv2-e4-spur',
      kind: 'aisle_5s',
      flowDir: 'bi',
      levelId: 'lv-2',
      layer: '2_WALKWAY',
      zoneId: 'zone-f2-asm',
      width: 2600,
      points: [{ x: 50200, y: 34000 }, { x: 52200, y: 34000 }]
    },

    // --- Tường bao (chừa 4 cửa Dock Tây x=3200) & Đại lộ 5S Tầng 1 (lv-1) ---
    {
      id: 'wall-lv1-nse',
      kind: 'wall',
      levelId: 'lv-1',
      layer: '1_COLUMN_WALL',
      zoneId: 'zone-f1-wh',
      width: 220,
      height: 4500,
      points: [{ x: 3200, y: 0 }, { x: 58000, y: 0 }, { x: 58000, y: 40000 }, { x: 3200, y: 40000 }]
    },
    {
      id: 'wall-lv1-dock-seg1',
      kind: 'wall',
      levelId: 'lv-1',
      layer: '1_COLUMN_WALL',
      zoneId: 'zone-f1-wh',
      width: 220,
      height: 4500,
      points: [{ x: 3200, y: 0 }, { x: 3200, y: 6800 }]
    },
    {
      id: 'wall-lv1-dock-seg2',
      kind: 'wall',
      levelId: 'lv-1',
      layer: '1_COLUMN_WALL',
      zoneId: 'zone-f1-wh',
      width: 220,
      height: 4500,
      points: [{ x: 3200, y: 10200 }, { x: 3200, y: 14300 }]
    },
    {
      id: 'wall-lv1-dock-seg3',
      kind: 'wall',
      levelId: 'lv-1',
      layer: '1_COLUMN_WALL',
      zoneId: 'zone-f1-wh',
      width: 220,
      height: 4500,
      points: [{ x: 3200, y: 17700 }, { x: 3200, y: 21800 }]
    },
    {
      id: 'wall-lv1-dock-seg4',
      kind: 'wall',
      levelId: 'lv-1',
      layer: '1_COLUMN_WALL',
      zoneId: 'zone-f1-wh',
      width: 220,
      height: 4500,
      points: [{ x: 3200, y: 25200 }, { x: 3200, y: 29300 }]
    },
    {
      id: 'wall-lv1-dock-seg5',
      kind: 'wall',
      levelId: 'lv-1',
      layer: '1_COLUMN_WALL',
      zoneId: 'zone-f1-wh',
      width: 220,
      height: 4500,
      points: [{ x: 3200, y: 32700 }, { x: 3200, y: 40000 }]
    },
    {
      id: 'aisle-lv1-east-elev',
      kind: 'aisle_5s',
      flowDir: 'bi',
      levelId: 'lv-1',
      layer: '2_WALKWAY',
      zoneId: 'zone-f1-wh',
      width: 3000,
      floorLabel: 'ĐẠI LỘ KHO & THANG E3/E4 · 5S',
      points: [{ x: 50200, y: 2800 }, { x: 50200, y: 37200 }]
    },
    {
      id: 'aisle-lv1-wh-feeder',
      kind: 'aisle_5s',
      flowDir: 'bi',
      levelId: 'lv-1',
      layer: '2_WALKWAY',
      zoneId: 'zone-f1-wh',
      width: 2600,
      points: [{ x: 41300, y: 4800 }, { x: 41300, y: 35200 }]
    },
    {
      id: 'aisle-lv1-e3-link',
      kind: 'aisle_5s',
      flowDir: 'bi',
      levelId: 'lv-1',
      layer: '2_WALKWAY',
      zoneId: 'zone-f1-wh',
      width: 2600,
      points: [{ x: 41300, y: 6000 }, { x: 52200, y: 6000 }]
    },
    {
      id: 'aisle-lv1-mid-north',
      kind: 'aisle_5s',
      flowDir: 'bi',
      levelId: 'lv-1',
      layer: '2_WALKWAY',
      zoneId: 'zone-f1-wh',
      width: 2600,
      points: [{ x: 41300, y: 13600 }, { x: 50200, y: 13600 }]
    },
    {
      id: 'aisle-lv1-mid-south',
      kind: 'aisle_5s',
      flowDir: 'bi',
      levelId: 'lv-1',
      layer: '2_WALKWAY',
      zoneId: 'zone-f1-wh',
      width: 2600,
      points: [{ x: 41300, y: 22800 }, { x: 50200, y: 22800 }]
    },
    {
      id: 'aisle-lv1-south-wh4',
      kind: 'aisle_5s',
      flowDir: 'bi',
      levelId: 'lv-1',
      layer: '2_WALKWAY',
      zoneId: 'zone-f1-wh',
      width: 2600,
      points: [{ x: 41300, y: 32000 }, { x: 50200, y: 32000 }]
    },
    {
      id: 'aisle-lv1-e4-spur',
      kind: 'aisle_5s',
      flowDir: 'bi',
      levelId: 'lv-1',
      layer: '2_WALKWAY',
      zoneId: 'zone-f1-wh',
      width: 2600,
      points: [{ x: 50200, y: 34000 }, { x: 52200, y: 34000 }]
    },
    {
      id: 'aisle-lv1-rack-lane1',
      kind: 'aisle_5s',
      flowDir: 'bi',
      levelId: 'lv-1',
      layer: '2_WALKWAY',
      zoneId: 'zone-f1-wh',
      width: 2600,
      points: [{ x: 4800, y: 14000 }, { x: 33200, y: 14000 }]
    },
    {
      id: 'aisle-lv1-rack-lane2',
      kind: 'aisle_5s',
      flowDir: 'bi',
      levelId: 'lv-1',
      layer: '2_WALKWAY',
      zoneId: 'zone-f1-wh',
      width: 2600,
      points: [{ x: 4800, y: 25000 }, { x: 33200, y: 25000 }]
    },
    {
      id: 'walkway-lv1-tour',
      kind: 'walkway',
      flowDir: 'bi',
      levelId: 'lv-1',
      layer: '2_WALKWAY',
      zoneId: 'zone-f1-wh',
      width: 1800,
      floorLabel: 'LỐI ĐI THAM QUAN & KIỂM TRA 5S',
      points: [{ x: 31200, y: 3200 }, { x: 31200, y: 36200 }]
    }
  ];

  const floorMarkings = [];
  const parts = [];
  let seq = 1;

  const add = (assetId, fallbackTpl, ov = {}) => {
    const spec = FALLBACK_ASSET_SPECS[assetId] || null;
    const baseTpl = byAsset[assetId] || byTpl[fallbackTpl] || safeCatalog[0] || {};
    const matchedExact = baseTpl.assetId === assetId;
    const effectiveModuleId = ov.moduleId !== undefined
      ? ov.moduleId
      : (matchedExact ? (baseTpl.moduleId ?? null) : (spec?.moduleId ?? null));
    const part = createPartFromTemplate(baseTpl, {
      seqNum: seq,
      createdOrder: seq,
      assetId,
      moduleId: effectiveModuleId,
      isContractAsset: matchedExact ? (baseTpl.isContractAsset ?? !effectiveModuleId) : Boolean(!effectiveModuleId),
      meshUrl: matchedExact
        ? (baseTpl.meshUrl ?? (!effectiveModuleId ? `assets/glb/${assetId}.glb` : null))
        : (!effectiveModuleId ? `assets/glb/${assetId}.glb` : null),
      shape: matchedExact ? baseTpl.shape : (spec?.shape || baseTpl.shape || 'machine'),
      layer: matchedExact ? baseTpl.layer : (spec?.layer || baseTpl.layer || '4_MACHINE'),
      hasInOutPorts: matchedExact ? baseTpl.hasInOutPorts : (spec?.hasInOutPorts ?? baseTpl.hasInOutPorts ?? false),
      l: matchedExact ? baseTpl.l : (spec?.l ?? baseTpl.l ?? 1200),
      w: matchedExact ? baseTpl.w : (spec?.w ?? baseTpl.w ?? 1000),
      h: matchedExact ? baseTpl.h : (spec?.h ?? baseTpl.h ?? 1500),
      ...ov
    });
    seq += 1;
    parts.push(part);
    return part;
  };

  // ==========================================================================
  // 4 THANG MÁY TẢI HÀNG ĐA TẦNG (E1, E2: T2⇅T3 WIP · E3, E4: T1⇅T2 FG)
  // Cửa cabin mở xuyên tâm ±X hướng trực diện ra Đại lộ Đông x = 50200
  // ==========================================================================
  add('FAC_FREIGHT_ELEVATOR_01', 'mc-plc-cab', {
    id: 'elev-e1',
    name: 'Thang máy WIP Bắc E1 (T2 ⇅ T3)',
    flowLabel: 'E1',
    levelId: 'lv-2',
    targetLevelId: 'lv-3',
    x: 54000, y: 12000, rotDeg: 90,
    elevSpeedM_s: 1.5, elevDoorSec: 0.65,
    zoneId: 'zone-f2-asm', lineId: 'line-log'
  });
  add('FAC_FREIGHT_ELEVATOR_01', 'mc-plc-cab', {
    id: 'elev-e2',
    name: 'Thang máy WIP Nam E2 (T2 ⇅ T3)',
    flowLabel: 'E2',
    levelId: 'lv-2',
    targetLevelId: 'lv-3',
    x: 54000, y: 28000, rotDeg: 90,
    elevSpeedM_s: 1.5, elevDoorSec: 0.65,
    zoneId: 'zone-f2-asm', lineId: 'line-log'
  });
  add('FAC_FREIGHT_ELEVATOR_01', 'mc-plc-cab', {
    id: 'elev-e3',
    name: 'Thang máy Thành phẩm Bắc E3 (T1 ⇅ T2)',
    flowLabel: 'E3',
    levelId: 'lv-1',
    targetLevelId: 'lv-2',
    x: 54000, y: 6000, rotDeg: 90,
    elevSpeedM_s: 1.5, elevDoorSec: 0.65,
    zoneId: 'zone-f1-wh', lineId: 'line-log'
  });
  add('FAC_FREIGHT_ELEVATOR_01', 'mc-plc-cab', {
    id: 'elev-e4',
    name: 'Thang máy Thành phẩm Nam E4 (T1 ⇅ T2)',
    flowLabel: 'E4',
    levelId: 'lv-1',
    targetLevelId: 'lv-2',
    x: 54000, y: 34000, rotDeg: 90,
    elevSpeedM_s: 1.5, elevDoorSec: 0.65,
    zoneId: 'zone-f1-wh', lineId: 'line-log'
  });

  // ==========================================================================
  // TẦNG 3 (lv-3): 10 CHUYỀN SMT KHÉP KÍN HỒI JIG NGANG 90° + 4 AGV NÂNG V31–V34
  // ==========================================================================
  const smtYs = [5400, 12200, 19000, 25800, 32600];
  for (let i = 1; i <= 10; i++) {
    const isEastBank = i > 5;
    const rowIdx = (i - 1) % 5;
    const lineY = smtYs[rowIdx];
    const xStart = isEastBank ? 28200 : 4200;
    const xEnd = xStart + 16900;
    const lineCode = `SMT-${String(i).padStart(2, '0')}`;
    const lineId = `line-smt-${String(i).padStart(2, '0')}`;

    floorMarkings.push({
      id: `fm-smt-${String(i).padStart(2, '0')}`,
      levelId: 'lv-3',
      markingType: 'yellow_esd',
      label: lineCode,
      name: `Chuyền ${lineCode} · Hồi Jig Ngang 4 Góc 90°`,
      targetUph: 1500,
      x: xStart - 700,
      y: lineY - 2400,
      w: 19400,
      d: 4300
    });

    // 1. Băng tải đầu vào SMT [xStart .. xStart+2000]
    add('CNV_BELT_1M_01', 'mod-belt-1m', {
      name: `${lineCode} · Băng cấp PCB (2.0m)`,
      levelId: 'lv-3', zoneId: 'zone-f3-smt', lineId,
      x: xStart + 1000, y: lineY, l: 2000, w: 600, h: 800, rotDeg: 0,
      speedM_s: 0.90, pitchCm: 30, pitchSec: 0.33,
      accessories: {
        endSensor: { on: true },
        jigLoop: { enabled: true, jigType: 'JIG_SMT_OVEN_01', count: 5 }
      }
    });
    // 2. Máy in kem thiếc Stencil [+2000 .. +3300]
    add('MCH_STENCIL_PRINT_01', 'mc-cnc', {
      name: `${lineCode} · Máy in kem thiếc Stencil`,
      roofLabel: 'STENCIL',
      levelId: 'lv-3', zoneId: 'zone-f3-smt', lineId,
      x: xStart + 2650, y: lineY, l: 1300, rotDeg: 0,
      testCode: 'S1', testTimeSec: 2.2, manualCycleTime: true
    });
    // 3. Băng nối #1 [+3300 .. +4100]
    add('CNV_BELT_1M_01', 'mod-belt-1m', {
      name: `${lineCode} · Băng nối #1`,
      levelId: 'lv-3', zoneId: 'zone-f3-smt', lineId,
      x: xStart + 3700, y: lineY, l: 800, w: 600, h: 800, rotDeg: 0,
      speedM_s: 0.90, pitchCm: 30, pitchSec: 0.33
    });
    // 4. Máy gắp linh kiện Chip Mounter [+4100 .. +5900]
    add('MCH_PICK_PLACE_01', 'mc-cnc', {
      name: `${lineCode} · Máy gắp Chip Mounter #1`,
      roofLabel: 'CHIP MNT',
      levelId: 'lv-3', zoneId: 'zone-f3-smt', lineId,
      x: xStart + 5000, y: lineY, l: 1800, rotDeg: 0,
      testCode: 'S2', testTimeSec: 2.4, manualCycleTime: true
    });
    // 5. Máy gắp linh kiện IC Mounter [+5900 .. +7700]
    add('MCH_PICK_PLACE_01', 'mc-cnc', {
      name: `${lineCode} · Máy gắp IC Mounter #2`,
      roofLabel: 'IC MNT',
      levelId: 'lv-3', zoneId: 'zone-f3-smt', lineId,
      x: xStart + 6800, y: lineY, l: 1800, rotDeg: 0,
      testCode: 'S3', testTimeSec: 2.4, manualCycleTime: true
    });
    // 6. Băng nối #2 [+7700 .. +8500]
    add('CNV_BELT_1M_01', 'mod-belt-1m', {
      name: `${lineCode} · Băng nối #2`,
      levelId: 'lv-3', zoneId: 'zone-f3-smt', lineId,
      x: xStart + 8100, y: lineY, l: 800, w: 600, h: 800, rotDeg: 0,
      speedM_s: 0.90, pitchCm: 30, pitchSec: 0.33
    });
    // 7. Lò hàn đối lưu Reflow 8 vùng [+8500 .. +12100]
    add('MCH_REFLOW_OVEN_01', 'mc-oven-9m', {
      name: `${lineCode} · Lò hàn Reflow 8 vùng`,
      roofLabel: 'REFLOW 8Z',
      levelId: 'lv-3', zoneId: 'zone-f3-smt', lineId,
      x: xStart + 10300, y: lineY, l: 3600, rotDeg: 0,
      testCode: 'S4', testTimeSec: 2.4, manualCycleTime: true
    });
    // 8. Băng nối #3 [+12100 .. +12900]
    add('CNV_BELT_1M_01', 'mod-belt-1m', {
      name: `${lineCode} · Băng nối #3`,
      levelId: 'lv-3', zoneId: 'zone-f3-smt', lineId,
      x: xStart + 12500, y: lineY, l: 800, w: 600, h: 800, rotDeg: 0,
      speedM_s: 0.90, pitchCm: 30, pitchSec: 0.33
    });
    // 9. Máy kiểm tra quang học AOI 3D [+12900 .. +14100]
    add('MCH_AOI_INLINE_01', 'mc-aoi', {
      name: `${lineCode} · Máy kiểm tra AOI 3D`,
      roofLabel: 'AOI 3D',
      levelId: 'lv-3', zoneId: 'zone-f3-smt', lineId,
      x: xStart + 13500, y: lineY, l: 1200, rotDeg: 0,
      testCode: 'AOI', testTimeSec: 2.2, failRatePct: 6, manualCycleTime: true
    });
    // 10. Băng ra hàng cuối chuyền [+14100 .. +16900]
    add('CNV_BELT_1M_01', 'mod-belt-1m', {
      name: `${lineCode} · Băng ra hàng SMT (2.8m)`,
      levelId: 'lv-3', zoneId: 'zone-f3-smt', lineId,
      x: xStart + 15500, y: lineY, l: 2800, w: 600, h: 800, rotDeg: 0,
      speedM_s: 0.90, pitchCm: 30, pitchSec: 0.33,
      accessories: { endSensor: { on: true } }
    });

    // 11. Vòng hồi Jig ngang SMT 4 góc 90° khép kín (y - 2000 .. y)
    add('CNV_JIG_XFER_CROSS_01', 'cv-turn-1m', {
      name: `${lineCode} · Chuyển Jig ngang Phải 90°`,
      levelId: 'lv-3', zoneId: 'zone-f3-smt', lineId,
      x: xEnd + 285, y: lineY - 1000, l: 2000, w: 570, h: 800, rotDeg: -90,
      speedM_s: 1.25, pitchCm: 30, pitchSec: 0.24
    });
    add('CNV_JIG_RETURN_HORIZ_01', 'cv-roller-2.4m', {
      name: `${lineCode} · Băng hồi Jig dọc (16.9m)`,
      levelId: 'lv-3', zoneId: 'zone-f3-smt', lineId,
      x: (xStart + xEnd) / 2, y: lineY - 2000, l: xEnd - xStart, w: 420, h: 800, rotDeg: 180,
      speedM_s: 1.25, pitchCm: 30, pitchSec: 0.24
    });
    add('CNV_JIG_XFER_CROSS_01', 'cv-turn-1m', {
      name: `${lineCode} · Chuyển Jig ngang Trái 90°`,
      levelId: 'lv-3', zoneId: 'zone-f3-smt', lineId,
      x: xStart - 285, y: lineY - 1000, l: 2000, w: 570, h: 800, rotDeg: 90,
      speedM_s: 1.25, pitchCm: 30, pitchSec: 0.24
    });

    // 12. Nhân sự thao tác & Pallet/Magazine phía +Y
    const opIn = add('OPR_OPERATOR_01', 'ws-single', {
      name: `${lineCode} · OP Cấp PCB`,
      levelId: 'lv-3', zoneId: 'zone-f3-smt', lineId,
      opRole: 'input', stationCode: 'IN', useJig: true,
      cycleTimeSec: 2.2, pickTimeSec: 0.22, placeTimeSec: 0.22, manualCycleTime: true,
      x: xStart + 900, y: lineY + 850, rotDeg: 180
    });
    add('CNT_SMT_MAGAZINE_01', 'lg-tote-klt', {
      name: `${lineCode} · Khay Magazine PCB`,
      levelId: 'lv-3', zoneId: 'zone-f3-smt', lineId,
      containerKind: 'input', capacity: 60, linkedOpId: opIn.id,
      x: xStart + 250, y: lineY + 1000, rotDeg: 0
    });
    const opNg = add('OPR_OPERATOR_01', 'ws-single', {
      name: `${lineCode} · OP Thu NG AOI`,
      levelId: 'lv-3', zoneId: 'zone-f3-smt', lineId,
      opRole: 'output', stationCode: 'NG',
      cycleTimeSec: 2.2, pickTimeSec: 0.22, placeTimeSec: 0.22, manualCycleTime: true,
      x: xStart + 14800, y: lineY + 850, rotDeg: 180
    });
    add('CNT_TOTE_KLT_01', 'lg-tote-klt', {
      name: `${lineCode} · Thùng NG AOI`,
      levelId: 'lv-3', zoneId: 'zone-f3-smt', lineId,
      color: '#dc2626', containerKind: 'output', capacity: 24, linkedOpId: opNg.id,
      x: xStart + 14800, y: lineY + 1520, rotDeg: 0
    });
    const opOut = add('OPR_OPERATOR_01', 'ws-single', {
      name: `${lineCode} · OP Ra Mạch PCBA`,
      levelId: 'lv-3', zoneId: 'zone-f3-smt', lineId,
      opRole: 'output', stationCode: 'OUT',
      cycleTimeSec: 2.2, pickTimeSec: 0.22, placeTimeSec: 0.22, manualCycleTime: true,
      x: xStart + 16100, y: lineY + 850, rotDeg: 180
    });
    add('CNT_PALLET_ESD_01', 'lg-pallet', {
      name: `Pallet PCBA ${lineCode} (PS${i})`,
      flowLabel: `PS${i}`,
      levelId: 'lv-3', zoneId: 'zone-f3-smt', lineId,
      containerKind: 'output', capacity: 6, linkedOpId: opOut.id,
      x: xEnd + 1150, y: lineY + 950, rotDeg: 0
    });
  }

  // 4 Fork AGVs trên Tầng 3 (VEH_AGV_FORK_01 có càng nâng trực tiếp Pallet ESD sàn)
  const v3Specs = [
    { code: 'V31', x: 25000, y: 8800 },
    { code: 'V32', x: 25000, y: 22400 },
    { code: 'V33', x: 50200, y: 8800 },
    { code: 'V34', x: 50200, y: 22400 }
  ];
  for (const vs of v3Specs) {
    add('VEH_AGV_FORK_01', 'lg-forklift', {
      name: `Xe AGV Càng Nâng SMT ${vs.code}`,
      flowLabel: vs.code,
      levelId: 'lv-3', zoneId: 'zone-f3-smt', lineId: 'line-log',
      vehMode: 'auto_flow', vehSpeedM_s: 2.0, vehLoadSec: 1.0,
      x: vs.x, y: vs.y, rotDeg: 0
    });
  }

  // Thiết bị phụ trợ phòng sạch Tầng 3 (line-struct)
  add('STR_DRY_CABINET_01', 'lg-rack-3t', {
    name: 'Tủ chống ẩm linh kiện IC #1',
    levelId: 'lv-3', zoneId: 'zone-f3-smt', lineId: 'line-struct',
    x: 1800, y: 8800, rotDeg: 90
  });
  add('STR_DRY_CABINET_01', 'lg-rack-3t', {
    name: 'Tủ chống ẩm linh kiện IC #2',
    levelId: 'lv-3', zoneId: 'zone-f3-smt', lineId: 'line-struct',
    x: 1800, y: 22400, rotDeg: 90
  });
  add('LGC_PLC_CABINET_01', 'mc-plc-cab', {
    name: 'Tủ điều khiển PLC Phòng sạch Bắc',
    levelId: 'lv-3', zoneId: 'zone-f3-smt', lineId: 'line-struct',
    x: 1800, y: 15600, rotDeg: 90
  });
  add('LGC_PLC_CABINET_01', 'mc-plc-cab', {
    name: 'Tủ điều khiển PLC Phòng sạch Nam',
    levelId: 'lv-3', zoneId: 'zone-f3-smt', lineId: 'line-struct',
    x: 1800, y: 29200, rotDeg: 90
  });
  add('LGC_ANDON_BOARD_01', 'mc-plc-cab', {
    name: 'Bảng KPI & Andon Trung Tâm SMT Tầng 3',
    levelId: 'lv-3', zoneId: 'zone-f3-smt', lineId: 'line-struct',
    x: 25000, y: 39200, rotDeg: 180
  });

  // ==========================================================================
  // TẦNG 2 (lv-2): 5 ĐẠI CHUYỀN 4 CÔNG ĐOẠN (PTH → AS → TEST → PK) + 3 AGV VF1–VF3
  // ==========================================================================
  const asmYs = [5800, 12400, 19000, 25600, 32200];
  for (let k = 1; k <= 5; k++) {
    const lineY = asmYs[k - 1];
    const lineCode = `ASM-${String(k).padStart(2, '0')}`;
    const lineId = `line-asm-${String(k).padStart(2, '0')}`;

    floorMarkings.push({
      id: `fm-asm-${String(k).padStart(2, '0')}`,
      levelId: 'lv-2',
      markingType: 'yellow_esd',
      label: lineCode,
      name: `Đại chuyền ${lineCode} · PTH → Hàn sóng → Lắp ráp AS → Test đôi → Đóng gói Pallet`,
      targetUph: 2570,
      x: 4000,
      y: lineY - 2300,
      w: 43800,
      d: 4700
    });

    // --- 1. Công đoạn PTH (x = 4500 .. 18280) ---
    add('JIG_LIFTER_01', 'cv-turn-1m', {
      name: `${lineCode} · Lifter Nâng Jig PTH`,
      levelId: 'lv-2', zoneId: 'zone-f2-asm', lineId,
      lifterMode: 'up', x: 5800, y: lineY, rotDeg: 0
    });
    add('CNV_BELT_1M_01', 'mod-belt-1m', {
      name: `${lineCode} · Băng cắm linh kiện PTH (4.6m)`,
      levelId: 'lv-2', zoneId: 'zone-f2-asm', lineId,
      x: 8600, y: lineY, l: 4600, w: 600, h: 800, rotDeg: 0,
      speedM_s: 0.75, pitchCm: 30, pitchSec: 0.40,
      accessories: {
        lamp: { on: true },
        sop: { left: false, right: true },
        andon: { on: true },
        endSensor: { on: true },
        jigLoop: { enabled: true, jigType: 'JIG_CARRIER_01', count: 5 },
        mountedAccs: [{ id: `ion-${k}`, kind: 'ionizer_bar', posFrac: 0.55, side: 'center' }]
      }
    });
    const opPthIn = add('OPR_OPERATOR_01', 'ws-single', {
      name: `${lineCode} · OP Nạp Phôi PTH`,
      levelId: 'lv-2', zoneId: 'zone-f2-asm', lineId,
      opRole: 'input', stationCode: 'IN', useJig: true,
      cycleTimeSec: 1.28, pickTimeSec: 0.18, placeTimeSec: 0.18, manualCycleTime: true,
      x: 6900, y: lineY + 920, rotDeg: 180
    });
    add('CNT_PALLET_ESD_01', 'lg-pallet', {
      name: `Pallet Cấp Phôi PTH IP${k}`,
      flowLabel: `IP${k}`,
      levelId: 'lv-2', zoneId: 'zone-f2-asm', lineId,
      containerKind: 'input', capacity: 48, linkedOpId: opPthIn.id,
      x: 4550, y: lineY + 1000, rotDeg: 0
    });
    const chairP1 = add('STN_ESD_CHAIR_01', 'ws-single', {
      name: `${lineCode} · Ghế ESD Trạm P1`,
      levelId: 'lv-2', zoneId: 'zone-f2-asm', lineId,
      x: 8900, y: lineY + 1020, rotDeg: 180
    });
    add('OPR_OPERATOR_SEATED_01', 'ws-single', {
      name: `${lineCode} · OP Cắm Linh Kiện P1 (Ngồi)`,
      levelId: 'lv-2', zoneId: 'zone-f2-asm', lineId,
      opRole: 'station', stationCode: 'P1', seated: true, seatPartId: chairP1.id,
      cycleTimeSec: 1.35, pickTimeSec: 0.18, placeTimeSec: 0.18, manualCycleTime: true,
      x: 8900, y: lineY + 1020, rotDeg: 180
    });
    add('STR_MAT_SHELF_01', 'mod-mat-shelf-rack', {
      name: `${lineCode} · Kệ Giá Liệu Nghiêng 2 Tầng`,
      levelId: 'lv-2', zoneId: 'zone-f2-asm', lineId,
      moduleId: 'material_shelf_rack', assetId: 'STR_MAT_SHELF_01',
      shelfTiers: 2, shelfTilt: 'tilted',
      x: 8900, y: lineY - 950, rotDeg: 0
    });
    add('MCH_FLUX_SPRAY_01', 'mc-cnc', {
      name: `${lineCode} · Buồng Phun Flux`,
      roofLabel: 'FLUX',
      levelId: 'lv-2', zoneId: 'zone-f2-asm', lineId,
      x: 11450, y: lineY, l: 1100, rotDeg: 0,
      testCode: 'FLX', testTimeSec: 1.30, manualCycleTime: true
    });
    add('MCH_WAVE_SOLDER_PTH_01', 'mc-oven-9m', {
      name: `${lineCode} · Lò Hàn Sóng PTH`,
      roofLabel: 'WAVE SOLDER',
      levelId: 'lv-2', zoneId: 'zone-f2-asm', lineId,
      x: 13290, y: lineY, l: 2580, rotDeg: 0,
      testCode: 'WAV', testTimeSec: 1.38, manualCycleTime: true
    });
    add('CNV_PTH_CHAIN_01', 'mod-belt-1m', {
      name: `${lineCode} · Băng Xích PTH & Quạt Hạ Nhiệt (2.7m)`,
      levelId: 'lv-2', zoneId: 'zone-f2-asm', lineId,
      x: 15930, y: lineY, l: 2700, w: 562, h: 800, rotDeg: 0,
      speedM_s: 0.75, pitchCm: 30, pitchSec: 0.40,
      accessories: { coolingFan: { on: true }, endSensor: { on: true } }
    });
    add('CNV_JIG_RETURN_01', 'cv-roller-2.4m', {
      name: `${lineCode} · Băng Hồi Jig Gầm PTH (10.98m)`,
      levelId: 'lv-2', zoneId: 'zone-f2-asm', lineId,
      moduleId: 'belt_conveyor_1m',
      x: 11790, y: lineY, l: 10980, w: 420, h: 250, rotDeg: 180,
      pitchCm: 30, pitchSec: null, speedM_s: null,
      accessories: { endSensor: { on: false } }
    });
    add('JIG_LIFTER_01', 'cv-turn-1m', {
      name: `${lineCode} · Lifter Hạ Jig PTH`,
      levelId: 'lv-2', zoneId: 'zone-f2-asm', lineId,
      lifterMode: 'down', x: 17780, y: lineY, rotDeg: 0
    });
    add('OPR_OPERATOR_01', 'ws-single', {
      name: `${lineCode} · OP A1 (Tháo Jig PTH → AS)`,
      levelId: 'lv-2', zoneId: 'zone-f2-asm', lineId,
      opRole: 'station', stationCode: 'A1', releaseJig: false,
      cycleTimeSec: 1.30, pickTimeSec: 0.18, placeTimeSec: 0.18, manualCycleTime: true,
      x: 16850, y: lineY + 920, rotDeg: 180
    });

    // --- 2. Công đoạn Lắp ráp AS (x = 19100 .. 27200) ---
    add('CNV_BELT_1M_01', 'mod-belt-1m', {
      name: `${lineCode} · Băng Lắp Ráp AS (5.6m)`,
      levelId: 'lv-2', zoneId: 'zone-f2-asm', lineId,
      x: 21900, y: lineY, l: 5600, w: 600, h: 800, rotDeg: 0,
      speedM_s: 0.75, pitchCm: 30, pitchSec: 0.40,
      accessories: {
        shelf: { left: false, right: true, width: 280 },
        lamp: { on: true },
        sop: { left: false, right: true },
        andon: { on: true },
        sopBar: { on: true },
        endSensor: { on: true },
        railDevices: [
          { id: `as-start-${k}`, kind: 'start_button', posFrac: 0.25, side: 'right', scope: 'product' },
          { id: `as-trig-${k}`, kind: 'trigger_sensor', posFrac: 0.78, side: 'right', scope: 'product' }
        ]
      }
    });
    add('OPR_OPERATOR_01', 'ws-single', {
      name: `${lineCode} · OP A2 (Lắp Vỏ & Điểm Keo 2 Làn)`,
      levelId: 'lv-2', zoneId: 'zone-f2-asm', lineId,
      opRole: 'station', stationCode: 'A2',
      cycleTimeSec: 1.34, pickTimeSec: 0.18, placeTimeSec: 0.18, manualCycleTime: true,
      x: 21400, y: lineY + 920, rotDeg: 180
    });
    add('MCH_GLUE_SEMI_DUAL_01', 'mc-cnc', {
      name: `${lineCode} · Máy Điểm Keo 2 Làn + Bình Keo`,
      roofLabel: 'GLUE 2L',
      levelId: 'lv-2', zoneId: 'zone-f2-asm', lineId,
      glueTankOn: true, glueTankSide: 'right', testCode: null,
      cycleTimeSec: 1.32, manualCycleTime: true,
      x: 21400, y: lineY - 1050, rotDeg: 0
    });
    add('OPR_OPERATOR_01', 'ws-single', {
      name: `${lineCode} · OP A3 (Cụm Mô-đun Nguồn)`,
      levelId: 'lv-2', zoneId: 'zone-f2-asm', lineId,
      opRole: 'station', stationCode: 'A3',
      cycleTimeSec: 1.32, pickTimeSec: 0.18, placeTimeSec: 0.18, manualCycleTime: true,
      x: 23600, y: lineY + 920, rotDeg: 180
    });
    add('MCH_SCREW_XY_01', 'mc-cnc', {
      name: `${lineCode} · Máy Bắt Vít Tự Động XY`,
      roofLabel: 'AUTO SCREW',
      levelId: 'lv-2', zoneId: 'zone-f2-asm', lineId,
      x: 25250, y: lineY, l: 1100, rotDeg: 0,
      testCode: 'SCR', testTimeSec: 1.35, manualCycleTime: true
    });
    add('CNV_BELT_1M_01', 'mod-belt-1m', {
      name: `${lineCode} · Băng Nối AS → Test (1.4m)`,
      levelId: 'lv-2', zoneId: 'zone-f2-asm', lineId,
      x: 26500, y: lineY, l: 1400, w: 600, h: 800, rotDeg: 0,
      speedM_s: 0.75, pitchCm: 30, pitchSec: 0.40
    });

    // --- 3. Công đoạn Test Đôi ICT/FCT (x = 27200 .. 34600) ---
    add('CNV_BELT_1M_01', 'mod-belt-1m', {
      name: `${lineCode} · Băng Kiểm Tra ICT/FCT (7.4m)`,
      levelId: 'lv-2', zoneId: 'zone-f2-asm', lineId,
      x: 30900, y: lineY, l: 7400, w: 600, h: 800, rotDeg: 0,
      speedM_s: 0.75, pitchCm: 30, pitchSec: 0.40,
      accessories: { lamp: { on: true }, andon: { on: true }, endSensor: { on: true } }
    });
    add('OPR_OPERATOR_01', 'ws-single', {
      name: `${lineCode} · OP Test T1 (2 Máy ICT Song Song)`,
      levelId: 'lv-2', zoneId: 'zone-f2-asm', lineId,
      opRole: 'test', stationCode: 'T1',
      cycleTimeSec: 1.28, pickTimeSec: 0.18, placeTimeSec: 0.18, manualCycleTime: true,
      x: 30200, y: lineY - 920, rotDeg: 0
    });
    add('MCH_TEST_AUTO_01', 'mc-aoi', {
      name: `${lineCode} · Máy Test ICT/FCT #1`,
      roofLabel: 'ICT-1',
      levelId: 'lv-2', zoneId: 'zone-f2-asm', lineId,
      testCode: 'T1', machineMode: 'offline',
      handlingTimeSec: 0.40, testTimeSec: 2.30, failRatePct: 4, manualCycleTime: true,
      x: 29200, y: lineY - 1820, rotDeg: 0
    });
    add('MCH_TEST_AUTO_01', 'mc-aoi', {
      name: `${lineCode} · Máy Test ICT/FCT #2`,
      roofLabel: 'ICT-2',
      levelId: 'lv-2', zoneId: 'zone-f2-asm', lineId,
      testCode: 'T1', machineMode: 'offline',
      handlingTimeSec: 0.40, testTimeSec: 2.30, failRatePct: 4, manualCycleTime: true,
      x: 31200, y: lineY - 1820, rotDeg: 0
    });
    const opTestNg = add('OPR_OPERATOR_01', 'ws-single', {
      name: `${lineCode} · OP Phân Loại NG Test`,
      levelId: 'lv-2', zoneId: 'zone-f2-asm', lineId,
      opRole: 'output', stationCode: 'NG',
      cycleTimeSec: 1.26, pickTimeSec: 0.18, placeTimeSec: 0.18, manualCycleTime: true,
      x: 33400, y: lineY + 920, rotDeg: 180
    });
    add('CNT_TOTE_KLT_01', 'lg-tote-klt', {
      name: `${lineCode} · Thùng NG Test`,
      levelId: 'lv-2', zoneId: 'zone-f2-asm', lineId,
      color: '#dc2626', containerKind: 'output', capacity: 24, linkedOpId: opTestNg.id,
      x: 33400, y: lineY + 1580, rotDeg: 0
    });
    add('STN_QC_MICROSCOPE_01', 'ws-qc', {
      name: `${lineCode} · Bàn QC Kính Hiển Vi`,
      levelId: 'lv-2', zoneId: 'zone-f2-asm', lineId: 'line-struct',
      x: 28200, y: lineY + 1350, rotDeg: 180
    });

    // --- 4. Công đoạn Đóng gói PK & Xếp Pallet (x = 34600 .. 46800) ---
    add('MCH_LASER_MARK_01', 'mc-aoi', {
      name: `${lineCode} · Máy Khắc Laser QR`,
      roofLabel: 'LASER QR',
      levelId: 'lv-2', zoneId: 'zone-f2-asm', lineId,
      x: 35075, y: lineY, l: 950, rotDeg: 0,
      testCode: 'LSR', testTimeSec: 1.28, manualCycleTime: true
    });
    add('CNV_BELT_1M_01', 'mod-belt-1m', {
      name: `${lineCode} · Băng Đóng Gói Cuối Chuyền (5.45m)`,
      levelId: 'lv-2', zoneId: 'zone-f2-asm', lineId,
      x: 38275, y: lineY, l: 5450, w: 600, h: 800, rotDeg: 0,
      speedM_s: 0.75, pitchCm: 30, pitchSec: 0.40,
      accessories: { lamp: { on: true }, endSensor: { on: true } }
    });
    const opPkOut = add('OPR_OPERATOR_01', 'ws-single', {
      name: `${lineCode} · OP Đóng Thùng Carton`,
      levelId: 'lv-2', zoneId: 'zone-f2-asm', lineId,
      opRole: 'output', stationCode: 'OUT',
      cycleTimeSec: 1.28, pickTimeSec: 0.18, placeTimeSec: 0.18, manualCycleTime: true,
      x: 39800, y: lineY + 920, rotDeg: 180
    });
    add('STN_PACKING_BENCH_01', 'ws-single', {
      name: `${lineCode} · Bàn Soạn Phụ Kiện Đóng Gói`,
      levelId: 'lv-2', zoneId: 'zone-f2-asm', lineId: 'line-struct',
      x: 37600, y: lineY + 1350, rotDeg: 180
    });
    add('CNT_CARTON_BOX_01', 'lg-carton', {
      name: `${lineCode} · Thùng Carton #1`,
      levelId: 'lv-2', zoneId: 'zone-f2-asm', lineId,
      containerKind: 'output', capacity: 2, linkedOpId: opPkOut.id,
      x: 39500, y: lineY + 1680, rotDeg: 0
    });
    add('CNT_CARTON_BOX_01', 'lg-carton', {
      name: `${lineCode} · Thùng Carton #2`,
      levelId: 'lv-2', zoneId: 'zone-f2-asm', lineId,
      containerKind: 'output', capacity: 2, linkedOpId: opPkOut.id,
      x: 40200, y: lineY + 1680, rotDeg: 0
    });
    const opPack = add('OPR_OPERATOR_01', 'ws-single', {
      name: `${lineCode} · OP Xếp Thùng Lên Pallet`,
      levelId: 'lv-2', zoneId: 'zone-f2-asm', lineId,
      opRole: 'packing', stationCode: 'PACK',
      cycleTimeSec: 1.26, pickTimeSec: 0.18, placeTimeSec: 0.18, manualCycleTime: true,
      x: 42800, y: lineY + 1000, rotDeg: 0
    });
    add('CNT_PALLET_PLASTIC_01', 'lg-pallet', {
      name: `Pallet Thành Phẩm PF${k}`,
      flowLabel: `PF${k}`,
      levelId: 'lv-2', zoneId: 'zone-f2-asm', lineId,
      containerKind: 'output', capacity: 4,
      x: 45400, y: lineY + 1000, rotDeg: 0
    });
    add('CNT_PALLET_PLASTIC_01', 'lg-pallet', {
      name: `Pallet Dự Phòng PF${k}`,
      flowLabel: `PF${k}`,
      levelId: 'lv-2', zoneId: 'zone-f2-asm', lineId,
      containerKind: 'output', capacity: 4, linkedOpId: opPack.id,
      x: 42800, y: lineY + 1950, rotDeg: 0
    });
  }

  // 3 Fork AGVs trên Tầng 2 (VF1..VF3) gom Pallet Thành phẩm PF1..PF5 qua thang E3/E4 xuống Kho Tầng 1
  const vf2Specs = [
    { code: 'VF1', x: 50200, y: 9000 },
    { code: 'VF2', x: 50200, y: 19000 },
    { code: 'VF3', x: 50200, y: 31000 }
  ];
  for (const vfs of vf2Specs) {
    add('VEH_AGV_FORK_01', 'lg-forklift', {
      name: `Xe AGV Thành Phẩm ${vfs.code}`,
      flowLabel: vfs.code,
      levelId: 'lv-2', zoneId: 'zone-f2-asm', lineId: 'line-log',
      vehMode: 'auto_flow', vehSpeedM_s: 2.0, vehLoadSec: 1.0,
      x: vfs.x, y: vfs.y, rotDeg: 0
    });
  }

  // ==========================================================================
  // TẦNG 1 (lv-1): KHO SELECTIVE 12 KỆ, 4 Ô TẬP KẾT WH1–WH4, 4 CỬA DOCK & ĐOÀN THAM QUAN
  // ==========================================================================
  const whZoneYs = [5000, 13200, 21400, 29600];
  whZoneYs.forEach((zy, idx) => {
    const whCode = `WH${idx + 1}`;
    floorMarkings.push({
      id: `fm-lv1-wh${idx + 1}`,
      levelId: 'lv-1',
      markingType: 'green_ok_wip_fg',
      label: whCode,
      floorLabel: `${whCode} · FG STAGING`,
      name: `Khu Tập Kết Thành Phẩm ${whCode} (Xếp 2 Tầng)`,
      x: 34000, y: zy, w: 6400, d: 5600
    });
  });
  floorMarkings.push(
    {
      id: 'fm-lv1-iqc',
      levelId: 'lv-1',
      markingType: 'orange_hold_qc',
      label: 'IQC',
      floorLabel: 'IQC · HOLD QC',
      name: 'Khu Kiểm Tra Vật Tư & Hàng Chờ IQC',
      excludeFromVehicleFlow: true,
      x: 42400, y: 15600, w: 4200, d: 4000
    },
    {
      id: 'fm-lv1-pccc',
      levelId: 'lv-1',
      markingType: 'red_white_keepclear',
      label: 'PCCC',
      floorLabel: 'PCCC · KEEP CLEAR',
      name: 'Khu Trụ PCCC & Lối Thoát Hiểm (Giữ Trống)',
      x: 26000, y: 37400, w: 3200, d: 1400
    }
  );

  // 12 Kệ Kho Selective 3 Tầng + Kiện Pallet lưu trữ trên dầm tầng 2 (z = 1450mm)
  const rackXs = [8000, 14500, 21000, 27500];
  const rackYs = [8500, 19500, 30500];
  let rackSeq = 1;
  for (const ry of rackYs) {
    for (const rx of rackXs) {
      const rack = add('STR_PALLET_RACK_01', 'lg-rack-3t', {
        name: `Kệ Selective 3 Tầng #${String(rackSeq).padStart(2, '0')}`,
        levelId: 'lv-1', zoneId: 'zone-f1-wh', lineId: 'line-struct',
        x: rx, y: ry, rotDeg: 0
      });
      if (rackSeq % 2 === 1) {
        add('CNT_PALLET_WOOD_01', 'lg-pallet', {
          name: `Pallet Lưu Kho Kệ #${rackSeq}A`,
          levelId: 'lv-1', zoneId: 'zone-f1-wh', lineId: 'line-struct',
          supportPartId: rack.id,
          x: rx - 650, y: ry, z: 1450, rotDeg: 0
        });
        add('CNT_PALLET_WOOD_01', 'lg-pallet', {
          name: `Pallet Lưu Kho Kệ #${rackSeq}B`,
          levelId: 'lv-1', zoneId: 'zone-f1-wh', lineId: 'line-struct',
          supportPartId: rack.id,
          x: rx + 650, y: ry, z: 1450, rotDeg: 0
        });
      }
      rackSeq += 1;
    }
  }

  // 2 Máy Quấn Màng Pallet Tự Động
  add('MCH_PALLET_WRAPPER_01', 'mc-packer', {
    name: 'Máy Quấn Màng Pallet Tự Động #1',
    roofLabel: 'WRAPPER 1',
    levelId: 'lv-1', zoneId: 'zone-f1-wh', lineId: 'line-struct',
    x: 43800, y: 10200, rotDeg: 0
  });
  add('MCH_PALLET_WRAPPER_01', 'mc-packer', {
    name: 'Máy Quấn Màng Pallet Tự Động #2',
    roofLabel: 'WRAPPER 2',
    levelId: 'lv-1', zoneId: 'zone-f1-wh', lineId: 'line-struct',
    x: 43800, y: 27800, rotDeg: 0
  });

  // 4 Cửa Cuốn Nhanh & Cửa Dock Xuất Nhập Hàng dọc Tường Tây
  const dockYs = [8500, 16000, 23500, 31000];
  dockYs.forEach((dy, idx) => {
    add('FAC_HIGHSPEED_DOOR_01', 'st-roller-door', {
      name: `Cửa Cuốn Nhanh Dock #${idx + 1}`,
      levelId: 'lv-1', zoneId: 'zone-f1-wh', lineId: 'line-struct',
      x: 3200, y: dy, rotDeg: 90
    });
    add('FAC_DOCK_LEVELER_01', 'mc-plc-cab', {
      name: `Sàn Nâng Thủy Lực Dock #${idx + 1}`,
      levelId: 'lv-1', zoneId: 'zone-f1-wh', lineId: 'line-struct',
      x: 1500, y: dy, rotDeg: 90
    });
  });

  // Đội Xe Nâng Điện Kho Tầng 1 (VF4 chạy auto_flow hỗ trợ T2⇅T1; Reach Truck đỗ tĩnh giữa lối kệ)
  add('VEH_FORKLIFT_ELEC_01', 'lg-forklift', {
    name: 'Xe Nâng Điện Kho Thành Phẩm VF4',
    flowLabel: 'VF4',
    levelId: 'lv-1', zoneId: 'zone-f1-wh', lineId: 'line-log',
    vehMode: 'auto_flow', vehSpeedM_s: 2.1, vehLoadSec: 1.0,
    x: 49800, y: 20000, rotDeg: 0
  });
  add('VEH_REACH_TRUCK_01', 'lg-forklift', {
    name: 'Xe Nâng Tầm Cao Reach Truck (Trực Kho)',
    levelId: 'lv-1', zoneId: 'zone-f1-wh', lineId: 'line-struct',
    vehMode: 'idle', x: 17800, y: 14000, rotDeg: 90
  });

  // Hạ tầng Nhà xưởng, Trạm Sạc AGV, Phòng Điều Hành WMS/MES, Air Shower, Turnstile, Máy Nén Khí & Trụ PCCC
  add('LGC_AGV_CHARGER_01', 'mc-plc-cab', {
    name: 'Trạm Sạc AGV Kho #1',
    levelId: 'lv-1', zoneId: 'zone-f1-wh', lineId: 'line-struct',
    x: 47600, y: 16800, rotDeg: 90
  });
  add('LGC_AGV_CHARGER_01', 'mc-plc-cab', {
    name: 'Trạm Sạc AGV Kho #2',
    levelId: 'lv-1', zoneId: 'zone-f1-wh', lineId: 'line-struct',
    x: 47600, y: 18600, rotDeg: 90
  });
  add('FAC_OFFICE_BOOTH_01', 'ws-qc', {
    name: 'Phòng Điều Hành WMS & MES Trung Tâm',
    roofLabel: 'WMS & MES CONTROL',
    levelId: 'lv-1', zoneId: 'zone-f1-wh', lineId: 'line-struct',
    x: 44500, y: 35600, rotDeg: 0
  });
  add('FAC_AIR_SHOWER_01', 'mc-plc-cab', {
    name: 'Buồng Thổi Bụi Phòng Sạch Air Shower',
    levelId: 'lv-1', zoneId: 'zone-f1-wh', lineId: 'line-struct',
    x: 44200, y: 2400, rotDeg: 0
  });
  add('FAC_ESD_TURNSTILE_01', 'mc-plc-cab', {
    name: 'Cổng Kiểm Tra Tĩnh Điện ESD',
    levelId: 'lv-1', zoneId: 'zone-f1-wh', lineId: 'line-struct',
    x: 46800, y: 2400, rotDeg: 0
  });
  add('FAC_AIR_COMPRESSOR_01', 'mc-plc-cab', {
    name: 'Cụm Máy Nén Khí Trục Vít Trung Tâm',
    levelId: 'lv-1', zoneId: 'zone-f1-wh', lineId: 'line-struct',
    x: 8000, y: 37600, rotDeg: 0
  });
  add('LGC_FIRE_STATION_01', 'mc-plc-cab', {
    name: 'Trụ PCCC 5S Kho Tầng 1',
    levelId: 'lv-1', zoneId: 'zone-f1-wh', lineId: 'line-struct',
    x: 27600, y: 39100, rotDeg: 180
  });

  // Đoàn Tham Quan / Kiểm Tra 5S Di Chuyển Theo 3 Ghim Định Vị Trên Tầng 1
  const crowdCg1 = add('OPR_CROWD_GROUP_01', 'ws-single', {
    id: 'crowd-cg1',
    name: 'Đoàn Kỹ Sư Kiểm Tra 5S (CG1)',
    levelId: 'lv-1', zoneId: 'zone-f1-wh', lineId: 'line-log',
    crowdCode: 'CG1', flowLabel: 'CG1',
    crowdCount: 5, crowdSpeedM_s: 1.15, crowdGapSec: 0.75, crowdLoop: true,
    x: 31200, y: 4200, rotDeg: 0
  });
  const pin1 = add('LGC_WAYPOINT_PIN_01', 'mc-plc-cab', {
    id: 'pin-lv1-1',
    name: 'Ghim Kiểm Tra Kệ Bắc (PIN1)',
    levelId: 'lv-1', zoneId: 'zone-f1-wh', lineId: 'line-log',
    pinCode: 'PIN1', flowLabel: 'PIN1', pinRadiusM: 1.4, pinDwellSec: 1.5,
    x: 31200, y: 14000, rotDeg: 0
  });
  const pin2 = add('LGC_WAYPOINT_PIN_01', 'mc-plc-cab', {
    id: 'pin-lv1-2',
    name: 'Ghim Kiểm Tra Trung Tâm (PIN2)',
    levelId: 'lv-1', zoneId: 'zone-f1-wh', lineId: 'line-log',
    pinCode: 'PIN2', flowLabel: 'PIN2', pinRadiusM: 1.4, pinDwellSec: 1.5,
    x: 31200, y: 26000, rotDeg: 0
  });
  const pin3 = add('LGC_WAYPOINT_PIN_01', 'mc-plc-cab', {
    id: 'pin-lv1-3',
    name: 'Ghim Kiểm Tra Khu Nam (PIN3)',
    levelId: 'lv-1', zoneId: 'zone-f1-wh', lineId: 'line-log',
    pinCode: 'PIN3', flowLabel: 'PIN3', pinRadiusM: 1.4, pinDwellSec: 1.5,
    x: 31200, y: 35000, rotDeg: 0
  });

  p.floorMarkings = floorMarkings;
  p.parts = parts;
  p._partSeq = seq;

  // ==========================================================================
  // LƯU TRÌNH XE ĐA TẦNG (2 CHUỖI TÁCH BIỆT: T3➔T2 CẤP PHÔI PTH & T2➔T1 NHẬP KHO FG)
  // ==========================================================================
  p.vehicleRouting = ensureVehicleRoutingGraph({
    enabled: true,
    autoSync: true,
    preferYellowAisles: true,
    nodes: [
      // Chuỗi 1: AGV SMT Tầng 3 (V31..V34) -> PS1..PS10 -> E1, E2 -> IP1..IP5 (unload_reset) -> HOME
      {
        id: 'vn-act-v3',
        type: 'veh_actor',
        partId: null,
        x: 40,
        y: 80,
        vehLabels: 'V3X',
        title: 'Đội AGV SMT Tầng 3',
        shape: 'actor',
        color: '#06b6d4'
      },
      {
        id: 'vn-trg-ps',
        type: 'veh_trigger',
        partId: null,
        x: 265,
        y: 80,
        vehLabels: 'V3X',
        targetPattern: 'PSX',
        condition: 'full',
        thresholdCount: 1,
        title: 'Pallet SMT Tầng 3 (PS1–PS10)',
        shape: 'pill',
        color: '#eab308'
      },
      {
        id: 'vn-elv-32',
        type: 'veh_elevator',
        partId: null,
        targetLevelId: '',
        x: 490,
        y: 80,
        targetPattern: 'E1, E2',
        action: 'transit',
        dwellSec: 0.65,
        title: 'Thang máy WIP T3⇅T2 (E1, E2)',
        shape: 'rect',
        color: '#8b5cf6'
      },
      {
        id: 'vn-drp-ip',
        type: 'veh_dropoff',
        partId: null,
        markingId: null,
        x: 715,
        y: 80,
        targetPattern: 'IPX',
        action: 'unload_reset',
        dwellSec: 1.0,
        title: 'Cấp phôi PTH Tầng 2 (IP1–IP5)',
        shape: 'rect',
        color: '#0ea5e9'
      },
      {
        id: 'vn-ret-3',
        type: 'veh_return',
        x: 940,
        y: 80,
        targetPattern: 'HOME',
        action: 'park',
        dwellSec: 0.4,
        title: 'HOME Tầng 3',
        shape: 'pill',
        color: '#38bdf8'
      },

      // Chuỗi 2: Đội Xe Thành phẩm (VF1..VF4) -> PF1..PF5 -> E3, E4 -> WH1..WH4 (unload_reset) -> HOME
      {
        id: 'vn-act-vf',
        type: 'veh_actor',
        partId: null,
        x: 40,
        y: 230,
        vehLabels: 'VFX',
        title: 'Đội Xe Thành phẩm T2⇅T1',
        shape: 'actor',
        color: '#06b6d4'
      },
      {
        id: 'vn-trg-pf',
        type: 'veh_trigger',
        partId: null,
        x: 265,
        y: 230,
        vehLabels: 'VFX',
        targetPattern: 'PFX',
        condition: 'full',
        thresholdCount: 1,
        title: 'Pallet Thành phẩm Tầng 2 (PF1–PF5)',
        shape: 'pill',
        color: '#eab308'
      },
      {
        id: 'vn-elv-21',
        type: 'veh_elevator',
        partId: null,
        targetLevelId: '',
        x: 490,
        y: 230,
        targetPattern: 'E3, E4',
        action: 'transit',
        dwellSec: 0.65,
        title: 'Thang máy FG T2⇅T1 (E3, E4)',
        shape: 'rect',
        color: '#8b5cf6'
      },
      {
        id: 'vn-drp-wh',
        type: 'veh_dropoff',
        partId: null,
        markingId: null,
        x: 715,
        y: 230,
        targetPattern: 'WHX',
        action: 'unload_reset',
        dwellSec: 1.2,
        title: 'Kho Thành phẩm Tầng 1 (WH1–WH4)',
        shape: 'rect',
        color: '#22c55e'
      },
      {
        id: 'vn-ret-1',
        type: 'veh_return',
        x: 940,
        y: 230,
        targetPattern: 'HOME',
        action: 'park',
        dwellSec: 0.4,
        title: 'HOME',
        shape: 'pill',
        color: '#38bdf8'
      }
    ],
    edges: [
      { id: 've-c1-1', from: 'vn-act-v3', fromPort: 'right', to: 'vn-trg-ps', toPort: 'left', branch: 'ok' },
      { id: 've-c1-2', from: 'vn-trg-ps', fromPort: 'right', to: 'vn-elv-32', toPort: 'left', branch: 'ok' },
      { id: 've-c1-3', from: 'vn-elv-32', fromPort: 'right', to: 'vn-drp-ip', toPort: 'left', branch: 'ok' },
      { id: 've-c1-4', from: 'vn-drp-ip', fromPort: 'right', to: 'vn-ret-3',  toPort: 'left', branch: 'ok' },
      { id: 've-c2-1', from: 'vn-act-vf', fromPort: 'right', to: 'vn-trg-pf', toPort: 'left', branch: 'ok' },
      { id: 've-c2-2', from: 'vn-trg-pf', fromPort: 'right', to: 'vn-elv-21', toPort: 'left', branch: 'ok' },
      { id: 've-c2-3', from: 'vn-elv-21', fromPort: 'right', to: 'vn-drp-wh', toPort: 'left', branch: 'ok' },
      { id: 've-c2-4', from: 'vn-drp-wh', fromPort: 'right', to: 'vn-ret-1',  toPort: 'left', branch: 'ok' }
    ]
  });

  // ==========================================================================
  // LƯU TRÌNH ĐOÀN NGƯỜI THAM QUAN & KIỂM TRA 5S TẦNG 1 (CG1 -> PIN1 -> PIN2 -> PIN3 -> HOME)
  // ==========================================================================
  p.crowdRouting = ensureCrowdRoutingGraph({
    enabled: true,
    autoSync: true,
    nodes: [
      {
        id: 'cn-cg1',
        type: 'crowd_actor',
        partId: crowdCg1.id,
        levelId: 'lv-1',
        x: 44,
        y: 100,
        crowdCode: 'CG1',
        crowdCount: 5,
        speedM_s: 1.15,
        gapSec: 0.75,
        loop: true,
        title: crowdCg1.name,
        shape: 'actor',
        color: '#0284c7'
      },
      {
        id: 'cn-pin1',
        type: 'crowd_pin',
        partId: pin1.id,
        levelId: 'lv-1',
        x: 268,
        y: 100,
        pinCode: 'PIN1',
        radiusM: 1.4,
        dwellSec: 1.5,
        title: pin1.name,
        shape: 'pill',
        color: '#ef4444'
      },
      {
        id: 'cn-pin2',
        type: 'crowd_pin',
        partId: pin2.id,
        levelId: 'lv-1',
        x: 488,
        y: 100,
        pinCode: 'PIN2',
        radiusM: 1.4,
        dwellSec: 1.5,
        title: pin2.name,
        shape: 'pill',
        color: '#ef4444'
      },
      {
        id: 'cn-pin3',
        type: 'crowd_pin',
        partId: pin3.id,
        levelId: 'lv-1',
        x: 708,
        y: 100,
        pinCode: 'PIN3',
        radiusM: 1.4,
        dwellSec: 1.5,
        title: pin3.name,
        shape: 'pill',
        color: '#ef4444'
      },
      {
        id: 'cn-home',
        type: 'crowd_return',
        partId: null,
        levelId: 'lv-1',
        x: 928,
        y: 100,
        pinCode: 'HOME',
        radiusM: 1.4,
        dwellSec: 1.0,
        title: 'Điểm xuất phát CG1',
        shape: 'pill',
        color: '#38bdf8'
      }
    ],
    edges: [
      { id: 'ce-1', from: 'cn-cg1',  fromPort: 'right', to: 'cn-pin1', toPort: 'left', branch: 'ok' },
      { id: 'ce-2', from: 'cn-pin1', fromPort: 'right', to: 'cn-pin2', toPort: 'left', branch: 'ok' },
      { id: 'ce-3', from: 'cn-pin2', fromPort: 'right', to: 'cn-pin3', toPort: 'left', branch: 'ok' },
      { id: 'ce-4', from: 'cn-pin3', fromPort: 'right', to: 'cn-home', toPort: 'left', branch: 'ok' }
    ]
  });

  p.bookmarks = [];
  return p;
}

export const createMegaSampleFactory = createEms3FloorMegafactoryProject;

export function createProjectFromTemplate(templateId, catalog) {
  if (templateId === 'custom-free') {
    const p = createBlankFactory();
    p.meta = { name: 'Dự án Tự Xây Mặt Bằng', width: 48000, depth: 36000, gridStepX: 6000, gridStepY: 6000 };
    p.levels = [{ id: 'lv-1', name: 'Tầng 1', elevation: 0, height: 3600, visible: true }];
    p.slabs = []; // Mặt bằng trống hoàn toàn để tự kéo vẽ sàn theo thiết kế riêng
    p.zones = [{ id: 'zone-a', name: 'Mặt bằng chung', x: 0, y: 0, w: 48000, d: 36000, color: '#38bdf8', visible: true }];
    p.lines = [{ id: 'line-01', zoneId: 'zone-a', name: 'Nhóm chính', color: '#38bdf8', visible: true }];
    p.paths = [];
    p.floorMarkings = [];
    p.parts = [];
    p.bookmarks = [];
    return p;
  }

  return ensureMultiFloorSchema(createEms3FloorMegafactoryProject(catalog));
}
