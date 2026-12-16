// ==========================================================================
// Cấu trúc Dữ liệu Toàn Nhà Máy (Đơn vị chuẩn: mm)
// Bao gồm Bộ sinh Mô hình Mẫu "Nhà Máy 3 Xưởng & Chuyền 96m"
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

export function createPartFromTemplate(tpl, overrides = {}) {
  const id = overrides.id || uid('part');
  const seqNum = overrides.seqNum || Math.floor(10 + Math.random() * 89);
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
    workers: overrides.workers ?? tpl.workers ?? 0,
    cycle: overrides.cycle ?? tpl.cycle ?? 0,
    power: overrides.power ?? tpl.power ?? 0,
    note: overrides.note || ''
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

export function createMegaSampleFactory(catalog) {
  const byId = Object.fromEntries(catalog.map(c => [c.tplId, c]));
  const parts = [];
  let seq = 1;
  const add = (tplId, ov) => {
    const tpl = byId[tplId] || catalog[0];
    parts.push(createPartFromTemplate(tpl, { seqNum: seq++, ...ov }));
  };

  // ========================================================================
  // 1. HỆ CỘT THÉP CHỮ H NHÀ XƯỞNG (Bước cột 6m × 8m cho khu nhà máy 102m × 48m)
  // ========================================================================
  for (let gx = 0; gx <= 102000; gx += 6000) {
    for (const gy of [0, 24000, 48000]) {
      add('st-column-h', {
        code: `COL-${gx / 6000 + 1}`,
        name: `Cột thép Trục ${gx / 6000 + 1}`,
        zoneId: gy <= 24000 ? 'zone-a' : (gx <= 54000 ? 'zone-b' : 'zone-c'),
        lineId: 'line-struct',
        x: gx, y: gy, rotDeg: 0
      });
    }
  }

  // ========================================================================
  // 2. XƯỞNG A — CHUYỀN 01: DÂY CHUYỀN TỰ ĐỘNG DÀI 96 MÉT (0m -> 96,000mm)
  // ========================================================================
  // Đầu cấp phôi Pallet (0m - 5m)
  add('lg-pallet', { zoneId: 'zone-a', lineId: 'line-01', x: 2200, y: 3800, code: 'S01-P1', name: 'S01: Pallet Phôi Đầu Vào A' });
  add('lg-pallet', { zoneId: 'zone-a', lineId: 'line-01', x: 2200, y: 5400, code: 'S01-P2', name: 'S01: Pallet Phôi Đầu Vào B' });

  // Trục băng tải xương sống chạy xuyên suốt 96m (y = 7500 mm)
  for (let cx = 6000; cx <= 90000; cx += 6000) {
    add('cv-belt-6m', {
      zoneId: 'zone-a', lineId: 'line-01',
      x: cx, y: 7500,
      code: `CV1-${String(cx / 6000).padStart(2, '0')}`,
      name: `Băng tải chính Chuyền 1 (${cx / 1000 - 3}m–${cx / 1000 + 3}m)`
    });
  }

  // Cụm Máy Gia Công Định Hình đầu chuyền (6m - 18m)
  add('mc-cnc', { zoneId: 'zone-a', lineId: 'line-01', x: 8500,  y: 4600, code: 'S02-MC1', name: 'S02: Máy Gia công CNC #1', note: 'Khí nén 0.6MPa, hút phoi' });
  add('mc-cnc', { zoneId: 'zone-a', lineId: 'line-01', x: 14500, y: 4600, code: 'S02-MC2', name: 'S02: Máy Gia công CNC #2', note: 'Khí nén 0.6MPa' });
  add('mc-plc-cab', { zoneId: 'zone-a', lineId: 'line-01', x: 11600, y: 4200, code: 'CAB-01', name: 'Tủ PLC Cụm Gia Công' });

  // Cụm 16 Bàn Lắp Ráp dọc 2 bên băng tải (19m - 43m)
  for (let i = 0; i < 8; i++) {
    const wx = 20500 + i * 2800;
    add('ws-sop-rack', {
      zoneId: 'zone-a', lineId: 'line-01',
      x: wx, y: 5600,
      code: `S03-W${i + 1}A`,
      name: `S03: Trạm Lắp cụm chính #${i + 1}A`,
      cycle: 19 + (i % 3)
    });
    add('ws-single', {
      zoneId: 'zone-a', lineId: 'line-01',
      x: wx, y: 9300, rotDeg: 180,
      code: `S03-W${i + 1}B`,
      name: `S03: Trạm Lắp phụ trợ #${i + 1}B`,
      cycle: 18
    });
  }

  // Cụm Cell Robot Hàn / Bắn vít & Kiểm tra AOI (45m - 56m)
  add('mc-robot-cell', { zoneId: 'zone-a', lineId: 'line-01', x: 46000, y: 4800, code: 'S04-RB1', name: 'S04: Robot Hàn Laser #1' });
  add('mc-robot-cell', { zoneId: 'zone-a', lineId: 'line-01', x: 50500, y: 4800, code: 'S04-RB2', name: 'S04: Robot Lắp Cụm #2' });
  add('mc-aoi',        { zoneId: 'zone-a', lineId: 'line-01', x: 54800, y: 7500, code: 'S04-AOI', name: 'S04: Cổng Camera AOI Soi Lỗi' });

  // Lò sấy nhiệt hầm xuyên 9m (58m - 68m)
  add('mc-oven-9m', { zoneId: 'zone-a', lineId: 'line-01', x: 62500, y: 7500, code: 'S05-OVN', name: 'S05: Lò Sấy Tuần Hoàn Nhiệt 9m', note: 'Nhiệt độ 140°C' });
  add('mc-plc-cab', { zoneId: 'zone-a', lineId: 'line-01', x: 58500, y: 4800, code: 'CAB-OVN', name: 'Tủ Nguồn Lò Sấy 35kW' });

  // Cụm Test Chức Năng & QC Cuối chuyền (69m - 83m)
  for (let i = 0; i < 5; i++) {
    add('ws-qc', {
      zoneId: 'zone-a', lineId: 'line-01',
      x: 70000 + i * 2800, y: 5600,
      code: `S06-QC${i + 1}`,
      name: `S06: Trạm Test Điện & QC #${i + 1}`
    });
  }

  // Máy Đóng thùng & Khu Pallet cuối chuyền 96m (85m - 96m)
  add('mc-packer', { zoneId: 'zone-a', lineId: 'line-01', x: 86500, y: 7500, code: 'S07-PK1', name: 'S07: Máy Dựng & Đóng Thùng Tự Động' });
  add('cv-roller-2.4m', { zoneId: 'zone-a', lineId: 'line-01', x: 91500, y: 7500, code: 'CV-OUT', name: 'Băng tải con lăn ra hàng' });
  add('lg-pallet', { zoneId: 'zone-a', lineId: 'line-01', x: 94800, y: 6500, code: 'S08-OUT1', name: 'S08: Pallet Thành Phẩm #1' });
  add('lg-pallet', { zoneId: 'zone-a', lineId: 'line-01', x: 94800, y: 8500, code: 'S08-OUT2', name: 'S08: Pallet Thành Phẩm #2' });

  // ========================================================================
  // 3. XƯỞNG A — CHUYỀN 02: CHUYỀN LẮP RÁP MODULE PHỤ 54m (Song song ở y = 17,500mm)
  // ========================================================================
  for (let cx = 9000; cx <= 57000; cx += 6000) {
    add('cv-belt-6m', {
      zoneId: 'zone-a', lineId: 'line-02',
      x: cx, y: 17500,
      code: `CV2-${cx / 6000}`,
      name: `Băng tải Chuyền 2`
    });
  }
  for (let i = 0; i < 8; i++) {
    add('ws-single', {
      zoneId: 'zone-a', lineId: 'line-02',
      x: 10000 + i * 5600, y: 15800,
      code: `L2-WS${i + 1}`,
      name: `Chuyền 2: Bàn Lắp Module #${i + 1}`
    });
    add('ws-qc', {
      zoneId: 'zone-a', lineId: 'line-02',
      x: 12800 + i * 5600, y: 19200, rotDeg: 180,
      code: `L2-QC${i + 1}`,
      name: `Chuyền 2: Kiểm tra Module #${i + 1}`
    });
  }

  // ========================================================================
  // 4. XƯỞNG B — KHU ĐÓNG GÓI & HOÀN THIỆN BAO BÌ (0..54m, y = 26..48m)
  // ========================================================================
  for (let cx = 9000; cx <= 45000; cx += 6000) {
    add('cv-belt-6m', { zoneId: 'zone-b', lineId: 'line-03', x: cx, y: 36000, code: `CV3-${cx / 6000}`, name: 'Băng tải Xưởng Đóng Gói B' });
  }
  add('mc-packer', { zoneId: 'zone-b', lineId: 'line-03', x: 14000, y: 36000, code: 'B-PK1', name: 'Máy Đóng Gói Tốc Độ Cao #1' });
  add('mc-packer', { zoneId: 'zone-b', lineId: 'line-03', x: 28000, y: 36000, code: 'B-PK2', name: 'Máy Quấn Màng Co & Đai Thùng #2' });
  add('mc-aoi',    { zoneId: 'zone-b', lineId: 'line-03', x: 39000, y: 36000, code: 'B-CHK', name: 'Cân Trọng Lượng & Quét Barcode' });
  for (let i = 0; i < 4; i++) {
    add('ws-single', { zoneId: 'zone-b', lineId: 'line-03', x: 18000 + i * 6500, y: 33500, code: `B-WS${i + 1}`, name: `Bàn Soạn Phụ Kiện #${i + 1}` });
  }

  // ========================================================================
  // 5. KHU KHO C — HỆ KỆ CAO TẦNG 4.2m & XE NÂNG LOGISTICS (56..102m, y = 26..48m)
  // ========================================================================
  for (const ry of [30500, 35500, 41500, 45000]) {
    for (let rx = 62000; rx <= 95000; rx += 3200) {
      add('lg-rack-3t', {
        zoneId: 'zone-c', lineId: 'line-wh',
        x: rx, y: ry,
        code: `RK-${Math.round(rx / 1000)}-${Math.round(ry / 1000)}`,
        name: 'Kệ Kho Selective 3 Tầng (Cao 4.2m)'
      });
    }
  }
  add('lg-forklift', { zoneId: 'zone-c', lineId: 'line-wh', x: 58500, y: 38500, rotDeg: 0,   code: 'FL-01', name: 'Xe Nâng Điện Reach Truck #01' });
  add('lg-forklift', { zoneId: 'zone-c', lineId: 'line-wh', x: 76000, y: 38500, rotDeg: 180, code: 'FL-02', name: 'Xe Nâng Điện Forklift #02' });

  // ========================================================================
  // TƯỜNG BAO & HÀNH LANG AN TOÀN XE NÂNG (2.5m)
  // ========================================================================
  const paths = [
    {
      id: 'wall-outer',
      kind: 'wall',
      layer: '1_COLUMN_WALL',
      zoneId: 'zone-a',
      width: 240,
      height: 5200,
      points: [
        { x: 0, y: 0 }, { x: 102000, y: 0 },
        { x: 102000, y: 48000 }, { x: 0, y: 48000 }, { x: 0, y: 0 }
      ]
    },
    {
      id: 'wall-mid-ab',
      kind: 'wall',
      layer: '1_COLUMN_WALL',
      zoneId: 'zone-a',
      width: 200,
      height: 3600,
      points: [
        { x: 0, y: 24000 }, { x: 46000, y: 24000 }
      ]
    },
    {
      id: 'walkway-main-100m',
      kind: 'walkway',
      layer: '2_WALKWAY',
      zoneId: 'zone-a',
      width: 2400,
      height: 20,
      points: [
        { x: 1500, y: 12500 }, { x: 99000, y: 12500 }
      ]
    },
    {
      id: 'walkway-cross',
      kind: 'walkway',
      layer: '2_WALKWAY',
      zoneId: 'zone-b',
      width: 2600,
      height: 20,
      points: [
        { x: 54000, y: 12500 }, { x: 54000, y: 46000 }
      ]
    }
  ];

  return {
    version: '1.0',
    meta: {
      name: 'Nhà Máy Trung Tâm (3 Xưởng • Chuyền 96m)',
      width: 102000,
      depth: 48000,
      gridStepX: 6000,
      gridStepY: 8000
    },
    zones: [
      { id: 'zone-a', name: 'Xưởng A — Gia công & Lắp ráp (102m×24m)', x: 0,     y: 0,     w: 102000, d: 24000, color: '#0ea5e9', visible: true },
      { id: 'zone-b', name: 'Xưởng B — Hoàn thiện & Đóng gói (54m×24m)', x: 0,   y: 24000, w: 54000,  d: 24000, color: '#10b981', visible: true },
      { id: 'zone-c', name: 'Khu Kho C — Kho Kệ Cao Tầng (48m×24m)',    x: 54000, y: 24000, w: 48000,  d: 24000, color: '#a855f7', visible: true }
    ],
    lines: [
      { id: 'line-01',     zoneId: 'zone-a', name: 'Chuyền 01 — Tự động hóa 96m',    color: '#0ea5e9', visible: true },
      { id: 'line-02',     zoneId: 'zone-a', name: 'Chuyền 02 — Lắp Module phụ 54m', color: '#f59e0b', visible: true },
      { id: 'line-03',     zoneId: 'zone-b', name: 'Chuyền 03 — Đóng gói bao bì 45m',color: '#10b981', visible: true },
      { id: 'line-wh',     zoneId: 'zone-c', name: 'Hệ Kệ Kho Selective & Xe nâng',  color: '#a855f7', visible: true },
      { id: 'line-struct', zoneId: 'zone-a', name: 'Hệ Cột Kết Cấu Nhà Xưởng',       color: '#64748b', visible: true }
    ],
    parts,
    paths,
    floorTiles: [],
    assemblies: [],
    customCatalog: [],
    bookmarks: [
      {
        id: 'bm-all',
        name: '1. Toàn cảnh Nhà máy 3 Xưởng (5,000 m²)',
        isolateTarget: null,
        camPos: { x: 51000, y: 84000, z: 54000 },
        camTarget: { x: 51000, y: 24000, z: 0 }
      },
      {
        id: 'bm-line1',
        name: '2. Chỉ Show: Chuyền 01 Dài 96m (X-Ray)',
        isolateTarget: { kind: 'line', id: 'line-01' },
        camPos: { x: 48000, y: 42000, z: 26000 },
        camTarget: { x: 48000, y: 7500, z: 1000 }
      },
      {
        id: 'bm-robot',
        name: '3. Cận cảnh: Cụm Robot Hàn & Lò Sấy 9m',
        isolateTarget: { kind: 'line', id: 'line-01' },
        camPos: { x: 53000, y: 20500, z: 10500 },
        camTarget: { x: 55000, y: 6800, z: 1200 }
      },
      {
        id: 'bm-zoneb',
        name: '4. Chỉ Show: Xưởng B Đóng Gói',
        isolateTarget: { kind: 'zone', id: 'zone-b' },
        camPos: { x: 27000, y: 62000, z: 22000 },
        camTarget: { x: 27000, y: 36000, z: 1000 }
      },
      {
        id: 'bm-warehouse',
        name: '5. Chỉ Show: Kho Cao Tầng & Xe Nâng',
        isolateTarget: { kind: 'zone', id: 'zone-c' },
        camPos: { x: 78000, y: 65000, z: 25000 },
        camTarget: { x: 78000, y: 37000, z: 1800 }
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
  if (!Array.isArray(project.slabs)) {
    // Chuyển các khu xưởng cũ thành các tấm sàn phân loại mẫu (Epoxy ESD, Gạch 60x60, Bê tông)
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
  let maxOrder = Number(project._partSeq || 0);
  (project.parts || []).forEach((p, idx) => {
    if (!p.levelId) p.levelId = lv0;
    if (!Number.isFinite(p.createdOrder)) p.createdOrder = idx + 1;
    if (p.createdOrder > maxOrder) maxOrder = p.createdOrder;
    if (p.shape === 'pallet' || p.shape === 'pallet_empty' || p.shape === 'tote') {
      p.stackable = true;
      p.canSupportTop = true;
    } else if (p.shape === 'workstation' || p.shape === 'rack') {
      p.canSupportTop = true;
    } else if (p.shape === 'stairs' || p.shape === 'stairs_l') {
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
// Mẫu Dự Án Mới (Ưu tiên số 1: Tự tạo mặt bằng trắng từ con số 0!)
// ==========================================================================
export const PROJECT_TEMPLATES = [
  { id: 'smart-factory-showcase', name: 'Xưởng Thông Minh 3 Chuyền (Full Tính Năng)', icon: '✨', desc: 'Xưởng 38×24m: SMT Hồi Jig ngang 4 góc 90° + AOI Inline · Lắp ráp 2 Luồng Input + Đa Jig + Nút START trượt + Test 2 khuôn + OP Pallet Packing · Đội xe 5S Đa chuyền' },
  { id: 'sim-demo-line',  name: 'Chuyền Mẫu Chuẩn + Mô phỏng', icon: '🧪', desc: 'Chuyền khép kín 10 nhóm Asset Contract (FlowRack → Băng tải → Bàn → Stopper → Máy Test → Cua 90° → Lifter + AGV)' },
  { id: 'custom-free',    name: 'Tự xây mặt bằng từ số 0', icon: '✏️', desc: 'Đất trống hoàn toàn — tự kéo vẽ sàn gạch/epoxy/tôn nhám, xây tường, thêm tầng' },
  { id: 'factory-sample', name: 'Nhà máy mẫu (3 khu)',     icon: '🏭', desc: 'Sàn Epoxy ESD + Gạch 60×60 + Bê tông, chuyền 96 m' },
  { id: 'factory',   name: 'Khung Xưởng Epoxy ESD', icon: '🏗️', desc: '48 × 24 m, sàn Epoxy tĩnh điện xanh', w: 48000, d: 24000, gx: 6000, gy: 8000, wallH: 4800, surf: 'epoxy_esd', col: '#1d6b52' },
  { id: 'office',    name: 'Văn phòng Gạch 60×60',  icon: '💼', desc: '24 × 15 m, sàn gạch men 600×600 mm', w: 24000, d: 15000, gx: 6000, gy: 5000, wallH: 3400, surf: 'tile', col: '#dbe4ee', tw: 600, tl: 600 },
  { id: 'mezzanine', name: 'Xưởng 2 Tầng + Cầu thang', icon: '🪜', desc: '30 × 18 m, có sẵn Tầng 2 sàn Tôn nhám chống trượt + Cầu thang', w: 30000, d: 18000, gx: 6000, gy: 6000, wallH: 3600, surf: 'epoxy_esd', col: '#1d6b52', withMezz: true },
  { id: 'apartment', name: 'Căn hộ / Nhà ở',        icon: '🏠', desc: '12 × 9 m, sàn gạch 80×80 hoặc sàn gỗ', w: 12000, d: 9000, gx: 3000, gy: 3000, wallH: 3200, surf: 'wood', col: '#8b5a2b', tw: 200, tl: 1200 },
  { id: 'retail',    name: 'Cửa hàng / Showroom',   icon: '🛍️', desc: '20 × 14 m, sàn gạch lớn 800×800 mm', w: 20000, d: 14000, gx: 5000, gy: 7000, wallH: 3800, surf: 'tile', col: '#e2e8f0', tw: 800, tl: 800 }
];

export function createSimDemoProject(catalog) {
  const byAsset = Object.fromEntries(catalog.filter(c => c.assetId).map(c => [c.assetId, c]));
  const byTpl = Object.fromEntries(catalog.map(c => [c.tplId, c]));
  const pick = (assetId, fallbackTpl) => byAsset[assetId] || byTpl[fallbackTpl] || catalog[0];

  const p = createBlankFactory();
  p.meta = { name: 'Chuyền Chuẩn Input → A1-A3 → Test T1/T2 → Output', width: 22000, depth: 12500, gridStepX: 6000, gridStepY: 6000 };
  p.levels = [{ id: 'lv-1', name: 'Tầng 1', elevation: 0, height: 3800, visible: true }];
  p.slabs = [{
    id: uid('slab'),
    levelId: 'lv-1',
    name: 'Sàn Epoxy ESD Chuyền 01',
    x: 0, y: 0, w: 22000, d: 12500,
    surface: 'epoxy_esd',
    tileW: 3000, tileL: 3000,
    color: '#2c3747',
    thickness: 220
  }];
  p.zones = [{ id: 'zone-a', name: 'Chuyền Mẫu 01', x: 0, y: 0, w: 22000, d: 12500, color: '#10b981', visible: true }];
  p.lines = [{ id: 'line-01', zoneId: 'zone-a', name: 'Line Chuẩn SI', color: '#10b981', visible: true }];
  p.paths = [
    {
      id: 'aisle-demo-main',
      kind: 'aisle_5s',
      flowDir: 'bi',
      levelId: 'lv-1',
      layer: '2_WALKWAY',
      zoneId: 'zone-a',
      width: 1500,
      floorLabel: 'LỐI ĐI AGV / XE NÂNG · 5S',
      points: [
        { x: 2600, y: 10400 },
        { x: 17100, y: 10400 },
        { x: 17100, y: 7400 }
      ]
    }
  ];
  p.floorMarkings = [
    {
      id: 'fm-demo-esd',
      levelId: 'lv-1',
      markingType: 'yellow_esd',
      label: 'ESD-01',
      name: 'Khu lắp ráp kiểm soát ESD',
      x: 2200, y: 1600, w: 15800, d: 6800
    },
    {
      id: 'fm-demo-pccc',
      levelId: 'lv-1',
      markingType: 'red_white_keepclear',
      label: 'PCCC',
      name: 'Họng PCCC & Tủ điện (Giữ trống)',
      x: 9200, y: 8600, w: 1800, d: 1000
    },
    {
      id: 'fm-demo-ok-c',
      levelId: 'lv-1',
      markingType: 'green_ok_wip_fg',
      label: 'C',
      name: 'Điểm tập kết Thành phẩm C',
      x: 1300, y: 9500, w: 2200, d: 1800
    },
    {
      id: 'fm-demo-ng',
      levelId: 'lv-1',
      markingType: 'red_ng',
      label: 'NG',
      name: 'Khu NG / Gia công lại',
      x: 18400, y: 5100, w: 1600, d: 1400
    }
  ];
  p.parts = [
    createPartFromTemplate(pick('STR_FLOW_RACK_01', 'lg-rack-3t'), {
      name: 'Kệ cấp liệu (Tự động tắt)', autoInput: false, inputCycleSec: 2.5, capacity: 24, useJig: true,
      x: 1500, y: 5000, rotDeg: 0, zoneId: 'zone-a', lineId: 'line-01'
    }),
    createPartFromTemplate(pick('JIG_LIFTER_01', 'cv-turn-1m'), {
      name: 'Lifter Nâng Jig (0.25→0.8m)', lifterMode: 'up',
      x: 2900, y: 5000, rotDeg: 0, zoneId: 'zone-a', lineId: 'line-01'
    }),
    createPartFromTemplate(pick('CNV_BELT_1M_01', 'mod-belt-1m'), {
      name: 'Băng tải chính 8m', pitchCm: 30, pitchSec: 2.0, speedM_s: 0.15,
      x: 7400, y: 5000, l: 8000, w: 600, h: 800, rotDeg: 0, zoneId: 'zone-a', lineId: 'line-01',
      accessories: { endSensor: { on: true } }
    }),
    createPartFromTemplate(pick('CNV_JIG_RETURN_01', 'cv-roller-2.4m'), {
      name: 'Băng tải hồi Jig dưới (8m)', moduleId: 'belt_conveyor_1m',
      pitchCm: 30, pitchSec: null, speedM_s: null,
      x: 7400, y: 5000, l: 8000, w: 420, h: 250, rotDeg: 180, zoneId: 'zone-a', lineId: 'line-01',
      accessories: { endSensor: { on: false } }
    }),
    createPartFromTemplate(pick('JIG_LIFTER_01', 'cv-turn-1m'), {
      name: 'Lifter Hạ Jig (0.8→0.25m)', lifterMode: 'down',
      x: 11900, y: 5000, rotDeg: 0, zoneId: 'zone-a', lineId: 'line-01'
    }),
    createPartFromTemplate(pick('CNV_BELT_1M_01', 'mod-belt-1m'), {
      name: 'Băng tải ra & Test (4m)', pitchCm: 30, pitchSec: 2.0, speedM_s: 0.15,
      x: 14400, y: 5000, l: 4000, w: 600, h: 800, rotDeg: 0, zoneId: 'zone-a', lineId: 'line-01',
      accessories: { endSensor: { on: true } }
    }),
    createPartFromTemplate(pick('CNT_TOTE_KLT_01', 'lg-tote-klt'), {
      name: 'Khay nguyên liệu Input', capacity: 20, containerKind: 'product',
      x: 3400, y: 6350, z: 0, rotDeg: 0, zoneId: 'zone-a', lineId: 'line-01'
    }),
    createPartFromTemplate(pick('CNT_TOTE_KLT_01', 'lg-jig-tray'), {
      name: 'Khay chứa Jig', capacity: 10, containerKind: 'jig', color: '#475569',
      l: 700, w: 500, h: 320,
      x: 4200, y: 7150, z: 0, rotDeg: 0, zoneId: 'zone-a', lineId: 'line-01'
    }),
    createPartFromTemplate(pick('OPR_OPERATOR_01', 'ws-single'), {
      name: 'OP Input (Cấp phôi + Jig)', opRole: 'input', stationCode: 'IN',
      cycleTimeSec: 0.4, pickTimeSec: 1.0, placeTimeSec: 1.0, useJig: true,
      x: 4200, y: 5950, rotDeg: 180, zoneId: 'zone-a', lineId: 'line-01'
    }),
    createPartFromTemplate(pick('OPR_OPERATOR_01', 'ws-single'), {
      name: 'OP Trạm A1', opRole: 'station', stationCode: 'A1', cycleTimeSec: 1.2,
      x: 6000, y: 5950, rotDeg: 180, zoneId: 'zone-a', lineId: 'line-01'
    }),
    createPartFromTemplate(pick('STN_BENCH_ASM_01', 'ws-single'), {
      name: 'Bàn thao tác A1',
      x: 6000, y: 7150, rotDeg: 180, zoneId: 'zone-a', lineId: 'line-01'
    }),
    createPartFromTemplate(pick('OPR_OPERATOR_01', 'ws-single'), {
      name: 'OP Trạm A2', opRole: 'station', stationCode: 'A2', cycleTimeSec: 1.2,
      x: 8000, y: 5950, rotDeg: 180, zoneId: 'zone-a', lineId: 'line-01'
    }),
    createPartFromTemplate(pick('STN_BENCH_ASM_01', 'ws-single'), {
      name: 'Bàn thao tác A2',
      x: 8000, y: 7150, rotDeg: 180, zoneId: 'zone-a', lineId: 'line-01'
    }),
    createPartFromTemplate(pick('OPR_OPERATOR_01', 'ws-single'), {
      name: 'OP Trạm A3', opRole: 'station', stationCode: 'A3', cycleTimeSec: 1.2, releaseJig: false,
      x: 10900, y: 5950, rotDeg: 180, zoneId: 'zone-a', lineId: 'line-01'
    }),
    createPartFromTemplate(pick('STN_BENCH_ASM_01', 'ws-single'), {
      name: 'Bàn thao tác A3',
      x: 10900, y: 7150, rotDeg: 180, zoneId: 'zone-a', lineId: 'line-01'
    }),
    createPartFromTemplate(pick('OPR_OPERATOR_01', 'ws-single'), {
      name: 'OP Test T1', opRole: 'test', stationCode: 'T1', cycleTimeSec: 1.2, pickTimeSec: 1.0, placeTimeSec: 1.0,
      x: 13200, y: 5950, rotDeg: 180, zoneId: 'zone-a', lineId: 'line-01'
    }),
    createPartFromTemplate(pick('MCH_TEST_AUTO_01', 'mc-aoi'), {
      name: 'Máy/Khuôn Test T1', testCode: 'T1', handlingTimeSec: 1.2, testTimeSec: 5.5,
      x: 13200, y: 7650, rotDeg: 180, zoneId: 'zone-a', lineId: 'line-01'
    }),
    createPartFromTemplate(pick('MCH_TEST_AUTO_01', 'mc-aoi'), {
      name: 'Máy/Khuôn Test T1 (Khuôn 2)', testCode: 'T1', handlingTimeSec: 1.2, testTimeSec: 5.5,
      x: 15000, y: 7650, rotDeg: 180, zoneId: 'zone-a', lineId: 'line-01'
    }),
    createPartFromTemplate(pick('OPR_OPERATOR_01', 'ws-single'), {
      name: 'OP Test T2', opRole: 'test', stationCode: 'T2', cycleTimeSec: 1.2, pickTimeSec: 1.0, placeTimeSec: 1.0,
      x: 14600, y: 4050, rotDeg: 0, zoneId: 'zone-a', lineId: 'line-01'
    }),
    createPartFromTemplate(pick('MCH_TEST_AUTO_01', 'mc-aoi'), {
      name: 'Máy/Khuôn Test T2', testCode: 'T2', handlingTimeSec: 1.2, testTimeSec: 5.5,
      x: 14600, y: 2350, rotDeg: 0, zoneId: 'zone-a', lineId: 'line-01'
    }),
    createPartFromTemplate(pick('OPR_OPERATOR_01', 'ws-single'), {
      name: 'OP Output (Đóng khay)', opRole: 'output', stationCode: 'OUT', cycleTimeSec: 1.4,
      x: 16150, y: 5950, rotDeg: 180, zoneId: 'zone-a', lineId: 'line-01'
    }),
    createPartFromTemplate(pick('CNT_PALLET_PLASTIC_01', 'lg-pallet'), {
      name: 'Pallet Nhựa thành phẩm P1', capacity: 8, flowLabel: 'P1', containerKind: 'output',
      x: 17100, y: 5950, z: 0, rotDeg: 0, zoneId: 'zone-a', lineId: 'line-01'
    }),
    createPartFromTemplate(pick('VEH_AGV_FORK_01', 'lg-forklift'), {
      name: 'Xe AGV Luân chuyển V1', flowLabel: 'V1', vehMode: 'auto_flow', vehSpeedM_s: 1.5, vehLoadSec: 2.0,
      x: 4200, y: 10400, rotDeg: 90, zoneId: 'zone-a', lineId: 'line-01',
      routeLoop: false,
      waypoints: [{ x: 4200, y: 10400 }, { x: 17100, y: 10400 }, { x: 17100, y: 8000 }]
    }),
    createPartFromTemplate(pick('CNT_TOTE_KLT_01', 'lg-tote-klt'), {
      x: 1600, y: 8200, rotDeg: 0, zoneId: 'zone-a', lineId: 'line-01'
    }),
    createPartFromTemplate(pick('CNT_TOTE_KLT_01', 'lg-tote-klt'), {
      x: 1600, y: 8200, z: 280, rotDeg: 0, zoneId: 'zone-a', lineId: 'line-01'
    })
  ];
  p.bookmarks = [];
  return p;
}

export function createSmartFactoryShowcaseProject(catalog) {
  const byAsset = Object.fromEntries(catalog.filter(c => c.assetId).map(c => [c.assetId, c]));
  const byTpl = Object.fromEntries(catalog.map(c => [c.tplId, c]));
  const pick = (assetId, fallbackTpl) => byAsset[assetId] || byTpl[fallbackTpl] || catalog[0];

  const p = createBlankFactory();
  p.meta = {
    name: 'Xưởng Thông Minh 3 Chuyền · Atelier Showcase',
    width: 38000,
    depth: 24000,
    gridStepX: 6000,
    gridStepY: 6000
  };
  p.levels = [{ id: 'lv-1', name: 'Tầng 1', elevation: 0, height: 4200, visible: true }];
  p.slabs = [
    {
      id: uid('slab'),
      levelId: 'lv-1',
      name: 'Sàn Cleanroom SMT & Lắp ráp',
      x: 0, y: 0, w: 28000, d: 24000,
      surface: 'epoxy_esd',
      tileW: 3000, tileL: 3000,
      color: '#2e4946',
      thickness: 220,
      floorLabel: 'ESD CLEANROOM · PRODUCTION'
    },
    {
      id: uid('slab'),
      levelId: 'lv-1',
      name: 'Sàn Kho Thành phẩm & Logistics',
      x: 28000, y: 0, w: 10000, d: 24000,
      surface: 'tile',
      tileW: 800, tileL: 800,
      color: '#d9d1c3',
      thickness: 220,
      floorLabel: 'SMART WAREHOUSE · 5S'
    }
  ];
  p.zones = [
    { id: 'zone-smt', name: 'Khu SMT Tự Động', x: 0, y: 0, w: 28000, d: 7200, color: '#0d9488', visible: true },
    { id: 'zone-asm', name: 'Khu Lắp Ráp & Test', x: 0, y: 7200, w: 28000, d: 16800, color: '#10b981', visible: true },
    { id: 'zone-log', name: 'Kho & Đội Xe 5S', x: 28000, y: 0, w: 10000, d: 24000, color: '#d97706', visible: true }
  ];
  p.lines = [
    { id: 'line-smt', zoneId: 'zone-smt', name: 'SMT-01 (Hồi Jig Ngang)', color: '#0d9488', visible: true },
    { id: 'line-asm', zoneId: 'zone-asm', name: 'ASM-01 (2 Luồng + Đa Jig)', color: '#10b981', visible: true },
    { id: 'line-log', zoneId: 'zone-log', name: 'Logistics 5S', color: '#f59e0b', visible: true }
  ];

  // Tường khung Cleanroom + Lối đi Vàng 5S trục chữ L phục vụ toàn bộ 3 khu
  p.paths = [
    {
      id: 'wall-north',
      kind: 'wall',
      levelId: 'lv-1',
      layer: '1_COLUMN_WALL',
      zoneId: 'zone-smt',
      width: 220,
      height: 4000,
      points: [{ x: 0, y: 0 }, { x: 38000, y: 0 }]
    },
    {
      id: 'wall-west-top',
      kind: 'wall',
      levelId: 'lv-1',
      layer: '1_COLUMN_WALL',
      zoneId: 'zone-smt',
      width: 220,
      height: 4000,
      points: [{ x: 0, y: 0 }, { x: 0, y: 9400 }]
    },
    {
      id: 'wall-west-bot',
      kind: 'wall',
      levelId: 'lv-1',
      layer: '1_COLUMN_WALL',
      zoneId: 'zone-asm',
      width: 220,
      height: 4000,
      points: [{ x: 0, y: 13200 }, { x: 0, y: 24000 }]
    },
    {
      id: 'aisle-showcase-horiz',
      kind: 'aisle_5s',
      flowDir: 'bi',
      levelId: 'lv-1',
      layer: '2_WALKWAY',
      zoneId: 'zone-log',
      width: 2400,
      floorLabel: 'LỐI ĐI XE NÂNG / AGV 5S',
      points: [
        { x: 6400, y: 20400 },
        { x: 32000, y: 20400 }
      ]
    },
    {
      id: 'aisle-showcase-vert',
      kind: 'aisle_5s',
      flowDir: 'bi',
      levelId: 'lv-1',
      layer: '2_WALKWAY',
      zoneId: 'zone-log',
      width: 2400,
      floorLabel: 'TRỤC LOGISTICS',
      points: [
        { x: 27800, y: 20400 },
        { x: 27800, y: 3400 }
      ]
    }
  ];

  // Hệ thống Vạch Kẻ Sàn 5S: SMT-01, ASM-01 (chứa 2 luồng Input!), FG C, QC, NG & PCCC
  p.floorMarkings = [
    {
      id: 'fm-show-smt',
      levelId: 'lv-1',
      markingType: 'yellow_esd',
      label: 'SMT-01',
      name: 'Chuyền SMT Tự Động · Hồi Jig Ngang 90°',
      x: 2600, y: 1200, w: 23800, d: 5200
    },
    {
      id: 'fm-show-asm',
      levelId: 'lv-1',
      markingType: 'yellow_esd',
      label: 'ASM-01',
      name: 'Chuyền Lắp Ráp · 2 Luồng Input & Đa Jig',
      x: 2600, y: 7600, w: 23800, d: 11200
    },
    {
      id: 'fm-show-c',
      levelId: 'lv-1',
      markingType: 'green_ok_wip_fg',
      label: 'C',
      name: 'Khu Tập Kết Thành Phẩm C (Xếp 2 tầng)',
      x: 29400, y: 11800, w: 4200, d: 4800
    },
    {
      id: 'fm-show-qc',
      levelId: 'lv-1',
      markingType: 'orange_hold_qc',
      label: 'QC',
      name: 'Khu Chờ Kiểm Tra QC',
      x: 29400, y: 7400, w: 3400, d: 3400
    },
    {
      id: 'fm-show-ng',
      levelId: 'lv-1',
      markingType: 'red_ng',
      label: 'NG',
      name: 'Khu NG / Phế Phẩm',
      x: 29400, y: 3000, w: 3400, d: 3400
    },
    {
      id: 'fm-show-pccc',
      levelId: 'lv-1',
      markingType: 'red_white_keepclear',
      label: 'PCCC',
      name: 'Trụ PCCC & Lối Thoát Hiểm (Giữ trống)',
      x: 13800, y: 22200, w: 2600, d: 1200
    }
  ];

  const parts = [];
  let seq = 1;
  const add = (assetId, fallbackTpl, ov = {}) => {
    const part = createPartFromTemplate(pick(assetId, fallbackTpl), {
      seqNum: seq,
      createdOrder: seq,
      ...ov
    });
    seq += 1;
    parts.push(part);
    return part;
  };

  // ========================================================================
  // CHUYỀN 1 (SMT-01): 4-SIDED 90° HORIZONTAL SMT JIG LOOP + INLINE MACHINES
  // ========================================================================
  add('CNV_BELT_1M_01', 'mod-belt-1m', {
    name: 'Băng tải đầu vào SMT (2.4m)', x: 5800, y: 4400, l: 2400, w: 600, h: 800, rotDeg: 0,
    pitchCm: 30, pitchSec: 0.33, speedM_s: 0.90, zoneId: 'zone-smt', lineId: 'line-smt',
    accessories: { endSensor: { on: true }, jigLoop: { enabled: true, jigType: 'JIG_SMT_OVEN_01', count: 6 } }
  });
  add('MCH_STENCIL_PRINT_01', 'mc-cnc', {
    name: 'Máy in kem thiếc Stencil', roofLabel: 'STENCIL', testCode: 'S1', testTimeSec: 0.55,
    x: 7650, y: 4400, rotDeg: 0, zoneId: 'zone-smt', lineId: 'line-smt'
  });
  add('CNV_BELT_1M_01', 'mod-belt-1m', {
    name: 'Băng tải nối SMT #1', x: 8900, y: 4400, l: 1200, w: 600, h: 800, rotDeg: 0,
    pitchCm: 30, pitchSec: 0.33, speedM_s: 0.90, zoneId: 'zone-smt', lineId: 'line-smt'
  });
  add('MCH_PICK_PLACE_01', 'mc-cnc', {
    name: 'Máy gắp linh kiện SMT', roofLabel: 'SMT P&P', testCode: 'S2', testTimeSec: 0.65,
    x: 10400, y: 4400, rotDeg: 0, zoneId: 'zone-smt', lineId: 'line-smt'
  });
  add('CNV_BELT_1M_01', 'mod-belt-1m', {
    name: 'Băng tải nối SMT #2', x: 11900, y: 4400, l: 1200, w: 600, h: 800, rotDeg: 0,
    pitchCm: 30, pitchSec: 0.33, speedM_s: 0.90, zoneId: 'zone-smt', lineId: 'line-smt'
  });
  add('MCH_REFLOW_OVEN_01', 'mc-oven-9m', {
    name: 'Lò hàn Reflow 8 vùng', roofLabel: 'REFLOW 8Z', testCode: 'S3', testTimeSec: 0.75,
    x: 14300, y: 4400, rotDeg: 0, zoneId: 'zone-smt', lineId: 'line-smt'
  });
  add('CNV_BELT_1M_01', 'mod-belt-1m', {
    name: 'Băng tải nối SMT #3', x: 16700, y: 4400, l: 1200, w: 600, h: 800, rotDeg: 0,
    pitchCm: 30, pitchSec: 0.33, speedM_s: 0.90, zoneId: 'zone-smt', lineId: 'line-smt'
  });
  add('MCH_AOI_INLINE_01', 'mc-aoi', {
    name: 'Máy kiểm tra quang học AOI 3D', roofLabel: 'AOI 3D', testCode: 'AOI', testTimeSec: 0.65, failRatePct: 20,
    x: 17900, y: 4400, rotDeg: 0, zoneId: 'zone-smt', lineId: 'line-smt'
  });
  add('CNV_BELT_1M_01', 'mod-belt-1m', {
    name: 'Băng tải ra SMT (4m)', x: 20500, y: 4400, l: 4000, w: 600, h: 800, rotDeg: 0,
    pitchCm: 30, pitchSec: 0.33, speedM_s: 0.90, zoneId: 'zone-smt', lineId: 'line-smt',
    accessories: { endSensor: { on: true } }
  });
  // Vòng hồi Jig ngang SMT 4 góc 90° khép kín (JIG_SMT_OVEN_01)
  add('CNV_JIG_XFER_CROSS_01', 'cv-turn-1m', {
    name: 'Chuyển Jig ngang Phải 90°', x: 22785, y: 3400, l: 2000, w: 570, h: 800, rotDeg: -90,
    pitchCm: 30, pitchSec: 0.24, speedM_s: 1.25, zoneId: 'zone-smt', lineId: 'line-smt'
  });
  add('CNV_JIG_RETURN_HORIZ_01', 'cv-roller-2.4m', {
    name: 'Băng tải hồi Jig dọc SMT (17.9m)', x: 13550, y: 2400, l: 17900, w: 420, h: 800, rotDeg: 180,
    pitchCm: 30, pitchSec: 0.24, speedM_s: 1.25, zoneId: 'zone-smt', lineId: 'line-smt'
  });
  add('CNV_JIG_XFER_CROSS_01', 'cv-turn-1m', {
    name: 'Chuyển Jig ngang Trái 90°', x: 4315, y: 3400, l: 2000, w: 570, h: 800, rotDeg: 90,
    pitchCm: 30, pitchSec: 0.24, speedM_s: 1.25, zoneId: 'zone-smt', lineId: 'line-smt'
  });

  const opSmtIn = add('OPR_OPERATOR_01', 'ws-single', {
    name: 'OP Cấp PCB SMT', opRole: 'input', stationCode: 'IN', useJig: true,
    cycleTimeSec: 0.35, pickTimeSec: 0.35, placeTimeSec: 0.35,
    x: 5600, y: 5250, rotDeg: 180, zoneId: 'zone-smt', lineId: 'line-smt'
  });
  add('CNT_SMT_MAGAZINE_01', 'lg-tote-klt', {
    name: 'Khay Magazine PCB đầu vào', containerKind: 'input', capacity: 36, linkedOpId: opSmtIn.id,
    x: 4700, y: 5400, rotDeg: 0, zoneId: 'zone-smt', lineId: 'line-smt'
  });
  const opSmtNg = add('OPR_OPERATOR_01', 'ws-single', {
    name: 'OP Thu NG AOI', opRole: 'output', stationCode: 'NG',
    cycleTimeSec: 0.4, pickTimeSec: 0.35, placeTimeSec: 0.35,
    x: 19600, y: 5250, rotDeg: 180, zoneId: 'zone-smt', lineId: 'line-smt'
  });
  add('CNT_TOTE_KLT_01', 'lg-tote-klt', {
    name: 'Thùng NG SMT', color: '#dc2626', containerKind: 'output', capacity: 20, linkedOpId: opSmtNg.id,
    x: 19600, y: 5950, rotDeg: 0, zoneId: 'zone-smt', lineId: 'line-smt'
  });
  const opSmtOut = add('OPR_OPERATOR_01', 'ws-single', {
    name: 'OP Ra hàng SMT (OK)', opRole: 'output', stationCode: 'OUT',
    cycleTimeSec: 0.4, pickTimeSec: 0.35, placeTimeSec: 0.35,
    x: 21500, y: 5250, rotDeg: 180, zoneId: 'zone-smt', lineId: 'line-smt'
  });
  add('CNT_PALLET_ESD_01', 'lg-pallet', {
    name: 'Pallet SMT ESD P1', flowLabel: 'P1', containerKind: 'output', capacity: 6, linkedOpId: opSmtOut.id,
    x: 24500, y: 5100, rotDeg: 0, zoneId: 'zone-smt', lineId: 'line-smt'
  });

  // ========================================================================
  // CHUYỀN 2 (ASM-01): 2 LUỒNG INPUT ĐỘC LẬP TRONG CÙNG 1 VẠCH 5S ESD!
  // ========================================================================
  // --- LUỒNG IN1 (y = 10400): Multi-Jig Handoff + Nút START trượt 3D + Thái bản + OP Ngồi + Lifter + Test 2 khuôn + OP Pallet Packing ---
  add('CNV_BELT_1M_01', 'mod-belt-1m', {
    name: 'Băng tải Lắp ráp Chặng 1 (6m · Khay ESD)', x: 7600, y: 10400, l: 6000, w: 600, h: 800, rotDeg: 0,
    pitchCm: 30, pitchSec: 0.45, speedM_s: 0.67, zoneId: 'zone-asm', lineId: 'line-asm',
    accessories: {
      shelf: { left: false, right: true, width: 280 },
      lamp: { on: true },
      sop: { left: false, right: true },
      andon: { on: true },
      sopBar: { on: true },
      endSensor: { on: true },
      jigLoop: { enabled: true, jigType: 'JIG_ASM_TRAY_01', count: 4 },
      railDevices: [
        { id: 'show-start-1', kind: 'start_button', posFrac: 0.16, side: 'right', scope: 'jig' },
        { id: 'show-stop-1', kind: 'stop_sensor', posFrac: 0.48, side: 'right', scope: 'jig' },
        { id: 'show-trig-1', kind: 'trigger_sensor', posFrac: 0.78, side: 'right', scope: 'jig' }
      ]
    }
  });
  const opAsm1In = add('OPR_OPERATOR_01', 'ws-single', {
    name: 'OP Input Luồng 1 (+Nút START)', opRole: 'input', stationCode: 'IN', useJig: true,
    cycleTimeSec: 0.35, pickTimeSec: 0.35, placeTimeSec: 0.35,
    x: 5500, y: 11250, rotDeg: 180, zoneId: 'zone-asm', lineId: 'line-asm'
  });
  add('CNT_TOTE_KLT_01', 'lg-tote-klt', {
    name: 'Thùng phôi Luồng 1', containerKind: 'input', capacity: 36, linkedOpId: opAsm1In.id,
    x: 4500, y: 11350, rotDeg: 0, zoneId: 'zone-asm', lineId: 'line-asm'
  });
  const chairA1 = add('STN_ESD_CHAIR_01', 'ws-single', {
    name: 'Ghế ESD trạm A1', x: 7500, y: 11420, rotDeg: 180, zoneId: 'zone-asm', lineId: 'line-asm'
  });
  add('OPR_OPERATOR_SEATED_01', 'ws-single', {
    name: 'OP A1 (Ngồi · Thái bản)', opRole: 'station', stationCode: 'A1', seated: true, seatPartId: chairA1.id,
    cycleTimeSec: 0.65, pickTimeSec: 0.35, placeTimeSec: 0.35,
    x: 7500, y: 11420, rotDeg: 180, zoneId: 'zone-asm', lineId: 'line-asm'
  });
  add('OPR_OPERATOR_01', 'ws-single', {
    name: 'OP A2 (Chuyển Jig 1 → Jig 2)', opRole: 'station', stationCode: 'A2',
    cycleTimeSec: 0.55, pickTimeSec: 0.35, placeTimeSec: 0.35,
    x: 9900, y: 11250, rotDeg: 180, zoneId: 'zone-asm', lineId: 'line-asm'
  });

  // Chặng 2 Luồng IN1 (cách 1.0m): Vòng Lifter Jig Test (JIG_TEST_FIXTURE_01 — khác loại Jig chặng 1!)
  add('JIG_LIFTER_01', 'cv-turn-1m', {
    name: 'Lifter Nâng Jig Test', lifterMode: 'up', x: 12100, y: 10400, rotDeg: 0, zoneId: 'zone-asm', lineId: 'line-asm'
  });
  add('CNV_BELT_1M_01', 'mod-belt-1m', {
    name: 'Băng tải Test Chặng 2 (8m · Jig Test)', x: 16600, y: 10400, l: 8000, w: 600, h: 800, rotDeg: 0,
    pitchCm: 30, pitchSec: 0.45, speedM_s: 0.67, zoneId: 'zone-asm', lineId: 'line-asm',
    accessories: { lamp: { on: true }, sop: { left: true, right: false }, andon: { on: true }, endSensor: { on: true }, jigLoop: { enabled: true, jigType: 'JIG_TEST_FIXTURE_01', count: 4 } }
  });
  add('CNV_JIG_RETURN_01', 'cv-roller-2.4m', {
    name: 'Băng hồi Jig Test dưới (8m)', moduleId: 'belt_conveyor_1m', x: 16600, y: 10400, l: 8000, w: 420, h: 250, rotDeg: 180,
    pitchCm: 30, pitchSec: null, speedM_s: null, zoneId: 'zone-asm', lineId: 'line-asm',
    accessories: { endSensor: { on: false } }
  });
  add('JIG_LIFTER_01', 'cv-turn-1m', {
    name: 'Lifter Hạ Jig Test', lifterMode: 'down', x: 21100, y: 10400, rotDeg: 0, zoneId: 'zone-asm', lineId: 'line-asm'
  });
  add('OPR_OPERATOR_01', 'ws-single', {
    name: 'OP Test T1 (2 Khuôn)', opRole: 'test', stationCode: 'T1',
    cycleTimeSec: 0.5, pickTimeSec: 0.35, placeTimeSec: 0.35,
    x: 15800, y: 9450, rotDeg: 0, zoneId: 'zone-asm', lineId: 'line-asm'
  });
  add('MCH_TEST_AUTO_01', 'mc-aoi', {
    name: 'Máy Test ICT Khuôn 1', roofLabel: 'ICT-1', testCode: 'T1', machineMode: 'offline',
    handlingTimeSec: 0.45, testTimeSec: 2.0, failRatePct: 8,
    x: 14700, y: 8450, rotDeg: 0, zoneId: 'zone-asm', lineId: 'line-asm'
  });
  add('MCH_TEST_AUTO_01', 'mc-aoi', {
    name: 'Máy Test ICT Khuôn 2', roofLabel: 'ICT-2', testCode: 'T1', machineMode: 'offline',
    handlingTimeSec: 0.45, testTimeSec: 2.0, failRatePct: 8,
    x: 16900, y: 8450, rotDeg: 0, zoneId: 'zone-asm', lineId: 'line-asm'
  });
  const opAsm1Out = add('OPR_OPERATOR_01', 'ws-single', {
    name: 'OP Đóng thùng Luồng 1', opRole: 'output', stationCode: 'OUT',
    cycleTimeSec: 0.4, pickTimeSec: 0.35, placeTimeSec: 0.35,
    x: 19600, y: 11250, rotDeg: 180, zoneId: 'zone-asm', lineId: 'line-asm'
  });
  for (let bi = 0; bi < 3; bi++) {
    add('CNT_CARTON_BOX_01', 'lg-tote-klt', {
      name: `Thùng Carton #${bi + 1}`, containerKind: 'output', capacity: 3, linkedOpId: opAsm1Out.id,
      x: 19300 + bi * 700, y: 12150, rotDeg: 0, zoneId: 'zone-asm', lineId: 'line-asm'
    });
  }
  const opPack = add('OPR_OPERATOR_01', 'ws-single', {
    name: 'OP Xếp Pallet (Packing)', opRole: 'packing', stationCode: 'PACK',
    cycleTimeSec: 0.45, pickTimeSec: 0.35, placeTimeSec: 0.35,
    x: 22600, y: 11300, rotDeg: 0, zoneId: 'zone-asm', lineId: 'line-asm'
  });
  add('CNT_PALLET_PLASTIC_01', 'lg-pallet', {
    name: 'Pallet Thành phẩm P2', flowLabel: 'P2', containerKind: 'output', capacity: 6,
    x: 24500, y: 11200, rotDeg: 0, zoneId: 'zone-asm', lineId: 'line-asm'
  });
  add('CNT_PALLET_PLASTIC_01', 'lg-pallet', {
    name: 'Pallet dự phòng P2', flowLabel: 'P2', containerKind: 'output', capacity: 6, linkedOpId: opPack.id,
    x: 22600, y: 12750, rotDeg: 0, zoneId: 'zone-asm', lineId: 'line-asm'
  });

  // --- LUỒNG IN2 (y = 15800): PTH 2 Dây Xích + Điểm Keo Inline + Robot Bắt Vít Inline + Hàn Tay Offline + Cua 90° + Con Lăn ---
  add('CNV_PTH_CHAIN_01', 'mod-belt-1m', {
    name: 'Băng tải PTH 2 dây xích (3m)', x: 6100, y: 15800, l: 3000, w: 562, h: 800, rotDeg: 0,
    pitchCm: 30, pitchSec: 0.45, speedM_s: 0.67, zoneId: 'zone-asm', lineId: 'line-asm'
  });
  add('MCH_DISPENSER_01', 'mc-cnc', {
    name: 'Máy điểm keo tự động XY', roofLabel: 'KEO XY', testCode: 'B1', testTimeSec: 0.7,
    x: 8100, y: 15800, rotDeg: 0, zoneId: 'zone-asm', lineId: 'line-asm'
  });
  add('CNV_BELT_1M_01', 'mod-belt-1m', {
    name: 'Băng tải nối Luồng 2', x: 9300, y: 15800, l: 1400, w: 600, h: 800, rotDeg: 0,
    pitchCm: 30, pitchSec: 0.45, speedM_s: 0.67, zoneId: 'zone-asm', lineId: 'line-asm'
  });
  add('MCH_SCREW_ROBOT_01', 'mc-robot-cell', {
    name: 'Máy bắt vít cánh tay Robot', roofLabel: 'ROBOT VÍT', testCode: 'B2', testTimeSec: 0.8,
    x: 10625, y: 15800, rotDeg: 0, zoneId: 'zone-asm', lineId: 'line-asm'
  });
  add('CNV_BELT_1M_01', 'mod-belt-1m', {
    name: 'Băng tải hoàn thiện Luồng 2 (5m)', x: 13750, y: 15800, l: 5000, w: 600, h: 800, rotDeg: 0,
    pitchCm: 30, pitchSec: 0.45, speedM_s: 0.67, zoneId: 'zone-asm', lineId: 'line-asm',
    accessories: { endSensor: { on: true } }
  });
  add('CNV_CURVE_90_01', 'cv-turn-1m', {
    name: 'Băng tải cong 90°', x: 16750, y: 15800, rotDeg: 0,
    pitchCm: 30, pitchSec: 0.45, speedM_s: 0.67, zoneId: 'zone-asm', lineId: 'line-asm'
  });
  add('CNV_ROLLER_2M_01', 'cv-roller-2.4m', {
    name: 'Băng tải con lăn ra hàng (2m)', x: 16750, y: 17300, l: 2000, w: 600, h: 800, rotDeg: 90,
    pitchCm: 30, pitchSec: 0.45, speedM_s: 0.67, zoneId: 'zone-asm', lineId: 'line-asm',
    accessories: { endSensor: { on: true } }
  });

  const opAsm2In = add('OPR_OPERATOR_01', 'ws-single', {
    name: 'OP Input Luồng 2', opRole: 'input', stationCode: 'IN', useJig: false,
    cycleTimeSec: 0.35, pickTimeSec: 0.35, placeTimeSec: 0.35,
    x: 5600, y: 16650, rotDeg: 180, zoneId: 'zone-asm', lineId: 'line-asm'
  });
  add('CNT_TOTE_KLT_01', 'lg-tote-klt', {
    name: 'Thùng phôi Luồng 2', containerKind: 'input', capacity: 36, linkedOpId: opAsm2In.id,
    x: 4600, y: 16650, rotDeg: 0, zoneId: 'zone-asm', lineId: 'line-asm'
  });
  add('OPR_OPERATOR_01', 'ws-single', {
    name: 'OP B3 (Trạm Hàn tay)', opRole: 'station', stationCode: 'B3',
    cycleTimeSec: 0.55, pickTimeSec: 0.35, placeTimeSec: 0.35,
    x: 13600, y: 16650, rotDeg: 180, zoneId: 'zone-asm', lineId: 'line-asm'
  });
  add('STN_SOLDER_HAND_01', 'ws-single', {
    name: 'Trạm hàn tay hút khói', roofLabel: 'HÀN TAY', testCode: 'B3', machineMode: 'offline',
    handlingTimeSec: 0.4, testTimeSec: 1.0,
    x: 13600, y: 17750, rotDeg: 180, zoneId: 'zone-asm', lineId: 'line-asm'
  });
  const opAsm2Out = add('OPR_OPERATOR_01', 'ws-single', {
    name: 'OP Ra hàng Luồng 2', opRole: 'output', stationCode: 'OUT',
    cycleTimeSec: 0.4, pickTimeSec: 0.35, placeTimeSec: 0.35,
    x: 17700, y: 17500, rotDeg: 90, zoneId: 'zone-asm', lineId: 'line-asm'
  });
  add('CNT_PALLET_WOOD_01', 'lg-pallet', {
    name: 'Pallet Gỗ thành phẩm P3', flowLabel: 'P3', containerKind: 'output', capacity: 6, linkedOpId: opAsm2Out.id,
    x: 19600, y: 17600, rotDeg: 0, zoneId: 'zone-asm', lineId: 'line-asm'
  });

  // Bàn kỹ sư QC & Trạm kiểm tra kính hiển vi (hạ tầng trang trí khu điều hành & QC)
  add('STN_LINE_LEADER_01', 'ws-qc', {
    name: 'Trạm điều hành MES', x: 24500, y: 16600, rotDeg: 180, zoneId: 'zone-asm', lineId: 'line-struct'
  });
  add('STN_QC_MICROSCOPE_01', 'ws-qc', {
    name: 'Bàn QC Kính hiển vi', x: 31100, y: 9000, rotDeg: 90, zoneId: 'zone-log', lineId: 'line-struct'
  });

  // ========================================================================
  // KHU 3: ĐỘI XE 5S ĐA CHUYỀN + KHO SELECTIVE + HẠ TẦNG PHÒNG SẠCH
  // ========================================================================
  add('VEH_FORKLIFT_ELEC_01', 'lg-forklift', {
    name: 'Xe nâng điện V1 (Gom PX → C)', flowLabel: 'V1', vehMode: 'auto_flow',
    vehSpeedM_s: 1.8, vehLoadSec: 1.4, x: 27800, y: 18600, rotDeg: -90,
    zoneId: 'zone-log', lineId: 'line-log'
  });
  add('VEH_AGV_FORK_01', 'lg-forklift', {
    name: 'Xe AGV Nâng Pallet V2', flowLabel: 'V2', vehMode: 'auto_flow',
    vehSpeedM_s: 1.6, vehLoadSec: 1.5, x: 21500, y: 20400, rotDeg: 0,
    zoneId: 'zone-log', lineId: 'line-log'
  });
  add('VEH_AGV_UNDERRIDE_01', 'lg-forklift', {
    name: 'AGV Chui gầm V3', flowLabel: 'V3', vehMode: 'auto_flow',
    vehSpeedM_s: 1.4, vehLoadSec: 1.5, x: 10400, y: 20400, rotDeg: 0,
    zoneId: 'zone-log', lineId: 'line-log'
  });

  // Hạ tầng nhà xưởng & kho chuyên nghiệp
  add('FAC_AIR_SHOWER_01', 'mc-plc-cab', {
    name: 'Buồng thổi bụi Air Shower', x: 1100, y: 11600, rotDeg: 0, zoneId: 'zone-asm', lineId: 'line-struct'
  });
  add('FAC_ESD_TURNSTILE_01', 'mc-plc-cab', {
    name: 'Cổng kiểm tra ESD', x: 1100, y: 9800, rotDeg: 0, zoneId: 'zone-asm', lineId: 'line-struct'
  });
  add('FAC_OFFICE_BOOTH_01', 'ws-qc', {
    name: 'Phòng điều hành xưởng', roofLabel: 'MES OFFICE', x: 2600, y: 21800, rotDeg: 0, zoneId: 'zone-asm', lineId: 'line-struct'
  });
  add('LGC_ANDON_BOARD_01', 'mc-plc-cab', {
    name: 'Bảng TV KPI & Andon', x: 14500, y: 6950, rotDeg: 0, zoneId: 'zone-smt', lineId: 'line-struct'
  });
  add('LGC_PLC_CABINET_01', 'mc-plc-cab', {
    name: 'Tủ điện PLC trung tâm', x: 3400, y: 6950, rotDeg: 0, zoneId: 'zone-smt', lineId: 'line-struct'
  });
  add('STR_DRY_CABINET_01', 'lg-rack-3t', {
    name: 'Tủ chống ẩm linh kiện ESD', x: 3300, y: 2400, rotDeg: 90, zoneId: 'zone-smt', lineId: 'line-struct'
  });
  add('LGC_FIRE_STATION_01', 'mc-plc-cab', {
    name: 'Trụ PCCC 5S', x: 15100, y: 22800, rotDeg: 180, zoneId: 'zone-asm', lineId: 'line-struct'
  });
  add('LGC_AGV_CHARGER_01', 'mc-plc-cab', {
    name: 'Trạm sạc AGV', x: 8200, y: 22400, rotDeg: 180, zoneId: 'zone-asm', lineId: 'line-struct'
  });
  add('STR_PALLET_RACK_01', 'lg-rack-3t', {
    name: 'Kệ Selective Kho #1', x: 35800, y: 4600, rotDeg: 90, zoneId: 'zone-log', lineId: 'line-struct'
  });
  add('STR_PALLET_RACK_01', 'lg-rack-3t', {
    name: 'Kệ Selective Kho #2', x: 35800, y: 8600, rotDeg: 90, zoneId: 'zone-log', lineId: 'line-struct'
  });
  add('STR_PALLET_RACK_01', 'lg-rack-3t', {
    name: 'Kệ Selective Kho #3', x: 35800, y: 12600, rotDeg: 90, zoneId: 'zone-log', lineId: 'line-struct'
  });
  add('MCH_PALLET_WRAPPER_01', 'mc-packer', {
    name: 'Máy quấn màng Pallet', roofLabel: 'WRAPPER', x: 35000, y: 16400, rotDeg: 0, zoneId: 'zone-log', lineId: 'line-struct'
  });
  add('FAC_HIGHSPEED_DOOR_01', 'mc-plc-cab', {
    name: 'Cửa cuốn nhanh kho xuất', x: 37600, y: 19200, rotDeg: 90, zoneId: 'zone-log', lineId: 'line-struct'
  });
  add('FAC_DOCK_LEVELER_01', 'mc-plc-cab', {
    name: 'Cửa Dock xuất hàng', x: 35800, y: 21800, rotDeg: 0, zoneId: 'zone-log', lineId: 'line-struct'
  });

  p.parts = parts;
  p.bookmarks = [];
  return p;
}

export function createProjectFromTemplate(templateId, catalog) {
  if (templateId === 'smart-factory-showcase') {
    return ensureMultiFloorSchema(createSmartFactoryShowcaseProject(catalog));
  }
  if (templateId === 'sim-demo-line') {
    return ensureMultiFloorSchema(createSimDemoProject(catalog));
  }
  if (templateId === 'factory-sample') {
    return ensureMultiFloorSchema(createMegaSampleFactory(catalog));
  }

  if (templateId === 'custom-free') {
    const p = createBlankFactory();
    p.meta = { name: 'Dự án Tự Xây Mặt Bằng', width: 48000, depth: 36000, gridStepX: 6000, gridStepY: 6000 };
    p.levels = [{ id: 'lv-1', name: 'Tầng 1', elevation: 0, height: 3600, visible: true }];
    p.slabs = []; // Hoàn toàn chưa có sàn sẵn để người dùng tự kéo vẽ!
    p.zones = [{ id: 'zone-a', name: 'Mặt bằng chung', x: 0, y: 0, w: 48000, d: 36000, color: '#38bdf8', visible: true }];
    p.lines = [{ id: 'line-01', zoneId: 'zone-a', name: 'Nhóm chính', color: '#38bdf8', visible: true }];
    p.paths = [];
    p.floorMarkings = [];
    p.parts = [];
    p.bookmarks = [];
    return p;
  }

  const t = PROJECT_TEMPLATES.find(x => x.id === templateId) || PROJECT_TEMPLATES[2];
  const p = createBlankFactory();
  p.meta = { name: `${t.name}`, width: t.w, depth: t.d, gridStepX: t.gx, gridStepY: t.gy };
  p.levels = [{ id: 'lv-1', name: 'Tầng 1', elevation: 0, height: t.wallH || 3600, visible: true }];
  p.slabs = [{
    id: uid('slab'),
    levelId: 'lv-1',
    name: 'Sàn Tầng 1',
    x: 0, y: 0, w: t.w, d: t.d,
    surface: t.surf || 'tile',
    tileW: t.tw || 600,
    tileL: t.tl || 600,
    color: t.col || '#cbd5e1',
    thickness: 160
  }];
  p.zones = [{ id: 'zone-a', name: 'Khu chính', x: 0, y: 0, w: t.w, d: t.d, color: '#0ea5e9', visible: true }];
  p.lines = [{ id: 'line-01', zoneId: 'zone-a', name: 'Nhóm chính', color: '#38bdf8', visible: true }];
  p.paths = t.wallH ? [{
    id: 'wall-outer',
    kind: 'wall',
    levelId: 'lv-1',
    layer: '1_COLUMN_WALL',
    zoneId: 'zone-a',
    width: 200,
    height: t.wallH,
    points: [{ x: 0, y: 0 }, { x: t.w, y: 0 }, { x: t.w, y: t.d }, { x: 0, y: t.d }, { x: 0, y: 0 }]
  }] : [];
  p.parts = [];

  if (t.withMezz) {
    p.levels.push({ id: 'lv-2', name: 'Tầng 2 / Gác lửng', elevation: 3600, height: 3400, visible: true });
    p.slabs.push({
      id: uid('slab'),
      levelId: 'lv-2',
      name: 'Sàn Gác Lửng Tôn Nhám',
      x: 0, y: 0, w: Math.round(t.w * 0.55), d: t.d,
      surface: 'checker_metal',
      tileW: 1200, tileL: 2400,
      color: '#64748b',
      thickness: 160
    });
    const stairTpl = catalog.find(c => c.tplId === 'st-stairs');
    if (stairTpl) {
      p.parts.push(createPartFromTemplate(stairTpl, {
        levelId: 'lv-1',
        x: Math.round(t.w * 0.55) - 2200,
        y: 2200,
        z: 0,
        h: 3600,
        rotDeg: 180,
        name: 'Cầu thang thép lên Tầng 2'
      }));
    }
  }

  p.bookmarks = [];
  return p;
}
