// ==========================================================================
// Lõi Mô Phỏng Dây Chuyền Nhà Xưởng Thực Tế (SI: m, rad, kg)
// - Bàn thao tác tĩnh (STN_*): không trôi xuyên qua; OP lấy hàng từ chuyền -> đặt lên bàn -> trả lại chuyền
// - Lifter 2 tầng (0.25m <-> 0.80m) + Băng tải hồi Jig ngang (CNV_JIG_RETURN_01)
// - Cảm biến dừng cuối băng (endSensor mặc định BẬT trong Phụ kiện)
// - Xe nâng / AGV chạy bám đường dẫn hướng (waypoints) trên sàn
// ==========================================================================

import {
  getEffectiveContract,
  getConveyorPitchSpec,
  normalizeLabelKey,
  splitLabelList,
  buildLineZonesIndex,
  buildInputStreamsIndex,
  buildRoutingFromOperators,
  buildLineRoutingsFromOperators,
  getRoutingForLine,
  createDefaultRouting,
  resolveOpRoutingRule,
  getFinalRoutingLabel,
  getFinalRoutingLabels,
  resolveStageColor,
  isContainerCapablePart,
  isUnderrideLiftablePart,
  getDefaultContainerCapacity,
  isTrueWorkbenchPart,
  isVehicleCapablePart,
  isManualPushConveyor,
  isSemiAutoMachinePart,
  isFlexibleMachinePart,
  isTestLikeMachinePart,
  isOperatorPushedVehicle,
  isHorizontalReturnConveyor,
  isChairPart,
  isCrowdGroupPart,
  isWaypointPinPart,
  isSemiAutoGlueDispenserPart,
  isOpPartContract
} from '../core/assetContract.js';
import { degToRad, getPartWorldPorts, worldToPartLocal2D, partLocalToWorld2D, getConveyorSideOverhangMm, isTrashChutePart, resolveTrashChuteSpan, computeChuteSlideTrajectoryMm, evaluateChuteJamRisk } from '../core/snap.js';
import { normalizeAccessories, LINE_JIG_BY_ID, getConveyorSlopeMetrics } from '../parts/conveyorAccessories.js';
import { getStudioPbrTextures } from '../view3d/pbrStudioTextures.js';
import {
  VehicleFlowCoordinator,
  getContainerEffectiveCount,
  isPalletLikePart,
  buildVehicleRoutingFromScene
} from './vehicleFlow.js';
import { CrowdFlowEngine } from './crowdFlow.js';

const OP_ARM_REACH_M = 1.15;
const DEFAULT_PICK_TIME_S = 1.0;
const DEFAULT_PLACE_TIME_S = 1.0;
const DEFAULT_WALK_SPEED_M_S = 1.25;
const MAX_SUBSTEP_DT = 0.05;
const BLOCKED_OP_STATES = new Set([
  'IN_WAIT_PLACE',
  'IN_WAIT_JIG_PLACE',
  'STN_WAIT_PLACE',
  'STN_WAIT_BENCH_PLACE',
  'STN_WAIT_TRANSFER',
  'TEST_WAIT_PLACE',
  'OUT_WAIT_CNT',
  'PACK_WAIT_PALLET'
]);

function computeStatePct(work, walk, starved, blocked, down) {
  const total = Math.max(0, work + walk + starved + blocked + down);
  if (total <= 1e-6) return { work: 0, walk: 0, starved: 100, blocked: 0, down: 0 };
  const raw = [
    { k: 'work', v: (work / total) * 100 },
    { k: 'walk', v: (walk / total) * 100 },
    { k: 'starved', v: (starved / total) * 100 },
    { k: 'blocked', v: (blocked / total) * 100 },
    { k: 'down', v: (down / total) * 100 }
  ];
  const fl = raw.map(r => ({ k: r.k, n: Math.floor(r.v), rem: r.v - Math.floor(r.v) }));
  let left = 100 - fl.reduce((s, r) => s + r.n, 0);
  fl.slice().sort((a, b) => b.rem - a.rem).forEach(r => {
    if (left > 0) { r.n += 1; left -= 1; }
  });
  const out = {};
  for (const r of fl) out[r.k] = r.n;
  return out;
}

export class FactorySimEngine {
  constructor(store, scene3d, onUpdate = null) {
    this.store = store;
    this.scene3d = scene3d;
    this.onUpdate = onUpdate;

    this.running = false;
    this.speed = 1.0;
    this.simTime = 0;

    // Industrial IE simulation controls (100% deterministic by default for regression stability)
    this.simConfig = {
      stochasticMode: false,
      ctCvPct: 0,
      seed: 42,
      warmupSec: 0,
      shiftHours: 8,
      breakEnabled: false,
      breakMinutesPerShift: 30
    };
    this._rngState = 42;
    this._warmupCompleted = false;
    this._warmupSnap = null;
    this._fastForwardState = { active: false, cancelRequested: false, progressPct: 0, targetSec: 0 };

    this.nodes = new Map();        // partId -> flow node
    this.workbenches = new Map();  // partId -> static bench node
    this.testStations = new Map(); // partId -> dedicated test machine/jig (T1, T2...)
    this.containers = new Map();   // partId -> all storage/container parts with user-defined capacity
    this.operators = [];           // OP state machines
    this.robots = [];              // Robot pick-place cells
    this.edges = new Map();        // `${partId}:${portId}` -> nextPartId
    this.sources = [];             // [{ partId, timer }]
    this.agvs = [];                // [{ part, segs, ... }]
    this.items = [];               // active tokens (flow + op-held + lifter-riding)
    this.stopperStates = new Map();

    this.spawned = 0;
    this.inputTotal = 0;
    this.testTotal = 0;
    this.ngTotal = 0;
    this.completed = 0;
    this.opCompleted = 0;
    this.jigsReleased = 0;
    this.bypassedCount = 0;
    this.droppedCount = 0;
    this.blockedCount = 0;
    this.sensorStoppedCount = 0;
    this.lowStockAlerts = 0;
    this.initialStage = 'A0';
    this.finalStage = 'OK';

    this._itemSeq = 1;
    this._matCache = new Map();
    this._itemGeo = null;
    this._jigGeo = null;
    this._blockedMat = null;
    this.deliveredGroup = null;
    this.vehicleFlow = new VehicleFlowCoordinator();
    this.crowdFlow = new CrowdFlowEngine(store, scene3d);
    this._crowdSig = '';
    this._origPartLinks = new Map();
    this._origFlowLabels = new Map();
    this._lastProcessedPruneSimT = 0;
    this.palletStations = [];
    this.lineIndex = null;
    this.streamIndex = null;
    this.activeLineFilter = 'ALL'; // 'ALL' | single lineKey | 'MULTI'
    this._lineStats = new Map(); // lineKey -> { inputTotal, testTotal, ngTotal, outputTotal, jigsReleased }
    this.activeLineKeys = null;    // null = tất cả chuyền trong vạch 5S; Set<string> = danh sách chuyền đã tích chọn

    // Spatial hash grids (2m × 2m per level), live fixed-step accumulator, metrics throttle & InstancedMesh pools
    this._spatialByLevel = new Map();
    this._spatialQueryGen = 1;
    this._spatialOutBuf = [];
    this._accCacheDirty = true;
    this._liveStepAccum = 0;
    this._lastLiveMetricsEmitTs = 0;
    this._visEntryPool = [];
    this._instSimGroups = new Map();
    this._instDummyObj = null;
  }

  setActiveLines(lineKeysOrAll = 'ALL') {
    this._lineActiveCache = null;
    if (lineKeysOrAll === 'ALL' || lineKeysOrAll === null || lineKeysOrAll === undefined) {
      this.activeLineFilter = 'ALL';
      this.activeLineKeys = null;
      return;
    }
    const arr = Array.isArray(lineKeysOrAll)
      ? lineKeysOrAll
      : (lineKeysOrAll instanceof Set ? Array.from(lineKeysOrAll) : [lineKeysOrAll]);
    const normSet = new Set(arr.map(k => normalizeLabelKey(k)).filter(Boolean));
    this.activeLineKeys = normSet;
    this.activeLineFilter = normSet.size === 1 ? Array.from(normSet)[0] : (normSet.size === 0 ? 'NONE' : 'MULTI');
  }

  setLineFilter(lineKeyOrAll = 'ALL') {
    if (!lineKeyOrAll || String(lineKeyOrAll).trim().toUpperCase() === 'ALL') {
      this.setActiveLines('ALL');
    } else if (Array.isArray(lineKeyOrAll) || lineKeyOrAll instanceof Set) {
      this.setActiveLines(lineKeyOrAll);
    } else {
      this.setActiveLines([String(lineKeyOrAll).trim()]);
    }
  }

  _isLineActiveInSim(simLineKey = '') {
    // QUY TẮC BẮT BUỘC: CHỈ chuyền / OP / máy nằm TRONG vạch 5S quy định mới được chạy mô phỏng!
    if (!simLineKey) return false;
    if (!this._lineActiveCache) this._lineActiveCache = new Map();
    const cached = this._lineActiveCache.get(simLineKey);
    if (cached !== undefined) return cached;
    const norm = normalizeLabelKey(simLineKey);
    const res = !norm ? false : (this.activeLineKeys === null ? true : this.activeLineKeys.has(norm));
    this._lineActiveCache.set(simLineKey, res);
    return res;
  }

  setSimConfig(patch = {}) {
    if (!patch || typeof patch !== 'object') return this.getSimConfig();
    if ('stochasticMode' in patch) this.simConfig.stochasticMode = Boolean(patch.stochasticMode);
    if ('ctCvPct' in patch) this.simConfig.ctCvPct = Math.max(0, Math.min(45, Number(patch.ctCvPct) || 0));
    if ('seed' in patch) {
      this.simConfig.seed = Math.max(1, Math.round(Number(patch.seed) || 42));
      if (this.simTime <= 0) this._resetRng();
    }
    if ('warmupSec' in patch) {
      this.simConfig.warmupSec = Math.max(0, Math.min(7200, Math.round(Number(patch.warmupSec) || 0)));
      if (this.simTime <= 0) {
        this._warmupCompleted = false;
        this._warmupSnap = null;
      } else if (this.simConfig.warmupSec <= 0) {
        this._warmupCompleted = false;
        this._warmupSnap = null;
      }
    }
    if ('shiftHours' in patch) this.simConfig.shiftHours = Math.max(1, Math.min(24, Number(patch.shiftHours) || 8));
    if ('breakEnabled' in patch) this.simConfig.breakEnabled = Boolean(patch.breakEnabled);
    if ('breakMinutesPerShift' in patch) this.simConfig.breakMinutesPerShift = Math.max(0, Math.min(180, Math.round(Number(patch.breakMinutesPerShift) || 0)));
    this.onUpdate?.(this.getMetrics());
    return this.getSimConfig();
  }

  getSimConfig() {
    return { ...this.simConfig };
  }

  _resetRng() {
    this._rngState = ((Math.round(Number(this.simConfig.seed) || 42) >>> 0) || 42);
  }

  _rand() {
    // Seeded Mulberry32 PRNG — reproducible across identical seeds
    let a = (this._rngState = (this._rngState + 0x6D2B79F5) >>> 0);
    a = Math.imul(a ^ (a >>> 15), a | 1);
    a ^= a + Math.imul(a ^ (a >>> 7), a | 61);
    const u = ((a ^ (a >>> 14)) >>> 0) / 4294967296;
    return Math.max(1e-7, Math.min(1 - 1e-7, u));
  }

  _randNormal() {
    const u1 = this._rand();
    const u2 = this._rand();
    return Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(2.0 * Math.PI * u2);
  }

  _applyEfficiency(baseSec, effPct = 100) {
    const raw = Number(effPct);
    if (!Number.isFinite(raw) || raw <= 0 || Math.abs(raw - 100) < 1e-4) return baseSec;
    const clamped = Math.max(10, Math.min(200, raw));
    return baseSec / (clamped / 100);
  }

  _sampleCycleTime(baseSec, effPct = 100) {
    const mean = this._applyEfficiency(baseSec, effPct);
    const cvPct = this.simConfig.ctCvPct > 0
      ? this.simConfig.ctCvPct
      : (this.simConfig.stochasticMode ? 12 : 0);
    if ((!this.simConfig.stochasticMode && !(this.simConfig.ctCvPct > 0)) || cvPct <= 0.1) {
      return mean;
    }
    const cv = Math.max(0.01, Math.min(0.45, cvPct / 100));
    const sigma = Math.sqrt(Math.log(1 + cv * cv));
    const mu = Math.log(Math.max(0.05, mean)) - 0.5 * sigma * sigma;
    const sampled = Math.exp(mu + sigma * this._randNormal());
    return Math.max(Math.max(0.15, mean * 0.45), Math.min(mean * 2.25, sampled));
  }

  _sampleMtbfIntervalSec(mtbfMin) {
    const meanSec = Math.max(10, Number(mtbfMin) * 60);
    if (!this.simConfig.stochasticMode) return meanSec;
    const expVal = -meanSec * Math.log(1 - this._rand());
    return Math.max(meanSec * 0.15, Math.min(meanSec * 4.0, expVal));
  }

  _sampleMttrSec(mttrSec) {
    const base = Math.max(1, Number(mttrSec));
    if (!this.simConfig.stochasticMode) return base;
    const cv = 0.25;
    const sigma = Math.sqrt(Math.log(1 + cv * cv));
    const mu = Math.log(base) - 0.5 * sigma * sigma;
    return Math.max(base * 0.4, Math.min(base * 2.5, Math.exp(mu + sigma * this._randNormal())));
  }

  _isShiftBreakNow() {
    if (!this.simConfig.breakEnabled || !(this.simConfig.breakMinutesPerShift > 0)) return false;
    const shiftSec = Math.max(1, Number(this.simConfig.shiftHours) || 8) * 3600;
    const breakSec = Math.min(shiftSec * 0.4, Number(this.simConfig.breakMinutesPerShift) * 60);
    const inShift = this.simTime % shiftSec;
    const mid = shiftSec * 0.5;
    return inShift >= (mid - breakSec * 0.5) && inShift < (mid + breakSec * 0.5);
  }

  _captureWarmupBaseline() {
    if (this._warmupCompleted) return;
    this._warmupCompleted = true;
    const lineSnap = new Map();
    for (const [k, v] of this._lineStats.entries()) {
      lineSnap.set(k, { ...v });
    }
    const opSnap = new Map();
    for (const op of this.operators) {
      opSnap.set(op.part.id, {
        opDone: op.opDone || 0,
        hadInitialOutputContainers: Boolean(op.hadInitialOutputContainers),
        walkTimeSec: op.walkTimeSec || 0,
        pickPlaceTimeSec: op.pickPlaceTimeSec || 0,
        workTimeSec: op.workTimeSec || 0,
        starvedTimeSec: op.starvedTimeSec || 0,
        blockedTimeSec: op.blockedTimeSec || 0,
        downTimeSec: op.downTimeSec || 0,
        activeTimeSec: op.activeTimeSec || 0
      });
    }
    const nodeSnap = new Map();
    for (const [id, n] of this.nodes.entries()) {
      nodeSnap.set(id, {
        spawnedCount: n.spawnedCount || 0,
        testedCount: n.testedCount || 0,
        failCount: n.failCount || 0,
        busyTimeSec: n.busyTimeSec || 0,
        starvedTimeSec: n.starvedTimeSec || 0,
        blockedTimeSec: n.blockedTimeSec || 0,
        downTimeSec: n.downTimeSec || 0,
        downCount: n.downCount || 0,
        activeTimeSec: n.activeTimeSec || 0
      });
    }
    const tsSnap = new Map();
    for (const [id, ts] of this.testStations.entries()) {
      tsSnap.set(id, {
        testedCount: ts.testedCount || 0,
        failCount: ts.failCount || 0,
        busyTimeSec: ts.busyTimeSec || 0,
        starvedTimeSec: ts.starvedTimeSec || 0,
        blockedTimeSec: ts.blockedTimeSec || 0,
        downTimeSec: ts.downTimeSec || 0,
        downCount: ts.downCount || 0,
        activeTimeSec: ts.activeTimeSec || 0
      });
    }
    const agvSnap = new Map();
    for (const a of this.agvs) {
      agvSnap.set(a.part.id, {
        trips: a.trips || 0,
        distanceM: a.distanceM || 0,
        busyTimeSec: a.busyTimeSec || 0,
        loadedTimeSec: a.loadedTimeSec || 0
      });
    }
    this._warmupSnap = {
      simTime: this.simTime,
      completed: this.completed,
      inputTotal: this.inputTotal,
      testTotal: this.testTotal,
      ngTotal: this.ngTotal,
      opCompleted: this.opCompleted,
      jigsReleased: this.jigsReleased,
      droppedCount: this.droppedCount,
      lineSnap,
      opSnap,
      nodeSnap,
      tsSnap,
      agvSnap,
      vfTotalTrips: this.vehicleFlow?.totalTrips || 0,
      vfWaitSec: this.vehicleFlow?.totalWaitSec || 0,
      vfWaitSamples: this.vehicleFlow?.totalWaitSamples || 0
    };
  }

  _updateMachineDowntime(mch, dt, isShiftBreak) {
    if (!mch) return false;
    const mtbfMin = Math.max(0, Number(mch.part?.mtbfMin || 0));
    const mttrSec = Math.max(0, Number(mch.part?.mttrSec || 0));
    if (isShiftBreak) {
      mch.downTimeSec = (mch.downTimeSec || 0) + dt;
      mch.activeTimeSec = (mch.activeTimeSec || 0) + dt;
      return true;
    }
    if (mtbfMin <= 0 || mttrSec <= 0) {
      mch.isDown = false;
      mch.downRemainSec = 0;
      mch.nextFailOpClockSec = null;
      return false;
    }
    if (mch.isDown) {
      mch.downRemainSec = Math.max(0, (mch.downRemainSec || 0) - dt);
      mch.downTimeSec = (mch.downTimeSec || 0) + dt;
      mch.activeTimeSec = (mch.activeTimeSec || 0) + dt;
      mch.statusNote = 'Sự cố bảo trì (MTTR)';
      if (mch.downRemainSec <= 0) {
        mch.isDown = false;
        mch.nextFailOpClockSec = (mch.opClockSec || 0) + this._sampleMtbfIntervalSec(mtbfMin);
      }
      return true;
    }
    if (mch.nextFailOpClockSec == null) {
      mch.nextFailOpClockSec = (mch.opClockSec || 0) + this._sampleMtbfIntervalSec(mtbfMin);
    }
    mch.opClockSec = (mch.opClockSec || 0) + dt;
    if (mch.opClockSec >= mch.nextFailOpClockSec) {
      mch.isDown = true;
      mch.downRemainSec = this._sampleMttrSec(mttrSec);
      mch.downCount = (mch.downCount || 0) + 1;
      mch.downTimeSec = (mch.downTimeSec || 0) + dt;
      mch.activeTimeSec = (mch.activeTimeSec || 0) + dt;
      mch.statusNote = 'Sự cố bảo trì (MTTR)';
      return true;
    }
    return false;
  }

  _rollFailPct(failPct = 0, seq = 1) {
    const rate = Math.max(0, Math.min(100, Number(failPct) || 0));
    if (rate <= 0) return false;
    if (rate >= 100) return true;
    if (this.simConfig.stochasticMode) {
      return (this._rand() * 100) < rate;
    }
    const s = Math.max(1, Math.round(seq));
    return Math.floor((s * rate) / 100) > Math.floor(((s - 1) * rate) / 100);
  }

  _opHandWorld(op) {
    const look = op.faceTarget || { x: op.curPos.x + (op.faceDir?.x || 0), z: op.curPos.z + (op.faceDir?.z || 1) };
    const dx = look.x - op.curPos.x;
    const dz = look.z - op.curPos.z;
    const d = Math.hypot(dx, dz);
    const fx = d > 0.02 ? dx / d : (op.faceDir?.x || 0);
    const fz = d > 0.02 ? dz / d : (op.faceDir?.z || 1);
    const liftY = op.isSeatedNow ? 0.76 : 0.92;
    return {
      x: op.curPos.x + fx * 0.30,
      y: op.curPos.y + liftY,
      z: op.curPos.z + fz * 0.30
    };
  }

  _getRoutingForLine(simLineKey = '') {
    return getRoutingForLine(this.store.factory, simLineKey);
  }

  /**
   * Đảm bảo OP thuộc vạch chuyền XXX chỉ thao tác với thiết bị / bàn / máy test / thùng / sản phẩm
   * nằm trong chính vạch chuyền XXX đó (tuyệt đối không chạy sang chuyền YYY khác và không ném xuyên chuyền)!
   */
  _canOpAccessLineTarget(opLineKey, targetLineKey, wxM = null, wzM = null, lvId = 'lv-1') {
    const opLk = opLineKey || '';
    const tgLk = targetLineKey || '';
    if (opLk) {
      if (tgLk) {
        if (tgLk === opLk) return true;
        // Hỗ trợ trường hợp ô vạch chuyền con (VD: SMT-01) lồng hoàn toàn bên trong khung vạch ESD bao ngoài trên cùng tầng
        if (wxM !== null && wzM !== null && this.lineIndex) {
          return this.lineIndex.isWorldPosInsideLine(wxM, wzM, opLk, lvId, 0.08);
        }
        return false;
      }
      if (wxM !== null && wzM !== null && this.lineIndex) {
        const posOwner = this.lineIndex.getLineKeyAtWorldPos(wxM, wzM, lvId, 0.04);
        if (posOwner && posOwner !== opLk && !this.lineIndex.isWorldPosInsideLine(wxM, wzM, opLk, lvId, 0.08)) return false;
        return this.lineIndex.isWorldPosInsideLine(wxM, wzM, opLk, lvId, 0.08);
      }
      return false;
    }
    // OP ngoài vạch 5S tuyệt đối không chạm vào thiết bị/vật chứa nằm trong bất kỳ vạch chuyền 5S nào!
    if (tgLk) return false;
    if (wxM !== null && wzM !== null && this.lineIndex) {
      const posOwner = this.lineIndex.getLineKeyAtWorldPos(wxM, wzM, lvId, 0.04);
      if (posOwner) return false;
    }
    return true;
  }

  _toWorldPoint(part, localM, lvElevMm) {
    const theta = degToRad(part.rotDeg || 0);
    const cos = Math.cos(theta);
    const sin = Math.sin(theta);
    const lx = Number(localM[0] || 0);
    const ly = Number(localM[1] || 0);
    const lz = Number(localM[2] || 0);
    return {
      x: part.x * 0.001 + (lx * cos - lz * sin),
      y: (lvElevMm + (part.z || 0)) * 0.001 + ly,
      z: part.y * 0.001 + (lx * sin + lz * cos)
    };
  }

  _computePathLengths(pts) {
    const cum = [0];
    let total = 0;
    for (let i = 1; i < pts.length; i++) {
      total += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y, pts[i].z - pts[i - 1].z);
      cum.push(total);
    }
    return { cum, total: Math.max(0.05, total) };
  }

  _sampleSpline(pts, cum, uDist) {
    if (pts.length === 1) return pts[0];
    const d = Math.max(0, Math.min(cum[cum.length - 1], uDist));
    for (let i = 1; i < cum.length; i++) {
      if (d <= cum[i] || i === cum.length - 1) {
        const segLen = Math.max(1e-5, cum[i] - cum[i - 1]);
        const t = (d - cum[i - 1]) / segLen;
        return {
          x: pts[i - 1].x + (pts[i].x - pts[i - 1].x) * t,
          y: pts[i - 1].y + (pts[i].y - pts[i - 1].y) * t,
          z: pts[i - 1].z + (pts[i].z - pts[i - 1].z) * t
        };
      }
    }
    return pts[pts.length - 1];
  }

  _getConvSideOverhangM(part, side = 'any') {
    return getConveyorSideOverhangMm(part, side) * 0.001;
  }

  _reverseNodeFlow(node, portsByPart) {
    if (!node || !Array.isArray(node.worldPts) || node.worldPts.length < 2) return;
    node.worldPts.reverse();
    const recomputed = this._computePathLengths(node.worldPts);
    node.cum = recomputed.cum;
    node.lengthM = recomputed.total;
    const ports = portsByPart?.get(node.part.id) || [];
    const inP = ports.find(p => p.kind === 'in' && p.localY >= 0.45) || ports.find(p => p.kind === 'in');
    const outP = ports.find(p => p.kind === 'out' && p.localY >= 0.45) || ports.find(p => p.kind === 'out');
    if (inP && outP) {
      inP.kind = 'out';
      inP.type = 'outlet';
      outP.kind = 'in';
      outP.type = 'inlet';
    }
  }

  _closestDistOnNodeXZ(node, wxM, wzM, clampEnd = 0.08) {
    let bestDist = 0;
    let bestPerp = Infinity;
    let bestPx = node.worldPts[0]?.x || 0;
    let bestPz = node.worldPts[0]?.z || 0;
    let bestTx = 1;
    let bestTz = 0;
    for (let i = 1; i < node.worldPts.length; i++) {
      const a = node.worldPts[i - 1];
      const b = node.worldPts[i];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const segSq = dx * dx + dz * dz;
      const segL = Math.sqrt(segSq) || 1e-4;
      const t = Math.max(clampEnd, Math.min(1 - clampEnd, ((wxM - a.x) * dx + (wzM - a.z) * dz) / Math.max(1e-6, segSq)));
      const px = a.x + dx * t;
      const pz = a.z + dz * t;
      const perp = Math.hypot(wxM - px, wzM - pz);
      if (perp < bestPerp) {
        bestPerp = perp;
        const seg3DLen = (node.cum[i] ?? (node.cum[i - 1] + segL)) - node.cum[i - 1];
        bestDist = node.cum[i - 1] + t * seg3DLen;
        bestPx = px;
        bestPz = pz;
        bestTx = dx / segL;
        bestTz = dz / segL;
      }
    }
    return { distAlong: bestDist, perpM: bestPerp, px: bestPx, pz: bestPz, tx: bestTx, tz: bestTz };
  }

  _buildVehicleRoute(part, lvElevMm) {
    const rawPts = part.waypoints && part.waypoints.length >= 2 ? part.waypoints : null;
    if (!rawPts) return null;
    const baseY = (lvElevMm + (part.z || 0)) * 0.001;
    const pts = rawPts.map(pt => ({ x: pt.x * 0.001, y: baseY, z: pt.y * 0.001 }));
    if (part.routeLoop && pts.length >= 2) pts.push({ ...pts[0] });
    const { cum, total } = this._computePathLengths(pts);
    return { pts, cum, total, closed: Boolean(part.routeLoop) };
  }

  _getRealLevelElevMm(levelId = 'lv-1') {
    if (this.store?.getLevelRealElevationMm) return this.store.getLevelRealElevationMm(levelId);
    return this.store?.getLevelElevationMm ? this.store.getLevelElevationMm(levelId) : 0;
  }

  _isLevelShownInView(levelId = 'lv-1') {
    if (this.store?.isLevelShown) return this.store.isLevelShown(levelId);
    return true;
  }

  _isPartSimEligible(part) {
    if (!part) return false;
    if (this.store?.isLayerVisible && !this.store.isLayerVisible(part.layer)) return false;
    const lv = this.store?.getLevelById ? this.store.getLevelById(part.levelId || 'lv-1') : null;
    if (lv && lv.visible === false) return false;
    const zones = this.store?.factory?.zones;
    if (Array.isArray(zones)) {
      const z = zones.find(x => x.id === part.zoneId);
      if (z && z.visible === false) return false;
    }
    const lines = this.store?.factory?.lines;
    if (Array.isArray(lines)) {
      const l = lines.find(x => x.id === part.lineId);
      if (l && l.visible === false) return false;
    }
    return true;
  }

  _resolveItemLevelId(it) {
    if (!it) return 'lv-1';
    if (it.levelId) return it.levelId;
    if (it.nodeId && this.nodes.has(it.nodeId)) {
      return this.nodes.get(it.nodeId).part?.levelId || 'lv-1';
    }
    if (it.benchId && this.workbenches.has(it.benchId)) {
      return this.workbenches.get(it.benchId).part?.levelId || 'lv-1';
    }
    for (let i = 0; i < this.operators.length; i++) {
      const op = this.operators[i];
      if (op.heldItemId === it.id || op.heldJigId === it.id) {
        return op.part?.levelId || 'lv-1';
      }
    }
    for (const ts of this.testStations.values()) {
      if (ts.itemId === it.id) return ts.part?.levelId || 'lv-1';
    }
    return 'lv-1';
  }

  _insertIntoSpatialCells(cellMap, obj, minX, maxX, minZ, maxZ) {
    const inv = 0.5; // 2.0m × 2.0m cell
    const c0 = Math.floor(minX * inv);
    const c1 = Math.floor(maxX * inv);
    const r0 = Math.floor(minZ * inv);
    const r1 = Math.floor(maxZ * inv);
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        const key = `${c},${r}`;
        let list = cellMap.get(key);
        if (!list) {
          list = [];
          cellMap.set(key, list);
        }
        list.push(obj);
      }
    }
  }

  _querySpatialCells(cellMap, minX, maxX, minZ, maxZ) {
    if (!cellMap || cellMap.size === 0) return [];
    this._spatialQueryGen = (this._spatialQueryGen + 1) >>> 0;
    if (this._spatialQueryGen === 0) {
      for (const nd of this.nodes.values()) nd._spGen = 0;
      for (const wb of this.workbenches.values()) wb._spGen = 0;
      this._spatialQueryGen = 1;
    }
    const gen = this._spatialQueryGen;
    const inv = 0.5;
    const c0 = Math.floor(minX * inv);
    const c1 = Math.floor(maxX * inv);
    const r0 = Math.floor(minZ * inv);
    const r1 = Math.floor(maxZ * inv);
    const out = [];
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        const list = cellMap.get(`${c},${r}`);
        if (!list) continue;
        for (let i = 0; i < list.length; i++) {
          const item = list[i];
          if (item._spGen !== gen) {
            item._spGen = gen;
            out.push(item);
          }
        }
      }
    }
    if (out.length > 1) {
      out.sort((a, b) => a._regIdx - b._regIdx);
    }
    return out;
  }

  _buildInitialSpatialGrid(portsByPart = null) {
    this._spatialByLevel.clear();
    const getLv = (lvId) => {
      let g = this._spatialByLevel.get(lvId);
      if (!g) {
        g = { allNodesCells: new Map(), blockingCells: new Map(), benchCells: new Map(), testStationCells: new Map() };
        this._spatialByLevel.set(lvId, g);
      }
      return g;
    };
    let nIdx = 0;
    for (const [nid, nd] of this.nodes.entries()) {
      nd._regIdx = nIdx++;
      nd._spGen = 0;
      const lvId = nd.part.levelId || 'lv-1';
      const pad = Math.max(0.35, (nd.part.w || 600) * 0.0005 + 0.08);
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
      const pts = nd.worldPts || [];
      for (let i = 0; i < pts.length; i++) {
        const px = pts[i].x, pz = pts[i].z;
        if (px < minX) minX = px;
        if (px > maxX) maxX = px;
        if (pz < minZ) minZ = pz;
        if (pz > maxZ) maxZ = pz;
      }
      if (portsByPart) {
        const ports = portsByPart.get(nid);
        if (ports) {
          for (let i = 0; i < ports.length; i++) {
            const px = ports[i].x * 0.001, pz = ports[i].y * 0.001;
            if (px < minX) minX = px;
            if (px > maxX) maxX = px;
            if (pz < minZ) minZ = pz;
            if (pz > maxZ) maxZ = pz;
          }
        }
      }
      if (!Number.isFinite(minX)) {
        const cx = (nd.part.x || 0) * 0.001, cz = (nd.part.y || 0) * 0.001;
        minX = cx; maxX = cx; minZ = cz; maxZ = cz;
      }
      nd._aabbMinX = minX - pad;
      nd._aabbMaxX = maxX + pad;
      nd._aabbMinZ = minZ - pad;
      nd._aabbMaxZ = maxZ + pad;
      this._insertIntoSpatialCells(getLv(lvId).allNodesCells, nd, nd._aabbMinX, nd._aabbMaxX, nd._aabbMinZ, nd._aabbMaxZ);
    }

    let bIdx = 0;
    for (const wb of this.workbenches.values()) {
      wb._regIdx = bIdx++;
      wb._spGen = 0;
      const lvId = wb.part.levelId || 'lv-1';
      const hl = Math.max(0.30, (wb.part.l || 1200) * 0.0005) + 0.25;
      const hw = Math.max(0.25, (wb.part.w || 700) * 0.0005) + 0.25;
      const rot = degToRad(wb.part.rotDeg || 0);
      const absC = Math.abs(Math.cos(rot)), absS = Math.abs(Math.sin(rot));
      const ex = hl * absC + hw * absS;
      const ez = hl * absS + hw * absC;
      const cx = wb.centerWorld?.x ?? (wb.part.x * 0.001);
      const cz = wb.centerWorld?.z ?? (wb.part.y * 0.001);
      wb._aabbMinX = cx - ex;
      wb._aabbMaxX = cx + ex;
      wb._aabbMinZ = cz - ez;
      wb._aabbMaxZ = cz + ez;
      this._insertIntoSpatialCells(getLv(lvId).benchCells, wb, wb._aabbMinX, wb._aabbMaxX, wb._aabbMinZ, wb._aabbMaxZ);
    }
  }

  _finalizeBlockingSpatialGrid() {
    for (const g of this._spatialByLevel.values()) {
      g.blockingCells.clear();
      if (!g.testStationCells) g.testStationCells = new Map();
      else g.testStationCells.clear();
    }
    for (const nd of this.nodes.values()) {
      const lvId = nd.part.levelId || 'lv-1';
      if (!this._isBlockingGroundFlowNode(nd, lvId)) continue;
      let g = this._spatialByLevel.get(lvId);
      if (!g) {
        g = { allNodesCells: new Map(), blockingCells: new Map(), benchCells: new Map(), testStationCells: new Map() };
        this._spatialByLevel.set(lvId, g);
      }
      this._insertIntoSpatialCells(g.blockingCells, nd, nd._aabbMinX, nd._aabbMaxX, nd._aabbMinZ, nd._aabbMaxZ);
    }
    let tsIdx = 0;
    for (const ts of this.testStations.values()) {
      ts._regIdx = tsIdx++;
      ts._spGen = 0;
      const lvId = ts.part.levelId || 'lv-1';
      let g = this._spatialByLevel.get(lvId);
      if (!g) {
        g = { allNodesCells: new Map(), blockingCells: new Map(), benchCells: new Map(), testStationCells: new Map() };
        this._spatialByLevel.set(lvId, g);
      }
      const hl = Math.max(0.32, (ts.part.l || 900) * 0.0005) + 0.30;
      const hw = Math.max(0.28, (ts.part.w || 800) * 0.0005) + 0.30;
      const rot = degToRad(ts.part.rotDeg || 0);
      const absC = Math.abs(Math.cos(rot)), absS = Math.abs(Math.sin(rot));
      const ex = hl * absC + hw * absS;
      const ez = hl * absS + hw * absC;
      const cx = ts.centerWorld?.x ?? (ts.part.x * 0.001);
      const cz = ts.centerWorld?.z ?? (ts.part.y * 0.001);
      this._insertIntoSpatialCells(g.testStationCells, ts, cx - ex, cx + ex, cz - ez, cz + ez);
    }
  }

  rebuildNetwork() {
    this._networkBuildId = (this._networkBuildId || 0) + 1;
    this._smartDropPlanCache = new Map();
    this.crowdFlow?.worldByLevel?.clear?.();
    this._opStaticExcludeBase = null;
    this._opWorldTickCache = null;
    this._opChairsByLv = null;
    const prevNodes = new Map();
    for (const [id, n] of this.nodes.entries()) prevNodes.set(id, n);
    const prevContainers = new Map();
    for (const [id, c] of this.containers.entries()) prevContainers.set(id, c);
    const prevOps = new Map();
    for (const op of this.operators) {
      prevOps.set(op.part.id, {
        opDone: op.opDone || 0,
        hadInitialOutputContainers: Boolean(op.hadInitialOutputContainers),
        walkTimeSec: op.walkTimeSec || 0,
        pickPlaceTimeSec: op.pickPlaceTimeSec || 0,
        workTimeSec: op.workTimeSec || 0,
        starvedTimeSec: op.starvedTimeSec || 0,
        blockedTimeSec: op.blockedTimeSec || 0,
        downTimeSec: op.downTimeSec || 0,
        activeTimeSec: op.activeTimeSec || 0,
        curPos: op.curPos ? { ...op.curPos } : null,
        currentLevelId: op.currentLevelId || op.part?.levelId || 'lv-1',
        designX: op.designX,
        designY: op.designY,
        designZ: op.designZ,
        designLv: op.designLv,
        state: op.state,
        timer: op.timer,
        walkGoal: op.walkGoal ? { ...op.walkGoal } : null,
        walkNextState: op.walkNextState || null,
        walkNextTimer: op.walkNextTimer || 0,
        walkFaceTarget: op.walkFaceTarget ? { ...op.walkFaceTarget } : null,
        faceTarget: op.faceTarget ? { ...op.faceTarget } : null,
        heldCartonId: op.heldCartonId || null,
        heldPalletId: op.heldPalletId || null,
        targetStationId: op.targetStationId || null,
        targetPalletId: op.targetPalletId || null,
        packSlotInfo: op.packSlotInfo || null,
        pickOriginWorld: op.pickOriginWorld ? { ...op.pickOriginWorld } : null,
        pickOriginRotY: op.pickOriginRotY
      });
    }
    const prevRobots = new Map();
    for (const rb of this.robots) prevRobots.set(rb.part.id, rb.opDone || 0);
    const prevTests = new Map();
    for (const [id, ts] of this.testStations.entries()) prevTests.set(id, ts);
    const prevAgvs = new Map();
    for (const agv of this.agvs) prevAgvs.set(agv.part.id, agv);

    this.nodes.clear();
    this.workbenches.clear();
    this.testStations.clear();
    this.containers.clear();
    this.operators = [];
    this.robots = [];
    this.edges.clear();
    this.sources = [];
    this.agvs = [];
    this._clearMatCache();

    const parts = this.store.factory.parts || [];
    const floorMarkings = this.store.factory.floorMarkings || [];
    this.lineIndex = buildLineZonesIndex(floorMarkings, parts);
    this.streamIndex = buildInputStreamsIndex(parts, floorMarkings, this.lineIndex);

    const rawRouting = this.store.factory.routing || createDefaultRouting();
    const routing = rawRouting.autoSync !== false
      ? buildRoutingFromOperators(parts, rawRouting, floorMarkings)
      : rawRouting;
    this.store.factory.lineRoutings = buildLineRoutingsFromOperators(
      parts,
      this.store.factory.lineRoutings || null,
      floorMarkings,
      routing,
      null
    );
    this.initialStage = String(routing.initialLabel || 'A0').trim() || 'A0';
    this.finalStage = getFinalRoutingLabel(routing);

    const supportedParentIds = new Set(parts.map(p => p.supportPartId).filter(Boolean));
    const portsByPart = new Map();

    // 1. Index flow nodes, static workbenches, ALL containers (with manual capacity), test stations & vehicles
    for (const part of parts) {
      if (!this._isPartSimEligible(part)) continue;
      if (part.lineId === 'line-struct') continue;

      const partLine = this.lineIndex.resolvePartLine(part);
      const simLineKey = partLine?.lineKey || '';
      const simLineCode = partLine?.lineCode || '';
      const partStream = this.streamIndex ? this.streamIndex.resolvePartStream(part) : null;
      const streamKey = partStream?.streamKey || simLineKey;
      const streamCode = partStream?.streamCode || '';

      const isPreHorizJig = isHorizontalReturnConveyor(part) ||
        (String(part.assetId || '') === 'CNV_JIG_RETURN_01' && ((part.z || 0) + (part.h || 250)) >= 600);
      const isCorruptHorizAuxDeck = Boolean(
        isPreHorizJig &&
        (part.deckPos === 'upper' || part.deckPos === 'lower' || part.upperDeck) &&
        (part.h || 800) <= 220
      );
      const partForGeo = isCorruptHorizAuxDeck
        ? { ...part, z: 0, h: 800, deckPos: 'floor', upperDeck: false }
        : part;
      const c = getEffectiveContract(partForGeo);
      const traits = c.traits || {};
      const lvElevMm = this._getRealLevelElevMm(part.levelId || 'lv-1');
      const aid = c.asset_id || '';

      if (traits.conveyor_path) {
        const wps = traits.conveyor_path.waypoints_m;
        const worldPts = wps.map(wp => this._toWorldPoint(partForGeo, wp, lvElevMm));
        const { cum, total } = this._computePathLengths(worldPts);

        const hasStopper = Boolean(traits.stopper) || aid.startsWith('LGC_STOPPER');
        if (hasStopper && !this.stopperStates.has(part.id)) {
          this.stopperStates.set(part.id, Boolean(traits.stopper?.default_engaged));
        }

        const isLifter = Boolean(traits.lifter) || aid.startsWith('JIG_LIFTER');
        const lifterMode = part.lifterMode || traits.lifter?.default_mode || 'down';
        const isLoader = aid === 'MCH_LOADER_IN_01' || Boolean(traits.auto_input);
        const isUnloader = aid === 'MCH_UNLOADER_OUT_01';
        const isTunnelOven = aid.includes('REFLOW') || aid.includes('CURING') || aid.includes('FLUX_SPRAY') || aid.includes('WAVE_SOLDER') || part.shape === 'oven';
        const isHorizontalReturn = isHorizontalReturnConveyor(partForGeo, c) ||
          (aid === 'CNV_JIG_RETURN_01' && ((partForGeo.z || 0) + (partForGeo.h || 250)) >= 600);
        const isCrossTransfer = Boolean(aid === 'CNV_JIG_XFER_CROSS_01' || traits.return_style === 'cross_90');
        const deckPos = isHorizontalReturn ? 'floor' : (part.deckPos || (part.upperDeck ? 'upper' : 'floor'));
        const isUpperDeck = Boolean(!isHorizontalReturn && (deckPos === 'upper' || deckPos === 'lower' || (part.z || 0) >= 400));
        const isReturnConveyor = Boolean(traits.is_return_conveyor || aid === 'CNV_JIG_RETURN_01' || isHorizontalReturn);
        const isManualPush = isManualPushConveyor(part, c);
        const isSemiAuto = isSemiAutoMachinePart(part, c);
        const isInlineMachine = !isLoader && !isUnloader && !isLifter && !hasStopper && !isReturnConveyor &&
          (aid.startsWith('MCH_') || part.shape === 'machine' || part.shape === 'oven' || (part.shape === 'robot' && Boolean(traits.conveyor_path)));
        const pitchSpec = getConveyorPitchSpec(part, traits);
        const slopeSpec = getConveyorSlopeMetrics(partForGeo);
        const prevN = prevNodes.get(part.id);

        this.nodes.set(part.id, {
          part,
          simLineKey,
          simLineCode,
          streamKey,
          streamCode,
          contract: c,
          worldPts,
          cum,
          lengthM: total,
          slopeAngleRad: slopeSpec.isSloped ? slopeSpec.slopeAngleRad : 0,
          pitchSpec,
          speedM_s: isManualPush ? 0 : pitchSpec.speedM_s,
          beltScrollM: prevN?.beltScrollM || 0,
          spawnedCount: prevN?.spawnedCount || 0,
          testedCount: prevN?.testedCount || 0,
          failCount: prevN?.failCount || 0,
          busyTimeSec: prevN?.busyTimeSec || 0,
          starvedTimeSec: prevN?.starvedTimeSec || 0,
          blockedTimeSec: prevN?.blockedTimeSec || 0,
          downTimeSec: prevN?.downTimeSec || 0,
          downCount: prevN?.downCount || 0,
          activeTimeSec: prevN?.activeTimeSec || 0,
          isDown: Boolean(prevN?.isDown),
          downRemainSec: prevN?.downRemainSec || 0,
          opClockSec: prevN?.opClockSec || 0,
          nextFailOpClockSec: prevN?.nextFailOpClockSec ?? null,
          beltStopped: false,
          processor: traits.processor || null,
          slots: traits.slots || [],
          isStopper: hasStopper,
          isReturnConveyor,
          isHorizontalReturn,
          isCrossTransfer,
          isUpperDeck,
          isManualPush,
          isSemiAuto,
          waitingForOp: false,
          statusNote: '',
          isLifter,
          isLoader,
          isUnloader,
          isTunnelOven,
          isInlineMachine,
          autoLoopJig: false,
          lifterSpec: traits.lifter || null,
          lifterMode,
          centerWorld: isLifter ? this._toWorldPoint(part, [0, 0.80, 0], lvElevMm) : null,
          upperInWorld: isLifter ? this._toWorldPoint(part, [-0.5, 0.80, 0], lvElevMm) : null,
          upperOutWorld: isLifter ? this._toWorldPoint(part, [0.5, 0.80, 0], lvElevMm) : null,
          lowerInWorld: isLifter ? this._toWorldPoint(part, [0.5, 0.25, 0], lvElevMm) : null,
          lowerOutWorld: isLifter ? this._toWorldPoint(part, [-0.5, 0.25, 0], lvElevMm) : null,
          lifterState: isLifter
            ? {
                active: false,
                phase: 'idle',
                timer: 0,
                offsetY: lifterMode === 'up' ? -0.55 : 0.0,
                carryingItemId: null
              }
            : null,
          outByPortId: {},
          nextPartId: null,
          nextEntryDistM: 0.02,
          lowerNextId: null,
          incomingCount: 0,
          lowerIncomingCount: 0,
          jigStreamMode: isHorizontalReturn ? 'separate' : 'inline',
          jigLateralOffsetM: 0,
          sensorTriggered: false,
          waitingForStartButton: false,
          railDevices: normalizeAccessories(part.accessories, isReturnConveyor).railDevices || [],
          railState: {
            beltStartPulseTimer: 0,
            pressedAtByDevId: new Map()
          },
          hasEndSensor: !isManualPush && !isReturnConveyor && !isCrossTransfer && (
            part.moduleId === 'belt_conveyor_1m' ||
            part.shape === 'conveyor' ||
            aid.startsWith('CNV_')
          )
        });
      } else if (isTrueWorkbenchPart(part, c)) {
        // Static Workbench (chỉ Bàn thao tác lắp ráp / Bàn hàn tay thật sự — tuyệt đối loại trừ Ghế ESD, Bàn phụ 2 tầng & Khay liệu!)
        const defaultY = (part.h > 1050 && (part.shape === 'workstation' || aid.startsWith('STN_'))) ? 0.78 : (part.h * 0.001);
        const sl = traits.slots?.[0]?.pos_m || [0, defaultY, 0];
        const slotWorld = this._toWorldPoint(part, sl, lvElevMm);
        const Lm = Math.max(0.5, (part.l || 1200) * 0.001);
        const Wm = Math.max(0.45, (part.w || 750) * 0.001);
        const theta = degToRad(part.rotDeg || 0);
        const cos = Math.cos(theta);
        const sin = Math.sin(theta);

        const getHandoffSlotWorld = (towardPos = null, activeItems = []) => {
          const benchItems = activeItems.filter(it => it.location === 'bench' && it.benchId === part.id && it.worldOverride);
          let targetLx = 0;
          let targetLz = 0;
          if (towardPos) {
            const dx = towardPos.x - slotWorld.x;
            const dz = towardPos.z - slotWorld.z;
            const localX = dx * cos + dz * sin;
            const localZ = -dx * sin + dz * cos;
            targetLx = Math.max(-Lm * 0.36, Math.min(Lm * 0.36, localX * 0.45));
            targetLz = Math.max(-Wm * 0.24, Math.min(Wm * 0.24, localZ * 0.28));
          }
          const offsets = [0, 0.22, -0.22, 0.42, -0.42, 0.12, -0.12];
          for (const off of offsets) {
            const lx = Math.max(-Lm * 0.40, Math.min(Lm * 0.40, targetLx + off));
            const wx = slotWorld.x + (lx * cos - targetLz * sin);
            const wz = slotWorld.z + (lx * sin + targetLz * cos);
            const occupied = benchItems.some(b => Math.hypot(b.worldOverride.x - wx, b.worldOverride.z - wz) < 0.19);
            if (!occupied) return { x: wx, y: slotWorld.y, z: wz };
          }
          return { x: slotWorld.x + (targetLx * cos - targetLz * sin), y: slotWorld.y, z: slotWorld.z + (targetLx * sin + targetLz * cos) };
        };

        this.workbenches.set(part.id, {
          part,
          simLineKey,
          simLineCode,
          contract: c,
          slotWorld,
          getHandoffSlotWorld,
          busyByOpId: null
        });
      }

      // Universal Container Capacity Registration (trays, cartons, totes, pallets, cage pallets, racks, flow racks, carts & underride tables/benches with cargo)
      if (!isVehicleCapablePart(part, c) && (isContainerCapablePart(part) || (isUnderrideLiftablePart(part) && (Boolean(part.flowLabel) || supportedParentIds.has(part.id))))) {
        const Lm = Math.max(0.25, (part.l || 600) * 0.001);
        const Wm = Math.max(0.25, (part.w || 400) * 0.001);
        const Hm = Math.max(0.12, (part.h || 280) * 0.001);
        const cap = Math.max(1, Math.round(Number(part.capacity) || getDefaultContainerCapacity(part)));
        // KHÔNG xếp chồng vô hạn ra ngoài thùng/khay: hiển thị tối đa 1 lớp nằm gọn trong lòng vật chứa và nhảy số lượng!
        const cols = Math.max(1, Math.min(3, Math.floor((Lm - 0.10) / 0.20)));
        const rows = Math.max(1, Math.min(3, Math.floor((Wm - 0.10) / 0.16)));
        const visualCap = Math.max(1, Math.min(cap, cols * rows));
        const contractSlotY = Number(traits.slots?.[0]?.pos_m?.[1]);
        const isTray = (c.group_id === 1 && !aid.startsWith('CNT_PALLET_')) || ['tote', 'box', 'carton'].includes(part.shape);
        const isFlatPallet = isPalletLikePart(part) && !aid.includes('CAGE') && Hm <= 0.28;
        const isFlatTopSurface = isFlatPallet || (!isTray && !aid.includes('CAGE') && !Number.isNaN(contractSlotY) && contractSlotY >= Hm - 0.015);
        const rawSlotY = (!Number.isNaN(contractSlotY) && contractSlotY > 0.02)
          ? contractSlotY
          : (isTray ? Math.max(0.05, Hm * 0.42) : Hm);
        // Thùng/khay có thành: giữ sản phẩm nằm gọn trong lòng khối; Pallet phẳng / mặt bàn phẳng: đặt ĐÚNG TRÊN MẶT SÀN PALLET (tuyệt đối không chìm xuống gầm!)
        const localItemY = isFlatTopSurface
          ? Math.max(Hm, rawSlotY) + 0.004
          : isTray
            ? Math.max(0.05, Math.min(rawSlotY, Math.max(0.05, Hm - 0.045)))
            : Math.max(0.06, Math.min(rawSlotY, Math.max(0.08, Hm - 0.03)));
        const cx = part.x * 0.001;
        const cz = part.y * 0.001;
        const floorY = (lvElevMm + (part.z || 0)) * 0.001;
        const baseY = floorY + localItemY;
        const theta = degToRad(part.rotDeg || 0);
        const homeRotY = -theta;

        const prevC = prevContainers.get(part.id);
        const explicitKind = part.containerKind || null;
        const isLoaderMch = aid === 'MCH_LOADER_IN_01' || Boolean(traits.auto_input);
        const role = explicitKind === 'jig'
          ? 'jig'
          : explicitKind === 'input'
            ? 'input'
            : explicitKind === 'output'
              ? 'output'
              : explicitKind === 'product'
                ? (isLoaderMch ? 'input' : (prevC?.role && prevC.role !== 'jig' ? prevC.role : 'storage'))
                : (isLoaderMch ? 'input' : (prevC?.role || 'storage'));
        const startsFull = role === 'input' || role === 'jig';
        let storedCount = prevC
          ? (role === 'jig' && prevC.role !== 'jig'
              ? cap
              : startsFull && prevC.storedCount === prevC.capacity
                ? cap
                : Math.min(cap, prevC.storedCount))
          : (startsFull ? cap : 0);

        const movedInDesignC = Boolean(
          prevC && (
            prevC.designX !== part.x ||
            prevC.designY !== part.y ||
            (prevC.designZ || 0) !== (part.z || 0) ||
            prevC.designLv !== (part.levelId || 'lv-1')
          )
        );
        const hasLiveC = this.simTime > 0 && Boolean(prevC) && !movedInDesignC;
        const livePos = (hasLiveC && prevC.curWorldPosM) ? { ...prevC.curWorldPosM } : { x: cx, y: floorY, z: cz };
        const liveRotY = (hasLiveC && prevC.curRotY !== undefined) ? prevC.curRotY : homeRotY;

        const cntObj = {
          part,
          designX: part.x,
          designY: part.y,
          designZ: part.z || 0,
          designLv: part.levelId || 'lv-1',
          simLineKey,
          simLineCode,
          groupId: c.group_id,
          linkedOpId: part.linkedOpId || null,
          homePosM: { x: cx, y: floorY, z: cz },
          homeRotY,
          currentLevelId: hasLiveC ? (prevC.currentLevelId || part.levelId || 'lv-1') : (part.levelId || 'lv-1'),
          curWorldPosM: livePos,
          curRotY: liveRotY,
          localItemY,
          isFlatTopSurface,
          carriedByAgvId: hasLiveC ? (prevC.carriedByAgvId || null) : null,
          carriedByOpId: hasLiveC ? (prevC.carriedByOpId || null) : null,
          movedAway: hasLiveC ? Boolean(prevC.movedAway) : false,
          placedByPacker: hasLiveC ? Boolean(prevC.placedByPacker) : false,
          replenishedByPacker: hasLiveC ? Boolean(prevC.replenishedByPacker) : false,
          unlinkedByPacker: hasLiveC ? Boolean(prevC.unlinkedByPacker) : false,
          parentContainerId: null,
          childContainerIds: [],
          worldCenter: { x: livePos.x, y: livePos.y + localItemY, z: livePos.z },
          capacity: cap,
          visualCap,
          role,
          storedCount,
          fullBatches: prevC?.fullBatches || 0,
          refillBatches: prevC?.refillBatches || 0,
          dwellTimer: 0,
          statusText: prevC?.statusText || 'Sẵn sàng',
          getSlotWorld: null,
          packedItems: (prevC?.packedItems || []).slice(0, Math.min(visualCap, cap))
        };
        cntObj.getSlotWorld = (idx) => {
          // Chỉ rải phẳng 1 lớp gọn bên trong lòng thùng/khay (ly = 0 — tuyệt đối KHÔNG xếp chồng cao vượt thùng!)
          const k = ((idx % visualCap) + visualCap) % visualCap;
          const r = Math.floor(k / cols);
          const col = k % cols;
          const spanX = Math.max(0.0, Math.min(Lm * 0.62, Lm - 0.18));
          const spanZ = Math.max(0.0, Math.min(Wm * 0.60, Wm - 0.16));
          const lx = cols === 1 ? 0 : ((col / (cols - 1)) - 0.5) * spanX;
          const lz = rows === 1 ? 0 : ((r / (rows - 1)) - 0.5) * spanZ;
          const curP = cntObj.curWorldPosM || cntObj.homePosM;
          const ang = -(cntObj.curRotY ?? homeRotY);
          const cA = Math.cos(ang);
          const sA = Math.sin(ang);
          return {
            x: curP.x + (lx * cA - lz * sA),
            y: curP.y + localItemY,
            z: curP.z + (lx * sA + lz * cA)
          };
        };
        this.containers.set(part.id, cntObj);
      }

      // Flexible Inline / Offline machines are classified right after Phase 2 port snapping (so we know if snapped to a conveyor chain).

      if ((part.shape === 'robot' || aid.startsWith('MCH_ROBOT')) && !traits.conveyor_path) {
        this.robots.push({
          part,
          simLineKey,
          simLineCode,
          centerWorld: { x: part.x * 0.001, y: (lvElevMm + (part.z || 0)) * 0.001, z: part.y * 0.001 },
          targetConveyorId: null,
          pickDistM: 0,
          transferTarget: null,
          state: 'IDLE',
          timer: 0,
          heldItemId: null,
          opDone: prevRobots.get(part.id) || 0,
          processedIds: new Set()
        });
      }

      if (traits.locomotion || isVehicleCapablePart(part, c)) {
        const manualRoute = this._buildVehicleRoute(part, lvElevMm);
        const homeLevelId = part.levelId || 'lv-1';
        const homeBaseY = (lvElevMm + (part.z || 0)) * 0.001;
        const homePosM = { x: part.x * 0.001, y: homeBaseY, z: part.y * 0.001 };
        const prevA = prevAgvs.get(part.id);
        const movedInDesignA = Boolean(
          prevA && (
            prevA.designX !== part.x ||
            prevA.designY !== part.y ||
            (prevA.designZ || 0) !== (part.z || 0) ||
            prevA.designLv !== homeLevelId
          )
        );
        const hasLiveA = this.simTime > 0 && Boolean(prevA) && !movedInDesignA;
        const currentLevelId = hasLiveA ? (prevA.currentLevelId || homeLevelId) : homeLevelId;
        const baseY = hasLiveA && Number.isFinite(prevA.baseY)
          ? prevA.baseY
          : ((this._getRealLevelElevMm(currentLevelId) + (part.z || 0)) * 0.001);
        const frontAxis = (part.shape === 'forklift' && !part.assetId) ? '+X' : '+Z';
        const requiresOperator = isOperatorPushedVehicle(part, c);
        this.agvs.push({
          part,
          designX: part.x,
          designY: part.y,
          designZ: part.z || 0,
          designLv: homeLevelId,
          simLineKey,
          simLineCode,
          requiresOperator,
          pusherOpId: (hasLiveA && requiresOperator && prevA.pusherOpId) ? prevA.pusherOpId : null,
          mode: part.vehMode || (manualRoute ? 'manual' : 'auto_flow'),
          speed: Math.max(0.15, Number(part.vehSpeedM_s ?? traits.locomotion?.speed_m_s ?? 1.2)),
          loadTimeSec: Math.max(0.4, Number(part.vehLoadSec ?? traits.locomotion?.load_time_s ?? 2.5)),
          frontAxis,
          homeLevelId,
          currentLevelId,
          baseY,
          homePosM,
          curPosM: hasLiveA && prevA.curPosM ? { ...prevA.curPosM } : { ...homePosM },
          yawRad: hasLiveA && prevA.yawRad !== undefined
            ? prevA.yawRad
            : (-degToRad(part.rotDeg || 0) + (frontAxis === '+X' ? Math.PI * 0.5 : 0)),
          manualRoute,
          activeRoute: hasLiveA ? (prevA.activeRoute || null) : null,
          flowState: hasLiveA ? (prevA.flowState || 'IDLE') : 'IDLE',
          elevRide: hasLiveA ? (prevA.elevRide || null) : null,
          isMovingNow: false,
          mission: hasLiveA ? (prevA.mission || null) : null,
          carryingCargo: hasLiveA ? (prevA.carryingCargo || null) : null,
          currentStepDest: hasLiveA ? (prevA.currentStepDest || null) : null,
          currentTargetLabel: hasLiveA ? (prevA.currentTargetLabel || '') : '',
          statusText: hasLiveA ? (prevA.statusText || 'Chờ lệnh Flow') : 'Chờ lệnh Flow',
          distM: hasLiveA ? (prevA.distM || 0) : 0,
          dir: hasLiveA ? (prevA.dir || 1) : 1,
          waitTimer: hasLiveA ? (prevA.waitTimer ?? 0.2) : 0.2,
          liftAction: hasLiveA ? (prevA.liftAction || 0) : 0,
          yieldTimer: hasLiveA ? (prevA.yieldTimer || 0) : 0,
          trips: hasLiveA ? (prevA.trips || 0) : 0,
          distanceM: hasLiveA ? (prevA.distanceM || 0) : 0,
          busyTimeSec: hasLiveA ? (prevA.busyTimeSec || 0) : 0,
          loadedTimeSec: hasLiveA ? (prevA.loadedTimeSec || 0) : 0
        });
      }

      const wp = getPartWorldPorts(partForGeo);
      if (wp.length) {
        if (lvElevMm) {
          for (let pi = 0; pi < wp.length; pi++) wp[pi].z += lvElevMm;
        }
        portsByPart.set(part.id, wp);
      }
    }

    // 1b. Xây dựng cây cha-con giữa Pallet / Kệ / Xe đẩy (vật mang cấp cha) và các Thùng / Khay đặt lên trên nó
    // LƯU Ý: Thùng Carton tầng 2 xếp chồng lên Thùng tầng 1 KHÔNG phải là "con nằm bên trong" thùng tầng 1 —
    // cả hai thùng đều là con trực tiếp của Pallet / Kệ / Xe đẩy đỡ bên dưới để cả tầng 1 lẫn tầng 2 đều được xếp hàng & cộng tổng vào Pallet!
    const isAggregatingCarrier = (pCnt) => {
      if (!pCnt?.part) return false;
      const p = pCnt.part;
      const pid = String(p.assetId || '');
      if (isPalletLikePart(p)) return true;
      if (isUnderrideLiftablePart(p)) return true;
      if (['rack', 'shelf', 'cart'].includes(p.shape)) return true;
      if (pid.startsWith('STR_') || pid.startsWith('STN_')) return true;
      return false;
    };

    const partsById = new Map(parts.map(p => [p.id, p]));
    for (const [cid, cnt] of this.containers.entries()) {
      const prevC = prevContainers.get(cid);
      let parentCid = null;

      // QUY TẮC CỨNG: Một Pallet không bao giờ được gán làm vật chứa con của một Pallet khác!
      // Mỗi Pallet đặt sát cạnh nhau hay xếp chồng dự phòng luôn là đơn vị độc lập để xe không bao giờ nhấc gộp 2 Pallet trong 1 chuyến.
      if (isPalletLikePart(cnt.part)) {
        cnt.parentContainerId = null;
        continue;
      }

      if (this.simTime > 0 && prevC && (prevC.placedByPacker || prevC.replenishedByPacker || prevC.unlinkedByPacker || prevC.movedAway || prevC.carriedByOpId || prevC.carriedByAgvId)) {
        if (prevC.parentContainerId && this.containers.has(prevC.parentContainerId)) {
          const prevPar = this.containers.get(prevC.parentContainerId);
          if (prevPar && !isPalletLikePart(cnt.part)) {
            parentCid = prevC.parentContainerId;
          }
        }
      } else {
        let curSupId = cnt.part.supportPartId || null;
        let hop = 0;
        while (curSupId && hop < 8) {
          if (curSupId !== cid && this.containers.has(curSupId)) {
            const supCnt = this.containers.get(curSupId);
            // Xuyên qua thùng carton trung gian bên dưới để gắn thẳng vào Pallet / Kệ / Xe đẩy gốc!
            if (isAggregatingCarrier(supCnt)) {
              // Không gắn thùng mới vào Pallet đã bị xe kéo đi chỗ khác, và kiểm tra thùng thực sự nằm gọn trên mặt Pallet đó (chống dính supportPartId sang Pallet sát cạnh)!
              if (Boolean(supCnt.movedAway) === Boolean(cnt.movedAway) && !supCnt.carriedByAgvId && !supCnt.carriedByOpId) {
                const cntXmm = (cnt.curWorldPosM?.x ?? cnt.part.x * 0.001) * 1000;
                const cntYmm = (cnt.curWorldPosM?.z ?? cnt.part.y * 0.001) * 1000;
                const supLive = {
                  ...supCnt.part,
                  x: (supCnt.curWorldPosM?.x ?? supCnt.part.x * 0.001) * 1000,
                  y: (supCnt.curWorldPosM?.z ?? supCnt.part.y * 0.001) * 1000,
                  rotDeg: -((supCnt.curRotY ?? supCnt.homeRotY ?? 0) * 180) / Math.PI
                };
                const locSup = worldToPartLocal2D(supLive, cntXmm, cntYmm);
                if (Math.abs(locSup.lx) <= (supCnt.part.l || 1000) * 0.495 && Math.abs(locSup.lz) <= (supCnt.part.w || 1000) * 0.495) {
                  parentCid = curSupId;
                }
              }
              break;
            }
          }
          curSupId = partsById.get(curSupId)?.supportPartId || null;
          hop += 1;
        }
        if (!parentCid) {
          let bestScore = -Infinity;
          const cntXmm = (cnt.curWorldPosM?.x ?? cnt.part.x * 0.001) * 1000;
          const cntYmm = (cnt.curWorldPosM?.z ?? cnt.part.y * 0.001) * 1000;
          const cntBaseY = cnt.curWorldPosM?.y ?? 0;
          for (const [pid, pCnt] of this.containers.entries()) {
            if (pid === cid) continue;
            if (!isAggregatingCarrier(pCnt)) continue;
            if ((pCnt.part.levelId || 'lv-1') !== (cnt.part.levelId || 'lv-1')) continue;
            if (Boolean(pCnt.movedAway) !== Boolean(cnt.movedAway) || pCnt.carriedByAgvId || pCnt.carriedByOpId) continue;
            const pBaseY = pCnt.curWorldPosM?.y ?? 0;
            const pHeightM = Math.max(0.08, (pCnt.part.h || 150) * 0.001);
            const pTopY = pBaseY + pHeightM;
            const isCage = String(pCnt.part.assetId || '') === 'CNT_PALLET_CAGE_01';
            // Cho phép bắt cả thùng tầng 1 lẫn thùng tầng 2..4 xếp chồng bên trên cùng một Pallet / Kệ
            if (cntBaseY < pBaseY + 0.03) continue;
            if (cntBaseY > pTopY + 1.85) continue;
            if ((pCnt.part.l || 0) < (cnt.part.l || 0) * 0.72 && (pCnt.part.w || 0) < (cnt.part.w || 0) * 0.72) continue;
            const liveParentPart = {
              ...pCnt.part,
              x: (pCnt.curWorldPosM?.x ?? pCnt.part.x * 0.001) * 1000,
              y: (pCnt.curWorldPosM?.z ?? pCnt.part.y * 0.001) * 1000,
              rotDeg: -((pCnt.curRotY ?? pCnt.homeRotY ?? 0) * 180) / Math.PI
            };
            const loc = worldToPartLocal2D(liveParentPart, cntXmm, cntYmm);
            const palL = Math.max(200, pCnt.part.l || 1000);
            const palW = Math.max(200, pCnt.part.w || 1000);
            // Biên nhận chuẩn <= 0.495 lòng mặt Pallet + ưu tiên Pallet có tâm XY gần thùng nhất khi 2 Pallet đặt sát mép nhau!
            if (Math.abs(loc.lx) <= palL * 0.495 && Math.abs(loc.lz) <= palW * 0.495) {
              const effScoreY = isCage ? (pBaseY + 0.15) : pTopY;
              const normDist = Math.hypot(loc.lx / palL, loc.lz / palW);
              const candScore = effScoreY - normDist * 0.025;
              if (candScore > bestScore) {
                bestScore = candScore;
                parentCid = pid;
              }
            }
          }
        }
      }
      if (parentCid && this.containers.has(parentCid)) {
        cnt.parentContainerId = parentCid;
        this.containers.get(parentCid).childContainerIds.push(cid);
      }
    }

    this.vehicleFlow.rebuild(this.store.factory, this.agvs);
    this._buildInitialSpatialGrid(portsByPart);

    const queryNearbyLevelNodes = (lvId, minX, maxX, minZ, maxZ) => {
      const g = this._spatialByLevel.get(lvId || 'lv-1');
      return g ? this._querySpatialCells(g.allNodesCells, minX, maxX, minZ, maxZ) : [];
    };

    // 2a. Auto-orient 180°-reversed inline pass-through machines (MCH_* / legacy inline machines)
    // so if placed backwards between conveyors, products still enter one side, process, and exit the other!
    for (const [idM, nodeM] of this.nodes.entries()) {
      if (!nodeM.isInlineMachine) continue;
      const portsM = portsByPart.get(idM) || [];
      const inM = portsM.find(p => p.kind === 'in' && p.localY >= 0.45);
      const outM = portsM.find(p => p.kind === 'out' && p.localY >= 0.45);
      if (!inM || !outM) continue;

      const lvM = nodeM.part.levelId || 'lv-1';
      const minXM = Math.min(inM.x, outM.x) * 0.001 - 0.55;
      const maxXM = Math.max(inM.x, outM.x) * 0.001 + 0.55;
      const minZM = Math.min(inM.y, outM.y) * 0.001 - 0.55;
      const maxZM = Math.max(inM.y, outM.y) * 0.001 + 0.55;
      const nearNodesM = queryNearbyLevelNodes(lvM, minXM, maxXM, minZM, maxZM);

      let normalScore = 0;
      let reverseScore = 0;
      for (let ni = 0; ni < nearNodesM.length; ni++) {
        const nodeO = nearNodesM[ni];
        const idO = nodeO.part.id;
        if (idO === idM || nodeO.isReturnConveyor) continue;
        for (const op of (portsByPart.get(idO) || [])) {
          if (op.localY < 0.45) continue;
          if (op.kind === 'out') {
            if (Math.hypot(op.x - inM.x, op.y - inM.y) <= 450 && (op.dirX * inM.dirX + op.dirY * inM.dirY) <= -0.50) normalScore += 2;
            if (Math.hypot(op.x - outM.x, op.y - outM.y) <= 450 && (op.dirX * outM.dirX + op.dirY * outM.dirY) <= -0.50) reverseScore += 2;
          } else if (op.kind === 'in') {
            if (Math.hypot(op.x - outM.x, op.y - outM.y) <= 450 && (op.dirX * outM.dirX + op.dirY * outM.dirY) <= -0.50) normalScore += 1;
            if (Math.hypot(op.x - inM.x, op.y - inM.y) <= 450 && (op.dirX * inM.dirX + op.dirY * inM.dirY) <= -0.50) reverseScore += 1;
          }
        }
      }
      if (reverseScore > normalScore) {
        nodeM.worldPts.reverse();
        const recomputed = this._computePathLengths(nodeM.worldPts);
        nodeM.cum = recomputed.cum;
        nodeM.lengthM = recomputed.total;
        inM.kind = 'out';
        inM.type = 'outlet';
        outM.kind = 'in';
        outM.type = 'inlet';
      }
    }

    // 2b. Also auto-orient 180°-rotated JIG_LIFTER_01 upper ports if snapped backwards to an upper belt
    for (const [idL, nodeL] of this.nodes.entries()) {
      if (!nodeL.isLifter) continue;
      const portsL = portsByPart.get(idL) || [];
      const inU = portsL.find(p => p.kind === 'in' && p.localY >= 0.45);
      const outU = portsL.find(p => p.kind === 'out' && p.localY >= 0.45);
      if (!inU || !outU) continue;
      const lvL = nodeL.part.levelId || 'lv-1';
      const minXL = Math.min(inU.x, outU.x) * 0.001 - 0.55;
      const maxXL = Math.max(inU.x, outU.x) * 0.001 + 0.55;
      const minZL = Math.min(inU.y, outU.y) * 0.001 - 0.55;
      const maxZL = Math.max(inU.y, outU.y) * 0.001 + 0.55;
      const nearNodesL = queryNearbyLevelNodes(lvL, minXL, maxXL, minZL, maxZL);
      let normalScore = 0;
      let reverseScore = 0;
      for (let ni = 0; ni < nearNodesL.length; ni++) {
        const nodeO = nearNodesL[ni];
        const idO = nodeO.part.id;
        if (idO === idL || nodeO.isReturnConveyor || nodeO.isLifter) continue;
        for (const op of (portsByPart.get(idO) || [])) {
          if (op.localY < 0.45) continue;
          if (op.kind === 'out') {
            if (Math.hypot(op.x - inU.x, op.y - inU.y) <= 460 && (op.dirX * inU.dirX + op.dirY * inU.dirY) <= -0.50) normalScore += 1;
            if (Math.hypot(op.x - outU.x, op.y - outU.y) <= 460 && (op.dirX * outU.dirX + op.dirY * outU.dirY) <= -0.50) reverseScore += 1;
          } else if (op.kind === 'in') {
            if (Math.hypot(op.x - outU.x, op.y - outU.y) <= 460 && (op.dirX * outU.dirX + op.dirY * outU.dirY) <= -0.50) normalScore += 1;
            if (Math.hypot(op.x - inU.x, op.y - inU.y) <= 460 && (op.dirX * inU.dirX + op.dirY * inU.dirY) <= -0.50) reverseScore += 1;
          }
        }
      }
      if (reverseScore > normalScore) {
        nodeL.worldPts.reverse();
        const recomputed = this._computePathLengths(nodeL.worldPts);
        nodeL.cum = recomputed.cum;
        nodeL.lengthM = recomputed.total;
        const tmpU = nodeL.upperInWorld;
        nodeL.upperInWorld = nodeL.upperOutWorld;
        nodeL.upperOutWorld = tmpU;
        const tmpLow = nodeL.lowerInWorld;
        nodeL.lowerInWorld = nodeL.lowerOutWorld;
        nodeL.lowerOutWorld = tmpLow;
        inU.kind = 'out';
        inU.type = 'outlet';
        outU.kind = 'in';
        outU.type = 'inlet';
      }
    }

    const getDeckTier = (part) => (
      isHorizontalReturnConveyor(part) ||
      (String(part?.assetId || '') === 'CNV_JIG_RETURN_01' && ((part?.z || 0) + (part?.h || 250)) >= 600)
    ) ? 'floor' : (part?.deckPos || (part?.upperDeck ? 'upper' : 'floor'));
    const getNodeTopZMm = (nd, lvElevMm) => {
      const p = nd.part;
      const isCorrupt = nd.isHorizontalReturn && (p.deckPos === 'upper' || p.deckPos === 'lower' || p.upperDeck) && (p.h || 800) <= 220;
      return lvElevMm + (isCorrupt ? 800 : ((p.z || 0) + (p.h || 800)));
    };
    const getNodeTopZSpanMm = (nd, lvElevMm) => {
      const p = nd.part;
      const isCorrupt = nd.isHorizontalReturn && (p.deckPos === 'upper' || p.deckPos === 'lower' || p.upperDeck) && (p.h || 800) <= 220;
      if (isCorrupt) return { minZ: lvElevMm + 800, maxZ: lvElevMm + 800 };
      const sm = getConveyorSlopeMetrics(p);
      const z0 = lvElevMm + (p.z || 0);
      if (sm.isSloped) {
        return { minZ: z0 + Math.min(sm.hStartMm, sm.hEndMm), maxZ: z0 + Math.max(sm.hStartMm, sm.hEndMm) };
      }
      const top = z0 + (p.h || 800);
      return { minZ: top, maxZ: top };
    };
    const nodesTopZOverlapMm = (ndA, ndB, lvElevMm, tolMm = 240) => {
      const sA = getNodeTopZSpanMm(ndA, lvElevMm);
      const sB = getNodeTopZSpanMm(ndB, lvElevMm);
      return !(sA.maxZ + tolMm < sB.minZ || sB.maxZ + tolMm < sA.minZ);
    };

    // 2b2. Horizontal Jig Return & Cross-Transfer Pre-Link Hardening (Wave 37):
    // (a) Inherit 5S simLineKey if snapped physically onto a line whose tight 5S box clipped the cross/return center.
    for (let pass = 0; pass < 3; pass++) {
      let inheritedAny = false;
      for (const hNode of this.nodes.values()) {
        if ((!hNode.isHorizontalReturn && !hNode.isCrossTransfer) || hNode.simLineKey) continue;
        const lvIdH = hNode.part.levelId || 'lv-1';
        const deckH = getDeckTier(hNode.part);
        const lvElevH = this._getRealLevelElevMm(lvIdH);
        const topZH = getNodeTopZMm(hNode, lvElevH);
        const nearH = queryNearbyLevelNodes(
          lvIdH,
          hNode._aabbMinX - 1.6,
          hNode._aabbMaxX + 1.6,
          hNode._aabbMinZ - 1.6,
          hNode._aabbMaxZ + 1.6
        );
        const hp0 = hNode.worldPts[0];
        const hp1 = hNode.worldPts[hNode.worldPts.length - 1];
        let bestDonor = null;
        let bestTouchM = Infinity;
        for (let ni = 0; ni < nearH.length; ni++) {
          const donor = nearH[ni];
          if (donor === hNode || !donor.simLineKey) continue;
          if (donor.isReturnConveyor && !donor.isHorizontalReturn && !donor.isCrossTransfer) continue;
          if ((donor.part.levelId || 'lv-1') !== lvIdH) continue;
          const deckD = getDeckTier(donor.part);
          if ((deckH !== 'floor' || deckD !== 'floor') && deckH !== deckD) continue;
          if (!nodesTopZOverlapMm(donor, hNode, lvElevH, 240)) continue;
          const dp0 = donor.worldPts[0];
          const dp1 = donor.worldPts[donor.worldPts.length - 1];
          const dMin = Math.min(
            this._closestDistOnNodeXZ(donor, hp0.x, hp0.z, 0.0).perpM,
            this._closestDistOnNodeXZ(donor, hp1.x, hp1.z, 0.0).perpM,
            this._closestDistOnNodeXZ(hNode, dp0.x, dp0.z, 0.0).perpM,
            this._closestDistOnNodeXZ(hNode, dp1.x, dp1.z, 0.0).perpM
          );
          const touchLimitM =
            Math.max(donor.part.w || 600, hNode.part.w || 600) * 0.0005 +
            this._getConvSideOverhangM(donor.part) +
            this._getConvSideOverhangM(hNode.part) +
            0.55;
          if (dMin <= touchLimitM && dMin < bestTouchM) {
            bestTouchM = dMin;
            bestDonor = donor;
          }
        }
        if (bestDonor) {
          hNode.simLineKey = bestDonor.simLineKey;
          hNode.simLineCode = bestDonor.simLineCode;
          hNode.streamKey = bestDonor.streamKey || bestDonor.simLineKey;
          inheritedAny = true;
        }
      }
      if (!inheritedAny) break;
    }

    // Helper: detect whether a main conveyor's inlet or outlet is already straight-mated to another non-return node
    const hasStraightMainMate = (nodeM, portKind) => {
      const lvM = nodeM.part.levelId || 'lv-1';
      const lvElevM = this._getRealLevelElevMm(lvM);
      const portsM = portsByPart.get(nodeM.part.id) || [];
      const myP = portsM.find(p => p.kind === portKind && (!nodeM.isLifter || p.localY >= 0.45 || (p.z - lvElevM) >= 450));
      if (!myP) return false;
      const wantKind = portKind === 'out' ? 'in' : 'out';
      const wx = myP.x * 0.001;
      const wz = myP.y * 0.001;
      const cands = queryNearbyLevelNodes(lvM, wx - 0.8, wx + 0.8, wz - 0.8, wz + 0.8);
      for (let i = 0; i < cands.length; i++) {
        const o = cands[i];
        if (o === nodeM || o.isReturnConveyor || o.isCrossTransfer) continue;
        if ((o.simLineKey || '') !== (nodeM.simLineKey || '')) continue;
        const oPorts = portsByPart.get(o.part.id) || [];
        for (const op of oPorts) {
          if (op.kind !== wantKind && op.kind !== 'bi') continue;
          if (Math.hypot(op.x - myP.x, op.y - myP.y) <= 420 && (op.dirX * myP.dirX + op.dirY * myP.dirY) <= -0.50) {
            return true;
          }
        }
      }
      return false;
    };

    // (b) Pre-2c auto-orientation of perpendicular CNV_JIG_XFER_CROSS_01 / CNV_JIG_RETURN_HORIZ_01
    // when placed backwards against a main assembly belt's free exit or free head
    for (const crossNode of this.nodes.values()) {
      if ((!crossNode.isCrossTransfer && !crossNode.isHorizontalReturn) || crossNode.worldPts.length < 2) continue;
      const lvC = crossNode.part.levelId || 'lv-1';
      const deckC = getDeckTier(crossNode.part);
      const lvElevC = this._getRealLevelElevMm(lvC);
      const topZC = getNodeTopZMm(crossNode, lvElevC);
      const pIn = crossNode.worldPts[0];
      const pOut = crossNode.worldPts[crossNode.worldPts.length - 1];
      const cDx = pOut.x - pIn.x;
      const cDz = pOut.z - pIn.z;
      const cLen = Math.hypot(cDx, cDz) || 1;
      const cTx = cDx / cLen;
      const cTz = cDz / cLen;

      const nearC = queryNearbyLevelNodes(
        lvC,
        crossNode._aabbMinX - 1.6,
        crossNode._aabbMaxX + 1.6,
        crossNode._aabbMinZ - 1.6,
        crossNode._aabbMaxZ + 1.6
      );
      let normalScore = 0;
      let reverseScore = 0;
      for (let ni = 0; ni < nearC.length; ni++) {
        const mainN = nearC[ni];
        if (mainN === crossNode || mainN.isReturnConveyor || mainN.isCrossTransfer || mainN.isLifter || mainN.isLoader || mainN.isUnloader) continue;
        if ((mainN.part.levelId || 'lv-1') !== lvC) continue;
        if ((mainN.simLineKey || '') !== (crossNode.simLineKey || '')) continue;
        const deckM = getDeckTier(mainN.part);
        if ((deckC !== 'floor' || deckM !== 'floor') && deckC !== deckM) continue;
        if (!nodesTopZOverlapMm(mainN, crossNode, lvElevC, 240)) continue;

        const projIn = this._closestDistOnNodeXZ(mainN, pIn.x, pIn.z, 0.0);
        const projOut = this._closestDistOnNodeXZ(mainN, pOut.x, pOut.z, 0.0);
        if (Math.abs(cTx * projIn.tx + cTz * projIn.tz) > 0.48) continue;

        const shelfPadM = this._getConvSideOverhangM(mainN.part) + this._getConvSideOverhangM(crossNode.part);
        const touchM = (mainN.part.w || 600) * 0.0005 + shelfPadM + 0.48;
        const endZoneM = Math.min(2.2, Math.max(0.65, mainN.lengthM * 0.5));

        const inTouches = projIn.perpM <= touchM && projIn.perpM + 0.15 < projOut.perpM;
        const outTouches = projOut.perpM <= touchM && projOut.perpM + 0.15 < projIn.perpM;
        if (!inTouches && !outTouches) continue;

        const touchProj = inTouches ? projIn : projOut;
        const dFromHead = touchProj.distAlong;
        const dFromExit = Math.max(0, mainN.lengthM - touchProj.distAlong);
        const exitFree = !hasStraightMainMate(mainN, 'out');
        const headFree = !hasStraightMainMate(mainN, 'in');

        const nearExit = exitFree && dFromExit <= endZoneM && (!headFree || dFromExit <= dFromHead);
        const nearHead = headFree && dFromHead <= endZoneM && (!exitFree || dFromHead < dFromExit);

        if (nearExit) {
          // At main exit: cross conveyor should receive from main (inTouches -> normal) and flow outward!
          if (inTouches) normalScore += 2;
          else if (outTouches) reverseScore += 2;
        } else if (nearHead) {
          // At main head: cross conveyor should deliver into main (outTouches -> normal)!
          if (outTouches) normalScore += 2;
          else if (inTouches) reverseScore += 2;
        }
      }
      if (reverseScore > normalScore) {
        this._reverseNodeFlow(crossNode, portsByPart);
      }
    }

    // (c) Pre-2c auto-orientation of CNV_JIG_RETURN_HORIZ_01 so parallel return belts placed at default rotDeg=0
    // reverse BEFORE Step 2c connects CrossR -> ReturnHoriz -> CrossL into a 4-sided closed loop!
    for (const retNode of this.nodes.values()) {
      if (!retNode.isHorizontalReturn || retNode.isCrossTransfer || retNode.worldPts.length < 2) continue;
      const lvR = retNode.part.levelId || 'lv-1';
      const deckR = getDeckTier(retNode.part);
      const lvElevR = this._getRealLevelElevMm(lvR);
      const topZR = getNodeTopZMm(retNode, lvElevR);
      const rp0 = retNode.worldPts[0];
      const rp1 = retNode.worldPts[retNode.worldPts.length - 1];
      const rDx = rp1.x - rp0.x;
      const rDz = rp1.z - rp0.z;
      const rLen = Math.hypot(rDx, rDz) || 1;
      const rTx = rDx / rLen;
      const rTz = rDz / rLen;

      const portsR = portsByPart.get(retNode.part.id) || [];
      const rInP = portsR.find(p => p.kind === 'in' && p.localY >= 0.45) || portsR.find(p => p.kind === 'in');
      const rOutP = portsR.find(p => p.kind === 'out' && p.localY >= 0.45) || portsR.find(p => p.kind === 'out');

      const nearR = queryNearbyLevelNodes(
        lvR,
        retNode._aabbMinX - 4.8,
        retNode._aabbMaxX + 4.8,
        retNode._aabbMinZ - 4.8,
        retNode._aabbMaxZ + 4.8
      );

      let normalScore = 0;
      let reverseScore = 0;
      let bestMain = null;
      let bestMainDist = Infinity;

      for (let ni = 0; ni < nearR.length; ni++) {
        const cand = nearR[ni];
        if (cand === retNode || (cand.part.levelId || 'lv-1') !== lvR) continue;
        if ((cand.simLineKey || '') !== (retNode.simLineKey || '')) continue;
        const deckO = getDeckTier(cand.part);
        if ((deckR !== 'floor' || deckO !== 'floor') && deckR !== deckO) continue;
        if (!nodesTopZOverlapMm(cand, retNode, lvElevR, 240)) continue;

        if (cand.isLifter) continue;

        // Strong signal 1: already-oriented perpendicular Cross-Transfer touching either end of retNode
        if (cand.isCrossTransfer && cand.worldPts.length >= 2) {
          const cpIn = cand.worldPts[0];
          const cpOut = cand.worldPts[cand.worldPts.length - 1];
          const cDx = cpOut.x - cpIn.x;
          const cDz = cpOut.z - cpIn.z;
          const cLen = Math.hypot(cDx, cDz) || 1;
          if (Math.abs(rTx * (cDx / cLen) + rTz * (cDz / cLen)) <= 0.48) {
            const padM = (retNode.part.w || 600) * 0.0005 + (cand.part.w || 600) * 0.0005 + 0.55;
            const dOutToIn = Math.hypot(cpOut.x - rp0.x, cpOut.z - rp0.z);
            const dOutToOut = Math.hypot(cpOut.x - rp1.x, cpOut.z - rp1.z);
            const dInToOut = Math.hypot(cpIn.x - rp1.x, cpIn.z - rp1.z);
            const dInToIn = Math.hypot(cpIn.x - rp0.x, cpIn.z - rp0.z);
            if (Math.min(dOutToIn, dOutToOut) <= padM + 0.75) {
              if (dOutToIn + 0.15 < dOutToOut) normalScore += 3;
              else if (dOutToOut + 0.15 < dOutToIn) reverseScore += 3;
            }
            if (Math.min(dInToOut, dInToIn) <= padM + 0.75) {
              if (dInToOut + 0.15 < dInToIn) normalScore += 3;
              else if (dInToIn + 0.15 < dInToOut) reverseScore += 3;
            }
          }
          continue;
        }

        if (cand.isReturnConveyor) continue;

        // Preserve explicit straight-mated chain with a non-return conveyor
        if (rInP && rOutP) {
          const cPorts = portsByPart.get(cand.part.id) || [];
          for (const cp of cPorts) {
            if (cand.isLifter && cp.localY < 0.45 && (cp.z - lvElevR) < 450) continue;
            if (cp.kind === 'out' && Math.hypot(cp.x - rInP.x, cp.y - rInP.y) <= 420 && (cp.dirX * rInP.dirX + cp.dirY * rInP.dirY) <= -0.50) {
              normalScore += 4;
            } else if (cp.kind === 'in' && Math.hypot(cp.x - rOutP.x, cp.y - rOutP.y) <= 420 && (cp.dirX * rOutP.dirX + cp.dirY * rOutP.dirY) <= -0.50) {
              normalScore += 4;
            }
          }
        }

        // Track closest parallel non-return assembly conveyor
        if (!cand.isStopper && !cand.processor && cand.worldPts.length >= 2) {
          const u0 = cand.worldPts[0];
          const u1 = cand.worldPts[cand.worldPts.length - 1];
          const uDx = u1.x - u0.x;
          const uDz = u1.z - u0.z;
          const uLen = Math.hypot(uDx, uDz) || 1;
          const uTx = uDx / uLen;
          const uTz = uDz / uLen;
          if (Math.abs(rTx * uTx + rTz * uTz) >= 0.95) {
            const dxM = (retNode.part.x - cand.part.x) * 0.001;
            const dzM = (retNode.part.y - cand.part.y) * 0.001;
            const alongOffsetM = Math.abs(dxM * uTx + dzM * uTz);
            const lateralOffsetM = Math.abs(dxM * (-uTz) + dzM * uTx);
            if (lateralOffsetM <= 4.5 && alongOffsetM <= (retNode.lengthM + cand.lengthM) * 0.55) {
              const d = Math.hypot(dxM, dzM);
              if (d < bestMainDist) {
                bestMainDist = d;
                bestMain = { uTx, uTz };
              }
            }
          }
        }
      }

      if (bestMain) {
        if (bestMain.uTx * rTx + bestMain.uTz * rTz > 0) reverseScore += 2;
        else normalScore += 2;
      }

      if (reverseScore > normalScore) {
        this._reverseNodeFlow(retNode, portsByPart);
      }
    }

    // 2c. Connect UPPER outlet -> inlet (straight <= 420mm, then 90° perpendicular side/corner transfer!)
    // Lưu ý: Băng tải hồi Jig NGANG chuẩn SMT (0.80m) & Băng tải phụ Trên (+11cm) / Dưới (-11cm) nối đúng cùng tầng cao độ!
    for (const [idA, nodeA] of this.nodes.entries()) {
      if (nodeA.isReturnConveyor && !nodeA.isHorizontalReturn) continue;
      const deckA = getDeckTier(nodeA.part);
      const lvIdA = nodeA.part.levelId || 'lv-1';
      const lvElevA = this._getRealLevelElevMm(lvIdA);
      const portsA = portsByPart.get(idA) || [];
      const outlets = portsA.filter(p => (p.kind === 'out' || p.kind === 'bi') && (!nodeA.isLifter || p.localY >= 0.45 || (p.z - lvElevA) >= 450));
      for (const outP of outlets) {
        let bestId = null;
        let bestDist = 420;
        let bestEntryDistM = 0.02;
        const outWX = outP.x * 0.001;
        const outWZ = outP.y * 0.001;
        const nearCands = queryNearbyLevelNodes(lvIdA, outWX - 1.8, outWX + 1.8, outWZ - 1.8, outWZ + 1.8);

        for (let ci = 0; ci < nearCands.length; ci++) {
          const nodeB = nearCands[ci];
          const idB = nodeB.part.id;
          if (idA === idB || (nodeB.isReturnConveyor && !nodeB.isHorizontalReturn)) continue;
          if ((nodeA.simLineKey || '') !== (nodeB.simLineKey || '')) continue;
          const deckB = getDeckTier(nodeB.part);
          if ((deckA !== 'floor' || deckB !== 'floor') && deckA !== deckB) continue;
          const lvElevB = this._getRealLevelElevMm(nodeB.part.levelId || 'lv-1');
          const portsB = portsByPart.get(idB) || [];
          for (const inP of portsB) {
            if (inP.kind === 'out' || (nodeB.isLifter && inP.localY < 0.45 && (inP.z - lvElevB) < 450)) continue;
            const dXY = Math.hypot(inP.x - outP.x, inP.y - outP.y);
            const dZ = Math.abs(inP.z - outP.z);
            const maxDZ = (deckA !== 'floor' || deckB !== 'floor') ? 85 : 240;
            const dot = outP.dirX * inP.dirX + outP.dirY * inP.dirY;
            if (dXY <= bestDist && dZ <= maxDZ && dot <= -0.50) {
              bestDist = dXY;
              bestId = idB;
              bestEntryDistM = 0.02;
            }
          }
        }

        // If no straight port match, check 90° perpendicular transfer onto another conveyor!
        if (!bestId && !nodeA.isLifter) {
          let bestPerpM = Infinity;
          for (let ci = 0; ci < nearCands.length; ci++) {
            const nodeB = nearCands[ci];
            const idB = nodeB.part.id;
            if (idA === idB || (nodeB.isReturnConveyor && !nodeB.isHorizontalReturn) || nodeB.isLifter || nodeB.isLoader || nodeB.isUnloader) continue;
            if ((nodeA.simLineKey || '') !== (nodeB.simLineKey || '')) continue;
            const deckB = getDeckTier(nodeB.part);
            if ((deckA !== 'floor' || deckB !== 'floor') && deckA !== deckB) continue;
            const bAid = nodeB.contract.asset_id || '';
            const bIsConv = bAid.startsWith('CNV_') || nodeB.part.shape === 'conveyor' || nodeB.part.moduleId === 'belt_conveyor_1m';
            if (!bIsConv) continue;
            if ((nodeB.part.levelId || 'lv-1') !== lvIdA) continue;
            const lvElevB = this._getRealLevelElevMm(nodeB.part.levelId || 'lv-1');
            const shelfPadM = this._getConvSideOverhangM(nodeA.part) + this._getConvSideOverhangM(nodeB.part);
            const proj = this._closestDistOnNodeXZ(nodeB, outWX, outWZ, 0.0);
            const bTopZ = Math.abs(nodeB.slopeAngleRad || 0) > 1e-4
              ? this._sampleSpline(nodeB.worldPts, nodeB.cum, proj.distAlong).y * 1000
              : getNodeTopZMm(nodeB, lvElevB);
            const maxDZ90 = (deckA !== 'floor' || deckB !== 'floor') ? 85 : 240;
            if (Math.abs(bTopZ - outP.z) > maxDZ90) continue;

            const maxSideDistM = (nodeB.part.w || 600) * 0.0005 + 0.42 + shelfPadM;

            // Arrangement A: L-corner / T-entry where nodeA's outlet faces straight into nodeB's rail
            let matchedA = false;
            if (proj.perpM <= maxSideDistM) {
              const notAtExitTip = !(nodeB.lengthM >= 0.45 && proj.distAlong > nodeB.lengthM - 0.08);
              const flowDot = Math.abs(outP.dirX * proj.tx + outP.dirY * proj.tz);
              const toCenterX = proj.px - outWX;
              const toCenterZ = proj.pz - outWZ;
              const facingTowardB = !(proj.perpM > 0.08 && (toCenterX * outP.dirX + toCenterZ * outP.dirY) < -0.06);
              if (notAtExitTip && flowDot <= 0.48 && facingTowardB) {
                matchedA = true;
                if (proj.perpM < bestPerpM) {
                  bestPerpM = proj.perpM;
                  bestId = idB;
                  bestEntryDistM = Math.max(0.04, Math.min(nodeB.lengthM - 0.12, proj.distAlong));
                }
              }
            }

            // Arrangement B: Side-T Exit Transfer (perp90_side) onto a perpendicular Horizontal Jig / Cross conveyor
            // snapped flush against nodeA's side rail near nodeA's exit end (outP) and flowing outward!
            let matchedB = false;
            if (!matchedA && (nodeB.isHorizontalReturn || nodeB.isCrossTransfer) && nodeB.worldPts.length >= 2) {
              const bIn = nodeB.worldPts[0];
              const bOut = nodeB.worldPts[nodeB.worldPts.length - 1];
              const bDx = bOut.x - bIn.x;
              const bDz = bOut.z - bIn.z;
              const bLen = Math.hypot(bDx, bDz) || 1;
              const bTx = bDx / bLen;
              const bTz = bDz / bLen;
              if (Math.abs(outP.dirX * bTx + outP.dirY * bTz) <= 0.48) {
                const projInOnA = this._closestDistOnNodeXZ(nodeA, bIn.x, bIn.z, 0.0);
                const maxRailGapM = (nodeA.part.w || 600) * 0.0005 + shelfPadM + 0.42;
                const backTolM = Math.min(2.2, Math.max(0.65, nodeA.lengthM * 0.45));
                const fwdPastOut = (bIn.x - outWX) * outP.dirX + (bIn.z - outWZ) * outP.dirY;
                if (
                  projInOnA.perpM <= maxRailGapM &&
                  projInOnA.distAlong >= nodeA.lengthM - backTolM &&
                  fwdPastOut <= (nodeB.part.w || 600) * 0.0005 + 0.45
                ) {
                  const awayX = bIn.x - projInOnA.px;
                  const awayZ = bIn.z - projInOnA.pz;
                  const awayLen = Math.hypot(awayX, awayZ);
                  const flowsOutward = awayLen <= 0.05 || (bTx * (awayX / awayLen) + bTz * (awayZ / awayLen)) >= 0.50;
                  if (flowsOutward) {
                    matchedB = true;
                    const scoreM = projInOnA.perpM + Math.max(0, nodeA.lengthM - projInOnA.distAlong) * 0.35;
                    if (scoreM < bestPerpM) {
                      bestPerpM = scoreM;
                      bestId = idB;
                      bestEntryDistM = 0.02;
                    }
                  }
                }
              }
            }

            // Arrangement C: Outer L-Corner / T-Bar Return-to-Head Transfer from a perpendicular Horizontal Jig / Cross conveyor
            // delivering Jigs back into nodeB's inlet (head) when nodeA's outlet extends past nodeB's centerline!
            if (!matchedA && !matchedB && (nodeA.isHorizontalReturn || nodeA.isCrossTransfer) && nodeB.worldPts.length >= 2) {
              const bIn = nodeB.worldPts[0];
              const bOut = nodeB.worldPts[nodeB.worldPts.length - 1];
              const bDx = bOut.x - bIn.x;
              const bDz = bOut.z - bIn.z;
              const bLen = Math.hypot(bDx, bDz) || 1;
              const bTx = bDx / bLen;
              const bTz = bDz / bLen;
              if (Math.abs(outP.dirX * bTx + outP.dirY * bTz) <= 0.48) {
                const projBInOnA = this._closestDistOnNodeXZ(nodeA, bIn.x, bIn.z, 0.0);
                const maxRailGapC = (nodeA.part.w || 600) * 0.0005 + shelfPadM + 0.42;
                const dOutToBIn = Math.hypot(bIn.x - outWX, bIn.z - outWZ);
                if (
                  projBInOnA.perpM <= maxRailGapC &&
                  projBInOnA.distAlong >= Math.min(0.20, nodeA.lengthM * 0.25) &&
                  dOutToBIn <= Math.max(0.85, (nodeB.part.w || 600) * 0.0005 + 0.65 + shelfPadM)
                ) {
                  const awayX = bIn.x - projBInOnA.px;
                  const awayZ = bIn.z - projBInOnA.pz;
                  const awayLen = Math.hypot(awayX, awayZ);
                  const flowsAwayFromA = awayLen <= 0.05 || (bTx * (awayX / awayLen) + bTz * (awayZ / awayLen)) >= 0.50;
                  if (flowsAwayFromA) {
                    const scoreM = projBInOnA.perpM + Math.max(0, nodeA.lengthM - projBInOnA.distAlong) * 0.25;
                    if (scoreM < bestPerpM) {
                      bestPerpM = scoreM;
                      bestId = idB;
                      bestEntryDistM = 0.02;
                    }
                  }
                }
              }
            }
          }
        }

        if (bestId) {
          nodeA.outByPortId[outP.id] = bestId;
          nodeA.nextPartId = bestId;
          nodeA.nextEntryDistM = bestEntryDistM;
          const targetNode = this.nodes.get(bestId);
          if (targetNode) targetNode.incomingCount += 1;
          this.edges.set(`${idA}:${outP.id}`, bestId);
        }
      }
    }

    const prevNextIdsByTarget = new Map();
    const nonReturnCountByLevel = new Map();
    for (const [nid, nd] of this.nodes.entries()) {
      if (nd.nextPartId) {
        let arr = prevNextIdsByTarget.get(nd.nextPartId);
        if (!arr) { arr = []; prevNextIdsByTarget.set(nd.nextPartId, arr); }
        arr.push(nid);
      }
      if (!nd.isReturnConveyor) {
        const lv = nd.part.levelId || 'lv-1';
        nonReturnCountByLevel.set(lv, (nonReturnCountByLevel.get(lv) || 0) + 1);
      }
    }
    const benchCountByLevel = new Map();
    for (const wb of this.workbenches.values()) {
      const lv = wb.part.levelId || 'lv-1';
      benchCountByLevel.set(lv, (benchCountByLevel.get(lv) || 0) + 1);
    }

    // 2d. Smart Lifter Mode Inference ('up' at line start vs 'down' at line end)
    for (const nodeL of this.nodes.values()) {
      if (!nodeL.isLifter) continue;
      if (nodeL.incomingCount === 0 && nodeL.nextPartId) {
        nodeL.lifterMode = 'up';
      } else if (nodeL.incomingCount > 0 && !nodeL.nextPartId) {
        nodeL.lifterMode = 'down';
      }
      if (nodeL.lifterState && !nodeL.lifterState.active) {
        nodeL.lifterState.offsetY = nodeL.lifterMode === 'up' ? -0.55 : 0.0;
      }
    }

    // 2e. Pair under-belt Jig Return Conveyors (CNV_JIG_RETURN_01) with Lifters/upper belt,
    // and ONLY auto-pair parallel horizontal SMT returns that are NOT already physically connected in a 90° closed loop!
    for (const retNode of this.nodes.values()) {
      if (!retNode.isReturnConveyor) continue;
      // Băng tải chuyển Jig ngang 90° (CNV_JIG_XFER_CROSS_01) luôn chạy theo đúng hướng vật lý & cổng 90° đã ghép!
      if (retNode.isCrossTransfer) continue;
      // Băng tải hồi Jig dọc SMT đã được nối vật lý (90° hoặc thẳng) -> GIỮ NGUYÊN hướng & tuyệt đối không tự đảo chiều hay nối ảo!
      if (retNode.isHorizontalReturn && (retNode.incomingCount > 0 || retNode.nextPartId)) continue;
      const retLvId = retNode.part.levelId || 'lv-1';
      const retX = retNode.part.x * 0.001;
      const retZ = retNode.part.y * 0.001;
      const nearRetNodes = queryNearbyLevelNodes(
        retLvId,
        Math.min(retNode._aabbMinX, retX) - 6.6,
        Math.max(retNode._aabbMaxX, retX) + 6.6,
        Math.min(retNode._aabbMinZ, retZ) - 6.6,
        Math.max(retNode._aabbMaxZ, retZ) + 6.6
      );
      let bestUpper = null;
      let bestD = 6500;
      for (let ni = 0; ni < nearRetNodes.length; ni++) {
        const cand = nearRetNodes[ni];
        if (cand.isReturnConveyor || cand.isLifter || cand.isStopper || cand.processor) continue;
        if ((cand.part.levelId || 'lv-1') !== retLvId) continue;
        if ((cand.simLineKey || '') !== (retNode.simLineKey || '')) continue;
        const d = Math.hypot(cand.part.x - retNode.part.x, cand.part.y - retNode.part.y);
        if (d < bestD) { bestD = d; bestUpper = cand; }
      }
      retNode.pairedUpperId = bestUpper ? bestUpper.part.id : null;

      // Find nearest 'down' Lifter and 'up' Lifter to either endpoint of retNode
      let nearDownLifter = null, nearDownDist = 0.98, downAtEnd1 = false;
      let nearUpLifter = null, nearUpDist = 0.98, upAtEnd0 = false;
      const p0 = retNode.worldPts[0];
      const p1 = retNode.worldPts[retNode.worldPts.length - 1];

      for (let ni = 0; ni < nearRetNodes.length; ni++) {
        const nodeL = nearRetNodes[ni];
        if (!nodeL.isLifter) continue;
        if ((nodeL.part.levelId || 'lv-1') !== retLvId) continue;
        if ((nodeL.simLineKey || '') !== (retNode.simLineKey || '')) continue;
        const lc = nodeL.centerWorld || { x: nodeL.part.x * 0.001, z: nodeL.part.y * 0.001 };
        const d0 = Math.hypot(lc.x - p0.x, lc.z - p0.z);
        const d1 = Math.hypot(lc.x - p1.x, lc.z - p1.z);
        const minD = Math.min(d0, d1);
        if (nodeL.lifterMode === 'down' && minD <= nearDownDist) {
          nearDownDist = minD;
          nearDownLifter = nodeL;
          downAtEnd1 = d1 < d0;
        } else if (nodeL.lifterMode === 'up' && minD <= nearUpDist) {
          nearUpDist = minD;
          nearUpLifter = nodeL;
          upAtEnd0 = d0 < d1;
        }
      }

      // Auto-orient retNode so p0 (start) is ALWAYS at Down-Lifter / downstream release end
      // and p1 (end) is ALWAYS at Up-Lifter / upstream Input end!
      let shouldReverse = false;
      if (nearDownLifter && downAtEnd1) {
        shouldReverse = true;
      } else if (!nearDownLifter && nearUpLifter && upAtEnd0) {
        shouldReverse = true;
      } else if (!nearDownLifter && !nearUpLifter && bestUpper) {
        const u0 = bestUpper.worldPts[0];
        const u1 = bestUpper.worldPts[bestUpper.worldPts.length - 1];
        const uDx = u1.x - u0.x, uDz = u1.z - u0.z;
        const rDx = p1.x - p0.x, rDz = p1.z - p0.z;
        // Return belt without Lifters should flow opposite to paired upper assembly belt
        if (uDx * rDx + uDz * rDz > 0) shouldReverse = true;
      }

      if (shouldReverse) {
        retNode.worldPts.reverse();
        const recomputed = this._computePathLengths(retNode.worldPts);
        retNode.cum = recomputed.cum;
        retNode.lengthM = recomputed.total;
      }

      const startPt = retNode.worldPts[0];
      const endPt = retNode.worldPts[retNode.worldPts.length - 1];

      if (nearDownLifter) {
        nearDownLifter.lowerNextId = retNode.part.id;
        nearDownLifter.lowerOutWorld = { x: startPt.x, y: startPt.y, z: startPt.z };
        retNode.lowerIncomingCount += 1;
        this.edges.set(`${nearDownLifter.part.id}:out_lower`, retNode.part.id);
      }
      if (nearUpLifter) {
        retNode.lowerNextId = nearUpLifter.part.id;
        retNode.nextPartId = nearUpLifter.part.id;
        nearUpLifter.lowerInWorld = { x: endPt.x, y: endPt.y, z: endPt.z };
        nearUpLifter.lowerIncomingCount += 1;
        this.edges.set(`${retNode.part.id}:out_1`, nearUpLifter.part.id);
      }

      if (bestUpper) {
        const rRot = degToRad(retNode.part.rotDeg || 0);
        const uRot = degToRad(bestUpper.part.rotDeg || 0);
        const dirR = { x: Math.cos(rRot), z: Math.sin(rRot) };
        const dirU = { x: Math.cos(uRot), z: Math.sin(uRot) };
        const parallel = Math.abs(dirR.x * dirU.x + dirR.z * dirU.z) >= 0.96;
        const dxM = (retNode.part.x - bestUpper.part.x) * 0.001;
        const dzM = (retNode.part.y - bestUpper.part.y) * 0.001;
        const alongOffsetM = Math.abs(dxM * dirU.x + dzM * dirU.z);
        const lateralOffsetM = Math.abs(dxM * (-dirU.z) + dzM * dirU.x);
        retNode.jigLateralOffsetM = Math.round(lateralOffsetM * 100) / 100;
        retNode.jigStreamMode = (parallel && lateralOffsetM <= 0.25) ? 'inline' : 'separate';

        // Chỉ ghép vòng song song tự động khi băng hồi dọc đặt song song sát ngay bên cạnh chuyền chính (chưa nối băng chuyển ngang 90°),
        // tránh kéo nhầm các đoạn băng tải Jig đặt tách riêng ở khu khác!
        const axialLimitM = Math.max(retNode.lengthM, bestUpper.lengthM) * 0.45;
        if (
          retNode.isHorizontalReturn &&
          parallel &&
          retNode.incomingCount === 0 &&
          !retNode.nextPartId &&
          lateralOffsetM <= 1.8 &&
          alongOffsetM <= axialLimitM
        ) {
          let chainHead = bestUpper;
          const seenPrev = new Set([chainHead.part.id]);
          while (true) {
            const incomingIds = prevNextIdsByTarget.get(chainHead.part.id) || [];
            let prevNode = null;
            for (let ii = 0; ii < incomingIds.length; ii++) {
              const candP = this.nodes.get(incomingIds[ii]);
              if (candP && !candP.isReturnConveyor && !seenPrev.has(candP.part.id)) {
                prevNode = candP;
                break;
              }
            }
            if (!prevNode) break;
            seenPrev.add(prevNode.part.id);
            chainHead = prevNode;
          }
          let chainTail = bestUpper;
          const seenNext = new Set([chainTail.part.id]);
          while (chainTail.nextPartId && this.nodes.has(chainTail.nextPartId) && !seenNext.has(chainTail.nextPartId)) {
            const nxt = this.nodes.get(chainTail.nextPartId);
            if (!nxt || nxt.isReturnConveyor) break;
            seenNext.add(nxt.part.id);
            chainTail = nxt;
          }
          if (!chainTail.nextPartId && !chainTail.horizReturnEntryId && chainHead.incomingCount === 0) {
            chainTail.horizReturnEntryId = retNode.part.id;
            retNode.horizReturnExitId = chainHead.part.id;
          }
        }
      } else {
        retNode.jigLateralOffsetM = 0;
        retNode.jigStreamMode = 'separate';
      }
    }

    // Helper: checks if a flow node's connected chain attaches to any actual Conveyor / Loader / Unloader / Lifter / Stopper
    // (Prevents two standalone Offline machines parked side-by-side 20cm apart from falsely snapping into "inline" mode!)
    const isNodeAttachedToConveyorLine = (startId) => {
      if (!startId || !this.nodes.has(startId)) return false;
      const visited = new Set();
      const q = [startId];
      while (q.length) {
        const cid = q.shift();
        if (!cid || visited.has(cid)) continue;
        visited.add(cid);
        const nd = this.nodes.get(cid);
        if (!nd) continue;
        if (!nd.isInlineMachine) return true; // Reached a real conveyor, loader, unloader, lifter, or stopper!
        if (nd.nextPartId && !visited.has(nd.nextPartId)) q.push(nd.nextPartId);
        const prevs = prevNextIdsByTarget.get(cid);
        if (prevs) {
          for (let pi = 0; pi < prevs.length; pi++) {
            const oid = prevs[pi];
            if (!visited.has(oid)) q.push(oid);
          }
        }
      }
      return false;
    };

    // 2.5. Classify ALL Flexible Machines into unified Inline vs Offline mode (auto / inline / offline)
    for (const part of parts) {
      if (!this._isPartSimEligible(part)) continue;
      const c = getEffectiveContract(part);
      if (!isFlexibleMachinePart(part, c)) continue;
      const traits = c.traits || {};
      const aid = c.asset_id || String(part.assetId || '');
      const lvIdP = part.levelId || 'lv-1';
      const lvElevMm = this._getRealLevelElevMm(lvIdP);
      const mLineInfo = this.lineIndex.resolvePartLine(part);
      const simLineKey = mLineInfo?.lineKey || '';
      const simLineCode = mLineInfo?.lineCode || '';
      const mStreamInfo = this.streamIndex ? this.streamIndex.resolvePartStream(part) : null;
      const mStreamKey = mStreamInfo?.streamKey || simLineKey;
      const node = this.nodes.get(part.id) || null;

      // Physically inline = connected via snap ports to a real conveyor/loader/unloader/lifter chain
      const isPhysicallyInline = Boolean(node && (node.incomingCount > 0 || node.nextPartId) && isNodeAttachedToConveyorLine(part.id));
      const explicitMchCode = String(part.testCode || part.stationCode || '').trim();
      const explicitMchKey = normalizeLabelKey(explicitMchCode);
      const nonRetOnLv = (nonReturnCountByLevel.get(lvIdP) || 0) - (node && !node.isReturnConveyor ? 1 : 0);
      const hasOtherSourceOnLevel = nonRetOnLv > 0 || (benchCountByLevel.get(lvIdP) || 0) > 0;
      const modePref = String(part.machineMode || 'auto').toLowerCase();
      let effectiveMode = 'offline';
      if (modePref === 'inline') {
        effectiveMode = node ? 'inline' : 'offline';
      } else if (modePref === 'offline') {
        effectiveMode = 'offline';
      } else {
        if (isPhysicallyInline) {
          effectiveMode = 'inline';
        } else if (node && node.isSemiAuto && !explicitMchKey && !hasOtherSourceOnLevel) {
          // Standalone semi-auto machine with no external conveyor/bench feeding it -> runs its own internal belt with linked OP
          effectiveMode = 'inline';
        } else {
          effectiveMode = 'offline';
        }
      }

      part._effectiveMachineMode = effectiveMode;
      const isTestMch = isTestLikeMachinePart(part, c);
      if (node) {
        node.effectiveMachineMode = effectiveMode;
        node.isTestMachine = isTestMch;
      }

      if (effectiveMode === 'inline') {
        this.testStations.delete(part.id);
        if (node && !node.processor) {
          const fallbackCt = Math.max(0.2, Number(part.cycleTimeSec || part.testTimeSec || traits.test_time_s || 2.5));
          node.processor = { cycle_time_s: fallbackCt };
        }
        continue;
      }

      // Offline Machine -> register in offline multi-tending cell pool (testStations) if coded OR linked to an OP
      const linkedOpPart = part.linkedOpId ? parts.find(o => o.id === part.linkedOpId) : null;
      const rawCode = String(part.testCode || part.stationCode || linkedOpPart?.stationCode || '').trim();
      const codeKey = normalizeLabelKey(rawCode);
      if (!codeKey && !part.linkedOpId) continue;

      const slotLocal = traits.slots?.[0]?.pos_m || [0, aid.startsWith('MCH_') ? 0.85 : (part.h || 850) * 0.001, 0];
      const standDist = Math.max(0.75, (part.w || 800) * 0.0005 + 0.45);
      const handlingSec = Math.max(0.2, Number(part.handlingTimeSec ?? traits.test_handling_s ?? 1.2));
      const machineSec = Math.max(
        0.4,
        Number(part.testTimeSec ?? part.cycleTimeSec ?? traits.test_time_s ?? traits.processor?.cycle_time_s ?? 4.5)
      );
      const effPct = Number(part.efficiencyPct ?? 100);
      const failPct = Math.max(0, Math.min(100, Number(part.failRatePct ?? 0) || 0));
      const isGlueDisp = isSemiAutoGlueDispenserPart(part, c);
      const isDualGlue = isGlueDisp && (aid === 'MCH_GLUE_SEMI_DUAL_01' || Number(traits.glue_dispenser?.lanes) === 2);

      const makeStationEntry = (stationId, slotLoc, extraMeta = {}) => {
        const prevEntry = prevTests.get(stationId);
        return {
          stationId,
          part,
          simLineKey,
          simLineCode,
          streamKey: mStreamKey,
          code: rawCode || (linkedOpPart?.name || 'MCH'),
          codeKey,
          linkedOpId: part.linkedOpId || null,
          isTestMachine: isTestMch,
          isGlueDispenser: isGlueDisp,
          effectiveMachineMode: 'offline',
          rawHandlingTimeSec: handlingSec,
          rawTestTimeSec: machineSec,
          handlingTimeSec: this._applyEfficiency(handlingSec, effPct),
          testTimeSec: this._applyEfficiency(machineSec, effPct),
          efficiencyPct: effPct,
          failRatePct: failPct,
          failCount: prevEntry?.failCount || 0,
          busyTimeSec: prevEntry?.busyTimeSec || 0,
          starvedTimeSec: prevEntry?.starvedTimeSec || 0,
          blockedTimeSec: prevEntry?.blockedTimeSec || 0,
          downTimeSec: prevEntry?.downTimeSec || 0,
          downCount: prevEntry?.downCount || 0,
          activeTimeSec: prevEntry?.activeTimeSec || 0,
          isDown: Boolean(prevEntry?.isDown),
          downRemainSec: prevEntry?.downRemainSec || 0,
          opClockSec: prevEntry?.opClockSec || 0,
          nextFailOpClockSec: prevEntry?.nextFailOpClockSec ?? null,
          statusNote: prevEntry?.statusNote || '',
          centerWorld: { x: part.x * 0.001, y: (lvElevMm + (part.z || 0)) * 0.001, z: part.y * 0.001 },
          slotLocal: slotLoc,
          slotWorld: this._toWorldPoint(part, slotLoc, lvElevMm),
          slotInwardWorld: this._toWorldPoint(part, [slotLoc[0], slotLoc[1], slotLoc[2] - 0.16], lvElevMm),
          standFront: this._toWorldPoint(part, [slotLoc[0] * 0.45, 0, standDist], lvElevMm),
          standBack: this._toWorldPoint(part, [slotLoc[0] * 0.45, 0, -standDist], lvElevMm),
          state: 'IDLE',
          testTimer: 0,
          testingStartedAt: 0,
          nozzleActive: false,
          itemId: null,
          claimedByOpId: null,
          pendingOutputStage: null,
          testedCount: prevEntry?.testedCount || 0,
          ...extraMeta
        };
      };

      if (isDualGlue) {
        const slotL = traits.slots?.[0]?.pos_m || [-0.215, 0.855, 0.14];
        const slotR = traits.slots?.[1]?.pos_m || [ 0.215, 0.855, 0.14];
        this.testStations.set(part.id, makeStationEntry(part.id, slotL, {
          sharedHeadGroupId: part.id,
          laneIndex: 0,
          laneNodeKey: 'lane_y1',
          nozzleX: -0.215,
          isSecondaryBay: false
        }));
        const lane2Id = `${part.id}::lane2`;
        this.testStations.set(lane2Id, makeStationEntry(lane2Id, slotR, {
          sharedHeadGroupId: part.id,
          laneIndex: 1,
          laneNodeKey: 'lane_y2',
          nozzleX: 0.215,
          isSecondaryBay: true
        }));
      } else {
        this.testStations.set(part.id, makeStationEntry(part.id, slotLocal, {
          laneIndex: 0,
          laneNodeKey: isGlueDisp ? 'lane_y_center' : null,
          nozzleX: 0.0,
          isSecondaryBay: false
        }));
      }
    }

    // 3. Index Operators (OPR_*) using OP Facing Priority (+Z local front) & Exclusive Linked Containers (linkedOpId)
    const partById = new Map();
    const chairsByLevel = new Map();
    const packerScopes = new Set();
    for (let pi = 0; pi < parts.length; pi++) {
      const p = parts[pi];
      if (!p) continue;
      partById.set(p.id, p);
      if (isChairPart(p)) {
        const clv = p.levelId || 'lv-1';
        let arr = chairsByLevel.get(clv);
        if (!arr) { arr = []; chairsByLevel.set(clv, arr); }
        arr.push(p);
      }
      if (p.opRole === 'packing' && this._isPartSimEligible(p)) {
        const plv = p.levelId || 'lv-1';
        const plk = this.lineIndex.resolvePartLine(p)?.lineKey || '';
        packerScopes.add(`${plv}|${plk}`);
      }
    }

    const containersByLevel = new Map();
    const linkedContainersByOpId = new Map();
    for (const [cid, cnt] of this.containers.entries()) {
      if (this.nodes.has(cid)) continue;
      const clv = cnt.part.levelId || 'lv-1';
      let lArr = containersByLevel.get(clv);
      if (!lArr) { lArr = []; containersByLevel.set(clv, lArr); }
      lArr.push([cid, cnt]);
      if (cnt.linkedOpId) {
        let oArr = linkedContainersByOpId.get(cnt.linkedOpId);
        if (!oArr) { oArr = []; linkedContainersByOpId.set(cnt.linkedOpId, oArr); }
        oArr.push([cid, cnt]);
      }
    }

    const claimedContainers = new Map(); // containerId -> { opId, role }
    for (const p of parts) {
      if (!this._isPartSimEligible(p)) continue;
      if (p.linkedOpId && this.containers.has(p.id)) {
        const ownerOp = partById.get(p.linkedOpId);
        if (ownerOp && this._isPartSimEligible(ownerOp)) {
          claimedContainers.set(p.id, { opId: ownerOp.id, role: ownerOp.opRole || 'station' });
        }
      }
    }

    for (const part of parts) {
      if (!this._isPartSimEligible(part)) continue;
      if (isCrowdGroupPart(part) || isWaypointPinPart(part)) continue;
      const c = getEffectiveContract(part);
      if (!c.traits?.operator) continue;
      const opCfg = c.traits.operator;
      const reach = Math.max(0.5, Number(opCfg.reach_m || OP_ARM_REACH_M));
      const lvId = part.levelId || 'lv-1';
      const lvElevMm = this._getRealLevelElevMm(lvId);
      const ox = part.x * 0.001;
      const oz = part.y * 0.001;
      const oy = (lvElevMm + (part.z || 0)) * 0.001;
      const opLineInfo = this.lineIndex.resolvePartLine(part);
      const opLineKey = opLineInfo?.lineKey || '';
      const opLineCode = opLineInfo?.lineCode || '';
      const opStreamInfo = this.streamIndex ? this.streamIndex.resolvePartStream(part) : null;
      const opStreamKey = opStreamInfo?.streamKey || opLineKey;
      const opStreamCode = opStreamInfo?.streamCode || '';
      const isOpMultiStream = Boolean(opStreamInfo?.isMultiStream);

      // Local +Z front of OP in world XZ: (-sin(theta), +cos(theta))
      const theta = degToRad(part.rotDeg || 0);
      const faceDir = { x: -Math.sin(theta), z: Math.cos(theta) };
      const scoreTarget = (tx, tz, maxDistM) => {
        const dx = tx - ox;
        const dz = tz - oz;
        const d = Math.hypot(dx, dz);
        if (d > maxDistM) return null;
        const dot = d > 0.02 ? (dx * faceDir.x + dz * faceDir.z) / d : 1.0;
        const weight = dot >= 0.25 ? (1.0 - 0.48 * dot) : dot >= -0.15 ? 1.38 : 2.65;
        return { d, dot, score: d * weight + (dot < -0.15 ? 1.15 : 0) };
      };

      let bestConv = null;
      let bestConvMeta = null;
      let pickDistM = 0;

      const nearOpNodes = queryNearbyLevelNodes(lvId, ox - 6.8, ox + 6.8, oz - 6.8, oz + 6.8);
      for (let ni = 0; ni < nearOpNodes.length; ni++) {
        const node = nearOpNodes[ni];
        const nid = node.part.id;
        if (node.isReturnConveyor || node.isUpperDeck || node.isLifter || node.isStopper || node.isLoader || node.isUnloader) continue;
        if ((node.part.levelId || 'lv-1') !== lvId) continue;
        const aid = node.contract.asset_id || '';
        const isConv = aid.startsWith('CNV_') || node.part.shape === 'conveyor' || node.part.moduleId === 'belt_conveyor_1m';
        if (!isConv) continue;
        const proj = this._closestDistOnNodeXZ(node, ox, oz);
        if (!this._canOpAccessLineTarget(opLineKey, node.simLineKey, proj.px, proj.pz, lvId)) continue;
        if (isOpMultiStream && node.streamKey && node.streamKey !== opStreamKey) continue;
        const meta = scoreTarget(proj.px, proj.pz, 3.6);
        if (meta && (!bestConvMeta || meta.score < bestConvMeta.score)) {
          bestConvMeta = meta;
          bestConv = nid;
          pickDistM = proj.distAlong;
        }
      }

      // Kiểm tra Băng tải đang chọn có lắp "Thái bản thao tác" ở phía mặt OP đứng hay không (Ưu tiên số 1!)
      let thaiBanWorld = null;
      if (bestConv && this.nodes.has(bestConv)) {
        const cNode = this.nodes.get(bestConv);
        const cPart = cNode.part;
        const acc = normalizeAccessories(cPart.accessories, false);
        const locOp = worldToPartLocal2D(cPart, part.x, part.y);
        const opSide = locOp.lz < 0 ? 'left' : 'right';
        const sideSign = opSide === 'left' ? -1 : 1;
        const hasShelfOnSide = Boolean(acc.shelf?.[opSide]) && !getConveyorSlopeMetrics(cPart).isSloped;
        if (hasShelfOnSide) {
          const outerMm = (cPart.w || 600) * 0.5;
          const troughW = acc.trough?.[opSide] ? Math.min(250, Math.max(60, Number(acc.trough.width) || 100)) : 0;
          const shelfW = Math.min(600, Math.max(150, Number(acc.shelf.width) || 300));
          const centerLzMm = sideSign * (outerMm + 35 + (troughW > 0 ? troughW + 12 : 0) + shelfW * 0.5);
          const halfSpanMm = Math.max(100, (cNode.lengthM * 1000) * 0.5);
          const alongLxMm = Math.max(-halfSpanMm + 120, Math.min(halfSpanMm - 120, (pickDistM - cNode.lengthM * 0.5) * 1000));
          const w2d = partLocalToWorld2D(cPart, alongLxMm, centerLzMm);
          const beltSample = this._sampleSpline(cNode.worldPts, cNode.cum, pickDistM);
          thaiBanWorld = {
            x: w2d.x * 0.001,
            y: beltSample.y - 0.025,
            z: w2d.y * 0.001
          };
        }
      }

      let bestBench = null;
      let bestBenchMeta = null;
      const lvGridOp = this._spatialByLevel.get(lvId);
      const nearOpBenches = lvGridOp ? this._querySpatialCells(lvGridOp.benchCells, ox - 4.2, ox + 4.2, oz - 4.2, oz + 4.2) : [];
      for (let bi = 0; bi < nearOpBenches.length; bi++) {
        const wb = nearOpBenches[bi];
        const bid = wb.part.id;
        if ((wb.part.levelId || 'lv-1') !== lvId) continue;
        if (wb.part.linkedOpId && wb.part.linkedOpId !== part.id) continue;
        if (!this._canOpAccessLineTarget(opLineKey, wb.simLineKey, wb.slotWorld.x, wb.slotWorld.z, lvId)) continue;
        const meta = scoreTarget(wb.slotWorld.x, wb.slotWorld.z, 3.8);
        if (!meta) continue;
        // Không bao giờ cho OP chạy ngược ra sau lưng nếu trước mặt đã có băng tải / thái bản!
        if (bestConvMeta && bestConvMeta.dot >= 0.15 && meta.dot < -0.20) continue;
        if (!bestBenchMeta || meta.score < bestBenchMeta.score) {
          bestBenchMeta = meta;
          bestBench = bid;
        }
      }
      // Ngược lại: nếu trước mặt là Bàn thao tác (dot >= 0.25) mà băng tải nằm hẳn phía sau lưng xa, không bắt băng tải sau lưng
      if (bestBenchMeta && bestBenchMeta.dot >= 0.25 && bestConvMeta && bestConvMeta.dot < -0.35 && bestConvMeta.d > 1.8) {
        bestConv = null;
        bestConvMeta = null;
        thaiBanWorld = null;
      }

      // Thứ tự ưu tiên thao tác bắt buộc: 1. Thái bản thao tác (thai_ban) > 2. Bàn thao tác (bench) > 3. Băng tải (conveyor)
      // Tuyệt đối không bao giờ chọn ghế, bàn phụ 2 tầng hay khay liệu làm chỗ thao tác!
      const convForwardOk = Boolean(bestConv && (!bestConvMeta || bestConvMeta.dot >= -0.25 || !bestBench));
      const benchForwardOk = Boolean(bestBench && (!bestBenchMeta || bestBenchMeta.dot >= -0.25 || !bestConv));
      let primaryWorkspace = 'conveyor';
      if (thaiBanWorld && convForwardOk) {
        primaryWorkspace = 'thai_ban';
      } else if (bestBench && benchForwardOk) {
        primaryWorkspace = 'bench';
      } else if (bestConv) {
        primaryWorkspace = 'conveyor';
      } else if (bestBench) {
        primaryWorkspace = 'bench';
      }

      const role = part.opRole || opCfg.role || 'station';
      const hasPackingOpOnLevel = packerScopes.has(`${lvId}|${opLineKey}`);
      const lineRouting = this._getRoutingForLine(opStreamKey);
      const opInitialStage = String(lineRouting?.initialLabel || this.initialStage || 'A0').trim() || 'A0';
      const rawCode = role === 'output'
        ? (normalizeLabelKey(part.stationCode) === 'NG' ? 'NG' : 'OUT')
        : String(part.stationCode || (role === 'test' ? 'T1' : role === 'input' ? 'IN' : role === 'packing' ? 'PACK' : 'A1')).trim();
      const rule = (role !== 'input' && role !== 'packing') ? resolveOpRoutingRule(lineRouting, rawCode, opStreamKey) : null;
      const finalStageKeys = new Set(getFinalRoutingLabels(lineRouting, opStreamKey).map(normalizeLabelKey).filter(Boolean));
      const testCode = role === 'test' ? (rawCode || 'T1') : '';
      const testLabelKeys = new Set(splitLabelList(testCode).map(normalizeLabelKey).filter(Boolean));
      if (role === 'test' && !testLabelKeys.size && testCode) testLabelKeys.add(normalizeLabelKey(testCode));

      // Bind containers: Linked containers (linkedOpId === part.id) ALWAYS win first (ALL of them, sorted by distance!),
      // and unlinked containers are claimed exclusively so OP Input & OP Output NEVER share 1 box!
      const inputContainerIds = [];
      const outputContainerIds = [];
      const jigContainerIds = [];

      const linkedList = [];
      const myLinkedCnts = linkedContainersByOpId.get(part.id) || [];
      for (let li = 0; li < myLinkedCnts.length; li++) {
        const [cid, cnt] = myLinkedCnts[li];
        if (cnt.unlinkedByPacker || cnt.movedAway) continue;
        // Khóa tuyệt đối: KHÔNG nhận thùng ngoài vạch chuyền hoặc thuộc chuyền khác (chống ném xuyên chuyền)!
        if (!this._canOpAccessLineTarget(opLineKey, cnt.simLineKey, cnt.worldCenter.x, cnt.worldCenter.z, lvId)) continue;
        const d = Math.hypot(cnt.worldCenter.x - ox, cnt.worldCenter.z - oz);
        linkedList.push({ cid, cnt, d });
      }
      linkedList.sort((a, b) => a.d - b.d);

      const hasLinkedNonPalletForOut = role === 'output' && linkedList.some(({ cnt }) => !isPalletLikePart(cnt.part));

      for (const { cid, cnt } of linkedList) {
        if (role === 'packing') {
          // Pallet dự phòng link với OP Pallet Packing luôn giữ trống để OP này mang đi cấp cho OP Output
          if (this.simTime <= 0 && isPalletLikePart(cnt.part)) {
            cnt.storedCount = 0;
            cnt.packedItems = [];
          }
          claimedContainers.set(cid, { opId: part.id, role: 'packing' });
          continue;
        }
        if (cnt.role === 'jig' || cnt.part.containerKind === 'jig') {
          jigContainerIds.push(cid);
          claimedContainers.set(cid, { opId: part.id, role: 'jig' });
        } else if (role === 'output') {
          // Khi có OP Pallet Packing và OP Output đã có thùng Carton, để Pallet trống cho OP Pallet Packing xếp thùng lên!
          if (hasPackingOpOnLevel && hasLinkedNonPalletForOut && isPalletLikePart(cnt.part)) {
            cnt.role = 'output';
            continue;
          }
          outputContainerIds.push(cid);
          claimedContainers.set(cid, { opId: part.id, role: 'output' });
        } else if (role === 'input') {
          inputContainerIds.push(cid);
          claimedContainers.set(cid, { opId: part.id, role: 'input' });
        } else if (cnt.part.containerKind === 'output' || cnt.role === 'output') {
          outputContainerIds.push(cid);
          claimedContainers.set(cid, { opId: part.id, role: 'output' });
        } else {
          inputContainerIds.push(cid);
          claimedContainers.set(cid, { opId: part.id, role });
        }
      }

      // Chỉ OP Input và OP Output mới tự động nhận thùng lẻ chưa link gần đó (OP Trạm A1..An & OP Test chỉ dùng khay khi người dùng chủ động Link riêng!)
      const needUnlinkedMain = role === 'input'
        ? inputContainerIds.length === 0
        : role === 'output'
          ? outputContainerIds.length === 0
          : false;
      const needUnlinkedJig = role === 'input' && Boolean(part.useJig) && jigContainerIds.length === 0;

      if (needUnlinkedMain || needUnlinkedJig) {
        let bestUnlinkedId = null;
        let bestUnlinkedScore = Infinity;
        let bestUnlinkedJigId = null;
        let bestUnlinkedJigScore = Infinity;
        const lvCntEntries = containersByLevel.get(lvId) || [];
        let hasAnyNearbyOutCarton = false;
        if (role === 'output' && hasPackingOpOnLevel) {
          for (let ci = 0; ci < lvCntEntries.length; ci++) {
            const oc = lvCntEntries[ci][1];
            if (
              !isPalletLikePart(oc.part) &&
              !oc.unlinkedByPacker && !oc.placedByPacker && !oc.movedAway && !oc.carriedByAgvId && !oc.carriedByOpId &&
              oc.part.containerKind !== 'input' && oc.role !== 'jig' &&
              (!oc.linkedOpId || oc.linkedOpId === part.id) &&
              Math.hypot(oc.worldCenter.x - ox, oc.worldCenter.z - oz) <= 5.5
            ) {
              hasAnyNearbyOutCarton = true;
              break;
            }
          }
        }

        for (let ci = 0; ci < lvCntEntries.length; ci++) {
          const [cid, cnt] = lvCntEntries[ci];
          if (cnt.unlinkedByPacker || (cnt.placedByPacker && !isPalletLikePart(cnt.part)) || cnt.movedAway || cnt.carriedByAgvId || cnt.carriedByOpId) continue;
          if (!isContainerCapablePart(cnt.part) && !cnt.linkedOpId) continue;
          if (!this._canOpAccessLineTarget(opLineKey, cnt.simLineKey, cnt.worldCenter.x, cnt.worldCenter.z, lvId)) continue;
          if (cnt.linkedOpId && cnt.linkedOpId !== part.id) continue;
          const existingClaim = claimedContainers.get(cid);
          if (existingClaim && existingClaim.opId !== part.id) continue;

          const meta = scoreTarget(cnt.worldCenter.x, cnt.worldCenter.z, 6.5);
          if (!meta) continue;
          if (cnt.role === 'jig' || cnt.part.containerKind === 'jig') {
            if (needUnlinkedJig && meta.score < bestUnlinkedJigScore) {
              bestUnlinkedJigScore = meta.score;
              bestUnlinkedJigId = cid;
            }
            continue;
          }
          if (!needUnlinkedMain) continue;
          if (role === 'input' && cnt.part.containerKind === 'output') continue;
          if (role === 'output' && cnt.part.containerKind === 'input') continue;
          // Chỉ chừa Pallet cho OP Packing khi xung quanh OP Output thực sự có Thùng Carton rỗng để đóng hàng;
          // nếu dây chuyền không dùng Carton lẻ (hoặc đã dùng hết Carton), OP Output được phép xếp trực tiếp lên Pallet!
          if (role === 'output' && hasPackingOpOnLevel && hasAnyNearbyOutCarton && isPalletLikePart(cnt.part)) continue;

          const score = meta.score - (cnt.groupId === 1 ? 0.35 : 0);
          if (meta.d <= 5.5 && score < bestUnlinkedScore) {
            bestUnlinkedScore = score;
            bestUnlinkedId = cid;
          }
        }
        if (bestUnlinkedId) {
          // Nếu thùng gần nhất chưa link đang đặt trên một Pallet (và không có OP Packing riêng),
          // tự nâng liên kết lên Pallet gốc để OP tự động xếp/lấy lần lượt HẾT toàn bộ thùng trên Pallet đó!
          let bindTargetId = bestUnlinkedId;
          const chosenCnt = this.containers.get(bestUnlinkedId);
          if (chosenCnt?.parentContainerId && !(role === 'output' && hasPackingOpOnLevel)) {
            let rootP = chosenCnt;
            let guard = 0;
            while (rootP.parentContainerId && this.containers.has(rootP.parentContainerId) && guard < 6) {
              const up = this.containers.get(rootP.parentContainerId);
              if (up.linkedOpId && up.linkedOpId !== part.id) break;
              const upClaim = claimedContainers.get(up.part.id);
              if (upClaim && upClaim.opId !== part.id) break;
              rootP = up;
              guard += 1;
            }
            if (isPalletLikePart(rootP.part)) bindTargetId = rootP.part.id;
          }
          if (role === 'output') outputContainerIds.push(bindTargetId);
          else inputContainerIds.push(bindTargetId);
          claimedContainers.set(bindTargetId, { opId: part.id, role });
        }
        if (bestUnlinkedJigId) {
          jigContainerIds.push(bestUnlinkedJigId);
          claimedContainers.set(bestUnlinkedJigId, { opId: part.id, role: 'jig' });
        }
      }

      const propagateRoleUpToPallet = (cid, targetRole) => {
        let curId = this.containers.get(cid)?.parentContainerId || null;
        let guard = 0;
        while (curId && guard < 6) {
          const anc = this.containers.get(curId);
          if (!anc) break;
          if (isPalletLikePart(anc.part) && (!anc.part.containerKind || anc.part.containerKind === 'auto' || anc.part.containerKind === 'product')) {
            if (anc.role === 'storage') {
              anc.role = targetRole;
              if (targetRole === 'input' && anc.childContainerIds.length > 0) {
                anc.storedCount = 0;
                anc.packedItems = [];
              }
            }
          }
          curId = anc.parentContainerId || null;
          guard += 1;
        }
      };

      const initInputNode = (cid) => {
        const boundCnt = this.containers.get(cid);
        if (!boundCnt) return;
        const prevC = prevContainers.get(cid);
        boundCnt.role = 'input';
        if (boundCnt.childContainerIds.length > 0) {
          boundCnt.storedCount = 0;
          boundCnt.packedItems = [];
          for (const childId of boundCnt.childContainerIds) initInputNode(childId);
        } else if (!prevC || prevC.role !== 'input') {
          boundCnt.storedCount = boundCnt.capacity;
          boundCnt.packedItems = [];
        }
        propagateRoleUpToPallet(cid, 'input');
      };

      const initOutputNode = (cid) => {
        const outC = this.containers.get(cid);
        if (!outC) return;
        const prevC = prevContainers.get(cid);
        outC.role = 'output';
        if (prevC && prevC.role === 'input') {
          outC.storedCount = 0;
          outC.packedItems = [];
        }
        for (const childId of outC.childContainerIds) initOutputNode(childId);
        propagateRoleUpToPallet(cid, 'output');
      };

      for (const cid of inputContainerIds) {
        const bCnt = this.containers.get(cid);
        if (bCnt && (role === 'input' || (!bestConv && role === 'station' && bCnt.linkedOpId === part.id && bCnt.part.containerKind !== 'output'))) {
          initInputNode(cid);
        }
      }
      for (const cid of outputContainerIds) {
        initOutputNode(cid);
      }

      const bestContainer = (role === 'output' ? outputContainerIds[0] : inputContainerIds[0]) || outputContainerIds[0] || null;
      const bestOutputContainer = outputContainerIds[0] || null;
      const bestJigContainer = jigContainerIds[0] || null;

      // Bind nearest Jig Return Conveyor (CNV_JIG_RETURN_01 hoặc băng tải nằm tầng trên upperDeck) for manual OP Jig Release or separate-stream pick
      let bestReturnNode = null;
      let bestReturnDist = Infinity;
      let returnDropDistM = 0;
      for (let ni = 0; ni < nearOpNodes.length; ni++) {
        const node = nearOpNodes[ni];
        const nid = node.part.id;
        if (!node.isReturnConveyor && !node.isUpperDeck) continue;
        if ((node.part.levelId || 'lv-1') !== lvId) continue;
        const proj = this._closestDistOnNodeXZ(node, ox, oz);
        if (!this._canOpAccessLineTarget(opLineKey, node.simLineKey, proj.px, proj.pz, lvId)) continue;
        if (proj.perpM <= 6.5 && proj.perpM < bestReturnDist) {
          bestReturnDist = proj.perpM;
          bestReturnNode = nid;
          returnDropDistM = proj.distAlong;
        }
      }

      const defaultPlaceDist = bestConv
        ? (role === 'input'
            ? Math.max(0.18, Math.min(this.nodes.get(bestConv).lengthM - 0.30, pickDistM))
            : role === 'test'
              ? Math.max(0.20, Math.min(this.nodes.get(bestConv).lengthM - 0.30, pickDistM + 0.35))
              : Math.min(this.nodes.get(bestConv).lengthM - 0.35, pickDistM + 0.45))
        : 0;

      const prevStats = prevOps.get(part.id) || {};
      const keepPackerLive = this.simTime > 0 && role === 'packing' && Boolean(prevStats.state);

      // Phát hiện ghế ngồi (STN_ESD_STOOL_01 / STN_ESD_CHAIR_01) được gán hoặc đặt ngay dưới chân OP
      const rawSeat = part.seatPartId ? partById.get(part.seatPartId) : null;
      let boundSeatPart = rawSeat && isChairPart(rawSeat) ? rawSeat : null;
      if (!boundSeatPart && part.seated !== false) {
        let bestSeatD = 0.45;
        const lvChairs = chairsByLevel.get(lvId) || [];
        for (let ci = 0; ci < lvChairs.length; ci++) {
          const ch = lvChairs[ci];
          const dChair = Math.hypot(ch.x * 0.001 - ox, ch.y * 0.001 - oz);
          if (dChair <= bestSeatD) {
            bestSeatD = dChair;
            boundSeatPart = ch;
          }
        }
      }
      const seatedByDefault = Boolean(part.seated || boundSeatPart || part.assetId === 'OPR_OPERATOR_SEATED_01');
      const machineLabelKeys = new Set([
        ...Array.from(testLabelKeys || []),
        ...splitLabelList(part.stationCode || '').map(normalizeLabelKey).filter(Boolean)
      ]);
      let hasOfflineMachines = false;
      if (role === 'test' || role === 'station') {
        for (const candTs of this.testStations.values()) {
          const matchesId = Boolean(candTs.linkedOpId && candTs.linkedOpId === part.id);
          const matchesCode = Boolean(candTs.codeKey && machineLabelKeys.has(candTs.codeKey));
          if (!matchesId && !matchesCode) continue;
          if (!this._canOpAccessLineTarget(opLineKey, candTs.simLineKey, candTs.centerWorld.x, candTs.centerWorld.z, lvId)) continue;
          if (isOpMultiStream && candTs.streamKey && candTs.streamKey !== opStreamKey && !matchesId) continue;
          hasOfflineMachines = true;
          break;
        }
      }

      this.operators.push({
        part,
        seatPartId: boundSeatPart ? boundSeatPart.id : null,
        seatedByDefault,
        isSeatedNow: seatedByDefault,
        simLineKey: opLineKey,
        simLineCode: opLineCode,
        streamKey: opStreamKey,
        streamCode: opStreamCode,
        initialStage: opInitialStage,
        finalStageKeys,
        cfg: opCfg,
        faceDir,
        primaryWorkspace,
        thaiBanWorld,
        reachM: reach,
        role,
        rule,
        useJig: Boolean(part.useJig),
        releaseJig: Boolean(part.releaseJig),
        isAutoLifterUnloader: false,
        transferTarget: null,
        nextStageBenchHandoff: false,
        handoffBenchId: null,
        handoffTowardPos: null,
        upstreamOnlyBenchIds: new Set(),
        returnNodeId: bestReturnNode,
        returnDropDistM,
        separateJigConvId: null,
        separateJigPickDistM: 0,
        testCode,
        testLabelKeys,
        machineLabelKeys,
        hasOfflineMachines,
        activeTestStationId: null,
        designX: part.x,
        designY: part.y,
        designZ: part.z || 0,
        designLv: part.levelId || 'lv-1',
        currentLevelId: (
          this.simTime > 0 &&
          prevStats.curPos &&
          prevStats.designX === part.x &&
          prevStats.designY === part.y &&
          (prevStats.designZ || 0) === (part.z || 0) &&
          prevStats.designLv === (part.levelId || 'lv-1')
        ) ? (prevStats.currentLevelId || part.levelId || 'lv-1') : (part.levelId || 'lv-1'),
        _isPushingVehicle: false,
        homePos: { x: ox, y: oy, z: oz },
        curPos: (
          this.simTime > 0 &&
          prevStats.curPos &&
          prevStats.designX === part.x &&
          prevStats.designY === part.y &&
          (prevStats.designZ || 0) === (part.z || 0) &&
          prevStats.designLv === (part.levelId || 'lv-1')
        ) ? { ...prevStats.curPos } : { x: ox, y: oy, z: oz },
        worldPos: { x: ox, y: oy, z: oz },
        faceTarget: keepPackerLive ? (prevStats.faceTarget || null) : null,
        walkGoal: keepPackerLive ? (prevStats.walkGoal || null) : null,
        walkNextState: keepPackerLive ? (prevStats.walkNextState || null) : null,
        walkNextTimer: keepPackerLive ? (prevStats.walkNextTimer || 0) : 0,
        walkFaceTarget: keepPackerLive ? (prevStats.walkFaceTarget || null) : null,
        targetConveyorId: bestConv,
        pickDistM,
        placeDistM: defaultPlaceDist,
        benchId: bestBench,
        containerId: bestContainer,
        outputContainerId: bestOutputContainer,
        jigContainerId: bestJigContainer,
        inputContainerIds,
        outputContainerIds,
        hadInitialOutputContainers: outputContainerIds.length > 0 || Boolean(prevStats.hadInitialOutputContainers),
        usesCartonMode: Boolean(prevStats.usesCartonMode) || outputContainerIds.some(cid => {
          const cObj = this.containers.get(cid);
          return cObj && !isPalletLikePart(cObj.part);
        }),
        jigContainerIds,
        activeInputContainerId: null,
        activeOutputContainerId: null,
        activeJigContainerId: null,
        state: keepPackerLive ? prevStats.state : 'IDLE',
        timer: keepPackerLive ? (prevStats.timer || 0) : 0,
        heldItemId: null,
        heldJigId: null,
        heldCartonId: keepPackerLive && prevStats.heldCartonId && this.containers.has(prevStats.heldCartonId) ? prevStats.heldCartonId : null,
        heldPalletId: keepPackerLive && prevStats.heldPalletId && this.containers.has(prevStats.heldPalletId) ? prevStats.heldPalletId : null,
        targetStationId: keepPackerLive ? (prevStats.targetStationId || null) : null,
        targetPalletId: keepPackerLive ? (prevStats.targetPalletId || null) : null,
        packSlotInfo: keepPackerLive ? (prevStats.packSlotInfo || null) : null,
        pickOriginWorld: keepPackerLive ? (prevStats.pickOriginWorld || null) : null,
        pickOriginRotY: keepPackerLive ? prevStats.pickOriginRotY : undefined,
        claimedBeltJigId: null,
        opDone: prevStats.opDone || 0,
        walkTimeSec: prevStats.walkTimeSec || 0,
        pickPlaceTimeSec: prevStats.pickPlaceTimeSec || 0,
        workTimeSec: prevStats.workTimeSec || 0,
        starvedTimeSec: prevStats.starvedTimeSec || 0,
        blockedTimeSec: prevStats.blockedTimeSec || 0,
        downTimeSec: prevStats.downTimeSec || 0,
        activeTimeSec: prevStats.activeTimeSec || 0,
        processedIds: new Set()
      });
    }

    // 3a-pack. Nhận diện & ghi nhớ Vị trí chỉ định đặt Pallet làm việc cho từng OP Output khi có OP Pallet Packing!
    const packerOps = this.operators.filter(o => o.role === 'packing');
    if (this.simTime <= 0) {
      this.palletStations = [];
    } else {
      const validOutIds = new Set(this.operators.filter(o => o.role === 'output').map(o => o.part.id));
      this.palletStations = this.palletStations.filter(st => !st.outOpId || validOutIds.has(st.outOpId));
    }
    if (packerOps.length > 0) {
      const packerIds = new Set(packerOps.map(o => o.part.id));
      const usedInitPalletIds = new Set(this.palletStations.map(s => s.initialPalletId).filter(Boolean));
      const outOps = this.operators.filter(o => o.role === 'output');

      for (const outOp of outOps) {
        if (this.palletStations.some(s => s.outOpId === outOp.part.id)) continue;
        const lvId = outOp.part.levelId || 'lv-1';
        const outLineKey = outOp.simLineKey || '';
        const outStreamKey = outOp.streamKey || outLineKey;
        const hasPackerSameScope = packerOps.some(pk =>
          (pk.part.levelId || 'lv-1') === lvId &&
          (pk.streamKey || pk.simLineKey || '') === outStreamKey
        );
        if (!hasPackerSameScope) continue;

        let bestPal = null;
        let bestScore = Infinity;
        for (const [cid, cnt] of this.containers.entries()) {
          if (!isPalletLikePart(cnt.part)) continue;
          if ((cnt.part.levelId || 'lv-1') !== lvId) continue;
          if (!this._canOpAccessLineTarget(outLineKey, cnt.simLineKey, cnt.homePosM.x, cnt.homePosM.z, lvId)) continue;
          if (cnt.movedAway || usedInitPalletIds.has(cid)) continue;
          if ((cnt.part.z || 0) > 250) continue; // Bỏ qua các pallet đang xếp chồng bên trên đống pallet dự phòng
          if (cnt.linkedOpId && packerIds.has(cnt.linkedOpId)) continue; // Pallet link riêng cho OP Packing là pallet dự phòng!
          const d = Math.hypot(cnt.homePosM.x - outOp.homePos.x, cnt.homePosM.z - outOp.homePos.z);
          if (d > 8.0) continue;
          const linkBonus = cnt.linkedOpId === outOp.part.id ? -3.0 : 0;
          if (d + linkBonus < bestScore) {
            bestScore = d + linkBonus;
            bestPal = cnt;
          }
        }

        if (bestPal) {
          usedInitPalletIds.add(bestPal.part.id);
          bestPal.role = 'output';
          // Đảm bảo OP Output chỉ nhặt thành phẩm bỏ vào thùng Carton, không bỏ thẳng hàng lẻ lên Pallet này
          if (outOp.outputContainerIds.includes(bestPal.part.id) && outOp.outputContainerIds.length > 1) {
            outOp.outputContainerIds = outOp.outputContainerIds.filter(id => id !== bestPal.part.id);
            if (outOp.outputContainerId === bestPal.part.id) outOp.outputContainerId = outOp.outputContainerIds[0] || null;
            if (outOp.containerId === bestPal.part.id) outOp.containerId = outOp.outputContainerIds[0] || null;
          }
          this.palletStations.push({
            id: `pstat-${outOp.part.id}`,
            levelId: lvId,
            simLineKey: outLineKey,
            streamKey: outStreamKey,
            outOpId: outOp.part.id,
            initialPalletId: bestPal.part.id,
            posM: { ...bestPal.homePosM },
            rotY: bestPal.homeRotY,
            flowLabel: String(bestPal.part.flowLabel || bestPal.part.code || 'P1').trim(),
            capacity: bestPal.capacity
          });
        } else {
          // Chưa có Pallet đặt sẵn cạnh OP Output -> tạo vị trí chỉ định sát bên phải OP Output (nằm gọn trong vạch chuyền) để OP Packing bê Pallet dự phòng ra đặt ngay!
          const sideX = -outOp.faceDir.z;
          const sideZ = outOp.faceDir.x;
          const rawSpot = {
            x: outOp.homePos.x + sideX * 1.25 + outOp.faceDir.x * 0.35,
            y: outOp.homePos.y,
            z: outOp.homePos.z + sideZ * 1.25 + outOp.faceDir.z * 0.35
          };
          const clampedSpot = outLineKey && this.lineIndex
            ? this.lineIndex.clampWorldPosToLine(rawSpot, outLineKey, lvId, 0.55)
            : rawSpot;
          this.palletStations.push({
            id: `pstat-${outOp.part.id}`,
            levelId: lvId,
            simLineKey: outLineKey,
            streamKey: outStreamKey,
            outOpId: outOp.part.id,
            initialPalletId: null,
            posM: clampedSpot,
            rotY: 0,
            flowLabel: 'P1',
            capacity: 24
          });
        }
      }
    }

    // 2f. Phân loại & khởi tạo các vòng Bộ Jig tuần hoàn (cho phép NHIỀU loại Jig khác nhau trên các chặng trong cùng 1 chuyền!)
    this._setupAndSeedLineJigLoops();

    // 3b. Auto-detect Robot or Last OP at EVERY Jig-to-Jig / Segment-to-Segment Handoff boundary
    // (Hỗ trợ cả Lifter Down, Vòng hồi Jig ngang SMT, VÀ chuyển tiếp giữa 2 đoạn/2 loại Jig khác nhau trong cùng chuyền!)
    const computeStandPos = (dropConv, distM, refPos) => {
      const p = this._sampleSpline(dropConv.worldPts, dropConv.cum, distM);
      const p1 = this._sampleSpline(dropConv.worldPts, dropConv.cum, Math.max(0, distM - 0.12));
      const p2 = this._sampleSpline(dropConv.worldPts, dropConv.cum, Math.min(dropConv.lengthM, distM + 0.12));
      const tx = p2.x - p1.x;
      const tz = p2.z - p1.z;
      const tLen = Math.hypot(tx, tz) || 1;
      const nx = -tz / tLen;
      const nz = tx / tLen;
      const side = ((refPos.x - p.x) * nx + (refPos.z - p.z) * nz) >= 0 ? 1 : -1;
      return { x: p.x + nx * side * 0.95, y: refPos.y, z: p.z + nz * side * 0.95 };
    };

    const resolveTransferTarget = (srcConvId, srcLineKey, outStage, downLifter, refPos, srcFinalKeys = null, srcStreamKey = '') => {
      const outKey = normalizeLabelKey(outStage);
      const srcNode = this.nodes.get(srcConvId);
      const srcLoopId = srcNode?.lineJigGroupId || null;
      let nextConv = null;
      let dropDistM = 0.40;
      if (outKey) {
        // Ưu tiên OP công đoạn tiếp theo (hoặc OP Output nhận nhãn cuối) đang đứng trên 1 đoạn băng khác cùng chuyền/luồng!
        const nextOp = this.operators.find(o => {
          if (!o.targetConveyorId || o.targetConveyorId === srcConvId) return false;
          if ((o.simLineKey || '') !== (srcLineKey || '')) return false;
          if (srcStreamKey && o.streamKey && o.streamKey !== srcStreamKey) return false;
          const candConv = this.nodes.get(o.targetConveyorId);
          if (!candConv || candConv.isReturnConveyor || candConv.isLifter) return false;
          if (Math.hypot(candConv.worldPts[0].x - refPos.x, candConv.worldPts[0].z - refPos.z) > 7.5 &&
              this._closestDistOnNodeXZ(candConv, refPos.x, refPos.z).perpM > 6.5) {
            return false;
          }
          if (o.rule?.matched && this._matchesRuleInput(o.rule, outStage)) return true;
          if (o.role === 'output' && srcFinalKeys?.has(outKey)) return true;
          return false;
        });
        if (nextOp && this.nodes.has(nextOp.targetConveyorId)) {
          const candConv = this.nodes.get(nextOp.targetConveyorId);
          if ((candConv.simLineKey || '') === (srcLineKey || '')) {
            nextConv = candConv;
            const proj = this._closestDistOnNodeXZ(nextConv, refPos.x, refPos.z);
            dropDistM = nextConv.hasLineJigLoop
              ? Math.max(0.42, Math.min(nextConv.lengthM - 0.35, Math.min(0.65, Math.max(0.42, proj.distAlong))))
              : Math.max(0.25, Math.min(nextConv.lengthM - 0.35, Math.min(0.45, nextOp.pickDistM)));
          }
        }
      }
      if (!nextConv && downLifter?.nextPartId && this.nodes.has(downLifter.nextPartId)) {
        const candConv = this.nodes.get(downLifter.nextPartId);
        if ((candConv.simLineKey || '') === (srcLineKey || '')) {
          nextConv = candConv;
          dropDistM = Math.min(nextConv.lengthM - 0.35, 0.45);
        }
      }
      // Fallback hình học cho băng có vòng Jig khác loại đặt sát tiếp nối (không nối cổng cơ khí)
      if (!nextConv && srcNode && (srcLoopId || downLifter)) {
        const tailPt = srcNode.worldPts[srcNode.worldPts.length - 1];
        let bestD = 3.8;
        for (const cand of this.nodes.values()) {
          if (cand.part.id === srcConvId || cand.isReturnConveyor || cand.isLifter) continue;
          if ((cand.simLineKey || '') !== (srcLineKey || '')) continue;
          if (srcStreamKey && cand.streamKey && cand.streamKey !== srcStreamKey) continue;
          if (srcLoopId && cand.lineJigGroupId === srcLoopId) continue;
          const headPt = cand.worldPts[0];
          const d = Math.hypot(headPt.x - tailPt.x, headPt.z - tailPt.z);
          if (d < bestD) {
            bestD = d;
            nextConv = cand;
            dropDistM = Math.min(cand.lengthM - 0.35, 0.42);
          }
        }
      }
      if (!nextConv) return null;
      return {
        conveyorId: nextConv.part.id,
        dropDistM,
        standPos: computeStandPos(nextConv, dropDistM, refPos)
      };
    };

    for (const convNode of this.nodes.values()) {
      if (convNode.isReturnConveyor || convNode.isLifter) continue;
      const nextNd = convNode.nextPartId ? this.nodes.get(convNode.nextPartId) : null;
      const isDownLifterBoundary = Boolean(nextNd && nextNd.isLifter && nextNd.lifterMode === 'down' && nextNd.lowerNextId);
      const isHorizJigBoundary = Boolean(
        convNode.horizReturnEntryId ||
        (nextNd && (nextNd.isCrossTransfer || nextNd.isReturnConveyor)) ||
        (convNode.hasLineJigLoop && (!nextNd || nextNd.lineJigGroupId !== convNode.lineJigGroupId))
      );
      const isOpenSegmentEnd = !nextNd;
      if (!isDownLifterBoundary && !isHorizJigBoundary && !isOpenSegmentEnd) continue;

      const downLifter = isDownLifterBoundary ? nextNd : null;
      const hasManualReleaser = this.operators.some(o => o.targetConveyorId === convNode.part.id && o.releaseJig);
      if (hasManualReleaser && isDownLifterBoundary) continue;

      let bestRobot = null;
      let bestRobotScore = Infinity;
      for (const rb of this.robots) {
        if ((rb.simLineKey || '') !== (convNode.simLineKey || '')) continue;
        const proj = this._closestDistOnNodeXZ(convNode, rb.centerWorld.x, rb.centerWorld.z);
        if (proj.perpM <= 2.8 && proj.distAlong >= convNode.lengthM * 0.45) {
          const score = convNode.lengthM - proj.distAlong + proj.perpM * 0.2;
          if (score < bestRobotScore) {
            bestRobotScore = score;
            bestRobot = { rb, distAlong: proj.distAlong };
          }
        }
      }
      if (bestRobot && (isDownLifterBoundary || isHorizJigBoundary)) {
        const rbXfer = resolveTransferTarget(convNode.part.id, convNode.simLineKey || '', '', downLifter, bestRobot.rb.centerWorld, null, convNode.streamKey || '');
        if (rbXfer || isDownLifterBoundary) {
          bestRobot.rb.targetConveyorId = convNode.part.id;
          bestRobot.rb.pickDistM = bestRobot.distAlong;
          bestRobot.rb.transferTarget = rbXfer;
          bestRobot.rb.isJigUnloader = Boolean(isDownLifterBoundary);
          bestRobot.rb.downLifterId = downLifter?.part?.id || null;
          continue;
        }
      }

      const convOps = this.operators.filter(
        o => o.targetConveyorId === convNode.part.id && (o.role === 'station' || o.role === 'test')
      );
      if (!convOps.length) continue;
      convOps.sort((a, b) => (b.pickDistM - a.pickDistM));
      const lastOp = convOps[0];
      // Chỉ biến OP cuối chặng thành OP chuyển tiếp nếu thực sự có chặng tiếp theo cùng chuyền/luồng để chuyển sang!
      const xferTarget = resolveTransferTarget(
        convNode.part.id,
        convNode.simLineKey || '',
        lastOp.rule?.outputStage || '',
        downLifter,
        lastOp.homePos,
        lastOp.finalStageKeys,
        lastOp.streamKey || ''
      );
      if (xferTarget) {
        lastOp.isAutoLifterUnloader = true;
        lastOp.transferTarget = xferTarget;
      }
    }

    // 3c. Separate Jig stream binding for OPs
    for (const op of this.operators) {
      if (op.returnNodeId && this.nodes.has(op.returnNodeId)) {
        const rn = this.nodes.get(op.returnNodeId);
        if (rn.jigStreamMode === 'separate') {
          op.separateJigConvId = rn.part.id;
          op.separateJigPickDistM = op.returnDropDistM;
        }
      }
    }

    // 3d. Direction-Aware Shortest-Path Handoff Topology (Áp dụng cho MỌI OP: chọn phương pháp gần nhất hướng về công đoạn tiếp theo!)
    for (const op of this.operators) {
      if (op.role === 'packing' || op.role === 'output') continue;
      const opFinalKeys = op.finalStageKeys?.size ? op.finalStageKeys : new Set([normalizeLabelKey(this.finalStage)]);
      const outStage = op.role === 'input'
        ? (op.initialStage || this.initialStage)
        : (op.rule?.matched ? op.rule.outputStage : '');
      const outKey = normalizeLabelKey(outStage);

      // Identify upstream OPs in the SAME line & stream scope so we NEVER place finished items back onto an upstream-only bench!
      const upOps = this.operators.filter(other => {
        if (other === op || !op.rule?.matched) return false;
        if ((other.simLineKey || '') !== (op.simLineKey || '')) return false;
        if (op.streamKey && other.streamKey && other.streamKey !== op.streamKey) return false;
        const otherOut = other.role === 'input'
          ? (other.initialStage || this.initialStage)
          : (other.rule?.matched ? other.rule.outputStage : '');
        return otherOut && this._matchesRuleInput(op.rule, otherOut);
      });

      const downOps = outKey
        ? this.operators.filter(other => {
            if (other === op) return false;
            if ((other.simLineKey || '') !== (op.simLineKey || '')) return false;
            if (op.streamKey && other.streamKey && other.streamKey !== op.streamKey) return false;
            if (other.rule?.matched && this._matchesRuleInput(other.rule, outStage)) return true;
            if (other.role === 'output' && opFinalKeys.has(outKey)) return true;
            return false;
          })
        : [];

      const downBenchIds = new Set(downOps.map(d => d.benchId).filter(Boolean));
      for (const u of upOps) {
        if (u.benchId && u.benchId !== op.benchId && !downBenchIds.has(u.benchId)) {
          op.upstreamOnlyBenchIds.add(u.benchId);
        }
      }

      const plan = this._resolveSmartProductDropPlan(op, outStage, upOps);
      if (plan?.kind === 'walk_conveyor') {
        op.transferTarget = {
          conveyorId: plan.conveyorId,
          dropDistM: plan.dropDistM,
          standPos: plan.standPos
        };
        op.smartWalkConveyorDrop = true;
        op.nextStageBenchHandoff = false;
      } else if (plan?.kind === 'bench') {
        op.nextStageBenchHandoff = true;
        op.handoffBenchId = plan.benchId;
        op.handoffTowardPos = plan.towardPos;
      }
    }

    // 3e. Phát hiện các vòng băng tải khép kín hoàn toàn (Closed Conveyor Rings) để chống khóa chết cảm biến đầu-đuôi khi đầy phôi
    for (const [startNid, startNd] of this.nodes.entries()) {
      startNd._inClosedConveyorRing = false;
      startNd._closedRingMembers = null;
      if (startNd.isLifter || startNd.isUnloader || !startNd.nextPartId) continue;
      let curId = startNd.nextPartId;
      const chainIds = [startNid];
      const visited = new Set([startNid]);
      let steps = 0;
      while (curId && steps < 64) {
        if (curId === startNid) {
          startNd._inClosedConveyorRing = true;
          startNd._closedRingMembers = chainIds;
          break;
        }
        if (visited.has(curId)) break;
        visited.add(curId);
        const cNd = this.nodes.get(curId);
        if (!cNd || cNd.isLifter || cNd.isUnloader) break;
        chainIds.push(curId);
        curId = cNd.nextPartId;
        steps += 1;
      }
    }

    // 4. Sources (BỎ HOÀN TOÀN cấp tự động vô hạn): CHỈ máy/kệ cấp có sức chứa thực tế (capacity > 0) và còn tồn phôi mới được phép cấp!
    const nodeFeedsLifterLoop = (startId) => {
      let cur = startId;
      const seen = new Set();
      while (cur && !seen.has(cur)) {
        seen.add(cur);
        const nd = this.nodes.get(cur);
        if (!nd) break;
        if (nd.isLifter && (nd.lowerNextId || nd.lifterMode === 'down')) return true;
        cur = nd.nextPartId;
      }
      return false;
    };

    for (const [id, node] of this.nodes.entries()) {
      if (node.isReturnConveyor || node.isLifter || node.isUnloader) continue;
      if (!node.simLineKey) continue; // Ngoài vạch 5S không chạy mô phỏng!
      const srcCnt = this.containers.get(id);
      const hasFiniteCap = Boolean(srcCnt && srcCnt.capacity > 0);
      const isFeederMachine = Boolean(
        node.isLoader ||
        node.contract?.traits?.auto_input ||
        (srcCnt && srcCnt.role === 'input' && (node.part.assetId || '').startsWith('STR_'))
      );
      if (hasFiniteCap && isFeederMachine) {
        const cyc = Math.max(0.35, Number(node.part.inputCycleSec || node.contract?.traits?.auto_input?.cycle_time_s || 2.5));
        node.autoLoopJig = node.part.useJig === undefined && nodeFeedsLifterLoop(id);
        this.sources.push({ partId: id, timer: cyc * 0.75, cycleSec: cyc });
      }
    }

    // Preserve valid flow, bench, and dropped/falling floor items on network rebuild; discard transient OP/lifter mid-air items
    this.items = this.items.filter(it => {
      if (it.location === 'flow') return this.nodes.has(it.nodeId);
      if (it.location === 'bench') return this.workbenches.has(it.benchId);
      if (it.location === 'falling' || it.location === 'dropped_floor') return Boolean(it.worldOverride);
      return false;
    });
    this._reconcileAfterRebuild();
    // Build or refresh Pedestrian Crowd Flow whenever at t=0 or crowd/pin topology (including levelId!) changed
    const crowdSigNow = JSON.stringify({
      crowds: parts.filter(p => isCrowdGroupPart(p)).map(p => [p.id, p.levelId || 'lv-1', p.x, p.y, p.crowdCode, p.crowdCount, p.crowdSpeedM_s, p.crowdGapSec, p.crowdLoop]),
      pins: parts.filter(p => isWaypointPinPart(p)).map(p => [p.id, p.levelId || 'lv-1', p.x, p.y, p.pinCode, p.pinRadiusM, p.pinDwellSec]),
      edges: (this.store.factory?.crowdRouting?.edges || []).map(e => [e.from, e.to])
    });
    if (this.simTime === 0 || !this.crowdFlow.agents.length || crowdSigNow !== this._crowdSig) {
      this._crowdSig = crowdSigNow;
      this.crowdFlow.build(this.activeLineKeys);
    }
    this.syncLivePosesTo3D();
    this._syncVisuals();
  }

  _reconcileAfterRebuild() {
    this._lineActiveCache = null;
    this._opTopoCache = null;
    this._animPartEntries = null;
    this._finalizeBlockingSpatialGrid();
    this._refreshNodeAccCache(true);
    const validOpIds = new Set(this.operators.map(o => o.part.id));
    const validTsIds = new Set(this.testStations.keys());
    const validCntIds = new Set(this.containers.keys());
    const validItemIds = new Set(this.items.map(it => it.id));

    for (const it of this.items) {
      if (it.reservedByOpId && !validOpIds.has(it.reservedByOpId)) it.reservedByOpId = null;
      if (it.onBeltHoldOpId && !validOpIds.has(it.onBeltHoldOpId)) it.onBeltHoldOpId = null;
      if (it.location === 'flow') {
        it.worldOverride = null;
        const nd = this.nodes.get(it.nodeId);
        if (nd) it.distM = Math.max(0, Math.min(nd.lengthM, Number(it.distM) || 0));
      } else if (it.location === 'bench') {
        it.reservedByOpId = null;
      }
    }

    for (const op of this.operators) {
      if (op.activeTestStationId && !validTsIds.has(op.activeTestStationId)) op.activeTestStationId = null;
      if (op.heldItemId && !validItemIds.has(op.heldItemId)) op.heldItemId = null;
      if (op.heldJigId && !validItemIds.has(op.heldJigId)) op.heldJigId = null;
      if (op.claimedBeltJigId && !validItemIds.has(op.claimedBeltJigId)) op.claimedBeltJigId = null;
      if (op.heldCartonId && !validCntIds.has(op.heldCartonId)) {
        op.heldCartonId = null;
        op.state = 'IDLE';
      }
      if (op.heldPalletId && !validCntIds.has(op.heldPalletId)) {
        op.heldPalletId = null;
        op.state = 'IDLE';
      }
      if (op.targetPalletId && !validCntIds.has(op.targetPalletId)) {
        op.targetPalletId = null;
        if (op.role === 'packing' && op.state !== 'IDLE') op.state = 'IDLE';
      }
      if (op.activeOutputContainerId && !validCntIds.has(op.activeOutputContainerId)) op.activeOutputContainerId = null;
      if (op.activeInputContainerId && !validCntIds.has(op.activeInputContainerId)) op.activeInputContainerId = null;
      if (op.activeJigContainerId && !validCntIds.has(op.activeJigContainerId)) op.activeJigContainerId = null;
    }

    for (const ts of this.testStations.values()) {
      if (ts.itemId && !validItemIds.has(ts.itemId)) {
        ts.itemId = null;
        ts.state = 'IDLE';
        ts.claimedByOpId = null;
        ts.testTimer = 0;
      }
      if (ts.claimedByOpId && !validOpIds.has(ts.claimedByOpId)) {
        ts.claimedByOpId = null;
        if (ts.state === 'RESERVED_LOAD' || ts.state === 'RESERVED_UNLOAD') {
          ts.state = ts.itemId ? 'DONE_WAIT_UNLOAD' : 'IDLE';
        }
      }
    }

    for (const cnt of this.containers.values()) {
      if (cnt.carriedByOpId && !validOpIds.has(cnt.carriedByOpId)) {
        cnt.carriedByOpId = null;
      }
    }

    // Bộ loại trừ nền chỉ gồm các băng tải/máy inline thực sự nằm trong blockingCells và bàn thao tác (giữ nguyên máy offline trong pWorld) + chỉ mục ghế ESD theo tầng
    const staticBaseExcl = new Set();
    for (const [nid, nd] of this.nodes.entries()) {
      if (this._isBlockingGroundFlowNode(nd, nd.part?.levelId || 'lv-1')) {
        staticBaseExcl.add(nid);
      }
    }
    for (const wid of this.workbenches.keys()) staticBaseExcl.add(wid);
    this._opStaticExcludeBase = staticBaseExcl;
    const chairsByLv = new Map();
    for (const p of this.store?.factory?.parts || []) {
      if (!p || !isChairPart(p)) continue;
      const cLv = p.levelId || 'lv-1';
      let arr = chairsByLv.get(cLv);
      if (!arr) { arr = []; chairsByLv.set(cLv, arr); }
      arr.push({ id: p.id, x: (p.x || 0) * 0.001, z: (p.y || 0) * 0.001 });
    }
    this._opChairsByLv = chairsByLv;
    this._opWorldTickCache = new Map();

    // Bảo đảm vị trí gốc (homePos / curPos) của toàn bộ OP nằm ngoài vật cản ở trạng thái nghỉ ban đầu
    for (const op of this.operators) {
      const lvId = op.part?.levelId || 'lv-1';
      const pushedHome = this._pushOutAndSlideOpFromObstacles(op.homePos.x, op.homePos.z, op.homePos.x, op.homePos.z, null, null, lvId, 0, op);
      op.homePos.x = pushedHome.x;
      op.homePos.z = pushedHome.z;
      if (this.simTime <= 0) {
        op.curPos.x = pushedHome.x;
        op.curPos.z = pushedHome.z;
      } else {
        const pushedCur = this._pushOutAndSlideOpFromObstacles(op.curPos.x, op.curPos.z, op.curPos.x, op.curPos.z, null, null, lvId, 0, op);
        op.curPos.x = pushedCur.x;
        op.curPos.z = pushedCur.z;
      }
    }

    // Sau khi hoàn tất phát hiện điểm nạp / chuyển tiếp (3b), cấp đúng 1 chiếc Jig đầu tiên tại đoạn băng tải đầu chặng
    this._dispenseHeadLoopJigsIfClear(true);
  }

  _collectLoopConnectedNodes(seedId, reverseLinks = null) {
    const seedNode = this.nodes.get(seedId);
    const seedJigType = seedNode?.part?.accessories?.jigLoop?.enabled ? seedNode.part.accessories.jigLoop.jigType : null;
    const sameJigCompatible = (cand) => {
      if (!cand) return false;
      const cJl = cand.part?.accessories?.jigLoop;
      if (seedJigType && cJl?.enabled && cJl.jigType && cJl.jigType !== seedJigType) return false;
      return true;
    };
    const visited = new Set();
    const queue = [seedId];
    while (queue.length) {
      const curId = queue.shift();
      if (!curId || visited.has(curId) || !this.nodes.has(curId)) continue;
      const nd = this.nodes.get(curId);
      if (curId !== seedId && !sameJigCompatible(nd)) continue;
      visited.add(curId);
      // Chỉ duyệt đúng các cạnh kết nối luồng thực sự (KHÔNG nhảy qua pairedUpperId rời rạc và KHÔNG gộp 2 loại Jig khác nhau!)
      const links = [
        nd.nextPartId,
        nd.lowerNextId,
        nd.horizReturnEntryId,
        nd.horizReturnExitId
      ];
      for (const nxt of links) {
        if (nxt && !visited.has(nxt) && this.nodes.has(nxt) && sameJigCompatible(this.nodes.get(nxt))) queue.push(nxt);
      }
      if (reverseLinks) {
        const incoming = reverseLinks.get(curId);
        if (incoming) {
          for (let ii = 0; ii < incoming.length; ii++) {
            const oid = incoming[ii];
            if (!visited.has(oid) && sameJigCompatible(this.nodes.get(oid))) {
              queue.push(oid);
            }
          }
        }
      } else {
        for (const [oid, other] of this.nodes.entries()) {
          if (visited.has(oid) || !sameJigCompatible(other)) continue;
          if (
            other.nextPartId === curId ||
            other.lowerNextId === curId ||
            other.horizReturnEntryId === curId ||
            other.horizReturnExitId === curId
          ) {
            queue.push(oid);
          }
        }
      }
    }
    return Array.from(visited).map(id => this.nodes.get(id)).filter(Boolean);
  }

  _setupAndSeedLineJigLoops() {
    const reverseFlowLinks = new Map();
    const addRev = (fromId, toId) => {
      if (!toId) return;
      let arr = reverseFlowLinks.get(toId);
      if (!arr) { arr = []; reverseFlowLinks.set(toId, arr); }
      arr.push(fromId);
    };
    for (const [oid, nd] of this.nodes.entries()) {
      nd.hasLineJigLoop = false;
      nd.lineJigType = null;
      nd.lineJigCount = 0;
      nd.lineJigGroupId = null;
      nd.jigBeltPaused = false;
      addRev(oid, nd.nextPartId);
      addRev(oid, nd.lowerNextId);
      addRev(oid, nd.horizReturnEntryId);
      addRev(oid, nd.horizReturnExitId);
    }

    const prevGroups = this.lineJigGroups instanceof Map ? this.lineJigGroups : new Map();
    this.lineJigGroups = new Map();

    const processedNodeIds = new Set();
    let groupSeq = 1;
    const configuredGroups = [];

    for (const nd of this.nodes.values()) {
      const jl = nd.part?.accessories?.jigLoop;
      if (!jl?.enabled || Number(jl.count) <= 0) continue;
      if (!nd.simLineKey) continue; // Chỉ đoạn nằm trong vạch 5S mới khởi tạo Jig mô phỏng!
      if (processedNodeIds.has(nd.part.id)) continue;

      const members = this._collectLoopConnectedNodes(nd.part.id, reverseFlowLinks);
      const groupId = `jloop-${groupSeq++}`;
      const jigType = LINE_JIG_BY_ID[jl.jigType] ? jl.jigType : 'JIG_ASM_TRAY_01';
      const enabledSources = [];
      let totalCount = 0;
      for (const m of members) {
        processedNodeIds.add(m.part.id);
        const mJl = m.part?.accessories?.jigLoop;
        if (mJl?.enabled && Number(mJl.count) > 0) {
          const cVal = Math.max(1, Math.min(60, Math.round(Number(mJl.count))));
          const mType = LINE_JIG_BY_ID[mJl.jigType] ? mJl.jigType : jigType;
          totalCount += cVal;
          enabledSources.push({ node: m, count: cVal, jigType: mType });
        }
      }
      totalCount = Math.max(1, Math.min(60, totalCount || Math.round(Number(jl.count) || 8)));

      for (const m of members) {
        m.hasLineJigLoop = true;
        m.lineJigType = jigType;
        m.lineJigCount = totalCount;
        m.lineJigGroupId = groupId;
        m.virtualLoopHeadId = null;
      }

      // Xác định đúng đoạn băng tải đầu tiên (headNode) của chặng làm việc chính để cấp Jig từng chiếc 1
      const validUpper = (m) => m && !m.isReturnConveyor && !m.isCrossTransfer && !m.isLifter && !m.isStopper && !m.isLoader && !m.isUnloader && m.lengthM >= 0.35;
      const upperMembers = members.filter(validUpper);
      const upperIds = new Set(upperMembers.map(m => m.part.id));
      const pointedInUpper = new Set();
      for (const m of upperMembers) {
        if (m.nextPartId && upperIds.has(m.nextPartId)) pointedInUpper.add(m.nextPartId);
      }
      const enabledUpperSet = new Set(enabledSources.map(es => es.node.part.id));
      const headNode =
        upperMembers.find(m => !pointedInUpper.has(m.part.id) && enabledUpperSet.has(m.part.id)) ||
        upperMembers.find(m => !pointedInUpper.has(m.part.id)) ||
        enabledSources.map(es => es.node).find(validUpper) ||
        upperMembers[0] ||
        enabledSources[0]?.node ||
        members[0];

      // Nếu vòng Jig không lắp băng tải hồi vật lý (Lifter/SMT Return) -> cho phép Jig trống sau khi dỡ cuối chuyền hồi tuần hoàn về đầu chặng
      const hasPhysicalReturn = members.some(m =>
        m.isReturnConveyor || m.isCrossTransfer || m.isLifter || Boolean(m.horizReturnEntryId)
      );
      if (!hasPhysicalReturn && headNode) {
        const memberIds = new Set(members.map(m => m.part.id));
        for (const m of members) {
          if (!m.nextPartId || !memberIds.has(m.nextPartId)) {
            m.virtualLoopHeadId = headNode.part.id;
          }
        }
      }
      configuredGroups.push({ groupId, jigType, count: totalCount, members, enabledSources, headNode });
    }

    if (!configuredGroups.length) return;

    for (const grp of configuredGroups) {
      const existingOfGroup = this.items.filter(
        it => it.loopGroupId === grp.groupId && (it.kind === 'jig' || (it.kind === 'product' && it.onJig))
      );
      if (this.simTime <= 0 && existingOfGroup.length > 0) {
        this.items = this.items.filter(it => it.loopGroupId !== grp.groupId);
      }
      const prevGrp = prevGroups.get(grp.groupId);
      const liveCount = this.simTime > 0 ? existingOfGroup.length : 0;
      const dispensedSoFar = this.simTime > 0
        ? Math.min(grp.count, Math.max(liveCount, prevGrp?.dispensedCount || liveCount))
        : 0;
      this.lineJigGroups.set(grp.groupId, {
        groupId: grp.groupId,
        jigType: grp.jigType,
        totalCount: grp.count,
        dispensedCount: dispensedSoFar,
        headNodeId: grp.headNode?.part?.id || null,
        spawnDistM: null
      });
    }
  }

  _resolveHeadJigSpawnDistM(headNode) {
    if (!headNode) return 0.12;
    const clampD = (d) => Math.max(0.08, Math.min(headNode.lengthM - 0.14, d));
    const hid = headNode.part.id;

    // 1. Ưu tiên vị trí đặt của OP Input trên đoạn băng đầu
    const inOps = this.operators.filter(o => o.role === 'input' && o.targetConveyorId === hid);
    if (inOps.length) {
      inOps.sort((a, b) => (a.placeDistM || 0) - (b.placeDistM || 0));
      return clampD(inOps[0].placeDistM ?? 0.14);
    }
    // 2. Chuyển tiếp từ chặng Jig trước (OP hoặc Robot Unloader thả sang chặng này)
    const xferOp = this.operators.find(o => o.isAutoLifterUnloader && o.transferTarget?.conveyorId === hid);
    if (xferOp && Number.isFinite(xferOp.transferTarget?.dropDistM)) {
      return clampD(xferOp.transferTarget.dropDistM);
    }
    const xferRb = this.robots.find(rb => rb.transferTarget?.conveyorId === hid);
    if (xferRb && Number.isFinite(xferRb.transferTarget?.dropDistM)) {
      return clampD(xferRb.transferTarget.dropDistM);
    }
    // 3. OP công đoạn nạp sản phẩm từ bàn thao tác / thùng đầu vào lên đoạn băng đầu
    const stnLoadOps = this.operators.filter(o =>
      o.role !== 'output' &&
      o.role !== 'packing' &&
      o.targetConveyorId === hid &&
      (Boolean(o.benchId) || (o.inputContainerIds?.length > 0))
    );
    if (stnLoadOps.length) {
      stnLoadOps.sort((a, b) => (a.placeDistM || 0) - (b.placeDistM || 0));
      return clampD(stnLoadOps[0].placeDistM ?? 0.14);
    }
    // 4. Máy cấp phôi tự động (Loader / Source) ở đầu băng
    return clampD(0.10);
  }

  /**
   * Cấp từng chiếc Jig 1 tại đoạn băng tải đầu chặng (`headNode`):
   * - Lúc t = 0 chỉ sinh đúng 1 chiếc Jig đầu tiên nằm chờ sản phẩm.
   * - Chỉ khi chiếc trước đã có sản phẩm đặt lên và chạy rời khỏi vùng nạp (đồng thời chưa có Jig hồi nào chiếm chỗ) mới cấp chiếc kế tiếp cho tới đủ `totalCount`.
   */
  _dispenseHeadLoopJigsIfClear(recomputeSpawnDist = false) {
    if (!this.lineJigGroups || !this.lineJigGroups.size) return;
    const countByGroup = new Map();
    const flowByHead = new Map();
    for (let i = 0; i < this.items.length; i++) {
      const it = this.items[i];
      if (it.loopGroupId && (it.kind === 'jig' || (it.kind === 'product' && it.onJig))) {
        countByGroup.set(it.loopGroupId, (countByGroup.get(it.loopGroupId) || 0) + 1);
      }
      if (it.location === 'flow' && it.nodeId) {
        let arr = flowByHead.get(it.nodeId);
        if (!arr) { arr = []; flowByHead.set(it.nodeId, arr); }
        arr.push(it);
      }
    }
    for (const grp of this.lineJigGroups.values()) {
      if (!grp.headNodeId || !this.nodes.has(grp.headNodeId)) continue;
      const headNode = this.nodes.get(grp.headNodeId);
      if (recomputeSpawnDist || !Number.isFinite(grp.spawnDistM)) {
        grp.spawnDistM = this._resolveHeadJigSpawnDistM(headNode);
      }

      const activeInLoop = countByGroup.get(grp.groupId) || 0;
      if (grp.dispensedCount >= grp.totalCount || activeInLoop >= grp.totalCount) continue;

      const jigSpecLenM = grp.jigType && LINE_JIG_BY_ID[grp.jigType]
        ? ((Number(LINE_JIG_BY_ID[grp.jigType].dimsM?.[0]) || 0) + 0.08)
        : 0.30;
      const minClearGap = Math.max(0.30, jigSpecLenM);
      const spawnD = grp.spawnDistM;

      // Nếu trên đoạn đầu đang có bất kỳ vỏ Jig rỗng nào chờ nạp hoặc có sản phẩm chưa rời khỏi vùng nạp -> KHÔNG sinh đè thêm Jig mới!
      const headArr = flowByHead.get(headNode.part.id) || [];
      let headOccupiedOrWaitingJig = false;
      for (let i = 0; i < headArr.length; i++) {
        const it = headArr[i];
        if ((it.kind === 'jig' && !it.exitingToReturn && it.distM <= spawnD + minClearGap + 0.20) || Math.abs(it.distM - spawnD) < minClearGap) {
          headOccupiedOrWaitingJig = true;
          break;
        }
      }
      if (headOccupiedOrWaitingJig) continue;

      this.items.push({
        id: `jig-loop-${this._itemSeq++}`,
        kind: 'jig',
        jigType: grp.jigType,
        loopGroupId: grp.groupId,
        location: 'flow',
        nodeId: headNode.part.id,
        distM: spawnD,
        stage: 'JIG',
        simLineKey: headNode.simLineKey || '',
        holdRemaining: 0,
        processedOnNode: null,
        waiting: true,
        exitingToReturn: false,
        worldOverride: null
      });
      grp.dispensedCount += 1;
    }
  }

  _findEmptyLoopJigNear(convNode, targetDistM, radiusM = 0.75) {
    if (!convNode) return null;
    let best = null;
    let bestD = Infinity;
    const pool = this._stepItemsIdx ? this._stepItemsIdx.getFlow(convNode.part.id) : this.items;
    for (let i = 0; i < pool.length; i++) {
      const it = pool[i];
      if (it.location !== 'flow' || it.kind !== 'jig' || it.nodeId !== convNode.part.id) continue;
      if (it.reservedByOpId) continue;
      const d = Math.abs(it.distM - targetDistM);
      if (d <= radiusM && d < bestD) {
        bestD = d;
        best = it;
      }
    }
    return best;
  }

  _canFlowReachNode(startNodeId, targetNodeId) {
    if (!startNodeId || !targetNodeId) return false;
    if (startNodeId === targetNodeId) return true;
    const visited = new Set([startNodeId]);
    const queue = [startNodeId];
    let steps = 0;
    while (queue.length && steps < 24) {
      steps++;
      const curId = queue.shift();
      const nd = this.nodes.get(curId);
      if (!nd) continue;
      for (const nxt of [nd.nextPartId, nd.branchNextId, nd.upperNextId, nd.lowerNextId]) {
        if (!nxt || visited.has(nxt)) continue;
        if (nxt === targetNodeId) return true;
        visited.add(nxt);
        queue.push(nxt);
      }
    }
    return false;
  }

  _computeStandPosNearConveyor(dropConv, distM, refPos) {
    const p = this._sampleSpline(dropConv.worldPts, dropConv.cum, distM);
    const p1 = this._sampleSpline(dropConv.worldPts, dropConv.cum, Math.max(0, distM - 0.12));
    const p2 = this._sampleSpline(dropConv.worldPts, dropConv.cum, Math.min(dropConv.lengthM, distM + 0.12));
    const tx = p2.x - p1.x;
    const tz = p2.z - p1.z;
    const tLen = Math.hypot(tx, tz) || 1;
    const nx = -tz / tLen;
    const nz = tx / tLen;
    const side = ((refPos.x - p.x) * nx + (refPos.z - p.z) * nz) >= 0 ? 1 : -1;
    return { x: p.x + nx * side * 0.88, y: refPos.y, z: p.z + nz * side * 0.88 };
  }

  /**
   * Thuật toán thả sản phẩm thông minh hướng về công đoạn tiếp theo bằng phương pháp ngắn nhất:
   * 1) Nếu băng tải hiện tại của OP chạy thẳng tới công đoạn tiếp theo -> đặt lên băng tải hiện tại (0 bước đi)
   * 2) Nếu có đoạn băng tải tiếp theo dẫn tới công đoạn sau trong tầm đi bộ (<= 8m) -> đi tới đặt lên đoạn băng tải tiếp theo
   * 3) Nếu công đoạn sau làm tại bàn (hoặc có bàn trung gian hướng về công đoạn sau, gần hơn) -> đặt lên mép bàn hướng về OP sau
   * Tuyệt đối không đặt ngược về công đoạn trước!
   */
  _resolveSmartProductDropPlan(op, outStage, upOpsOverride = null) {
    if (!op) return null;
    const outKey = normalizeLabelKey(outStage);
    const useCache = upOpsOverride === null;
    const cacheKey = useCache ? `${this._networkBuildId || 0}|${op.part.id}|${outKey}` : '';
    if (useCache && this._smartDropPlanCache?.has(cacheKey)) {
      return this._smartDropPlanCache.get(cacheKey);
    }
    const plan = this._computeSmartProductDropPlanUncached(op, outStage, outKey, upOpsOverride);
    if (useCache) {
      if (!this._smartDropPlanCache) this._smartDropPlanCache = new Map();
      this._smartDropPlanCache.set(cacheKey, plan);
    }
    return plan;
  }

  _computeSmartProductDropPlanUncached(op, outStage, outKey, upOpsOverride = null) {
    const lvId = op.part.levelId || 'lv-1';
    const opLineKey = op.simLineKey || '';
    const opStreamKey = op.streamKey || '';
    const opFinalKeys = op.finalStageKeys?.size ? op.finalStageKeys : new Set([normalizeLabelKey(this.finalStage)]);
    const convNode = op.targetConveyorId ? this.nodes.get(op.targetConveyorId) : null;

    const downOps = outKey
      ? this.operators.filter(other => {
          if (other === op || other.role === 'packing') return false;
          if ((other.part.levelId || 'lv-1') !== lvId) return false;
          if ((other.simLineKey || '') !== opLineKey) return false;
          if (opStreamKey && other.streamKey && other.streamKey !== opStreamKey) return false;
          if (other.rule?.matched && this._matchesRuleInput(other.rule, outStage)) return true;
          if (other.role === 'output' && opFinalKeys.has(outKey)) return true;
          return false;
        })
      : [];

    // 1. Kiểm tra băng tải hiện tại của OP có đưa trực tiếp sản phẩm đến công đoạn kế tiếp hay không
    if (convNode) {
      if (!downOps.length) {
        return { kind: 'conveyor', conveyorId: convNode.part.id, dropDistM: op.placeDistM };
      }
      const curBeltReachesDown = downOps.some(dOp => {
        if (!dOp.targetConveyorId) return false;
        if (dOp.targetConveyorId === convNode.part.id) {
          return (dOp.pickDistM ?? 0) >= (op.pickDistM ?? 0) - 0.55;
        }
        return this._canFlowReachNode(convNode.part.id, dOp.targetConveyorId);
      });
      if (curBeltReachesDown) {
        return { kind: 'conveyor', conveyorId: convNode.part.id, dropDistM: op.placeDistM };
      }
    }

    // 2. Tìm đoạn băng tải kế tiếp dẫn tới công đoạn sau trong tầm đi bộ (<= 8.0m)
    let bestWalkConv = null;
    if (downOps.length) {
      let bestScore = Infinity;
      for (const dOp of downOps) {
        // Xét chính băng tải của OP sau, hoặc bất kỳ băng tải đầu nhánh nào chảy trực tiếp tới OP sau
        const candConvIds = new Set();
        if (dOp.targetConveyorId && dOp.targetConveyorId !== op.targetConveyorId) {
          candConvIds.add(dOp.targetConveyorId);
        }
        for (const [nid, nd] of this.nodes.entries()) {
          if (nid === op.targetConveyorId || nd.isReturnConveyor || nd.isLifter) continue;
          if ((nd.part.levelId || 'lv-1') !== lvId) continue;
          if ((nd.simLineKey || '') !== opLineKey) continue;
          if (opStreamKey && nd.streamKey && nd.streamKey !== opStreamKey) continue;
          if (dOp.targetConveyorId && this._canFlowReachNode(nid, dOp.targetConveyorId)) {
            candConvIds.add(nid);
          }
        }
        for (const cid of candConvIds) {
          const candConv = this.nodes.get(cid);
          if (!candConv || candConv.isReturnConveyor || candConv.isLifter) continue;
          const proj = this._closestDistOnNodeXZ(candConv, op.homePos.x, op.homePos.z);
          let dropD = Math.max(0.22, Math.min(candConv.lengthM - 0.30, proj.distAlong));
          if (dOp.targetConveyorId === cid) {
            // Đảm bảo đặt phía thượng nguồn trước tầm nhặt của OP sau để băng tải chạy tới tay OP sau!
            dropD = Math.max(0.18, Math.min(dropD, Math.max(0.20, (dOp.pickDistM || 0.45) - 0.15)));
          }
          const standPos = this._computeStandPosNearConveyor(candConv, dropD, op.homePos);
          const walkD = Math.hypot(standPos.x - op.homePos.x, standPos.z - op.homePos.z);
          if (walkD > 8.0) continue;
          if (walkD < bestScore) {
            bestScore = walkD;
            bestWalkConv = {
              kind: 'walk_conveyor',
              conveyorId: cid,
              dropDistM: dropD,
              standPos,
              walkDist: walkD,
              towardPos: { ...dOp.homePos }
            };
          }
        }
      }
    }

    // 3. Tìm bàn thao tác trung gian / bàn của OP sau nằm trên hướng tiến về công đoạn kế tiếp
    let bestBenchPlan = null;
    if (downOps.length || !convNode) {
      let bestScore = Infinity;
      const candBenchIds = new Set();
      if (op.benchId && !op.upstreamOnlyBenchIds?.has(op.benchId)) candBenchIds.add(op.benchId);
      for (const dOp of downOps) {
        if (dOp.benchId && !op.upstreamOnlyBenchIds?.has(dOp.benchId)) candBenchIds.add(dOp.benchId);
      }
      for (const [bid, wb] of this.workbenches.entries()) {
        if (op.upstreamOnlyBenchIds?.has(bid)) continue;
        if ((wb.part.levelId || 'lv-1') !== lvId) continue;
        if (!this._canOpAccessLineTarget(opLineKey, wb.simLineKey, wb.slotWorld.x, wb.slotWorld.z, lvId)) continue;
        const dOpW = Math.hypot(wb.slotWorld.x - op.homePos.x, wb.slotWorld.z - op.homePos.z);
        if (dOpW <= 6.5) candBenchIds.add(bid);
      }

      const upOps = upOpsOverride || [];
      for (const bid of candBenchIds) {
        const wb = this.workbenches.get(bid);
        if (!wb) continue;
        const walkD = Math.hypot(wb.slotWorld.x - op.homePos.x, wb.slotWorld.z - op.homePos.z);
        if (walkD > 6.5) continue;
        if (downOps.length) {
          for (const dOp of downOps) {
            const dToNext = Math.hypot(wb.slotWorld.x - dOp.homePos.x, wb.slotWorld.z - dOp.homePos.z);
            const isDownOwnBench = dOp.benchId === bid;
            const score = walkD + dToNext * 0.65 - (isDownOwnBench ? 1.2 : 0);
            if (score < bestScore) {
              bestScore = score;
              bestBenchPlan = {
                kind: 'bench',
                benchId: bid,
                towardPos: { ...dOp.homePos },
                walkDist: walkD,
                downHasConveyor: Boolean(dOp.targetConveyorId)
              };
            }
          }
        } else {
          let towardPos = null;
          if (upOps.length) {
            const uPos = upOps[0].homePos;
            towardPos = {
              x: op.homePos.x + (op.homePos.x - uPos.x),
              y: op.homePos.y,
              z: op.homePos.z + (op.homePos.z - uPos.z)
            };
          }
          if (walkD < bestScore) {
            bestScore = walkD;
            bestBenchPlan = { kind: 'bench', benchId: bid, towardPos, walkDist: walkD, downHasConveyor: false };
          }
        }
      }
    }

    // So sánh phương án gần nhất & đúng công đoạn kế tiếp nhất:
    if (bestWalkConv && bestBenchPlan) {
      // Nếu OP sau làm trên băng tải -> ưu tiên đặt lên đoạn băng tải kế tiếp trừ khi bàn của OP sau sát hơn rõ rệt
      if (bestBenchPlan.downHasConveyor || bestWalkConv.walkDist <= bestBenchPlan.walkDist + 1.4) {
        return bestWalkConv;
      }
      return bestBenchPlan;
    }
    if (bestWalkConv) return bestWalkConv;
    if (bestBenchPlan && (!convNode || !downOps.some(d => d.targetConveyorId === convNode.part.id))) {
      return bestBenchPlan;
    }
    if (convNode) return { kind: 'conveyor', conveyorId: convNode.part.id, dropDistM: op.placeDistM };
    return bestBenchPlan;
  }

  /**
   * Thuật toán thả/hồi Jig trống thông minh hướng về công đoạn cấp Jig gần nhất (OP Input / đầu vòng Jig):
   * Ưu tiên: Băng hồi / Băng phụ Trên-Dưới / Băng chuyển ngang gần nhất -> Bàn trung gian về phía OP cấp Jig -> Khay thu hồi Jig -> Đầu băng tải cấp Jig!
   */
  _resolveSmartJigDropPlan(op, convNode, retNode, jigCnt = null, opts = {}) {
    const lvId = op?.part?.levelId || convNode?.part?.levelId || 'lv-1';
    const lineKey = op?.simLineKey || convNode?.simLineKey || '';
    const streamKey = op?.streamKey || convNode?.streamKey || '';
    const refPos = op?.curPos || op?.homePos || (convNode ? convNode.worldPts[convNode.worldPts.length - 1] : { x: 0, y: 0, z: 0 });

    // Tìm công đoạn cấp Jig / OP đầu chuyền đích mà Jig trống cần quay về
    const jigLoaderOps = this.operators.filter(o => {
      if (o === op) return false;
      if ((o.part.levelId || 'lv-1') !== lvId) return false;
      if ((o.simLineKey || '') !== lineKey) return false;
      if (streamKey && o.streamKey && o.streamKey !== streamKey) return false;
      return Boolean(o.useJig || o.role === 'input');
    });
    const loaderOp = jigLoaderOps[0] || null;
    const loaderPos = loaderOp ? loaderOp.homePos : (convNode ? convNode.worldPts[0] : refPos);

    // 1. Kiểm tra nếu băng hiện tại có kênh hồi Jig nối tiếp phía sau (Lifter Down / Vòng hồi SMT / Bộ Jig tuần hoàn)
    let hasDownstreamJigReturn = false;
    if (convNode) {
      let curN = convNode;
      const seenN = new Set();
      for (let hops = 0; hops < 16 && curN && !seenN.has(curN.part.id); hops++) {
        seenN.add(curN.part.id);
        if (
          curN.hasLineJigLoop ||
          curN.horizReturnEntryId ||
          curN.isCrossTransfer ||
          curN.isReturnConveyor ||
          (curN.isLifter && curN.lifterMode === 'down' && curN.lowerNextId)
        ) {
          hasDownstreamJigReturn = true;
          break;
        }
        curN = curN.nextPartId ? this.nodes.get(curN.nextPartId) : null;
      }
    }
    if (!op?.releaseJig && convNode && (opts.forceKeepOnConv || opts.lgId || hasDownstreamJigReturn || op?.isAutoLifterUnloader)) {
      return { kind: 'keep_on_conv', node: convNode, dist: 0 };
    }

    // 2. Tìm băng tải hồi Jig / băng tải phụ Trên-Dưới / băng ngang gần nhất trong cùng chuyền (kể cả cần đi bộ <= 8.0m!)
    let bestRetConv = null;
    let bestRetScore = Infinity;
    for (const [nid, nd] of this.nodes.entries()) {
      if (convNode && nid === convNode.part.id) continue;
      const isRetCand = Boolean(
        nd.isReturnConveyor ||
        nd.isUpperDeck ||
        nd.isCrossTransfer ||
        (nd.isLifter && nd.lifterMode === 'down')
      );
      if (!isRetCand) continue;
      if ((nd.part.levelId || 'lv-1') !== lvId) continue;
      if (!this._canOpAccessLineTarget(lineKey, nd.simLineKey, nd.worldPts[0].x, nd.worldPts[0].z, lvId)) continue;
      const proj = this._closestDistOnNodeXZ(nd, refPos.x, refPos.z);
      if (proj.perpM > 8.0) continue;
      const dropD = this._findOpenDropDist(nd, proj.distAlong);
      const standPos = this._computeStandPosNearConveyor(nd, dropD, refPos);
      const walkD = Math.hypot(standPos.x - refPos.x, standPos.z - refPos.z);
      if (walkD > 8.0) continue;
      // Ưu tiên băng chạy về đúng phía OP cấp Jig
      const tailPt = nd.worldPts[nd.worldPts.length - 1];
      const headPt = nd.worldPts[0];
      const progressBonus = Math.hypot(tailPt.x - loaderPos.x, tailPt.z - loaderPos.z) < Math.hypot(headPt.x - loaderPos.x, headPt.z - loaderPos.z) ? -0.6 : 0;
      const boundBonus = (retNode && retNode.part.id === nid) ? -0.35 : 0;
      const score = walkD + progressBonus + boundBonus;
      if (score < bestRetScore) {
        bestRetScore = score;
        bestRetConv = { kind: 'conveyor', node: nd, dropDistM: dropD, standPos, dist: walkD };
      }
    }
    if (bestRetConv) return bestRetConv;

    // 3. Nếu có Khay/Xe thu hồi Jig liên kết với OP và còn chỗ -> thu hồi gọn vào khay
    const jigCids = (op?.jigContainerIds?.length ? op.jigContainerIds : (op?.jigContainerId ? [op.jigContainerId] : []));
    if (jigCnt && !this._isContainerUnavailable(jigCnt) && jigCnt.storedCount < jigCnt.capacity) {
      const d = Math.hypot(jigCnt.worldCenter.x - refPos.x, jigCnt.worldCenter.z - refPos.z);
      return { kind: 'container', container: jigCnt, dist: d };
    }
    for (const cid of jigCids) {
      const jc = this.containers.get(cid);
      if (jc && !this._isContainerUnavailable(jc) && jc.storedCount < jc.capacity) {
        const d = Math.hypot(jc.worldCenter.x - refPos.x, jc.worldCenter.z - refPos.z);
        return { kind: 'container', container: jc, dist: d };
      }
    }

    // 4. Tìm Bàn thao tác gần nhất nằm trên hướng về công đoạn cấp Jig (nếu không có băng hồi!)
    let bestBench = null;
    let bestBenchScore = Infinity;
    for (const [, wb] of this.workbenches.entries()) {
      if ((wb.part.levelId || 'lv-1') !== lvId) continue;
      if (!this._canOpAccessLineTarget(lineKey, wb.simLineKey, wb.slotWorld.x, wb.slotWorld.z, lvId)) continue;
      const walkD = Math.hypot(wb.slotWorld.x - refPos.x, wb.slotWorld.z - refPos.z);
      if (walkD > 6.5) continue;
      const dToLoader = Math.hypot(wb.slotWorld.x - loaderPos.x, wb.slotWorld.z - loaderPos.z);
      const score = walkD + dToLoader * 0.5;
      if (score < bestBenchScore) {
        bestBenchScore = score;
        bestBench = { kind: 'bench', bench: wb, towardPos: { ...loaderPos }, dist: walkD };
      }
    }
    if (bestBench) return bestBench;

    // 5. Fallback: Nếu OP cấp Jig đứng gần trên 1 băng tải khác (<= 7.5m), đi đặt trả Jig về đầu băng tải cấp Jig!
    if (loaderOp?.targetConveyorId && this.nodes.has(loaderOp.targetConveyorId)) {
      const lConv = this.nodes.get(loaderOp.targetConveyorId);
      const dropD = Math.max(0.18, Math.min(lConv.lengthM - 0.30, (loaderOp.placeDistM || 0.35)));
      const standPos = this._computeStandPosNearConveyor(lConv, dropD, refPos);
      const walkD = Math.hypot(standPos.x - refPos.x, standPos.z - refPos.z);
      if (walkD <= 7.5) {
        return { kind: 'conveyor', node: lConv, dropDistM: dropD, standPos, dist: walkD };
      }
    }
    return null;
  }

  _releaseEmptyJigFromItem(item, convNode, retNode, op, opts = {}) {
    if (!item || !item.onJig) return false;
    const stepIdx = this._stepItemsIdx || null;
    const pushNewJig = (jg) => {
      if (stepIdx) stepIdx.add(jg);
      else this.items.push(jg);
    };
    const jType = item.jigType || convNode?.lineJigType || 'JIG_CARRIER_01';
    const lgId = item.loopGroupId || convNode?.lineJigGroupId || null;
    if (stepIdx) stepIdx.setOnJig(item, false);
    else item.onJig = false;
    item.jigType = null;
    item.loopGroupId = null;

    const jigPlan = this._resolveSmartJigDropPlan(op, convNode, retNode, null, { ...opts, lgId });

    // 1) Thả lên băng hồi / băng phụ gần nhất hướng về OP cấp Jig
    if (jigPlan?.kind === 'conveyor' && jigPlan.node) {
      const targetNode = jigPlan.node;
      const dropD = this._findOpenDropDist(targetNode, jigPlan.dropDistM ?? op?.returnDropDistM ?? 0.12);
      pushNewJig({
        id: `jig-${this._itemSeq++}`,
        kind: 'jig',
        jigType: jType,
        loopGroupId: lgId,
        location: 'flow',
        nodeId: targetNode.part.id,
        distM: dropD,
        stage: 'JIG',
        simLineKey: targetNode.simLineKey || item.simLineKey || '',
        holdRemaining: 0,
        processedOnNode: null,
        waiting: false,
        exitingToReturn: !targetNode.isReturnConveyor,
        worldOverride: null
      });
      this.jigsReleased += 1;
      this._bumpLineStat(targetNode.simLineKey || item.simLineKey, 'jigsReleased', 1);
      return true;
    }

    // 2) Giữ lại trên băng tải hiện tại để chạy vào Lifter/vòng hồi SMT/đón phôi sau test
    if (jigPlan?.kind === 'keep_on_conv' && convNode) {
      const keepDist = Math.max(0.06, Math.min(convNode.lengthM - 0.08, item.distM ?? op?.pickOriginDistM ?? op?.pickDistM ?? 0.2));
      pushNewJig({
        id: `jig-${this._itemSeq++}`,
        kind: 'jig',
        jigType: jType,
        loopGroupId: lgId,
        location: 'flow',
        nodeId: convNode.part.id,
        distM: keepDist,
        stage: 'JIG',
        simLineKey: convNode.simLineKey || item.simLineKey || '',
        holdRemaining: 0,
        processedOnNode: null,
        waiting: Boolean(opts.parkForOpId),
        exitingToReturn: !opts.parkForOpId,
        parkForOpId: opts.parkForOpId || null,
        parkDistM: Number.isFinite(opts.parkDistM) ? opts.parkDistM : null,
        worldOverride: null
      });
      this.jigsReleased += 1;
      this._bumpLineStat(convNode.simLineKey || item.simLineKey, 'jigsReleased', 1);
      return true;
    }

    // 3) Thu hồi vào Khay/Xe Jig liên kết với OP
    if (jigPlan?.kind === 'container' && jigPlan.container) {
      const jc = jigPlan.container;
      jc.storedCount += 1;
      jc.statusText = jc.storedCount >= jc.capacity
        ? `Đầy Jig (${jc.capacity}/${jc.capacity})`
        : `Thu hồi Jig (${jc.storedCount}/${jc.capacity})`;
      this._refreshAncestorContainerStatus(jc);
      this.jigsReleased += 1;
      this._bumpLineStat(op?.simLineKey || item.simLineKey, 'jigsReleased', 1);
      return true;
    }

    // 4) Đặt lên Bàn trung gian hướng về công đoạn cấp Jig để OP đầu chuyền lấy lại tái sử dụng!
    if (jigPlan?.kind === 'bench' && jigPlan.bench) {
      const benchList = stepIdx ? stepIdx.getBenchById(jigPlan.bench.part.id) : this.items;
      const bPt = jigPlan.bench.getHandoffSlotWorld(jigPlan.towardPos, benchList);
      pushNewJig({
        id: `jig-${this._itemSeq++}`,
        kind: 'jig',
        jigType: jType,
        loopGroupId: lgId,
        location: 'bench',
        benchId: jigPlan.bench.part.id,
        nodeId: null,
        distM: 0,
        stage: 'JIG',
        simLineKey: jigPlan.bench.simLineKey || op?.simLineKey || item.simLineKey || '',
        holdRemaining: 0,
        processedOnNode: null,
        waiting: false,
        worldOverride: { ...bPt }
      });
      this.jigsReleased += 1;
      this._bumpLineStat(op?.simLineKey || item.simLineKey, 'jigsReleased', 1);
      return true;
    }
    return false;
  }

  _bumpLineStat(lineKey, field, delta = 1) {
    const lk = String(lineKey || '').trim();
    if (!lk) return;
    let rec = this._lineStats.get(lk);
    if (!rec) {
      rec = { inputTotal: 0, testTotal: 0, ngTotal: 0, outputTotal: 0, jigsReleased: 0 };
      this._lineStats.set(lk, rec);
    }
    rec[field] = (rec[field] || 0) + delta;
  }

  syncLivePosesTo3D(forceReset = false) {
    const pGroups = this.scene3d?.partGroups;
    if (!pGroups || (this.simTime <= 0 && !forceReset)) return;

    const livePallets = [];
    for (const [cid, cnt] of this.containers.entries()) {
      const grp = pGroups.get(cid)?.group;
      const cPos = cnt.curWorldPosM || cnt.homePosM;
      if (cPos && cnt.currentLevelId) {
        this.scene3d.reparentPartGroupToLevel?.(cid, cnt.currentLevelId, cPos.x * 1000, cPos.z * 1000);
      }
      if (forceReset || cnt.movedAway || cnt.carriedByAgvId || cnt.carriedByOpId || cnt.placedByPacker || cnt.replenishedByPacker) {
        if (grp && cPos) {
          grp.position.set(cPos.x, cPos.y, cPos.z);
          if (cnt.curRotY !== undefined) grp.rotation.y = cnt.curRotY;
        }
      }
      // Thùng/hộp con đã đặt lên Pallet thì ẩn nhãn nổi lẻ trên từng thùng để không đè chồng chéo
      if (grp && cnt.parentContainerId) {
        for (const chObj of grp.children) {
          if (chObj.userData?.isOpLinkBadge || chObj.userData?.isFlowBadge) {
            chObj.visible = false;
          }
        }
      }
      if (isPalletLikePart(cnt.part) && !cnt.carriedByAgvId && !cnt.carriedByOpId) {
        livePallets.push(cnt);
      }
    }

    // Nâng & giãn cách tự động các nhãn trên Pallet xếp chồng (2 tầng hoặc xếp nhiều lớp thùng) bằng lưới băm O(N) theo (tầng, ô 1m x 1m)
    const palCellsByLv = new Map();
    for (let i = 0; i < livePallets.length; i++) {
      const pal = livePallets[i];
      const plv = pal.part.levelId || 'lv-1';
      const pos = pal.curWorldPosM || pal.homePosM;
      pal._liveCargoH = this.vehicleFlow._measureCargoHeightM(pal, this.containers);
      const gx = Math.floor(pos.x);
      const gz = Math.floor(pos.z);
      let lvMap = palCellsByLv.get(plv);
      if (!lvMap) { lvMap = new Map(); palCellsByLv.set(plv, lvMap); }
      const ck = `${gx},${gz}`;
      let cell = lvMap.get(ck);
      if (!cell) { cell = []; lvMap.set(ck, cell); }
      cell.push(pal);
    }

    const colStackScratch = [];
    for (let pi = 0; pi < livePallets.length; pi++) {
      const pal = livePallets[pi];
      const grp = pGroups.get(pal.part.id)?.group;
      if (!grp) continue;
      const pos = pal.curWorldPosM || pal.homePosM;
      const cargoH = pal._liveCargoH;
      const plv = pal.part.levelId || 'lv-1';
      const lvMap = palCellsByLv.get(plv);
      const gx = Math.floor(pos.x);
      const gz = Math.floor(pos.z);

      colStackScratch.length = 0;
      if (lvMap) {
        for (let dx = -1; dx <= 1; dx++) {
          for (let dz = -1; dz <= 1; dz++) {
            const cell = lvMap.get(`${gx + dx},${gz + dz}`);
            if (!cell) continue;
            for (let ci = 0; ci < cell.length; ci++) {
              const o = cell[ci];
              const op = o.curWorldPosM || o.homePosM;
              const ddx = op.x - pos.x;
              const ddz = op.z - pos.z;
              if (ddx * ddx + ddz * ddz <= 0.2304) { // 0.48^2
                colStackScratch.push(o);
              }
            }
          }
        }
      }
      if (colStackScratch.length > 1) {
        colStackScratch.sort((a, b) => ((a.curWorldPosM || a.homePosM).y - (b.curWorldPosM || b.homePosM).y));
      }

      const stackLen = colStackScratch.length;
      const stackIdx = stackLen > 1 ? colStackScratch.indexOf(pal) : 0;
      const topPal = stackLen > 1 ? (colStackScratch[stackLen - 1] || pal) : pal;
      const topPos = topPal.curWorldPosM || topPal.homePosM;
      const topWorldY = topPos.y + topPal._liveCargoH;
      const palEff = this.getEffectiveContainerCount(pal);
      const palTotal = palEff.totalStored;
      const palCap = Math.max(1, Number(pal.capacity || 1));
      const palFull = palTotal >= palCap;
      const liveBadgeY = stackLen > 1
        ? Math.max(cargoH + 0.22, (topWorldY - pos.y) + 0.20 + stackIdx * 0.28)
        : Math.max(0.48, cargoH + 0.22);
      const palPrefix = pal.part.flowLabel ? `🏷️ ${pal.part.flowLabel} · ` : '📦 ';
      const palLiveTxt = `${palPrefix}${palTotal}/${palCap}${palFull ? ' ✓' : ''}`;
      const palAccent = palFull ? '#22c55e' : (palTotal > 0 ? '#38bdf8' : '#facc15');
      this.scene3d?.updatePalletLiveBadge?.(pal.part.id, palLiveTxt, palAccent, liveBadgeY);

      const showLbls = this.scene3d?.showFloatingLabels !== false;
      const chs = grp.children;
      for (let ci = 0; ci < chs.length; ci++) {
        const chObj = chs[ci];
        if (chObj.userData?.isOpLinkBadge && stackLen > 1 && stackIdx < stackLen - 1) {
          chObj.visible = false;
        }
        if (chObj.userData?.isFlowBadge) {
          chObj.visible = this.scene3d?._shouldShowFloatingLabelSprite
            ? this.scene3d._shouldShowFloatingLabelSprite(chObj)
            : (showLbls && !chObj.userData?.staticHidden);
          chObj.position.y = Math.max(chObj.userData.baseLocalY || 0.45, liveBadgeY);
        }
      }
    }

    for (const agv of this.agvs) {
      const agvLvId = agv.currentLevelId || agv.part.levelId || 'lv-1';
      if (agv.curPosM) {
        this.scene3d?.reparentPartGroupToLevel?.(agv.part.id, agvLvId, agv.curPosM.x * 1000, agv.curPosM.z * 1000);
        if (agv.requiresOperator && agv.pusherOpId) {
          const pushOp = this.operators.find(o => o.part.id === agv.pusherOpId);
          const pxMm = pushOp?.curPos ? pushOp.curPos.x * 1000 : agv.curPosM.x * 1000;
          const pyMm = pushOp?.curPos ? pushOp.curPos.z * 1000 : agv.curPosM.z * 1000;
          this.scene3d?.reparentPartGroupToLevel?.(agv.pusherOpId, agvLvId, pxMm, pyMm);
        }
      }
      const entry = pGroups.get(agv.part.id);
      if (entry?.group && agv.curPosM) {
        entry.group.position.set(agv.curPosM.x, agv.curPosM.y, agv.curPosM.z);
        entry.group.rotation.y = agv.yawRad - (agv.frontAxis === '+X' ? Math.PI * 0.5 : 0);
      }
    }
    for (const op of this.operators) {
      const pushAgv = this.agvs.find(a => a.requiresOperator && a.pusherOpId === op.part.id);
      const opLvId = pushAgv
        ? (pushAgv.currentLevelId || op.currentLevelId || op.part.levelId || 'lv-1')
        : (op.currentLevelId || op.part.levelId || 'lv-1');
      if (op.curPos) {
        this.scene3d?.reparentPartGroupToLevel?.(op.part.id, opLvId, op.curPos.x * 1000, op.curPos.z * 1000);
      }
      const entry = pGroups.get(op.part.id);
      if (entry?.group && op.curPos) {
        entry.group.position.set(op.curPos.x, op.curPos.y, op.curPos.z);
      }
    }
    if (this.vehicleFlow?.elevators?.size) {
      for (const [eid, elev] of this.vehicleFlow.elevators.entries()) {
        this._applyElevatorPoseToNodes(elev, pGroups.get(eid)?.movableNodes);
      }
    }
  }

  _applyElevatorPoseToNodes(elev, mNodes) {
    if (!elev || !mNodes) return;
    if (mNodes.elevator_cabin) {
      const baseCab = mNodes.elevator_cabin.userData?._basePos || { x: 0, y: 0, z: 0 };
      let explodeDyM = 0;
      if (this.store?.getLevelExplodeOffsetMm && elev.currentLevelId && elev.fromLevelId && elev.currentLevelId !== elev.fromLevelId) {
        const curOff = this.store.getLevelExplodeOffsetMm(elev.currentLevelId) || 0;
        const baseOff = this.store.getLevelExplodeOffsetMm(elev.fromLevelId) || 0;
        explodeDyM = (curOff - baseOff) * 0.001;
      }
      mNodes.elevator_cabin.position.y = baseCab.y + (elev.cabinY - elev.partBaseY) + explodeDyM;
    }
    const atPartFloor = Math.abs(elev.cabinY - elev.partBaseY) < 0.08 ? elev.doorOpen : 0;
    if (mNodes.elevator_gate_front) {
      const bf = mNodes.elevator_gate_front.userData?._basePos || { x: 0, y: 0, z: 0 };
      mNodes.elevator_gate_front.position.y = bf.y + atPartFloor * 1.42;
    }
    if (mNodes.elevator_gate_back) {
      const bb = mNodes.elevator_gate_back.userData?._basePos || { x: 0, y: 0, z: 0 };
      mNodes.elevator_gate_back.position.y = bb.y + atPartFloor * 1.42;
    }
    if (Array.isArray(mNodes.upperPortals) && mNodes.upperPortals.length) {
      for (const up of mNodes.upperPortals) {
        const atThisFloor = Math.abs(elev.cabinY - up.elevM) < 0.08 ? elev.doorOpen : 0;
        if (up.gateFront) {
          const ubf = up.gateFront.userData?._basePos || { x: 0, y: 0, z: 0 };
          up.gateFront.position.y = ubf.y + atThisFloor * 1.38;
        }
        if (up.gateBack) {
          const ubb = up.gateBack.userData?._basePos || { x: 0, y: 0, z: 0 };
          up.gateBack.position.y = ubb.y + atThisFloor * 1.38;
        }
      }
    } else {
      const destY = Number.isFinite(mNodes._upperPortalElevM)
        ? mNodes._upperPortalElevM
        : (Math.abs(elev.upperY - elev.partBaseY) > 0.05 ? elev.upperY : elev.lowerY);
      const atDestFloor = Math.abs(elev.cabinY - destY) < 0.08 ? elev.doorOpen : 0;
      if (mNodes.upper_gate_front) {
        const ubf = mNodes.upper_gate_front.userData?._basePos || { x: 0, y: 0, z: 0 };
        mNodes.upper_gate_front.position.y = ubf.y + atDestFloor * 1.38;
      }
      if (mNodes.upper_gate_back) {
        const ubb = mNodes.upper_gate_back.userData?._basePos || { x: 0, y: 0, z: 0 };
        mNodes.upper_gate_back.position.y = ubb.y + atDestFloor * 1.38;
      }
    }
  }

  _getActiveStationPallet(station) {
    if (!station) return null;
    let best = null;
    let bestD = 0.52;
    for (const cnt of this.containers.values()) {
      if (!isPalletLikePart(cnt.part)) continue;
      if ((cnt.part.levelId || 'lv-1') !== station.levelId) continue;
      if (cnt.movedAway || cnt.carriedByAgvId || cnt.carriedByOpId) continue;
      const pos = cnt.curWorldPosM || cnt.homePosM;
      if (Math.abs(pos.y - station.posM.y) > 0.24) continue;
      const d = Math.hypot(pos.x - station.posM.x, pos.z - station.posM.z);
      if (d <= bestD) {
        bestD = d;
        best = cnt;
      }
    }
    return best;
  }

  /**
   * Tính toán số tầng & vị trí 3D xếp Thùng Carton lên Pallet:
   * Số tầng tối đa = ceil(Sức chứa tối đa của Pallet / (Số sp mỗi thùng * Số thùng mỗi tầng))
   */
  _computePalletCartonSlot(palCnt, cartonCnt, slotIdx = null) {
    if (!palCnt || !cartonCnt) return { canFit: false };
    const palL = Math.max(0.60, (palCnt.part.l || 1200) * 0.001);
    const palW = Math.max(0.60, (palCnt.part.w || 1000) * 0.001);
    const palDeckH = Math.max(0.12, Math.min(0.22, (palCnt.part.h || 150) * 0.001));

    const boxL = Math.max(0.20, (cartonCnt.part.l || 600) * 0.001);
    const boxW = Math.max(0.18, (cartonCnt.part.w || 400) * 0.001);
    const boxH = Math.max(0.12, (cartonCnt.part.h || 280) * 0.001);

    const calcGrid = (bx, bz, relRotY) => {
      const cols = Math.max(1, Math.floor((palL + 0.015) / bx));
      const rows = Math.max(1, Math.floor((palW + 0.015) / bz));
      return { cols, rows, perLayer: cols * rows, bx, bz, relRotY };
    };
    const g0 = calcGrid(boxL, boxW, 0);
    const g90 = calcGrid(boxW, boxL, Math.PI * 0.5);
    const grid = g90.perLayer > g0.perLayer ? g90 : g0;

    const itemsPerCarton = Math.max(1, Number(cartonCnt.storedCount || cartonCnt.capacity || 1));
    const productsPerLayer = itemsPerCarton * grid.perLayer;
    const palletMaxProducts = Math.max(1, Number(palCnt.capacity || 24));
    const maxLayers = Math.max(1, Math.ceil(palletMaxProducts / productsPerLayer));

    const eff = this.getEffectiveContainerCount(palCnt);
    const curProducts = eff.totalStored;
    const idx = slotIdx !== null ? slotIdx : (palCnt.childContainerIds?.length || 0);
    const layerIdx = Math.floor(idx / grid.perLayer);
    const inLayer = idx % grid.perLayer;
    const row = Math.floor(inLayer / grid.cols);
    const col = inLayer % grid.cols;

    const canFit = (curProducts === 0 ? itemsPerCarton <= palletMaxProducts : (curProducts + itemsPerCarton <= palletMaxProducts)) && layerIdx < maxLayers;

    const gapX = grid.cols > 1 ? Math.min(0.03, Math.max(0, (palL - grid.cols * grid.bx) / (grid.cols + 1))) : 0;
    const gapZ = grid.rows > 1 ? Math.min(0.03, Math.max(0, (palW - grid.rows * grid.bz) / (grid.rows + 1))) : 0;
    const totalW = grid.cols * grid.bx + (grid.cols - 1) * gapX;
    const totalD = grid.rows * grid.bz + (grid.rows - 1) * gapZ;
    const lx = -totalW * 0.5 + grid.bx * 0.5 + col * (grid.bx + gapX);
    const lz = -totalD * 0.5 + grid.bz * 0.5 + row * (grid.bz + gapZ);
    const ly = palDeckH + layerIdx * boxH;

    const palPos = palCnt.curWorldPosM || palCnt.homePosM;
    const palRotY = palCnt.curRotY ?? palCnt.homeRotY ?? 0;
    const ang = -palRotY;
    const cA = Math.cos(ang);
    const sA = Math.sin(ang);

    return {
      canFit,
      slotIdx: idx,
      layerIdx,
      maxLayers,
      perLayer: grid.perLayer,
      itemsPerCarton,
      productsPerLayer,
      worldPosM: {
        x: palPos.x + (lx * cA - lz * sA),
        y: palPos.y + ly,
        z: palPos.z + (lx * sA + lz * cA)
      },
      worldRotY: palRotY + grid.relRotY
    };
  }

  _unlinkCartonFromOutputOps(cartonCnt) {
    if (!cartonCnt) return;
    const cid = cartonCnt.part.id;
    if (!this._origPartLinks.has(cid)) {
      this._origPartLinks.set(cid, cartonCnt.part.linkedOpId || null);
    }
    const prevOutOpId = cartonCnt.part.linkedOpId || cartonCnt.linkedOpId || null;
    if (prevOutOpId) cartonCnt._packerPrevOutOpId = prevOutOpId;
    cartonCnt.part.linkedOpId = null;
    cartonCnt.linkedOpId = null;
    cartonCnt.unlinkedByPacker = true;

    if (cartonCnt.parentContainerId) {
      const oldP = this.containers.get(cartonCnt.parentContainerId);
      if (oldP && Array.isArray(oldP.childContainerIds)) {
        oldP.childContainerIds = oldP.childContainerIds.filter(x => x !== cid);
      }
      cartonCnt.parentContainerId = null;
    }

    for (const otherOp of this.operators) {
      if (Array.isArray(otherOp.outputContainerIds) && otherOp.outputContainerIds.includes(cid)) {
        if (!cartonCnt._packerPrevOutOpId) cartonCnt._packerPrevOutOpId = otherOp.part.id;
        otherOp.outputContainerIds = otherOp.outputContainerIds.filter(x => x !== cid);
      }
      if (otherOp.outputContainerId === cid) {
        otherOp.outputContainerId = otherOp.outputContainerIds?.[0] || null;
      }
      if (otherOp.activeOutputContainerId === cid) {
        otherOp.activeOutputContainerId = null;
      }
      if (otherOp.role === 'output' && otherOp.containerId === cid) {
        otherOp.containerId = otherOp.outputContainerIds?.[0] || null;
      }
    }

    const cGrp = this.scene3d?.partGroups?.get(cid)?.group;
    if (cGrp) {
      cGrp.traverse?.(o => {
        if (o.userData?.isOpLinkBadge) o.visible = false;
      });
    }
    this.scene3d?._updateClearanceAndPortOverlays?.();
  }

  play() {
    // Khi bấm Tiếp tục sau Tạm dừng (simTime > 0 và mạng đã dựng) -> giữ nguyên WIP trên tay OP, Lifter, Máy Test & vòng Jig!
    if (this.simTime <= 0 || this.nodes.size === 0) {
      this.rebuildNetwork();
    }
    this._liveStepAccum = 0;
    this.running = true;
    this.scene3d.setSimulationTickCallback((dt) => this.tick(dt, false, { liveRaf: true }));
    this.scene3d.startSimLoop();
    this.onUpdate?.(this.getMetrics());
  }

  pause() {
    this.running = false;
    this._liveStepAccum = 0;
    this.scene3d.stopSimLoop();
    this.onUpdate?.(this.getMetrics());
  }

  getEffectiveContainerCount(cntOrId) {
    return getContainerEffectiveCount(cntOrId, this.containers);
  }

  _isContainerUnavailable(cnt) {
    let cur = cnt;
    let guard = 0;
    while (cur && guard < 10) {
      if (cur.carriedByAgvId || cur.carriedByOpId || cur.movedAway) return true;
      cur = cur.parentContainerId ? this.containers.get(cur.parentContainerId) : null;
      guard += 1;
    }
    return false;
  }

  _isAncestorFull(cnt) {
    let curId = cnt?.parentContainerId || null;
    let guard = 0;
    while (curId && guard < 10) {
      const anc = this.containers.get(curId);
      if (!anc) break;
      const eff = this.getEffectiveContainerCount(anc);
      if (eff.totalStored >= anc.capacity) return true;
      curId = anc.parentContainerId || null;
      guard += 1;
    }
    return false;
  }

  _refreshAncestorContainerStatus(cnt) {
    let curId = cnt?.parentContainerId || null;
    let guard = 0;
    while (curId && guard < 10) {
      const anc = this.containers.get(curId);
      if (!anc) break;
      const eff = this.getEffectiveContainerCount(anc);
      if (anc.role === 'input') {
        anc.statusText = eff.totalStored <= 0
          ? `Hết phôi (0/${anc.capacity}) · Dừng`
          : `Đang cấp (${eff.totalStored}/${anc.capacity})`;
      } else {
        anc.statusText = eff.totalStored >= anc.capacity
          ? `Đầy (${anc.capacity}/${anc.capacity}) · Chờ xe`
          : `Đang xếp (${eff.totalStored}/${anc.capacity})`;
        if (eff.totalStored >= anc.capacity) anc.fullBatches = Math.max(anc.fullBatches || 0, 1);
      }
      curId = anc.parentContainerId || null;
      guard += 1;
    }
  }

  _disposeDeliveredObject(obj) {
    if (!obj) return;
    // deliveredGroup dùng bản sao nông từ partGroups nên CHỈ dispose tài nguyên gắn cờ _deliveredOwned === true để không bao giờ hủy nhầm VRAM của part đang sống!
    const disposedGeos = new Set();
    const disposedMats = new Set();
    const disposedTexs = new Set();
    const texKeys = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'bumpMap', 'emissiveMap', 'alphaMap', 'aoMap'];
    obj.traverse?.((o) => {
      const geo = o.geometry;
      if (geo && geo.userData?._deliveredOwned === true && !disposedGeos.has(geo)) {
        disposedGeos.add(geo);
        geo.dispose?.();
      }
      const mats = Array.isArray(o.material) ? o.material : (o.material ? [o.material] : []);
      for (const m of mats) {
        if (!m || m.userData?._deliveredOwned !== true || disposedMats.has(m)) continue;
        disposedMats.add(m);
        for (const tk of texKeys) {
          const tx = m[tk];
          if (tx && tx.userData?._deliveredOwned === true && !disposedTexs.has(tx)) {
            disposedTexs.add(tx);
            tx.dispose?.();
          }
        }
        m.dispose?.();
      }
    });
  }

  _clearDeliveredVisuals() {
    if (!this.deliveredGroup) return;
    this.scene3d?.simGroup?.parent?.remove?.(this.deliveredGroup);
    while (this.deliveredGroup.children.length > 0) {
      const ch = this.deliveredGroup.children[0];
      this.deliveredGroup.remove(ch);
      this._disposeDeliveredObject(ch);
    }
    this.deliveredGroup = null;
  }

  reset() {
    this.cancelFastForward();
    this.pause();
    this._resetRng();
    this._warmupCompleted = false;
    this._warmupSnap = null;
    this.simTime = 0;
    this._lastProcessedPruneSimT = 0;
    this.spawned = 0;
    this.inputTotal = 0;
    this.testTotal = 0;
    this.ngTotal = 0;
    this.completed = 0;
    this.opCompleted = 0;
    this.jigsReleased = 0;
    this.bypassedCount = 0;
    this.droppedCount = 0;
    this.blockedCount = 0;
    this.sensorStoppedCount = 0;
    this.lowStockAlerts = 0;
    this._lineStats.clear();
    this.stopperStates.clear();
    this.items = [];
    for (const [pid, origOpId] of this._origPartLinks.entries()) {
      const p = (this.store.factory.parts || []).find(x => x.id === pid);
      if (p) p.linkedOpId = origOpId;
    }
    this._origPartLinks.clear();
    if (this._origFlowLabels?.size) {
      for (const [pid, origLabel] of this._origFlowLabels.entries()) {
        const p = (this.store.factory.parts || []).find(x => x.id === pid);
        if (p) p.flowLabel = origLabel;
      }
      this._origFlowLabels.clear();
    }
    this.palletStations = [];
    for (const n of this.nodes.values()) {
      n.spawnedCount = 0;
      n.testedCount = 0;
      n.failCount = 0;
      n.busyTimeSec = 0;
      n.starvedTimeSec = 0;
      n.blockedTimeSec = 0;
      n.downTimeSec = 0;
      n.downCount = 0;
      n.activeTimeSec = 0;
      n.isDown = false;
      n.downRemainSec = 0;
      n.opClockSec = 0;
      n.nextFailOpClockSec = null;
      n.beltScrollM = 0;
      n.waitingForOp = false;
      n.statusNote = '';
      n.sensorTriggered = false;
      n.beltStopped = false;
      n.jigBeltPaused = false;
    }
    if (this.lineJigGroups) this.lineJigGroups.clear();
    this.containers.clear();
    this.testStations.clear();
    this.operators = [];
    this.robots = [];
    this.agvs = [];
    this.vehicleFlow.reset();
    this.crowdFlow.reset();
    this._crowdSig = '';
    if (this._chuteTestRaf && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this._chuteTestRaf);
      this._chuteTestRaf = null;
    }
    this.chuteDrops = [];
    this._chuteSpawnClock?.clear?.();
    this.scene3d?.syncChuteTrashDrops?.([]);
    this._clearDeliveredVisuals();
    this._clearMatCache();
    this.scene3d.setDynamicVehicleRoutes?.([]);
    this.scene3d.resetPalletLiveBadges?.();
    this._restoreAllMovableNodes();
    this.rebuildNetwork();
    this.syncLivePosesTo3D(true);
    this._syncVisuals();
    this.scene3d.requestRender();
    this.onUpdate?.(this.getMetrics());
  }

  resetContainer(partId) {
    const cnt = this.containers.get(partId);
    if (!cnt) return;
    cnt.dwellTimer = 0;
    cnt.carriedByAgvId = null;
    cnt.carriedByOpId = null;
    cnt.movedAway = false;
    cnt.placedByPacker = false;
    cnt.replenishedByPacker = false;
    cnt.curWorldPosM = { ...cnt.homePosM };
    cnt.curRotY = cnt.homeRotY;
    const resetSub = (c) => {
      c.carriedByAgvId = null;
      c.carriedByOpId = null;
      c.movedAway = false;
      c.placedByPacker = false;
      c.replenishedByPacker = false;
      c.curWorldPosM = { ...c.homePosM };
      c.curRotY = c.homeRotY;
      if (c.role === 'input' || c.role === 'jig') {
        c.storedCount = c.childContainerIds.length > 0 ? 0 : c.capacity;
        c.statusText = 'Sẵn sàng';
      } else {
        c.storedCount = 0;
        c.packedItems = [];
        c.statusText = 'Đã làm trống';
      }
      for (const cid of c.childContainerIds || []) {
        const ch = this.containers.get(cid);
        if (ch) resetSub(ch);
      }
    };
    resetSub(cnt);
    this._restoreAllMovableNodes();
    this._syncVisuals();
    this.scene3d.requestRender();
    this.onUpdate?.(this.getMetrics());
  }

  stepOnce(dt = 0.25) {
    if (!this.nodes.size && !this.agvs.length && !this.crowdFlow?.agents?.length) this.rebuildNetwork();
    this.tick(dt, true);
    this.scene3d.requestRender();
    this.onUpdate?.(this.getMetrics());
  }

  setSpeed(mult) {
    this.speed = Math.max(0.25, Math.min(8, Number(mult) || 1));
    this.onUpdate?.(this.getMetrics());
  }

  toggleStopper(partId = null) {
    if (partId) {
      this.stopperStates.set(partId, !this.stopperStates.get(partId));
    } else {
      const anyEngaged = this.isAnyStopperEngaged();
      for (const [id, node] of this.nodes.entries()) {
        if (node.isStopper) this.stopperStates.set(id, !anyEngaged);
      }
    }
    this._animateMovableNodes(0);
    this.scene3d.requestRender();
    this.onUpdate?.(this.getMetrics());
  }

  isAnyStopperEngaged() {
    for (const v of this.stopperStates.values()) {
      if (v) return true;
    }
    return false;
  }

  _getLivePitch(node) {
    if (!node) return { pitchCm: 30, pitchM: 0.30, pitchSec: 1.5, speedM_s: 0.20 };
    if (Number(node.part?.pitchSec) > 0 || Number(node.part?.speedM_s) > 0) {
      return getConveyorPitchSpec(node.part, node.contract?.traits);
    }
    if (node.isReturnConveyor && node.pairedUpperId && this.nodes.has(node.pairedUpperId)) {
      return this._getLivePitch(this.nodes.get(node.pairedUpperId));
    }
    return node.pitchSpec || getConveyorPitchSpec(node.part, node.contract?.traits);
  }

  _getLiveSpeed(node) {
    if (node?.isManualPush) return 0; // Băng tải thủ công (bánh xe đen / bi lăn) KHÔNG có động cơ tự chạy!
    const base = this._getLivePitch(node).speedM_s;
    if (!node) return base;
    if (node.isLoader) {
      const cyc = Math.max(0.30, Number(node.part?.inputCycleSec || node.part?.pitchSec || node.contract?.traits?.auto_input?.cycle_time_s || 2.5));
      return Math.max(base, Math.min(2.6, (node.lengthM + 0.36) / cyc));
    }
    if (node.isTunnelOven) {
      const cyc = Math.max(0.5, Number(node.part?.cycleTimeSec || node.processor?.cycle_time_s || 8.0));
      return Math.max(0.08, node.lengthM / cyc);
    }
    return base;
  }

  /**
   * Tạo xung lực đẩy tay cho sản phẩm/khay trên băng tải thủ công (bánh xe đen / bi lăn).
   * Sản phẩm chỉ di chuyển khi OP đặt và đẩy tay (hoặc bị sản phẩm phía sau đẩy nối đuôi).
   */
  pushItemOnManualConveyor(item, node, pushDistM = null) {
    if (!item || !node || !node.isManualPush) return;
    const impulse = Math.max(0.38, Number(pushDistM) || Math.min(1.8, Math.max(0.55, node.lengthM * 0.58)));
    item.manualPushRemainM = Math.max(item.manualPushRemainM || 0, impulse);
    item.manualPushedByOp = true;
  }

  _refreshNodeAccCache(force = false) {
    for (const node of this.nodes.values()) {
      const rawAcc = node.part.accessories;
      const rDevs = rawAcc?.railDevices;
      const rLen = Array.isArray(rDevs) ? rDevs.length : -1;
      const rFirst = rLen > 0 ? rDevs[0] : null;
      const rLast = rLen > 1 ? rDevs[rLen - 1] : rFirst;
      const fastSig = `${rawAcc?.endSensor?.on ?? ''}|${rLen}|${rFirst?.id || ''}:${rFirst?.kind || ''}:${rFirst?.scope || ''}:${rFirst?.side || ''}:${rFirst?.posFrac ?? ''}|${rLast?.id || ''}:${rLast?.posFrac ?? ''}`;
      if (!force && node._cachedAccRef === rawAcc && node._cachedAccFastSig === fastSig && typeof node._cachedEndSensorOn === 'boolean') {
        continue;
      }
      const acc = normalizeAccessories(rawAcc, node.isReturnConveyor);
      node._cachedAccRef = rawAcc;
      node._cachedAccFastSig = fastSig;
      node._cachedEndSensorOn = Boolean(acc.endSensor?.on);
      node._cachedRailDevices = acc.railDevices || [];
    }
  }

  _isEndSensorActive(node) {
    if (!node || !node.hasEndSensor) return false;
    if (typeof node._cachedEndSensorOn === 'boolean') return node._cachedEndSensorOn;
    return Boolean(normalizeAccessories(node.part.accessories, node.isReturnConveyor).endSensor?.on);
  }

  _hasNgHandlerOnConveyor(convNode) {
    if (!convNode) return false;
    const convId = convNode.part.id;
    const lineKey = convNode.simLineKey || '';
    return this.operators.some(op => {
      if ((op.simLineKey || '') !== lineKey) return false;
      if (op.targetConveyorId !== convId) return false;
      if (op.role === 'output') {
        return normalizeLabelKey(op.part.stationCode) === 'NG' ||
          Boolean(op.rule?.matched && this._matchesRuleInput(op.rule, 'NG'));
      }
      return Boolean(op.rule?.matched && this._matchesRuleInput(op.rule, 'NG'));
    });
  }

  _canPlaceOnConveyor(convNode, distM, ignoreItemId = null, allowStoppedGap = false) {
    // Cho phép OP đặt phôi/Jig lên đoạn băng đang dừng chờ bấm nút START, hoặc trả phôi vừa kiểm tra xong vào ô trống thực trên băng đang dừng cảm biến cuối
    if (!convNode || (convNode.beltStopped && !convNode.waitingForStartButton && !(allowStoppedGap && convNode.sensorTriggered))) return false;
    const stepIdx = this._stepItemsIdx || null;
    // Nếu đang đặt sản phẩm TRỰC TIẾP LÊN chiếc Jig trống đã đặt chỗ (claimedBeltJigId) trên băng tải -> chiếm đúng vị trí chiếc Jig đó, không cần khoảng trống mới!
    if (ignoreItemId) {
      const claimedJig = stepIdx
        ? (() => {
            const o = stepIdx.get(ignoreItemId);
            return (o && o.location === 'flow' && o.nodeId === convNode.part.id && o.kind === 'jig') ? o : null;
          })()
        : this.items.find(
            o => o.id === ignoreItemId && o.location === 'flow' && o.nodeId === convNode.part.id && o.kind === 'jig'
          );
      if (claimedJig) return true;
    }
    const minGap = Math.max(0.26, this._getLivePitch(convNode).pitchM * 0.88);
    const pool = stepIdx ? stepIdx.getFlow(convNode.part.id) : this.items;
    for (let i = 0; i < pool.length; i++) {
      const o = pool[i];
      if (o.location === 'flow' && o.nodeId === convNode.part.id && o.id !== ignoreItemId && Math.abs(o.distM - distM) < minGap) {
        return false;
      }
    }
    return true;
  }

  _opPressNearbyStartButton(convNode, distM, item = null) {
    if (!convNode) return false;
    const devs = convNode._cachedRailDevices || normalizeAccessories(convNode.part.accessories, convNode.isReturnConveyor).railDevices || [];
    if (!devs.length) return false;
    let pressedAny = false;
    for (const dev of devs) {
      const devDistM = Math.max(0.08, Math.min(convNode.lengthM - 0.08, dev.posFrac * convNode.lengthM));
      // Chỉ cho phép OP kích chạy nút START / cảm biến ở cùng vùng thao tác hoặc phía trước không quá 0.35m;
      // tuyệt đối không để OP đầu chuyền kích nhầm nút START ở cuối băng!
      const nearDev = devDistM <= distM + 0.35 && Math.abs(devDistM - distM) <= 1.35;
      if (!nearDev) continue;
      if (item) {
        if (!item.releasedRailIds) item.releasedRailIds = new Set();
        item.releasedRailIds.add(dev.id);
        if (item.stoppedByRailId === dev.id) item.stoppedByRailId = null;
      }
      if (dev.kind === 'start_button' || dev.kind === 'trigger_sensor') {
        pressedAny = true;
        if (convNode.railState) {
          convNode.railState.pressedAtByDevId.set(dev.id, this.simTime);
          if (dev.scope === 'belt' && !convNode.isReturnConveyor) {
            const spd = Math.max(0.2, this._getLiveSpeed(convNode));
            const remainM = Math.max(0.6, convNode.lengthM - distM + 0.35);
            const pulseSec = Math.min(18, remainM / spd + 0.45);
            convNode.railState.beltStartPulseTimer = Math.max(
              convNode.railState.beltStartPulseTimer || 0,
              pulseSec
            );
            convNode.waitingForStartButton = false;
            convNode.statusNote = '▶ OP đã bấm START';
            // Lan truyền xung mở băng sang các đoạn nối tiếp trực tiếp có nút belt-start để đồng bộ cả cụm băng
            let fwdId = convNode.nextPartId;
            for (let hops = 0; hops < 4 && fwdId && this.nodes.has(fwdId); hops++) {
              const fn = this.nodes.get(fwdId);
              if (fn.isReturnConveyor || fn.isLifter) break;
              if (fn.railDevices?.some(d => (d.kind === 'start_button' || d.kind === 'trigger_sensor') && d.scope === 'belt')) {
                if (!fn.railState) fn.railState = { beltStartPulseTimer: 0, pressedAtByDevId: new Map() };
                fn.railState.beltStartPulseTimer = Math.max(fn.railState.beltStartPulseTimer || 0, pulseSec);
                fn.waitingForStartButton = false;
              }
              fwdId = fn.nextPartId;
            }
          }
        }
      }
    }
    return pressedAny;
  }

  cancelFastForward() {
    if (this._fastForwardState.active) {
      this._fastForwardState.cancelRequested = true;
    }
  }

  /**
   * Synchronous headless Fast-Forward (fixed dt = 0.05s, zero WebGL overhead).
   * Ideal for automated 1h / 8h shift verification & IE capacity tests.
   */
  runFastForwardSync(durationSec = 3600, fixedDt = MAX_SUBSTEP_DT) {
    const dur = Math.max(0, Number(durationSec) || 0);
    if (dur <= 0) return this.getMetrics();
    if (!this.nodes.size && !this.agvs.length && !this.crowdFlow?.agents?.length) this.rebuildNetwork();
    this._refreshNodeAccCache();
    const stepDt = Math.max(0.01, Math.min(MAX_SUBSTEP_DT, Number(fixedDt) || MAX_SUBSTEP_DT));
    const totalSteps = Math.ceil(dur / stepDt);
    let remain = dur;
    for (let i = 0; i < totalSteps; i++) {
      const dt = Math.min(stepDt, remain);
      remain -= dt;
      this._stepPhysics(dt, true);
    }
    this._syncVehicleVisuals();
    this.crowdFlow._sync3DVisuals();
    this._animateMovableNodes(0);
    this._syncVisuals();
    this.scene3d?.requestRender?.();
    const metrics = this.getMetrics();
    this.onUpdate?.(metrics);
    return metrics;
  }

  /**
   * Non-blocking browser Fast-Forward runner for 10m / 1h / 8h shifts.
   * Slices fixed 0.05s physics steps into ~14ms frame budgets so UI stays responsive.
   */
  async runFastForward(durationSec = 3600, { fixedDt = MAX_SUBSTEP_DT, onProgress = null, chunkBudgetMs = 14 } = {}) {
    const dur = Math.max(0, Number(durationSec) || 0);
    if (dur <= 0) return this.getMetrics();
    if (this._fastForwardState.active) return this.getMetrics();
    const wasRunning = this.running;
    this.pause();
    if (!this.nodes.size && !this.agvs.length && !this.crowdFlow?.agents?.length) this.rebuildNetwork();
    this._refreshNodeAccCache();

    const stepDt = Math.max(0.01, Math.min(MAX_SUBSTEP_DT, Number(fixedDt) || MAX_SUBSTEP_DT));
    const startSimTime = this.simTime;
    const targetSimTime = startSimTime + dur;
    this._fastForwardState = { active: true, cancelRequested: false, progressPct: 0, targetSec: dur };
    onProgress?.(0, this.simTime - startSimTime, dur);

    const yieldFrame = () => new Promise(resolve => {
      if (typeof requestAnimationFrame === 'function') requestAnimationFrame(resolve);
      else setTimeout(resolve, 0);
    });

    try {
      while (this.simTime < targetSimTime - 1e-6 && !this._fastForwardState.cancelRequested) {
        const t0 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
        let stepsThisChunk = 0;
        while (this.simTime < targetSimTime - 1e-6) {
          const dt = Math.min(stepDt, targetSimTime - this.simTime);
          this._stepPhysics(dt, true);
          stepsThisChunk += 1;
          if ((stepsThisChunk & 15) === 0) {
            const now = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
            if (now - t0 >= chunkBudgetMs) break;
          }
        }
        const doneSec = Math.min(dur, this.simTime - startSimTime);
        const pct = Math.min(100, Math.round((doneSec / dur) * 100));
        this._fastForwardState.progressPct = pct;
        onProgress?.(pct, doneSec, dur);
        await yieldFrame();
      }
    } finally {
      this._fastForwardState.active = false;
      this._fastForwardState.cancelRequested = false;
      this._fastForwardState.progressPct = 100;
      this._syncVehicleVisuals();
      this.crowdFlow?._sync3DVisuals?.();
      this._animateMovableNodes(0);
      this._syncVisuals();
      this.scene3d?.requestRender?.();
      const finalMetrics = this.getMetrics();
      this.onUpdate?.(finalMetrics);
      if (wasRunning) this.play();
    }
    return this.getMetrics();
  }

  tick(rawDt, bypassRunning = false, opts = {}) {
    if (!this.running && !bypassRunning) return;
    const headless = Boolean(opts?.headless);
    const liveRaf = Boolean(opts?.liveRaf);
    this._refreshNodeAccCache(false);

    let animDt = 0;
    if (liveRaf && !headless && !bypassRunning) {
      // Chia đều frameSimDt thành các bước con <= MAX_SUBSTEP_DT (0.05s) với trần 8 bước/khung hình:
      // mỗi khung hình tiến lượng thời gian đồng đều, triệt tiêu hoàn toàn nhịp giật 1-1-2 ở 4x và 0-2 ở 1x!
      const spd = Math.max(0.1, Number(this.speed) || 1);
      const MAX_STEPS_PER_FRAME = 8;
      const clampedRaw = Math.min(0.05, Math.max(0.001, Number(rawDt) || (1 / 60)));
      const frameSimDt = Math.min(MAX_SUBSTEP_DT * MAX_STEPS_PER_FRAME, clampedRaw * spd);
      const nSteps = Math.max(1, Math.min(MAX_STEPS_PER_FRAME, Math.ceil(frameSimDt / MAX_SUBSTEP_DT)));
      const subDt = frameSimDt / nSteps;
      for (let i = 0; i < nSteps; i++) {
        this._stepPhysics(subDt, i < nSteps - 1);
      }
      animDt = frameSimDt;
    } else {
      const maxRaw = headless ? 2.0 : 0.5;
      const mult = headless ? 1 : this.speed;
      const totalDt = Math.min(maxRaw, Math.max(0.001, Number(rawDt) || 0.016)) * mult;
      // Fixed sub-stepping <= 0.05s: eliminates sensor overshoot & cycle-time quantization at 4x/8x!
      const nSteps = Math.max(1, Math.ceil(totalDt / MAX_SUBSTEP_DT));
      const subDt = totalDt / nSteps;
      for (let i = 0; i < nSteps; i++) {
        this._stepPhysics(subDt, headless || i < nSteps - 1);
      }
      animDt = totalDt;
    }

    if (!headless) {
      this._animateMovableNodes(animDt);
      this._syncVisuals();
      if (this.onUpdate) {
        if (bypassRunning || !liveRaf) {
          this.onUpdate(this.getMetrics());
        } else {
          const nowTs = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
          if (nowTs - (this._lastLiveMetricsEmitTs || 0) >= 220) {
            this._lastLiveMetricsEmitTs = nowTs;
            this.onUpdate(this.getMetrics());
          }
        }
      }
    }
  }

  _pruneProcessedIds() {
    const validIds = new Set(this.items.map(it => it.id));
    for (const op of this.operators) {
      if (!op.processedIds || op.processedIds.size <= 32) continue;
      for (const id of op.processedIds) {
        if (!validIds.has(id)) op.processedIds.delete(id);
      }
    }
    for (const rb of this.robots) {
      if (!rb.processedIds || rb.processedIds.size <= 32) continue;
      for (const id of rb.processedIds) {
        if (!validIds.has(id)) rb.processedIds.delete(id);
      }
    }
  }

  _stepPhysics(dt, skipVisuals = false) {
    this.simTime += dt;
    if (this.simTime - (this._lastProcessedPruneSimT || 0) >= 20) {
      this._lastProcessedPruneSimT = this.simTime;
      this._pruneProcessedIds();
    }
    if (this.simConfig.warmupSec > 0 && !this._warmupCompleted && this.simTime >= this.simConfig.warmupSec) {
      this._captureWarmupBaseline();
    }

    const isShiftBreak = this._isShiftBreakNow();

    // Update MTBF/MTTR breakdown clocks for inline processor machines & offline stations
    for (const n of this.nodes.values()) {
      n._busyThisStep = false;
      n._blockedThisStep = false;
      if (!n.processor || this.testStations.has(n.part.id)) continue;
      if (!this._isLineActiveInSim(n.simLineKey)) continue;
      n._downThisStep = this._updateMachineDowntime(n, dt, isShiftBreak);
    }
    for (const ts of this.testStations.values()) {
      if (!this._isLineActiveInSim(ts.simLineKey)) continue;
      ts._downThisStep = this._updateMachineDowntime(ts, dt, isShiftBreak);
    }

    if (isShiftBreak) {
      for (const op of this.operators) {
        if (!this._isLineActiveInSim(op.simLineKey)) continue;
        op.downTimeSec = (op.downTimeSec || 0) + dt;
        op.activeTimeSec = (op.activeTimeSec || 0) + dt;
      }
      if (!skipVisuals) this._syncVehicleVisuals();
      return;
    }

    // Record per-OP active work/walk timers before this sub-step so Starved vs Blocked accounting sums to 100%
    if (!this._opBusyScratch) this._opBusyScratch = new Map();
    const opBusyBefore = this._opBusyScratch;
    opBusyBefore.clear();
    for (const op of this.operators) {
      op._blockedWaitingOutput = false;
      if (!this._isLineActiveInSim(op.simLineKey)) continue;
      opBusyBefore.set(op.part.id, (op.walkTimeSec || 0) + (op.pickPlaceTimeSec || 0) + (op.workTimeSec || 0));
    }
    if (!this._semiAutoBusyScratch) this._semiAutoBusyScratch = new Set();
    const semiAutoBusyOpIds = this._semiAutoBusyScratch;
    semiAutoBusyOpIds.clear();

    // 0. Cấp từng chiếc Jig 1 tại đoạn băng tải đầu chặng khi vị trí nạp đầu băng đã thông thoáng (chiếc trước đã mang SP rời đi)
    this._dispenseHeadLoopJigsIfClear(false);

    // 1. Chỉ cấp sản phẩm từ máy/kệ có sức chứa thực tế (capacity > 0) và CÒN sức chứa (storedCount > 0)!
    for (const src of this.sources) {
      const srcNode = this.nodes.get(src.partId);
      if (!srcNode || srcNode.beltStopped) continue;
      if (!this._isLineActiveInSim(srcNode.simLineKey)) continue;
      const srcCnt = this.containers.get(src.partId);
      if (!srcCnt || srcCnt.capacity <= 0 || srcCnt.storedCount <= 0) {
        if (srcCnt) srcCnt.statusText = `Hết phôi (0/${srcCnt.capacity}) · Dừng`;
        continue;
      }

      const pitch = this._getLivePitch(srcNode);
      const liveInputSec = Number(srcNode.part.inputCycleSec);
      const livePitchSec = Number(srcNode.part.pitchSec);
      let spawnPeriod;
      if (liveInputSec > 0) {
        spawnPeriod = Math.max(0.30, liveInputSec);
      } else if (srcNode.isLoader && livePitchSec > 0) {
        spawnPeriod = Math.max(0.30, livePitchSec);
      } else if (src.cycleSec) {
        spawnPeriod = Math.max(0.30, Number(src.cycleSec));
      } else {
        spawnPeriod = Math.max(0.35, pitch.pitchSec);
      }
      src.cycleSec = spawnPeriod;

      const headway = srcNode.isLoader
        ? Math.min(0.22, Math.max(0.12, srcNode.lengthM * 0.35))
        : Math.max(0.24, pitch.pitchM * 0.88);
      src.timer += dt;
      if (src.timer >= spawnPeriod) {
        // If an empty returning Jig from Up-Lifter or Line Jig Loop is at the start of this source belt, mount product directly onto it!
        const waitingReturningJig = this.items.find(
          it => it.location === 'flow' && it.kind === 'jig' && !it.reservedByOpId && it.nodeId === src.partId && it.distM < Math.max(0.55, headway * 1.6)
        );
        // Nếu chuyền đang bật Bộ Jig tuần hoàn (hasLineJigLoop): chỉ nạp sản phẩm khi có Jig trống quay về đầu chuyền (bảo toàn đúng N Jig!)
        if (srcNode.hasLineJigLoop && !waitingReturningJig) continue;
        const occupiedNearStart = !waitingReturningJig && this.items.some(
          it => it.location === 'flow' && it.nodeId === src.partId && it.distM < headway
        );
        const wipCap = Math.max(220, (this.nodes.size + this.workbenches.size + this.testStations.size) * 6);
        if (!occupiedNearStart && this.items.length < wipCap) {
          src.timer = 0;
          this.spawned += 1;
          this.inputTotal += 1;
          this._bumpLineStat(srcNode.simLineKey, 'inputTotal', 1);
          srcNode.spawnedCount = (srcNode.spawnedCount || 0) + 1;
          if (srcCnt) {
            srcCnt.storedCount = Math.max(0, srcCnt.storedCount - 1);
            srcCnt.statusText = srcCnt.storedCount <= 0
              ? `Hết phôi (0/${srcCnt.capacity}) · Dừng`
              : `Cấp tự động (${srcCnt.storedCount}/${srcCnt.capacity})`;
          }
          const withJig = srcNode.hasLineJigLoop
            ? true
            : (srcNode.part.useJig !== undefined
              ? Boolean(srcNode.part.useJig)
              : Boolean(srcNode.autoLoopJig || waitingReturningJig));
          let spawnDist = 0.05;
          let spawnJigType = srcNode.lineJigType || null;
          let spawnLoopGroupId = srcNode.lineJigGroupId || null;
          if (waitingReturningJig) {
            spawnDist = waitingReturningJig.distM;
            spawnJigType = waitingReturningJig.jigType || spawnJigType;
            spawnLoopGroupId = waitingReturningJig.loopGroupId || spawnLoopGroupId;
            this.items = this.items.filter(it => it.id !== waitingReturningJig.id);
          }
          const srcScopeKey = srcNode.streamKey || srcNode.simLineKey || '';
          const srcLineRt = this._getRoutingForLine(srcScopeKey);
          const srcInitStage = String(srcLineRt?.initialLabel || this.initialStage || 'A0').trim() || 'A0';
          this.items.push({
            id: `prd-${this._itemSeq++}`,
            kind: 'product',
            onJig: withJig,
            jigType: withJig ? (spawnJigType || 'JIG_CARRIER_01') : null,
            loopGroupId: withJig ? spawnLoopGroupId : null,
            onBeltHoldOpId: null,
            location: 'flow',
            nodeId: src.partId,
            distM: spawnDist,
            stage: srcInitStage,
            simLineKey: srcNode.simLineKey || '',
            streamKey: srcScopeKey,
            holdRemaining: 0,
            processedOnNode: null,
            bypassFlagged: false,
            waiting: false,
            worldOverride: null
          });
        }
      }
    }

    // 2. OP Pick-Process-Place State Machine + Autonomous Test Machines + Robot Jig Unloaders
    this._stepOperators(dt);
    this._stepTestStations(dt);
    this._stepRobots(dt);

    // 3. Advance 2-Level Jig Lifters (strictly bounded [0.25m, 0.80m], offsetY in [-0.55, 0.0])
    this._stepLifters(dt);

    // 4. Index flow items per node for anti-collision headway & whole-belt end-sensor stop (Wave 45D: reuse Map + array pool)
    const byNode = this._physByNodeMap || (this._physByNodeMap = new Map());
    const arrPool = this._physByNodePool || (this._physByNodePool = []);
    for (const arr of byNode.values()) {
      arr.length = 0;
      arrPool.push(arr);
    }
    byNode.clear();
    for (let ii = 0; ii < this.items.length; ii++) {
      const it = this.items[ii];
      if (it.location !== 'flow') continue;
      let arr = byNode.get(it.nodeId);
      if (!arr) {
        arr = arrPool.length ? arrPool.pop() : [];
        byNode.set(it.nodeId, arr);
      }
      arr.push(it);
    }
    for (const arr of byNode.values()) {
      if (arr.length > 1) arr.sort((a, b) => b.distM - a.distM);
      for (let i = 0; i < arr.length; i++) arr[i]._nodeSortIdx = i;
    }

    let lowStock = 0;
    for (const [nid, node] of this.nodes.entries()) {
      for (const sl of node.slots || []) {
        if ((sl.trigger_level || 0) > 0 && (byNode.get(nid) || []).length < sl.trigger_level) {
          lowStock += 1;
        }
      }
    }
    this.lowStockAlerts = lowStock;

    // Evaluate Whole-Belt Stop with multi-pass upstream cascade (independent of node insertion order!)
    // + Sliding Rail Devices (Nút ấn START & Cảm biến trượt dọc ray băng tải)
    for (const [nid, node] of this.nodes.entries()) {
      node.sensorTriggered = false;
      node.beltStopped = false;
      node.waitingForStartButton = false;
      node.railDevices = node._cachedRailDevices || normalizeAccessories(node.part.accessories, node.isReturnConveyor).railDevices || [];
      if (!node.railState) node.railState = { beltStartPulseTimer: 0, pressedAtByDevId: new Map() };

      // 1) Kiểm tra Cảm biến kích chạy (trigger_sensor): chạm sản phẩm/Jig -> tự kích chạy & nhả chốt!
      const arrNow = byNode.get(nid) || [];
      for (const dev of node.railDevices) {
        if (dev.kind !== 'trigger_sensor') continue;
        const devDistM = Math.max(0.08, Math.min(node.lengthM - 0.08, dev.posFrac * node.lengthM));
        const hitItem = arrNow.find(it =>
          Math.abs(it.distM - devDistM) <= 0.24 &&
          (!it.releasedRailIds || !it.releasedRailIds.has(dev.id))
        );
        if (hitItem) {
          this._opPressNearbyStartButton(node, hitItem.distM, hitItem);
        }
      }

      // 2) Chế độ Băng tải chờ Nút ấn START toàn đoạn (scope === 'belt'):
      // Băng hồi Jig (isReturnConveyor) không bao giờ bị khóa bởi nút START; chỉ dừng băng chính khi không có Jig-unload đang chờ xả
      const hasBeltStartGate = !node.isReturnConveyor && node.railDevices.some(
        d => (d.kind === 'start_button' || d.kind === 'trigger_sensor') && d.scope === 'belt'
      );
      if (hasBeltStartGate) {
        if (node.railState.beltStartPulseTimer > 0) {
          node.railState.beltStartPulseTimer = Math.max(0, node.railState.beltStartPulseTimer - dt);
        }
        const hasPendingBeltProduct = arrNow.some(it => it.kind === 'product');
        const beltStartBtns = node.railDevices.filter(
          d => (d.kind === 'start_button' || d.kind === 'trigger_sensor') && d.scope === 'belt'
        );
        const maxGateDist = beltStartBtns.reduce(
          (mx, d) => Math.max(mx, Math.max(0.08, Math.min(node.lengthM - 0.08, d.posFrac * node.lengthM))),
          0
        );
        const allProductsPastGate = hasPendingBeltProduct && arrNow
          .filter(it => it.kind === 'product')
          .every(it => it.distM > maxGateDist + 0.35);
        if (node.railState.beltStartPulseTimer <= 0 && !allProductsPastGate) {
          node.waitingForStartButton = true;
          node.beltStopped = true;
          node.statusNote = '⏸ Chờ OP bấm nút START';
        }
      }

      // 3) Cảm biến dừng trượt phạm vi "Cả băng" (stop_sensor, scope === 'belt')
      for (const dev of node.railDevices) {
        if (dev.kind !== 'stop_sensor' || dev.scope !== 'belt') continue;
        const devDistM = Math.max(0.08, Math.min(node.lengthM - 0.08, dev.posFrac * node.lengthM));
        const tripped = arrNow.some(it =>
          it.kind === 'product' &&
          Math.abs(it.distM - devDistM) <= 0.16 &&
          (!it.releasedRailIds || !it.releasedRailIds.has(dev.id))
        );
        if (tripped) {
          node.sensorTriggered = true;
          node.beltStopped = true;
          node.statusNote = '⛔ Cảm biến dừng giữa băng';
        }
      }

      if (node.isUnloader) {
        const uCnt = this.containers.get(nid);
        if (uCnt && uCnt.storedCount >= uCnt.capacity) {
          node.beltStopped = true;
        }
      }
    }
    const endSensorCandidates = [];
    for (const [nid, node] of this.nodes.entries()) {
      if (node.isUnloader || node.beltStopped || !this._isEndSensorActive(node)) continue;
      const arr = byNode.get(nid);
      if (arr && arr.length && arr[0].distM >= node.lengthM - 0.18) {
        endSensorCandidates.push([nid, node, arr[0]]);
      }
    }
    for (let pass = 0; pass < 16 && endSensorCandidates.length; pass++) {
      let changed = false;
      for (let ci = 0; ci < endSensorCandidates.length; ci++) {
        const [nid, node, lead] = endSensorCandidates[ci];
        if (node.beltStopped) continue;

        const targetId = node.isReturnConveyor
          ? (node.lowerNextId || node.nextPartId || (lead.kind === 'jig' ? node.horizReturnExitId : null))
          : (node.nextPartId || (lead.kind === 'jig' ? (node.horizReturnEntryId || node.virtualLoopHeadId) : null));
        if (!targetId || !this.nodes.has(targetId)) {
          // Sản phẩm NG đi tới cuối băng mở mà KHÔNG có OP NG nào nhận -> tự xả loại NG khỏi chuyền, KHÔNG làm kẹt dừng cả chuyền OK!
          const isUnhandledNg = lead.kind === 'product' &&
            normalizeLabelKey(lead.stage) === 'NG' &&
            !this._hasNgHandlerOnConveyor(node);
          if (!isUnhandledNg) {
            node.sensorTriggered = true;
            node.beltStopped = true;
            changed = true;
          }
        } else {
          const targetNode = this.nodes.get(targetId);
          const isUnhandledNgEnteringReturn =
            !node.isReturnConveyor &&
            !node.isCrossTransfer &&
            (targetNode.isReturnConveyor || targetNode.isCrossTransfer) &&
            lead.kind === 'product' &&
            normalizeLabelKey(lead.stage) === 'NG' &&
            !this._hasNgHandlerOnConveyor(node);
          const targetPitch = this._getLivePitch(targetNode);
          const entryDist = (node.isReturnConveyor && !node.isHorizontalReturn) || targetId === node.virtualLoopHeadId
            ? 0.02
            : (node.nextEntryDistM ?? 0.02);
          const minTargetGap = Math.max(0.24, targetPitch.pitchM * 0.88);
          const nextArr = byNode.get(targetId) || [];
          const entryBlocked =
            (targetNode.isLifter && targetNode.lifterMode === 'up' && node.isReturnConveyor && targetNode.lifterState?.active) ||
            (targetNode.isLifter && targetNode.lifterMode === 'down' && !node.isReturnConveyor && targetNode.lifterState?.active) ||
            (targetId !== nid && targetNode.beltStopped && !(targetNode.waitingForStartButton && !targetNode.sensorTriggered && (lead.kind === 'jig' || isUnhandledNgEnteringReturn))) ||
            nextArr.some(o => o !== lead && Math.abs(o.distM - entryDist) < minTargetGap);
          if (entryBlocked && targetId !== node.virtualLoopHeadId) {
            node.sensorTriggered = true;
            node.beltStopped = true;
            if (targetNode.waitingForStartButton) node.waitingForStartButton = true;
            changed = true;
          }
        }
      }
      if (!changed) break;
    }

    // Phá khóa chết vòng băng tải khép kín 100%: nếu mọi đoạn trong vòng đều dừng chỉ vì cảm biến đầu-đuôi chờ nhau (không phải nút START hay Unloader đầy),
    // mở đồng bộ cả vòng để các phôi di chuyển tuần hoàn đều nhịp!
    for (const [nid, node] of this.nodes.entries()) {
      if (!node._inClosedConveyorRing || !node.beltStopped || !node.sensorTriggered || node.waitingForStartButton) continue;
      const ringIds = node._closedRingMembers || [];
      if (ringIds.length < 2) continue;
      let allRingSensorLocked = true;
      for (let ri = 0; ri < ringIds.length; ri++) {
        const rn = this.nodes.get(ringIds[ri]);
        if (!rn || !rn.beltStopped || !rn.sensorTriggered || rn.waitingForStartButton || rn.isDown || rn._downThisStep) {
          allRingSensorLocked = false;
          break;
        }
      }
      if (allRingSensorLocked) {
        for (let ri = 0; ri < ringIds.length; ri++) {
          const rn = this.nodes.get(ringIds[ri]);
          if (rn) {
            rn.beltStopped = false;
            rn.sensorTriggered = false;
          }
        }
      }
    }

    // Pre-index Operators, Merge-zone hold lines, Jig-loader conveyors & Active Offline Test claims in O(N)
    const opById = new Map();
    const mergeHoldLinesByNode = new Map();
    const jigLoaderHoldByNode = new Map();
    for (let oi = 0; oi < this.operators.length; oi++) {
      const o = this.operators[oi];
      opById.set(o.part.id, o);
      if (o.heldItemId) {
        const stName = o.state;
        if (
          stName === 'TEST_WAIT_PLACE' || stName === 'TEST_RETURN_PLACE' ||
          stName === 'STN_WAIT_PLACE' || stName === 'STN_PLACE' ||
          stName === 'STN_WAIT_TRANSFER' || stName === 'STN_PLACE_TRANSFER'
        ) {
          const isXfer = stName === 'STN_WAIT_TRANSFER' || stName === 'STN_PLACE_TRANSFER';
          const dropId = isXfer ? o.transferTarget?.conveyorId : (o.activeDropConvId || o.targetConveyorId);
          if (dropId) {
            const dropNode = this.nodes.get(dropId);
            const mergeD = isXfer
              ? (o.activeDropDistM ?? o.transferTarget?.dropDistM ?? o.placeDistM)
              : (o.activeDropDistM ?? o.placeDistM);
            // When transferring onto an empty Jig at the head of a Jig-loop conveyor,
            // do not freeze newly placed products at 0.05m (they must advance forward so returning empty Jigs can enter).
            const skipJigHeadHold = Boolean(isXfer && dropNode?.hasLineJigLoop && mergeD <= 0.45);
            if (!skipJigHeadHold) {
              const holdLine = Math.max(0.05, mergeD - 0.30);
              let hArr = mergeHoldLinesByNode.get(dropId);
              if (!hArr) { hArr = []; mergeHoldLinesByNode.set(dropId, hArr); }
              hArr.push(holdLine);
            }
          }
        }
      }
      if (o.targetConveyorId && !jigLoaderHoldByNode.has(o.targetConveyorId)) {
        const tNode = this.nodes.get(o.targetConveyorId);
        if (tNode) {
          const isLoader = (o.role === 'input' && (o.useJig || tNode.hasLineJigLoop)) ||
            (tNode.hasLineJigLoop && (Boolean(o.benchId) || (o.inputContainerIds?.length > 0) || (o.heldItemId && (o.state === 'STN_WAIT_PLACE' || o.state === 'STN_PLACE' || o.state === 'TEST_WAIT_PLACE' || o.state === 'TEST_RETURN_PLACE'))));
          if (isLoader) {
            jigLoaderHoldByNode.set(o.targetConveyorId, o.transferTarget?.conveyorId === o.targetConveyorId ? o.transferTarget.dropDistM : o.placeDistM);
          }
        }
      }
      if (o.isAutoLifterUnloader && o.transferTarget?.conveyorId && !jigLoaderHoldByNode.has(o.transferTarget.conveyorId)) {
        const xNode = this.nodes.get(o.transferTarget.conveyorId);
        if (xNode?.hasLineJigLoop) {
          jigLoaderHoldByNode.set(o.transferTarget.conveyorId, o.transferTarget.dropDistM);
        }
      }
    }
    for (let ri = 0; ri < this.robots.length; ri++) {
      const rb = this.robots[ri];
      const cid = rb.transferTarget?.conveyorId;
      if (cid && !jigLoaderHoldByNode.has(cid)) {
        const xNode = this.nodes.get(cid);
        if (xNode?.hasLineJigLoop) {
          jigLoaderHoldByNode.set(cid, rb.transferTarget.dropDistM);
        }
      }
    }
    const busyTsByCodeKey = new Set();
    const busyTsByOpId = new Set();
    for (const ts of this.testStations.values()) {
      if (!ts.itemId && !ts.claimedByOpId) continue;
      if (ts.claimedByOpId) busyTsByOpId.add(ts.claimedByOpId);
      if (ts.linkedOpId) busyTsByOpId.add(ts.linkedOpId);
      if (ts.codeKey) busyTsByCodeKey.add(ts.codeKey);
    }

    let blockedNow = 0;
    let sensorStoppedNow = 0;
    const nextItems = [];

    for (const it of this.items) {
      if (it.location === 'op' || it.location === 'lifter_ride' || it.location === 'test_machine' || it.location === 'bench') {
        nextItems.push(it);
        continue;
      }

      if (it.location === 'dropped_floor') {
        nextItems.push(it);
        continue;
      }

      if (it.location === 'falling') {
        if (!it.worldOverride) continue;
        it.vy = (it.vy || 0) - 9.81 * dt;
        it.worldOverride.x += (it.vx || 0) * dt;
        it.worldOverride.z += (it.vz || 0) * dt;
        it.worldOverride.y += it.vy * dt;
        it.rotY = (it.rotY || 0) + (it.spinY || 1.5) * dt;
        const floorY = (it.floorY ?? 0) + 0.016 + (it.pileY || 0);
        if (it.worldOverride.y <= floorY) {
          it.worldOverride.y = floorY;
          if (!it.bounced && Math.abs(it.vy) > 0.85) {
            it.vy = -it.vy * 0.24;
            it.vx = (it.vx || 0) * 0.42;
            it.vz = (it.vz || 0) * 0.42;
            it.bounced = true;
          } else {
            it.vy = 0;
            it.vx = 0;
            it.vz = 0;
            it.location = 'dropped_floor';
          }
        }
        nextItems.push(it);
        continue;
      }

      const node = this.nodes.get(it.nodeId);
      if (!node) continue;
      if (!this._isLineActiveInSim(node.simLineKey)) {
        nextItems.push(it);
        continue;
      }

      // If the whole conveyor belt is stopped, freeze products and waiting Jigs cleanly (only exiting-to-return Jigs heading off the tail into a return loop may clear)
      if (node.beltStopped) {
        if (!(node.waitingForStartButton && !node.sensorTriggered && it.kind === 'jig' && (node.isReturnConveyor || it.exitingToReturn || (!node.hasLineJigLoop && !it.loopGroupId)))) {
          it.waiting = true;
          blockedNow += 1;
          if (it.distM >= node.lengthM - 0.20) sensorStoppedNow += 1;
          nextItems.push(it);
          continue;
        }
      }

      const nodePitch = this._getLivePitch(node);
      const baseHeadway = node.isTunnelOven
        ? Math.min(0.28, Math.max(0.18, nodePitch.pitchM * 0.75))
        : Math.max(0.24, nodePitch.pitchM * 0.90);
      const jigSpecLenM = (it.kind === 'jig' || it.onJig) && it.jigType && LINE_JIG_BY_ID[it.jigType]
        ? ((Number(LINE_JIG_BY_ID[it.jigType].dimsM?.[0]) || 0) + 0.06)
        : 0;
      const minHeadway = Math.max(baseHeadway, jigSpecLenM);

      // Quét & giải phóng khóa reservedByOpId mồ côi trên Jig trống; nếu OP đang giữ để nạp hàng -> giữ Jig đứng yên tại vị trí đặt!
      let heldByReservedOp = false;
      if (it.kind === 'jig' && it.reservedByOpId) {
        const resOp = opById.get(it.reservedByOpId);
        const stillValid = resOp &&
          resOp.claimedBeltJigId === it.id &&
          resOp.state !== 'IDLE' &&
          resOp.state !== 'WALK_HOME';
        if (!stillValid) {
          it.reservedByOpId = null;
        } else {
          const dropD = resOp.activeDropDistM ?? resOp.placeDistM ?? it.distM;
          if (Math.abs(it.distM - dropD) <= 0.14 || it.distM >= dropD) {
            heldByReservedOp = true;
          }
        }
      }

      // If held in place on the belt by an OP working directly on the Jig, freeze ONLY this item
      if (it.onBeltHoldOpId) {
        const candHoldOp = opById.get(it.onBeltHoldOpId);
        const holdingOp = (candHoldOp && (candHoldOp.state === 'WORKING_ON_BELT' || candHoldOp.state === 'WALKING')) ? candHoldOp : null;
        if (holdingOp) {
          it.waiting = false;
          nextItems.push(it);
          continue;
        }
        it.onBeltHoldOpId = null;
      }

      // Processing inside MCH_* / automated inline cell (KHÔNG xử lý Jig trống & chỉ chạy khi máy ở chế độ Inline!)
      const ownedByTestStation = this.testStations.has(node.part.id);
      if (node.processor && !ownedByTestStation && it.kind !== 'jig' && it.processedOnNode !== it.nodeId) {
        const mid = node.lengthM * 0.5;
        if (it.distM >= mid - 0.04) {
          if (node.isDown || node._downThisStep) {
            it.distM = mid;
            it.waiting = true;
            blockedNow += 1;
            nextItems.push(it);
            continue;
          }
          // Thiết bị BÁN TỰ ĐỘNG (semi_auto): BẮT BUỘC phải link với công nhân (OP) mới được chạy!
          let semiAutoOp = null;
          if (node.isSemiAuto) {
            const linkedOpId = node.part.linkedOpId || null;
            semiAutoOp = linkedOpId ? opById.get(linkedOpId) : null;
            if (!semiAutoOp) {
              node.waitingForOp = true;
              node._blockedThisStep = true;
              node.statusNote = 'Chờ gán OP vận hành';
              it.distM = mid;
              it.waiting = true;
              blockedNow += 1;
              nextItems.push(it);
              continue;
            }
            const midPt = this._sampleSpline(node.worldPts, node.cum, mid);
            const opDist = Math.hypot(semiAutoOp.curPos.x - midPt.x, semiAutoOp.curPos.z - midPt.z);
            const reachLim = (semiAutoOp.reachM || OP_ARM_REACH_M) + 0.45;
            if (opDist > reachLim) {
              node.waitingForOp = true;
              node._blockedThisStep = true;
              node.statusNote = 'OP đang tới máy';
              if (semiAutoOp.state === 'IDLE') {
                const dx = semiAutoOp.curPos.x - midPt.x;
                const dz = semiAutoOp.curPos.z - midPt.z;
                const d = Math.hypot(dx, dz) || 1;
                const stopD = Math.max(0.58, reachLim * 0.65);
                const rawGoal = { x: midPt.x + (dx / d) * stopD, y: semiAutoOp.curPos.y, z: midPt.z + (dz / d) * stopD };
                semiAutoOp.walkGoal = semiAutoOp.simLineKey
                  ? this.lineIndex.clampWorldPosToLine(rawGoal, semiAutoOp.simLineKey, semiAutoOp.part.levelId || 'lv-1', 0.14)
                  : rawGoal;
                semiAutoOp.walkFaceTarget = midPt;
                semiAutoOp.walkNextState = 'IDLE';
                semiAutoOp.walkNextTimer = 0;
                semiAutoOp.state = 'WALKING';
              }
              it.distM = mid;
              it.waiting = true;
              blockedNow += 1;
              nextItems.push(it);
              continue;
            }
            node.waitingForOp = false;
            node.statusNote = 'OP đang vận hành';
            semiAutoOp.faceTarget = midPt;
            semiAutoBusyOpIds.add(semiAutoOp.part.id);
          }

          const ruleKey = String(node.part.stationCode || node.part.testCode || '').trim();
          const procScopeKey = it.streamKey || node.streamKey || node.simLineKey || '';
          const nodeLineRt = this._getRoutingForLine(procScopeKey);
          const procRule = ruleKey ? resolveOpRoutingRule(nodeLineRt, ruleKey, procScopeKey) : { matched: false };
          const stageOk = !procRule.matched || this._matchesRuleInput(procRule, it.stage);
          const evalInlineDecisionFail = (seq) => {
            if (procRule.matched && procRule.nodeType === 'decision') {
              const rate = Math.max(0, Math.min(100, Number(procRule.passRatePct ?? 100)));
              const isOk = rate >= 100 || (rate > 0 && (
                this.simConfig.stochasticMode
                  ? (this._rand() * 100) < rate
                  : Math.floor((seq * rate) / 100) > Math.floor(((seq - 1) * rate) / 100)
              ));
              if (!isOk) return true;
            }
            return this._rollFailPct(node.part.failRatePct ?? 0, seq);
          };
          if (!stageOk) {
            it.processedOnNode = it.nodeId;
          } else if (node.isTunnelOven) {
            // Tunnel ovens convey boards continuously at lengthM / cycleTime without halting in the middle
            node._busyThisStep = true;
            it.processedOnNode = it.nodeId;
            node.testedCount = (node.testedCount || 0) + 1;
            const tunnelFail = evalInlineDecisionFail(node.testedCount);
            if (tunnelFail) {
              it.stage = procRule.ngOutputStage || 'NG';
              node.failCount = (node.failCount || 0) + 1;
              this.ngTotal += 1;
              this._bumpLineStat(node.simLineKey || it.simLineKey, 'ngTotal', 1);
            } else if (procRule.matched) {
              it.stage = procRule.outputStage;
            }
            if (node.isTestMachine || procRule.nodeType === 'decision') {
              this.testTotal += 1;
              this._bumpLineStat(node.simLineKey || it.simLineKey, 'testTotal', 1);
            }
          } else {
            node._busyThisStep = true;
            if (it.holdRemaining <= 0) {
              const baseProcSec = Math.max(0.2, Number(node.part.cycleTimeSec || node.part.testTimeSec || node.processor.cycle_time_s || 2.0));
              it.holdRemaining = this._sampleCycleTime(baseProcSec, node.part.efficiencyPct ?? 100);
            }
            it.holdRemaining -= dt;
            if (it.holdRemaining > 0) {
              it.distM = mid;
              it.waiting = false;
              if (!node.isSemiAuto) node.statusNote = 'Đang chạy Inline';
              nextItems.push(it);
              continue;
            }
            it.processedOnNode = it.nodeId;
            node.testedCount = (node.testedCount || 0) + 1;
            if (!node.isSemiAuto) node.statusNote = 'Inline · Sẵn sàng';
            const inlineFail = evalInlineDecisionFail(node.testedCount);
            if (inlineFail) {
              it.stage = procRule.ngOutputStage || 'NG';
              node.failCount = (node.failCount || 0) + 1;
              this.ngTotal += 1;
              this._bumpLineStat(node.simLineKey || it.simLineKey, 'ngTotal', 1);
            } else if (procRule.matched) {
              it.stage = procRule.outputStage;
            }
            if (node.isTestMachine || procRule.nodeType === 'decision') {
              this.testTotal += 1;
              this._bumpLineStat(node.simLineKey || it.simLineKey, 'testTotal', 1);
            }
            if (semiAutoOp) {
              semiAutoOp.opDone = (semiAutoOp.opDone || 0) + 1;
              this.opCompleted += 1;
            }
          }
        }
      } else if (node.processor && !ownedByTestStation && node.isTunnelOven && it.kind !== 'jig') {
        node._busyThisStep = true;
      }

      // Lifter Down dispatch (runs visibly even if OP didn't pre-unload or return belt is standalone!)
      let lifterClampMax = null;
      if (node.isLifter && node.lifterMode === 'down') {
        const mid = node.lengthM * 0.5;
        if (it.kind === 'jig' && it.distM >= mid - 0.05) {
          if (!node.lifterState.active) {
            it.location = 'lifter_ride';
            it.waiting = false;
            this._startLifterCycle(node, 'down_carry_jig', it);
            this.jigsReleased += 1;
            this._bumpLineStat(node.simLineKey || it.simLineKey, 'jigsReleased', 1);
            nextItems.push(it);
            continue;
          }
          lifterClampMax = mid - 0.04;
        } else if (it.kind === 'product' && it.processedOnNode !== it.nodeId && it.distM >= mid - 0.04) {
          if (node.lifterState.active) {
            lifterClampMax = mid - 0.04;
          } else if (node.nextPartId) {
            it.processedOnNode = it.nodeId;
            // Product continues along upper conveyor while Jig separates and lowers to return belt
            if (it.onJig) {
              it.onJig = false;
              this.jigsReleased += 1;
              this._bumpLineStat(node.simLineKey || it.simLineKey, 'jigsReleased', 1);
              this._startLifterCycle(node, 'down_spawn_jig', null, {
                jigType: it.jigType || node.lineJigType || 'JIG_CARRIER_01',
                loopGroupId: it.loopGroupId || node.lineJigGroupId || null,
                simLineKey: node.simLineKey || it.simLineKey || ''
              });
            }
          } else if (it.onJig && normalizeLabelKey(it.stage) === 'NG' && !this._hasNgHandlerOnConveyor(node)) {
            // Unhandled NG reject on Jig reaching end-of-line Down Lifter -> eject NG & lower empty Jig cleanly into return loop!
            const jToken = {
              id: `jig-${this._itemSeq++}`,
              kind: 'jig',
              jigType: it.jigType || node.lineJigType || 'JIG_CARRIER_01',
              loopGroupId: it.loopGroupId || node.lineJigGroupId || null,
              location: 'lifter_ride',
              nodeId: node.part.id,
              distM: mid,
              stage: 'JIG',
              simLineKey: node.simLineKey || it.simLineKey || '',
              holdRemaining: 0,
              processedOnNode: null,
              waiting: false,
              worldOverride: null
            };
            this.jigsReleased += 1;
            this._bumpLineStat(node.simLineKey || it.simLineKey, 'jigsReleased', 1);
            this._startLifterCycle(node, 'down_carry_jig', jToken);
            nextItems.push(jToken);
            continue;
          } else if (it.onJig) {
            // Lifter Down cuối chuyền KHÔNG tự ăn sản phẩm thành Thành phẩm (Output):
            // Dừng chờ OP Output hoặc Robot lấy sản phẩm khỏi Jig trước khi hạ Jig trống xuống băng hồi!
            lifterClampMax = mid - 0.04;
            it.waiting = true;
            node.statusNote = 'Chờ lấy SP khỏi Jig';
          } else {
            it.processedOnNode = it.nodeId;
            // Non-Jig item entering standalone/end Down Lifter -> visibly lower platform
            it.location = 'lifter_ride';
            it.waiting = false;
            this._startLifterCycle(node, 'down_carry_item', it);
            nextItems.push(it);
            continue;
          }
        }
      }

      let maxDist = node.lengthM;
      if (lifterClampMax !== null) {
        maxDist = Math.min(maxDist, lifterClampMax);
      }
      if (node.isStopper && this.stopperStates.get(node.part.id)) {
        maxDist = Math.min(maxDist, node.lengthM * 0.5);
      }

      // Chốt giữ từng sản phẩm (trên Jig hoặc trần) tại vị trí Cảm biến dừng trượt hoặc Nút ấn START (scope === 'jig').
      // Lưu ý: Jig trống đang quay vòng (kind === 'jig') KHÔNG bị chặn giữa đường bởi chốt dừng công đoạn (chỉ giữ nhẹ tại điểm nạp của OP Input phía dưới).
      it.stoppedByRailId = null;
      if (node.railDevices?.length && it.kind === 'product') {
        for (const dev of node.railDevices) {
          if (dev.kind !== 'stop_sensor' && dev.kind !== 'start_button') continue;
          if (dev.scope === 'belt' && dev.kind === 'start_button') continue; // scope='belt' đã khóa toàn băng ở trên
          if (it.releasedRailIds?.has(dev.id)) continue;
          const devDistM = Math.max(0.08, Math.min(node.lengthM - 0.08, dev.posFrac * node.lengthM));
          if (it.distM <= devDistM + 0.12) {
            if (devDistM < maxDist) {
              maxDist = devDistM;
              if (it.distM >= devDistM - 0.08) {
                it.stoppedByRailId = dev.id;
              }
            }
          }
        }
      }

      // Merge-zone yield: when an OP is actively placing a finished/tested product onto this conveyor,
      // upstream oncoming products yield 28cm behind the OP's placement slot so OP never livelocks!
      if (it.kind === 'product' && !node.isReturnConveyor && !node.isLifter) {
        const holdLines = mergeHoldLinesByNode.get(node.part.id);
        if (holdLines) {
          for (let hi = 0; hi < holdLines.length; hi++) {
            const holdLine = holdLines[hi];
            if (it.distM <= holdLine + 1e-4 && holdLine < maxDist) {
              maxDist = holdLine;
            }
          }
        }
      }

      // Quy tắc Jig trên băng tải làm việc chính: Jig rỗng KHÔNG BAO GIỜ chạy dọc chuyền khi chưa có sản phẩm nằm trên!
      // (Chỉ nhích nhẹ từ cửa ra Lifter nâng/băng hồi ngang tới đúng điểm nạp `holdD` rồi dừng đứng yên tuyệt đối; riêng vỏ Jig vừa dỡ cuối chặng `exitingToReturn` được trượt nốt vào Lifter hạ / băng hồi).
      let freezeEmptyWorkingJig = false;
      if (it.kind === 'jig' && !node.isReturnConveyor && !node.isLifter && !node.isCrossTransfer) {
        const hasLoaderHold = jigLoaderHoldByNode.has(node.part.id);
        let holdD = hasLoaderHold ? jigLoaderHoldByNode.get(node.part.id) : null;
        if (!hasLoaderHold && it.loopGroupId && this.lineJigGroups?.has(it.loopGroupId)) {
          const grpInfo = this.lineJigGroups.get(it.loopGroupId);
          if (grpInfo?.headNodeId === node.part.id && Number.isFinite(grpInfo.spawnDistM)) {
            holdD = grpInfo.spawnDistM;
          }
        }
        const hasJigLoadingContext = Boolean(
          node.hasLineJigLoop || it.loopGroupId || hasLoaderHold || it.parkForOpId
        );

        if (it.parkForOpId) {
          const parkOp = opById.get(it.parkForOpId);
          let hasPendingOffline = false;
          if (parkOp) {
            if (parkOp.heldItemId || busyTsByOpId.has(parkOp.part.id)) {
              hasPendingOffline = true;
            } else if (parkOp.machineLabelKeys?.size && busyTsByCodeKey.size) {
              for (const ck of parkOp.machineLabelKeys) {
                if (busyTsByCodeKey.has(ck)) { hasPendingOffline = true; break; }
              }
            }
          }
          if (hasPendingOffline) {
            const pDist = Math.min(node.lengthM - 0.20, Number.isFinite(it.parkDistM) ? it.parkDistM : (parkOp.placeDistM + 0.35));
            if (it.distM < pDist - 0.015) {
              maxDist = Math.min(maxDist, pDist);
            } else {
              freezeEmptyWorkingJig = true;
            }
          } else {
            it.parkForOpId = null;
            it.parkDistM = null;
            freezeEmptyWorkingJig = hasJigLoadingContext && !it.exitingToReturn;
          }
        } else if (hasJigLoadingContext && !it.exitingToReturn) {
          if (holdD !== null && it.distM < holdD - 0.015) {
            maxDist = Math.min(maxDist, holdD);
          } else {
            freezeEmptyWorkingJig = true;
          }
        }
      }
      // Hold empty Jigs on a separate unlinked return belt near pick end so OP Input can walk & pick them
      if (it.kind === 'jig' && node.isReturnConveyor && node.jigStreamMode === 'separate' && !node.lowerNextId && !node.nextPartId && !node.horizReturnExitId) {
        maxDist = Math.min(maxDist, node.lengthM - 0.18);
      }

      const endSensorOn = this._isEndSensorActive(node);
      let targetId = node.isReturnConveyor
        ? (node.lowerNextId || node.nextPartId || (it.kind === 'jig' ? node.horizReturnExitId : null))
        : (node.nextPartId || (it.kind === 'jig' ? (node.horizReturnEntryId || node.virtualLoopHeadId) : null));
      const isUnhandledNgAtOpenEnd = !targetId &&
        it.kind === 'product' &&
        normalizeLabelKey(it.stage) === 'NG' &&
        !this._hasNgHandlerOnConveyor(node);
      const isHorizJigReturnEndStop = (node.isHorizontalReturn || node.isCrossTransfer) &&
        (it.kind === 'jig' || (it.kind === 'product' && it.onJig));
      if ((endSensorOn || node.isManualPush || isHorizJigReturnEndStop || (it.kind === 'jig' && it.loopGroupId)) && !targetId && !isUnhandledNgAtOpenEnd) {
        maxDist = Math.min(maxDist, node.lengthM - 0.16);
      }

      const arr = byNode.get(it.nodeId) || [];
      const idx = (typeof it._nodeSortIdx === 'number' && arr[it._nodeSortIdx] === it) ? it._nodeSortIdx : arr.indexOf(it);
      if (idx > 0) {
        maxDist = Math.min(maxDist, arr[idx - 1].distM - minHeadway);
      }

      let liveSpeed = (heldByReservedOp || freezeEmptyWorkingJig) ? 0 : this._getLiveSpeed(node);
      let stepDelta = liveSpeed * dt;
      if (node.isManualPush) {
        // Thủ công hoàn toàn: chỉ trượt khi có xung đẩy tay (manualPushRemainM > 0)
        const rem = Math.max(0, Number(it.manualPushRemainM || 0));
        if (rem > 1e-4) {
          liveSpeed = 0.58;
          stepDelta = Math.min(rem, liveSpeed * dt);
          it.manualPushRemainM = Math.max(0, rem - stepDelta);
          // Nếu chạm sản phẩm phía trước trên cùng băng tải thủ công -> truyền lực đẩy nối đuôi!
          if (idx > 0 && it.distM + stepDelta >= maxDist - 0.01 && arr[idx - 1]) {
            arr[idx - 1].manualPushRemainM = Math.max(arr[idx - 1].manualPushRemainM || 0, Math.max(0.18, it.manualPushRemainM + stepDelta));
          }
        } else {
          liveSpeed = 0;
          stepDelta = 0;
        }
      }
      const nextDist = it.distM + stepDelta;
      if (nextDist >= node.lengthM - 0.01 && maxDist >= node.lengthM - 0.01) {
        if (targetId && this.nodes.has(targetId)) {
          const targetNode = this.nodes.get(targetId);

          // Smooth Lifter Entry for DOWN Lifter (empty Jig rolls smoothly from belt end onto Lifter platform!)
          if (targetNode.isLifter && targetNode.lifterMode === 'down' && it.kind === 'jig') {
            if (!targetNode.lifterState.active) {
              it.nodeId = targetId;
              it.location = 'lifter_ride';
              it.waiting = false;
              this._startLifterCycle(targetNode, 'down_carry_jig', it);
              this.jigsReleased += 1;
              this._bumpLineStat(targetNode.simLineKey || it.simLineKey, 'jigsReleased', 1);
              nextItems.push(it);
            } else {
              it.distM = node.lengthM - 0.03;
              it.waiting = true;
              if (endSensorOn) { node.sensorTriggered = true; node.beltStopped = true; sensorStoppedNow += 1; }
              blockedNow += 1;
              nextItems.push(it);
            }
            continue;
          }

          // Smooth Lifter Entry for UP Lifter from lower return track (0.25m -> 0.80m)
          if (targetNode.isLifter && targetNode.lifterMode === 'up' && node.isReturnConveyor) {
            if (!targetNode.lifterState.active) {
              it.nodeId = targetId;
              it.location = 'lifter_ride';
              it.waiting = false;
              this._startLifterCycle(targetNode, 'up_carry_jig', it);
              nextItems.push(it);
            } else {
              it.distM = node.lengthM - 0.03;
              it.waiting = true;
              if (endSensorOn) { node.sensorTriggered = true; node.beltStopped = true; sensorStoppedNow += 1; }
              blockedNow += 1;
              nextItems.push(it);
            }
            continue;
          }

          const targetPitch = this._getLivePitch(targetNode);
          const entryDist = (node.isReturnConveyor && !node.isHorizontalReturn) || targetId === node.virtualLoopHeadId
            ? 0.02
            : (node.nextEntryDistM ?? 0.02);
          const minTargetGap = Math.max(0.24, targetPitch.pitchM * 0.88);
          const nextArr = byNode.get(targetId) || [];
          const nextBlocked = (targetId !== it.nodeId && targetNode.beltStopped) ||
            nextArr.some(o => o !== it && Math.abs(o.distM - entryDist) < minTargetGap);
          const isUnhandledNgEnteringReturn =
            !node.isReturnConveyor &&
            !node.isCrossTransfer &&
            (targetNode.isReturnConveyor || targetNode.isCrossTransfer) &&
            it.kind === 'product' &&
            normalizeLabelKey(it.stage) === 'NG' &&
            !this._hasNgHandlerOnConveyor(node);
          if (isUnhandledNgEnteringReturn) {
            if (!nextBlocked) {
              // Xả loại sản phẩm NG không có OP thu NG trước khi rẽ vào băng hồi Jig ngang, trả vỏ Jig rỗng sạch về vòng tuần hoàn!
              if (it.onJig) {
                const jToken = {
                  id: `jig-${this._itemSeq++}`,
                  kind: 'jig',
                  jigType: it.jigType || node.lineJigType || 'JIG_CARRIER_01',
                  loopGroupId: it.loopGroupId || node.lineJigGroupId || null,
                  location: 'flow',
                  nodeId: targetId,
                  distM: entryDist,
                  stage: 'JIG',
                  simLineKey: targetNode.simLineKey || node.simLineKey || it.simLineKey || '',
                  holdRemaining: 0,
                  processedOnNode: null,
                  waiting: false,
                  exitingToReturn: true,
                  worldOverride: null
                };
                this.jigsReleased += 1;
                this._bumpLineStat(node.simLineKey || it.simLineKey, 'jigsReleased', 1);
                nextItems.push(jToken);
              }
            } else {
              it.distM = node.lengthM - 0.02;
              it.waiting = true;
              if (endSensorOn) { node.sensorTriggered = true; node.beltStopped = true; sensorStoppedNow += 1; }
              blockedNow += 1;
              nextItems.push(it);
            }
          } else if (!nextBlocked) {
            it.nodeId = targetId;
            it.distM = entryDist;
            it.holdRemaining = 0;
            it.processedOnNode = null;
            it.waiting = false;
            if (it.kind === 'jig' && (targetId === node.virtualLoopHeadId || (node.isReturnConveyor && !targetNode.isReturnConveyor && !targetNode.isLifter) || (node.isCrossTransfer && !targetNode.isReturnConveyor && !targetNode.isCrossTransfer && !targetNode.isLifter))) {
              it.exitingToReturn = false;
            }
            nextItems.push(it);
          } else {
            it.distM = node.lengthM - 0.02;
            it.waiting = true;
            if (endSensorOn && targetId !== node.virtualLoopHeadId) { node.sensorTriggered = true; node.beltStopped = true; sensorStoppedNow += 1; }
            blockedNow += 1;
            nextItems.push(it);
          }
        } else if (node.isUnloader) {
          // Dedicated Unloader Magazine absorbs finished PCBs into its rack
          const uCnt = this.containers.get(node.part.id);
          if (uCnt && uCnt.storedCount < uCnt.capacity) {
            uCnt.storedCount += 1;
            if (uCnt.packedItems.length < uCnt.visualCap) {
              uCnt.packedItems.push({
                stage: it.stage,
                pos: uCnt.getSlotWorld(uCnt.packedItems.length),
                rotY: -degToRad(node.part.rotDeg || 0)
              });
            }
            uCnt.statusText = uCnt.storedCount >= uCnt.capacity
              ? `Đầy (${uCnt.capacity}/${uCnt.capacity}) · Dừng`
              : `Thu phôi (${uCnt.storedCount}/${uCnt.capacity})`;
          }
          if (it.kind === 'product') {
            if (this.finalStage && !it.bypassFlagged && normalizeLabelKey(it.stage) !== normalizeLabelKey(this.finalStage)) {
              it.bypassFlagged = true;
              this.bypassedCount += 1;
            }
            this.completed += 1;
            this._bumpLineStat(node.simLineKey || it.simLineKey, 'outputTotal', 1);
          }
        } else if (isUnhandledNgAtOpenEnd && endSensorOn) {
          // Sản phẩm NG không có trạm thu NG -> xả loại sạch cuối chuyền (giữ lại Jig nếu đang mang Jig để bảo toàn Jig!)
          if (it.onJig) {
            const retConv = node.horizReturnEntryId ? this.nodes.get(node.horizReturnEntryId) : null;
            this._releaseEmptyJigFromItem(it, node, retConv, null, { forceKeepOnConv: !retConv });
          }
          // Item is cleanly rejected off the end of the line (already counted in ngTotal at Test/Station)
        } else {
          // Open end reached with endSensor OFF -> product/jig FALLS OFF onto the factory floor!
          const wps = node.worldPts;
          const exitPt = wps[wps.length - 1];
          const prevPt = wps[Math.max(0, wps.length - 2)];
          const segDx = exitPt.x - prevPt.x;
          const segDz = exitPt.z - prevPt.z;
          const segL = Math.hypot(segDx, segDz) || 1;
          const tx = segDx / segL;
          const tz = segDz / segL;
          const nx = -tz;
          const nz = tx;

          const dropIdx = this.droppedCount;
          this.droppedCount += 1;
          if (it.kind === 'product' && this.finalStage && !it.bypassFlagged && normalizeLabelKey(it.stage) !== normalizeLabelKey(this.finalStage)) {
            it.bypassFlagged = true;
            this.bypassedCount += 1;
          }

          const spreadLat = (((dropIdx * 7) % 11) - 5) * 0.028;
          const spreadFwd = ((dropIdx * 3) % 5) * 0.026;
          const launchV = Math.max(0.34, Math.min(1.35, liveSpeed * 1.15)) + spreadFwd;
          const floorY = this._getRealLevelElevMm(node.part.levelId || 'lv-1') * 0.001;

          // Slight pile offset if items already dropped near this exact conveyor exit
          const nearbyFloorCount = nextItems.filter(
            o => o.location === 'dropped_floor' && o.worldOverride &&
                 Math.hypot(o.worldOverride.x - (exitPt.x + tx * 0.25), o.worldOverride.z - (exitPt.z + tz * 0.25)) < 0.45
          ).length;

          it.location = 'falling';
          it.waiting = false;
          it.onBeltHoldOpId = null;
          it.floorY = floorY;
          it.pileY = Math.min(0.24, Math.floor(nearbyFloorCount / 4) * 0.036);
          it.vx = tx * launchV + nx * spreadLat;
          it.vz = tz * launchV + nz * spreadLat;
          it.vy = 0.04;
          it.bounced = false;
          it.rotY = -degToRad(node.part.rotDeg || 0);
          it.spinY = (((dropIdx * 5) % 7) - 3) * 0.85;
          it.worldOverride = { x: exitPt.x + tx * 0.04, y: exitPt.y, z: exitPt.z + tz * 0.04 };
          nextItems.push(it);
        }
      } else {
        const clamped = Math.max(it.distM, Math.min(maxDist, nextDist));
        const atEndSensor = endSensorOn && !targetId && clamped >= node.lengthM - 0.17;
        if (atEndSensor) {
          node.sensorTriggered = true;
          node.beltStopped = true;
          sensorStoppedNow += 1;
        }
        it.waiting = freezeEmptyWorkingJig || (clamped <= it.distM + 1e-4 && (node.isStopper || idx > 0 || atEndSensor || lifterClampMax !== null || Boolean(it.stoppedByRailId)));
        if (it.waiting && !freezeEmptyWorkingJig) blockedNow += 1;
        it.distM = clamped;
        nextItems.push(it);
      }
    }

    // Dừng chuyển động mặt băng tải làm việc chính của vòng Jig khi trên đoạn băng đó chưa có sản phẩm nào đang chạy (chỉ có vỏ Jig rỗng đứng chờ nạp hoặc trống)
    if (!this._movingFlowNodesScratch) this._movingFlowNodesScratch = new Set();
    const movingFlowNodes = this._movingFlowNodesScratch;
    movingFlowNodes.clear();
    for (let i = 0; i < nextItems.length; i++) {
      const it = nextItems[i];
      if (it.location === 'flow' && (it.kind === 'product' || (it.kind === 'jig' && !it.waiting))) {
        movingFlowNodes.add(it.nodeId);
      }
    }
    for (const [nid, node] of this.nodes.entries()) {
      if (!node.hasLineJigLoop || node.isReturnConveyor || node.isLifter || node.isCrossTransfer) {
        node.jigBeltPaused = false;
        continue;
      }
      node.jigBeltPaused = !movingFlowNodes.has(nid);
    }

    // Cap settled dropped_floor items FIFO at 64 so floor heaps never degrade FPS
    let floorTotal = 0;
    for (const it of nextItems) {
      if (it.location === 'dropped_floor') floorTotal += 1;
    }
    let trimFloor = Math.max(0, floorTotal - 64);

    // Defensive orphan & anti-floating cleanup (zero-allocation scratch sets for 8h Fast-Forward speed)
    if (!this._heldIdsScratch) this._heldIdsScratch = new Set();
    if (!this._liftIdsScratch) this._liftIdsScratch = new Set();
    if (!this._testIdsScratch) this._testIdsScratch = new Set();
    const heldIds = this._heldIdsScratch;
    const liftIds = this._liftIdsScratch;
    const testIds = this._testIdsScratch;
    heldIds.clear();
    liftIds.clear();
    testIds.clear();
    for (let i = 0; i < this.operators.length; i++) {
      const op = this.operators[i];
      if (op.state !== 'IDLE' && op.state !== 'WALK_HOME') {
        if (op.heldItemId) heldIds.add(op.heldItemId);
        if (op.heldJigId) heldIds.add(op.heldJigId);
      }
    }
    for (let i = 0; i < this.robots.length; i++) {
      const rb = this.robots[i];
      if (rb.state !== 'IDLE' && rb.heldItemId) heldIds.add(rb.heldItemId);
    }
    for (const n of this.nodes.values()) {
      if (n.lifterState?.active && n.lifterState.carryingItemId) liftIds.add(n.lifterState.carryingItemId);
    }
    for (const ts of this.testStations.values()) {
      if (ts.itemId) testIds.add(ts.itemId);
    }
    this.items = nextItems.filter(it => {
      if (it.location === 'dropped_floor' && trimFloor > 0) {
        trimFloor -= 1;
        return false;
      }
      if (it.location === 'flow') {
        // Belt items ALWAYS ride the conveyor spline — never keep a stale worldOverride!
        it.worldOverride = null;
        return this.nodes.has(it.nodeId);
      }
      if (it.location === 'op') {
        if (!heldIds.has(it.id)) return false;
        if (!it.worldOverride) return false;
        return true;
      }
      if (it.location === 'lifter_ride') return liftIds.has(it.id);
      if (it.location === 'test_machine') return testIds.has(it.id);
      if (it.location === 'bench') return this.workbenches.has(it.benchId);
      return true;
    });
    this.blockedCount = blockedNow;
    this.sensorStoppedCount = sensorStoppedNow;

    // Reconcile IE State Breakdown for Inline Processor Machines (exact 100% accounting)
    if (!this._waitingProcessedNodesScratch) this._waitingProcessedNodesScratch = new Set();
    const waitingProcessedNodes = this._waitingProcessedNodesScratch;
    waitingProcessedNodes.clear();
    for (let i = 0; i < this.items.length; i++) {
      const it = this.items[i];
      if (it.location === 'flow' && it.waiting && it.processedOnNode && it.processedOnNode === it.nodeId) {
        waitingProcessedNodes.add(it.nodeId);
      }
    }
    for (const [nid, node] of this.nodes.entries()) {
      if (!node.processor || this.testStations.has(nid)) continue;
      if (!this._isLineActiveInSim(node.simLineKey)) continue;
      if (node._downThisStep) continue;
      node.activeTimeSec = (node.activeTimeSec || 0) + dt;
      const blockedOnExit = !node._busyThisStep && (
        node._blockedThisStep ||
        waitingProcessedNodes.has(nid)
      );
      if (node._busyThisStep) {
        node.busyTimeSec = (node.busyTimeSec || 0) + dt;
      } else if (blockedOnExit) {
        node.blockedTimeSec = (node.blockedTimeSec || 0) + dt;
      } else {
        node.starvedTimeSec = (node.starvedTimeSec || 0) + dt;
      }
    }

    // Reconcile IE State Breakdown for Operators (exact 100% accounting: Work + Walk + Starved + Blocked + Down === Active)
    for (const op of this.operators) {
      if (!opBusyBefore.has(op.part.id)) continue;
      if (semiAutoBusyOpIds.has(op.part.id)) {
        const curBusy = (op.walkTimeSec || 0) + (op.pickPlaceTimeSec || 0) + (op.workTimeSec || 0);
        const added = Math.max(0, dt - (curBusy - opBusyBefore.get(op.part.id)));
        if (added > 1e-6) op.workTimeSec = (op.workTimeSec || 0) + added;
      }
      const busyAfter = (op.walkTimeSec || 0) + (op.pickPlaceTimeSec || 0) + (op.workTimeSec || 0);
      const unaccounted = Math.max(0, dt - (busyAfter - opBusyBefore.get(op.part.id)));
      if (unaccounted > 1e-6) {
        if (op._blockedWaitingOutput || BLOCKED_OP_STATES.has(op.state)) {
          op.blockedTimeSec = (op.blockedTimeSec || 0) + unaccounted;
        } else {
          op.starvedTimeSec = (op.starvedTimeSec || 0) + unaccounted;
        }
      }
      op.activeTimeSec = (op.activeTimeSec || 0) + dt;
    }

    this._animateVehicles(dt, skipVisuals);
  }

  _stepTestStations(dt) {
    if (!this.testStations.size) return;
    const itemById = new Map();
    for (let i = 0; i < this.items.length; i++) {
      const it = this.items[i];
      if (it?.id) itemById.set(it.id, it);
    }
    const opById = new Map();
    for (let i = 0; i < this.operators.length; i++) {
      const o = this.operators[i];
      if (o?.part?.id) opById.set(o.part.id, o);
    }
    // Determine which lane currently owns the single shared dispensing nozzle (FIFO by testingStartedAt)
    const activeSharedNozzleStation = new Map();
    for (const ts of this.testStations.values()) {
      ts.nozzleActive = false;
      if (!ts.sharedHeadGroupId || ts.state !== 'TESTING' || ts._downThisStep || ts.isDown) continue;
      if (!this._isLineActiveInSim(ts.simLineKey)) continue;
      const curBest = activeSharedNozzleStation.get(ts.sharedHeadGroupId);
      if (!curBest || (ts.testingStartedAt ?? 0) < (curBest.testingStartedAt ?? 0)) {
        activeSharedNozzleStation.set(ts.sharedHeadGroupId, ts);
      }
    }

    for (const ts of this.testStations.values()) {
      if (!this._isLineActiveInSim(ts.simLineKey)) continue;
      if (ts._downThisStep || ts.isDown) continue;
      ts.activeTimeSec = (ts.activeTimeSec || 0) + dt;
      if (ts.state === 'LOADING') {
        ts.busyTimeSec = (ts.busyTimeSec || 0) + dt;
        continue;
      }
      if (ts.state === 'DONE_WAIT_UNLOAD' || ts.state === 'RESERVED_UNLOAD') {
        if (ts.itemId) {
          const doneIt = itemById.get(ts.itemId) || null;
          if (doneIt) doneIt.worldOverride = { x: ts.slotWorld.x, y: ts.slotWorld.y + 0.03, z: ts.slotWorld.z };
        }
        ts.blockedTimeSec = (ts.blockedTimeSec || 0) + dt;
        continue;
      }
      if (ts.state !== 'TESTING') {
        ts.starvedTimeSec = (ts.starvedTimeSec || 0) + dt;
        continue;
      }
      const item = ts.itemId ? (itemById.get(ts.itemId) || null) : null;
      if (!item) {
        ts.state = 'IDLE';
        ts.itemId = null;
        ts.claimedByOpId = null;
        ts.testTimer = 0;
        ts.starvedTimeSec = (ts.starvedTimeSec || 0) + dt;
        continue;
      }
      const holdPt = ts.isGlueDispenser && ts.slotInwardWorld ? ts.slotInwardWorld : ts.slotWorld;
      item.worldOverride = { x: holdPt.x, y: holdPt.y + 0.03, z: holdPt.z };

      // If sharing 1 single overhead nozzle across 2 alternating lanes, only the active nozzle lane dispenses at a time!
      if (ts.sharedHeadGroupId && activeSharedNozzleStation.get(ts.sharedHeadGroupId) !== ts) {
        ts.busyTimeSec = (ts.busyTimeSec || 0) + dt;
        continue;
      }
      ts.nozzleActive = true;
      ts.busyTimeSec = (ts.busyTimeSec || 0) + dt;
      ts.testTimer = Math.max(0, ts.testTimer - dt);
      if (ts.testTimer <= 0) {
        ts.testedCount = (ts.testedCount || 0) + 1;
        const evalOp = ts.pendingEvalOpId ? (opById.get(ts.pendingEvalOpId) || null) : null;
        if (evalOp) {
          ts.pendingOutputStage = this._evalDecisionOutput(evalOp, ts);
        } else if (ts.pendingOutputStage == null) {
          const tsFailPct = Math.max(0, Math.min(100, Number(ts.part?.failRatePct ?? ts.failRatePct ?? 0)));
          if (tsFailPct > 0 && this._rollFailPct(tsFailPct, ts.testedCount)) {
            ts.failCount = (ts.failCount || 0) + 1;
            this.ngTotal += 1;
            this._bumpLineStat(ts.simLineKey || item.simLineKey, 'ngTotal', 1);
            ts.pendingOutputStage = 'NG';
          }
        }
        if (ts.pendingOutputStage) item.stage = ts.pendingOutputStage;
        if (ts.isTestMachine || evalOp?.role === 'test' || evalOp?.rule?.nodeType === 'decision') {
          this.testTotal += 1;
          this._bumpLineStat(ts.simLineKey || item.simLineKey, 'testTotal', 1);
        }
        ts.pendingEvalOpId = null;
        ts.state = 'DONE_WAIT_UNLOAD';
        ts.claimedByOpId = null;
      }
    }
  }

  _startLifterCycle(node, mode, item, spawnMeta = null) {
    const ls = node.lifterState;
    ls.active = true;
    ls.mode = mode;
    ls.timer = 0;
    ls.carryingItemId = item ? item.id : null;
    if (mode === 'down_spawn_jig') {
      ls.carryJigType = spawnMeta?.jigType || node.lineJigType || 'JIG_CARRIER_01';
      ls.carryLoopGroupId = spawnMeta?.loopGroupId ?? node.lineJigGroupId ?? null;
      ls.carryLineKey = spawnMeta?.simLineKey || node.simLineKey || '';
      ls.phase = 'move_vertical';
      ls.offsetY = 0.0;
    } else if (mode === 'up_carry_jig') {
      ls.carryJigType = null;
      ls.carryLoopGroupId = null;
      ls.carryLineKey = '';
      ls.phase = 'slide_in';
      ls.offsetY = -0.55;
      if (item && node.lowerInWorld) item.worldOverride = { ...node.lowerInWorld };
    } else {
      ls.carryJigType = null;
      ls.carryLoopGroupId = null;
      ls.carryLineKey = '';
      ls.phase = 'slide_in';
      ls.offsetY = 0.0;
      if (item && node.upperInWorld) item.worldOverride = { ...node.upperInWorld };
    }
  }

  _stepLifters(dt) {
    const clampOff = (v) => Math.max(-0.55, Math.min(0.0, v));
    const ease = (u) => {
      const t = Math.max(0, Math.min(1, u));
      return t * t * (3 - 2 * t);
    };
    const lerpPt = (a, b, t) => ({
      x: a.x + (b.x - a.x) * t,
      y: a.y + (b.y - a.y) * t,
      z: a.z + (b.z - a.z) * t
    });

    for (const node of this.nodes.values()) {
      if (!node.isLifter || !node.lifterState) continue;
      if (!this._isLineActiveInSim(node.simLineKey)) continue;
      const ls = node.lifterState;
      const slideT = 0.32;
      const vertT = Math.max(0.55, Number(node.lifterSpec?.travel_time_s || 1.4) * 0.55);
      const retT = 0.55;

      if (!ls.active) {
        ls.offsetY = node.lifterMode === 'up' ? -0.55 : 0.0;
        continue;
      }

      ls.timer += dt;
      const isUp = ls.mode === 'up_carry_jig';
      const item = ls.carryingItemId ? this.items.find(x => x.id === ls.carryingItemId) : null;
      const cBase = node.centerWorld || { x: node.part.x * 0.001, y: 0.80, z: node.part.y * 0.001 };

      if (ls.phase === 'slide_in') {
        const e = ease(ls.timer / slideT);
        ls.offsetY = isUp ? -0.55 : 0.0;
        const startPt = isUp ? (node.lowerInWorld || cBase) : (node.upperInWorld || cBase);
        const endPt = { x: cBase.x, y: cBase.y + ls.offsetY, z: cBase.z };
        if (item) item.worldOverride = lerpPt(startPt, endPt, e);
        if (ls.timer >= slideT) {
          ls.phase = 'move_vertical';
          ls.timer = 0;
        }
      } else if (ls.phase === 'move_vertical') {
        const e = ease(ls.timer / vertT);
        ls.offsetY = isUp ? clampOff(-0.55 * (1 - e)) : clampOff(-0.55 * e);
        if (item) item.worldOverride = { x: cBase.x, y: cBase.y + ls.offsetY, z: cBase.z };
        if (ls.timer >= vertT) {
          if (ls.mode === 'down_spawn_jig' && !item && node.lowerNextId && this.nodes.has(node.lowerNextId)) {
            const spawned = {
              id: `jig-${this._itemSeq++}`,
              kind: 'jig',
              jigType: ls.carryJigType || node.lineJigType || 'JIG_CARRIER_01',
              loopGroupId: ls.carryLoopGroupId ?? node.lineJigGroupId ?? null,
              simLineKey: ls.carryLineKey || node.simLineKey || '',
              location: 'lifter_ride',
              nodeId: node.part.id,
              distM: 0,
              stage: 'JIG',
              holdRemaining: 0,
              processedOnNode: null,
              waiting: false,
              worldOverride: { x: cBase.x, y: cBase.y + ls.offsetY, z: cBase.z }
            };
            this.items.push(spawned);
            ls.carryingItemId = spawned.id;
          }
          ls.phase = 'wait_exit';
          ls.timer = 0;
        }
      } else if (ls.phase === 'wait_exit') {
        ls.offsetY = isUp ? 0.0 : -0.55;
        if (item) item.worldOverride = { x: cBase.x, y: cBase.y + ls.offsetY, z: cBase.z };
        const exitId = isUp ? node.nextPartId : node.lowerNextId;
        const exitNode = exitId && this.nodes.has(exitId) ? this.nodes.get(exitId) : null;
        const exitBlocked = exitNode
          ? (exitNode.beltStopped || this.items.some(x => x.location === 'flow' && x.nodeId === exitId && x.distM < 0.28))
          : false;
        if (!exitBlocked) {
          ls.phase = 'slide_out';
          ls.timer = 0;
        }
      } else if (ls.phase === 'slide_out') {
        const e = ease(ls.timer / slideT);
        ls.offsetY = isUp ? 0.0 : -0.55;
        const startPt = { x: cBase.x, y: cBase.y + ls.offsetY, z: cBase.z };
        const endPt = isUp ? (node.upperOutWorld || cBase) : (node.lowerOutWorld || cBase);
        if (item) item.worldOverride = lerpPt(startPt, endPt, e);
        if (ls.timer >= slideT) {
          const exitId = isUp ? node.nextPartId : node.lowerNextId;
          if (item) {
            if (exitId && this.nodes.has(exitId)) {
              const exitTarget = this.nodes.get(exitId);
              item.location = 'flow';
              item.nodeId = exitId;
              item.distM = 0.02;
              item.processedOnNode = null;
              item.worldOverride = null;
              if (isUp && item.kind === 'jig' && exitTarget && !exitTarget.isReturnConveyor) {
                item.exitingToReturn = false;
              }
            } else {
              // End of open up-lifter without connected belt: return empty Jig back into nearby Khay Jig if any
              if (isUp && item.kind === 'jig') {
                for (const cnt of this.containers.values()) {
                  if (cnt.role === 'jig' && cnt.storedCount < cnt.capacity && Math.hypot(cnt.worldCenter.x - cBase.x, cnt.worldCenter.z - cBase.z) < 4.5) {
                    cnt.storedCount += 1;
                    break;
                  }
                }
              }
              this.items = this.items.filter(x => x.id !== item.id);
            }
          }
          ls.carryingItemId = null;
          ls.phase = 'return_empty';
          ls.timer = 0;
        }
      } else if (ls.phase === 'return_empty') {
        const e = ease(ls.timer / retT);
        ls.offsetY = isUp ? clampOff(-0.55 * e) : clampOff(-0.55 * (1 - e));
        if (ls.timer >= retT) {
          ls.offsetY = isUp ? -0.55 : 0.0;
          ls.active = false;
          ls.phase = 'idle';
        }
      }
    }
  }

  _findOpenDropDist(retNode, preferredDistM) {
    let dist = Math.max(0.06, Math.min(retNode.lengthM - 0.12, preferredDistM));
    const pool = this._stepItemsIdx ? this._stepItemsIdx.getFlow(retNode.part.id) : this.items;
    for (let k = 0; k < 5; k++) {
      let blocked = false;
      for (let i = 0; i < pool.length; i++) {
        const o = pool[i];
        if (o.location === 'flow' && o.nodeId === retNode.part.id && Math.abs(o.distM - dist) < 0.34) {
          blocked = true;
          break;
        }
      }
      if (!blocked) return dist;
      dist = Math.max(0.06, dist - 0.36);
    }
    return dist;
  }

  _matchesRuleInput(rule, stage) {
    if (!rule || !rule.matched) return false;
    const key = normalizeLabelKey(stage);
    const arr = (rule.inputStages && rule.inputStages.length) ? rule.inputStages : [rule.inputStage];
    return arr.some(s => normalizeLabelKey(s) === key);
  }

  _evalDecisionOutput(op, activeTs = null) {
    if (op.rule?.nodeType === 'decision') {
      const seq = activeTs ? Math.max(1, activeTs.testedCount || 1) : ((op.opDone || 0) + 1);
      const rate = Math.max(0, Math.min(100, Number(op.rule.passRatePct ?? 100)));
      const isOk = rate >= 100 || (rate > 0 && (
        this.simConfig.stochasticMode
          ? (this._rand() * 100) < rate
          : Math.floor((seq * rate) / 100) > Math.floor(((seq - 1) * rate) / 100)
      ));
      if (!isOk) {
        this.ngTotal += 1;
        this._bumpLineStat(op.simLineKey, 'ngTotal', 1);
        return op.rule.ngOutputStage || 'NG';
      }
    }
    // User-configurable Operator Fail Rate (%) — default 0% has zero effect
    const opFailPct = Math.max(0, Math.min(100, Number(op.part?.failRatePct ?? 0)));
    if (opFailPct > 0) {
      const opSeq = (op.opDone || 0) + 1;
      if (this._rollFailPct(opFailPct, opSeq)) {
        op.failCount = (op.failCount || 0) + 1;
        this.ngTotal += 1;
        this._bumpLineStat(op.simLineKey, 'ngTotal', 1);
        return op.rule?.ngOutputStage || 'NG';
      }
    }
    // User-configurable Test Machine Fail Rate (%) — default 0% has zero effect
    const tsFailPct = activeTs ? Math.max(0, Math.min(100, Number(activeTs.part?.failRatePct ?? activeTs.failRatePct ?? 0))) : 0;
    if (tsFailPct > 0) {
      const tsSeq = Math.max(1, activeTs.testedCount || 1);
      if (this._rollFailPct(tsFailPct, tsSeq)) {
        activeTs.failCount = (activeTs.failCount || 0) + 1;
        this.ngTotal += 1;
        this._bumpLineStat(activeTs.simLineKey || op.simLineKey, 'ngTotal', 1);
        return op.rule?.ngOutputStage || 'NG';
      }
    }
    return op.rule?.matched ? op.rule.outputStage : this.finalStage;
  }

  _opTimes(op) {
    const pickT = Math.max(0.1, Number(op.part.pickTimeSec ?? op.cfg.pick_time_s ?? DEFAULT_PICK_TIME_S));
    const placeT = Math.max(0.1, Number(op.part.placeTimeSec ?? op.cfg.place_time_s ?? DEFAULT_PLACE_TIME_S));
    const walkSpeed = Math.max(0.3, Number(op.part.walkSpeedM_s ?? op.cfg.walk_speed_m_s ?? DEFAULT_WALK_SPEED_M_S));
    const reachM = Math.max(0.5, Number(op.reachM ?? op.cfg.reach_m ?? OP_ARM_REACH_M));
    return { pickT, placeT, walkSpeed, reachM };
  }

  _abortCrossLineAction(op) {
    if (op.activeTestStationId) {
      const ts = this.testStations.get(op.activeTestStationId);
      if (ts && ts.claimedByOpId === op.part.id) {
        ts.claimedByOpId = null;
        ts.state = ts.itemId ? 'DONE_WAIT_UNLOAD' : 'IDLE';
      }
      op.activeTestStationId = null;
    }
    if (op.heldCartonId) {
      const c = this.containers.get(op.heldCartonId);
      if (c && c.carriedByOpId === op.part.id) c.carriedByOpId = null;
      op.heldCartonId = null;
    }
    if (op.heldPalletId) {
      const p = this.containers.get(op.heldPalletId);
      if (p && p.carriedByOpId === op.part.id) p.carriedByOpId = null;
      op.heldPalletId = null;
    }
    const stepIdx = this._stepItemsIdx || null;
    if (op.heldItemId) {
      const it = stepIdx ? stepIdx.get(op.heldItemId) : this.items.find(x => x.id === op.heldItemId);
      if (it && it.location === 'flow') {
        it.onBeltHoldOpId = null;
        it.worldOverride = null;
      } else if (it) {
        if (stepIdx) stepIdx.remove(op.heldItemId);
        else this.items = this.items.filter(x => x.id !== op.heldItemId);
      }
      op.heldItemId = null;
    }
    if (op.heldJigId) {
      const jg = stepIdx ? stepIdx.get(op.heldJigId) : this.items.find(x => x.id === op.heldJigId);
      if (jg && jg.location === 'flow') {
        jg.reservedByOpId = null;
        jg.worldOverride = null;
      } else if (jg) {
        if (stepIdx) stepIdx.remove(op.heldJigId);
        else this.items = this.items.filter(x => x.id !== op.heldJigId);
      }
      op.heldJigId = null;
    }
    if (op.claimedBeltJigId) {
      const bj = stepIdx ? stepIdx.get(op.claimedBeltJigId) : this.items.find(x => x.id === op.claimedBeltJigId);
      if (bj && bj.reservedByOpId === op.part.id) bj.reservedByOpId = null;
      op.claimedBeltJigId = null;
    }
    op.targetPalletId = null;
    op.targetStationId = null;
    op.walkGoal = null;
    op.walkNextState = null;
    op.state = 'IDLE';
  }

  _isBlockingGroundFlowNode(nd, lvId) {
    if (!nd || (nd.part.levelId || 'lv-1') !== lvId) return false;
    if (nd.part.assetId === 'CNV_GATE_PASS_01') return false;
    if ((nd.part.z || 0) >= 1820) return false;
    if (nd.isReturnConveyor && nd.pairedUpperId && this.nodes.has(nd.pairedUpperId)) return false;
    if (nd.effectiveMachineMode === 'offline' || this.testStations?.has(nd.part.id)) return false;
    return true;
  }

  _getOpPedestrianWorld(lvId = 'lv-1') {
    const key = lvId || 'lv-1';
    if (this._opWorldTickCache && this._opWorldTickCache.has(key)) {
      return this._opWorldTickCache.get(key);
    }
    const w = this.crowdFlow?._getWorld?.(key) || null;
    if (this._opWorldTickCache) {
      this._opWorldTickCache.set(key, w);
    }
    return w;
  }

  _getOpWorldExcludeSet(op = null, includeStaticConveyorsAndBenches = true) {
    let s = this._opWorldExcludeScratch;
    if (!s) {
      s = new Set();
      this._opWorldExcludeScratch = s;
    } else {
      s.clear();
    }
    if (includeStaticConveyorsAndBenches && this._opStaticExcludeBase) {
      for (const id of this._opStaticExcludeBase) s.add(id);
    }
    // Chỉ bỏ qua các vật chứa động có thể bê/di chuyển trong sim (`CNT_*`, `STR_AGV_RACK_01`, thùng đã dời/đang bê — khớp `vehicleFlow.js`);
    // giữ nguyên 100% vật cản tĩnh: mọi Kệ Pallet (`STR_PALLET_RACK_01`, kể cả do người dùng đặt mới không gắn `line-struct`), Giá kệ, Tủ, Tường, Lan can, Vách ngăn, Cột, Máy & Xe đỗ tĩnh!
    if (this.containers && this.containers.size > 0) {
      for (const [cid, cnt] of this.containers.entries()) {
        const p = cnt?.part;
        if (!p) continue;
        const aid = String(p.assetId || '');
        const isMovablePod =
          isPalletLikePart(p) ||
          aid.startsWith('CNT_') ||
          aid === 'STR_AGV_RACK_01' ||
          Boolean(cnt.movedAway || cnt.carriedByAgvId || cnt.carriedByOpId) ||
          Boolean(p.flowLabel && (aid.startsWith('STN_') || aid.startsWith('STR_')));
        if (isMovablePod) {
          s.add(cid);
        }
      }
    }
    if (op) {
      if (op.part?.seatPartId) s.add(op.part.seatPartId);
      if (op.seatPartId) s.add(op.seatPartId);
      if (op.heldCartonId) s.add(op.heldCartonId);
      if (op.heldPalletId) s.add(op.heldPalletId);
      if (op.targetPalletId) s.add(op.targetPalletId);
      if (op.targetCartonId) s.add(op.targetCartonId);
      if ((op.role === 'test' || op.hasOfflineMachines || op.activeTestStationId) && this.testStations && this.testStations.size > 0) {
        const opLvId = op.part?.levelId || 'lv-1';
        for (const ts of this.testStations.values()) {
          if (!ts?.part || (ts.part.levelId || 'lv-1') !== opLvId) continue;
          if (op.simLineKey && ts.simLineKey && ts.simLineKey !== op.simLineKey) continue;
          // Chỉ miễn trừ máy Test / Offline mà chính OP vận hành đó có điểm đứng thiết kế `homePos` hoặc đích đứng `walkGoal` áp sát trực tiếp thân máy (tránh kẹt khe hẹp với băng tải)
          const cx = ts.centerWorld?.x ?? ((ts.part.x || 0) * 0.001);
          const cz = ts.centerWorld?.z ?? ((ts.part.y || 0) * 0.001);
          const rot = degToRad(ts.part.rotDeg || 0);
          const cosR = Math.cos(rot), sinR = Math.sin(rot);
          const hl = Math.max(0.32, (ts.part.l || 900) * 0.0005) + 0.34;
          const hw = Math.max(0.28, (ts.part.w || 800) * 0.0005) + 0.34;
          const ptOverlapsTs = (pt) => {
            if (!pt) return false;
            const dx = pt.x - cx, dz = pt.z - cz;
            const lx = dx * cosR + dz * sinR;
            const lz = -dx * sinR + dz * cosR;
            return Math.abs(lx) < hl && Math.abs(lz) < hw;
          };
          if (
            ptOverlapsTs(op.homePos) ||
            ptOverlapsTs(op.curPos) ||
            (op.activeTestStationId === ts.part.id && ptOverlapsTs(op.walkGoal))
          ) {
            s.add(ts.part.id);
          }
        }
      }
      // Nếu OP đang có ghế ESD tại vị trí ngồi ban đầu, không đẩy OP bật khỏi ghế của chính vị trí đó
      if (op.seatedByDefault && op.homePos && this._opChairsByLv) {
        const lvChairs = this._opChairsByLv.get(op.part?.levelId || 'lv-1');
        if (lvChairs) {
          for (let i = 0; i < lvChairs.length; i++) {
            const ch = lvChairs[i];
            if (Math.hypot(ch.x - op.homePos.x, ch.z - op.homePos.z) <= 0.65) {
              s.add(ch.id);
            }
          }
        }
      }
    }
    return s;
  }

  _computeOpWalkWaypoints(op, goalX, goalZ, lvId) {
    const pWorld = this._getOpPedestrianWorld(lvId || 'lv-1');
    if (!pWorld || !op?.curPos) return null;
    const dist = Math.hypot(goalX - op.curPos.x, goalZ - op.curPos.z);
    if (dist < 0.65) return null;
    // Chỉ kích hoạt tìm đường A* khi vật cản ngoài (kệ pallet, tường, lan can, vách ngăn, máy, xe đỗ) chắn đường thẳng
    const exclTrigger = this._getOpWorldExcludeSet(op, true);
    if (pWorld.hasLineOfSight(op.curPos.x, op.curPos.z, goalX, goalZ, 0.23, null, exclTrigger)) {
      return null;
    }
    // Khi thực sự tìm đường vòng A*, giữ nguyên băng tải & bàn thao tác là vật rắn để điểm trung gian KHÔNG BAO GIỜ rơi vào giữa lòng băng tải!
    const exclPath = this._getOpWorldExcludeSet(op, false);
    const pts = pWorld.findPath(
      { x: op.curPos.x, z: op.curPos.z },
      { x: goalX, z: goalZ },
      null,
      exclPath
    );
    if (Array.isArray(pts) && pts.length > 2) {
      return pts;
    }
    return null;
  }

  _stepOpWalkHome(op, dt, walkSpeed, defaultFacingPt) {
    const lvId = op.currentLevelId || op.part?.levelId || 'lv-1';
    const prevX = op.curPos.x;
    const prevZ = op.curPos.z;
    op.walkTimeSec += dt;
    const step = walkSpeed * dt;
    const distToHome = Math.hypot(op.homePos.x - op.curPos.x, op.homePos.z - op.curPos.z);
    if (distToHome <= step + 0.03) {
      op.curPos.x = op.homePos.x;
      op.curPos.z = op.homePos.z;
      op.homeWaypoints = null;
      op.homeWpIdx = 0;
      op.homeWpStall = 0;
      op.state = 'IDLE';
      op.faceTarget = defaultFacingPt;
      return;
    }
    if (!op.homeWaypoints && distToHome > 0.55) {
      op.homeWaypoints = this._computeOpWalkWaypoints(op, op.homePos.x, op.homePos.z, lvId) || [];
      op.homeWpIdx = 1;
      op.homeWpStall = 0;
    }
    let steerX = op.homePos.x;
    let steerZ = op.homePos.z;
    if (Array.isArray(op.homeWaypoints) && op.homeWaypoints.length > 2) {
      while (op.homeWpIdx < op.homeWaypoints.length - 1) {
        const wp = op.homeWaypoints[op.homeWpIdx];
        if (Math.hypot(wp.x - op.curPos.x, wp.z - op.curPos.z) <= Math.max(0.26, step + 0.08)) {
          op.homeWpIdx += 1;
          op.homeWpStall = 0;
        } else {
          break;
        }
      }
      const curWp = op.homeWaypoints[op.homeWpIdx];
      if (curWp && op.homeWpIdx < op.homeWaypoints.length - 1) {
        steerX = curWp.x;
        steerZ = curWp.z;
      }
    }
    const dx = steerX - op.curPos.x;
    const dz = steerZ - op.curPos.z;
    const d = Math.hypot(dx, dz);
    if (d > 1e-4) {
      op.curPos.x += (dx / d) * Math.min(d, step);
      op.curPos.z += (dz / d) * Math.min(d, step);
      op.faceTarget = { x: steerX, y: op.homePos.y, z: steerZ };
    }
    if (op.simLineKey && this.lineIndex) {
      const clamped = this.lineIndex.clampWorldPosToLine(op.curPos, op.simLineKey, lvId, 0.12);
      op.curPos.x = clamped.x;
      op.curPos.z = clamped.z;
    }
    const safePos = this._pushOutAndSlideOpFromObstacles(
      op.curPos.x, op.curPos.z, prevX, prevZ, steerX, steerZ, lvId, step, op
    );
    op.curPos.x = safePos.x;
    op.curPos.z = safePos.z;
    if (Array.isArray(op.homeWaypoints) && op.homeWpIdx < op.homeWaypoints.length - 1) {
      const movedM = Math.hypot(op.curPos.x - prevX, op.curPos.z - prevZ);
      if (movedM < Math.min(0.015, step * 0.25)) {
        op.homeWpStall = (op.homeWpStall || 0) + 1;
        if (op.homeWpStall >= 3) {
          op.homeWpIdx += 1;
          op.homeWpStall = 0;
        }
      } else {
        op.homeWpStall = 0;
      }
    }
  }

  _isOpClearOfGroundFlowAndBenches(wx, wz, lvId, opRef = null) {
    const humanPad = 0.27;
    const lvGrid = this._spatialByLevel.get(lvId || 'lv-1');
    const nearBlocking = lvGrid
      ? this._querySpatialCells(lvGrid.blockingCells, wx - 0.85, wx + 0.85, wz - 0.85, wz + 0.85)
      : null;
    if (nearBlocking) {
      for (let ni = 0; ni < nearBlocking.length; ni++) {
        const nd = nearBlocking[ni];
        const hw = Math.max(0.24, (nd.part.w || 600) * 0.0005) + humanPad;
        const pts = nd.worldPts || [];
        for (let i = 0; i < pts.length - 1; i++) {
          const ax = pts[i].x, az = pts[i].z;
          const bx = pts[i + 1].x, bz = pts[i + 1].z;
          const abx = bx - ax, abz = bz - az;
          const len2 = abx * abx + abz * abz;
          const t = len2 > 1e-6 ? Math.max(0, Math.min(1, ((wx - ax) * abx + (wz - az) * abz) / len2)) : 0;
          const px = ax + abx * t, pz = az + abz * t;
          if (Math.hypot(wx - px, wz - pz) < hw) return false;
        }
      }
    } else {
      for (const nd of this.nodes.values()) {
        if (!this._isBlockingGroundFlowNode(nd, lvId)) continue;
        const hw = Math.max(0.24, (nd.part.w || 600) * 0.0005) + humanPad;
        const pts = nd.worldPts || [];
        for (let i = 0; i < pts.length - 1; i++) {
          const ax = pts[i].x, az = pts[i].z;
          const bx = pts[i + 1].x, bz = pts[i + 1].z;
          const abx = bx - ax, abz = bz - az;
          const len2 = abx * abx + abz * abz;
          const t = len2 > 1e-6 ? Math.max(0, Math.min(1, ((wx - ax) * abx + (wz - az) * abz) / len2)) : 0;
          const px = ax + abx * t, pz = az + abz * t;
          if (Math.hypot(wx - px, wz - pz) < hw) return false;
        }
      }
    }

    const nearBenches = lvGrid
      ? this._querySpatialCells(lvGrid.benchCells, wx - 0.55, wx + 0.55, wz - 0.55, wz + 0.55)
      : null;
    if (nearBenches) {
      for (let bi = 0; bi < nearBenches.length; bi++) {
        const wb = nearBenches[bi];
        const hl = Math.max(0.30, (wb.part.l || 1200) * 0.0005) + 0.22;
        const hw = Math.max(0.25, (wb.part.w || 700) * 0.0005) + 0.22;
        const rot = degToRad(wb.part.rotDeg || 0);
        const cosR = Math.cos(rot), sinR = Math.sin(rot);
        const cx = wb.centerWorld?.x ?? (wb.part.x * 0.001);
        const cz = wb.centerWorld?.z ?? (wb.part.y * 0.001);
        const dx = wx - cx, dz = wz - cz;
        const lx = dx * cosR + dz * sinR;
        const lz = -dx * sinR + dz * cosR;
        if (Math.abs(lx) < hl && Math.abs(lz) < hw) return false;
      }
    } else {
      for (const wb of this.workbenches.values()) {
        if ((wb.part.levelId || 'lv-1') !== lvId) continue;
        const hl = Math.max(0.30, (wb.part.l || 1200) * 0.0005) + 0.22;
        const hw = Math.max(0.25, (wb.part.w || 700) * 0.0005) + 0.22;
        const rot = degToRad(wb.part.rotDeg || 0);
        const cosR = Math.cos(rot), sinR = Math.sin(rot);
        const cx = wb.centerWorld?.x ?? (wb.part.x * 0.001);
        const cz = wb.centerWorld?.z ?? (wb.part.y * 0.001);
        const dx = wx - cx, dz = wz - cz;
        const lx = dx * cosR + dz * sinR;
        const lz = -dx * sinR + dz * cosR;
        if (Math.abs(lx) < hl && Math.abs(lz) < hw) return false;
      }
    }

    const pWorld = this._getOpPedestrianWorld(lvId || 'lv-1');
    if (pWorld) {
      const excl = this._getOpWorldExcludeSet(opRef, true);
      if (!pWorld.isPointClear(wx, wz, 0.23, null, null, excl)) return false;
    }
    return true;
  }

  /**
   * Khi đích thao tác nằm trên/sát thân băng tải, tính vị trí đứng theo PHÁP TUYẾN vuông góc thành băng tải
   * (thay vì lùi theo tia chéo gây co khoảng cách ngang khiến OP đứng ngập vào lòng băng tải).
   */
  _resolveConveyorNormalStandoff(op, targetWorld, standoffM, lvId, reachM = OP_ARM_REACH_M) {
    let bestHit = null;
    const lvGrid = this._spatialByLevel.get(lvId || 'lv-1');
    const nearBlocking = lvGrid
      ? this._querySpatialCells(lvGrid.blockingCells, targetWorld.x - 0.85, targetWorld.x + 0.85, targetWorld.z - 0.85, targetWorld.z + 0.85)
      : null;
    const iterNodes = nearBlocking || Array.from(this.nodes.values());
    for (let ni = 0; ni < iterNodes.length; ni++) {
      const nd = iterNodes[ni];
      if (!nearBlocking && !this._isBlockingGroundFlowNode(nd, lvId)) continue;
      const halfW = Math.max(0.24, (nd.part.w || 600) * 0.0005);
      const detectR = halfW + 0.22;
      const pts = nd.worldPts || [];
      for (let i = 0; i < pts.length - 1; i++) {
        const ax = pts[i].x, az = pts[i].z;
        const bx = pts[i + 1].x, bz = pts[i + 1].z;
        const abx = bx - ax, abz = bz - az;
        const len2 = abx * abx + abz * abz;
        if (len2 < 1e-6) continue;
        const t = Math.max(0, Math.min(1, ((targetWorld.x - ax) * abx + (targetWorld.z - az) * abz) / len2));
        const px = ax + abx * t;
        const pz = az + abz * t;
        const d = Math.hypot(targetWorld.x - px, targetWorld.z - pz);
        if (d <= detectR && (!bestHit || d < bestHit.d)) {
          const segL = Math.sqrt(len2);
          bestHit = { d, px, pz, tx: abx / segL, tz: abz / segL, halfW };
        }
      }
    }
    if (!bestHit) return null;
    const nx = -bestHit.tz;
    const nz = bestHit.tx;
    let sideDot = (op.curPos.x - bestHit.px) * nx + (op.curPos.z - bestHit.pz) * nz;
    if (Math.abs(sideDot) < 0.04 && op.homePos) {
      sideDot = (op.homePos.x - bestHit.px) * nx + (op.homePos.z - bestHit.pz) * nz;
    }
    const sideSign = sideDot >= 0 ? 1 : -1;
    const reqLat = Math.max(standoffM, bestHit.halfW + 0.34);
    const effReach = Math.max(reqLat, reachM - 0.12);
    const maxAlong = Math.min(0.42, Math.sqrt(Math.max(0, effReach * effReach - reqLat * reqLat)));
    const curAlong = (op.curPos.x - bestHit.px) * bestHit.tx + (op.curPos.z - bestHit.pz) * bestHit.tz;
    const along = Math.max(-maxAlong, Math.min(maxAlong, curAlong));
    return {
      x: bestHit.px + nx * sideSign * reqLat + bestHit.tx * along,
      y: op.homePos.y,
      z: bestHit.pz + nz * sideSign * reqLat + bestHit.tz * along
    };
  }

  /**
   * Đẩy chống xuyên & trượt men dọc băng tải, bàn thao tác, kệ pallet, tường, lan can, vách ngăn, cột, máy rời và xe đỗ tĩnh
   */
  _pushOutAndSlideOpFromObstacles(px, pz, prevX, prevZ, goalX, goalZ, lvId, stepBudget = 0, opRef = null) {
    let x = px;
    let z = pz;
    const humanPad = 0.27;
    const effLvId = lvId || 'lv-1';
    const lvGrid = this._spatialByLevel.get(effLvId);
    const qPad = 1.05 + Math.max(0, Number(stepBudget) || 0);
    const qMinX = Math.min(px, prevX ?? px) - qPad;
    const qMaxX = Math.max(px, prevX ?? px) + qPad;
    const qMinZ = Math.min(pz, prevZ ?? pz) - qPad;
    const qMaxZ = Math.max(pz, prevZ ?? pz) + qPad;
    const nearBlocking = lvGrid
      ? this._querySpatialCells(lvGrid.blockingCells, qMinX, qMaxX, qMinZ, qMaxZ)
      : null;
    const nearBenches = lvGrid
      ? this._querySpatialCells(lvGrid.benchCells, qMinX, qMaxX, qMinZ, qMaxZ)
      : null;

    const pushOutConveyors = (allowTangential) => {
      if (nearBlocking) {
        for (let ni = 0; ni < nearBlocking.length; ni++) {
          const nd = nearBlocking[ni];
          const clearR = Math.max(0.24, (nd.part.w || 600) * 0.0005) + humanPad;
          const pts = nd.worldPts || [];
          for (let i = 0; i < pts.length - 1; i++) {
            const ax = pts[i].x, az = pts[i].z;
            const bx = pts[i + 1].x, bz = pts[i + 1].z;
            const abx = bx - ax, abz = bz - az;
            const len2 = abx * abx + abz * abz;
            if (len2 < 1e-6) continue;
            const t = Math.max(0, Math.min(1, ((x - ax) * abx + (z - az) * abz) / len2));
            const cx = ax + abx * t;
            const cz = az + abz * t;
            let dx = x - cx;
            let dz = z - cz;
            let dist = Math.hypot(dx, dz);
            if (dist < clearR) {
              const segL = Math.sqrt(len2);
              const tx = abx / segL;
              const tz = abz / segL;
              let nx = -tz;
              let nz = tx;
              if (dist > 1e-4) {
                nx = dx / dist;
                nz = dz / dist;
              } else {
                const refDot = ((prevX - cx) * nx + (prevZ - cz) * nz);
                if (refDot < 0) { nx = -nx; nz = -nz; }
              }
              x = cx + nx * (clearR + 0.01);
              z = cz + nz * (clearR + 0.01);

              // Nếu đang đi bộ mà đích nằm bên kia/dọc băng tải -> trượt tiếp tuyến men dọc thành băng tải & bo tròn qua đầu mút gần đích hơn
              if (allowTangential && stepBudget > 1e-4 && goalX !== null && goalZ !== null) {
                const acrossDot = (goalX - cx) * nx + (goalZ - cz) * nz;
                if (acrossDot < -0.02) {
                  const R = clearR + 0.003;
                  const tPrev = Math.max(0, Math.min(1, ((prevX - ax) * abx + (prevZ - az) * abz) / len2));
                  if (tPrev > 0.005 && tPrev < 0.995) {
                    const cpx = ax + abx * tPrev;
                    const cpz = az + abz * tPrev;
                    const capAx = ax - tx * R, capAz = az - tz * R;
                    const capBx = bx + tx * R, capBz = bz + tz * R;
                    const dViaA = Math.hypot(prevX - capAx, prevZ - capAz) + Math.hypot(goalX - capAx, goalZ - capAz);
                    const dViaB = Math.hypot(prevX - capBx, prevZ - capBz) + Math.hypot(goalX - capBx, goalZ - capBz);
                    const tangSign = dViaB <= dViaA ? 1 : -1;
                    x = cpx + nx * R + tx * tangSign * stepBudget;
                    z = cpz + nz * R + tz * tangSign * stepBudget;
                  } else {
                    const isEndA = tPrev <= 0.5;
                    const capX = isEndA ? ax : bx;
                    const capZ = isEndA ? az : bz;
                    const outX = isEndA ? -tx : tx;
                    const outZ = isEndA ? -tz : tz;
                    const latX = -outZ;
                    const latZ = outX;
                    const uPrev = Math.max(0, (prevX - capX) * outX + (prevZ - capZ) * outZ);
                    const vPrev = (prevX - capX) * latX + (prevZ - capZ) * latZ;
                    const goalV = (goalX - capX) * latX + (goalZ - capZ) * latZ;
                    const phi = Math.atan2(vPrev, uPrev);
                    const turnDir = (goalV - vPrev) >= 0 ? 1 : -1;
                    const nextPhi = Math.max(-Math.PI * 0.5, Math.min(Math.PI * 0.5, phi + turnDir * (stepBudget / R)));
                    x = capX + outX * (R * Math.cos(nextPhi)) + latX * (R * Math.sin(nextPhi));
                    z = capZ + outZ * (R * Math.cos(nextPhi)) + latZ * (R * Math.sin(nextPhi));
                  }
                }
              }
            }
          }
        }
      } else {
        for (const nd of this.nodes.values()) {
          if (!this._isBlockingGroundFlowNode(nd, effLvId)) continue;
          const clearR = Math.max(0.24, (nd.part.w || 600) * 0.0005) + humanPad;
          const pts = nd.worldPts || [];
          for (let i = 0; i < pts.length - 1; i++) {
            const ax = pts[i].x, az = pts[i].z;
            const bx = pts[i + 1].x, bz = pts[i + 1].z;
            const abx = bx - ax, abz = bz - az;
            const len2 = abx * abx + abz * abz;
            if (len2 < 1e-6) continue;
            const t = Math.max(0, Math.min(1, ((x - ax) * abx + (z - az) * abz) / len2));
            const cx = ax + abx * t;
            const cz = az + abz * t;
            let dx = x - cx;
            let dz = z - cz;
            let dist = Math.hypot(dx, dz);
            if (dist < clearR) {
              const segL = Math.sqrt(len2);
              const tx = abx / segL;
              const tz = abz / segL;
              let nx = -tz;
              let nz = tx;
              if (dist > 1e-4) {
                nx = dx / dist;
                nz = dz / dist;
              } else {
                const refDot = ((prevX - cx) * nx + (prevZ - cz) * nz);
                if (refDot < 0) { nx = -nx; nz = -nz; }
              }
              x = cx + nx * (clearR + 0.01);
              z = cz + nz * (clearR + 0.01);
            }
          }
        }
      }
    };

    for (let pass = 0; pass < 2; pass++) {
      pushOutConveyors(pass === 0);

      const iterBenches = nearBenches || Array.from(this.workbenches.values());
      for (let bi = 0; bi < iterBenches.length; bi++) {
        const wb = iterBenches[bi];
        if (!nearBenches && (wb.part.levelId || 'lv-1') !== effLvId) continue;
        const hl = Math.max(0.30, (wb.part.l || 1200) * 0.0005) + 0.22;
        const hw = Math.max(0.25, (wb.part.w || 700) * 0.0005) + 0.22;
        const rot = degToRad(wb.part.rotDeg || 0);
        const cosR = Math.cos(rot), sinR = Math.sin(rot);
        const cx = wb.centerWorld?.x ?? (wb.part.x * 0.001);
        const cz = wb.centerWorld?.z ?? (wb.part.y * 0.001);
        const dx = x - cx, dz = z - cz;
        const lx = dx * cosR + dz * sinR;
        const lz = -dx * sinR + dz * cosR;
        if (Math.abs(lx) < hl && Math.abs(lz) < hw) {
          const penX = hl - Math.abs(lx);
          const penZ = hw - Math.abs(lz);
          let nlx = lx, nlz = lz;
          if (penX < penZ) nlx = (lx >= 0 ? 1 : -1) * (hl + 0.01);
          else nlz = (lz >= 0 ? 1 : -1) * (hw + 0.01);
          x = cx + nlx * cosR - nlz * sinR;
          z = cz + nlx * sinR + nlz * cosR;
        }
      }
    }

    // Chống xuyên toàn diện trên MỌI tầng (kể cả tầng 1): kệ pallet, tường (đã đục cửa), lan can, vách ngăn, cột, máy rời, máy test, xe đỗ tĩnh, ống rác thấp & biên sàn đa giác
    const pWorld = this._getOpPedestrianWorld(effLvId);
    if (pWorld) {
      const excl = this._getOpWorldExcludeSet(opRef, true);
      const beforeX = x;
      const beforeZ = z;
      const clean = pWorld.pushOutPoint(x, z, 0.23, null, excl);
      if (clean) {
        x = clean.x;
        z = clean.z;
        if (Math.abs(x - beforeX) > 1e-4 || Math.abs(z - beforeZ) > 1e-4) {
          pushOutConveyors(false);
        }
      }
    }

    return { x, z };
  }

  _moveOpThen(op, targetWorld, standoffM, nextState, nextTimer, faceTarget = null) {
    const reachM = Math.max(0.5, Number(op.reachM ?? OP_ARM_REACH_M));
    const lvId = op.part.levelId || 'lv-1';
    const checkPt = faceTarget || targetWorld;

    // KHÓA CHỐNG NÉM XUYÊN CHUYỀN TUYỆT ĐỐI:
    // Nếu đích thuộc vạch của chuyền KHÁC -> hủy thao tác ngay, tuyệt đối không đứng mép vạch ném qua chuyền kia!
    if (this.lineIndex && checkPt) {
      const targetOwner = this.lineIndex.getLineKeyAtWorldPos(checkPt.x, checkPt.z, lvId, 0.02);
      if (op.simLineKey && targetOwner && targetOwner !== op.simLineKey) {
        this._abortCrossLineAction(op);
        return false;
      }
      if (!op.simLineKey && targetOwner) {
        this._abortCrossLineAction(op);
        return false;
      }
    }

    const dx = targetWorld.x - op.curPos.x;
    const dz = targetWorld.z - op.curPos.z;
    const dist = Math.hypot(dx, dz);
    if (dist <= reachM && standoffM > 0 && this._isOpClearOfGroundFlowAndBenches(op.curPos.x, op.curPos.z, lvId, op)) {
      op.faceTarget = faceTarget || targetWorld;
      op.state = nextState;
      op.timer = nextTimer;
      return false;
    }
    const convNormalStand = standoffM > 0
      ? this._resolveConveyorNormalStandoff(op, targetWorld, standoffM, lvId, reachM)
      : null;
    let stand = convNormalStand || (dist > 0.001 && standoffM > 0
      ? {
          x: targetWorld.x - (dx / dist) * standoffM,
          y: op.homePos.y,
          z: targetWorld.z - (dz / dist) * standoffM
        }
      : { x: targetWorld.x, y: op.homePos.y, z: targetWorld.z });
    const safeGoal0 = this._pushOutAndSlideOpFromObstacles(stand.x, stand.z, op.curPos.x, op.curPos.z, null, null, lvId, 0, op);
    stand.x = safeGoal0.x;
    stand.z = safeGoal0.z;
    if (op.simLineKey && this.lineIndex) {
      stand = this.lineIndex.clampWorldPosToLine(stand, op.simLineKey, lvId, 0.14);
      // Đẩy ngược khỏi vật cản sau khi kẹp vạch vàng để vạch hẹp không bao giờ ép chân OP ngập vào máy/băng tải
      const safeAfterClamp = this._pushOutAndSlideOpFromObstacles(stand.x, stand.z, op.curPos.x, op.curPos.z, null, null, lvId, 0, op);
      stand.x = safeAfterClamp.x;
      stand.z = safeAfterClamp.z;
      // Nếu sau khi kẹp trong vạch chuyền mà vẫn không thể với tới đích (ngoài tầm tay) -> hủy, KHÔNG ĐƯỢC NÉM XA!
      const reachAfterClamp = Math.hypot(targetWorld.x - stand.x, targetWorld.z - stand.z);
      if (reachAfterClamp > Math.max(reachM, standoffM) + 0.62) {
        this._abortCrossLineAction(op);
        return false;
      }
    }
    if (Math.hypot(stand.x - op.curPos.x, stand.z - op.curPos.z) <= 0.08) {
      op.faceTarget = faceTarget || targetWorld;
      op.state = nextState;
      op.timer = nextTimer;
      return false;
    }
    op.walkGoal = stand;
    op.walkWaypoints = this._computeOpWalkWaypoints(op, stand.x, stand.z, lvId);
    op.walkWpIdx = 1;
    op.homeWaypoints = null;
    op.walkNextState = nextState;
    op.walkNextTimer = nextTimer;
    op.walkFaceTarget = faceTarget || targetWorld;
    op.faceTarget = (Array.isArray(op.walkWaypoints) && op.walkWaypoints[1])
      ? { x: op.walkWaypoints[1].x, y: stand.y, z: op.walkWaypoints[1].z }
      : stand;
    op.state = 'WALKING';
    return true;
  }

  _stepWalkingOp(op, dt, walkSpeed) {
    if (!op.walkGoal) {
      op.walkWaypoints = null;
      op.state = 'IDLE';
      return;
    }
    const lvId = op.part.levelId || 'lv-1';
    const prevX = op.curPos.x;
    const prevZ = op.curPos.z;
    op.walkTimeSec += dt;
    const step = walkSpeed * dt;
    const distToGoal = Math.hypot(op.walkGoal.x - op.curPos.x, op.walkGoal.z - op.curPos.z);

    let steerX = op.walkGoal.x;
    let steerZ = op.walkGoal.z;
    if (Array.isArray(op.walkWaypoints) && op.walkWaypoints.length > 2) {
      while (op.walkWpIdx < op.walkWaypoints.length - 1) {
        const wp = op.walkWaypoints[op.walkWpIdx];
        if (Math.hypot(wp.x - op.curPos.x, wp.z - op.curPos.z) <= Math.max(0.26, step + 0.08)) {
          op.walkWpIdx += 1;
          op.walkWpStall = 0;
        } else {
          break;
        }
      }
      const curWp = op.walkWaypoints[op.walkWpIdx];
      if (curWp && op.walkWpIdx < op.walkWaypoints.length - 1) {
        steerX = curWp.x;
        steerZ = curWp.z;
      }
    }

    if (distToGoal <= step + 0.03) {
      op.curPos.x = op.walkGoal.x;
      op.curPos.z = op.walkGoal.z;
      op.walkWaypoints = null;
      op.walkWpIdx = 0;
      op.walkWpStall = 0;
      op.faceTarget = op.walkFaceTarget || op.faceTarget;
      op.state = op.walkNextState || 'IDLE';
      op.timer = op.walkNextTimer || 0;
    } else {
      const dx = steerX - op.curPos.x;
      const dz = steerZ - op.curPos.z;
      const dist = Math.hypot(dx, dz);
      if (dist > 1e-4) {
        op.curPos.x += (dx / dist) * Math.min(dist, step);
        op.curPos.z += (dz / dist) * Math.min(dist, step);
      }
      op.faceTarget = { x: steerX, y: op.walkGoal.y, z: steerZ };
    }
    if (op.simLineKey && this.lineIndex) {
      const clamped = this.lineIndex.clampWorldPosToLine(op.curPos, op.simLineKey, lvId, 0.12);
      op.curPos.x = clamped.x;
      op.curPos.z = clamped.z;
    }
    const safePos = this._pushOutAndSlideOpFromObstacles(
      op.curPos.x, op.curPos.z, prevX, prevZ, steerX, steerZ, lvId, step, op
    );
    op.curPos.x = safePos.x;
    op.curPos.z = safePos.z;
    if (Array.isArray(op.walkWaypoints) && op.walkWpIdx < op.walkWaypoints.length - 1) {
      const movedM = Math.hypot(op.curPos.x - prevX, op.curPos.z - prevZ);
      if (movedM < Math.min(0.015, step * 0.25)) {
        op.walkWpStall = (op.walkWpStall || 0) + 1;
        if (op.walkWpStall >= 3) {
          op.walkWpIdx += 1;
          op.walkWpStall = 0;
        }
      } else {
        op.walkWpStall = 0;
      }
    }
    const handPos = this._opHandWorld(op);
    const isWalkingToPick = [
      'STN_PICK', 'OUT_PICK', 'TEST_BELT_PICK', 'IN_PICK_PROD', 'IN_PICK_JIG', 'WORKING_ON_BELT'
    ].includes(op.walkNextState);
    const stepIdx = this._stepItemsIdx || null;
    if (op.heldItemId) {
      const it = stepIdx ? stepIdx.get(op.heldItemId) : this.items.find(x => x.id === op.heldItemId);
      if (it) {
        if (it.location === 'flow') {
          // NEVER stamp a floating worldOverride onto an item still riding a conveyor belt!
          it.worldOverride = null;
        } else if (isWalkingToPick) {
          // Keep item resting cleanly at its pick origin until OP arrives and actually picks it up!
          if (op.pickOriginWorld) it.worldOverride = { ...op.pickOriginWorld };
        } else {
          it.worldOverride = { ...handPos };
        }
      }
    }
    if (op.heldJigId) {
      const jg = stepIdx ? stepIdx.get(op.heldJigId) : this.items.find(x => x.id === op.heldJigId);
      if (jg) {
        if (jg.location === 'flow') {
          jg.worldOverride = null;
        } else if (op.walkNextState === 'IN_PICK_JIG') {
          if (op.jigOriginWorld) jg.worldOverride = { ...op.jigOriginWorld };
        } else {
          jg.worldOverride = { ...handPos };
        }
      }
    }
    if (op.heldCartonId || op.heldPalletId) {
      const look = op.walkGoal || op.faceTarget || { x: op.curPos.x + op.faceDir.x, z: op.curPos.z + op.faceDir.z };
      const ldx = look.x - op.curPos.x;
      const ldz = look.z - op.curPos.z;
      const lLen = Math.hypot(ldx, ldz) || 1;
      const fx = ldx / lLen;
      const fz = ldz / lLen;
      const yaw = Math.atan2(fx, fz);
      if (op.heldCartonId) {
        const cCnt = this.containers.get(op.heldCartonId);
        if (cCnt) {
          cCnt.curWorldPosM = { x: op.curPos.x + fx * 0.42, y: op.curPos.y + 0.86, z: op.curPos.z + fz * 0.42 };
          cCnt.curRotY = yaw;
          cCnt.worldCenter = { x: cCnt.curWorldPosM.x, y: cCnt.curWorldPosM.y + cCnt.localItemY, z: cCnt.curWorldPosM.z };
        }
      }
      if (op.heldPalletId) {
        const pCnt = this.containers.get(op.heldPalletId);
        if (pCnt) {
          pCnt.curWorldPosM = { x: op.curPos.x + fx * 0.56, y: op.curPos.y + 0.40, z: op.curPos.z + fz * 0.56 };
          pCnt.curRotY = yaw;
          pCnt.worldCenter = { x: pCnt.curWorldPosM.x, y: pCnt.curWorldPosM.y + pCnt.localItemY, z: pCnt.curWorldPosM.z };
        }
      }
    }
  }

  _createStepItemsIndex() {
    const EMPTY = this._stepIdxEmpty || (this._stepIdxEmpty = []);
    const s = this._stepIdxScratch || (this._stepIdxScratch = {
      itemById: new Map(),
      flowByNode: new Map(),
      benchById: new Map(),
      benchByLevel: new Map(),
      benchCountById: new Map(),
      jigCountByLine: new Map(),
      arrPool: []
    });
    const recycleMapArrs = (m) => {
      for (const arr of m.values()) {
        arr.length = 0;
        s.arrPool.push(arr);
      }
      m.clear();
    };
    const takeArr = () => (s.arrPool.length ? s.arrPool.pop() : []);
    s.itemById.clear();
    recycleMapArrs(s.flowByNode);
    recycleMapArrs(s.benchById);
    recycleMapArrs(s.benchByLevel);
    s.benchCountById.clear();
    s.jigCountByLine.clear();

    const itemById = s.itemById;
    const flowByNode = s.flowByNode;
    const benchById = s.benchById;
    const benchByLevel = s.benchByLevel;
    const benchCountById = s.benchCountById;
    const jigCountByLine = s.jigCountByLine;
    let totalJigCount = 0;
    let nextArrIdx = 0;
    let liveCount = 0;
    let hasRemoved = false;

    const insertOrdered = (arr, it) => {
      let pos = arr.length;
      while (pos > 0 && arr[pos - 1]._stepArrIdx > it._stepArrIdx) pos--;
      if (pos === arr.length) arr.push(it);
      else arr.splice(pos, 0, it);
    };
    const removeFromArr = (arr, it) => {
      if (!arr) return;
      const k = arr.indexOf(it);
      if (k >= 0) arr.splice(k, 1);
    };
    const attach = (it) => {
      if (it.location === 'flow' && it.nodeId) {
        let arr = flowByNode.get(it.nodeId);
        if (!arr) { arr = takeArr(); flowByNode.set(it.nodeId, arr); }
        insertOrdered(arr, it);
      } else if (it.location === 'bench' && it.benchId) {
        benchCountById.set(it.benchId, (benchCountById.get(it.benchId) || 0) + 1);
        let idArr = benchById.get(it.benchId);
        if (!idArr) { idArr = takeArr(); benchById.set(it.benchId, idArr); }
        insertOrdered(idArr, it);
        const wb = this.workbenches.get(it.benchId);
        const blv = wb ? (wb.part.levelId || 'lv-1') : 'lv-1';
        let lvArr = benchByLevel.get(blv);
        if (!lvArr) { lvArr = takeArr(); benchByLevel.set(blv, lvArr); }
        insertOrdered(lvArr, it);
      }
    };
    const detach = (it) => {
      if (it.location === 'flow' && it.nodeId) {
        removeFromArr(flowByNode.get(it.nodeId), it);
      } else if (it.location === 'bench' && it.benchId) {
        const prev = benchCountById.get(it.benchId) || 0;
        if (prev > 0) benchCountById.set(it.benchId, prev - 1);
        removeFromArr(benchById.get(it.benchId), it);
        const wb = this.workbenches.get(it.benchId);
        const blv = wb ? (wb.part.levelId || 'lv-1') : 'lv-1';
        removeFromArr(benchByLevel.get(blv), it);
      }
    };

    for (let i = 0; i < this.items.length; i++) {
      const it = this.items[i];
      it._stepArrIdx = nextArrIdx++;
      itemById.set(it.id, it);
      liveCount += 1;
      if (it.kind === 'jig' || it.onJig) {
        totalJigCount += 1;
        const lk = it.simLineKey || '';
        jigCountByLine.set(lk, (jigCountByLine.get(lk) || 0) + 1);
      }
      attach(it);
    }

    return {
      get liveCount() { return liveCount; },
      get(id) { return id ? (itemById.get(id) || null) : null; },
      getFlow(nodeId) { return nodeId ? (flowByNode.get(nodeId) || EMPTY) : EMPTY; },
      getBenchById(benchId) { return benchId ? (benchById.get(benchId) || EMPTY) : EMPTY; },
      getBenchLevel(lvId) { return benchByLevel.get(lvId || 'lv-1') || EMPTY; },
      countBench(benchId) { return benchCountById.get(benchId) || 0; },
      countActiveJigs(lineKey) { return lineKey ? (jigCountByLine.get(lineKey) || 0) : totalJigCount; },
      add(it) {
        it._stepArrIdx = nextArrIdx++;
        this.itemsRef.push(it);
        itemById.set(it.id, it);
        liveCount += 1;
        if (it.kind === 'jig' || it.onJig) {
          totalJigCount += 1;
          const lk = it.simLineKey || '';
          jigCountByLine.set(lk, (jigCountByLine.get(lk) || 0) + 1);
        }
        attach(it);
      },
      setOnJig(it, val) {
        const wasJig = Boolean(it.kind === 'jig' || it.onJig);
        it.onJig = Boolean(val);
        const nowJig = Boolean(it.kind === 'jig' || it.onJig);
        if (wasJig !== nowJig) {
          const d = nowJig ? 1 : -1;
          totalJigCount += d;
          const lk = it.simLineKey || '';
          jigCountByLine.set(lk, (jigCountByLine.get(lk) || 0) + d);
        }
      },
      relocate(it, nextLoc, nextNodeId = it.nodeId, nextBenchId = it.benchId) {
        detach(it);
        it.location = nextLoc;
        it.nodeId = nextNodeId;
        it.benchId = nextBenchId;
        attach(it);
      },
      remove(id) {
        const it = id ? itemById.get(id) : null;
        if (!it) return;
        detach(it);
        itemById.delete(id);
        if (it.kind === 'jig' || it.onJig) {
          totalJigCount -= 1;
          const lk = it.simLineKey || '';
          jigCountByLine.set(lk, (jigCountByLine.get(lk) || 0) - 1);
        }
        it.location = 'removed';
        liveCount -= 1;
        hasRemoved = true;
      },
      findInFlowPair(nodeIdA, nodeIdB, pred) {
        const arrA = nodeIdA ? (flowByNode.get(nodeIdA) || EMPTY) : EMPTY;
        const arrB = (nodeIdB && nodeIdB !== nodeIdA) ? (flowByNode.get(nodeIdB) || EMPTY) : EMPTY;
        if (!arrB.length) {
          for (let i = 0; i < arrA.length; i++) {
            if (pred(arrA[i])) return arrA[i];
          }
          return null;
        }
        if (!arrA.length) {
          for (let j = 0; j < arrB.length; j++) {
            if (pred(arrB[j])) return arrB[j];
          }
          return null;
        }
        let i = 0, j = 0;
        while (i < arrA.length && j < arrB.length) {
          const cand = arrA[i]._stepArrIdx <= arrB[j]._stepArrIdx ? arrA[i++] : arrB[j++];
          if (pred(cand)) return cand;
        }
        while (i < arrA.length) { if (pred(arrA[i++])) return arrA[i - 1]; }
        while (j < arrB.length) { if (pred(arrB[j++])) return arrB[j - 1]; }
        return null;
      },
      filterInFlowPair(nodeIdA, nodeIdB, pred) {
        const out = [];
        this.findInFlowPair(nodeIdA, nodeIdB, (it) => {
          if (pred(it)) out.push(it);
          return false;
        });
        return out;
      },
      compact() {
        if (!hasRemoved) return;
        const arr = this.itemsRef;
        let w = 0;
        for (let r = 0; r < arr.length; r++) {
          if (arr[r].location !== 'removed') arr[w++] = arr[r];
        }
        arr.length = w;
        hasRemoved = false;
      },
      itemsRef: this.items
    };
  }

  _getOpTopoCache() {
    if (this._opTopoCache) return this._opTopoCache;
    let hasBenchInputOp = false;
    const operatorById = new Map();
    const outOpsByScope = new Map();
    const packersByScope = new Map();
    const opsByStream = new Map();
    const hasTestOpByStream = new Set();
    for (let oi = 0; oi < this.operators.length; oi++) {
      const o = this.operators[oi];
      operatorById.set(o.part.id, o);
      const olv = o.part.levelId || 'lv-1';
      const osk = o.streamKey || o.simLineKey || '';
      const scopeKey = `${olv}|${osk}`;
      if (o.role === 'input' && (!o.targetConveyorId || o.primaryWorkspace === 'bench')) {
        hasBenchInputOp = true;
      }
      if (o.role === 'test') {
        hasTestOpByStream.add(osk);
      } else if (o.role === 'output') {
        let arr = outOpsByScope.get(scopeKey);
        if (!arr) { arr = []; outOpsByScope.set(scopeKey, arr); }
        arr.push(o);
      } else if (o.role === 'packing') {
        let arr = packersByScope.get(scopeKey);
        if (!arr) { arr = []; packersByScope.set(scopeKey, arr); }
        arr.push(o);
      }
      let sArr = opsByStream.get(osk);
      if (!sArr) { sArr = []; opsByStream.set(osk, sArr); }
      sArr.push(o);
    }

    const palletStationById = new Map();
    const palletStationByOutOp = new Map();
    const palletStationsByScope = new Map();
    if (this.palletStations?.length) {
      for (let si = 0; si < this.palletStations.length; si++) {
        const st = this.palletStations[si];
        palletStationById.set(st.id, st);
        if (st.outOpId && !palletStationByOutOp.has(st.outOpId)) {
          palletStationByOutOp.set(st.outOpId, st);
        }
        const sk = `${st.levelId || 'lv-1'}|${st.streamKey || st.simLineKey || ''}`;
        let arr = palletStationsByScope.get(sk);
        if (!arr) { arr = []; palletStationsByScope.set(sk, arr); }
        arr.push(st);
      }
    }

    let containersByLv = null;
    const scopedContainersCache = new Map();
    const getScopedContainers = (lvId, opLineKey) => {
      const lk = opLineKey || '';
      const ck = `${lvId}\0${lk}`;
      let hit = scopedContainersCache.get(ck);
      if (hit) return hit;
      if (!containersByLv) {
        containersByLv = new Map();
        for (const entry of this.containers.entries()) {
          const clv = entry[1].part.levelId || 'lv-1';
          let arr = containersByLv.get(clv);
          if (!arr) { arr = []; containersByLv.set(clv, arr); }
          arr.push(entry);
        }
      }
      const lvEntries = containersByLv.get(lvId) || [];
      hit = [];
      for (let i = 0; i < lvEntries.length; i++) {
        const c = lvEntries[i][1];
        const clk = c.simLineKey || '';
        if (!clk || clk === lk) hit.push(lvEntries[i]);
      }
      scopedContainersCache.set(ck, hit);
      return hit;
    };

    let testStationsByLv = null;
    const scopedTestStationsCache = new Map();
    const getScopedTestStations = (lvId, opLineKey) => {
      const lk = opLineKey || '';
      const ck = `${lvId}\0${lk}`;
      let hit = scopedTestStationsCache.get(ck);
      if (hit) return hit;
      if (!testStationsByLv) {
        testStationsByLv = new Map();
        for (const ts of this.testStations.values()) {
          const tlv = ts.part.levelId || 'lv-1';
          let arr = testStationsByLv.get(tlv);
          if (!arr) { arr = []; testStationsByLv.set(tlv, arr); }
          arr.push(ts);
        }
      }
      const lvTs = testStationsByLv.get(lvId) || [];
      hit = [];
      for (let i = 0; i < lvTs.length; i++) {
        const ts = lvTs[i];
        const tlk = ts.simLineKey || '';
        if (!tlk || tlk === lk) hit.push(ts);
      }
      scopedTestStationsCache.set(ck, hit);
      return hit;
    };

    this._opTopoCache = {
      hasBenchInputOp,
      operatorById,
      outOpsByScope,
      packersByScope,
      opsByStream,
      hasTestOpByStream,
      palletStationById,
      palletStationByOutOp,
      palletStationsByScope,
      getScopedContainers,
      getScopedTestStations
    };
    return this._opTopoCache;
  }

  _stepOperators(dt) {
    if (!this.operators.length) return;
    if (!this._opWorldTickCache) this._opWorldTickCache = new Map();
    else this._opWorldTickCache.clear();
    const idx = this._createStepItemsIndex();
    this._stepItemsIdx = idx;

    const {
      hasBenchInputOp,
      operatorById,
      outOpsByScope,
      packersByScope,
      opsByStream,
      hasTestOpByStream,
      palletStationById,
      palletStationByOutOp,
      palletStationsByScope,
      getScopedContainers,
      getScopedTestStations
    } = this._getOpTopoCache();

    const itemMatchesOpStream = (it, op) => !it?.streamKey || !op?.streamKey || it.streamKey === op.streamKey;

    const findBenchCandidateFor = (op, matchFn) => {
      let best = null;
      let bestScore = Infinity;
      const lvId = op.part.levelId || 'lv-1';
      const benchPool = idx.getBenchLevel(lvId);
      for (let bi = 0; bi < benchPool.length; bi++) {
        const it = benchPool[bi];
        if (it.location !== 'bench' || it.kind !== 'product' || it.reservedByOpId || op.processedIds.has(it.id)) continue;
        if (!itemMatchesOpStream(it, op)) continue;
        if (!matchFn(it)) continue;
        const wbCand = this.workbenches.get(it.benchId);
        if (!wbCand) continue;
        const pt = it.worldOverride || wbCand.slotWorld;
        if (!this._canOpAccessLineTarget(op.simLineKey, wbCand.simLineKey, pt.x, pt.z, lvId)) continue;
        const d = Math.hypot(pt.x - op.curPos.x, pt.z - op.curPos.z);
        if (d > 6.5) continue;
        const sameBenchBonus = it.benchId === op.benchId ? -0.6 : 0;
        if (d + sameBenchBonus < bestScore) {
          bestScore = d + sameBenchBonus;
          best = it;
        }
      }
      return best;
    };

    const countBenchItems = (benchId) => idx.countBench(benchId);

    const pickAvailableInputContainer = (op) => {
      const ids = op.inputContainerIds?.length ? op.inputContainerIds : (op.containerId ? [op.containerId] : []);
      const findInSubtree = (cid) => {
        const c = this.containers.get(cid);
        if (!c || this._isContainerUnavailable(c)) return null;
        if (c.childContainerIds?.length > 0) {
          for (const childId of c.childContainerIds) {
            const found = findInSubtree(childId);
            if (found) return found;
          }
          return null;
        }
        return c.storedCount > 0 ? c : null;
      };
      for (const cid of ids) {
        const hit = findInSubtree(cid);
        if (hit) return hit;
      }
      return null;
    };

    const pickAvailableOutputContainer = (op) => {
      const ids = op.outputContainerIds?.length
        ? op.outputContainerIds
        : (op.outputContainerId ? [op.outputContainerId] : (op.containerId ? [op.containerId] : []));
      const findInSubtree = (cid) => {
        const c = this.containers.get(cid);
        if (!c || this._isContainerUnavailable(c) || this._isAncestorFull(c)) return null;
        const eff = this.getEffectiveContainerCount(c);
        if (eff.totalStored >= c.capacity) return null;
        if (c.childContainerIds?.length > 0) {
          for (const childId of c.childContainerIds) {
            const found = findInSubtree(childId);
            if (found) return found;
          }
          return null;
        }
        return c.storedCount < c.capacity ? c : null;
      };
      for (const cid of ids) {
        const hit = findInSubtree(cid);
        if (hit) return hit;
      }
      // Nếu OP Output đang làm việc trực tiếp với Pallet (KHÔNG thuộc usesCartonMode) và vừa được OP Packing cấp Pallet mới tại station -> nhận ngay Pallet đó!
      if (op.role === 'output' && !op.usesCartonMode && palletStationByOutOp.size) {
        const mySt = palletStationByOutOp.get(op.part.id);
        const stPal = mySt ? this._getActiveStationPallet(mySt) : null;
        if (stPal && !this._isContainerUnavailable(stPal)) {
          const eff = this.getEffectiveContainerCount(stPal);
          if (eff.totalStored < stPal.capacity) {
            if (!Array.isArray(op.outputContainerIds)) op.outputContainerIds = [];
            if (!op.outputContainerIds.includes(stPal.part.id)) op.outputContainerIds.push(stPal.part.id);
            op.outputContainerId = stPal.part.id;
            op.containerId = stPal.part.id;
            return stPal;
          }
        }
      }
      return null;
    };

    const pickAvailableJigContainer = (op) => {
      const ids = op.jigContainerIds?.length ? op.jigContainerIds : (op.jigContainerId ? [op.jigContainerId] : []);
      for (const cid of ids) {
        const c = this.containers.get(cid);
        if (c && !this._isContainerUnavailable(c) && c.storedCount > 0) return c;
      }
      return null;
    };

    const markAllEmptyIfNeeded = (ids) => {
      for (const cid of ids || []) {
        const c = this.containers.get(cid);
        if (c && c.storedCount <= 0) {
          c.statusText = `Hết phôi (0/${c.capacity}) · Dừng`;
        }
      }
    };

    const liveContainerAnchor = (cnt) => cnt
      ? (cnt.curWorldPosM
          ? { x: cnt.curWorldPosM.x, y: cnt.curWorldPosM.y + (cnt.localItemY || 0.12), z: cnt.curWorldPosM.z }
          : cnt.worldCenter)
      : null;

    const startInputProductPick = (op, cnt, pickT, forBench = false) => {
      // QUY TẮC BẮT BUỘC: Bỏ cấp tự động vô hạn — OP Input BẮT BUỘC phải có khay/thùng còn sức chứa (storedCount > 0)!
      if (!cnt || cnt.capacity <= 0 || cnt.storedCount <= 0) return false;
      cnt.storedCount = Math.max(0, cnt.storedCount - 1);
      cnt.statusText = cnt.storedCount <= 0
        ? `Hết phôi (0/${cnt.capacity}) · Dừng`
        : `Đang cấp (${cnt.storedCount}/${cnt.capacity})`;
      this._refreshAncestorContainerStatus(cnt);
      op.activeInputContainerId = cnt.part.id;
      op.containerId = cnt.part.id;
      const srcPos = liveContainerAnchor(cnt) || { x: op.homePos.x - 0.45, y: op.homePos.y + 0.4, z: op.homePos.z };
      const newItem = {
        id: `prd-${this._itemSeq++}`,
        kind: 'product',
        onJig: (forBench || op.claimedBeltJigId || this.nodes.get(op.targetConveyorId)?.hasLineJigLoop) ? false : Boolean(op.useJig),
        onBeltHoldOpId: null,
        location: 'op',
        nodeId: op.targetConveyorId || null,
        benchId: forBench ? (op.handoffBenchId || op.benchId) : null,
        distM: op.placeDistM || 0,
        stage: op.initialStage || this.initialStage,
        simLineKey: op.simLineKey || '',
        streamKey: op.streamKey || op.simLineKey || '',
        holdRemaining: 0,
        processedOnNode: null,
        bypassFlagged: false,
        waiting: false,
        worldOverride: { x: srcPos.x, y: srcPos.y + 0.04, z: srcPos.z }
      };
      idx.add(newItem);
      this.spawned += 1;
      op.heldItemId = newItem.id;
      op.pickOriginWorld = { ...srcPos };
      this._moveOpThen(op, srcPos, 0.72, 'IN_PICK_PROD', pickT, srcPos);
      return true;
    };

    try {
    for (const op of this.operators) {
      if (op._isPushingVehicle) continue;
      if (!this._isLineActiveInSim(op.simLineKey)) continue;
      const convNode = (op.targetConveyorId && this.nodes.has(op.targetConveyorId))
        ? this.nodes.get(op.targetConveyorId)
        : null;
      const wb = op.benchId ? this.workbenches.get(op.benchId) : null;
      if (!convNode && !wb && !(op.role === 'test' && op.testLabelKeys?.size) && op.role !== 'packing') continue;

      const activeInCnt = pickAvailableInputContainer(op);
      const cnt = (op.activeInputContainerId && this.containers.get(op.activeInputContainerId)) || activeInCnt || (op.containerId ? this.containers.get(op.containerId) : null);
      const activeOutCnt = pickAvailableOutputContainer(op);
      const outCnt = activeOutCnt || (op.activeOutputContainerId && this.containers.get(op.activeOutputContainerId)) || (op.outputContainerId ? this.containers.get(op.outputContainerId) : null);
      const jigCnt = pickAvailableJigContainer(op) || (op.jigContainerId ? this.containers.get(op.jigContainerId) : null);
      const retNode = op.returnNodeId ? this.nodes.get(op.returnNodeId) : null;
      const sepJigNode = op.separateJigConvId ? this.nodes.get(op.separateJigConvId) : null;
      const liveCt = this._applyEfficiency(
        Math.max(0.2, Number(op.part.cycleTimeSec || op.cfg.cycle_time_s || 2.4)),
        op.part.efficiencyPct ?? 100
      );
      const sampleOpCt = () => this._sampleCycleTime(
        Math.max(0.2, Number(op.part.cycleTimeSec || op.cfg.cycle_time_s || 2.4)),
        op.part.efficiencyPct ?? 100
      );
      const { pickT, placeT, walkSpeed } = this._opTimes(op);
      const beltWorkPt = convNode ? this._sampleSpline(convNode.worldPts, convNode.cum, op.pickDistM) : null;
      // Vị trí thao tác chuẩn 100% theo thứ tự ưu tiên: 1. Thái bản thao tác > 2. Bàn thao tác > 3. Băng tải (không bao giờ làm trên ghế, bàn phụ hay tại khay liệu!)
      const strictWorkPos = (op.primaryWorkspace === 'thai_ban' && op.thaiBanWorld)
        ? op.thaiBanWorld
        : (op.primaryWorkspace === 'bench' && wb)
          ? wb.slotWorld
          : beltWorkPt || (wb ? wb.slotWorld : { x: op.homePos.x + op.faceDir.x * 0.45, y: op.homePos.y + 0.85, z: op.homePos.z + op.faceDir.z * 0.45 });
      const defaultFacingPt = strictWorkPos;

      if (op._yieldHoldTimer > 0) {
        op._yieldHoldTimer = Math.max(0, op._yieldHoldTimer - dt);
        if (op.state === 'WALK_HOME') {
          op.state = 'IDLE';
        }
      }

      if (op.state === 'WALKING') {
        this._stepWalkingOp(op, dt, walkSpeed);
        continue;
      }

      // ---- 0. OP PALLET PACKING: Bê thùng Carton đầy của OP Output xếp nhiều tầng lên Pallet (unlink thùng khỏi OP Output) & cấp Pallet rỗng vào vị trí chỉ định khi Pallet đầy được xe kéo đi ----
      if (op.role === 'packing') {
        const lvId = op.part.levelId || 'lv-1';
        const opHandCarryPose = (distFwd = 0.44, liftY = 0.86) => {
          const look = op.faceTarget || { x: op.curPos.x + op.faceDir.x, z: op.curPos.z + op.faceDir.z };
          const ldx = look.x - op.curPos.x;
          const ldz = look.z - op.curPos.z;
          const lLen = Math.hypot(ldx, ldz) || 1;
          const fx = ldx / lLen;
          const fz = ldz / lLen;
          return {
            pos: { x: op.curPos.x + fx * distFwd, y: op.curPos.y + liftY, z: op.curPos.z + fz * distFwd },
            rotY: Math.atan2(fx, fz)
          };
        };

        if (op.state === 'IDLE' || op.state === 'WALK_HOME') {
          if (op.state === 'WALK_HOME') {
            this._stepOpWalkHome(op, dt, walkSpeed, defaultFacingPt);
          }

          // ƯU TIÊN 1: Kiểm tra Vị trí chỉ định Pallet của OP Output có đang trống (do xe vừa kéo Pallet đầy đi) hay không -> bê Pallet rỗng dự phòng vào lắp chỗ ngay!
          const opStreamKey = op.streamKey || op.simLineKey || '';
          const scopeKey = `${lvId}|${opStreamKey}`;
          const scopeStations = palletStationsByScope.get(scopeKey) || [];
          const scopePackers = packersByScope.get(scopeKey) || [];
          const scopedContainers = getScopedContainers(lvId, op.simLineKey);
          const activeStationPalletIds = new Set();
          let emptyStation = null;
          let bestStationDist = Infinity;
          for (let si = 0; si < scopeStations.length; si++) {
            const st = scopeStations[si];
            const actPal = this._getActiveStationPallet(st);
            if (actPal) {
              activeStationPalletIds.add(actPal.part.id);
              continue;
            }
            const claimedByOtherPacker = scopePackers.some(o => o !== op && o.targetStationId === st.id);
            if (claimedByOtherPacker) continue;
            const dSt = Math.hypot(st.posM.x - op.homePos.x, st.posM.z - op.homePos.z);
            if (dSt <= 20.0 && dSt < bestStationDist) {
              bestStationDist = dSt;
              emptyStation = st;
            }
          }

          if (emptyStation) {
            let bestReservePal = null;
            let bestResScore = Infinity;
            for (let ci = 0; ci < scopedContainers.length; ci++) {
              const [cid, c] = scopedContainers[ci];
              if (!isPalletLikePart(c.part)) continue;
              if (c.movedAway || c.carriedByAgvId || c.carriedByOpId) continue;
              if (activeStationPalletIds.has(cid)) continue;
              const eff = this.getEffectiveContainerCount(c);
              if (eff.totalStored > 0 || (c.childContainerIds?.length || 0) > 0) continue;

              const pos = c.curWorldPosM || c.homePosM;
              if (!this._canOpAccessLineTarget(op.simLineKey, c.simLineKey, pos.x, pos.z, lvId)) continue;
              const d = Math.hypot(pos.x - op.curPos.x, pos.z - op.curPos.z);
              if (d > 22.0) continue;
              const linkBonus = c.linkedOpId === op.part.id ? -4.0 : 0;
              // Nếu đống Pallet dự phòng đang xếp chồng lên nhau, luôn lấy chiếc nằm trên đỉnh trước!
              const topStackBonus = -(pos.y - op.homePos.y) * 10.0;
              const score = d + linkBonus + topStackBonus;
              if (score < bestResScore) {
                bestResScore = score;
                bestReservePal = c;
              }
            }

            if (bestReservePal) {
              if (bestReservePal.parentContainerId) {
                const lowPal = this.containers.get(bestReservePal.parentContainerId);
                if (lowPal && Array.isArray(lowPal.childContainerIds)) {
                  lowPal.childContainerIds = lowPal.childContainerIds.filter(x => x !== bestReservePal.part.id);
                }
                bestReservePal.parentContainerId = null;
              }
              bestReservePal.carriedByOpId = op.part.id;
              bestReservePal.statusText = 'OP Packing đang bê Pallet rỗng';
              op.heldPalletId = bestReservePal.part.id;
              op.targetStationId = emptyStation.id;
              op.pickOriginWorld = { ...(bestReservePal.curWorldPosM || bestReservePal.homePosM) };
              op.pickOriginRotY = bestReservePal.curRotY ?? bestReservePal.homeRotY ?? 0;
              this._moveOpThen(op, op.pickOriginWorld, 0.85, 'PACK_PICK_PALLET', pickT, op.pickOriginWorld);
              continue;
            }
          }

          // ƯU TIÊN 2: Tìm Thùng Carton ĐẦY của OP Output cùng luồng/chuyền và xếp chồng lên Pallet làm việc
          const outOpsOnLv = outOpsByScope.get(scopeKey) || [];
          const outOpIdsOnLv = new Set();
          const outContainerOwner = new Map();
          for (let oi = 0; oi < outOpsOnLv.length; oi++) {
            const outOp = outOpsOnLv[oi];
            outOpIdsOnLv.add(outOp.part.id);
            for (const cid of outOp.outputContainerIds || []) {
              outContainerOwner.set(cid, outOp.part.id);
            }
          }

          let stationPallets = null;
          let fallbackPallets = null;
          let bestJob = null;
          let bestJobScore = Infinity;
          for (let ci = 0; ci < scopedContainers.length; ci++) {
            const [cid, c] = scopedContainers[ci];
            if (this.nodes.has(cid) || isPalletLikePart(c.part)) continue;
            if (c.movedAway || c.carriedByAgvId || c.carriedByOpId) continue;
            if (c.storedCount < c.capacity || c.capacity <= 0) continue;
            const cPos = c.curWorldPosM || c.homePosM;
            if (!this._canOpAccessLineTarget(op.simLineKey, c.simLineKey, cPos.x, cPos.z, lvId)) continue;

            // Bỏ qua thùng đã nằm yên trên 1 Pallet rồi
            if (c.parentContainerId) {
              const pCnt = this.containers.get(c.parentContainerId);
              if (pCnt && isPalletLikePart(pCnt.part)) continue;
            }

            const ownerOutId = outContainerOwner.get(cid) || (c.linkedOpId && outOpIdsOnLv.has(c.linkedOpId) ? c.linkedOpId : null);
            const isOutputCarton = Boolean(ownerOutId || (!c.linkedOpId && (c.role === 'output' || c.unlinkedByPacker)));
            if (!isOutputCarton) continue;

            const dCarton = Math.hypot(cPos.x - op.curPos.x, cPos.z - op.curPos.z);
            if (dCarton > 18.0) continue;

            // Tìm Pallet làm việc tương ứng cùng luồng/chuyền còn chỗ xếp theo công thức số tầng
            if (!stationPallets) {
              stationPallets = [];
              for (let si = 0; si < scopeStations.length; si++) {
                const st = scopeStations[si];
                const actPal = this._getActiveStationPallet(st);
                if (actPal) stationPallets.push({ pal: actPal, outOpId: st.outOpId });
              }
            }
            let candidatePallets;
            if (stationPallets.length) {
              candidatePallets = stationPallets.map(sp => ({
                pal: sp.pal,
                preferBonus: (ownerOutId && sp.outOpId === ownerOutId) ? -3.0 : 0
              }));
            } else {
              if (!fallbackPallets) {
                fallbackPallets = [];
                for (let pi = 0; pi < scopedContainers.length; pi++) {
                  const pCand = scopedContainers[pi][1];
                  if (!isPalletLikePart(pCand.part)) continue;
                  if (pCand.movedAway || pCand.carriedByAgvId || pCand.carriedByOpId) continue;
                  if (pCand.linkedOpId === op.part.id) continue;
                  const pCandPos = pCand.curWorldPosM || pCand.homePosM;
                  if (!this._canOpAccessLineTarget(op.simLineKey, pCand.simLineKey, pCandPos.x, pCandPos.z, lvId)) continue;
                  fallbackPallets.push({ pal: pCand, preferBonus: 0 });
                }
              }
              candidatePallets = fallbackPallets;
            }

            for (const { pal, preferBonus } of candidatePallets) {
              let inFlightCartons = 0;
              let inFlightUnits = 0;
              for (let pi = 0; pi < this.operators.length; pi++) {
                const otherOp = this.operators[pi];
                if (otherOp === op || otherOp.role !== 'packing' || otherOp.targetPalletId !== pal.part.id || !otherOp.heldCartonId) continue;
                inFlightCartons += 1;
                const hc = this.containers.get(otherOp.heldCartonId);
                inFlightUnits += Math.max(1, Number(hc?.storedCount || hc?.capacity || 1));
              }
              const nextSlotIdx = (pal.childContainerIds?.length || 0) + inFlightCartons;
              const slotInfo = this._computePalletCartonSlot(pal, c, nextSlotIdx);
              if (!slotInfo.canFit) continue;
              if (inFlightUnits > 0) {
                const effNow = this.getEffectiveContainerCount(pal);
                const palMax = Math.max(1, Number(pal.capacity || 24));
                if (effNow.totalStored + inFlightUnits + slotInfo.itemsPerCarton > palMax) continue;
              }
              const pPos = pal.curWorldPosM || pal.homePosM;
              const score = dCarton + Math.hypot(pPos.x - cPos.x, pPos.z - cPos.z) * 0.35 + preferBonus;
              if (score < bestJobScore) {
                bestJobScore = score;
                bestJob = { carton: c, pallet: pal, slotInfo };
              }
            }
          }

          if (bestJob) {
            bestJob.carton.carriedByOpId = op.part.id;
            op.heldCartonId = bestJob.carton.part.id;
            op.targetPalletId = bestJob.pallet.part.id;
            op.packSlotInfo = bestJob.slotInfo;
            op.pickOriginWorld = { ...(bestJob.carton.curWorldPosM || bestJob.carton.homePosM) };
            op.pickOriginRotY = bestJob.carton.curRotY ?? bestJob.carton.homeRotY ?? 0;
            this._moveOpThen(op, op.pickOriginWorld, 0.74, 'PACK_PICK_CARTON', pickT, op.pickOriginWorld);
            continue;
          }

          if (op.state === 'IDLE' && Math.hypot(op.homePos.x - op.curPos.x, op.homePos.z - op.curPos.z) > 0.14) {
            op.state = 'WALK_HOME';
          }
        } else if (op.state === 'PACK_PICK_PALLET') {
          const palCnt = op.heldPalletId ? this.containers.get(op.heldPalletId) : null;
          const station = palletStationById.get(op.targetStationId);
          if (!palCnt || !station) {
            if (palCnt) palCnt.carriedByOpId = null;
            op.heldPalletId = null;
            op.targetStationId = null;
            op.state = 'IDLE';
            continue;
          }
          op.timer -= dt;
          op.pickPlaceTimeSec += dt;
          const t = 1 - Math.max(0, op.timer / pickT);
          const start = op.pickOriginWorld || palCnt.homePosM;
          const carry = opHandCarryPose(0.56, 0.40);
          palCnt.curWorldPosM = {
            x: start.x + (carry.pos.x - start.x) * t,
            y: start.y + (carry.pos.y - start.y) * t + Math.sin(t * Math.PI) * 0.08,
            z: start.z + (carry.pos.z - start.z) * t
          };
          palCnt.curRotY = carry.rotY;
          palCnt.worldCenter = { x: palCnt.curWorldPosM.x, y: palCnt.curWorldPosM.y + palCnt.localItemY, z: palCnt.curWorldPosM.z };
          if (op.timer <= 0) {
            this._moveOpThen(op, station.posM, 0.88, 'PACK_PLACE_PALLET', placeT, station.posM);
          }
        } else if (op.state === 'PACK_PLACE_PALLET') {
          const palCnt = op.heldPalletId ? this.containers.get(op.heldPalletId) : null;
          const station = palletStationById.get(op.targetStationId);
          if (!palCnt || !station) {
            if (palCnt) palCnt.carriedByOpId = null;
            op.heldPalletId = null;
            op.targetStationId = null;
            op.state = 'IDLE';
            continue;
          }
          op.timer -= dt;
          op.pickPlaceTimeSec += dt;
          const t = 1 - Math.max(0, op.timer / placeT);
          const carry = opHandCarryPose(0.56, 0.40);
          const dest = station.posM;
          palCnt.curWorldPosM = {
            x: carry.pos.x + (dest.x - carry.pos.x) * t,
            y: carry.pos.y + (dest.y - carry.pos.y) * t + Math.sin(t * Math.PI) * 0.08,
            z: carry.pos.z + (dest.z - carry.pos.z) * t
          };
          palCnt.curRotY = station.rotY;
          palCnt.worldCenter = { x: palCnt.curWorldPosM.x, y: palCnt.curWorldPosM.y + palCnt.localItemY, z: palCnt.curWorldPosM.z };
          if (op.timer <= 0) {
            palCnt.curWorldPosM = { ...dest };
            palCnt.curRotY = station.rotY;
            palCnt.worldCenter = { x: dest.x, y: dest.y + palCnt.localItemY, z: dest.z };
            palCnt.carriedByOpId = null;
            // Đánh dấu Pallet dự phòng đã đặt vào vị trí trạm; bộ lọc rebuildNetwork không bao giờ loại bỏ Pallet vì placedByPacker!
            palCnt.placedByPacker = true;
            palCnt.replenishedByPacker = true;
            palCnt.role = 'output';
            if (!palCnt.part.flowLabel && station.flowLabel) {
              if (this._origFlowLabels && !this._origFlowLabels.has(palCnt.part.id)) {
                this._origFlowLabels.set(palCnt.part.id, palCnt.part.flowLabel ?? '');
              }
              palCnt.part.flowLabel = station.flowLabel;
            }
            if (station.outOpId) {
              if (!this._origPartLinks.has(palCnt.part.id)) {
                this._origPartLinks.set(palCnt.part.id, palCnt.part.linkedOpId || null);
              }
              palCnt.linkedOpId = station.outOpId;
              palCnt.part.linkedOpId = station.outOpId;
              const outOp = operatorById.get(station.outOpId);
              if (outOp) {
                const hasActiveNonPalletCarton = (outOp.outputContainerIds || []).some(cid => {
                  const oc = this.containers.get(cid);
                  return oc && !isPalletLikePart(oc.part) && !this._isContainerUnavailable(oc) && oc.storedCount < oc.capacity;
                });
                if (!outOp.usesCartonMode && !hasActiveNonPalletCarton) {
                  if (!Array.isArray(outOp.outputContainerIds)) outOp.outputContainerIds = [];
                  if (!outOp.outputContainerIds.includes(palCnt.part.id)) {
                    outOp.outputContainerIds.push(palCnt.part.id);
                  }
                  outOp.outputContainerId = palCnt.part.id;
                  outOp.containerId = palCnt.part.id;
                  outOp.activeOutputContainerId = palCnt.part.id;
                }
              }
            }
            if (this.store.factory.vehicleRouting?.autoSync !== false) {
              this.store.factory.vehicleRouting = buildVehicleRoutingFromScene(
                this.store.factory,
                this.store.factory.vehicleRouting,
                false
              );
            }
            this.vehicleFlow.rebuild(this.store.factory, this.agvs);
            palCnt.statusText = `Đã đặt vào vị trí OP Output (0/${palCnt.capacity})`;
            op.heldPalletId = null;
            op.targetStationId = null;
            op.state = 'IDLE';
          }
        } else if (op.state === 'PACK_PICK_CARTON') {
          const cartonCnt = op.heldCartonId ? this.containers.get(op.heldCartonId) : null;
          if (!cartonCnt) {
            op.heldCartonId = null;
            op.targetPalletId = null;
            op.state = 'IDLE';
            continue;
          }
          op.timer -= dt;
          op.pickPlaceTimeSec += dt;
          const t = 1 - Math.max(0, op.timer / pickT);
          const start = op.pickOriginWorld || cartonCnt.homePosM;
          const carry = opHandCarryPose(0.42, 0.86);
          cartonCnt.curWorldPosM = {
            x: start.x + (carry.pos.x - start.x) * t,
            y: start.y + (carry.pos.y - start.y) * t + Math.sin(t * Math.PI) * 0.14,
            z: start.z + (carry.pos.z - start.z) * t
          };
          cartonCnt.curRotY = carry.rotY;
          cartonCnt.worldCenter = { x: cartonCnt.curWorldPosM.x, y: cartonCnt.curWorldPosM.y + cartonCnt.localItemY, z: cartonCnt.curWorldPosM.z };

          if (op.timer <= 0) {
            // Ngay khi OP Pallet Packing nhấc mang thùng Carton đi -> Unlink thùng này khỏi OP Output!
            this._unlinkCartonFromOutputOps(cartonCnt);
            cartonCnt.statusText = 'Đã unlink OP Output · Đang mang lên Pallet';

            const palCnt = op.targetPalletId ? this.containers.get(op.targetPalletId) : null;
            const slotInfo = (palCnt && !this._isContainerUnavailable(palCnt))
              ? this._computePalletCartonSlot(palCnt, cartonCnt)
              : { canFit: false };

            if (!slotInfo.canFit) {
              op.state = 'PACK_WAIT_PALLET';
              continue;
            }
            op.packSlotInfo = slotInfo;
            const palAnchor = palCnt.curWorldPosM || palCnt.homePosM;
            this._moveOpThen(op, palAnchor, 0.84, 'PACK_PLACE_CARTON', Math.max(placeT, liveCt * 0.45), slotInfo.worldPosM);
          }
        } else if (op.state === 'PACK_WAIT_PALLET') {
          const cartonCnt = op.heldCartonId ? this.containers.get(op.heldCartonId) : null;
          if (!cartonCnt) { op.heldCartonId = null; op.state = 'IDLE'; continue; }
          const carry = opHandCarryPose(0.42, 0.86);
          cartonCnt.curWorldPosM = { ...carry.pos };
          cartonCnt.curRotY = carry.rotY;
          cartonCnt.worldCenter = { x: carry.pos.x, y: carry.pos.y + cartonCnt.localItemY, z: carry.pos.z };

          let foundPal = null;
          let foundSlot = null;
          const opSk = op.streamKey || op.simLineKey || '';
          const waitStations = palletStationsByScope.get(`${lvId}|${opSk}`) || [];
          for (let si = 0; si < waitStations.length; si++) {
            const st = waitStations[si];
            const actPal = this._getActiveStationPallet(st);
            if (!actPal) continue;
            const sl = this._computePalletCartonSlot(actPal, cartonCnt);
            if (sl.canFit) { foundPal = actPal; foundSlot = sl; break; }
          }
          if (foundPal && foundSlot) {
            op.targetPalletId = foundPal.part.id;
            op.packSlotInfo = foundSlot;
            const palAnchor = foundPal.curWorldPosM || foundPal.homePosM;
            this._moveOpThen(op, palAnchor, 0.84, 'PACK_PLACE_CARTON', Math.max(placeT, liveCt * 0.45), foundSlot.worldPosM);
          } else {
            // Chỉ kiểm tra trạm Pallet thuộc đúng chuyền/luồng của OP này
            const needSelfFetchPallet = waitStations.some(st => !this._getActiveStationPallet(st));
            if (needSelfFetchPallet) {
              const restPos = op.pickOriginWorld || { x: op.curPos.x + 0.35, y: op.homePos.y, z: op.curPos.z };
              cartonCnt.curWorldPosM = { ...restPos };
              cartonCnt.curRotY = op.pickOriginRotY ?? 0;
              cartonCnt.worldCenter = { x: restPos.x, y: restPos.y + cartonCnt.localItemY, z: restPos.z };
              cartonCnt.carriedByOpId = null;
              cartonCnt.placedByPacker = true;
              op.heldCartonId = null;
              op.targetPalletId = null;
              op.state = 'IDLE';
            }
          }
        } else if (op.state === 'PACK_PLACE_CARTON') {
          const cartonCnt = op.heldCartonId ? this.containers.get(op.heldCartonId) : null;
          const palCnt = op.targetPalletId ? this.containers.get(op.targetPalletId) : null;
          if (!cartonCnt) {
            op.heldCartonId = null;
            op.targetPalletId = null;
            op.state = 'IDLE';
            continue;
          }
          const slotInfo = (palCnt && !this._isContainerUnavailable(palCnt))
            ? this._computePalletCartonSlot(palCnt, cartonCnt)
            : { canFit: false };
          if (!slotInfo.canFit) {
            op.state = 'PACK_WAIT_PALLET';
            continue;
          }
          op.timer -= dt;
          op.pickPlaceTimeSec += dt * 0.5;
          op.workTimeSec += dt * 0.5;
          const totalPlaceT = Math.max(placeT, liveCt * 0.45);
          const t = 1 - Math.max(0, op.timer / totalPlaceT);
          const carry = opHandCarryPose(0.42, 0.86);
          const dest = slotInfo.worldPosM;
          cartonCnt.curWorldPosM = {
            x: carry.pos.x + (dest.x - carry.pos.x) * t,
            y: carry.pos.y + (dest.y - carry.pos.y) * t + Math.sin(t * Math.PI) * 0.14,
            z: carry.pos.z + (dest.z - carry.pos.z) * t
          };
          cartonCnt.curRotY = slotInfo.worldRotY;
          cartonCnt.worldCenter = { x: cartonCnt.curWorldPosM.x, y: cartonCnt.curWorldPosM.y + cartonCnt.localItemY, z: cartonCnt.curWorldPosM.z };

          if (op.timer <= 0) {
            cartonCnt.curWorldPosM = { ...dest };
            cartonCnt.curRotY = slotInfo.worldRotY;
            cartonCnt.worldCenter = { x: dest.x, y: dest.y + cartonCnt.localItemY, z: dest.z };
            cartonCnt.carriedByOpId = null;
            cartonCnt.placedByPacker = true;
            cartonCnt.parentContainerId = palCnt.part.id;
            if (!palCnt.childContainerIds.includes(cartonCnt.part.id)) {
              palCnt.childContainerIds.push(cartonCnt.part.id);
            }
            cartonCnt.statusText = `Xếp Pallet · Tầng ${slotInfo.layerIdx + 1}/${slotInfo.maxLayers}`;
            this._refreshAncestorContainerStatus(cartonCnt);
            op.opDone = (op.opDone || 0) + 1;
            this.opCompleted += 1;
            op.heldCartonId = null;
            op.targetPalletId = null;
            op.packSlotInfo = null;
            op.state = 'IDLE';
          }
        }
        continue;
      }

      // ---- 1. INPUT OP: supports Conveyor Input, Walk-to-Next-Conveyor Input AND Bench-only Input ----
      if (op.role === 'input') {
        const smartInConv = (op.smartWalkConveyorDrop && op.transferTarget && this.nodes.has(op.transferTarget.conveyorId))
          ? this.nodes.get(op.transferTarget.conveyorId)
          : null;
        const inConv = smartInConv || convNode;
        const inPlaceDist = smartInConv ? op.transferTarget.dropDistM : op.placeDistM;
        const inputToBench = !inConv || (!smartInConv && op.primaryWorkspace === 'bench' && Boolean(wb) && op.nextStageBenchHandoff);
        const destBench = inputToBench ? (this.workbenches.get(op.handoffBenchId || op.benchId) || wb) : null;
        const placePt = inputToBench && destBench
          ? (op.activeBenchPlacePt || destBench.getHandoffSlotWorld(op.handoffTowardPos, idx.getBenchById(destBench.part.id)))
          : (inConv ? this._sampleSpline(inConv.worldPts, inConv.cum, inPlaceDist) : defaultFacingPt);

        if (op.state === 'IDLE' || op.state === 'WALK_HOME') {
          if (op.state === 'WALK_HOME') {
            this._stepOpWalkHome(op, dt, walkSpeed, defaultFacingPt);
          }
          // BỎ CẤP TỰ ĐỘNG: OP Input bắt buộc phải có khay/thùng đầu vào còn phôi (capacity > 0 & storedCount > 0)!
          if (!activeInCnt || activeInCnt.capacity <= 0 || activeInCnt.storedCount <= 0) {
            markAllEmptyIfNeeded(op.inputContainerIds);
            if (op.state === 'IDLE' && Math.hypot(op.homePos.x - op.curPos.x, op.homePos.z - op.curPos.z) > 0.14) {
              op.state = 'WALK_HOME';
            }
            continue;
          }

          if (idx.liveCount >= Math.max(220, this.nodes.size * 4)) continue;

          if (inputToBench && destBench) {
            if (countBenchItems(destBench.part.id) < 6) {
              op.activeBenchPlacePt = destBench.getHandoffSlotWorld(op.handoffTowardPos, idx.getBenchById(destBench.part.id));
              startInputProductPick(op, activeInCnt, pickT, true);
            }
            continue;
          }

          if (!inConv || (inConv.beltStopped && !inConv.waitingForStartButton)) continue;

          if (op.useJig || inConv.hasLineJigLoop) {
            const flowOnInConv = idx.getFlow(inConv.part.id);
            let inlineJig = null;
            let bestInlineD = Infinity;
            for (let fi = 0; fi < flowOnInConv.length; fi++) {
              const it = flowOnInConv[fi];
              if (it.kind !== 'jig' || it.reservedByOpId) continue;
              const d = Math.abs(it.distM - inPlaceDist);
              if (d <= 0.85 || ((it.waiting || inConv.beltStopped || it.stoppedByRailId) && d <= 1.60)) {
                if (d < bestInlineD) { bestInlineD = d; inlineJig = it; }
              }
            }
            if (inlineJig) {
              inlineJig.reservedByOpId = op.part.id;
              op.claimedBeltJigId = inlineJig.id;
              startInputProductPick(op, activeInCnt, pickT, false);
              continue;
            }

            // Nếu chuyền đang chạy vòng kín Bộ Jig tuần hoàn (hasLineJigLoop):
            // BẮT BUỘC bảo toàn số lượng Jig — luôn đợi Jig trống quay vòng về (kể cả khi OP bật useJig), không sinh thêm Jig ảo!
            if (inConv.hasLineJigLoop) {
              if (op.state === 'IDLE' && Math.hypot(op.homePos.x - op.curPos.x, op.homePos.z - op.curPos.z) > 0.14) {
                op.state = 'WALK_HOME';
              }
              continue;
            }

            const sepJig = sepJigNode
              ? idx.getFlow(sepJigNode.part.id).find(it =>
                  it.kind === 'jig' &&
                  !it.reservedByOpId &&
                  Math.abs(it.distM - op.separateJigPickDistM) <= 1.8
                )
              : null;
            if (sepJig && this._canPlaceOnConveyor(inConv, inPlaceDist)) {
              const sepPt = this._sampleSpline(sepJigNode.worldPts, sepJigNode.cum, sepJig.distM);
              idx.relocate(sepJig, 'op', sepJig.nodeId, sepJig.benchId);
              sepJig.waiting = false;
              sepJig.worldOverride = { ...sepPt };
              op.heldJigId = sepJig.id;
              op.jigOriginWorld = { ...sepPt };
              this._moveOpThen(op, sepPt, 0.72, 'IN_PICK_JIG', pickT, sepPt);
              continue;
            }

            // Nhặt lại Jig trống được công đoạn sau đặt trả về bàn thao tác lân cận (<= 6.5m)
            const benchJig = idx.getBenchLevel(op.part.levelId || 'lv-1').find(it =>
              it.location === 'bench' &&
              it.kind === 'jig' &&
              !it.reservedByOpId &&
              it.worldOverride &&
              (!op.simLineKey || !it.simLineKey || it.simLineKey === op.simLineKey) &&
              Math.hypot(it.worldOverride.x - op.homePos.x, it.worldOverride.z - op.homePos.z) <= 6.5
            );
            if (benchJig && this._canPlaceOnConveyor(inConv, inPlaceDist)) {
              const bJigPt = { ...benchJig.worldOverride };
              idx.relocate(benchJig, 'op', benchJig.nodeId, null);
              benchJig.waiting = false;
              benchJig.worldOverride = { ...bJigPt };
              op.heldJigId = benchJig.id;
              op.jigOriginWorld = { ...bJigPt };
              this._moveOpThen(op, bJigPt, 0.72, 'IN_PICK_JIG', pickT, bJigPt);
              continue;
            }

            if (op.jigContainerIds?.length || op.jigContainerId) {
              const availJig = pickAvailableJigContainer(op);
              if (!availJig) {
                if (jigCnt) jigCnt.statusText = `Hết Jig (0/${jigCnt.capacity}) · Chờ hồi`;
                if (op.state === 'IDLE' && Math.hypot(op.homePos.x - op.curPos.x, op.homePos.z - op.curPos.z) > 0.14) {
                  op.state = 'WALK_HOME';
                }
                continue;
              }
              if (this._canPlaceOnConveyor(inConv, inPlaceDist)) {
                availJig.storedCount = Math.max(0, availJig.storedCount - 1);
                availJig.statusText = availJig.storedCount <= 0
                  ? `Hết Jig (0/${availJig.capacity}) · Chờ hồi`
                  : `Cấp Jig (${availJig.storedCount}/${availJig.capacity})`;
                const jPos = liveContainerAnchor(availJig) || availJig.worldCenter;
                const jigToken = {
                  id: `jig-${this._itemSeq++}`,
                  kind: 'jig',
                  jigType: inConv.lineJigType || 'JIG_CARRIER_01',
                  location: 'op',
                  nodeId: inConv.part.id,
                  distM: inPlaceDist,
                  stage: 'JIG',
                  simLineKey: op.simLineKey || '',
                  holdRemaining: 0,
                  processedOnNode: null,
                  waiting: false,
                  worldOverride: { x: jPos.x, y: jPos.y + 0.04, z: jPos.z }
                };
                idx.add(jigToken);
                op.heldJigId = jigToken.id;
                op.jigOriginWorld = { ...jPos };
                this._moveOpThen(op, jPos, 0.72, 'IN_PICK_JIG', pickT, jPos);
                continue;
              }
            } else if (this._canPlaceOnConveyor(inConv, inPlaceDist)) {
              // Không gắn khay Jig & không bật vòng kín Jig -> giới hạn trần tổng số Jig lưu thông trên chuyền chống tích tụ vô hạn!
              const maxLineJigs = Math.max(4, Math.round(inConv.lengthM / 0.45));
              const activeLineJigs = idx.countActiveJigs(op.simLineKey || '');
              if (activeLineJigs < maxLineJigs) {
                startInputProductPick(op, activeInCnt, pickT, false);
              }
            }
          } else if (this._canPlaceOnConveyor(inConv, inPlaceDist)) {
            startInputProductPick(op, activeInCnt, pickT, false);
          }
        } else if (op.state === 'IN_PICK_JIG') {
          if (!inConv) { op.state = 'IDLE'; op.heldJigId = null; continue; }
          op.timer -= dt;
          op.pickPlaceTimeSec += dt;
          const jg = idx.get(op.heldJigId);
          if (!jg) { op.state = 'IDLE'; op.heldJigId = null; continue; }
          const t = 1 - Math.max(0, op.timer / pickT);
          const start = op.jigOriginWorld || op.curPos;
          const handPos = { x: op.curPos.x, y: op.curPos.y + 0.96, z: op.curPos.z };
          jg.worldOverride = {
            x: start.x + (handPos.x - start.x) * t,
            y: start.y + (handPos.y - start.y) * t + Math.sin(t * Math.PI) * 0.14,
            z: start.z + (handPos.z - start.z) * t
          };
          if (op.timer <= 0) {
            this._moveOpThen(op, placePt, 0.72, 'IN_WAIT_JIG_PLACE', 0, placePt);
          }
        } else if (op.state === 'IN_WAIT_JIG_PLACE') {
          const jg = idx.get(op.heldJigId);
          if (!jg || !inConv) { op.state = 'IDLE'; op.heldJigId = null; continue; }
          jg.worldOverride = { x: op.curPos.x, y: op.curPos.y + 0.96, z: op.curPos.z };
          if (this._canPlaceOnConveyor(inConv, inPlaceDist)) {
            op.state = 'IN_PLACE_JIG';
            op.timer = placeT;
          }
        } else if (op.state === 'IN_PLACE_JIG') {
          const jg = idx.get(op.heldJigId);
          if (!jg || !inConv) { op.state = 'IDLE'; op.heldJigId = null; continue; }
          op.timer -= dt;
          op.pickPlaceTimeSec += dt;
          const t = 1 - Math.max(0, op.timer / placeT);
          const handPos = { x: op.curPos.x, y: op.curPos.y + 0.96, z: op.curPos.z };
          jg.worldOverride = {
            x: handPos.x + (placePt.x - handPos.x) * t,
            y: handPos.y + (placePt.y - handPos.y) * t + Math.sin(t * Math.PI) * 0.12,
            z: handPos.z + (placePt.z - handPos.z) * t
          };
          if (op.timer <= 0) {
            idx.relocate(jg, 'flow', inConv.part.id, jg.benchId);
            jg.distM = inPlaceDist;
            jg.worldOverride = null;
            jg.reservedByOpId = op.part.id;
            op.claimedBeltJigId = jg.id;
            op.heldJigId = null;
            const nextIn = pickAvailableInputContainer(op);
            if (!nextIn || nextIn.capacity <= 0 || nextIn.storedCount <= 0) {
              // Hết phôi ngay sau khi đặt Jig -> nhả khóa reservedByOpId lập tức để không kẹt Jig vĩnh viễn!
              jg.reservedByOpId = null;
              op.claimedBeltJigId = null;
              markAllEmptyIfNeeded(op.inputContainerIds);
              op.state = 'IDLE';
            } else {
              startInputProductPick(op, nextIn, pickT, false);
            }
          }
        } else if (op.state === 'IN_PICK_PROD') {
          op.timer -= dt;
          op.pickPlaceTimeSec += dt;
          const item = idx.get(op.heldItemId);
          if (!item) { op.state = 'IDLE'; op.heldItemId = null; continue; }
          const t = 1 - Math.max(0, op.timer / pickT);
          const start = op.pickOriginWorld || (cnt ? cnt.worldCenter : op.curPos);
          const handPos = this._opHandWorld(op);
          item.worldOverride = {
            x: start.x + (handPos.x - start.x) * t,
            y: start.y + (handPos.y - start.y) * t + Math.sin(t * Math.PI) * 0.14,
            z: start.z + (handPos.z - start.z) * t
          };
          if (op.timer <= 0) {
            const baseWorkT = Math.max(0, Number(op.part.cycleTimeSec || 0.4) - 0.1);
            const workT = baseWorkT > 0.1 ? this._sampleCycleTime(baseWorkT, op.part.efficiencyPct ?? 100) : 0;
            if (workT > 0.1) {
              this._moveOpThen(op, strictWorkPos, 0.72, 'IN_WORK', workT, strictWorkPos);
            } else {
              this._moveOpThen(op, placePt, 0.72, 'IN_WAIT_PLACE', 0, placePt);
            }
          }
        } else if (op.state === 'IN_WORK') {
          op.timer -= dt;
          op.workTimeSec += dt;
          const item = idx.get(op.heldItemId);
          if (!item) { op.state = 'IDLE'; op.heldItemId = null; continue; }
          item.worldOverride = { x: strictWorkPos.x, y: strictWorkPos.y + 0.03, z: strictWorkPos.z };
          if (op.timer <= 0) {
            this._moveOpThen(op, placePt, 0.72, 'IN_WAIT_PLACE', 0, placePt);
          }
        } else if (op.state === 'IN_WAIT_PLACE') {
          const item = idx.get(op.heldItemId);
          if (!item) { op.state = 'IDLE'; op.heldItemId = null; continue; }
          item.worldOverride = { x: op.curPos.x, y: op.curPos.y + 0.96, z: op.curPos.z };
          if (inputToBench && destBench) {
            if (countBenchItems(destBench.part.id) < 6) {
              op.activeBenchPlacePt = destBench.getHandoffSlotWorld(op.handoffTowardPos, idx.getBenchById(destBench.part.id));
              op.state = 'IN_PLACE_PROD';
              op.timer = placeT;
            }
          } else if (inConv) {
            if (inConv.hasLineJigLoop && !op.claimedBeltJigId) {
              const flowOnInConv = idx.getFlow(inConv.part.id);
              let bestReclaim = null;
              let bestReclaimD = Infinity;
              for (let fi = 0; fi < flowOnInConv.length; fi++) {
                const it = flowOnInConv[fi];
                if (it.kind !== 'jig') continue;
                if (it.reservedByOpId && it.reservedByOpId !== op.part.id) continue;
                const d = Math.abs(it.distM - inPlaceDist);
                if (d <= 1.65 && d < bestReclaimD) { bestReclaimD = d; bestReclaim = it; }
              }
              if (bestReclaim) {
                bestReclaim.reservedByOpId = op.part.id;
                op.claimedBeltJigId = bestReclaim.id;
              }
            }
            if ((!inConv.hasLineJigLoop || op.claimedBeltJigId) && this._canPlaceOnConveyor(inConv, inPlaceDist, op.claimedBeltJigId)) {
              op.state = 'IN_PLACE_PROD';
              op.timer = placeT;
            }
          }
        } else if (op.state === 'IN_PLACE_PROD') {
          const item = idx.get(op.heldItemId);
          if (!item) { op.state = 'IDLE'; op.heldItemId = null; continue; }
          if (!inputToBench && (!inConv || !this._canPlaceOnConveyor(inConv, inPlaceDist, op.claimedBeltJigId))) {
            item.worldOverride = { x: op.curPos.x, y: op.curPos.y + 0.96, z: op.curPos.z };
            op.state = 'IN_WAIT_PLACE';
            continue;
          }
          op.timer -= dt;
          op.pickPlaceTimeSec += dt;
          const t = 1 - Math.max(0, op.timer / placeT);
          const handPos = { x: op.curPos.x, y: op.curPos.y + 0.96, z: op.curPos.z };
          const candClaimedJig = (!inputToBench && op.claimedBeltJigId && inConv) ? idx.get(op.claimedBeltJigId) : null;
          const liveClaimedJig = (candClaimedJig && candClaimedJig.location === 'flow' && candClaimedJig.nodeId === inConv.part.id)
            ? candClaimedJig
            : null;
          const targetPt = inputToBench && op.activeBenchPlacePt
            ? op.activeBenchPlacePt
            : (liveClaimedJig ? this._sampleSpline(inConv.worldPts, inConv.cum, liveClaimedJig.distM) : placePt);
          item.worldOverride = {
            x: handPos.x + (targetPt.x - handPos.x) * t,
            y: handPos.y + (targetPt.y - handPos.y) * t + Math.sin(t * Math.PI) * 0.14,
            z: handPos.z + (targetPt.z - handPos.z) * t
          };
          if (op.timer <= 0) {
            if (inputToBench && destBench) {
              idx.relocate(item, 'bench', item.nodeId, destBench.part.id);
              item.worldOverride = { ...targetPt };
            } else {
              let finalDist = inPlaceDist;
              if (op.claimedBeltJigId) {
                const candBj = idx.get(op.claimedBeltJigId);
                const beltJig = (
                  candBj &&
                  candBj.location === 'flow' &&
                  candBj.nodeId === inConv.part.id &&
                  Math.abs(candBj.distM - inPlaceDist) <= 1.65
                ) ? candBj : null;
                if (beltJig) {
                  finalDist = beltJig.distM;
                  idx.setOnJig(item, true);
                  item.jigType = beltJig.jigType || inConv?.lineJigType || 'JIG_CARRIER_01';
                  item.loopGroupId = beltJig.loopGroupId || inConv?.lineJigGroupId || null;
                  idx.remove(beltJig.id);
                } else if (inConv?.hasLineJigLoop) {
                  // Jig trống đã trôi/mất khỏi vùng nạp -> quay về chờ Jig trống kế tiếp (không đặt SP trần lên vòng kín Jig!)
                  op.claimedBeltJigId = null;
                  op.state = 'IN_WAIT_PLACE';
                  continue;
                }
                op.claimedBeltJigId = null;
              }
              idx.relocate(item, 'flow', inConv.part.id, item.benchId);
              item.distM = finalDist;
              item.worldOverride = null;
              this.pushItemOnManualConveyor(item, inConv);
              this._opPressNearbyStartButton(inConv, finalDist, item);
            }
            op.activeBenchPlacePt = null;
            op.processedIds.add(item.id);
            op.heldItemId = null;
            op.opDone = (op.opDone || 0) + 1;
            this.inputTotal += 1;
            this._bumpLineStat(op.simLineKey, 'inputTotal', 1);
            this.opCompleted += 1;
            op.state = 'IDLE';
          }
        }
        continue;
      }

      // ---- 2. OFFLINE MACHINE / TEST OP: handles multi-machine concurrent tending (Test OR Offline Screw/Dispenser/Router/Press!) ----
      if (op.role === 'test' || op.hasOfflineMachines) {
        const activeTs = op.activeTestStationId ? this.testStations.get(op.activeTestStationId) : null;
        const opMatchesOfflineTs = (candTs) => {
          if (candTs.linkedOpId && candTs.linkedOpId === op.part.id) return true;
          if (candTs.codeKey && op.machineLabelKeys?.has(candTs.codeKey)) return true;
          return false;
        };
        const getStandFor = (tStation) => {
          const dF = Math.hypot(tStation.standFront.x - op.curPos.x, tStation.standFront.z - op.curPos.z);
          const dB = Math.hypot(tStation.standBack.x - op.curPos.x, tStation.standBack.z - op.curPos.z);
          return dF <= dB ? tStation.standFront : tStation.standBack;
        };

        if (op.state === 'IDLE' || op.state === 'WALK_HOME') {
          if (op.state === 'WALK_HOME') {
            this._stepOpWalkHome(op, dt, walkSpeed, defaultFacingPt);
          }

          // Priority 1: Unload ANY finished matching offline machine (DONE_WAIT_UNLOAD) in the SAME line scope!
          const opLvId = op.part.levelId || 'lv-1';
          const scopedTs = getScopedTestStations(opLvId, op.simLineKey);
          let doneTs = null;
          let doneDist = Infinity;
          for (let ti = 0; ti < scopedTs.length; ti++) {
            const candTs = scopedTs[ti];
            if (!opMatchesOfflineTs(candTs) || candTs.state !== 'DONE_WAIT_UNLOAD') continue;
            if (!this._canOpAccessLineTarget(op.simLineKey, candTs.simLineKey, candTs.centerWorld.x, candTs.centerWorld.z, opLvId)) continue;
            if (op.streamKey && candTs.streamKey && op.streamKey !== candTs.streamKey && candTs.linkedOpId !== op.part.id) continue;
            const d = Math.hypot(candTs.centerWorld.x - op.curPos.x, candTs.centerWorld.z - op.curPos.z);
            if (d < doneDist) { doneDist = d; doneTs = candTs; }
          }
          if (doneTs) {
            doneTs.state = 'RESERVED_UNLOAD';
            doneTs.claimedByOpId = op.part.id;
            op.activeTestStationId = doneTs.stationId || doneTs.part.id;
            const standPt = getStandFor(doneTs);
            this._moveOpThen(op, standPt, 0, 'TEST_UNLOAD_PICK', pickT, doneTs.slotWorld);
            continue;
          }

          // Priority 2: Load a free matching offline machine (IDLE) in the SAME line scope
          if (!op.rule || !op.rule.matched) continue;
          let freeTs = null;
          let freeDist = Infinity;
          for (let ti = 0; ti < scopedTs.length; ti++) {
            const candTs = scopedTs[ti];
            if (!opMatchesOfflineTs(candTs) || candTs.state !== 'IDLE' || candTs.isDown) continue;
            if (!this._canOpAccessLineTarget(op.simLineKey, candTs.simLineKey, candTs.centerWorld.x, candTs.centerWorld.z, opLvId)) continue;
            if (op.streamKey && candTs.streamKey && op.streamKey !== candTs.streamKey && candTs.linkedOpId !== op.part.id) continue;
            const d = Math.hypot(candTs.centerWorld.x - op.curPos.x, candTs.centerWorld.z - op.curPos.z);
            if (d < freeDist) { freeDist = d; freeTs = candTs; }
          }
          if (freeTs) {
            const nextLifterNode = (convNode?.nextPartId && this.nodes.has(convNode.nextPartId))
              ? (() => { const n = this.nodes.get(convNode.nextPartId); return (n && n.isLifter && n.lifterMode === 'down') ? n : null; })()
              : null;
            const findBeltCand = () => convNode ? idx.findInFlowPair(
              op.targetConveyorId,
              nextLifterNode ? nextLifterNode.part.id : null,
              it => {
                if (it.kind !== 'product' || it.onBeltHoldOpId) return false;
                if (op.processedIds.has(it.id)) return false;
                if (!itemMatchesOpStream(it, op)) return false;
                if (!this._matchesRuleInput(op.rule, it.stage)) return false;
                if (nextLifterNode && it.nodeId === nextLifterNode.part.id && it.onJig && it.waiting) return true;
                if (it.nodeId !== op.targetConveyorId) return false;
                return Math.abs(it.distM - op.pickDistM) <= 0.95 || ((it.waiting || convNode.beltStopped || it.stoppedByRailId || it.distM >= convNode.lengthM - 0.35) && Math.abs(it.distM - op.pickDistM) <= 1.75);
              }
            ) : null;
            const findBenchCand = () => findBenchCandidateFor(op, it => this._matchesRuleInput(op.rule, it.stage));
            const candidate = op.primaryWorkspace === 'bench'
              ? (findBenchCand() || findBeltCand())
              : (findBeltCand() || findBenchCand());

            if (candidate) {
              const fromBench = candidate.location === 'bench';
              const candNode = !fromBench ? (this.nodes.get(candidate.nodeId) || convNode) : null;
              freeTs.state = 'RESERVED_LOAD';
              freeTs.claimedByOpId = op.part.id;
              op.activeTestStationId = freeTs.stationId || freeTs.part.id;
              op.pickOriginDistM = candidate.distM;
              const pickPt = fromBench
                ? { ...(candidate.worldOverride || wb?.slotWorld || op.curPos) }
                : this._sampleSpline(candNode.worldPts, candNode.cum, candidate.distM);
              op.pickOriginWorld = pickPt;
              // Khi OP Test nhấc sản phẩm vào máy Test ngoài chuyền: LUÔN tách Jig ở lại băng tải/vòng hồi (tuyệt đối không nhét cả Jig vào máy Test!)
              // Nếu lấy từ Down-Lifter liền kề -> thả Jig trực tiếp trên Down-Lifter để hạ xuống băng hồi!
              if (!fromBench && candidate.onJig) {
                const onAdjLifter = Boolean(nextLifterNode && candNode?.part.id === nextLifterNode.part.id);
                const parkD = Math.min(convNode.lengthM - 0.35, Math.max(op.placeDistM, candidate.distM) + 0.45);
                this._releaseEmptyJigFromItem(candidate, candNode, retNode, op, {
                  forceKeepOnConv: true,
                  parkForOpId: (!onAdjLifter && convNode.hasLineJigLoop && !op.isAutoLifterUnloader) ? op.part.id : null,
                  parkDistM: (!onAdjLifter && convNode.hasLineJigLoop && !op.isAutoLifterUnloader) ? parkD : null
                });
              }
              idx.relocate(candidate, 'op', candidate.nodeId, null);
              candidate.waiting = false;
              candidate.worldOverride = { ...pickPt };
              op.heldItemId = candidate.id;
              this._moveOpThen(op, pickPt, 0.72, 'TEST_BELT_PICK', pickT, pickPt);
              continue;
            }
          }

          if (op.state === 'IDLE' && Math.hypot(op.homePos.x - op.curPos.x, op.homePos.z - op.curPos.z) > 0.14) {
            op.state = 'WALK_HOME';
          }
        } else if (op.state === 'TEST_BELT_PICK') {
          op.timer -= dt;
          op.pickPlaceTimeSec += dt;
          const item = idx.get(op.heldItemId);
          if (!item || !activeTs) {
            if (activeTs && activeTs.claimedByOpId === op.part.id) { activeTs.state = 'IDLE'; activeTs.claimedByOpId = null; }
            op.activeTestStationId = null; op.heldItemId = null; op.state = 'IDLE'; continue;
          }
          const t = 1 - Math.max(0, op.timer / pickT);
          const pickPt = op.pickOriginWorld || (convNode ? this._sampleSpline(convNode.worldPts, convNode.cum, op.pickOriginDistM ?? op.pickDistM) : op.curPos);
          const handPos = { x: op.curPos.x, y: op.curPos.y + 0.96, z: op.curPos.z };
          item.worldOverride = {
            x: pickPt.x + (handPos.x - pickPt.x) * t,
            y: pickPt.y + (handPos.y - pickPt.y) * t + Math.sin(t * Math.PI) * 0.14,
            z: pickPt.z + (handPos.z - pickPt.z) * t
          };
          if (op.timer <= 0) {
            const standPt = getStandFor(activeTs);
            this._moveOpThen(op, standPt, 0, 'TEST_LOAD_PLACE', placeT, activeTs.slotWorld);
          }
        } else if (op.state === 'TEST_LOAD_PLACE') {
          op.timer -= dt;
          op.pickPlaceTimeSec += dt;
          const item = idx.get(op.heldItemId);
          if (!item || !activeTs) {
            if (activeTs && activeTs.claimedByOpId === op.part.id) { activeTs.state = 'IDLE'; activeTs.claimedByOpId = null; }
            op.activeTestStationId = null; op.heldItemId = null; op.state = 'IDLE'; continue;
          }
          const t = 1 - Math.max(0, op.timer / placeT);
          const handPos = { x: op.curPos.x, y: op.curPos.y + 0.96, z: op.curPos.z };
          const slot = activeTs.slotWorld;
          item.worldOverride = {
            x: handPos.x + (slot.x - handPos.x) * t,
            y: handPos.y + (slot.y - handPos.y) * t + Math.sin(t * Math.PI) * 0.12,
            z: handPos.z + (slot.z - handPos.z) * t
          };
          if (op.timer <= 0) {
            const liveTsEff = activeTs.part?.efficiencyPct ?? activeTs.efficiencyPct ?? 100;
            const liveHandleSec = this._sampleCycleTime(
              Math.max(0.2, Number(activeTs.part?.handlingTimeSec ?? activeTs.rawHandlingTimeSec ?? 2.0)),
              liveTsEff
            );
            activeTs.state = 'LOADING';
            op.state = 'TEST_HANDLING';
            op.timer = liveHandleSec;
            op.faceTarget = activeTs.slotWorld;
          }
        } else if (op.state === 'TEST_HANDLING') {
          op.timer -= dt;
          op.workTimeSec += dt;
          const item = idx.get(op.heldItemId);
          if (!item || !activeTs) {
            if (activeTs && activeTs.claimedByOpId === op.part.id) { activeTs.state = 'IDLE'; activeTs.claimedByOpId = null; }
            op.activeTestStationId = null; op.heldItemId = null; op.state = 'IDLE'; continue;
          }
          item.worldOverride = { x: activeTs.slotWorld.x, y: activeTs.slotWorld.y + 0.03, z: activeTs.slotWorld.z };
          if (op.timer <= 0) {
            const liveTsEff = activeTs.part?.efficiencyPct ?? activeTs.efficiencyPct ?? 100;
            const liveTestSec = this._sampleCycleTime(
              Math.max(0.2, Number(activeTs.part?.testTimeSec ?? activeTs.part?.cycleTimeSec ?? activeTs.rawTestTimeSec ?? 6.0)),
              liveTsEff
            );
            idx.relocate(item, 'test_machine', item.nodeId, item.benchId);
            activeTs.itemId = item.id;
            activeTs.state = 'TESTING';
            activeTs.testingStartedAt = this.simTime;
            activeTs.testTimer = liveTestSec;
            activeTs.pendingEvalOpId = op.part.id;
            activeTs.pendingOutputStage = null;
            activeTs.claimedByOpId = null;
            op.heldItemId = null;
            op.activeTestStationId = null;
            op.state = 'IDLE';
          }
        } else if (op.state === 'TEST_UNLOAD_PICK') {
          op.timer -= dt;
          op.pickPlaceTimeSec += dt;
          const item = activeTs?.itemId ? idx.get(activeTs.itemId) : null;
          if (!item || !activeTs) {
            if (activeTs) { activeTs.state = 'IDLE'; activeTs.itemId = null; activeTs.claimedByOpId = null; }
            op.activeTestStationId = null; op.state = 'IDLE'; continue;
          }
          const t = 1 - Math.max(0, op.timer / pickT);
          const handPos = { x: op.curPos.x, y: op.curPos.y + 0.96, z: op.curPos.z };
          const slot = activeTs.slotWorld;
          item.worldOverride = {
            x: slot.x + (handPos.x - slot.x) * t,
            y: slot.y + (handPos.y - slot.y) * t + Math.sin(t * Math.PI) * 0.12,
            z: slot.z + (handPos.z - slot.z) * t
          };
          if (op.timer <= 0) {
            idx.relocate(item, 'op', item.nodeId, item.benchId);
            op.heldItemId = item.id;
            activeTs.itemId = null;
            activeTs.state = 'IDLE';
            activeTs.claimedByOpId = null;
            op.activeTestStationId = null;

            const smartTestDrop = this._resolveSmartProductDropPlan(op, item.stage);
            if (smartTestDrop?.kind === 'walk_conveyor' && this.nodes.has(smartTestDrop.conveyorId)) {
              const dropConv = this.nodes.get(smartTestDrop.conveyorId);
              const placePt = this._sampleSpline(dropConv.worldPts, dropConv.cum, smartTestDrop.dropDistM);
              op.activeDropConvId = dropConv.part.id;
              op.activeDropDistM = smartTestDrop.dropDistM;
              this._moveOpThen(op, smartTestDrop.standPos || placePt, 0.72, 'TEST_WAIT_PLACE', 0, placePt);
            } else if (smartTestDrop?.kind === 'bench' && this.workbenches.has(smartTestDrop.benchId)) {
              const destBench = this.workbenches.get(smartTestDrop.benchId);
              const bPt = destBench.getHandoffSlotWorld(smartTestDrop.towardPos || op.handoffTowardPos, idx.getBenchById(destBench.part.id));
              op.activeBenchPlacePt = bPt;
              op.activeDropBenchId = destBench.part.id;
              this._moveOpThen(op, bPt, 0.72, 'TEST_RETURN_BENCH', placeT, bPt);
            } else if (convNode) {
              const dropConv = (op.isAutoLifterUnloader && op.transferTarget && this.nodes.has(op.transferTarget.conveyorId))
                ? this.nodes.get(op.transferTarget.conveyorId)
                : convNode;
              const dropDist = (dropConv.part.id === convNode.part.id) ? op.placeDistM : op.transferTarget.dropDistM;
              const placePt = this._sampleSpline(dropConv.worldPts, dropConv.cum, dropDist);
              op.activeDropConvId = dropConv.part.id;
              op.activeDropDistM = dropDist;
              this._moveOpThen(op, placePt, 0.72, 'TEST_WAIT_PLACE', 0, placePt);
            } else {
              idx.remove(item.id);
              if (normalizeLabelKey(item.stage) !== 'NG') {
                this.completed += 1;
                this._bumpLineStat(op.simLineKey || item.simLineKey, 'outputTotal', 1);
              }
              op.opDone = (op.opDone || 0) + 1;
              op.heldItemId = null;
              op.state = 'IDLE';
            }
          }
        } else if (op.state === 'TEST_RETURN_BENCH') {
          const item = idx.get(op.heldItemId);
          const destBench = this.workbenches.get(op.activeDropBenchId || op.handoffBenchId || op.benchId) || wb;
          if (!item || !destBench) { op.state = 'IDLE'; op.heldItemId = null; continue; }
          op.timer -= dt;
          op.pickPlaceTimeSec += dt;
          const t = 1 - Math.max(0, op.timer / placeT);
          const start = { x: op.curPos.x, y: op.curPos.y + 0.96, z: op.curPos.z };
          const placePt = op.activeBenchPlacePt || destBench.slotWorld;
          item.worldOverride = {
            x: start.x + (placePt.x - start.x) * t,
            y: start.y + (placePt.y - start.y) * t + Math.sin(t * Math.PI) * 0.14,
            z: start.z + (placePt.z - start.z) * t
          };
          if (op.timer <= 0) {
            idx.relocate(item, 'bench', item.nodeId, destBench.part.id);
            item.worldOverride = { ...placePt };
            op.activeBenchPlacePt = null;
            op.processedIds.add(item.id);
            op.opDone = (op.opDone || 0) + 1;
            this.opCompleted += 1;
            op.heldItemId = null;
            op.state = 'IDLE';
          }
        } else if (op.state === 'TEST_WAIT_PLACE') {
          const item = idx.get(op.heldItemId);
          const dropConv = this.nodes.get(op.activeDropConvId || op.targetConveyorId) || convNode;
          const dropDist = op.activeDropDistM ?? op.placeDistM;
          if (!item || !dropConv) { op.state = 'IDLE'; op.heldItemId = null; continue; }
          item.worldOverride = { x: op.curPos.x, y: op.curPos.y + 0.96, z: op.curPos.z };
          if (dropConv.hasLineJigLoop) {
            const candClaimed = op.claimedBeltJigId ? idx.get(op.claimedBeltJigId) : null;
            let availJig = (candClaimed && candClaimed.location === 'flow' && candClaimed.nodeId === dropConv.part.id)
              ? candClaimed
              : null;
            if (!availJig) {
              // Ưu tiên lấy đúng chiếc Jig trống đang đỗ chờ riêng cho OP Test này!
              const flowOnDrop = idx.getFlow(dropConv.part.id);
              let bestParked = null;
              for (let fi = 0; fi < flowOnDrop.length; fi++) {
                const it = flowOnDrop[fi];
                if (it.kind !== 'jig' || it.parkForOpId !== op.part.id) continue;
                if (it.reservedByOpId && it.reservedByOpId !== op.part.id) continue;
                if (Math.abs(it.distM - dropDist) > 1.65) continue;
                if (!bestParked || it.distM > bestParked.distM) bestParked = it;
              }
              availJig = bestParked || this._findEmptyLoopJigNear(dropConv, dropDist, 1.35);
            }
            if (availJig) {
              availJig.reservedByOpId = op.part.id;
              op.claimedBeltJigId = availJig.id;
              op.state = 'TEST_RETURN_PLACE';
              op.timer = placeT;
            }
          } else {
            let openCandD = null;
            for (const dOff of [0, 0.36, -0.36, 0.72, -0.72]) {
              const candD = Math.max(0.12, Math.min(dropConv.lengthM - 0.22, dropDist + dOff));
              if (this._canPlaceOnConveyor(dropConv, candD, null, true)) {
                openCandD = candD;
                break;
              }
            }
            if (openCandD !== null) {
              op.activeDropDistM = openCandD;
              op.state = 'TEST_RETURN_PLACE';
              op.timer = placeT;
            }
          }
        } else if (op.state === 'TEST_RETURN_PLACE') {
          const item = idx.get(op.heldItemId);
          const dropConv = this.nodes.get(op.activeDropConvId || op.targetConveyorId) || convNode;
          const dropDist = op.activeDropDistM ?? op.placeDistM;
          if (!item || !dropConv) { op.state = 'IDLE'; op.heldItemId = null; continue; }
          if (!this._canPlaceOnConveyor(dropConv, dropDist, op.claimedBeltJigId, true)) {
            item.worldOverride = { x: op.curPos.x, y: op.curPos.y + 0.96, z: op.curPos.z };
            op.state = 'TEST_WAIT_PLACE';
            continue;
          }
          op.timer -= dt;
          op.pickPlaceTimeSec += dt;
          const t = 1 - Math.max(0, op.timer / placeT);
          const start = { x: op.curPos.x, y: op.curPos.y + 0.96, z: op.curPos.z };
          const candTestJig = op.claimedBeltJigId ? idx.get(op.claimedBeltJigId) : null;
          const liveTestJig = (candTestJig && candTestJig.location === 'flow' && candTestJig.nodeId === dropConv.part.id)
            ? candTestJig
            : null;
          const placePt = this._sampleSpline(dropConv.worldPts, dropConv.cum, liveTestJig ? liveTestJig.distM : dropDist);
          item.worldOverride = {
            x: start.x + (placePt.x - start.x) * t,
            y: start.y + (placePt.y - start.y) * t + Math.sin(t * Math.PI) * 0.14,
            z: start.z + (placePt.z - start.z) * t
          };
          if (op.timer <= 0) {
            let finalDropDist = dropDist;
            if (op.claimedBeltJigId) {
              const candBj = idx.get(op.claimedBeltJigId);
              const beltJig = (
                candBj &&
                candBj.location === 'flow' &&
                candBj.nodeId === dropConv.part.id &&
                Math.abs(candBj.distM - dropDist) <= 1.65
              ) ? candBj : null;
              if (beltJig) {
                finalDropDist = beltJig.distM;
                idx.setOnJig(item, true);
                item.jigType = beltJig.jigType || dropConv.lineJigType || 'JIG_TEST_FIXTURE_01';
                item.loopGroupId = beltJig.loopGroupId || dropConv.lineJigGroupId || null;
                idx.remove(beltJig.id);
              } else if (dropConv.hasLineJigLoop) {
                op.claimedBeltJigId = null;
                op.state = 'TEST_WAIT_PLACE';
                continue;
              }
              op.claimedBeltJigId = null;
            }
            idx.relocate(item, 'flow', dropConv.part.id, item.benchId);
            item.distM = finalDropDist;
            item.processedOnNode = null;
            item.worldOverride = null;
            this.pushItemOnManualConveyor(item, dropConv);
            this._opPressNearbyStartButton(dropConv, finalDropDist, item);
            op.processedIds.add(item.id);
            op.opDone = (op.opDone || 0) + 1;
            this.opCompleted += 1;
            op.heldItemId = null;
            op.state = 'IDLE';
          }
        }
        continue;
      }

      // ---- 3. OUTPUT OP: picks from facing workspace (belt OR workbench!) -> packs into Tray/Rack/Cart/Pallet (hỗ trợ nhiều thùng) ----
      if (op.role === 'output') {
        const hasAnyOutSlot = Boolean(op.hadInitialOutputContainers) || (op.outputContainerIds?.length || 0) > 0 || Boolean(outCnt);
        const opFinalKeys = op.finalStageKeys?.size ? op.finalStageKeys : new Set([normalizeLabelKey(this.finalStage)]);
        const isFinalStage = (stg) => opFinalKeys.has(normalizeLabelKey(stg));
        const hasDedicatedTestOpOnLine = hasTestOpByStream.has(op.streamKey || op.simLineKey || '');
        const opAcceptsNg = normalizeLabelKey(op.part.stationCode) === 'NG' ||
          (op.rule?.matched && this._matchesRuleInput(op.rule, 'NG'));
        if (op.state === 'IDLE' || op.state === 'WALK_HOME') {
          if (op.state === 'WALK_HOME') {
            this._stepOpWalkHome(op, dt, walkSpeed, defaultFacingPt);
          }
          if (hasAnyOutSlot && !activeOutCnt) {
            op._blockedWaitingOutput = true;
            for (const cid of op.outputContainerIds || []) {
              const oc = this.containers.get(cid);
              if (oc && !oc.movedAway && !oc.carriedByAgvId) {
                const eff = this.getEffectiveContainerCount(oc);
                if (eff.totalStored >= oc.capacity) oc.statusText = `Đầy (${oc.capacity}/${oc.capacity}) · Chờ xe`;
              }
            }
            if (op.state === 'IDLE' && Math.hypot(op.homePos.x - op.curPos.x, op.homePos.z - op.curPos.z) > 0.14) {
              op.state = 'WALK_HOME';
            }
            continue;
          }

          const findBeltOut = () => {
            if (!convNode) return null;
            // Hỗ trợ nhặt hàng trên băng chính VÀ trên Lifter Down liền kề (khi Lifter Down đang giữ sản phẩm trên Jig chờ OP Output lấy ra!)
            const nextLifterNode = (convNode.nextPartId && this.nodes.has(convNode.nextPartId))
              ? (() => { const n = this.nodes.get(convNode.nextPartId); return (n && n.isLifter && n.lifterMode === 'down') ? n : null; })()
              : null;
            const candidates = idx.filterInFlowPair(
              op.targetConveyorId,
              nextLifterNode ? nextLifterNode.part.id : null,
              it => {
                if (it.kind !== 'product' || it.onBeltHoldOpId) return false;
                if (!itemMatchesOpStream(it, op)) return false;
                const onMain = it.nodeId === op.targetConveyorId;
                const onAdjLifter = Boolean(nextLifterNode && it.nodeId === nextLifterNode.part.id);
                if (!onMain && !onAdjLifter) return false;
                const isNgItem = normalizeLabelKey(it.stage) === 'NG';
                // TUYỆT ĐỐI không cho OP Output (OK) bốc nhầm sản phẩm lỗi NG vào thùng thành phẩm!
                if (isNgItem && !opAcceptsNg) return false;
                if (!isNgItem && normalizeLabelKey(op.part.stationCode) === 'NG') return false;
                if (onAdjLifter) return true;
                const isStopped = Boolean(it.waiting || convNode.beltStopped || it.stoppedByRailId || it.distM >= convNode.lengthM - 0.35);
                return Math.abs(it.distM - op.pickDistM) <= 0.95 || (isStopped && Math.abs(it.distM - op.pickDistM) <= 1.90) || (convNode.beltStopped && it.distM >= convNode.lengthM - 0.32);
              }
            );
            const ruleMatch = op.rule?.matched ? candidates.find(it => this._matchesRuleInput(op.rule, it.stage)) : null;
            const finalFirst = candidates.find(it => isFinalStage(it.stage));
            // Nếu sản phẩm không phải NG bị trôi quá trạm và kẹt ngay cảm biến cuối hoặc trên Lifter Down -> OP Output gỡ kẹt để chuyền không deadlock;
            // còn sản phẩm NG tuyệt đối đã bị lọc loại ở trên nên không bao giờ lẫn vào thành phẩm OK!
            const atSensorFallback = opAcceptsNg
              ? null
              : hasDedicatedTestOpOnLine
                ? candidates.find(it => it.nodeId !== op.targetConveyorId || it.distM >= convNode.lengthM - 0.32)
                : candidates[0];
            return ruleMatch || finalFirst || atSensorFallback || null;
          };

          const findBenchOut = () => findBenchCandidateFor(op, it => {
            const isNgItem = normalizeLabelKey(it.stage) === 'NG';
            if (isNgItem && !opAcceptsNg) return false;
            if (!isNgItem && normalizeLabelKey(op.part.stationCode) === 'NG') return false;
            if (op.rule?.matched && this._matchesRuleInput(op.rule, it.stage)) return true;
            if (isFinalStage(it.stage)) return true;
            return false;
          });

          const chosen = op.primaryWorkspace === 'bench'
            ? (findBenchOut() || findBeltOut())
            : (findBeltOut() || findBenchOut());

          if (chosen) {
            const fromBench = chosen.location === 'bench';
            const srcNode = !fromBench ? (this.nodes.get(chosen.nodeId) || convNode) : null;
            op.pickOriginDistM = chosen.distM;
            const pickPt = fromBench
              ? { ...(chosen.worldOverride || wb?.slotWorld || op.curPos) }
              : this._sampleSpline(srcNode.worldPts, srcNode.cum, chosen.distM);
            op.pickOriginWorld = pickPt;
            if (!fromBench && chosen.onJig) {
              this._releaseEmptyJigFromItem(chosen, srcNode, retNode, op, { forceKeepOnConv: Boolean(srcNode?.isLifter) });
            }
            op.activeOutputContainerId = activeOutCnt ? activeOutCnt.part.id : null;
            if (activeOutCnt) op.containerId = activeOutCnt.part.id;
            idx.relocate(chosen, 'op', chosen.nodeId, null);
            chosen.waiting = false;
            chosen.worldOverride = { ...pickPt };
            op.heldItemId = chosen.id;
            this._moveOpThen(op, pickPt, 0.72, 'OUT_PICK', pickT, pickPt);
          } else if (op.state === 'IDLE' && Math.hypot(op.homePos.x - op.curPos.x, op.homePos.z - op.curPos.z) > 0.14) {
            op.state = 'WALK_HOME';
          }
        } else if (op.state === 'OUT_PICK') {
          op.timer -= dt;
          op.pickPlaceTimeSec += dt;
          const item = idx.get(op.heldItemId);
          if (!item) { op.state = 'IDLE'; op.heldItemId = null; continue; }
          const t = 1 - Math.max(0, op.timer / pickT);
          const pickPt = op.pickOriginWorld || (convNode ? this._sampleSpline(convNode.worldPts, convNode.cum, op.pickOriginDistM ?? op.pickDistM) : op.curPos);
          const handPos = { x: op.curPos.x, y: op.curPos.y + 0.96, z: op.curPos.z };
          item.worldOverride = {
            x: pickPt.x + (handPos.x - pickPt.x) * t,
            y: pickPt.y + (handPos.y - pickPt.y) * t + Math.sin(t * Math.PI) * 0.16,
            z: pickPt.z + (handPos.z - pickPt.z) * t
          };
          if (op.timer <= 0) {
            this._moveOpThen(op, strictWorkPos, 0.72, 'OUT_WORK', sampleOpCt(), strictWorkPos);
          }
        } else if (op.state === 'OUT_WORK') {
          op.timer -= dt;
          op.workTimeSec += dt;
          const item = idx.get(op.heldItemId);
          if (!item) { op.state = 'IDLE'; op.heldItemId = null; continue; }
          item.worldOverride = { x: strictWorkPos.x, y: strictWorkPos.y + 0.03, z: strictWorkPos.z };
          if (op.timer <= 0) {
            let targetPack = (op.activeOutputContainerId && this.containers.get(op.activeOutputContainerId)) || activeOutCnt;
            if (targetPack && (this._isContainerUnavailable(targetPack) || targetPack.storedCount >= targetPack.capacity || this._isAncestorFull(targetPack))) {
              targetPack = pickAvailableOutputContainer(op);
            }
            if (!targetPack && hasAnyOutSlot) {
              op.state = 'OUT_WAIT_CNT';
              continue;
            }
            op.activeOutputContainerId = targetPack ? targetPack.part.id : null;
            const dest = liveContainerAnchor(targetPack) || { x: op.homePos.x + 0.5, y: op.homePos.y + 0.5, z: op.homePos.z };
            this._moveOpThen(op, dest, 0.72, 'OUT_PLACE', placeT, dest);
          }
        } else if (op.state === 'OUT_WAIT_CNT') {
          const item = idx.get(op.heldItemId);
          if (!item) { op.state = 'IDLE'; op.heldItemId = null; continue; }
          item.worldOverride = { x: op.curPos.x, y: op.curPos.y + 0.96, z: op.curPos.z };
          const avail = pickAvailableOutputContainer(op);
          if (avail) {
            op.activeOutputContainerId = avail.part.id;
            op.containerId = avail.part.id;
            const dest = liveContainerAnchor(avail) || avail.worldCenter;
            this._moveOpThen(op, dest, 0.72, 'OUT_PLACE', placeT, dest);
          }
        } else if (op.state === 'OUT_PLACE') {
          const item = idx.get(op.heldItemId);
          if (!item) { op.state = 'IDLE'; op.heldItemId = null; continue; }
          let targetPack = (op.activeOutputContainerId && this.containers.get(op.activeOutputContainerId)) || activeOutCnt;
          if (hasAnyOutSlot && (!targetPack || this._isContainerUnavailable(targetPack) || targetPack.storedCount >= targetPack.capacity || this._isAncestorFull(targetPack))) {
            const alt = pickAvailableOutputContainer(op);
            if (!alt) {
              item.worldOverride = { x: op.curPos.x, y: op.curPos.y + 0.96, z: op.curPos.z };
              op.state = 'OUT_WAIT_CNT';
              continue;
            }
            op.activeOutputContainerId = alt.part.id;
            targetPack = alt;
          }
          op.timer -= dt;
          op.pickPlaceTimeSec += dt;
          const t = 1 - Math.max(0, op.timer / placeT);
          const start = { x: op.curPos.x, y: op.curPos.y + 0.98, z: op.curPos.z };
          const slotIdx = targetPack ? (targetPack.packedItems.length % targetPack.visualCap) : 0;
          const dest = targetPack
            ? targetPack.getSlotWorld(slotIdx)
            : { x: op.homePos.x + 0.5, y: op.homePos.y + 0.5, z: op.homePos.z };
          item.worldOverride = {
            x: start.x + (dest.x - start.x) * t,
            y: start.y + (dest.y - start.y) * t + Math.sin(t * Math.PI) * 0.16,
            z: start.z + (dest.z - start.z) * t
          };
          if (op.timer <= 0) {
            if (targetPack) {
              targetPack.storedCount += 1;
              if (targetPack.packedItems.length < targetPack.visualCap) {
                targetPack.packedItems.push({
                  stage: item.stage,
                  slotIndex: targetPack.packedItems.length,
                  pos: targetPack.getSlotWorld(targetPack.packedItems.length),
                  rotY: targetPack.curRotY ?? -degToRad(targetPack.part.rotDeg || 0)
                });
              }
              targetPack.statusText = targetPack.storedCount >= targetPack.capacity
                ? `Đầy (${targetPack.capacity}/${targetPack.capacity}) · Dừng`
                : `Đang xếp (${targetPack.storedCount}/${targetPack.capacity})`;
              if (targetPack.storedCount >= targetPack.capacity) targetPack.fullBatches += 1;
              this._refreshAncestorContainerStatus(targetPack);
            }
            if (opFinalKeys.size && !item.bypassFlagged && !isFinalStage(item.stage)) {
              item.bypassFlagged = true;
              this.bypassedCount += 1;
            }
            idx.remove(item.id);
            if (!opAcceptsNg) {
              this.completed += 1;
              this._bumpLineStat(op.simLineKey || item.simLineKey, 'outputTotal', 1);
            }
            this.opCompleted += 1;
            op.opDone = (op.opDone || 0) + 1;
            op.heldItemId = null;
            op.activeOutputContainerId = null;
            op.state = 'IDLE';
          }
        }
        continue;
      }

      // ---- 4. STATION OP: strict workspace priority (Thái bản > Bàn thao tác > Băng tải) ----
      if (!op.rule || !op.rule.matched) continue;
      const workPos = strictWorkPos;

      if (op.state === 'IDLE' || op.state === 'WALK_HOME') {
        if (op.state === 'WALK_HOME') {
          this._stepOpWalkHome(op, dt, walkSpeed, defaultFacingPt);
        }

        const findBeltStationCand = () => {
          if (!convNode) return null;
          const nextLifterNode = (convNode.nextPartId && this.nodes.has(convNode.nextPartId))
            ? (() => { const n = this.nodes.get(convNode.nextPartId); return (n && n.isLifter && n.lifterMode === 'down') ? n : null; })()
            : null;
          return idx.findInFlowPair(
            op.targetConveyorId,
            nextLifterNode ? nextLifterNode.part.id : null,
            it => {
              if (it.kind !== 'product' || it.onBeltHoldOpId) return false;
              if (!itemMatchesOpStream(it, op)) return false;
              if (op.processedIds.has(it.id)) return false;
              if (!this._matchesRuleInput(op.rule, it.stage)) return false;
              if (nextLifterNode && it.nodeId === nextLifterNode.part.id && it.onJig && it.waiting) return true;
              if (it.nodeId !== op.targetConveyorId) return false;
              const isStopped = Boolean(it.waiting || convNode.beltStopped || it.stoppedByRailId || it.distM >= convNode.lengthM - 0.35);
              return Math.abs(it.distM - op.pickDistM) <= 0.78 || (isStopped && Math.abs(it.distM - op.pickDistM) <= 1.75);
            }
          ) || null;
        };

        const findBenchStationCand = () => findBenchCandidateFor(op, it => this._matchesRuleInput(op.rule, it.stage));

        const candidate = op.primaryWorkspace === 'bench'
          ? (findBenchStationCand() || findBeltStationCand())
          : (findBeltStationCand() || findBenchStationCand());

        if (candidate) {
          const fromBench = candidate.location === 'bench';
          if (!fromBench && convNode) {
            const candNode = this.nodes.get(candidate.nodeId) || convNode;
            const beltPt = this._sampleSpline(candNode.worldPts, candNode.cum, candidate.distM);
            op.pickOriginDistM = candidate.distM;
            op.pickOriginWorld = beltPt;
            if (candidate.onJig) {
              candidate.onBeltHoldOpId = op.part.id;
              candidate.waiting = false;
              candidate.worldOverride = null;
              op.heldItemId = candidate.id;
              this._moveOpThen(op, beltPt, 0.72, 'WORKING_ON_BELT', sampleOpCt(), beltPt);
            } else {
              idx.relocate(candidate, 'op', candidate.nodeId, candidate.benchId);
              candidate.waiting = false;
              candidate.worldOverride = { ...beltPt };
              op.heldItemId = candidate.id;
              this._moveOpThen(op, beltPt, 0.72, 'STN_PICK', pickT, beltPt);
            }
          } else {
            const pickPt = { ...(candidate.worldOverride || wb?.slotWorld || op.curPos) };
            op.pickOriginWorld = pickPt;
            idx.relocate(candidate, 'op', candidate.nodeId, null);
            candidate.waiting = false;
            candidate.worldOverride = { ...pickPt };
            op.heldItemId = candidate.id;
            this._moveOpThen(op, pickPt, 0.72, 'STN_PICK', pickT, pickPt);
          }
        } else if (
          (!convNode || op.primaryWorkspace === 'bench') &&
          wb &&
          !hasBenchInputOp &&
          this._matchesRuleInput(op.rule, this.initialStage) &&
          activeInCnt &&
          activeInCnt.role === 'input' &&
          activeInCnt.storedCount > 0 &&
          idx.liveCount < Math.max(220, this.nodes.size * 4)
        ) {
          // First bench OP with a linked raw-material tray can pull A0 directly onto their workbench!
          activeInCnt.storedCount = Math.max(0, activeInCnt.storedCount - 1);
          activeInCnt.statusText = activeInCnt.storedCount <= 0
            ? `Hết phôi (0/${activeInCnt.capacity}) · Dừng`
            : `Cấp liệu (${activeInCnt.storedCount}/${activeInCnt.capacity})`;
          this._refreshAncestorContainerStatus(activeInCnt);
          const inPos = liveContainerAnchor(activeInCnt) || activeInCnt.worldCenter;
          const rawItem = {
            id: `prd-${this._itemSeq++}`,
            kind: 'product',
            onJig: false,
            onBeltHoldOpId: null,
            location: 'op',
            nodeId: null,
            benchId: null,
            distM: 0,
            stage: this.initialStage,
            simLineKey: op.simLineKey || '',
            holdRemaining: 0,
            processedOnNode: null,
            bypassFlagged: false,
            waiting: false,
            worldOverride: { x: inPos.x, y: inPos.y + 0.04, z: inPos.z }
          };
          idx.add(rawItem);
          this.spawned += 1;
          this.inputTotal += 1;
          this._bumpLineStat(op.simLineKey, 'inputTotal', 1);
          op.pickOriginWorld = { ...inPos };
          op.heldItemId = rawItem.id;
          this._moveOpThen(op, inPos, 0.72, 'STN_PICK', pickT, inPos);
        } else if (op.state === 'IDLE' && Math.hypot(op.homePos.x - op.curPos.x, op.homePos.z - op.curPos.z) > 0.14) {
          op.state = 'WALK_HOME';
        }
      } else if (op.state === 'WORKING_ON_BELT') {
        op.timer -= dt;
        op.workTimeSec += dt;
        const item = idx.get(op.heldItemId);
        if (!item || !convNode || item.location !== 'flow') { op.state = 'IDLE'; op.heldItemId = null; continue; }
        item.worldOverride = null;

        if (op.timer <= 0) {
          item.stage = this._evalDecisionOutput(op);
          item.onBeltHoldOpId = null;
          item.worldOverride = null;
          this._opPressNearbyStartButton(this.nodes.get(item.nodeId) || convNode, item.distM, item);
          if (Math.abs((op.placeDistM ?? item.distM) - item.distM) > 0.25) {
            this._opPressNearbyStartButton(this.nodes.get(item.nodeId) || convNode, op.placeDistM, item);
          }
          op.processedIds.add(item.id);
          op.opDone = (op.opDone || 0) + 1;
          this.opCompleted += 1;

          if (op.isAutoLifterUnloader && item.onJig && op.transferTarget && this.nodes.has(op.transferTarget.conveyorId)) {
            // Chuyển sản phẩm từ Jig chặng 1 sang chặng 2 (có thể là Jig loại 2 khác hẳn hoặc băng trần!)
            const jType = item.jigType || convNode?.lineJigType || 'JIG_CARRIER_01';
            const lgId = item.loopGroupId || convNode?.lineJigGroupId || null;
            const srcNd = this.nodes.get(item.nodeId) || convNode;
            const liftPt = this._sampleSpline(srcNd.worldPts, srcNd.cum, item.distM);
            idx.add({
              id: `jig-${this._itemSeq++}`, kind: 'jig', jigType: jType, loopGroupId: lgId, location: 'flow',
              nodeId: srcNd.part.id, distM: item.distM, stage: 'JIG',
              simLineKey: srcNd.simLineKey || item.simLineKey || '',
              holdRemaining: 0, processedOnNode: null, waiting: false, exitingToReturn: true, worldOverride: null
            });
            idx.setOnJig(item, false);
            item.jigType = null;
            item.loopGroupId = null;
            idx.relocate(item, 'op', item.nodeId, item.benchId);
            item.waiting = false;
            item.worldOverride = { x: liftPt.x, y: liftPt.y + 0.04, z: liftPt.z };
            op.liftOriginPt = { ...liftPt };
            op.state = 'STN_PICK_TRANSFER';
            op.timer = pickT;
            continue;
          } else if (op.releaseJig && item.onJig) {
            const availJigBin = (jigCnt && !this._isContainerUnavailable(jigCnt) && jigCnt.storedCount < jigCnt.capacity) ? jigCnt : null;
            const jigDropPlan = this._resolveSmartJigDropPlan(op, convNode, retNode, availJigBin);
            if (jigDropPlan && jigDropPlan.kind !== 'keep_on_conv') {
              const jType = item.jigType || convNode?.lineJigType || 'JIG_CARRIER_01';
              const lgId = item.loopGroupId || convNode?.lineJigGroupId || null;
              idx.setOnJig(item, false);
              item.jigType = null;
              item.loopGroupId = null;
              const startPt = this._sampleSpline(convNode.worldPts, convNode.cum, item.distM);
              const jigToken = {
                id: `jig-${this._itemSeq++}`, kind: 'jig', jigType: jType, loopGroupId: lgId, location: 'op',
                nodeId: jigDropPlan.node ? jigDropPlan.node.part.id : op.targetConveyorId,
                distM: jigDropPlan.dropDistM ?? op.returnDropDistM, stage: 'JIG',
                simLineKey: op.simLineKey || item.simLineKey || '',
                holdRemaining: 0, processedOnNode: null, waiting: false, exitingToReturn: true,
                worldOverride: { x: startPt.x, y: startPt.y, z: startPt.z }
              };
              idx.add(jigToken);
              op.heldItemId = jigToken.id;
              op.jigStartPt = startPt;
              op.activeJigDropPlan = jigDropPlan;
              op.state = 'STN_PICK_JIG';
              op.timer = pickT;
              continue;
            }
          }

          op.heldItemId = null;
          op.state = 'IDLE';
        }
      } else if (op.state === 'STN_PICK_JIG') {
        op.timer -= dt;
        op.pickPlaceTimeSec += dt;
        const jigToken = idx.get(op.heldItemId);
        if (!jigToken) { op.state = 'IDLE'; op.heldItemId = null; op.activeJigDropPlan = null; continue; }
        const t = 1 - Math.max(0, op.timer / pickT);
        const start = op.jigStartPt || op.curPos;
        const handPos = { x: op.curPos.x, y: op.curPos.y + 0.96, z: op.curPos.z };
        jigToken.worldOverride = {
          x: start.x + (handPos.x - start.x) * t,
          y: start.y + (handPos.y - start.y) * t + Math.sin(t * Math.PI) * 0.14,
          z: start.z + (handPos.z - start.z) * t
        };
        if (op.timer <= 0) {
          const jPlan = op.activeJigDropPlan || this._resolveSmartJigDropPlan(op, convNode, retNode, jigCnt);
          op.activeJigDropPlan = jPlan;
          let destPt = null;
          let walkPt = null;
          if (jPlan?.kind === 'conveyor' && jPlan.node) {
            destPt = this._sampleSpline(jPlan.node.worldPts, jPlan.node.cum, jPlan.dropDistM ?? op.returnDropDistM ?? 0.12);
            walkPt = jPlan.standPos || destPt;
          } else if (jPlan?.kind === 'bench' && jPlan.bench) {
            destPt = jPlan.bench.getHandoffSlotWorld(jPlan.towardPos, idx.getBenchById(jPlan.bench.part.id));
            jPlan.placePt = destPt;
            walkPt = destPt;
          } else if (jPlan?.kind === 'container' && jPlan.container) {
            destPt = liveContainerAnchor(jPlan.container) || jPlan.container.worldCenter;
            walkPt = destPt;
          }
          if (!destPt) {
            idx.remove(jigToken.id);
            op.heldItemId = null;
            op.activeJigDropPlan = null;
            op.state = 'IDLE';
            continue;
          }
          this._moveOpThen(op, walkPt, 0.72, 'STN_PLACE_JIG', placeT, destPt);
        }
      } else if (op.state === 'STN_PLACE_JIG') {
        const jigToken = idx.get(op.heldItemId);
        if (!jigToken) { op.state = 'IDLE'; op.heldItemId = null; op.activeJigDropPlan = null; continue; }
        const jPlan = op.activeJigDropPlan || this._resolveSmartJigDropPlan(op, convNode, retNode, jigCnt);
        op.timer -= dt;
        op.pickPlaceTimeSec += dt;
        const t = 1 - Math.max(0, op.timer / placeT);
        const handPos = { x: op.curPos.x, y: op.curPos.y + 0.96, z: op.curPos.z };
        const dropNode = jPlan?.kind === 'conveyor' ? jPlan.node : null;
        const dropD = dropNode ? this._findOpenDropDist(dropNode, jPlan.dropDistM ?? op.returnDropDistM ?? 0.12) : 0;
        const dest = dropNode
          ? this._sampleSpline(dropNode.worldPts, dropNode.cum, dropD)
          : jPlan?.kind === 'bench' && jPlan.bench
            ? (jPlan.placePt || jPlan.bench.slotWorld)
            : (jPlan?.container?.worldCenter || jigCnt?.worldCenter || op.curPos);
        jigToken.worldOverride = {
          x: handPos.x + (dest.x - handPos.x) * t,
          y: handPos.y + (dest.y - handPos.y) * t + Math.sin(t * Math.PI) * 0.14,
          z: handPos.z + (dest.z - handPos.z) * t
        };
        if (op.timer <= 0) {
          if (dropNode) {
            idx.relocate(jigToken, 'flow', dropNode.part.id, jigToken.benchId);
            jigToken.distM = dropD;
            jigToken.worldOverride = null;
          } else if (jPlan?.kind === 'bench' && jPlan.bench) {
            idx.relocate(jigToken, 'bench', null, jPlan.bench.part.id);
            jigToken.worldOverride = { ...dest };
          } else if (jPlan?.kind === 'container' && jPlan.container && jPlan.container.storedCount < jPlan.container.capacity) {
            const jc = jPlan.container;
            jc.storedCount += 1;
            jc.statusText = jc.storedCount >= jc.capacity
              ? `Đầy Jig (${jc.capacity}/${jc.capacity})`
              : `Thu hồi Jig (${jc.storedCount}/${jc.capacity})`;
            this._refreshAncestorContainerStatus(jc);
            idx.remove(jigToken.id);
          } else {
            // Khay thu hồi Jig đang đầy -> giữ Jig trên tay chờ khay trống (không xóa mất Jig!)
            op.timer = 0.25;
            jigToken.worldOverride = { x: op.curPos.x, y: op.curPos.y + 0.96, z: op.curPos.z };
            continue;
          }
          this.jigsReleased += 1;
          this._bumpLineStat(op.simLineKey || jigToken.simLineKey, 'jigsReleased', 1);
          op.heldItemId = null;
          op.activeJigDropPlan = null;
          op.state = 'IDLE';
        }
      } else if (op.state === 'STN_PICK_TRANSFER') {
        op.timer -= dt;
        op.pickPlaceTimeSec += dt;
        const item = idx.get(op.heldItemId);
        if (!item) { op.state = 'IDLE'; op.heldItemId = null; continue; }
        const t = 1 - Math.max(0, op.timer / pickT);
        const start = op.liftOriginPt || op.curPos;
        const handPos = { x: op.curPos.x, y: op.curPos.y + 0.96, z: op.curPos.z };
        item.worldOverride = {
          x: start.x + (handPos.x - start.x) * t,
          y: start.y + (handPos.y - start.y) * t + Math.sin(t * Math.PI) * 0.14,
          z: start.z + (handPos.z - start.z) * t
        };
        if (op.timer <= 0) {
          if (op.transferTarget && this.nodes.has(op.transferTarget.conveyorId)) {
            const tc = this.nodes.get(op.transferTarget.conveyorId);
            const dropPt = this._sampleSpline(tc.worldPts, tc.cum, op.transferTarget.dropDistM);
            this._moveOpThen(op, op.transferTarget.standPos, 0, 'STN_WAIT_TRANSFER', 0, dropPt);
          } else {
            idx.remove(item.id);
            op.heldItemId = null;
            op.state = 'IDLE';
          }
        }
      } else if (op.state === 'STN_WAIT_TRANSFER') {
        const item = idx.get(op.heldItemId);
        const dropConv = op.transferTarget ? this.nodes.get(op.transferTarget.conveyorId) : null;
        if (!item || !dropConv) { op.state = 'IDLE'; op.heldItemId = null; continue; }
        const dropD = op.transferTarget.dropDistM;
        item.worldOverride = { x: op.curPos.x, y: op.curPos.y + 0.96, z: op.curPos.z };
        if (dropConv.hasLineJigLoop) {
          // Chặng 2 chạy vòng Jig loại 2 -> đợi Jig 2 trống chạy tới, giữ cố định rồi mới đặt sản phẩm lên Jig 2!
          const candJ2 = op.claimedBeltJigId ? idx.get(op.claimedBeltJigId) : null;
          const availJig2 = (candJ2 && candJ2.location === 'flow' && candJ2.nodeId === dropConv.part.id)
            ? candJ2
            : this._findEmptyLoopJigNear(dropConv, dropD, 0.95);
          if (availJig2) {
            availJig2.reservedByOpId = op.part.id;
            op.claimedBeltJigId = availJig2.id;
            op.activeDropDistM = availJig2.distM;
            op.state = 'STN_PLACE_TRANSFER';
            op.timer = placeT;
          }
        } else if (this._canPlaceOnConveyor(dropConv, dropD, null, true)) {
          op.state = 'STN_PLACE_TRANSFER';
          op.timer = placeT;
        }
      } else if (op.state === 'STN_PLACE_TRANSFER') {
        const item = idx.get(op.heldItemId);
        const dropConv = op.transferTarget ? this.nodes.get(op.transferTarget.conveyorId) : null;
        if (!item || !dropConv) { op.state = 'IDLE'; op.heldItemId = null; continue; }
        const targetDropD = op.activeDropDistM ?? op.transferTarget.dropDistM;
        if (!this._canPlaceOnConveyor(dropConv, targetDropD, op.claimedBeltJigId, true)) {
          item.worldOverride = { x: op.curPos.x, y: op.curPos.y + 0.96, z: op.curPos.z };
          op.state = 'STN_WAIT_TRANSFER';
          continue;
        }
        op.timer -= dt;
        op.pickPlaceTimeSec += dt;
        const t = 1 - Math.max(0, op.timer / placeT);
        const start = { x: op.curPos.x, y: op.curPos.y + 0.96, z: op.curPos.z };
        const dropPt = this._sampleSpline(dropConv.worldPts, dropConv.cum, targetDropD);
        item.worldOverride = {
          x: start.x + (dropPt.x - start.x) * t,
          y: start.y + (dropPt.y - start.y) * t + Math.sin(t * Math.PI) * 0.14,
          z: start.z + (dropPt.z - start.z) * t
        };
        if (op.timer <= 0) {
          let finalDist = targetDropD;
          if (op.claimedBeltJigId) {
            const candBj2 = idx.get(op.claimedBeltJigId);
            const beltJig2 = (
              candBj2 &&
              candBj2.location === 'flow' &&
              candBj2.nodeId === dropConv.part.id &&
              Math.abs(candBj2.distM - targetDropD) <= 1.10
            ) ? candBj2 : null;
            if (beltJig2) {
              finalDist = beltJig2.distM;
              idx.setOnJig(item, true);
              item.jigType = beltJig2.jigType || dropConv.lineJigType || 'JIG_ASM_TRAY_01';
              item.loopGroupId = beltJig2.loopGroupId || dropConv.lineJigGroupId || null;
              idx.remove(beltJig2.id);
            } else if (dropConv.hasLineJigLoop) {
              op.claimedBeltJigId = null;
              op.state = 'STN_WAIT_TRANSFER';
              continue;
            }
            op.claimedBeltJigId = null;
          }
          idx.relocate(item, 'flow', dropConv.part.id, item.benchId);
          item.distM = finalDist;
          item.processedOnNode = null;
          item.worldOverride = null;
          this.pushItemOnManualConveyor(item, dropConv);
          this._opPressNearbyStartButton(dropConv, finalDist, item);
          op.activeDropDistM = null;
          op.heldItemId = null;
          op.state = 'IDLE';
        }
      } else if (op.state === 'STN_PICK') {
        op.timer -= dt;
        op.pickPlaceTimeSec += dt;
        const item = idx.get(op.heldItemId);
        if (!item) { op.state = 'IDLE'; op.heldItemId = null; continue; }
        const t = 1 - Math.max(0, op.timer / pickT);
        const pickPt = op.pickOriginWorld || (convNode ? this._sampleSpline(convNode.worldPts, convNode.cum, op.pickOriginDistM ?? op.pickDistM) : op.curPos);
        const handPos = { x: op.curPos.x, y: op.curPos.y + 0.96, z: op.curPos.z };
        item.worldOverride = {
          x: pickPt.x + (handPos.x - pickPt.x) * t,
          y: pickPt.y + (handPos.y - pickPt.y) * t + Math.sin(t * Math.PI) * 0.16,
          z: pickPt.z + (handPos.z - pickPt.z) * t
        };
        if (op.timer <= 0) {
          this._moveOpThen(op, workPos, 0.72, 'WORKING', sampleOpCt(), workPos);
        }
      } else if (op.state === 'WORKING') {
        op.timer -= dt;
        op.workTimeSec += dt;
        const item = idx.get(op.heldItemId);
        if (!item) { op.state = 'IDLE'; op.heldItemId = null; continue; }
        item.worldOverride = { x: workPos.x, y: workPos.y + 0.03, z: workPos.z };
        if (op.timer <= 0) {
          item.stage = this._evalDecisionOutput(op);
          const smartDrop = this._resolveSmartProductDropPlan(op, item.stage);
          if (
            (op.isAutoLifterUnloader && op.transferTarget && this.nodes.has(op.transferTarget.conveyorId)) ||
            (smartDrop?.kind === 'walk_conveyor' && this.nodes.has(smartDrop.conveyorId))
          ) {
            const xfer = (op.isAutoLifterUnloader && op.transferTarget && this.nodes.has(op.transferTarget.conveyorId))
              ? op.transferTarget
              : { conveyorId: smartDrop.conveyorId, dropDistM: smartDrop.dropDistM, standPos: smartDrop.standPos };
            op.transferTarget = xfer;
            op.processedIds.add(item.id);
            op.opDone = (op.opDone || 0) + 1;
            this.opCompleted += 1;
            const tc = this.nodes.get(xfer.conveyorId);
            const dropPt = this._sampleSpline(tc.worldPts, tc.cum, xfer.dropDistM);
            this._moveOpThen(op, xfer.standPos, 0, 'STN_WAIT_TRANSFER', 0, dropPt);
          } else if (smartDrop?.kind === 'bench' || op.nextStageBenchHandoff || !convNode) {
            // Chuyển bàn hướng về công đoạn tiếp theo (tuyệt đối không đặt ngược công đoạn trước!)
            const opStreamKey = op.streamKey || op.simLineKey || '';
            const itemNormStage = normalizeLabelKey(item.stage);
            const streamOps = opsByStream.get(opStreamKey) || [];
            const hasDownConsumer = streamOps.some(o =>
              o !== op &&
              ((o.rule?.matched && this._matchesRuleInput(o.rule, item.stage)) ||
               (o.role === 'output' && (o.finalStageKeys?.has?.(itemNormStage) || itemNormStage === normalizeLabelKey(o.finalStage || this.finalStage))))
            );
            if (!hasDownConsumer && activeOutCnt) {
              op.activeOutputContainerId = activeOutCnt.part.id;
              const oDest = liveContainerAnchor(activeOutCnt) || activeOutCnt.worldCenter;
              this._moveOpThen(op, oDest, 0.72, 'STN_PACK_OUT_CNT', placeT, oDest);
            } else {
              const destBench = this.workbenches.get(smartDrop?.benchId || op.handoffBenchId || op.benchId) || wb;
              if (destBench) {
                const toward = smartDrop?.towardPos || op.handoffTowardPos;
                const bPt = destBench.getHandoffSlotWorld(toward, idx.getBenchById(destBench.part.id));
                op.activeDropBenchId = destBench.part.id;
                op.activeBenchPlacePt = bPt;
                op.handoffTowardPos = toward;
                this._moveOpThen(op, bPt, 0.72, 'STN_WAIT_BENCH_PLACE', 0, bPt);
              } else {
                idx.remove(item.id);
                op.processedIds.add(item.id);
                op.heldItemId = null;
                op.opDone = (op.opDone || 0) + 1;
                if (itemNormStage !== 'NG') {
                  this.completed += 1;
                  this._bumpLineStat(op.simLineKey || item.simLineKey, 'outputTotal', 1);
                }
                this.opCompleted += 1;
                op.state = 'IDLE';
              }
            }
          } else {
            const placePt = this._sampleSpline(convNode.worldPts, convNode.cum, op.placeDistM);
            this._moveOpThen(op, placePt, 0.72, 'STN_WAIT_PLACE', 0, placePt);
          }
        }
      } else if (op.state === 'STN_WAIT_BENCH_PLACE') {
        const item = idx.get(op.heldItemId);
        const destBench = this.workbenches.get(op.activeDropBenchId || op.handoffBenchId || op.benchId) || wb;
        if (!item || !destBench) { op.state = 'IDLE'; op.heldItemId = null; continue; }
        item.worldOverride = { x: op.curPos.x, y: op.curPos.y + 0.96, z: op.curPos.z };
        if (countBenchItems(destBench.part.id) < 6) {
          op.activeBenchPlacePt = destBench.getHandoffSlotWorld(op.handoffTowardPos, idx.getBenchById(destBench.part.id));
          op.state = 'STN_PLACE_BENCH';
          op.timer = placeT;
        }
      } else if (op.state === 'STN_PLACE_BENCH') {
        const item = idx.get(op.heldItemId);
        const destBench = this.workbenches.get(op.activeDropBenchId || op.handoffBenchId || op.benchId) || wb;
        if (!item || !destBench) { op.state = 'IDLE'; op.heldItemId = null; continue; }
        op.timer -= dt;
        op.pickPlaceTimeSec += dt;
        const t = 1 - Math.max(0, op.timer / placeT);
        const start = { x: op.curPos.x, y: op.curPos.y + 0.96, z: op.curPos.z };
        const placePt = op.activeBenchPlacePt || destBench.slotWorld;
        item.worldOverride = {
          x: start.x + (placePt.x - start.x) * t,
          y: start.y + (placePt.y - start.y) * t + Math.sin(t * Math.PI) * 0.14,
          z: start.z + (placePt.z - start.z) * t
        };
        if (op.timer <= 0) {
          idx.relocate(item, 'bench', item.nodeId, destBench.part.id);
          item.worldOverride = { ...placePt };
          op.activeBenchPlacePt = null;
          op.processedIds.add(item.id);
          op.heldItemId = null;
          op.opDone = (op.opDone || 0) + 1;
          this.opCompleted += 1;
          op.state = 'IDLE';
        }
      } else if (op.state === 'STN_PACK_OUT_CNT') {
        const item = idx.get(op.heldItemId);
        const stOut = (op.activeOutputContainerId && this.containers.get(op.activeOutputContainerId)) || activeOutCnt || outCnt;
        if (!item || !stOut) { op.state = 'IDLE'; op.heldItemId = null; continue; }
        op.timer -= dt;
        op.pickPlaceTimeSec += dt;
        const t = 1 - Math.max(0, op.timer / placeT);
        const start = { x: op.curPos.x, y: op.curPos.y + 0.96, z: op.curPos.z };
        const dest = stOut.getSlotWorld(stOut.packedItems.length % stOut.visualCap);
        item.worldOverride = {
          x: start.x + (dest.x - start.x) * t,
          y: start.y + (dest.y - start.y) * t + Math.sin(t * Math.PI) * 0.14,
          z: start.z + (dest.z - start.z) * t
        };
        if (op.timer <= 0) {
          if (stOut.storedCount >= stOut.capacity || this._isContainerUnavailable(stOut)) {
            op.timer = 0;
            continue;
          }
          stOut.storedCount += 1;
          if (stOut.packedItems.length < stOut.visualCap) {
            stOut.packedItems.push({
              stage: item.stage,
              slotIndex: stOut.packedItems.length,
              pos: stOut.getSlotWorld(stOut.packedItems.length),
              rotY: stOut.curRotY ?? -degToRad(stOut.part.rotDeg || 0)
            });
          }
          stOut.statusText = stOut.storedCount >= stOut.capacity
            ? `Đầy (${stOut.capacity}/${stOut.capacity}) · Dừng`
            : `Đang xếp (${stOut.storedCount}/${stOut.capacity})`;
          this._refreshAncestorContainerStatus(stOut);
          idx.remove(item.id);
          op.processedIds.add(item.id);
          op.heldItemId = null;
          op.activeOutputContainerId = null;
          op.opDone = (op.opDone || 0) + 1;
          if (normalizeLabelKey(item.stage) !== 'NG') {
            this.completed += 1;
            this._bumpLineStat(op.simLineKey || item.simLineKey, 'outputTotal', 1);
          }
          this.opCompleted += 1;
          op.state = 'IDLE';
        }
      } else if (op.state === 'STN_WAIT_PLACE') {
        const item = idx.get(op.heldItemId);
        if (!item || !convNode) { op.state = 'IDLE'; op.heldItemId = null; continue; }
        item.worldOverride = wb && Math.hypot(op.curPos.x - workPos.x, op.curPos.z - workPos.z) <= 1.15
          ? { x: workPos.x, y: workPos.y + 0.03, z: workPos.z }
          : { x: op.curPos.x, y: op.curPos.y + 0.96, z: op.curPos.z };
        if (convNode.hasLineJigLoop) {
          const candStnJ = op.claimedBeltJigId ? idx.get(op.claimedBeltJigId) : null;
          const availJig = (candStnJ && candStnJ.location === 'flow')
            ? candStnJ
            : this._findEmptyLoopJigNear(convNode, op.placeDistM, 0.75);
          if (availJig) {
            availJig.reservedByOpId = op.part.id;
            op.claimedBeltJigId = availJig.id;
            op.state = 'STN_PLACE';
            op.timer = placeT;
          }
        } else if (this._canPlaceOnConveyor(convNode, op.placeDistM, null, true)) {
          op.state = 'STN_PLACE';
          op.timer = placeT;
        }
      } else if (op.state === 'STN_PLACE') {
        const item = idx.get(op.heldItemId);
        if (!item || !convNode) { op.state = 'IDLE'; op.heldItemId = null; continue; }
        if (!this._canPlaceOnConveyor(convNode, op.placeDistM, op.claimedBeltJigId, true)) {
          item.worldOverride = { x: op.curPos.x, y: op.curPos.y + 0.96, z: op.curPos.z };
          op.state = 'STN_WAIT_PLACE';
          continue;
        }
        op.timer -= dt;
        op.pickPlaceTimeSec += dt;
        const t = 1 - Math.max(0, op.timer / placeT);
        const start = { x: op.curPos.x, y: op.curPos.y + 0.96, z: op.curPos.z };
        const placePt = this._sampleSpline(convNode.worldPts, convNode.cum, op.placeDistM);
        item.worldOverride = {
          x: start.x + (placePt.x - start.x) * t,
          y: start.y + (placePt.y - start.y) * t + Math.sin(t * Math.PI) * 0.16,
          z: start.z + (placePt.z - start.z) * t
        };
        if (op.timer <= 0) {
          let finalDist = op.placeDistM;
          if (op.claimedBeltJigId) {
            const candBj = idx.get(op.claimedBeltJigId);
            const beltJig = (
              candBj &&
              candBj.location === 'flow' &&
              candBj.nodeId === op.targetConveyorId &&
              Math.abs(candBj.distM - op.placeDistM) <= 0.95
            ) ? candBj : null;
            if (beltJig) {
              finalDist = beltJig.distM;
              idx.setOnJig(item, true);
              item.jigType = beltJig.jigType || convNode.lineJigType || 'JIG_ASM_TRAY_01';
              item.loopGroupId = beltJig.loopGroupId || convNode.lineJigGroupId || null;
              idx.remove(beltJig.id);
            } else if (convNode.hasLineJigLoop) {
              op.claimedBeltJigId = null;
              op.state = 'STN_WAIT_PLACE';
              continue;
            }
            op.claimedBeltJigId = null;
          }
          idx.relocate(item, 'flow', op.targetConveyorId, item.benchId);
          item.distM = finalDist;
          item.worldOverride = null;
          this.pushItemOnManualConveyor(item, this.nodes.get(op.targetConveyorId));
          this._opPressNearbyStartButton(this.nodes.get(op.targetConveyorId), finalDist, item);
          op.processedIds.add(item.id);
          op.heldItemId = null;
          op.opDone = (op.opDone || 0) + 1;
          this.opCompleted += 1;
          op.state = 'IDLE';
        }
      }
    }
    this._applyOperatorVehicleSidestep(dt);
    // Tách nhẹ cặp OP đi bộ/đứng quá sát nhau trên cùng tầng để 2 OP không lồng xuyên qua nhau
    const nOps = this.operators.length;
    if (nOps >= 2) {
      const minOpDist = 0.44;
      const minOpDist2 = minOpDist * minOpDist;
      for (let i = 0; i < nOps; i++) {
        const A = this.operators[i];
        if (!A?.curPos || A._isPushingVehicle || A.isSeatedNow) continue;
        const lvA = A.currentLevelId || A.part?.levelId || 'lv-1';
        const aMoving = A.state === 'WALKING' || A.state === 'WALK_HOME';
        for (let j = i + 1; j < nOps; j++) {
          const B = this.operators[j];
          if (!B?.curPos || B._isPushingVehicle || B.isSeatedNow) continue;
          const lvB = B.currentLevelId || B.part?.levelId || 'lv-1';
          if (lvA !== lvB) continue;
          const bMoving = B.state === 'WALKING' || B.state === 'WALK_HOME';
          if (!aMoving && !bMoving) continue;
          const dx = B.curPos.x - A.curPos.x;
          const dz = B.curPos.z - A.curPos.z;
          const d2 = dx * dx + dz * dz;
          if (d2 >= minOpDist2) continue;
          const d = Math.sqrt(d2);
          let nx = 1;
          let nz = 0;
          if (d > 1e-4) {
            nx = dx / d;
            nz = dz / d;
          } else {
            const ang = (i * 1.9 + j * 3.1);
            nx = Math.cos(ang);
            nz = Math.sin(ang);
          }
          const pen = Math.min(0.10, minOpDist - d);
          const wA = aMoving && !bMoving ? 0.88 : (!aMoving && bMoving ? 0.12 : 0.5);
          const wB = 1.0 - wA;
          A.curPos.x -= nx * pen * wA;
          A.curPos.z -= nz * pen * wA;
          B.curPos.x += nx * pen * wB;
          B.curPos.z += nz * pen * wB;
        }
      }
    }
    // Chốt bảo vệ cuối mỗi bước: mọi OP (kể cả khi đang WALK_HOME, né xe hoặc tách cặp OP) không bao giờ nằm ngập trong vật cản
    for (let oi = 0; oi < this.operators.length; oi++) {
      const op = this.operators[oi];
      if (!op?.curPos || op._isPushingVehicle) continue;
      if (op._lastSafeX === op.curPos.x && op._lastSafeZ === op.curPos.z) continue;
      const lvId = op.currentLevelId || op.part?.levelId || 'lv-1';
      const safe = this._pushOutAndSlideOpFromObstacles(op.curPos.x, op.curPos.z, op.homePos.x, op.homePos.z, null, null, lvId, 0, op);
      op.curPos.x = safe.x;
      op.curPos.z = safe.z;
      op._lastSafeX = safe.x;
      op._lastSafeZ = safe.z;
    }
    } finally {
      idx.compact();
      this._stepItemsIdx = null;
    }
  }

  _isOpSidestepPointClear(wx, wz, lvId, opRef = null) {
    const humanPad = 0.28;
    const effLvId = lvId || 'lv-1';
    const lvGrid = this._spatialByLevel.get(effLvId);
    const nearBlocking = lvGrid
      ? this._querySpatialCells(lvGrid.blockingCells, wx - 0.90, wx + 0.90, wz - 0.90, wz + 0.90)
      : null;
    if (nearBlocking) {
      for (let ni = 0; ni < nearBlocking.length; ni++) {
        const nd = nearBlocking[ni];
        const hw = Math.max(0.24, (nd.part.w || 600) * 0.0005) + humanPad;
        const pts = nd.worldPts || [];
        for (let i = 0; i < pts.length - 1; i++) {
          const ax = pts[i].x, az = pts[i].z;
          const bx = pts[i + 1].x, bz = pts[i + 1].z;
          const abx = bx - ax, abz = bz - az;
          const len2 = abx * abx + abz * abz;
          const t = len2 > 1e-6 ? Math.max(0, Math.min(1, ((wx - ax) * abx + (wz - az) * abz) / len2)) : 0;
          const px = ax + abx * t, pz = az + abz * t;
          if (Math.hypot(wx - px, wz - pz) < hw) return false;
        }
      }
    } else {
      for (const nd of this.nodes.values()) {
        if (!this._isBlockingGroundFlowNode(nd, effLvId)) continue;
        const hw = Math.max(0.24, (nd.part.w || 600) * 0.0005) + humanPad;
        const pts = nd.worldPts || [];
        for (let i = 0; i < pts.length - 1; i++) {
          const ax = pts[i].x, az = pts[i].z;
          const bx = pts[i + 1].x, bz = pts[i + 1].z;
          const abx = bx - ax, abz = bz - az;
          const len2 = abx * abx + abz * abz;
          const t = len2 > 1e-6 ? Math.max(0, Math.min(1, ((wx - ax) * abx + (wz - az) * abz) / len2)) : 0;
          const px = ax + abx * t, pz = az + abz * t;
          if (Math.hypot(wx - px, wz - pz) < hw) return false;
        }
      }
    }
    const nearBenches = lvGrid
      ? this._querySpatialCells(lvGrid.benchCells, wx - 1.60, wx + 1.60, wz - 1.60, wz + 1.60)
      : null;
    const iterBenches = nearBenches || Array.from(this.workbenches.values());
    for (let bi = 0; bi < iterBenches.length; bi++) {
      const wb = iterBenches[bi];
      if (!nearBenches && (wb.part.levelId || 'lv-1') !== effLvId) continue;
      const hl = Math.max(0.30, (wb.part.l || 1200) * 0.0005) + humanPad;
      const hw = Math.max(0.25, (wb.part.w || 700) * 0.0005) + humanPad;
      const rot = degToRad(wb.part.rotDeg || 0);
      const cosR = Math.cos(rot), sinR = Math.sin(rot);
      const cx = wb.centerWorld?.x ?? (wb.part.x * 0.001);
      const cz = wb.centerWorld?.z ?? (wb.part.y * 0.001);
      const dx = wx - cx, dz = wz - cz;
      const lx = dx * cosR + dz * sinR;
      const lz = -dx * sinR + dz * cosR;
      if (Math.abs(lx) < hl && Math.abs(lz) < hw) return false;
    }
    const nearTs = lvGrid?.testStationCells
      ? this._querySpatialCells(lvGrid.testStationCells, wx - 1.60, wx + 1.60, wz - 1.60, wz + 1.60)
      : null;
    const iterTs = nearTs || Array.from(this.testStations.values());
    for (let ti = 0; ti < iterTs.length; ti++) {
      const ts = iterTs[ti];
      if (!nearTs && (ts.part.levelId || 'lv-1') !== effLvId) continue;
      const hl = Math.max(0.32, (ts.part.l || 900) * 0.0005) + humanPad;
      const hw = Math.max(0.28, (ts.part.w || 800) * 0.0005) + humanPad;
      const rot = degToRad(ts.part.rotDeg || 0);
      const cosR = Math.cos(rot), sinR = Math.sin(rot);
      const cx = ts.centerWorld?.x ?? (ts.part.x * 0.001);
      const cz = ts.centerWorld?.z ?? (ts.part.y * 0.001);
      const dx = wx - cx, dz = wz - cz;
      const lx = dx * cosR + dz * sinR;
      const lz = -dx * sinR + dz * cosR;
      if (Math.abs(lx) < hl && Math.abs(lz) < hw) return false;
    }
    const pWorld = this._getOpPedestrianWorld(effLvId);
    if (pWorld) {
      const excl = this._getOpWorldExcludeSet(opRef, true);
      if (!pWorld.isPointClear(wx, wz, 0.25, null, null, excl)) return false;
    }
    return true;
  }

  _applyOperatorVehicleSidestep(dt) {
    if (!this.agvs?.length || !this.operators?.length || dt <= 0) return;
    if (!this._activeDriveStatesSet) {
      this._activeDriveStatesSet = new Set([
        'DRIVE_TO_PICK', 'DOCK_IN_PICK', 'BACK_OUT_PICK',
        'DRIVE_TO_STEP', 'BACK_OUT_DROP', 'RETURNING_HOME', 'DRIVE_TO_WAIT_AISLE'
      ]);
      this._yieldableOpStatesSet = new Set([
        'IDLE', 'WALK_HOME', 'WALKING',
        'OUT_WAIT_CNT', 'IN_WAIT_JIG', 'STN_WAIT_PLACE', 'TEST_WAIT_PLACE', 'PACK_WAIT_PALLET'
      ]);
    }
    const activeDriveStates = this._activeDriveStatesSet;
    const yieldableOpStates = this._yieldableOpStatesSet;

    let opsByLv = null;
    for (const agv of this.agvs) {
      const vPos = agv?.curPosM || agv?.curPos;
      if (!vPos) continue;
      const isActiveVehicle = agv.mode === 'manual'
        ? (this.running && (agv.speed || 0) > 0.05)
        : activeDriveStates.has(agv.flowState);
      if (!isActiveVehicle) continue;

      if (!opsByLv) {
        opsByLv = new Map();
        for (let oi = 0; oi < this.operators.length; oi++) {
          const op = this.operators[oi];
          if (!op?.curPos || op.isSeatedNow || op._isPushingVehicle) continue;
          const olv = op.currentLevelId || op.part?.levelId || 'lv-1';
          let arr = opsByLv.get(olv);
          if (!arr) { arr = []; opsByLv.set(olv, arr); }
          arr.push(op);
        }
      }

      const agvLv = agv.currentLevelId || agv.part?.levelId || 'lv-1';
      const lvOps = opsByLv.get(agvLv);
      if (!lvOps || !lvOps.length) continue;

      const yaw = Number(agv.yawRad ?? agv.curRotY ?? 0);
      let fx = Math.sin(yaw);
      let fz = Math.cos(yaw);
      if (agv.activeRoute?.pts?.length >= 2) {
        const ahead = this._sampleSpline(
          agv.activeRoute.pts,
          agv.activeRoute.cum,
          Math.min(agv.activeRoute.total, (agv.distM || 0) + 0.30)
        );
        const wdx = ahead.x - vPos.x;
        const wdz = ahead.z - vPos.z;
        const wLen = Math.hypot(wdx, wdz);
        if (wLen > 0.05) {
          fx = wdx / wLen;
          fz = wdz / wLen;
        }
      }
      const nx = -fz;
      const nz = fx;
      const vHalfL = Math.max(0.55, Math.max(agv.part?.l || 1200, agv.part?.w || 900) * 0.0005);
      const vHalfW = Math.max(0.40, Math.min(agv.part?.l || 1200, agv.part?.w || 900) * 0.0005);
      const clearLatM = vHalfW + 0.56;

      for (let oi = 0; oi < lvOps.length; oi++) {
        const op = lvOps[oi];
        if (!yieldableOpStates.has(op.state)) continue;

        const rx = op.curPos.x - vPos.x;
        const rz = op.curPos.z - vPos.z;
        const fwdProj = rx * fx + rz * fz;
        const latProj = rx * nx + rz * nz;
        if (fwdProj < -vHalfL - 0.22 || fwdProj > vHalfL + 1.95) continue;
        if (Math.abs(latProj) >= clearLatM) continue;

        const probeD = 0.62;
        const clearPlus = this._isOpSidestepPointClear(op.curPos.x + nx * probeD, op.curPos.z + nz * probeD, agvLv, op);
        const clearMinus = this._isOpSidestepPointClear(op.curPos.x - nx * probeD, op.curPos.z - nz * probeD, agvLv, op);
        let side = latProj >= 0 ? 1 : -1;
        if (Math.abs(latProj) < 0.08) {
          const homeLat = (op.homePos.x - vPos.x) * nx + (op.homePos.z - vPos.z) * nz;
          side = homeLat >= 0 ? 1 : -1;
        }
        if (side > 0 && !clearPlus && clearMinus) side = -1;
        else if (side < 0 && !clearMinus && clearPlus) side = 1;

        const needed = Math.max(0.05, clearLatM - Math.abs(latProj) + 0.08);
        const step = Math.min(1.85 * dt, needed);
        let nextX = op.curPos.x + nx * side * step;
        let nextZ = op.curPos.z + nz * side * step;
        if (!this._isOpSidestepPointClear(nextX, nextZ, agvLv, op)) continue;
        if (op.simLineKey && this.lineIndex) {
          const clamped = this.lineIndex.clampWorldPosToLine({ x: nextX, y: op.curPos.y, z: nextZ }, op.simLineKey, agvLv, 0.06);
          nextX = clamped.x;
          nextZ = clamped.z;
        }
        op.curPos.x = nextX;
        op.curPos.z = nextZ;
        op._yieldHoldTimer = 0.72;
        if (op.state === 'WALK_HOME') {
          op.state = 'IDLE';
          op.homeWaypoints = null;
          op.homeWpIdx = 0;
          op.homeWpStall = 0;
          op.faceTarget = { x: vPos.x, y: op.curPos.y + 0.9, z: vPos.z };
        }
      }
    }
  }

  _stepRobots(dt) {
    for (const rb of this.robots) {
      if (!this._isLineActiveInSim(rb.simLineKey)) continue;
      if (!rb.targetConveyorId || !this.nodes.has(rb.targetConveyorId)) continue;
      const convNode = this.nodes.get(rb.targetConveyorId);
      const dropConv = rb.transferTarget ? this.nodes.get(rb.transferTarget.conveyorId) : null;
      const cycleT = 0.55;

      if (rb.state === 'IDLE') {
        const nextDownNode = rb.downLifterId ? this.nodes.get(rb.downLifterId) : null;
        const candidate = this.items.find(it => {
          if (it.location !== 'flow' || it.kind !== 'product' || !it.onJig || it.onBeltHoldOpId) return false;
          if (rb.processedIds.has(it.id)) return false;
          if (nextDownNode && it.nodeId === nextDownNode.part.id && it.waiting) return true;
          return it.nodeId === rb.targetConveyorId &&
            (Math.abs(it.distM - rb.pickDistM) <= 0.85 || it.distM >= convNode.lengthM - 0.35);
        });
        if (candidate) {
          const srcNode = this.nodes.get(candidate.nodeId) || convNode;
          const releaseJig = {
            id: `jig-${this._itemSeq++}`,
            kind: 'jig',
            jigType: candidate.jigType || srcNode.lineJigType || convNode.lineJigType || 'JIG_CARRIER_01',
            loopGroupId: candidate.loopGroupId || srcNode.lineJigGroupId || convNode.lineJigGroupId || null,
            location: 'flow',
            nodeId: srcNode.part.id,
            distM: candidate.distM,
            stage: 'JIG',
            simLineKey: srcNode.simLineKey || candidate.simLineKey || '',
            holdRemaining: 0,
            processedOnNode: null,
            waiting: false,
            exitingToReturn: true,
            worldOverride: null
          };
          this.items.push(releaseJig);
          candidate.onJig = false;
          candidate.jigType = null;
          candidate.loopGroupId = null;
          candidate.location = 'op';
          candidate.waiting = false;
          candidate.worldOverride = this._sampleSpline(srcNode.worldPts, srcNode.cum, candidate.distM);
          rb.pickOriginNodeId = srcNode.part.id;
          rb.pickOriginDistM = candidate.distM;
          rb.heldItemId = candidate.id;
          rb.state = 'TRANSFER';
          rb.timer = cycleT;
        }
      } else if (rb.state === 'TRANSFER') {
        const item = this.items.find(it => it.id === rb.heldItemId);
        if (!item) { rb.state = 'IDLE'; rb.heldItemId = null; continue; }
        rb.timer = Math.max(0, rb.timer - dt);
        const t = 1 - rb.timer / cycleT;
        const origNode = (rb.pickOriginNodeId && this.nodes.get(rb.pickOriginNodeId)) || convNode;
        const pickPt = this._sampleSpline(origNode.worldPts, origNode.cum, rb.pickOriginDistM ?? rb.pickDistM);
        const dropPt = dropConv
          ? this._sampleSpline(dropConv.worldPts, dropConv.cum, rb.transferTarget.dropDistM)
          : { x: rb.centerWorld.x + 1.2, y: 0.80, z: rb.centerWorld.z };
        item.worldOverride = {
          x: pickPt.x + (dropPt.x - pickPt.x) * t,
          y: pickPt.y + (dropPt.y - pickPt.y) * t + Math.sin(t * Math.PI) * 0.35,
          z: pickPt.z + (dropPt.z - pickPt.z) * t
        };
        if (rb.timer <= 0) {
          if (dropConv) {
            let finalDropD = rb.transferTarget.dropDistM;
            let canRelease = false;
            if (dropConv.hasLineJigLoop) {
              const jig2 = this._findEmptyLoopJigNear(dropConv, finalDropD, 0.95);
              if (jig2) {
                finalDropD = jig2.distM;
                item.onJig = true;
                item.jigType = jig2.jigType || dropConv.lineJigType || 'JIG_ASM_TRAY_01';
                item.loopGroupId = jig2.loopGroupId || dropConv.lineJigGroupId || null;
                this.items = this.items.filter(x => x.id !== jig2.id);
                canRelease = true;
              }
            } else if (this._canPlaceOnConveyor(dropConv, finalDropD)) {
              canRelease = true;
            }
            if (canRelease) {
              item.location = 'flow';
              item.nodeId = dropConv.part.id;
              item.distM = finalDropD;
              item.processedOnNode = null;
              item.worldOverride = null;
              this._opPressNearbyStartButton(dropConv, finalDropD, item);
              rb.processedIds.add(item.id);
              rb.opDone = (rb.opDone || 0) + 1;
              this.opCompleted += 1;
              rb.heldItemId = null;
              rb.state = 'IDLE';
            }
          } else {
            // Terminal Robot Down-Lifter without a downstream conveyor: complete/unload item cleanly instead of hanging in TRANSFER
            this.items = this.items.filter(x => x.id !== item.id);
            if (normalizeLabelKey(item.stage) !== 'NG') {
              this.completed += 1;
              this._bumpLineStat(rb.simLineKey || item.simLineKey, 'outputTotal', 1);
            }
            rb.processedIds.add(item.id);
            rb.opDone = (rb.opDone || 0) + 1;
            this.opCompleted += 1;
            rb.heldItemId = null;
            rb.state = 'IDLE';
          }
        }
      }
    }
  }

  _animateVehicles(dt, skipVisuals = false) {
    // Luôn cập nhật tốc độ trực tiếp từ Part (cho phép chỉnh m/s live ngay khi mô phỏng đang chạy!)
    for (const agv of this.agvs) {
      agv.speed = Math.max(0.15, Number(agv.part.vehSpeedM_s ?? agv.speed ?? 1.2));
      agv.loadTimeSec = Math.max(0.4, Number(agv.part.vehLoadSec ?? agv.loadTimeSec ?? 2.5));
    }

    const noneSelected = this.activeLineKeys instanceof Set && this.activeLineKeys.size === 0;
    const isLineFilterRestricted = this.activeLineKeys instanceof Set;
    const lineAgvs = noneSelected
      ? []
      : this.agvs.filter(a => {
          const lk = normalizeLabelKey(a.simLineKey || '');
          // Nếu xe nằm trong 1 vùng chuyền cụ thể, chỉ chạy khi chuyền đó đang được bật!
          if (lk) return this._isLineActiveInSim(lk);
          // Xe hoạt động ở lối đi liên chuyền (aisle): được phép chạy (trừ khi người dùng bỏ tích toàn bộ chuyền)
          return true;
        });

    // Xe đẩy tay thủ công (VEH_FLAT_DOLLY_01 — requiresOperator) BẮT BUỘC phải link 1:1 với OP đẩy (hỗ trợ cả OP đứng ngoài lối đi liên chuyền!)
    for (let oi = 0; oi < this.operators.length; oi++) {
      this.operators[oi]._isPushingVehicle = false;
    }
    const claimedPusherOpIds = new Set();
    const activeAgvs = [];
    for (const a of lineAgvs) {
      if (a.requiresOperator) {
        const pushOp = a.part.linkedOpId ? this.operators.find(o => o.part.id === a.part.linkedOpId) : null;
        if (!pushOp) {
          a.pusherOpId = null;
          a.statusText = 'Chờ gán OP đẩy';
          continue;
        }
        const opLk = normalizeLabelKey(pushOp.simLineKey || '');
        if (opLk && !this._isLineActiveInSim(opLk)) {
          a.pusherOpId = null;
          a.statusText = 'OP ngoài vùng chạy';
          continue;
        }
        if (claimedPusherOpIds.has(pushOp.part.id)) {
          a.pusherOpId = null;
          a.statusText = 'OP đang đẩy xe khác';
          continue;
        }
        claimedPusherOpIds.add(pushOp.part.id);
        a.pusherOpId = pushOp.part.id;
        pushOp._isPushingVehicle = true;
        pushOp.currentLevelId = a.currentLevelId || pushOp.part?.levelId || 'lv-1';
      } else {
        a.pusherOpId = null;
      }
      activeAgvs.push(a);
    }

    if (!this._activeCntScratch) this._activeCntScratch = new Map();
    const activeContainers = this._activeCntScratch;
    activeContainers.clear();
    for (const [cid, c] of this.containers.entries()) {
      if (c.carriedByAgvId || c.movedAway || c.parentContainerId) {
        activeContainers.set(cid, c);
        continue;
      }
      const lk = normalizeLabelKey(c.simLineKey || '');
      if (!lk) continue; // CHỈ thùng/pallet nằm trong vùng vạch 5S mới tham gia mô phỏng!
      if (isLineFilterRestricted && !this.activeLineKeys.has(lk)) continue;
      activeContainers.set(cid, c);
    }

    const safetyPedestrians = this.crowdFlow?.agents?.length
      ? [...this.operators, ...this.crowdFlow.getVehicleSafetyPedestrians()]
      : this.operators;

    this.vehicleFlow.step(
      dt,
      this.simTime,
      this.store.factory,
      activeAgvs,
      activeContainers,
      (pts) => this._computePathLengths(pts),
      (pts, cum, d) => this._sampleSpline(pts, cum, d),
      safetyPedestrians,
      this.containers
    );

    if (this.crowdFlow?.agents?.length) {
      this.crowdFlow.tick(dt, this.simTime, this.operators, this.agvs, skipVisuals);
    }
    if (!skipVisuals) {
      this._stepChuteTrashDrops(dt, true);
    }

    // Đồng bộ tọa độ vật lý cho OP đẩy xe & Pallet/thùng được nâng đặt (chạy kể cả khi headless Fast-Forward & đi thang máy xuyên tầng!)
    for (const agv of activeAgvs) {
      if (!agv.requiresOperator || !agv.pusherOpId) continue;
      const pushOp = this.operators.find(o => o.part.id === agv.pusherOpId);
      if (!pushOp) continue;
      const pLv = agv.currentLevelId || pushOp.part?.levelId || 'lv-1';
      pushOp.currentLevelId = pLv;
      const isMoving = agv.flowState !== 'IDLE' || (agv.mode === 'manual' && agv.manualRoute);
      if (isMoving && agv.curPosM) {
        const fwdX = Math.sin(agv.yawRad);
        const fwdZ = Math.cos(agv.yawRad);
        const rawPx = agv.curPosM.x - fwdX * 0.72;
        const rawPz = agv.curPosM.z - fwdZ * 0.72;
        const inElevator = typeof agv.flowState === 'string' && (agv.flowState === 'ELEV_BOARD' || agv.flowState === 'ELEV_RIDE' || agv.flowState === 'ELEV_ALIGHT');
        const safeP = inElevator
          ? { x: rawPx, z: rawPz }
          : this._pushOutAndSlideOpFromObstacles(rawPx, rawPz, pushOp.curPos.x, pushOp.curPos.z, null, null, pLv, 0, pushOp);
        pushOp.curPos.x = safeP.x;
        pushOp.curPos.y = agv.curPosM.y;
        pushOp.curPos.z = safeP.z;
        pushOp.faceTarget = { x: agv.curPosM.x + fwdX * 0.8, y: pushOp.curPos.y, z: agv.curPosM.z + fwdZ * 0.8 };
        if (!skipVisuals) {
          this.scene3d?.reparentPartGroupToLevel?.(pushOp.part.id, pLv, pushOp.curPos.x * 1000, pushOp.curPos.z * 1000);
        }
      }
    }

    for (const agv of this.agvs) {
      if (agv.carryingCargo?.isPhysicalPallet) {
        const cargo = agv.carryingCargo;
        const rootCnt = this.containers.get(cargo.rootContainerId);
        if (rootCnt) {
          const fwdX = Math.sin(agv.yawRad);
          const fwdZ = Math.cos(agv.yawRad);
          const fDist = cargo.forkDistM || 0;
          const baseLiftY = cargo.deckBaseY ?? agv.curPosM.y;
          const deckX = agv.curPosM.x + fwdX * fDist;
          const deckY = baseLiftY + (agv.liftAction || 0);
          const deckZ = agv.curPosM.z + fwdZ * fDist;
          const palletRotY = agv.yawRad + (cargo.liftYawOffset || 0);
          rootCnt.curWorldPosM = { x: deckX, y: deckY, z: deckZ };
          rootCnt.curRotY = palletRotY;
          const cosP = Math.cos(palletRotY);
          const sinP = Math.sin(palletRotY);
          for (const ch of cargo.carriedChildren || []) {
            const cNode = this.containers.get(ch.id);
            if (cNode) {
              cNode.curWorldPosM = {
                x: deckX + (ch.relX * cosP + ch.relZ * sinP),
                y: deckY + ch.relY,
                z: deckZ + (-ch.relX * sinP + ch.relZ * cosP)
              };
              cNode.curRotY = palletRotY + ch.relRotY;
            }
          }
        }
      }
      if (agv.pendingPlacedCargo) {
        const pc = agv.pendingPlacedCargo;
        if (skipVisuals) agv.pendingPlacedCargo = null;
        const rCnt = this.containers.get(pc.rootContainerId);
        if (rCnt) {
          rCnt.curWorldPosM = { ...pc.dropPosM };
          rCnt.curRotY = pc.dropRotY;
        }
        const cosD = Math.cos(pc.dropRotY);
        const sinD = Math.sin(pc.dropRotY);
        for (const ch of pc.carriedChildren || []) {
          const cNode = this.containers.get(ch.id);
          if (cNode) {
            cNode.curWorldPosM = {
              x: pc.dropPosM.x + (ch.relX * cosD + ch.relZ * sinD),
              y: pc.dropPosM.y + ch.relY,
              z: pc.dropPosM.z + (-ch.relX * sinD + ch.relZ * cosD)
            };
            cNode.curRotY = pc.dropRotY + ch.relRotY;
          }
        }
      }
      if (agv.pendingRestoreStationPallet) {
        const rs = agv.pendingRestoreStationPallet;
        if (Array.isArray(rs.restoredCartons)) {
          for (const rc of rs.restoredCartons) {
            if (!rc?.cid || !rc?.outOpId) continue;
            const ownerOp = this.operators.find(o => o.part.id === rc.outOpId);
            if (ownerOp) {
              if (!Array.isArray(ownerOp.outputContainerIds)) ownerOp.outputContainerIds = [];
              if (!ownerOp.outputContainerIds.includes(rc.cid)) {
                ownerOp.outputContainerIds.push(rc.cid);
              }
            }
          }
        }
        if (skipVisuals) agv.pendingRestoreStationPallet = null;
      }
    }

    if (!skipVisuals) {
      this._syncVehicleVisuals();
    }
  }

  _syncVehicleVisuals() {
    const pGroups = this.scene3d.partGroups;
    const THREE = this.scene3d.THREE;
    const dynRoutes = [];
    for (const agv of this.agvs) {
      const pushOp = (agv.requiresOperator && agv.pusherOpId)
        ? this.operators.find(o => o.part.id === agv.pusherOpId)
        : null;
      if (pushOp) {
        const opEntry = pGroups?.get(pushOp.part.id) || null;
        if (opEntry?.group) {
          opEntry.group.position.set(pushOp.curPos.x, pushOp.curPos.y, pushOp.curPos.z);
          opEntry.group.rotation.y = agv.yawRad;
        }
      }
      const agvLvId = agv.currentLevelId || agv.part.levelId || 'lv-1';
      const agvXMm = (agv.curPosM?.x ?? 0) * 1000;
      const agvYMm = (agv.curPosM?.z ?? 0) * 1000;
      this.scene3d.reparentPartGroupToLevel?.(agv.part.id, agvLvId, agvXMm, agvYMm);
      if (agv.requiresOperator && agv.pusherOpId) {
        const pxMm = pushOp ? pushOp.curPos.x * 1000 : agvXMm;
        const pyMm = pushOp ? pushOp.curPos.z * 1000 : agvYMm;
        this.scene3d.reparentPartGroupToLevel?.(agv.pusherOpId, agvLvId, pxMm, pyMm);
      }
      if (!this.store.floorPickerOpen && agv.mode !== 'manual' && agv.activeRoute?.pts?.length >= 2) {
        const ptMode = this.store.getSpatialPointDisplayMode
          ? this.store.getSpatialPointDisplayMode(agvLvId, agvXMm, agvYMm)
          : (this._isLevelShownInView(agvLvId) ? 'full' : 'hidden');
        if (ptMode === 'full') {
          const lvElev = this.store.getLevelElevationMm ? this.store.getLevelElevationMm(agvLvId) : 0;
          dynRoutes.push({
            levelId: agvLvId,
            ptsMm: agv.activeRoute.pts.map(pt => ({ x: pt.x * 1000, y: pt.z * 1000 })),
            elevMm: lvElev,
            carrying: Boolean(agv.carryingCargo)
          });
        }
      }

      const entry = pGroups?.get(agv.part.id);
      if (entry) {
        entry.group.position.set(agv.curPosM.x, agv.curPosM.y, agv.curPosM.z);
        entry.group.rotation.y = agv.frontAxis === '+X' ? (agv.yawRad - Math.PI * 0.5) : agv.yawRad;

        const mNodes = entry.movableNodes || {};
        const forks = mNodes.fork_carriage;
        if (forks) {
          const base = forks.userData._basePos || { x: 0, y: forks.position.y, z: 0 };
          const aid = String(agv.part.assetId || '');
          const isDeckBot = aid.startsWith('VEH_AMR_') || aid.includes('UNDERRIDE');
          forks.position.y = base.y + (isDeckBot ? 0.005 : 0.02) + (agv.liftAction || 0);
        }

        // Chuyển động khớp chân bước đi & tay bơm kích thủy lực cho OP Đa năng kéo xe nâng tay (OPR_MULTI_LOGISTICS_01)
        if (mNodes.op_leg_left || mNodes.op_leg_right) {
          const isPumping = this.running && (agv.flowState === 'LOADING' || agv.flowState === 'STEP_ACTION');
          if (this.running && agv.isMovingNow) {
            const stride = Math.sin(this.simTime * 8.8 + (agv.part.x || 0) * 0.002) * 0.38;
            const armCushion = Math.cos(this.simTime * 8.8 + (agv.part.x || 0) * 0.002) * 0.045;
            if (mNodes.op_leg_left) mNodes.op_leg_left.rotation.x = stride;
            if (mNodes.op_leg_right) mNodes.op_leg_right.rotation.x = -stride;
            if (mNodes.op_arm_left) mNodes.op_arm_left.rotation.x = armCushion;
            if (mNodes.op_arm_right) mNodes.op_arm_right.rotation.x = -armCushion;
          } else if (isPumping) {
            const pump = -0.12 + Math.sin(this.simTime * 10.5) * 0.11;
            if (mNodes.op_leg_left) mNodes.op_leg_left.rotation.x = 0;
            if (mNodes.op_leg_right) mNodes.op_leg_right.rotation.x = 0;
            if (mNodes.op_arm_left) mNodes.op_arm_left.rotation.x = pump;
            if (mNodes.op_arm_right) mNodes.op_arm_right.rotation.x = pump;
          } else {
            if (mNodes.op_leg_left) mNodes.op_leg_left.rotation.x = 0;
            if (mNodes.op_leg_right) mNodes.op_leg_right.rotation.x = 0;
            if (mNodes.op_arm_left) mNodes.op_arm_left.rotation.x = 0;
            if (mNodes.op_arm_right) mNodes.op_arm_right.rotation.x = 0;
          }
        }
      }

      if (agv.pendingPlacedCargo) agv.pendingPlacedCargo = null;

      // Khi xe đặt hẳn cả cụm Pallet + thùng con sang điểm tập kết 5S (clone lưới 3D thật tại đích, giới hạn tối đa 64 cụm!)
      const pendingClones = (Array.isArray(agv.pendingDeliveredClones) && agv.pendingDeliveredClones.length)
        ? agv.pendingDeliveredClones.splice(0, agv.pendingDeliveredClones.length)
        : (agv.pendingDeliveredClone ? [agv.pendingDeliveredClone] : []);
      agv.pendingDeliveredClone = null;
      if (pendingClones.length && THREE && this.scene3d.simGroup?.parent && pGroups) {
        const sanitizeDeliveredClone = (rootClone) => {
          const dropNodes = [];
          rootClone.traverse(o => {
            if (o.userData) o.userData.partId = null;
            if (o.userData?.isOpLinkBadge || o.userData?.isFlowBadge || o.isLineSegments) {
              dropNodes.push(o);
            }
          });
          for (const dn of dropNodes) dn.parent?.remove?.(dn);
        };
        for (let dci = 0; dci < pendingClones.length; dci++) {
          const dc = pendingClones[dci];
          const rootGrp = pGroups.get(dc.rootContainerId)?.group;
          if (!rootGrp?.clone) continue;
          if (!this.deliveredGroup) {
            this.deliveredGroup = new THREE.Group();
            this.deliveredGroup.name = 'simDeliveredPallets';
            this.scene3d.simGroup.parent.add(this.deliveredGroup);
          }
          while (this.deliveredGroup.children.length >= 64) {
            const oldest = this.deliveredGroup.children[0];
            this.deliveredGroup.remove(oldest);
            this._disposeDeliveredObject(oldest);
          }
          const cloneLvId = dc.levelId || agv.currentLevelId || agv.part?.levelId || 'lv-1';
          const spOff = this.store.getSpatialPointExplodeOffsetMm
            ? this.store.getSpatialPointExplodeOffsetMm(cloneLvId, dc.dropPosM.x * 1000, dc.dropPosM.z * 1000)
            : { dx: 0, dy: this.store.getLevelExplodeOffsetMm?.(cloneLvId) || 0, dz: 0, workshopId: null };
          const ptMode = this.store.getSpatialPointDisplayMode
            ? this.store.getSpatialPointDisplayMode(cloneLvId, dc.dropPosM.x * 1000, dc.dropPosM.z * 1000)
            : (this._isLevelShownInView(cloneLvId) ? 'full' : 'hidden');
          const cloneVis = this.store?.floorPickerOpen ? (ptMode !== 'hidden') : (ptMode === 'full');

          const cluster = new THREE.Group();
          cluster.userData = {
            levelId: cloneLvId,
            workshopId: spOff.workshopId || null,
            baseRealX: dc.dropPosM.x,
            baseRealY: dc.dropPosM.y,
            baseRealZ: dc.dropPosM.z
          };
          cluster.position.set(dc.dropPosM.x + spOff.dx * 0.001, dc.dropPosM.y + spOff.dy * 0.001, dc.dropPosM.z + spOff.dz * 0.001);
          cluster.visible = cloneVis;

          const clonedRoot = rootGrp.clone();
          clonedRoot.position.set(0, 0, 0);
          clonedRoot.rotation.y = dc.dropRotY;
          sanitizeDeliveredClone(clonedRoot);
          cluster.add(clonedRoot);

          const cosD = Math.cos(dc.dropRotY);
          const sinD = Math.sin(dc.dropRotY);
          for (const ch of dc.carriedChildren || []) {
            const cGrp = pGroups.get(ch.id)?.group;
            if (!cGrp?.clone) continue;
            const clonedCh = cGrp.clone();
            const rx = ch.relX * cosD + ch.relZ * sinD;
            const rz = -ch.relX * sinD + ch.relZ * cosD;
            clonedCh.position.set(rx, ch.relY, rz);
            clonedCh.rotation.y = dc.dropRotY + ch.relRotY;
            sanitizeDeliveredClone(clonedCh);
            cluster.add(clonedCh);
          }
          this.deliveredGroup.add(cluster);
        }
      }

      if (agv.pendingRestoreStationPallet) {
        agv.pendingRestoreStationPallet = null;
      }
    }
    // Sync all live container meshes to their authoritative curWorldPosM & currentLevelId (covers cross-floor elevator deliveries & Fast-Forward!)
    if (pGroups) {
      for (const [cid, cnt] of this.containers.entries()) {
        if (!cnt.curWorldPosM) continue;
        if (cnt.currentLevelId) {
          this.scene3d.reparentPartGroupToLevel?.(cid, cnt.currentLevelId, cnt.curWorldPosM.x * 1000, cnt.curWorldPosM.z * 1000);
        }
        const grp = pGroups.get(cid)?.group;
        if (!grp) continue;
        grp.position.set(cnt.curWorldPosM.x, cnt.curWorldPosM.y, cnt.curWorldPosM.z);
        if (cnt.curRotY !== undefined) grp.rotation.y = cnt.curRotY;
      }
    }
    this.scene3d.setDynamicVehicleRoutes?.(dynRoutes);
  }

  _animateMovableNodes(dt) {
    const pGroups = this.scene3d.partGroups;
    if (!pGroups) return;

    if (!this._stoppedRailKeysScratch) this._stoppedRailKeysScratch = new Set();
    if (!this._inlineBusyNodesScratch) this._inlineBusyNodesScratch = new Set();
    const stoppedRailKeys = this._stoppedRailKeysScratch;
    const inlineBusyNodes = this._inlineBusyNodesScratch;
    stoppedRailKeys.clear();
    inlineBusyNodes.clear();
    for (let i = 0; i < this.items.length; i++) {
      const it = this.items[i];
      if (it.location !== 'flow' || !it.nodeId) continue;
      if (it.stoppedByRailId) stoppedRailKeys.add(`${it.nodeId}\0${it.stoppedByRailId}`);
      if (it.holdRemaining > 0) inlineBusyNodes.add(it.nodeId);
    }

    // Wave 45B: chỉ duyệt các thiết bị thực sự có movableNodes hoặc là thang hàng (bỏ qua ~300+ kết cấu tĩnh mỗi khung hình)
    const pGroupSize = pGroups.size;
    if (!this._animPartEntries || this._animPartGroupsRef !== pGroups || this._animPartGroupsSize !== pGroupSize) {
      const list = [];
      for (const [partId, entry] of pGroups.entries()) {
        const mNodes = entry?.movableNodes;
        const hasMov = Boolean(
          mNodes && (
            mNodes.roller_group || mNodes.belt_pitch_marks || mNodes.end_sensor_led ||
            (Array.isArray(mNodes.andonNodes) && mNodes.andonNodes.length) ||
            mNodes.stopper_pin || mNodes.lifter_platform || mNodes.door_panel ||
            mNodes.lid_pivot || mNodes.press_head || mNodes.door_left || mNodes.door_right || mNodes.status_led ||
            (Array.isArray(mNodes.pthCoolingFans) && mNodes.pthCoolingFans.length) ||
            mNodes.lane_y1 || mNodes.lane_y2 || mNodes.lane_y_center || mNodes.gantry_x_head ||
            this.nodes.get(partId)?._cachedRailDevices?.length ||
            this.vehicleFlow?.elevators?.has(partId)
          )
        );
        if (hasMov) list.push([partId, entry]);
      }
      this._animPartEntries = list;
      this._animPartGroupsRef = pGroups;
      this._animPartGroupsSize = pGroupSize;
    }

    const levelVisCache = this._animLevelVisCache || (this._animLevelVisCache = new Map());
    levelVisCache.clear();
    const isLvVisible = (lvId) => {
      if (dt <= 0) return true;
      let v = levelVisCache.get(lvId);
      if (v === undefined) {
        v = this._isLevelShownInView(lvId);
        levelVisCache.set(lvId, v);
      }
      return v;
    };

    const animEntries = this._animPartEntries;
    for (let ai = 0; ai < animEntries.length; ai++) {
      const partId = animEntries[ai][0];
      const entry = animEntries[ai][1];
      const mNodes = entry.movableNodes || {};
      const sNode = this.nodes.get(partId);
      const pLvId = entry.part?.levelId || 'lv-1';
      const levelVisible = isLvVisible(pLvId);

      // 1. Roller rotation (ONLY around local axle pivot!) + Belt Pitch Marks scrolling + End Sensor LED
      // QUY TẮC BẮT BUỘC: Băng tải nằm ngoài vạch vàng 5S hoặc thuộc chuyền đang bỏ tích chọn TUYỆT ĐỐI KHÔNG QUAY / KHÔNG CUỘN!
      const beltLineActive = Boolean(sNode && this._isLineActiveInSim(sNode.simLineKey));
      const stoppedBelt = !beltLineActive || Boolean(sNode?.beltStopped || sNode?.sensorTriggered || sNode?.jigBeltPaused);
      if (mNodes.roller_group && mNodes.roller_group.userData?.localAxlePivot && levelVisible) {
        const speedMul = this.running && !stoppedBelt ? (this._getLiveSpeed(sNode) * 8.5) : 0;
        mNodes.roller_group.rotation.z -= dt * speedMul;
      }
      if (mNodes.belt_pitch_marks && sNode) {
        const liveSpd = this._getLiveSpeed(sNode);
        if (this.running && !stoppedBelt && dt > 0) {
          sNode.beltScrollM = (sNode.beltScrollM || 0) + liveSpd * dt;
        }
        if (levelVisible) {
          const pitchM = mNodes.belt_pitch_marks.userData?.pitchM || this._getLivePitch(sNode).pitchM;
          const halfSpan = mNodes.belt_pitch_marks.userData?.halfSpan ?? Math.max(0.1, sNode.lengthM * 0.5 - 0.05);
          // Làm mờ tự động theo tốc độ hiển thị (speed-adaptive anti-strobe): chạy nhanh không gây rối mắt bởi nét chia ô!
          const visualSpd = this.running && !stoppedBelt ? liveSpd * Math.max(1, Number(this.speedMul || this.speed || 1)) : 0;
          const markMat = mNodes.belt_pitch_marks.userData?.markMat;
          if (markMat && typeof markMat.opacity === 'number') {
            const baseOp = 0.24;
            const targetOp = visualSpd <= 0.22
              ? baseOp
              : Math.max(0.05, baseOp * (1 - Math.min(1, (visualSpd - 0.22) / 0.65) * 0.82));
            markMat.opacity = targetOp;
          }
          const phase = ((sNode.beltScrollM % pitchM) + pitchM) % pitchM;
          const marks = mNodes.belt_pitch_marks.children;
          if (marks.length === 1 && (marks[0].userData?.isMergedPitchMarks || mNodes.belt_pitch_marks.userData?.isMergedPitchMarks)) {
            const maxSlide = mNodes.belt_pitch_marks.userData?.maxSlideHalfM ?? (pitchM * 0.5);
            marks[0].position.x = Math.max(-maxSlide, Math.min(maxSlide, phase - pitchM * 0.5));
            marks[0].visible = true;
          } else {
            for (let i = 0; i < marks.length; i++) {
              const mx = -halfSpan + phase + (i - 1) * pitchM;
              marks[i].position.x = mx;
              marks[i].visible = mx >= -halfSpan && mx <= halfSpan;
            }
          }
        }
      }
      if (mNodes.end_sensor_led?.material && levelVisible) {
        const activeOn = sNode ? this._isEndSensorActive(sNode) : true;
        const trig = Boolean(sNode?.sensorTriggered);
        mNodes.end_sensor_led.visible = activeOn;
        if (mNodes.end_sensor_beam) mNodes.end_sensor_beam.visible = activeOn;
        const colHex = trig ? 0xef4444 : 0x22c55e;
        if (mNodes.end_sensor_led.userData._lastLedHex !== colHex) {
          mNodes.end_sensor_led.userData._lastLedHex = colHex;
          mNodes.end_sensor_led.material.color.setHex(colHex);
          mNodes.end_sensor_led.material.emissive.setHex(trig ? 0xb91c1c : 0x16a34a);
        }
      }

      // 1a. Tháp đèn Andon 3 tầng sống (Xanh = Đang chạy · Vàng nhấp nháy = Dừng/Chờ cảm biến · Đỏ = Báo lỗi MTTR)
      if (levelVisible && Array.isArray(mNodes.andonNodes) && mNodes.andonNodes.length) {
        const pulse = 0.65 + 0.35 * Math.sin(this.simTime * 6.5);
        const tsDown = Boolean(this.testStations.get(partId)?.isDown);
        const isFaultDown = Boolean(sNode?.isDown || tsDown);
        const stateMode = isFaultDown
          ? 'red'
          : (!this.running || !beltLineActive
              ? 'idle'
              : (stoppedBelt ? 'amber' : 'green'));
        for (const nd of mNodes.andonNodes) {
          if (nd.name === 'andon_green' && nd.material) {
            nd.material.emissiveIntensity = stateMode === 'green' ? 1.85 : (stateMode === 'idle' ? 0.52 : 0.12);
          } else if (nd.name === 'andon_amber' && nd.material) {
            nd.material.emissiveIntensity = stateMode === 'amber' ? (1.15 + 0.9 * pulse) : 0.12;
          } else if (nd.name === 'andon_red' && nd.material) {
            nd.material.emissiveIntensity = stateMode === 'red' ? (1.4 + 0.9 * pulse) : 0.14;
          } else if (nd.name === 'andon_halo' && nd.material) {
            const haloHex = stateMode === 'amber' ? 0xf59e0b : (stateMode === 'red' ? 0xef4444 : 0x22c55e);
            if (nd.userData._lastHaloHex !== haloHex) {
              nd.userData._lastHaloHex = haloHex;
              nd.material.color.setHex(haloHex);
            }
            nd.material.opacity = stateMode === 'green'
              ? 0.44
              : (stateMode === 'amber'
                  ? (0.30 + 0.34 * pulse)
                  : (stateMode === 'red' ? (0.45 + 0.35 * pulse) : 0.16));
          }
        }
      }

      // 1b. Sliding Rail Devices LED feedback (Nút START & Cảm biến trượt dọc ray)
      const railDevs = (levelVisible && sNode) ? (sNode._cachedRailDevices || []) : [];
      if (railDevs.length) {
        for (let di = 0; di < railDevs.length; di++) {
          const dev = railDevs[di];
          const led = mNodes[`rail_dev_led_${dev.id}`];
          if (!led?.material) continue;
          const lastPressT = sNode.railState?.pressedAtByDevId?.get(dev.id);
          const recentlyPulsed = Number.isFinite(lastPressT) && (this.simTime - lastPressT) <= 0.85;
          if (dev.kind === 'start_button') {
            const waitingBelt = dev.scope === 'belt' && Boolean(sNode.waitingForStartButton);
            const holdingJig = dev.scope === 'jig' && stoppedRailKeys.has(`${partId}\0${dev.id}`);
            const colHex = recentlyPulsed ? 0x4ade80 : (waitingBelt || holdingJig ? 0xf59e0b : 0x22c55e);
            const emiHex = recentlyPulsed ? 0x22c55e : (waitingBelt || holdingJig ? 0xb45309 : 0x15803d);
            if (led.userData._lastColHex !== colHex) {
              led.userData._lastColHex = colHex;
              led.material.color.setHex(colHex);
              led.material.emissive.setHex(emiHex);
            }
            if ('emissiveIntensity' in led.material) {
              led.material.emissiveIntensity = recentlyPulsed ? 1.15 : (waitingBelt || holdingJig ? 0.85 : 0.4);
            }
          } else if (dev.kind === 'stop_sensor') {
            const triggered = stoppedRailKeys.has(`${partId}\0${dev.id}`);
            const colHex = triggered ? 0xef4444 : 0xf97316;
            if (led.userData._lastColHex !== colHex) {
              led.userData._lastColHex = colHex;
              led.material.color.setHex(colHex);
              led.material.emissive.setHex(triggered ? 0xb91c1c : 0x7c2d12);
            }
          } else {
            const colHex = recentlyPulsed ? 0x38bdf8 : 0x0284c7;
            if (led.userData._lastColHex !== colHex) {
              led.userData._lastColHex = colHex;
              led.material.color.setHex(colHex);
              led.material.emissive.setHex(recentlyPulsed ? 0x0ea5e9 : 0x0369a1);
            }
          }
        }
      }

      // 2. Stopper pin lift
      if (mNodes.stopper_pin && levelVisible) {
        const engaged = Boolean(this.stopperStates.get(partId));
        const base = mNodes.stopper_pin.userData._basePos || { x: 0, y: mNodes.stopper_pin.position.y, z: 0 };
        mNodes.stopper_pin.position.y = base.y + (engaged ? 0.09 : -0.02);
      }

      // 3. Lifter platform (STRICTLY bounded in [-0.55, 0.0] => 0.25m..0.80m!)
      if (mNodes.lifter_platform && sNode?.lifterState && levelVisible) {
        const base = mNodes.lifter_platform.userData._basePos || { x: 0, y: mNodes.lifter_platform.position.y, z: 0 };
        mNodes.lifter_platform.position.y = base.y + sNode.lifterState.offsetY;
      }

      // 3b. Multi-Floor Freight Elevator Cabin & Vertical Safety Gates (FAC_FREIGHT_ELEVATOR_01)
      const elev = this.vehicleFlow?.elevators?.get(partId);
      if (elev) {
        this._applyElevatorPoseToNodes(elev, mNodes);
      }

      // 4. Test machine door opens/closes when processing (inline OR autonomous TEST_MACHINE cycle)
      if (mNodes.door_panel && levelVisible) {
        const inlineBusy = inlineBusyNodes.has(partId);
        const tsEntry = this.testStations.get(partId);
        const testBusy = Boolean(tsEntry && (tsEntry.state === 'TESTING' || tsEntry.state === 'LOADING'));
        const base = mNodes.door_panel.userData._basePos || { x: 0, y: mNodes.door_panel.position.y, z: 0 };
        mNodes.door_panel.position.y = base.y + (inlineBusy || testBusy ? -0.18 : 0.18);
      }

      // 4a. Wave 40 Lightweight 1-2 Joint Animations (Clamshell Lid, Press Head, Walk-In Burn-In Double Doors, Status LED)
      if (levelVisible && (mNodes.lid_pivot || mNodes.press_head || mNodes.door_left || mNodes.door_right || mNodes.status_led)) {
        const inlineBusy = inlineBusyNodes.has(partId);
        const tsEntry = this.testStations.get(partId);
        const isTesting = Boolean(inlineBusy || (tsEntry && tsEntry.state === 'TESTING'));
        const isLoading = Boolean(tsEntry && (tsEntry.state === 'LOADING' || tsEntry.state === 'DONE_WAIT_UNLOAD' || tsEntry.state === 'RESERVED_UNLOAD'));
        const lerpK = dt > 0 ? Math.min(1, dt * 8.5) : 1;

        if (mNodes.lid_pivot) {
          const baseR = mNodes.lid_pivot.userData._baseRot || { x: 0, y: 0, z: 0 };
          const tgtX = isTesting ? baseR.x : baseR.x - 0.92;
          mNodes.lid_pivot.rotation.x += (tgtX - mNodes.lid_pivot.rotation.x) * lerpK;
        }
        if (mNodes.press_head) {
          const baseP = mNodes.press_head.userData._basePos || { x: mNodes.press_head.position.x, y: mNodes.press_head.position.y, z: mNodes.press_head.position.z };
          const tgtY = isTesting ? baseP.y - 0.105 : baseP.y;
          mNodes.press_head.position.y += (tgtY - mNodes.press_head.position.y) * lerpK;
        }
        if (mNodes.door_left) {
          const baseR = mNodes.door_left.userData._baseRot || { x: 0, y: 0, z: 0 };
          const tgtY = isLoading ? baseR.y - 0.95 : baseR.y;
          mNodes.door_left.rotation.y += (tgtY - mNodes.door_left.rotation.y) * lerpK;
        }
        if (mNodes.door_right) {
          const baseR = mNodes.door_right.userData._baseRot || { x: 0, y: 0, z: 0 };
          const tgtY = isLoading ? baseR.y + 0.95 : baseR.y;
          mNodes.door_right.rotation.y += (tgtY - mNodes.door_right.rotation.y) * lerpK;
        }
        if (mNodes.status_led && mNodes.status_led.material && !Array.isArray(mNodes.status_led.material) && mNodes.status_led.material.emissive) {
          if (!mNodes.status_led.userData._clonedLedMat) {
            mNodes.status_led.material = mNodes.status_led.material.clone();
            mNodes.status_led.material.userData = { ...(mNodes.status_led.material.userData || {}), _sharedCached: false };
            mNodes.status_led.userData._clonedLedMat = true;
          }
          if (mNodes.status_led.userData._baseColorHex === undefined && mNodes.status_led.material.color) {
            mNodes.status_led.userData._baseColorHex = mNodes.status_led.material.color.getHex();
          }
          if (mNodes.status_led.userData._baseEmissiveHex === undefined) {
            mNodes.status_led.userData._baseEmissiveHex = mNodes.status_led.material.emissive.getHex();
          }
          const hex = isTesting ? 0xf59e0b : (tsEntry?.lastResult === 'NG' ? 0xef4444 : 0x22c55e);
          mNodes.status_led.material.color.setHex(hex);
          mNodes.status_led.material.emissive.setHex(hex);
        }
      }

      // 4b. PTH Chain Conveyor Overhead Cooling Fan Bank (pth_cooling_fan_*)
      if (Array.isArray(mNodes.pthCoolingFans) && mNodes.pthCoolingFans.length) {
        const fanActive = Boolean(this.running && !stoppedBelt && !sNode?.isDown);
        if (fanActive && dt > 0 && sNode) {
          sNode._pthFanSpinRad = ((sNode._pthFanSpinRad || 0) + dt * 18.0) % (Math.PI * 2);
        }
        if (levelVisible) {
          const spinRad = sNode?._pthFanSpinRad || 0;
          for (const fObj of mNodes.pthCoolingFans) {
            if (fObj) fObj.rotation.y = spinRad;
          }
        }
      }

      // 4c. Semi-Auto Glue Dispenser Y-Sliding Lanes & Single Overhead X-Gantry Nozzle
      if (levelVisible && (mNodes.lane_y1 || mNodes.lane_y2 || mNodes.lane_y_center || mNodes.gantry_x_head)) {
        const ts1 = this.testStations.get(partId);
        const ts2 = this.testStations.get(`${partId}::lane2`);
        const lerpVal = dt > 0 ? Math.min(1, dt * 9.0) : 1;
        const animLane = (nodeObj, tsObj) => {
          if (!nodeObj) return;
          const base = nodeObj.userData._basePos || { x: nodeObj.position.x, y: nodeObj.position.y, z: nodeObj.position.z };
          const targetZ = tsObj && tsObj.state === 'TESTING'
            ? base.z - 0.16
            : (tsObj && (tsObj.state === 'DONE_WAIT_UNLOAD' || tsObj.state === 'RESERVED_UNLOAD') ? base.z + 0.04 : base.z);
          nodeObj.position.z += (targetZ - nodeObj.position.z) * lerpVal;
        };
        animLane(mNodes.lane_y1, ts1);
        animLane(mNodes.lane_y2, ts2);
        animLane(mNodes.lane_y_center, ts1);

        if (mNodes.gantry_x_head) {
          const base = mNodes.gantry_x_head.userData._basePos || { x: mNodes.gantry_x_head.position.x, y: mNodes.gantry_x_head.position.y, z: mNodes.gantry_x_head.position.z };
          let targetX = base.x;
          if (ts1?.state === 'TESTING' && (ts1.nozzleActive || !ts2)) {
            targetX = base.x + (ts1.nozzleX || 0) + Math.sin(this.simTime * 14.0) * 0.038;
          } else if (ts2?.state === 'TESTING' && ts2.nozzleActive) {
            targetX = base.x + (ts2.nozzleX || 0.215) + Math.sin(this.simTime * 14.0) * 0.038;
          }
          mNodes.gantry_x_head.position.x += (targetX - mNodes.gantry_x_head.position.x) * lerpVal;
        }
      }
    }

    // 5. Operator walking + sit-to-stand-to-sit chair pose + hip/shoulder articulated stride & reach
    for (const op of this.operators) {
      const entry = pGroups.get(op.part.id);
      const isWalking = op.state === 'WALKING' || op.state === 'WALK_HOME';
      const atHomeSeat = Math.hypot(op.curPos.x - op.homePos.x, op.curPos.z - op.homePos.z) <= 0.16;
      const wantSeated = Boolean(op.seatedByDefault && atHomeSeat && !isWalking);
      op.isSeatedNow = wantSeated;

      if (!entry) continue;
      entry.group.position.set(op.curPos.x, op.curPos.y, op.curPos.z);
      if (dt > 0 && !this._isLevelShownInView(op.part.levelId || 'lv-1')) continue;

      const wb = op.benchId ? this.workbenches.get(op.benchId) : null;
      const conv = op.targetConveyorId ? this.nodes.get(op.targetConveyorId) : null;

      if (entry.seatedPose && entry.standingPose) {
        entry.seatedPose.visible = wantSeated;
        entry.standingPose.visible = !wantSeated;
      }
      const mNodes = (wantSeated && entry.seatedPose && entry.seatedMovables)
        ? entry.seatedMovables
        : (entry.standingMovables && entry.standingPose ? entry.standingMovables : (entry.movableNodes || {}));

      let targetWorld = op.faceTarget || null;
      if (!targetWorld) {
        if (wb && (op.primaryWorkspace === 'bench' || !conv)) {
          targetWorld = wb.slotWorld;
        } else if (conv) {
          targetWorld = this._sampleSpline(conv.worldPts, conv.cum, op.pickDistM);
        }
      }

      if (targetWorld) {
        const dxF = targetWorld.x - op.curPos.x;
        const dzF = targetWorld.z - op.curPos.z;
        if (Math.hypot(dxF, dzF) > 0.04) {
          const worldYaw = Math.atan2(dxF, dzF);
          // Rotate the entire human group around spine so recentered shoulder & hip joints stay anatomically attached!
          entry.group.rotation.y = worldYaw;
          if (mNodes.op_torso) mNodes.op_torso.rotation.y = 0;
          if (mNodes.op_head) mNodes.op_head.rotation.y = 0;
          if (mNodes.op_arm_left) mNodes.op_arm_left.rotation.y = 0;
          if (mNodes.op_arm_right) mNodes.op_arm_right.rotation.y = 0;
        }
      }

      const isWorking = op.state === 'WORKING' || op.state === 'WORKING_ON_BELT' || op.state === 'TEST_HANDLING' || op.state === 'IN_WORK' || op.state === 'OUT_WORK';
      const isPickPlace = op.state.includes('PICK') || op.state.includes('PLACE');

      if (isWalking && !wantSeated) {
        const stride = Math.sin(this.simTime * 9.6 + (op.part.x || 0) * 0.002) * 0.42;
        if (mNodes.op_leg_left) mNodes.op_leg_left.rotation.x = stride;
        if (mNodes.op_leg_right) mNodes.op_leg_right.rotation.x = -stride;
        if (mNodes.op_arm_left) mNodes.op_arm_left.rotation.x = -stride * 0.65;
        if (mNodes.op_arm_right) mNodes.op_arm_right.rotation.x = stride * 0.65;
      } else {
        if (mNodes.op_leg_left) mNodes.op_leg_left.rotation.x = 0;
        if (mNodes.op_leg_right) mNodes.op_leg_right.rotation.x = 0;
        const reachPitch = isWorking
          ? (-0.18 + Math.sin(this.simTime * 8.0) * 0.09)
          : (isPickPlace ? -0.30 : 0);
        if (mNodes.op_arm_left) mNodes.op_arm_left.rotation.x = reachPitch;
        if (mNodes.op_arm_right) mNodes.op_arm_right.rotation.x = isWorking ? (-0.18 - Math.sin(this.simTime * 8.0) * 0.09) : reachPitch;
      }
    }
  }

  _restoreAllMovableNodes() {
    const pGroups = this.scene3d.partGroups;
    if (!pGroups) return;
    for (const entry of pGroups.values()) {
      const p = entry.part;
      const origLvId = p.levelId || 'lv-1';
      this.scene3d.reparentPartGroupToLevel?.(p.id, origLvId, p.x, p.y);
      const lvElevMm = this._getRealLevelElevMm(origLvId);
      entry.group.position.set(p.x * 0.001, (lvElevMm + (p.z || 0)) * 0.001, p.y * 0.001);
      entry.group.rotation.y = -degToRad(p.rotDeg || 0);
      const allowLabels = this.scene3d?.showFloatingLabels !== false;
      entry.group.traverse?.(o => {
        if (o.userData?.isOpLinkBadge) {
          o.visible = allowLabels && !o.userData.staticHidden;
        }
        if (o.userData?.isFlowBadge) {
          o.visible = allowLabels && !o.userData.staticHidden;
          if (o.userData.baseLocalY !== undefined) o.position.y = o.userData.baseLocalY;
        }
      });
      if (entry.seatedPose && entry.standingPose) {
        const initSeated = Boolean(p.seated || p.seatPartId || p.assetId === 'OPR_OPERATOR_SEATED_01');
        entry.seatedPose.visible = initSeated;
        entry.standingPose.visible = !initSeated;
      }
      for (const obj of Object.values(entry.movableNodes || {})) {
        if (!obj || Array.isArray(obj) || !obj.userData) continue;
        if (obj.userData._basePos) {
          obj.position.set(obj.userData._basePos.x, obj.userData._basePos.y, obj.userData._basePos.z);
        }
        if (obj.userData._baseRot) {
          obj.rotation.set(obj.userData._baseRot.x, obj.userData._baseRot.y, obj.userData._baseRot.z);
        }
        if (obj.userData._baseQuat && obj.quaternion) {
          obj.quaternion.copy(obj.userData._baseQuat);
        }
        if (obj.name === 'static_demo_jigs') {
          obj.visible = true;
        }
        if (
          (obj.name === 'status_led' || obj === entry.movableNodes?.status_led) &&
          obj.material &&
          !Array.isArray(obj.material)
        ) {
          if (obj.material.color) obj.material.color.setHex(obj.userData._baseColorHex ?? 0x22c55e);
          if (obj.material.emissive) obj.material.emissive.setHex(obj.userData._baseEmissiveHex ?? 0x22c55e);
        }
      }
    }
  }

  _createPcbOrJigTexture(THREE, isJig, stageHex) {
    if (typeof document === 'undefined') return null;
    const cvs = document.createElement('canvas');
    cvs.width = 256;
    cvs.height = 256;
    const ctx = cvs.getContext('2d');

    if (isJig) {
      // Khay Jig phay CNC composite ESD đen xám + 4 chốt định vị Inox + khe gài bo mạch
      ctx.fillStyle = '#1f2937';
      ctx.fillRect(0, 0, 256, 256);
      ctx.strokeStyle = '#475569';
      ctx.lineWidth = 10;
      ctx.strokeRect(8, 8, 240, 240);
      ctx.fillStyle = '#111827';
      ctx.fillRect(28, 28, 200, 200);
      ctx.strokeStyle = '#334155';
      ctx.lineWidth = 4;
      ctx.strokeRect(28, 28, 200, 200);
      // 4 chốt định vị bạc 4 góc
      ctx.fillStyle = '#cbd5e1';
      for (const [px, py] of [[24, 24], [232, 24], [24, 232], [232, 232]]) {
        ctx.beginPath();
        ctx.arc(px, py, 9, 0, Math.PI * 2);
        ctx.fill();
      }
      // Khóa gài nhanh vàng đồng 2 bên
      ctx.fillStyle = '#eab308';
      ctx.fillRect(108, 6, 40, 14);
      ctx.fillRect(108, 236, 40, 14);
    } else {
      // Bo mạch SMT PCBA chi tiết thật: lớp phủ xanh solder-mask, đường mạch đồng mạ vàng, chip QFP, tụ tantalum vàng, khung trạng thái công đoạn
      ctx.fillStyle = '#0d5e42';
      ctx.fillRect(0, 0, 256, 256);

      // Viền màu chỉ thị công đoạn sắc nét (giúp nhìn rõ ngay A0 / A1 / A2 / OK / NG trên chuyền)
      ctx.strokeStyle = stageHex || '#22c55e';
      ctx.lineWidth = 14;
      ctx.strokeRect(7, 7, 242, 242);

      // Đường mạch đồng mảnh
      ctx.strokeStyle = 'rgba(234, 179, 8, 0.42)';
      ctx.lineWidth = 2;
      for (let i = 34; i <= 220; i += 22) {
        ctx.beginPath();
        ctx.moveTo(22, i);
        ctx.lineTo(82, i);
        ctx.lineTo(96, i + 10);
        ctx.stroke();
      }

      // Chip MCU / BGA trung tâm đen nhám + chân bạc
      ctx.fillStyle = '#cbd5e1';
      ctx.fillRect(82, 82, 92, 92);
      ctx.fillStyle = '#111827';
      ctx.fillRect(88, 88, 80, 80);
      ctx.fillStyle = '#334155';
      ctx.beginPath();
      ctx.arc(102, 102, 5, 0, Math.PI * 2);
      ctx.fill();

      // Khối tụ điện vàng & biến áp xung giống bo nguồn thực tế
      ctx.fillStyle = '#facc15';
      ctx.fillRect(34, 42, 34, 52);
      ctx.fillRect(188, 46, 32, 42);
      ctx.fillStyle = '#38bdf8';
      ctx.fillRect(36, 152, 26, 48);
      ctx.fillStyle = '#e2e8f0';
      ctx.fillRect(184, 146, 36, 56);

      // Hàng chân cắm vàng (Gold Fingers)
      ctx.fillStyle = '#f59e0b';
      for (let x = 56; x <= 196; x += 14) {
        ctx.fillRect(x, 218, 8, 18);
      }
    }

    const tex = new THREE.CanvasTexture(cvs);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    tex.userData = { _sharedCached: false };
    return tex;
  }

  _clearInstancedSimPool() {
    if (!this._instSimGroups || !this._instSimGroups.size) return;
    const simGroup = this.scene3d?.simGroup;
    for (const spRec of this._instSimGroups.values()) {
      for (const b of spRec.batches.values()) {
        if (b.instMesh) {
          spRec.group.remove(b.instMesh);
          b.instMesh.dispose?.();
          b.instMesh = null;
        }
      }
      spRec.batches.clear();
      if (simGroup && spRec.group) simGroup.remove(spRec.group);
    }
    this._instSimGroups.clear();
  }

  _clearMatCache() {
    this._clearInstancedSimPool();
    for (const mat of this._matCache.values()) {
      const mats = Array.isArray(mat) ? mat : [mat];
      for (const m of mats) {
        if (!m) continue;
        if (m.map && m.map.userData && m.map.userData._sharedCached === false) {
          m.map.dispose?.();
        }
        m.dispose?.();
      }
    }
    this._matCache.clear();
  }

  setProductVisualStyle(style = 'pcb_psu') {
    this.store.productVisualStyle = ['pcb_psu', 'pcb_smt', 'box_finished'].includes(style) ? style : 'pcb_psu';
    this._clearMatCache();
    this._syncVisuals();
    this.scene3d.requestRender?.();
  }

  _getStageMaterial(stage) {
    const THREE = this.scene3d.THREE;
    const style = this.store.productVisualStyle || 'pcb_psu';
    const key = `${style}|${normalizeLabelKey(stage || this.initialStage || 'A0') || 'A0'}`;
    let mat = this._matCache.get(key);
    if (!mat) {
      const stageHex = resolveStageColor(this.store.factory.routing, stage);
      const normStage = normalizeLabelKey(stage || '');
      const isJig = normStage === 'JIG';
      const isNg = normStage === 'NG' || normStage === 'FAIL';
      const pbr = getStudioPbrTextures(THREE);
      let topTex = null;
      if (isJig) {
        topTex = this._createPcbOrJigTexture(THREE, true, stageHex);
      } else if (style === 'box_finished' && pbr.boxFinishedTopMap) {
        topTex = pbr.boxFinishedTopMap;
      } else if (style === 'pcb_smt' && pbr.pcbSmtTopMap) {
        topTex = pbr.pcbSmtTopMap;
      } else if (style === 'pcb_psu' && pbr.pcbPsuTopMap) {
        topTex = pbr.pcbPsuTopMap;
      } else {
        topTex = this._createPcbOrJigTexture(THREE, false, stageHex);
      }
      if (topTex) {
        const sideColor = isJig
          ? '#1e293b'
          : (isNg ? '#dc2626' : (style === 'box_finished' ? '#c8a978' : '#166534'));
        const sideMat = new THREE.MeshStandardMaterial({
          color: sideColor,
          roughness: isJig ? 0.50 : (style === 'box_finished' ? 0.72 : 0.36),
          metalness: isJig ? 0.38 : (style === 'box_finished' ? 0.04 : 0.16)
        });
        const topMat = new THREE.MeshStandardMaterial({
          map: topTex,
          color: isNg ? '#fca5a5' : '#ffffff',
          roughness: isJig ? 0.45 : (style === 'box_finished' ? 0.68 : 0.30),
          metalness: isJig ? 0.35 : (style === 'box_finished' ? 0.04 : 0.24)
        });
        mat = [sideMat, sideMat, topMat, sideMat, sideMat, sideMat];
      } else {
        mat = new THREE.MeshStandardMaterial({
          color: stageHex,
          roughness: isJig ? 0.55 : 0.35,
          metalness: isJig ? 0.35 : 0.15
        });
      }
      this._matCache.set(key, mat);
    }
    return mat;
  }

  _spawnChuteDropForPart(part, levels, kindIdx = 0) {
    if (!part || !isTrashChutePart(part)) return false;
    if (!this.chuteDrops) this.chuteDrops = [];
    if (this.chuteDrops.length >= 24) return false;
    const traj = computeChuteSlideTrajectoryMm(part, levels || []);
    if (!traj || traj.length < 2) return false;

    const cumLenM = [0];
    let totalM = 0;
    for (let i = 1; i < traj.length; i++) {
      const a = traj[i - 1], b = traj[i];
      const segM = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) * 0.001;
      totalM += Math.max(0.01, segM);
      cumLenM.push(totalM);
    }
    const trashType = ['bag', 'carton', 'mixed'].includes(part.chuteTrashType) ? part.chuteTrashType : 'mixed';
    let kind = 'bag_dark';
    if (trashType === 'carton') {
      kind = 'carton';
    } else if (trashType === 'bag') {
      kind = (Math.abs(kindIdx) % 2 === 0) ? 'bag_dark' : 'bag_green';
    } else {
      const kinds = ['bag_dark', 'carton', 'bag_green'];
      kind = kinds[Math.abs(kindIdx) % kinds.length];
    }
    const trashDiamMm = Math.max(150, Math.min(1000, Math.round(Number(part.chuteTrashDiamMm) || 350)));
    const sizeM = trashDiamMm * 0.001;
    const span = resolveTrashChuteSpan(part, levels || []);
    const baseLvId = part.levelId || 'lv-1';
    const spanLevelIds = [baseLvId, ...(span.intakeLevels || []).map(l => l.id).filter(Boolean)];
    const upperShown = spanLevelIds.some(lid => lid !== baseLvId && Boolean(this.store?.isLevelShown?.(lid)));
    const p0 = traj[0];
    this.chuteDrops.push({
      partId: part.id,
      levelId: baseLvId,
      targetLevelId: part.targetLevelId || null,
      spanLevelIds,
      upperShown,
      traj,
      cumLenM,
      totalM,
      distM: 0,
      speedMps: 0.65,
      settleSec: 0,
      kind,
      trashDiamMm,
      sizeM,
      x: p0.x,
      y: p0.y,
      z: p0.z,
      yawRad: 0,
      pitchRad: 0,
      rollRad: 0,
      slowJam: false,
      jammed: false,
      jamReason: '',
      blockedByAhead: false
    });
    return true;
  }

  _ensureChuteTestRaf() {
    if (!this.running && typeof requestAnimationFrame === 'function' && !this._chuteTestRaf) {
      let lastTs = performance.now();
      const tick = (nowTs) => {
        this._chuteTestRaf = null;
        if (this.running || !this.chuteDrops?.length) {
          if (!this.chuteDrops?.length) this.scene3d?.syncChuteTrashDrops?.([]);
          return;
        }
        const dt = Math.min(0.05, Math.max(0.008, (nowTs - lastTs) * 0.001));
        lastTs = nowTs;
        this._stepChuteTrashDrops(dt, false);
        const hasMoving = this.chuteDrops.some(d => !d.jammed || d.distM >= d.totalM);
        if (this.chuteDrops.length > 0 && hasMoving && !this.running) {
          this._chuteTestRaf = requestAnimationFrame(tick);
        }
      };
      this._chuteTestRaf = requestAnimationFrame(tick);
    }
  }

  _stepChuteTrashDrops(dt, autoSpawn = true) {
    const safeDt = Math.max(0.001, Math.min(0.08, Number(dt) || 0.016));
    if (!this.chuteDrops) this.chuteDrops = [];
    if (!this._chuteSpawnClock) this._chuteSpawnClock = new Map();
    const parts = this.store?.factory?.parts || [];
    const levels = this.store?.factory?.levels || [];
    const chuteMap = new Map();
    for (const p of parts) {
      if (p && isTrashChutePart(p)) chuteMap.set(p.id, p);
    }

    if (autoSpawn) {
      let cIdx = 0;
      for (const p of chuteMap.values()) {
        if (p.chuteAutoDrop === false) continue;
        cIdx++;
        // Giới hạn tối đa 3 kiện kẹt dồn cục trên cùng 1 ống để nhìn rõ pileup mà không tràn pool
        let jammedHere = 0;
        for (let k = 0; k < this.chuteDrops.length; k++) {
          if (this.chuteDrops[k].partId === p.id && this.chuteDrops[k].jammed) jammedHere++;
        }
        if (jammedHere >= 3) continue;
        const prevT = this._chuteSpawnClock.has(p.id)
          ? this._chuteSpawnClock.get(p.id)
          : (1.2 + (cIdx % 3) * 0.9);
        const nextT = prevT - safeDt;
        if (nextT <= 0) {
          this._spawnChuteDropForPart(p, levels, Math.floor((this.simTime || 0) * 3) + cIdx);
          this._chuteSpawnClock.set(p.id, 3.4);
        } else {
          this._chuteSpawnClock.set(p.id, nextT);
        }
      }
    }

    if (!this.chuteDrops.length) return;

    // Nhóm các kiện rác theo từng ống và sắp xếp từ trước ra sau (distM lớn nhất đi trước) để tính dồn ứ (pileup)
    const byPart = new Map();
    for (let i = 0; i < this.chuteDrops.length; i++) {
      const d = this.chuteDrops[i];
      if (!chuteMap.has(d.partId)) continue;
      let arr = byPart.get(d.partId);
      if (!arr) { arr = []; byPart.set(d.partId, arr); }
      arr.push(d);
    }

    const keep = [];
    for (const [partId, group] of byPart.entries()) {
      const part = chuteMap.get(partId);
      const style = part?.chuteStyle || 'inclined_tube';
      const pipeDiamMm = Math.max(350, Math.min(1200, Math.round(Number(part?.chuteDiameterMm) || (style === 'outdoor_canopy' ? 700 : style === 'outdoor_box' ? 650 : 600))));
      const innerDiamMm = Math.max(260, pipeDiamMm - 26);
      const isRound = ['outdoor_round', 'outdoor_facade', 'inclined_tube', 'modular_hdpe'].includes(style);
      const muBase = style === 'modular_hdpe' ? 0.36 : 0.32;

      group.sort((a, b) => (b.distM || 0) - (a.distM || 0));

      let aheadDrop = null;
      for (let gi = 0; gi < group.length; gi++) {
        const d = group[gi];
        if (d.distM >= d.totalM) {
          d.jammed = false;
          d.blockedByAhead = false;
          d.slowJam = false;
          d.settleSec += safeDt;
          if (d.settleSec < 1.35) keep.push(d);
          continue;
        }

        const isCarton = d.kind === 'carton';
        const parcelDiamMm = Math.max(150, Math.min(1000, Number(d.trashDiamMm) || Math.round((d.sizeM || 0.35) * 1000)));
        const effSizeMm = isCarton
          ? parcelDiamMm * (isRound ? 1.22 : 1.04)
          : parcelDiamMm * 0.90;
        const fillRatio = effSizeMm / innerDiamMm;

        // Tìm đoạn hiện tại dọc quỹ đạo 3D
        let segIdx = 0;
        while (segIdx < d.cumLenM.length - 2 && d.cumLenM[segIdx + 1] < d.distM) {
          segIdx++;
        }
        const pA = d.traj[segIdx];
        const pB = d.traj[segIdx + 1] || pA;
        const slopeDeg = Number.isFinite(pA.slopeDeg) ? pA.slopeDeg : 45;
        const slopeRad = Math.max(2, Math.min(90, slopeDeg)) * Math.PI / 180;
        const sinS = Math.sin(slopeRad);
        const cosS = Math.cos(slopeRad);

        // Cơ chế 1: Kẹt miệng nạp / tiết diện thẳng (quá cỡ so với lòng trong)
        let jamReason = '';
        if (fillRatio >= 0.94) {
          jamReason = 'oversize';
        }

        // Cơ chế 2: Kẹt tại khớp co / khúc cua gãy góc (bendDeg > 10°)
        if (!jamReason) {
          const checkVertexBend = (vIdx) => {
            if (vIdx <= 0 || vIdx >= d.traj.length - 1) return false;
            const bDeg = Number(d.traj[vIdx]?.bendDeg) || 0;
            if (bDeg <= 10) return false;
            const vDistM = d.cumLenM[vIdx] || 0;
            if (Math.abs(d.distM - vDistM) > 0.38) return false;
            const pen = (isCarton ? 0.44 : 0.34) * Math.sin(degToRad(Math.min(90, bDeg)));
            const elbowApMm = innerDiamMm * Math.max(0.40, 1 - pen);
            return effSizeMm >= elbowApMm * 0.94;
          };
          if (checkVertexBend(segIdx) || checkVertexBend(segIdx + 1)) {
            jamReason = 'elbow';
          }
        }

        // Cơ chế 3: Ma sát thành ống tăng theo tỷ lệ chèn (fillRatio) × độ dốc thực tế
        const muEff = muBase + Math.max(0, fillRatio - 0.60) * 1.45;
        const netAccel = 9.81 * (sinS - muEff * cosS);
        const tightMove = fillRatio >= 0.72 || slopeDeg < 26;

        let blockedByAhead = false;
        let maxAllowedDist = d.totalM;
        if (aheadDrop && aheadDrop.distM < aheadDrop.totalM) {
          const gapM = Math.max(0.24, ((d.sizeM || 0.35) + (aheadDrop.sizeM || 0.35)) * 0.50);
          maxAllowedDist = Math.max(0, aheadDrop.distM - gapM);
        }

        if (jamReason === 'oversize') {
          d.distM = Math.min(d.distM, Math.min(0.22, maxAllowedDist));
          d.speedMps = 0;
          d.jammed = true;
          d.slowJam = true;
          d.jamReason = 'oversize';
          d.blockedByAhead = false;
        } else if (jamReason === 'elbow') {
          d.speedMps = 0;
          d.jammed = true;
          d.slowJam = true;
          d.jamReason = 'elbow';
          d.blockedByAhead = false;
        } else {
          // Tự động thông tắc khi người dùng nới ống rộng hơn hoặc sửa góc cua!
          const wasJammed = Boolean(d.jammed);
          if (wasJammed && netAccel > 0.05 && (!aheadDrop || d.distM < maxAllowedDist - 0.03)) {
            d.jammed = false;
            d.jamReason = '';
            d.blockedByAhead = false;
            d.speedMps = Math.max(0.48, d.speedMps || 0);
          }

          if (netAccel <= 0 && slopeDeg < 78) {
            // Ma sát thắng trọng lực: giảm tốc dần về 0 và đứng hẳn trong ống
            const decel = Math.min(-0.65, netAccel);
            d.speedMps = Math.max(0, (d.speedMps || 0) + decel * safeDt);
            if (d.speedMps <= 0.05) {
              d.speedMps = 0;
              d.jammed = true;
              d.slowJam = true;
              d.jamReason = 'friction';
              d.blockedByAhead = false;
            } else {
              d.jammed = false;
              d.slowJam = true;
              d.jamReason = '';
            }
          } else {
            const maxV = slopeDeg >= 75 ? 6.2 : (tightMove ? 2.1 : 4.2);
            d.speedMps = Math.min(maxV, (d.speedMps || 0.45) + Math.max(0.45, netAccel) * safeDt);
            d.jammed = false;
            d.slowJam = tightMove;
            d.jamReason = '';
          }

          if (!d.jammed) {
            const candDist = d.distM + d.speedMps * safeDt;
            // Cơ chế 4: Dồn ứ dây chuyền (chạm đuôi kiện đang kẹt hoặc đi chậm phía trước)
            if (aheadDrop && candDist >= maxAllowedDist) {
              d.distM = Math.max(0, maxAllowedDist);
              if (aheadDrop.jammed || aheadDrop.blockedByAhead) {
                d.speedMps = 0;
                d.jammed = true;
                d.slowJam = true;
                blockedByAhead = true;
                d.jamReason = aheadDrop.jamReason || 'pileup';
              } else {
                d.speedMps = Math.min(d.speedMps, aheadDrop.speedMps || 0.4);
              }
            } else {
              d.distM = Math.min(d.totalM, candDist);
            }
          }
          d.blockedByAhead = blockedByAhead;
        }

        let curIdx = segIdx;
        while (curIdx < d.cumLenM.length - 2 && d.cumLenM[curIdx + 1] < d.distM) curIdx++;
        const a = d.traj[curIdx];
        const b = d.traj[curIdx + 1] || a;
        const s0 = d.cumLenM[curIdx];
        const sLen = Math.max(0.01, (d.cumLenM[curIdx + 1] || d.totalM) - s0);
        const frac = Math.max(0, Math.min(1, (d.distM - s0) / sLen));

        d.x = a.x + (b.x - a.x) * frac;
        d.y = a.y + (b.y - a.y) * frac;
        d.z = a.z + (b.z - a.z) * frac;
        d.yawRad = -Math.atan2(b.y - a.y, b.x - a.x);
        if (!d.jammed) {
          d.pitchRad = (d.distM * 1.4) % (Math.PI * 2);
          d.rollRad = (d.distM * 0.7) % (Math.PI * 2);
        }
        d.upperShown = Array.isArray(d.spanLevelIds)
          ? d.spanLevelIds.some(lid => lid !== d.levelId && Boolean(this.store?.isLevelShown?.(lid)))
          : Boolean(d.targetLevelId && this.store?.isLevelShown?.(d.targetLevelId));
        aheadDrop = d;
        keep.push(d);
      }
    }
    this.chuteDrops = keep;
    this.scene3d?.syncChuteTrashDrops?.(this.chuteDrops);
  }

  /**
   * Đếm số kiện rác đang bị kẹt trên 1 ống (hoặc toàn xưởng nếu partId=null).
   */
  getChuteJamCount(partId = null) {
    if (!Array.isArray(this.chuteDrops) || !this.chuteDrops.length) return 0;
    let cnt = 0;
    for (let i = 0; i < this.chuteDrops.length; i++) {
      const d = this.chuteDrops[i];
      if (d?.jammed && (!partId || d.partId === partId)) cnt++;
    }
    return cnt;
  }

  /**
   * Thông tắc: xóa các kiện rác đang chạy/kẹt trong 1 ống (hoặc toàn bộ ống) và trả vỏ X-Ray về trạng thái mặc định.
   */
  clearChuteDrops(partId = null) {
    if (!Array.isArray(this.chuteDrops)) this.chuteDrops = [];
    if (partId) {
      this.chuteDrops = this.chuteDrops.filter(d => d?.partId !== partId);
    } else {
      this.chuteDrops = [];
    }
    if (!this.chuteDrops.length && this._chuteTestRaf && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this._chuteTestRaf);
      this._chuteTestRaf = null;
    }
    this.scene3d?.syncChuteTrashDrops?.(this.chuteDrops);
  }

  /**
   * Đánh giá lại tức thì các kiện rác đang kẹt khi người dùng đổi độ rộng ống / cỡ rác / đường ống
   * để kiện rác tự giải phóng và trượt tiếp ngay cả khi đang ở chế độ Thiết kế.
   */
  reevaluateChuteDrops(partId = null) {
    if (!Array.isArray(this.chuteDrops) || !this.chuteDrops.length) return;
    const parts = this.store?.factory?.parts || [];
    const levels = this.store?.factory?.levels || [];
    for (const d of this.chuteDrops) {
      if (partId && d.partId !== partId) continue;
      const p = parts.find(x => x && x.id === d.partId && isTrashChutePart(x));
      if (!p) continue;
      const traj = computeChuteSlideTrajectoryMm(p, levels);
      if (traj && traj.length >= 2) {
        const cumLenM = [0];
        let totalM = 0;
        for (let i = 1; i < traj.length; i++) {
          const a = traj[i - 1], b = traj[i];
          totalM += Math.max(0.01, Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) * 0.001);
          cumLenM.push(totalM);
        }
        d.traj = traj;
        d.cumLenM = cumLenM;
        d.totalM = totalM;
        d.distM = Math.min(d.distM, totalM);
      }
    }
    this._stepChuteTrashDrops(0.016, false);
    this._ensureChuteTestRaf();
  }

  /**
   * Thả thử ngay 2 kiện rác (túi rác + thùng phế liệu) qua ống trượt rác đã chọn, hoạt động cả khi mô phỏng đang tạm dừng.
   */
  triggerChuteTestDrop(partId) {
    const parts = this.store?.factory?.parts || [];
    const levels = this.store?.factory?.levels || [];
    const part = parts.find(p => p && p.id === partId && isTrashChutePart(p));
    if (!part) return false;
    const spawned1 = this._spawnChuteDropForPart(part, levels, 0);
    if (!spawned1) return false;
    setTimeout(() => {
      const liveP = (this.store?.factory?.parts || []).find(p => p && p.id === partId);
      if (liveP && this._spawnChuteDropForPart(liveP, this.store?.factory?.levels || [], 1)) {
        this._stepChuteTrashDrops(0.016, false);
        this._ensureChuteTestRaf();
      }
    }, 420);
    this._stepChuteTrashDrops(0.016, false);
    this._ensureChuteTestRaf();
    return true;
  }

  _syncVisuals() {
    this.syncLivePosesTo3D();
    this.scene3d?.syncChuteTrashDrops?.(this.chuteDrops || []);
    const THREE = this.scene3d?.THREE;
    const simGroup = this.scene3d?.simGroup;
    if (!THREE || !simGroup) return;

    if (!this._itemGeo) {
      this._itemGeo = new THREE.BoxGeometry(0.26, 0.020, 0.22);
      this._boxItemGeo = new THREE.BoxGeometry(0.25, 0.076, 0.21);
      this._pcbXfmrGeo = new THREE.BoxGeometry(0.074, 0.038, 0.060);
      this._pcbSinkGeo = new THREE.BoxGeometry(0.090, 0.042, 0.022);
      this._pcbCapGeo = new THREE.CylinderGeometry(0.016, 0.016, 0.036, 10);
      this._pcbIcGeo = new THREE.BoxGeometry(0.054, 0.014, 0.048);
      this._pcbXfmrMat = new THREE.MeshStandardMaterial({ color: '#facc15', roughness: 0.34, metalness: 0.16 });
      this._pcbSinkMat = new THREE.MeshStandardMaterial({ color: '#e2eaf3', roughness: 0.20, metalness: 0.90 });
      this._pcbCapMat = new THREE.MeshStandardMaterial({ color: '#1e293b', roughness: 0.32, metalness: 0.34 });
      this._pcbStageDotGeo = new THREE.CylinderGeometry(0.011, 0.011, 0.008, 8);
      this._jigGeo = new THREE.BoxGeometry(0.34, 0.028, 0.28);
      this._jigTypeGeos = {
        JIG_ASM_TRAY_01: new THREE.BoxGeometry(0.41, 0.042, 0.33),
        JIG_CARRIER_01: new THREE.BoxGeometry(0.35, 0.030, 0.28),
        JIG_SMT_OVEN_01: new THREE.BoxGeometry(0.50, 0.038, 0.40),
        JIG_TEST_FIXTURE_01: new THREE.BoxGeometry(0.46, 0.056, 0.38)
      };
      this._jigTypeAccentGeos = {
        JIG_ASM_TRAY_01: new THREE.BoxGeometry(0.415, 0.008, 0.032),
        JIG_SMT_OVEN_01: new THREE.BoxGeometry(0.505, 0.012, 0.036),
        JIG_TEST_FIXTURE_01: new THREE.BoxGeometry(0.468, 0.022, 0.044)
      };
      this._jigTypeMats = {
        JIG_ASM_TRAY_01: new THREE.MeshStandardMaterial({ color: '#161a20', roughness: 0.56, metalness: 0.12 }),
        JIG_CARRIER_01: new THREE.MeshStandardMaterial({ color: '#334155', roughness: 0.48, metalness: 0.25 }),
        JIG_SMT_OVEN_01: new THREE.MeshStandardMaterial({ color: '#2b3a32', roughness: 0.46, metalness: 0.20 }),
        JIG_TEST_FIXTURE_01: new THREE.MeshStandardMaterial({ color: '#64748b', roughness: 0.30, metalness: 0.72 })
      };
      this._jigTypeAccentMats = {
        JIG_ASM_TRAY_01: new THREE.MeshStandardMaterial({ color: '#eab308', roughness: 0.40, metalness: 0.12 }),
        JIG_SMT_OVEN_01: new THREE.MeshStandardMaterial({ color: '#f59e0b', roughness: 0.36, metalness: 0.24 }),
        JIG_TEST_FIXTURE_01: new THREE.MeshStandardMaterial({ color: '#dc2626', roughness: 0.34, metalness: 0.18 })
      };
      this._blockedMat = new THREE.MeshStandardMaterial({
        color: '#ef4444',
        emissive: '#7f1d1d',
        roughness: 0.35
      });
    }

    let curVisLvId = 'lv-1';
    if (!this._visEntryPool) this._visEntryPool = [];
    const entryPool = this._visEntryPool;
    let entryCount = 0;
    const pushVisEntry = (levelId, geo, mat, px, py, pz, rotY, sx = 1, sy = 1, sz = 1, castShadow = true, rotZ = 0) => {
      let rec = entryPool[entryCount];
      if (!rec) {
        rec = { levelId: 'lv-1', geo: null, mat: null, px: 0, py: 0, pz: 0, rotY: 0, rotZ: 0, sx: 1, sy: 1, sz: 1, castShadow: true };
        entryPool[entryCount] = rec;
      }
      rec.levelId = levelId;
      rec.geo = geo;
      rec.mat = mat;
      rec.px = px;
      rec.py = py;
      rec.pz = pz;
      rec.rotY = rotY;
      rec.rotZ = rotZ || 0;
      rec.sx = sx;
      rec.sy = sy;
      rec.sz = sz;
      rec.castShadow = castShadow;
      entryCount += 1;
    };

    const pushJigVisual = (jType, px, baseY, pz, rotY, isBlocked = false, rotZ = 0) => {
      const key = this._jigTypeGeos[jType] ? jType : 'JIG_CARRIER_01';
      const jGeo = this._jigTypeGeos[key] || this._jigGeo;
      const jH = jGeo.parameters?.height || 0.030;
      const jMat = isBlocked ? this._blockedMat : (this._jigTypeMats[key] || this._getStageMaterial('JIG'));
      const tilted = Math.abs(rotZ) > 1e-4;
      let nx = 0, ny = 1, nz = 0;
      if (tilted) {
        const cy = Math.cos(rotY);
        const sy = Math.sin(rotY);
        const cz = Math.cos(rotZ);
        const sz = Math.sin(rotZ);
        nx = -cy * sz;
        ny = cz;
        nz = sy * sz;
      }
      pushVisEntry(curVisLvId, jGeo, jMat, px + nx * (jH * 0.5), baseY + ny * (jH * 0.5), pz + nz * (jH * 0.5), rotY, 1, 1, 1, true, rotZ);
      const accGeo = this._jigTypeAccentGeos[key];
      const accMat = this._jigTypeAccentMats[key];
      if (accGeo && accMat) {
        const accUp = jH + 0.002;
        pushVisEntry(curVisLvId, accGeo, accMat, px + nx * accUp, baseY + ny * accUp, pz + nz * accUp, rotY, 1, 1, 1, true, rotZ);
      }
      return jH;
    };

    const prodStyle = this.store.productVisualStyle || 'pcb_psu';
    const richPcbComponents = !this.store.ecoMode && (prodStyle === 'pcb_psu' || prodStyle === 'pcb_smt');
    const camPos = this.scene3d?.camera?.position || null;
    const pushProductVisual = (px, baseY, pz, rotY, stage, _unused = false, rotZ = 0, extraUpM = 0) => {
      const isBox = prodStyle === 'box_finished';
      const geo = isBox ? this._boxItemGeo : this._itemGeo;
      const bodyH = isBox ? 0.076 : 0.020;
      const tilted = Math.abs(rotZ) > 1e-4;
      const cy = Math.cos(rotY);
      const sy = Math.sin(rotY);
      const cz = tilted ? Math.cos(rotZ) : 1;
      const sz = tilted ? Math.sin(rotZ) : 0;
      const nx = -cy * sz;
      const ny = cz;
      const nz = sy * sz;
      const bodyUp = extraUpM + bodyH * 0.5;
      pushVisEntry(
        curVisLvId,
        geo,
        this._getStageMaterial(stage),
        px + nx * bodyUp,
        baseY + ny * bodyUp,
        pz + nz * bodyUp,
        rotY,
        1, 1, 1,
        true,
        rotZ
      );
      if (!richPcbComponents || isBox) return;
      if (camPos) {
        const cdx = px - camPos.x;
        const cdy = baseY - camPos.y;
        const cdz = pz - camPos.z;
        // Ẩn linh kiện SMD 1-2cm khi camera ở xa > 26m (< 0.8 pixel trên màn hình), giữ nguyên khi zoom cận cảnh!
        if (cdx * cdx + cdy * cdy + cdz * cdz > 676) return;
      }
      const x0 = cy * cz;
      const x1 = sz;
      const x2 = -sy * cz;
      const putSub = (lx, dy, lz, subGeo, subMat) => {
        const ly = extraUpM + bodyH + dy;
        pushVisEntry(
          curVisLvId,
          subGeo,
          subMat,
          px + x0 * lx + nx * ly + sy * lz,
          baseY + x1 * lx + ny * ly,
          pz + x2 * lx + nz * ly + cy * lz,
          rotY,
          1, 1, 1,
          false,
          rotZ
        );
      };
      if (prodStyle === 'pcb_psu') {
        // Biến áp vàng + Khối tản nhiệt nhôm + 2 Tụ hóa đen (giữ nguyên độ thật kể cả khi xếp hàng chờ cảm biến!)
        putSub(0.042, 0.018, -0.026, this._pcbXfmrGeo, this._pcbXfmrMat);
        putSub(-0.048, 0.020, 0.048, this._pcbSinkGeo, this._pcbSinkMat);
        putSub(-0.062, 0.017, -0.042, this._pcbCapGeo, this._pcbCapMat);
        putSub(-0.024, 0.017, -0.050, this._pcbCapGeo, this._pcbCapMat);
      } else {
        // Bo mạch SMT mảnh: 2 chip BGA đen + khung chống nhiễu bạc
        putSub(-0.040, 0.007, -0.020, this._pcbIcGeo, this._pcbCapMat);
        putSub(0.046, 0.009, 0.024, this._pcbIcGeo, this._pcbSinkMat);
      }
    };

    const useInstSimBatch = Boolean(this.scene3d?.mode === 'three' && THREE.InstancedMesh);
    for (let ii = 0; ii < this.items.length; ii++) {
      const it = this.items[ii];
      curVisLvId = this._resolveItemLevelId(it);
      if (!useInstSimBatch && !this._isLevelShownInView(curVisLvId)) continue;
      let px = 0, py = 0, pz = 0, rotY = 0, rotZ = 0;
      if (it.location !== 'flow' && it.worldOverride) {
        px = it.worldOverride.x;
        py = it.worldOverride.y;
        pz = it.worldOverride.z;
        rotY = it.rotY || 0;
      } else {
        const node = this.nodes.get(it.nodeId);
        if (!node) continue;
        const pos = this._sampleSpline(node.worldPts, node.cum, it.distM);
        px = pos.x;
        py = pos.y;
        pz = pos.z;
        rotY = -degToRad(node.part.rotDeg || 0);
        rotZ = node.slopeAngleRad || 0;
      }

      if (it.kind === 'product' && it.onJig) {
        const jH = pushJigVisual(it.jigType || 'JIG_CARRIER_01', px, py, pz, rotY, false, rotZ);
        pushProductVisual(px, py, pz, rotY, it.stage, Boolean(it.waiting), rotZ, jH + 0.002);
      } else if (it.kind === 'jig') {
        pushJigVisual(it.jigType || 'JIG_CARRIER_01', px, py, pz, rotY, Boolean(it.waiting), rotZ);
      } else {
        pushProductVisual(px, py, pz, rotY, it.stage, Boolean(it.waiting), rotZ, 0.006);
      }
    }

    let hasRealMovedCargo = false;
    for (const cnt of this.containers.values()) {
      if (cnt.movedAway) hasRealMovedCargo = true;
      curVisLvId = cnt.currentLevelId || cnt.part.levelId || 'lv-1';
      if (!useInstSimBatch && !this._isLevelShownInView(curVisLvId)) continue;
      const cntLm = Math.max(0.25, (cnt.part.l || 600) * 0.001);
      const cntWm = Math.max(0.25, (cnt.part.w || 400) * 0.001);
      if (cnt.role === 'jig') {
        // Hiển thị gọn bên trong lòng khay/xe Jig (tối đa 1 lớp, KHÔNG xếp chồng vượt khối!)
        const showN = Math.min(cnt.visualCap, cnt.storedCount);
        const sx = Math.min(0.62, Math.max(0.28, (cntLm - 0.08) / 0.36));
        const sz = Math.min(0.62, Math.max(0.28, (cntWm - 0.08) / 0.30));
        const jMat = this._getStageMaterial('JIG');
        const cRotY = -degToRad(cnt.part.rotDeg || 0);
        for (let k = 0; k < showN; k++) {
          const sl = cnt.getSlotWorld(k);
          pushVisEntry(curVisLvId, this._jigGeo, jMat, sl.x, sl.y + 0.010, sl.z, cRotY, sx, 0.85, sz, true);
        }
        continue;
      }
      // Hiển thị tối đa 1 lớp nằm gọn bên trong lòng thùng/khay (không xếp chồng vô hạn — nhảy số lượng trên bộ đếm!)
      const showPacked = Math.min(cnt.visualCap, cnt.packedItems.length);
      const sx = Math.min(0.65, Math.max(0.26, (cntLm - 0.08) / 0.30));
      const sz = Math.min(0.62, Math.max(0.26, (cntWm - 0.08) / 0.26));
      for (let k = 0; k < showPacked; k++) {
        const pk = cnt.packedItems[k];
        const livePos = typeof pk.slotIndex === 'number' ? cnt.getSlotWorld(pk.slotIndex) : pk.pos;
        const pRotY = cnt.curRotY ?? pk.rotY ?? 0;
        if (cnt.isFlatTopSurface) {
          pushProductVisual(livePos.x, livePos.y, livePos.z, pRotY, pk.stage);
        } else {
          pushVisEntry(curVisLvId, this._itemGeo, this._getStageMaterial(pk.stage), livePos.x, livePos.y + 0.012, livePos.z, pRotY, sx, 0.80, sz, true);
        }
      }
    }

    // Fallback hiển thị kiện hàng nếu xe chạy mô hình cũ không gắn node 3D thật
    for (const agv of this.agvs) {
      if (!agv.carryingCargo || agv.carryingCargo.isPhysicalPallet) continue;
      curVisLvId = agv.currentLevelId || agv.part.levelId || 'lv-1';
      if (!useInstSimBatch && !this._isLevelShownInView(curVisLvId)) continue;
      const fwdX = Math.sin(agv.yawRad);
      const fwdZ = Math.cos(agv.yawRad);
      const aid = String(agv.part.assetId || '');
      const effC = getEffectiveContract(agv.part);
      const slotPos = effC?.traits?.slots?.[0]?.pos_m;
      const isDeckBot = aid.startsWith('VEH_AMR_') || aid.includes('UNDERRIDE');
      const liftScale = isDeckBot ? 0.32 : (aid.includes('PALLET_JACK') ? 0.45 : 1.0);
      const forkDist = agv.frontAxis === '+X'
        ? 0.85
        : (Array.isArray(slotPos) ? Number(slotPos[2] || 0) : 0.52);
      const slotY = Array.isArray(slotPos) ? Number(slotPos[1] || 0.18) : 0.20;
      pushVisEntry(
        curVisLvId,
        this._itemGeo,
        this._getStageMaterial(agv.carryingCargo.stage || 'OK'),
        agv.curPosM.x + fwdX * forkDist,
        agv.curPosM.y + slotY + 0.12 + (agv.liftAction || 0.22) * liftScale,
        agv.curPosM.z + fwdZ * forkDist,
        agv.yawRad,
        2.3, 5.2, 2.3,
        true
      );
    }

    // Các kiện hàng 5S fallback (chỉ vẽ khối giả nếu chưa có Pallet / Bàn kệ 3D thật đặt tại ô đích)
    if (!hasRealMovedCargo && !this.deliveredGroup?.children?.length) {
      for (const fm of this.store.factory.floorMarkings || []) {
        curVisLvId = fm.levelId || 'lv-1';
        if (!useInstSimBatch && !this._isLevelShownInView(curVisLvId)) continue;
        const delivered = this.vehicleFlow.zoneDeliveredCounts.get(fm.id) || 0;
        if (delivered <= 0) continue;
        const lvY = this._getRealLevelElevMm(curVisLvId) * 0.001;
        const cols = Math.max(1, Math.min(4, Math.floor((fm.w * 0.001) / 0.72)));
        const rows = Math.max(1, Math.min(3, Math.floor((fm.d * 0.001) / 0.72)));
        const showStacks = Math.min(delivered, cols * rows * 2);
        const stageMat = this._getStageMaterial(fm.markingType === 'red_ng' ? 'NG' : 'OK');
        for (let k = 0; k < showStacks; k++) {
          const layer = Math.floor(k / (cols * rows));
          const rem = k % (cols * rows);
          const r = Math.floor(rem / cols);
          const c = rem % cols;
          const px = (fm.x * 0.001) + ((c + 0.5) / cols) * (fm.w * 0.001);
          const pz = (fm.y * 0.001) + ((r + 0.5) / rows) * (fm.d * 0.001);
          pushVisEntry(curVisLvId, this._itemGeo, stageMat, px, lvY + 0.16 + layer * 0.30, pz, 0, 2.4, 5.4, 2.4, true);
        }
      }
    }

    if (useInstSimBatch) {
      // Gom nhóm toàn bộ sản phẩm / Jig / linh kiện SMD theo (levelId, workshopId, geo, mat) bằng THREE.InstancedMesh:
      // Cắt giảm từ hàng nghìn Mesh lẻ xuống ~10-20 draw calls và 0 cấp phát bộ nhớ trên mỗi khung hình,
      // đồng thời giữ nguyên tương thích 60 FPS với hiệu ứng Tách tầng / Tách xưởng 3D (syncSimChild trượt nhóm con theo userData).
      if (!this._instSimGroups) this._instSimGroups = new Map();
      if (!this._nextBatchUid) this._nextBatchUid = 1;
      const getBatchId = (obj) => obj._simBatchId || (obj._simBatchId = ++this._nextBatchUid);

      // Ẩn các Mesh đơn lẻ cũ nếu từng chuyển chế độ
      for (let i = 0; i < simGroup.children.length; i++) {
        const ch = simGroup.children[i];
        if (!ch.userData?._isInstSimSpatialGroup) ch.visible = false;
      }

      for (const spRec of this._instSimGroups.values()) {
        spRec.activeEntries = 0;
        spRec.ptMode = 'hidden';
        for (const b of spRec.batches.values()) {
          b.count = 0;
        }
      }

      const isUnexplodedNormal = Boolean(
        !this.store?.floorPickerOpen &&
        !this.store?._explodedLevels &&
        !((this.store?.explodeProgress || 0) > 0.001) &&
        this.store?.spatialScopeMode !== 'workshop' &&
        !this.store?.workshopCustomFlags
      );
      const fastLvSpatial = isUnexplodedNormal ? (this._syncFastLvSpatial || (this._syncFastLvSpatial = new Map())) : null;
      if (fastLvSpatial) fastLvSpatial.clear();
      const zeroOff = { dx: 0, dy: 0, dz: 0, workshopId: null };

      for (let i = 0; i < entryCount; i++) {
        const ent = entryPool[i];
        const lvId = ent.levelId || 'lv-1';
        let ptMode = 'full';
        let spOff = zeroOff;
        if (fastLvSpatial) {
          let lvRec = fastLvSpatial.get(lvId);
          if (!lvRec) {
            const wsList = this.store?.getWorkshopsForLevel ? this.store.getWorkshopsForLevel(lvId) : null;
            if (!wsList || wsList.length <= 1) {
              const mode = this.store?.getLevelDisplayMode ? this.store.getLevelDisplayMode(lvId) : 'full';
              lvRec = { single: true, ptMode: mode, spOff: { dx: 0, dy: 0, dz: 0, workshopId: wsList?.[0]?.id || null } };
            } else {
              lvRec = { single: false };
            }
            fastLvSpatial.set(lvId, lvRec);
          }
          if (lvRec.single) {
            ptMode = lvRec.ptMode;
            spOff = lvRec.spOff;
            if (ptMode === 'hidden') continue;
          } else {
            const rxMm = ent.px * 1000;
            const rzMm = ent.pz * 1000;
            ptMode = this.store?.getSpatialPointDisplayMode
              ? this.store.getSpatialPointDisplayMode(lvId, rxMm, rzMm)
              : (this.store?.getLevelDisplayMode ? this.store.getLevelDisplayMode(lvId) : 'full');
            if (ptMode === 'hidden') continue;
            spOff = this.store?.getSpatialPointExplodeOffsetMm
              ? this.store.getSpatialPointExplodeOffsetMm(lvId, rxMm, rzMm)
              : zeroOff;
          }
        } else {
          const rxMm = ent.px * 1000;
          const rzMm = ent.pz * 1000;
          ptMode = this.store?.getSpatialPointDisplayMode
            ? this.store.getSpatialPointDisplayMode(lvId, rxMm, rzMm)
            : (this.store?.getLevelDisplayMode ? this.store.getLevelDisplayMode(lvId) : 'full');
          spOff = this.store?.getSpatialPointExplodeOffsetMm
            ? this.store.getSpatialPointExplodeOffsetMm(lvId, rxMm, rzMm)
            : { dx: 0, dy: this.store?.getLevelExplodeOffsetMm ? this.store.getLevelExplodeOffsetMm(lvId) : 0, dz: 0, workshopId: null };
        }
        const wsId = spOff.workshopId || '';
        const spKey = `${lvId}|${wsId}`;
        let spRec = this._instSimGroups.get(spKey);
        if (!spRec) {
          const grp = new THREE.Group();
          grp.userData = {
            _isInstSimSpatialGroup: true,
            _hasActiveSimEntries: false,
            levelId: lvId,
            workshopId: wsId || null,
            baseRealX: 0,
            baseRealY: 0,
            baseRealZ: 0
          };
          simGroup.add(grp);
          spRec = { group: grp, batches: new Map(), activeEntries: 0, ptMode };
          this._instSimGroups.set(spKey, spRec);
        } else if (spRec.group.parent !== simGroup) {
          simGroup.add(spRec.group);
        }
        if (spRec.activeEntries === 0) {
          spRec.group.position.set(spOff.dx * 0.001, spOff.dy * 0.001, spOff.dz * 0.001);
          spRec.ptMode = ptMode;
        } else if (ptMode === 'full') {
          spRec.ptMode = 'full';
        } else if (ptMode === 'ghost' && spRec.ptMode === 'hidden') {
          spRec.ptMode = 'ghost';
        }
        spRec.activeEntries += 1;

        const bKey = getBatchId(ent.geo) * 65536 + getBatchId(ent.mat);
        let batch = spRec.batches.get(bKey);
        if (!batch) {
          batch = { geo: ent.geo, mat: ent.mat, castShadow: ent.castShadow !== false, list: [], count: 0, instMesh: null, capacity: 0 };
          spRec.batches.set(bKey, batch);
        }
        batch.list[batch.count++] = ent;
      }

      const allowShadows = !this.store.ecoMode;
      const pickerOpen = Boolean(this.store?.floorPickerOpen);
      for (const spRec of this._instSimGroups.values()) {
        if (spRec.activeEntries === 0) {
          spRec.group.userData._hasActiveSimEntries = false;
          spRec.group.visible = false;
          continue;
        }
        spRec.group.userData._hasActiveSimEntries = true;
        spRec.group.visible = pickerOpen ? (spRec.ptMode !== 'hidden') : (spRec.ptMode === 'full');
        for (const batch of spRec.batches.values()) {
          const n = batch.count;
          if (n === 0) {
            if (batch.instMesh) {
              batch.instMesh.visible = false;
              batch.instMesh.count = 0;
            }
            continue;
          }
          if (!batch.instMesh || batch.capacity < n) {
            if (batch.instMesh) {
              spRec.group.remove(batch.instMesh);
              batch.instMesh.dispose?.();
            }
            let cap = Math.max(64, batch.capacity || 64);
            while (cap < n) cap *= 2;
            const inst = new THREE.InstancedMesh(batch.geo, batch.mat, cap);
            if (inst.instanceMatrix?.setUsage && THREE.DynamicDrawUsage) {
              inst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
            }
            inst.frustumCulled = false;
            spRec.group.add(inst);
            batch.instMesh = inst;
            batch.capacity = cap;
          }
          const inst = batch.instMesh;
          inst.visible = true;
          inst.count = n;
          inst.castShadow = allowShadows && batch.castShadow;
          inst.receiveShadow = allowShadows;
          const arr = inst.instanceMatrix.array;
          const list = batch.list;
          for (let k = 0; k < n; k++) {
            const e = list[k];
            const c = Math.cos(e.rotY);
            const s = Math.sin(e.rotY);
            const rz = e.rotZ || 0;
            const o = k * 16;
            if (Math.abs(rz) < 1e-4) {
              arr[o] = c * e.sx;
              arr[o + 1] = 0;
              arr[o + 2] = -s * e.sx;
              arr[o + 3] = 0;
              arr[o + 4] = 0;
              arr[o + 5] = e.sy;
              arr[o + 6] = 0;
              arr[o + 7] = 0;
              arr[o + 8] = s * e.sz;
              arr[o + 9] = 0;
              arr[o + 10] = c * e.sz;
              arr[o + 11] = 0;
            } else {
              const cz = Math.cos(rz);
              const sz = Math.sin(rz);
              arr[o] = c * cz * e.sx;
              arr[o + 1] = sz * e.sx;
              arr[o + 2] = -s * cz * e.sx;
              arr[o + 3] = 0;
              arr[o + 4] = -c * sz * e.sy;
              arr[o + 5] = cz * e.sy;
              arr[o + 6] = s * sz * e.sy;
              arr[o + 7] = 0;
              arr[o + 8] = s * e.sz;
              arr[o + 9] = 0;
              arr[o + 10] = c * e.sz;
              arr[o + 11] = 0;
            }
            arr[o + 12] = e.px;
            arr[o + 13] = e.py;
            arr[o + 14] = e.pz;
            arr[o + 15] = 1;
          }
          inst.instanceMatrix.needsUpdate = true;
        }
      }
    } else {
      while (simGroup.children.length < entryCount) {
        const m = new THREE.Mesh(this._itemGeo, this._getStageMaterial('A0'));
        m.castShadow = true;
        m.receiveShadow = true;
        simGroup.add(m);
      }

      for (let i = 0; i < simGroup.children.length; i++) {
        const mesh = simGroup.children[i];
        if (i >= entryCount) {
          mesh.visible = false;
          continue;
        }
        const ent = entryPool[i];
        const lvId = ent.levelId || 'lv-1';
        const spOff = this.store?.getSpatialPointExplodeOffsetMm
          ? this.store.getSpatialPointExplodeOffsetMm(lvId, ent.px * 1000, ent.pz * 1000)
          : { dx: 0, dy: this.store?.getLevelExplodeOffsetMm ? this.store.getLevelExplodeOffsetMm(lvId) : 0, dz: 0, workshopId: null };
        const ptMode = this.store?.getSpatialPointDisplayMode
          ? this.store.getSpatialPointDisplayMode(lvId, ent.px * 1000, ent.pz * 1000)
          : (this.store?.getLevelDisplayMode ? this.store.getLevelDisplayMode(lvId) : 'full');
        mesh.userData.levelId = lvId;
        mesh.userData.workshopId = spOff.workshopId || null;
        mesh.userData.baseRealX = ent.px;
        mesh.userData.baseRealY = ent.py;
        mesh.userData.baseRealZ = ent.pz;
        mesh.geometry = ent.geo;
        mesh.material = ent.mat;
        mesh.position.set(ent.px + spOff.dx * 0.001, ent.py + spOff.dy * 0.001, ent.pz + spOff.dz * 0.001);
        mesh.rotation.order = 'YXZ';
        mesh.rotation.set(0, ent.rotY, ent.rotZ || 0);
        mesh.scale.set(ent.sx, ent.sy, ent.sz);
        mesh.castShadow = !this.store.ecoMode && ent.castShadow !== false;
        mesh.visible = ptMode !== 'hidden';
      }
    }
    if (this.deliveredGroup?.children?.length) {
      for (const ch of this.deliveredGroup.children) {
        const lvId = ch.userData?.levelId || 'lv-1';
        const rxMm = Number.isFinite(ch.userData?.baseRealX) ? ch.userData.baseRealX * 1000 : 0;
        const rzMm = Number.isFinite(ch.userData?.baseRealZ) ? ch.userData.baseRealZ * 1000 : 0;
        const spOff = this.store?.getSpatialPointExplodeOffsetMm
          ? this.store.getSpatialPointExplodeOffsetMm(lvId, rxMm, rzMm)
          : { dx: 0, dy: this.store?.getLevelExplodeOffsetMm ? this.store.getLevelExplodeOffsetMm(lvId) : 0, dz: 0 };
        if (Number.isFinite(ch.userData?.baseRealX)) ch.position.x = ch.userData.baseRealX + spOff.dx * 0.001;
        if (Number.isFinite(ch.userData?.baseRealY)) ch.position.y = ch.userData.baseRealY + spOff.dy * 0.001;
        if (Number.isFinite(ch.userData?.baseRealZ)) ch.position.z = ch.userData.baseRealZ + spOff.dz * 0.001;
        const ptMode = this.store?.getSpatialPointDisplayMode
          ? this.store.getSpatialPointDisplayMode(lvId, rxMm, rzMm)
          : (this._isLevelShownInView(lvId) ? 'full' : 'hidden');
        ch.visible = this.store?.floorPickerOpen ? (ptMode !== 'hidden') : (ptMode === 'full');
      }
    }
  }

  getMetrics() {
    const useWarmup = Boolean(this._warmupCompleted && this._warmupSnap);
    const snap = useWarmup ? this._warmupSnap : null;
    const measTime = useWarmup ? Math.max(0, this.simTime - snap.simTime) : this.simTime;
    const measCompleted = useWarmup ? Math.max(0, this.completed - snap.completed) : this.completed;
    const measInput = useWarmup ? Math.max(0, this.inputTotal - snap.inputTotal) : this.inputTotal;
    const measTest = useWarmup ? Math.max(0, this.testTotal - snap.testTotal) : this.testTotal;
    const measNg = useWarmup ? Math.max(0, this.ngTotal - snap.ngTotal) : this.ngTotal;
    const measJigs = useWarmup ? Math.max(0, this.jigsReleased - snap.jigsReleased) : this.jigsReleased;
    const measHrs = measTime / 3600;
    const tph = measTime < 0.5
      ? 0
      : (measHrs > 0.002 ? Math.round(measCompleted / measHrs) : Math.round((measCompleted / Math.max(1, measTime)) * 3600));

    const classifyRootCause = (pct) => {
      if ((pct.down || 0) >= 15) return 'down';
      if ((pct.blocked || 0) >= 20 && pct.blocked >= pct.starved) return 'blocked';
      if ((pct.starved || 0) >= 25) return 'starved';
      return 'busy';
    };

    const stations = [];
    for (const src of this.sources) {
      const n = this.nodes.get(src.partId);
      if (!n) continue;
      const srcCnt = this.containers.get(src.partId);
      const ns = snap?.nodeSnap?.get(n.part.id);
      stations.push({
        id: n.part.id,
        name: n.part.name || 'Máy cấp phôi',
        code: 'FEED',
        kind: 'input',
        simLineKey: n.simLineKey || '',
        simLineCode: n.simLineCode || '',
        ct: Number(src.cycleSec || this._getLivePitch(n).pitchSec),
        count: Math.max(0, (n.spawnedCount || 0) - (ns?.spawnedCount || 0)),
        status: !srcCnt || srcCnt.storedCount <= 0 ? 'Hết phôi' : (n.beltStopped ? 'Dừng băng' : (n.part.useJig ? 'Cấp + Jig' : 'Đang cấp'))
      });
    }
    for (const op of this.operators) {
      const role = op.role || 'station';
      const code = role === 'output' ? 'OUT' : role === 'input' ? 'IN' : role === 'packing' ? 'PACK' : (op.part.stationCode || (role === 'test' ? 'T1' : 'A1'));
      const os = snap?.opSnap?.get(op.part.id);
      const wWork = Math.max(0, ((op.workTimeSec || 0) + (op.pickPlaceTimeSec || 0)) - ((os?.workTimeSec || 0) + (os?.pickPlaceTimeSec || 0)));
      const wWalk = Math.max(0, (op.walkTimeSec || 0) - (os?.walkTimeSec || 0));
      const wStarved = Math.max(0, (op.starvedTimeSec || 0) - (os?.starvedTimeSec || 0));
      const wBlocked = Math.max(0, (op.blockedTimeSec || 0) - (os?.blockedTimeSec || 0));
      const wDown = Math.max(0, (op.downTimeSec || 0) - (os?.downTimeSec || 0));
      const statePct = computeStatePct(wWork, wWalk, wStarved, wBlocked, wDown);
      stations.push({
        id: op.part.id,
        name: op.part.name || `OP ${code}`,
        code,
        kind: role,
        isOperator: true,
        simLineKey: op.simLineKey || '',
        simLineCode: op.simLineCode || '',
        ct: Number(op.part.cycleTimeSec || op.cfg.cycle_time_s || 2.0),
        efficiencyPct: Number(op.part.efficiencyPct ?? 100),
        failRatePct: Number(op.part.failRatePct ?? 0),
        walkTimeSec: Math.round(wWalk * 10) / 10,
        pickPlaceTimeSec: Math.round(Math.max(0, (op.pickPlaceTimeSec || 0) - (os?.pickPlaceTimeSec || 0)) * 10) / 10,
        workTimeSec: Math.round(Math.max(0, (op.workTimeSec || 0) - (os?.workTimeSec || 0)) * 10) / 10,
        stateSec: {
          work: Math.round(wWork * 10) / 10,
          walk: Math.round(wWalk * 10) / 10,
          starved: Math.round(wStarved * 10) / 10,
          blocked: Math.round(wBlocked * 10) / 10,
          down: Math.round(wDown * 10) / 10,
          total: Math.round((wWork + wWalk + wStarved + wBlocked + wDown) * 10) / 10
        },
        statePct,
        rootCause: classifyRootCause(statePct),
        count: Math.max(0, (op.opDone || 0) - (os?.opDone || 0)),
        status: op.state === 'IDLE' ? 'Chờ' : op.state
      });
    }
    for (const [tsKey, ts] of this.testStations.entries()) {
      if (ts.isSecondaryBay) continue;
      const ts2 = this.testStations.get(`${ts.part.id}::lane2`) || null;
      const tss = snap?.tsSnap?.get(tsKey);
      const tss2 = ts2 ? snap?.tsSnap?.get(`${ts.part.id}::lane2`) : null;
      const rawBusy = (ts.busyTimeSec || 0) - (tss?.busyTimeSec || 0);
      const rawBusy2 = ts2 ? Math.max(0, (ts2.busyTimeSec || 0) - (tss2?.busyTimeSec || 0)) : 0;
      const mAct = Math.max(0, (ts.activeTimeSec || 0) - (tss?.activeTimeSec || 0));
      const mBusy = ts2 ? Math.min(mAct || (rawBusy + rawBusy2), Math.max(rawBusy, rawBusy2, (rawBusy + rawBusy2) * 0.65)) : Math.max(0, rawBusy);
      const mDown = Math.max(0, (ts.downTimeSec || 0) - (tss?.downTimeSec || 0));
      const mBlocked = ts2
        ? Math.max(0, Math.min(mAct - mBusy - mDown, ((ts.blockedTimeSec || 0) - (tss?.blockedTimeSec || 0) + (ts2.blockedTimeSec || 0) - (tss2?.blockedTimeSec || 0)) * 0.5))
        : Math.max(0, (ts.blockedTimeSec || 0) - (tss?.blockedTimeSec || 0));
      const mStarved = ts2
        ? Math.max(0, mAct - mBusy - mBlocked - mDown)
        : Math.max(0, (ts.starvedTimeSec || 0) - (tss?.starvedTimeSec || 0));
      const statePct = computeStatePct(mBusy, 0, mStarved, mBlocked, mDown);
      const combinedCount = Math.max(0, (ts.testedCount || 0) - (tss?.testedCount || 0)) +
        (ts2 ? Math.max(0, (ts2.testedCount || 0) - (tss2?.testedCount || 0)) : 0);
      const anyTesting = ts.state === 'TESTING' || ts2?.state === 'TESTING';
      const anyWaitUnload = ts.state === 'DONE_WAIT_UNLOAD' || ts2?.state === 'DONE_WAIT_UNLOAD';
      stations.push({
        id: ts.part.id,
        name: ts.part.name || (ts.isTestMachine ? `Máy Test ${ts.code}` : `Máy Offline ${ts.code}`),
        code: `${ts.isTestMachine ? '🧪' : '⚙'}${ts.code}`,
        kind: ts.isTestMachine ? 'test' : 'station',
        isMachine: true,
        simLineKey: ts.simLineKey || '',
        simLineCode: ts.simLineCode || '',
        ct: Math.round((ts.handlingTimeSec + ts.testTimeSec) * 10) / 10,
        efficiencyPct: Number(ts.part.efficiencyPct ?? ts.efficiencyPct ?? 100),
        failRatePct: Number(ts.part.failRatePct ?? ts.failRatePct ?? 0),
        walkTimeSec: 0,
        stateSec: {
          work: Math.round(mBusy * 10) / 10,
          walk: 0,
          starved: Math.round(mStarved * 10) / 10,
          blocked: Math.round(mBlocked * 10) / 10,
          down: Math.round(mDown * 10) / 10,
          total: Math.round((mBusy + mStarved + mBlocked + mDown) * 10) / 10
        },
        statePct,
        rootCause: classifyRootCause(statePct),
        isDown: Boolean(ts.isDown),
        downCount: Math.max(0, (ts.downCount || 0) - (tss?.downCount || 0)),
        count: combinedCount,
        status: ts.isDown
          ? 'Sự cố bảo trì (MTTR)'
          : anyTesting
            ? (ts.isTestMachine ? 'Đang test' : 'Đang chạy Offline')
            : anyWaitUnload
              ? 'Chờ lấy ra'
              : 'Offline · Sẵn sàng'
      });
    }
    for (const rb of this.robots) {
      if (!rb.targetConveyorId) continue;
      stations.push({
        id: rb.part.id,
        name: rb.part.name || 'Robot Gắp Jig',
        code: 'RBT',
        kind: 'station',
        simLineKey: rb.simLineKey || '',
        simLineCode: rb.simLineCode || '',
        ct: 0.55,
        walkTimeSec: 0,
        count: rb.opDone || 0,
        status: rb.state === 'IDLE' ? 'Chờ' : 'Gắp chuyển'
      });
    }
    for (const n of this.nodes.values()) {
      if (n.processor && !this.testStations.has(n.part.id)) {
        const mCode = String(n.part.testCode || n.part.stationCode || 'MCH').trim();
        const rawCt = Number(n.part.cycleTimeSec || n.part.testTimeSec || n.processor.cycle_time_s || 2.0);
        const ns = snap?.nodeSnap?.get(n.part.id);
        const mBusy = Math.max(0, (n.busyTimeSec || 0) - (ns?.busyTimeSec || 0));
        const mStarved = Math.max(0, (n.starvedTimeSec || 0) - (ns?.starvedTimeSec || 0));
        const mBlocked = Math.max(0, (n.blockedTimeSec || 0) - (ns?.blockedTimeSec || 0));
        const mDown = Math.max(0, (n.downTimeSec || 0) - (ns?.downTimeSec || 0));
        const statePct = computeStatePct(mBusy, 0, mStarved, mBlocked, mDown);
        stations.push({
          id: n.part.id,
          name: n.part.name || 'Máy tự động Inline',
          code: mCode,
          kind: n.isTestMachine ? 'test' : 'station',
          isMachine: true,
          simLineKey: n.simLineKey || '',
          simLineCode: n.simLineCode || '',
          ct: Math.round(rawCt * 10) / 10,
          efficiencyPct: Number(n.part.efficiencyPct ?? 100),
          failRatePct: Number(n.part.failRatePct ?? 0),
          walkTimeSec: 0,
          stateSec: {
            work: Math.round(mBusy * 10) / 10,
            walk: 0,
            starved: Math.round(mStarved * 10) / 10,
            blocked: Math.round(mBlocked * 10) / 10,
            down: Math.round(mDown * 10) / 10,
            total: Math.round((mBusy + mStarved + mBlocked + mDown) * 10) / 10
          },
          statePct,
          rootCause: classifyRootCause(statePct),
          isDown: Boolean(n.isDown),
          downCount: Math.max(0, (n.downCount || 0) - (ns?.downCount || 0)),
          count: Math.max(0, (n.testedCount || 0) - (ns?.testedCount || 0)),
          status: n.isDown ? 'Sự cố bảo trì (MTTR)' : (n.statusNote || 'Inline · Tự động')
        });
      }
    }

    const computeOee = (stList, okOut, ngOut) => {
      const tracked = stList.filter(s => s.stateSec && s.stateSec.total > 0.1);
      const totActive = tracked.reduce((a, s) => a + s.stateSec.total, 0);
      const totDown = tracked.reduce((a, s) => a + s.stateSec.down, 0);
      const totWorkWalk = tracked.reduce((a, s) => a + s.stateSec.work + s.stateSec.walk, 0);
      const avail = totActive > 0 ? Math.max(0, Math.min(1, (totActive - totDown) / totActive)) : 1;
      const runSec = Math.max(0.1, totActive - totDown);
      const perf = totActive > 0 ? Math.max(0, Math.min(1, totWorkWalk / runSec)) : 0;
      const totalProduced = Math.max(0, okOut + ngOut);
      const qual = totalProduced > 0 ? Math.max(0, Math.min(1, okOut / totalProduced)) : 1;
      return {
        availabilityPct: Math.round(avail * 1000) / 10,
        performancePct: Math.round(perf * 1000) / 10,
        qualityPct: Math.round(qual * 1000) / 10,
        oeePct: Math.round(avail * perf * qual * 1000) / 10
      };
    };

    const containers = [];
    for (const cnt of this.containers.values()) {
      const eff = this.getEffectiveContainerCount(cnt);
      const countVal = eff.totalStored;
      const childTag = eff.childCount > 0 ? ` (${eff.childCount} thùng)` : '';
      const status = cnt.carriedByAgvId
        ? `Xe đang chở (${countVal}/${cnt.capacity})`
        : cnt.movedAway
          ? (cnt.statusText || `Đã tập kết (${countVal}/${cnt.capacity})`)
          : cnt.role === 'input' && countVal <= 0
            ? `Hết (0/${cnt.capacity})${childTag} · Dừng`
            : cnt.role === 'jig' && countVal <= 0
              ? `Hết Jig (0/${cnt.capacity}) · Chờ hồi`
              : cnt.role === 'output' && countVal >= cnt.capacity
                ? `Đầy (${cnt.capacity}/${cnt.capacity})${childTag} · Chờ xe`
                : `${countVal}/${cnt.capacity}${childTag}`;
      containers.push({
        id: cnt.part.id,
        name: cnt.part.name || cnt.part.code,
        role: cnt.role,
        simLineKey: cnt.simLineKey || '',
        simLineCode: cnt.simLineCode || '',
        storedCount: countVal,
        capacity: cnt.capacity,
        childCount: eff.childCount,
        batches: cnt.role === 'input' ? cnt.refillBatches : cnt.fullBatches,
        status
      });
    }

    // Tổng hợp sản lượng tách biệt theo từng chuyền (chọn chuyền nào xem đúng sản lượng chuyền đó!)
    const lineMetaMap = new Map();
    for (const pl of (this.lineIndex?.productionLines || [])) {
      if (!pl?.lineKey) continue;
      lineMetaMap.set(pl.lineKey, { key: pl.lineKey, code: pl.lineCode || pl.lineKey, isAutoUnnamed: Boolean(pl.isAutoUnnamed) });
    }
    for (const st of stations) {
      if (st.simLineKey && !lineMetaMap.has(st.simLineKey)) {
        lineMetaMap.set(st.simLineKey, { key: st.simLineKey, code: st.simLineCode || st.simLineKey, isAutoUnnamed: false });
      }
    }
    for (const lk of this._lineStats.keys()) {
      if (lk && !lineMetaMap.has(lk)) {
        lineMetaMap.set(lk, { key: lk, code: lk, isAutoUnnamed: false });
      }
    }
    const lines = [...lineMetaMap.values()];
    const stationsByLine = new Map();
    for (let i = 0; i < stations.length; i++) {
      const s = stations[i];
      const lk = s.simLineKey;
      if (!lk) continue;
      let bucket = stationsByLine.get(lk);
      if (!bucket) {
        bucket = [];
        stationsByLine.set(lk, bucket);
      }
      bucket.push(s);
    }
    const containersByLine = new Map();
    for (let i = 0; i < containers.length; i++) {
      const c = containers[i];
      const lk = c.simLineKey;
      if (!lk) continue;
      let bucket = containersByLine.get(lk);
      if (!bucket) {
        bucket = [];
        containersByLine.set(lk, bucket);
      }
      bucket.push(c);
    }
    const opCountByLine = new Map();
    for (let i = 0; i < this.operators.length; i++) {
      const lk = this.operators[i].simLineKey;
      if (lk) opCountByLine.set(lk, (opCountByLine.get(lk) || 0) + 1);
    }
    const wipByLine = new Map();
    for (let i = 0; i < this.items.length; i++) {
      const lk = this.items[i].simLineKey || '';
      wipByLine.set(lk, (wipByLine.get(lk) || 0) + 1);
    }

    const byLine = {};
    for (const ln of lines) {
      const rec = this._lineStats.get(ln.key) || { inputTotal: 0, testTotal: 0, ngTotal: 0, outputTotal: 0, jigsReleased: 0 };
      const lSnap = snap?.lineSnap?.get(ln.key) || { inputTotal: 0, testTotal: 0, ngTotal: 0, outputTotal: 0, jigsReleased: 0 };
      const lOut = Math.max(0, (rec.outputTotal || 0) - (lSnap.outputTotal || 0));
      const lNg = Math.max(0, (rec.ngTotal || 0) - (lSnap.ngTotal || 0));
      const lnStations = stationsByLine.get(ln.key) || [];
      const lnContainers = containersByLine.get(ln.key) || [];
      const lnOps = opCountByLine.get(ln.key) || 0;
      const lnWip = wipByLine.get(ln.key) || 0;
      const lnTph = measTime < 0.5
        ? 0
        : (measHrs > 0.002 ? Math.round(lOut / measHrs) : Math.round((lOut / Math.max(1, measTime)) * 3600));
      byLine[ln.key] = {
        lineKey: ln.key,
        lineCode: ln.code,
        summary: {
          inputTotal: Math.max(0, (rec.inputTotal || 0) - (lSnap.inputTotal || 0)),
          testTotal: Math.max(0, (rec.testTotal || 0) - (lSnap.testTotal || 0)),
          ngTotal: lNg,
          outputTotal: lOut,
          jigsReleased: Math.max(0, (rec.jigsReleased || 0) - (lSnap.jigsReleased || 0)),
          opCount: lnOps,
          wip: lnWip,
          throughputPerHour: lnTph,
          oee: computeOee(lnStations, lOut, lNg)
        },
        stations: lnStations,
        containers: lnContainers
      };
    }

    const fleet = this.vehicleFlow.getFleetReport(this.simTime, this.agvs, this.containers);
    if (useWarmup && measTime >= 1 && fleet?.vehicles) {
      const agvById = new Map();
      for (let i = 0; i < this.agvs.length; i++) {
        const a = this.agvs[i];
        if (a?.part?.id) agvById.set(a.part.id, a);
      }
      let totBusyPost = 0;
      let totTripsPost = 0;
      for (const v of fleet.vehicles) {
        const as = snap.agvSnap?.get(v.id);
        const liveA = agvById.get(v.id);
        if (as && liveA) {
          const dTrips = Math.max(0, (liveA.trips || 0) - as.trips);
          const dDist = Math.max(0, (liveA.distanceM || 0) - as.distanceM);
          const dBusy = Math.max(0, (liveA.busyTimeSec || 0) - as.busyTimeSec);
          v.trips = dTrips;
          v.distanceM = Math.round(dDist);
          v.utilizationPct = Math.min(100, Math.round((dBusy / measTime) * 100));
          totBusyPost += dBusy;
          totTripsPost += dTrips;
        }
      }
      const postBatches = Math.max(0, (this.vehicleFlow.totalTrips || 0) - (snap.vfTotalTrips || 0)) + (fleet.waitingContainersNow || 0);
      const postAvgCycle = totBusyPost > 1 ? Math.round((totBusyPost / Math.max(1, totTripsPost)) * 10) / 10 : fleet.avgTripCycleSec;
      const postDemandHr = measTime >= 3 ? Math.round((postBatches / measTime) * 3600 * 10) / 10 : 0;
      fleet.avgTripCycleSec = postAvgCycle;
      fleet.demandTripsPerHour = postDemandHr;
      fleet.recommendedVehicles = postBatches > 0 ? Math.max(1, Math.ceil((postDemandHr * postAvgCycle) / (3600 * 0.85))) : 0;
      fleet.avgFleetUtilPct = this.agvs.length ? Math.min(100, Math.round((totBusyPost / (this.agvs.length * measTime)) * 100)) : 0;
    }

    const factoryOee = computeOee(stations, measCompleted, measNg);

    return {
      running: this.running,
      speed: this.speed,
      simTime: this.simTime,
      measuredTimeSec: measTime,
      spawned: this.spawned,
      inputTotal: measInput,
      testTotal: measTest,
      ngTotal: measNg,
      completed: measCompleted,
      rawCompleted: this.completed,
      opCount: this.operators.length,
      opCompleted: useWarmup ? Math.max(0, this.opCompleted - snap.opCompleted) : this.opCompleted,
      jigsReleased: measJigs,
      bypassedCount: this.bypassedCount,
      droppedCount: useWarmup ? Math.max(0, this.droppedCount - snap.droppedCount) : this.droppedCount,
      wip: this.items.length,
      throughputPerHour: tph,
      oee: factoryOee,
      warmup: {
        enabled: this.simConfig.warmupSec > 0,
        warmupSec: this.simConfig.warmupSec,
        active: this.simConfig.warmupSec > 0 && !this._warmupCompleted,
        completed: this._warmupCompleted,
        measuredSec: Math.round(measTime * 10) / 10
      },
      simConfig: this.getSimConfig(),
      fastForward: { ...this._fastForwardState },
      blockedCount: this.blockedCount,
      sensorStoppedCount: this.sensorStoppedCount,
      stopperEngaged: this.isAnyStopperEngaged(),
      linkCount: this.edges.size,
      nodeCount: this.nodes.size,
      lowStockAlerts: this.lowStockAlerts,
      report: {
        summary: {
          inputTotal: measInput,
          testTotal: measTest,
          ngTotal: measNg,
          outputTotal: measCompleted,
          jigsReleased: measJigs,
          opCount: this.operators.length,
          throughputPerHour: tph,
          oee: factoryOee
        },
        stations,
        containers,
        lines,
        byLine,
        fleet,
        crowd: {
          groupCount: this.crowdFlow?.groups?.length || 0,
          agentCount: this.crowdFlow?.agents?.length || 0,
          groups: (this.crowdFlow?.groups || []).map(g => ({
            id: g.id,
            code: g.code,
            count: g.count,
            departedCount: g.departedCount,
            arrivedFinalCount: g.arrivedFinalCount,
            status: g.statusText
          })),
          pins: Array.from(this.crowdFlow?.pinStats?.values?.() || [])
        }
      }
    };
  }
}
