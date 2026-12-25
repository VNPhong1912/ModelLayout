// ==========================================================================
// Quản lý Trạng thái Trung tâm, Undo/Redo, Isolate/X-Ray & Lưu Tự Động
// ==========================================================================

import { CAD_LAYERS, DEFAULT_PART_CATALOG } from './catalog.js';
import { createMegaSampleFactory, createBlankFactory, createPartFromTemplate, createProjectFromTemplate, ensureMultiFloorSchema, uid } from './schema.js';
import { defToTemplate } from './library.js';
import {
  contractToTemplate,
  buildRoutingFromOperators,
  buildLineRoutingsFromOperators,
  buildLineZonesIndex,
  computeTaktSecFromUph,
  getLineTargetUphAtPoint,
  applyLineTargetUphToParts,
  isCycleTimeControllablePart,
  isTestLikeMachinePart,
  normalizeLabelKey,
  splitLabelList,
  isVehicleCapablePart,
  isOpPartContract,
  isCrowdGroupPart,
  isWaypointPinPart,
  isElevatorPart,
  isMultiPurposeOpPart
} from './assetContract.js';
import {
  getPartSupportSurfaces,
  worldToPartLocal2D,
  partLocalToWorld2D,
  isStairPart,
  isTrashChutePart,
  getStairGeometryMetrics,
  getSlabPolys,
  pointInSlab2D,
  booleanOpSlabPolys,
  slabPolysOverlapOrTouch,
  transformSlabPolys
} from './snap.js';
import { isPalletLikePart, buildVehicleRoutingFromScene, ensureVehicleRoutingGraph } from '../sim/vehicleFlow.js';
import { buildCrowdRoutingFromScene, ensureCrowdRoutingGraph } from '../sim/crowdFlow.js';
import { saveProjectDraftIdb, loadProjectDraftIdb, isIdbDurable } from '../io/idbAssetStore.js';

const STORAGE_KEY = 'web_factory_cad_project_v1';
const isOpPart = (p) => isOpPartContract(p);

export const BATCH_OP_CATALOG_TEMPLATE = {
  tplId: 'opr-batch-multi-01',
  assetId: 'OPR_BATCH_MULTI_01',
  isBatchOp: true,
  groupId: 7,
  domain: 'station',
  shape: 'operator',
  name: 'Nhiều OP (Hàng loạt)',
  shortName: 'Nhiều OP (×N)',
  l: 560,
  w: 440,
  h: 1680,
  color: '#14b8a6',
  opRole: 'station',
  cycleTimeSec: 5,
  traits: { operator: true, batchSpawner: true }
};

export class FactoryStore {
  constructor() {
    this.layers = CAD_LAYERS.map(l => ({ ...l }));
    this.library = [];
    this.libraryById = {};
    this.libraryTemplates = [];
    this.assetContracts = [];
    this.assetById = {};
    this.assetTemplates = [];
    this.showClearance = false;
    this.showPorts = false;
    this.lastClashes = [];
    this.factory = this._loadInitialProject();

    // Trạng thái công cụ & giao diện
    this.activeTool = 'select';       // 'select' | 'pan' | 'place' | 'conveyor' | 'wall' | 'walkway' | 'measure'
    this.placingTemplate = null;      // Part template hoặc Assembly đang chuẩn bị đặt
    this.selectedIds = new Set();
    this.selectedSlabId = null;
    this.selectedMarkingId = null;
    this.selectedPathId = null;
    this.activeZoneId = this.factory.zones[0]?.id || 'zone-a';
    this.activeLineId = this.factory.lines[0]?.id || 'line-01';
    this.activeLevelId = this.factory.levels?.[0]?.id || 'lv-1';
    this.spatialScopeMode = 'level';  // 'level' (tách & thao tác theo Tầng) | 'workshop' (tách & thao tác theo từng Xưởng độc lập chưa gộp)
    this.activeWorkshopId = null;     // ID xưởng đang chọn thao tác ở chế độ 'workshop'
    this.workshopCustomFlags = false; // true khi bật/tắt hiển thị hoặc chạm làm mờ từng xưởng riêng lẻ
    this.levelViewMode = 'cutaway';   // 'cutaway' (ẩn tầng trên + X-Ray 20% khóa click tầng dưới) | 'solo' (chỉ hiện tầng đang chọn) | 'all' (hiện toàn xưởng)
    this._explodedLevels = false;     // true = tách giãn khoảng cách cao độ các tầng để xem xuyên
    this.floorPickerOpen = false;     // true = đang mở chế độ Tách lớp & Chọn tầng 3D tương tác trực tiếp
    this.explodeProgress = 0;         // 0..1 nội suy mượt 60 FPS khoảng cách tách dọc các tầng

    // Bộ lọc "Muốn Show phần nào thì Show phần đó"
    this.isolateTarget = null;        // null | { kind: 'zone'|'line'|'part'|'level', id: string }
    this.xrayMode = true;             // true = các phần khác mờ như kính X-Ray | false = ẩn hẳn
    let savedGfx = 'studio';
    let savedProdStyle = 'pcb_psu';
    try {
      if (typeof localStorage !== 'undefined') {
        const gq = localStorage.getItem('fc_gfx_quality');
        if (gq === 'eco' || gq === 'studio' || gq === 'ultra') savedGfx = gq;
        const ps = localStorage.getItem('fc_prod_visual');
        if (ps === 'pcb_psu' || ps === 'pcb_smt' || ps === 'box_finished') savedProdStyle = ps;
      }
    } catch (_) {}
    this.graphicsQuality = savedGfx;  // 'eco' (Siêu nhẹ i5) | 'studio' (PBR + Shadow ×4 + AO + Glow) | 'ultra' (4K Shadow + Trần phòng sạch)
    this.ecoMode = savedGfx === 'eco';
    this.productVisualStyle = savedProdStyle; // 'pcb_psu' | 'pcb_smt' | 'box_finished'

    // Bắt điểm CAD & Căn chỉnh thông minh kiểu PowerPoint/Excel
    this.smartAlign = true;
    this.cutawayWalls = true;
    this.hideWalls = false;
    this.snapGrid = true;
    this.gridSnapStep = 250;          // 250 mm
    this.snapOrtho = true;
    this.snapPort = true;

    // Lịch sử Undo / Redo, Clipboard nội bộ & Phiên xem mã chia sẻ cách ly tạm thời
    this.undoStack = [];
    this.redoStack = [];
    this._partClipboard = [];
    this.ephemeralShareSession = null; // null | { code, mode: 'view_only' | 'allow_clone', title, updatedAt }
    this._preShareLocalProjectBackup = null;
    this._preShareHadSavedLocal = false;
    this.listeners = new Set();
    this._saveTimer = null;
  }

  isEphemeralShareActive() {
    return Boolean(this.ephemeralShareSession);
  }

  isViewOnlyShareLocked() {
    return Boolean(this.ephemeralShareSession && this.ephemeralShareSession.mode === 'view_only');
  }

  async capturePreShareBackup() {
    if (this.ephemeralShareSession) return;
    const hadLocal = this.hasLocalStorageProject();
    let backupObj = this.factory;
    let hasAnyPersisted = hadLocal;
    try {
      const draft = await loadProjectDraftIdb('autosave');
      if (draft && Array.isArray(draft.parts) && Array.isArray(draft.zones)) {
        const curUpdated = Number(this.factory?.meta?.updatedAt || this.factory?._savedAt || 0);
        const idbUpdated = Number(draft?.meta?.updatedAt || draft?._savedAt || 0);
        const localHasStrippedTiles = (this.factory?.floorTiles || []).some((ft, idx) =>
          !ft?.dataUrl && Boolean(draft?.floorTiles?.[idx]?.dataUrl)
        );
        if (!hadLocal || idbUpdated >= curUpdated || localHasStrippedTiles) {
          backupObj = draft;
        }
        hasAnyPersisted = true;
      }
    } catch (_) {}
    this._preShareHadSavedLocal = hasAnyPersisted;
    try {
      this._preShareLocalProjectBackup = JSON.stringify(backupObj);
    } catch (_) {
      this._preShareLocalProjectBackup = null;
    }
  }

  enterEphemeralShareSession(projectObj, sessionMeta = {}) {
    clearTimeout(this._saveTimer);
    if (!this.ephemeralShareSession && this._preShareLocalProjectBackup === null) {
      this._preShareHadSavedLocal = this.hasLocalStorageProject();
      try {
        this._preShareLocalProjectBackup = JSON.stringify(this.factory);
      } catch (_) {
        this._preShareLocalProjectBackup = null;
      }
    }
    const cleanMode = sessionMeta?.mode === 'allow_clone' ? 'allow_clone' : 'view_only';
    this.ephemeralShareSession = {
      code: String(sessionMeta?.code || 'FCAD').trim().toUpperCase(),
      mode: cleanMode,
      title: String(sessionMeta?.title || projectObj?.meta?.name || 'Factory Layout'),
      updatedAt: Number(sessionMeta?.updatedAt || Date.now())
    };
    this.loadProject(projectObj);
    this.emit('shareSession');
    return this.ephemeralShareSession;
  }

  commitEphemeralShareToLocal() {
    if (!this.ephemeralShareSession || this.ephemeralShareSession.mode !== 'allow_clone') {
      return false;
    }
    clearTimeout(this._saveTimer);
    this.ephemeralShareSession = null;
    this._preShareLocalProjectBackup = null;
    this._preShareHadSavedLocal = true;
    try {
      this.factory.meta = this.factory.meta || {};
      this.factory.meta.updatedAt = Date.now();
      saveProjectDraftIdb('autosave', this.factory).catch(() => {});
    } catch (_) {}
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(this.factory));
      }
    } catch (_) {
      try {
        if (typeof localStorage !== 'undefined') {
          const slim = {
            ...this.factory,
            floorTiles: (this.factory.floorTiles || []).map(ft => ({ ...ft, dataUrl: '' }))
          };
          localStorage.setItem(STORAGE_KEY, JSON.stringify(slim));
        }
      } catch (__) {}
    }
    this.emit('shareSession');
    return true;
  }

  exitEphemeralShareSession() {
    if (!this.ephemeralShareSession) return false;
    clearTimeout(this._saveTimer);
    const backupStr = this._preShareLocalProjectBackup;
    const hadLocal = this._preShareHadSavedLocal;
    this.ephemeralShareSession = null;
    this._preShareLocalProjectBackup = null;
    this._preShareHadSavedLocal = false;

    let restored = null;
    if (backupStr) {
      try {
        const parsed = JSON.parse(backupStr);
        if (parsed && Array.isArray(parsed.parts)) restored = parsed;
      } catch (_) {}
    }
    if (!restored) {
      restored = createProjectFromTemplate('ems-3floor-megafactory', this.getAllCatalog());
    }
    this._suppressNextAutoSave = true;
    try {
      this.loadProject(restored);
    } finally {
      this._suppressNextAutoSave = false;
    }
    if (!hadLocal) {
      clearTimeout(this._saveTimer);
    }
    this.emit('shareSession');
    return true;
  }

  hasLocalStorageProject() {
    try {
      if (typeof localStorage === 'undefined') return false;
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw || raw.length < 16) return false;
      if (raw.includes('"__idbOnly":true')) return true;
      if (raw.length > 262144) {
        return raw.includes('"parts"') && raw.includes('"zones"');
      }
      const parsed = JSON.parse(raw);
      return Boolean(parsed && (parsed.__idbOnly || (parsed.parts && parsed.zones)));
    } catch (_) {
      return false;
    }
  }

  async restoreAutosaveFromIdb() {
    try {
      if (this.ephemeralShareSession) return false;
      const epBefore = this._partsEpoch || 0;
      const rawLs = typeof localStorage !== 'undefined' ? (localStorage.getItem(STORAGE_KEY) || '') : '';
      const isIdbStub = rawLs.includes('"__idbOnly":true');
      const draft = await loadProjectDraftIdb('autosave');
      if (this.ephemeralShareSession || (this._partsEpoch || 0) !== epBefore) {
        return false;
      }
      if (!draft || !Array.isArray(draft.parts) || !Array.isArray(draft.zones)) {
        if (isIdbStub) {
          try { localStorage.removeItem(STORAGE_KEY); } catch (_) { /* ignore */ }
        }
        return false;
      }
      const curUpdated = Number(this.factory?.meta?.updatedAt || this.factory?._savedAt || 0);
      const idbUpdated = Number(draft?.meta?.updatedAt || draft?._savedAt || 0);
      if (!this.hasLocalStorageProject() || isIdbStub || idbUpdated > curUpdated) {
        this.loadProject(draft);
        return true;
      }
      return false;
    } catch (_) {
      return false;
    }
  }

  _loadInitialProject() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.parts && parsed.zones) return ensureMultiFloorSchema(parsed);
      }
    } catch (_) {
      // Bỏ qua nếu lỗi parse
    }
    return ensureMultiFloorSchema(createMegaSampleFactory(DEFAULT_PART_CATALOG));
  }

  getAllCatalog() {
    const hasCnvContract = Boolean(this.assetById?.CNV_BELT_1M_01);
    const base = hasCnvContract
      ? DEFAULT_PART_CATALOG.filter(c => c.moduleId !== 'belt_conveyor_1m')
      : DEFAULT_PART_CATALOG;
    const merged = [...this.assetTemplates, ...base, ...(this.factory.customCatalog || []), ...this.libraryTemplates];
    // Chèn đối tượng "Nhiều OP (Hàng loạt)" ngay cạnh OP tiêu chuẩn trong nhóm Nhân sự (Group 7)
    if (!merged.some(it => it.assetId === 'OPR_BATCH_MULTI_01')) {
      const opIdx = merged.findIndex(it => it.assetId === 'OPR_OPERATOR_01' || Number(it.groupId) === 7);
      if (opIdx >= 0) merged.splice(opIdx + 1, 0, BATCH_OP_CATALOG_TEMPLATE);
      else merged.push(BATCH_OP_CATALOG_TEMPLATE);
    }
    return merged;
  }

  setLibrary(defs) {
    this.library = defs;
    this.libraryById = Object.fromEntries(defs.map(d => [d.id, d]));
    this.libraryTemplates = defs.map(defToTemplate);
    this.emit('library');
  }

  setAssetContracts(contracts) {
    this.assetContracts = contracts || [];
    this.assetById = Object.fromEntries(this.assetContracts.map(c => [c.asset_id, c]));
    this.assetTemplates = this.assetContracts.map(contractToTemplate);
    this.emit('library');
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit(topic = 'change') {
    if (topic === 'geometry' || topic === 'change' || topic === 'visibility') {
      this._wsCacheDirty = true;
    }
    if (topic === 'geometry') {
      this._partsEpoch = (this._partsEpoch || 0) + 1;
      this._reconcileTransientSpatialState();
    }
    for (const fn of this.listeners) fn(topic, this);
    if (topic === 'change' || topic === 'geometry') {
      this._scheduleAutoSave();
    }
  }

  _scheduleAutoSave() {
    clearTimeout(this._saveTimer);
    if (this.ephemeralShareSession || this._suppressNextAutoSave) return;
    this._saveTimer = setTimeout(async () => {
      if (this.ephemeralShareSession) return;
      let idbSavedDurable = false;
      try {
        this.factory.meta = this.factory.meta || {};
        this.factory.meta.updatedAt = Date.now();
        const res = await saveProjectDraftIdb('autosave', this.factory);
        idbSavedDurable = Boolean(res?.ok && res?.durable && isIdbDurable());
      } catch (_) {
        idbSavedDurable = false;
      }
      // Kiểm tra lại sau await (Contract #6: không bao giờ ghi đè localStorage khi phiên chia sẻ vừa mở)
      if (this.ephemeralShareSession) return;
      if (typeof localStorage === 'undefined') return;
      const writeIdbPointerStub = () => {
        if (!idbSavedDurable) return;
        try {
          localStorage.setItem(STORAGE_KEY, JSON.stringify({
            __idbOnly: true,
            meta: {
              name: this.factory?.meta?.name || 'FactoryCAD',
              updatedAt: this.factory?.meta?.updatedAt || Date.now()
            }
          }));
        } catch (___) {}
      };
      // Dự án siêu lớn (> 3.200 đối tượng) vượt ngưỡng 5MB localStorage: CHỈ ghi con trỏ sang IndexedDB khi bản lưu IDB thực sự bền vững!
      if ((this.factory?.parts?.length || 0) > 3200) {
        if (idbSavedDurable) {
          writeIdbPointerStub();
          return;
        }
      }
      try {
        const serialized = JSON.stringify(this.factory);
        if (serialized.length > 3800000) {
          if (idbSavedDurable) {
            writeIdbPointerStub();
            return;
          }
          const slim = {
            ...this.factory,
            floorTiles: (this.factory.floorTiles || []).map(ft => ({ ...ft, dataUrl: '' }))
          };
          const slimStr = JSON.stringify(slim);
          if (slimStr.length <= 3800000) {
            localStorage.setItem(STORAGE_KEY, slimStr);
          }
          return;
        }
        localStorage.setItem(STORAGE_KEY, serialized);
      } catch (_) {
        try {
          const slim = {
            ...this.factory,
            floorTiles: (this.factory.floorTiles || []).map(ft => ({ ...ft, dataUrl: '' }))
          };
          const slimStr = JSON.stringify(slim);
          if (slimStr.length > 3800000) {
            writeIdbPointerStub();
          } else {
            localStorage.setItem(STORAGE_KEY, slimStr);
          }
        } catch (__) {
          writeIdbPointerStub();
        }
      }
    }, 500);
  }

  _internHistoryBlob(str) {
    if (typeof str !== 'string' || str.length < 512) return str;
    if (!this._historyBlobPool) {
      this._historyBlobPool = new Map();
      this._historyBlobRev = new Map();
      this._historyBlobSeq = 0;
      this._historyBlobRefs = new Map();
    }
    let tok = this._historyBlobRev.get(str);
    if (!tok) {
      this._historyBlobSeq += 1;
      tok = `__fcBlobRef:${this._historyBlobSeq}__`;
      this._historyBlobRev.set(str, tok);
      this._historyBlobPool.set(tok, str);
    }
    this._historyBlobRefs.set(tok, (this._historyBlobRefs.get(tok) || 0) + 1);
    return tok;
  }

  // Count only references from packed history, never scan the entire history on a drag.
  _releaseHistoryBlobs(packed) {
    if (!this._historyBlobRefs?.size) return;
    for (const [, token] of packed.matchAll(/"(?:dataUrl|thumbUrl)":"(__fcBlobRef:\d+__)"/g)) {
      const refs = this._historyBlobRefs.get(token);
      if (!refs) continue;
      if (refs > 1) {
        this._historyBlobRefs.set(token, refs - 1);
      } else {
        this._historyBlobRev.delete(this._historyBlobPool.get(token));
        this._historyBlobPool.delete(token);
        this._historyBlobRefs.delete(token);
      }
    }
  }

  _resolveHistoryBlob(val) {
    if (typeof val === 'string' && val.startsWith('__fcBlobRef:') && this._historyBlobPool?.has(val)) {
      return this._historyBlobPool.get(val);
    }
    return val;
  }

  _packHistoryState() {
    const slimFloorTiles = Array.isArray(this.factory.floorTiles)
      ? this.factory.floorTiles.map(ft => (ft && typeof ft.dataUrl === 'string' && ft.dataUrl.length >= 512)
          ? { ...ft, dataUrl: this._internHistoryBlob(ft.dataUrl) }
          : ft)
      : this.factory.floorTiles;
    const slimCustomCatalog = Array.isArray(this.factory.customCatalog)
      ? this.factory.customCatalog.map(cc => (cc && typeof cc.thumbUrl === 'string' && cc.thumbUrl.length >= 512)
          ? { ...cc, thumbUrl: this._internHistoryBlob(cc.thumbUrl) }
          : cc)
      : [];
    return JSON.stringify({
      meta: this.factory.meta,
      levels: this.factory.levels,
      slabs: this.factory.slabs,
      floorMarkings: this.factory.floorMarkings,
      zones: this.factory.zones,
      lines: this.factory.lines,
      parts: this.factory.parts,
      paths: this.factory.paths,
      floorTiles: slimFloorTiles,
      routing: this.factory.routing,
      lineRoutings: this.factory.lineRoutings,
      vehicleRouting: this.factory.vehicleRouting,
      crowdRouting: this.factory.crowdRouting,
      customCatalog: slimCustomCatalog,
      assemblies: this.factory.assemblies || []
    });
  }

  _unpackHistoryState(jsonStr) {
    const parsed = JSON.parse(jsonStr);
    if (Array.isArray(parsed.floorTiles)) {
      for (const ft of parsed.floorTiles) {
        if (ft && typeof ft.dataUrl === 'string') ft.dataUrl = this._resolveHistoryBlob(ft.dataUrl);
      }
    }
    if (Array.isArray(parsed.customCatalog)) {
      for (const cc of parsed.customCatalog) {
        if (cc && typeof cc.thumbUrl === 'string') cc.thumbUrl = this._resolveHistoryBlob(cc.thumbUrl);
      }
    } else {
      parsed.customCatalog = [];
    }
    this._releaseHistoryBlobs(jsonStr);
    if (!Array.isArray(parsed.assemblies)) parsed.assemblies = [];
    return parsed;
  }

  _reconcileTransientSpatialState() {
    const fac = this.factory || {};
    const levels = Array.isArray(fac.levels) ? fac.levels : [];
    const levelIds = new Set(levels.map(l => l.id));
    if (!levelIds.has(this.activeLevelId)) {
      this.activeLevelId = levels[0]?.id || 'lv-1';
    }

    const zones = Array.isArray(fac.zones) ? fac.zones : [];
    const zoneIds = new Set(zones.map(z => z.id));
    if (!zoneIds.has(this.activeZoneId)) {
      this.activeZoneId = zones[0]?.id || 'zone-a';
    }

    const lines = Array.isArray(fac.lines) ? fac.lines : [];
    const lineIds = new Set(lines.map(l => l.id));
    if (!lineIds.has(this.activeLineId)) {
      this.activeLineId = lines[0]?.id || 'line-01';
    }

    const validWsIds = new Set((this.getWorkshops?.() || []).map(w => w.id));
    if (this.activeWorkshopId && !validWsIds.has(this.activeWorkshopId)) {
      this.activeWorkshopId = this.getActiveWorkshop?.()?.id || null;
    }

    const pruneSet = (s, valid) => {
      if (!(s instanceof Set)) return;
      for (const id of [...s]) {
        if (!valid.has(id)) s.delete(id);
      }
    };
    const partIds = new Set((fac.parts || []).map(p => p.id));
    const slabIds = new Set((fac.slabs || []).map(s => s.id));
    const fmIds = new Set((fac.floorMarkings || []).map(f => f.id));
    const pathIds = new Set((fac.paths || []).map(p => p.id));

    pruneSet(this.selectedIds, partIds);
    pruneSet(this.hiddenLevelIds, levelIds);
    pruneSet(this.ghostLevelIds, levelIds);
    pruneSet(this.hiddenWorkshopIds, validWsIds);
    pruneSet(this.ghostWorkshopIds, validWsIds);

    if (this.soloLevelId && !levelIds.has(this.soloLevelId)) this.soloLevelId = null;
    if (this.soloWorkshopId && !validWsIds.has(this.soloWorkshopId)) this.soloWorkshopId = null;
    if (this.selectedSlabId && !slabIds.has(this.selectedSlabId)) this.selectedSlabId = null;
    if (this.selectedMarkingId && !fmIds.has(this.selectedMarkingId)) this.selectedMarkingId = null;
    if (this.selectedPathId && !pathIds.has(this.selectedPathId)) this.selectedPathId = null;

    if (this.isolateTarget) {
      const { kind, id } = this.isolateTarget;
      const validIso = (
        (kind === 'level' && levelIds.has(id)) ||
        (kind === 'zone' && zoneIds.has(id)) ||
        (kind === 'line' && lineIds.has(id)) ||
        (kind === 'part' && partIds.has(id)) ||
        (kind === 'workshop' && validWsIds.has(id))
      );
      if (!validIso) this.isolateTarget = null;
    }
  }

  snapshot() {
    const packed = this._packHistoryState();
    this.undoStack.push(packed);
    if (this.undoStack.length > 35) this._releaseHistoryBlobs(this.undoStack.shift());
    // Giới hạn tổng bộ nhớ Undo (<= 64 MB ký tự) để tránh phình RAM trên nhà máy siêu lớn, luôn giữ ít nhất 2 bước
    let totalChars = 0;
    for (let i = 0; i < this.undoStack.length; i++) totalChars += this.undoStack[i].length;
    while (this.undoStack.length > 2 && totalChars > 64 * 1024 * 1024) {
      const dropped = this.undoStack.shift();
      totalChars -= dropped.length;
      this._releaseHistoryBlobs(dropped);
    }
    for (const dropped of this.redoStack) this._releaseHistoryBlobs(dropped);
    this.redoStack = [];
  }

  undo() {
    if (!this.undoStack.length) return false;
    this.redoStack.push(this._packHistoryState());
    const prev = this._unpackHistoryState(this.undoStack.pop());
    Object.assign(this.factory, prev);
    this._partsEpoch = (this._partsEpoch || 0) + 1;
    this.selectedIds.clear();
    this.selectedSlabId = null;
    this.selectedMarkingId = null;
    this.selectedPathId = null;
    this._reconcileTransientSpatialState();
    this.emit('geometry');
    return true;
  }

  redo() {
    if (!this.redoStack.length) return false;
    this.undoStack.push(this._packHistoryState());
    const next = this._unpackHistoryState(this.redoStack.pop());
    Object.assign(this.factory, next);
    this._partsEpoch = (this._partsEpoch || 0) + 1;
    this.selectedIds.clear();
    this.selectedSlabId = null;
    this.selectedMarkingId = null;
    this.selectedPathId = null;
    this._reconcileTransientSpatialState();
    this.emit('geometry');
    return true;
  }

  _sanitizeLoadedFactory(fac) {
    if (!fac || typeof fac !== 'object') return fac;
    const fin = (v, fb) => (Number.isFinite(Number(v)) ? Number(v) : fb);
    if (Array.isArray(fac.levels)) {
      fac.levels = fac.levels.filter(l => l && typeof l === 'object');
    }
    const validLvIds = new Set((fac.levels || []).map(l => l.id).filter(Boolean));
    const defaultLvId = fac.levels?.[0]?.id || 'lv-1';
    if (Array.isArray(fac.zones)) {
      fac.zones = fac.zones.filter(z => z && typeof z === 'object');
      for (const z of fac.zones) {
        if (typeof z.name !== 'string') z.name = String(z.name ?? '');
      }
    }
    if (Array.isArray(fac.slabs)) {
      fac.slabs = fac.slabs.filter(s => s && typeof s === 'object');
      for (const s of fac.slabs) {
        s.x = fin(s.x, 0);
        s.y = fin(s.y, 0);
        s.w = Math.max(500, fin(s.w, 4000));
        s.d = Math.max(500, fin(s.d, 4000));
        if (s.z !== undefined) s.z = fin(s.z, 0);
        if (validLvIds.size && !validLvIds.has(s.levelId)) s.levelId = defaultLvId;
      }
    }
    if (Array.isArray(fac.floorMarkings)) {
      fac.floorMarkings = fac.floorMarkings.filter(fm => fm && typeof fm === 'object');
      for (const fm of fac.floorMarkings) {
        fm.x = fin(fm.x, 0);
        fm.y = fin(fm.y, 0);
        fm.w = Math.max(200, fin(fm.w, 2000));
        fm.d = Math.max(200, fin(fm.d, 2000));
        if (validLvIds.size && fm.levelId && !validLvIds.has(fm.levelId)) fm.levelId = defaultLvId;
      }
    }
    if (Array.isArray(fac.parts)) {
      fac.parts = fac.parts.filter(p => p && typeof p === 'object');
      const seenIds = new Set();
      for (const p of fac.parts) {
        if (!p.id || seenIds.has(p.id)) p.id = uid('part');
        seenIds.add(p.id);
        p.x = fin(p.x, 0);
        p.y = fin(p.y, 0);
        p.z = Math.max(0, fin(p.z, 0));
        p.l = Math.max(50, fin(p.l, 1000));
        p.w = Math.max(50, fin(p.w, 600));
        p.h = Math.max(20, fin(p.h, 800));
        p.rotDeg = fin(p.rotDeg, 0);
        if (validLvIds.size && !validLvIds.has(p.levelId)) p.levelId = defaultLvId;
      }
    }
    return fac;
  }

  _reconcileLineRoutingKeys() {
    const lr = this.factory?.lineRoutings;
    if (!lr || typeof lr !== 'object' || Array.isArray(lr)) return;
    const idx = buildLineZonesIndex(this.factory.floorMarkings || [], this.factory.parts || [], this.factory.levels || null);
    for (const [effKey, entry] of idx.linesByKey.entries()) {
      if (lr[effKey]) continue;
      if (effKey.includes('@')) {
        const baseK = effKey.split('@')[0];
        if (baseK && lr[baseK]) {
          lr[effKey] = JSON.parse(JSON.stringify(lr[baseK]));
        }
      } else {
        const slashHit = Object.keys(lr).find(k => normalizeLabelKey(k).startsWith(`${effKey}/`));
        if (slashHit && lr[slashHit]) {
          lr[effKey] = lr[slashHit];
          delete lr[slashHit];
        }
      }
    }
  }

  loadProject(projectObj) {
    this.factory = this._sanitizeLoadedFactory(ensureMultiFloorSchema(projectObj));
    this._reconcileLineRoutingKeys();
    for (const p of this.factory.parts || []) {
      const aid = String(p?.assetId || '');
      const isHorizJig = aid === 'CNV_JIG_RETURN_HORIZ_01' || aid === 'CNV_JIG_XFER_CROSS_01' ||
        p?.moduleId === 'jig_return_horiz_conveyor' || p?.moduleId === 'jig_xfer_cross_conveyor';
      if (isHorizJig && (p.deckPos === 'upper' || p.deckPos === 'lower' || p.upperDeck) && (p.h || 800) <= 220) {
        p.deckPos = 'floor';
        p.upperDeck = false;
        p.z = 0;
        p.h = 800;
        p.supportPartId = null;
      }
    }
    this.syncVehicleRoutingFromScene(false);
    this.syncCrowdRoutingFromScene(false);
    this.selectedIds.clear();
    this.selectedSlabId = null;
    this.selectedMarkingId = null;
    this.selectedPathId = null;
    this.isolateTarget = null;
    this.activeZoneId = this.factory.zones[0]?.id || 'zone-a';
    this.activeLineId = this.factory.lines[0]?.id || 'line-01';
    this.activeLevelId = this.factory.levels[0]?.id || 'lv-1';
    this.spatialScopeMode = 'level';
    this.activeWorkshopId = null;
    this.workshopCustomFlags = false;
    this.floorPickerOpen = false;
    this._explodedLevels = false;
    this.explodeProgress = 0;
    for (const lv of this.factory.levels || []) {
      if (!lv) continue;
      lv.visible = true;
      lv.ghost = false;
      lv._userHidden = false;
      lv._userGhost = false;
    }
    this.levelViewMode = (this.factory.levels?.length || 1) > 1 ? 'all' : 'cutaway';
    this.undoStack = [];
    this.redoStack = [];
    if (this._historyBlobPool) this._historyBlobPool.clear();
    if (this._historyBlobRev) this._historyBlobRev.clear();
    this._historyBlobRefs?.clear();
    this._wsCacheDirty = true;
    this._reconcileTransientSpatialState();
    this.emit('geometry');
  }

  resetMegaSample() {
    this.loadProject(createMegaSampleFactory(DEFAULT_PART_CATALOG));
  }

  resetBlankFactory() {
    this.loadProject(createBlankFactory());
  }

  newProjectFromTemplate(templateId) {
    this.loadProject(createProjectFromTemplate(templateId, this.getAllCatalog()));
  }

  // ==================== QUẢN LÝ TẦNG (LEVELS) & MẶT SÀN (SLABS) ====================
  get soloActiveLevel() {
    return this.levelViewMode !== 'all';
  }

  set soloActiveLevel(val) {
    this.levelViewMode = val ? 'cutaway' : 'all';
  }

  get explodedLevels() {
    return Boolean(this._explodedLevels);
  }

  set explodedLevels(val) {
    this._explodedLevels = Boolean(val);
    if (this._explodedLevels) {
      this.explodeProgress = 1;
    } else if (!this.floorPickerOpen) {
      this.explodeProgress = 0;
    }
  }

  getActiveLevel() {
    return this.factory.levels.find(l => l.id === this.activeLevelId) || this.factory.levels[0];
  }

  getLevelById(levelId) {
    return this.factory.levels.find(l => l.id === levelId) || this.factory.levels[0];
  }

  /**
   * Cao độ kiến trúc thực của 1 tầng (mm) — không phụ thuộc hiệu ứng trượt tách tầng 3D
   */
  getLevelRealElevationMm(levelId) {
    const lv = this.getLevelById(levelId);
    return Number(lv?.elevation || 0);
  }

  /**
   * Bậc tầng kiến trúc thực của 1 tầng (1, 2, 3...) — tách biệt với thứ tự mảng cao độ để hỗ trợ tầng lệch cốt giữa các xưởng
   */
  getLevelStoryIndex(levelId, _visited = null) {
    const lv = this.getLevelById(levelId);
    if (!lv) return 1;
    const rawStory = Number(lv.storyIndex);
    if (Number.isFinite(rawStory) && rawStory >= 1) {
      return Math.round(rawStory);
    }
    if (lv.parentLevelId && lv.parentLevelId !== lv.id) {
      const seen = _visited || new Set();
      if (!seen.has(lv.id)) {
        seen.add(lv.id);
        const parentLv = (this.factory.levels || []).find(l => l && l.id === lv.parentLevelId);
        if (parentLv) {
          return this.getLevelStoryIndex(parentLv.id, seen) + 1;
        }
      }
    }
    const baseLevels = [...(this.factory.levels || [])]
      .filter(l => l && !l.parentLevelId)
      .sort((a, b) => (a.elevation || 0) - (b.elevation || 0));
    const idx = baseLevels.findIndex(l => l.id === lv.id);
    if (idx >= 0) return idx + 1;
    const allSorted = [...(this.factory.levels || [])].sort((a, b) => (a.elevation || 0) - (b.elevation || 0));
    return Math.max(1, allSorted.findIndex(l => l.id === lv.id) + 1);
  }

  /**
   * Khoảng bù trượt tách dọc 3D hiện tại của tầng (mm), nội suy mượt theo explodeProgress (0..1)
   */
  getLevelExplodeOffsetMm(levelId) {
    const storyIdx = this.getLevelStoryIndex(levelId);
    if (storyIdx <= 1) return 0;
    const prog = Math.max(0, Math.min(1, Number(this.explodeProgress || 0)));
    if (prog <= 1e-4) return 0;
    return Math.round((storyIdx - 1) * 4800 * prog);
  }

  /**
   * Cao độ hiển thị 3D của 1 tầng (mm) — cộng khoảng giãn mượt khi mở Tách lớp chọn tầng 3D
   */
  getLevelElevationMm(levelId) {
    return this.getLevelRealElevationMm(levelId) + this.getLevelExplodeOffsetMm(levelId);
  }

  /**
   * Chế độ hiển thị thực của 1 tầng khi không tách lớp: 'full' | 'ghost' | 'hidden'
   */
  getUnexplodedLevelDisplayMode(levelId) {
    const lv = this.getLevelById(levelId);
    if (!lv) return 'hidden';
    const mode = this.levelViewMode || 'cutaway';
    if (mode === 'custom') {
      if (lv.visible === false) return 'hidden';
      if (lv.ghost === true) return 'ghost';
      return 'full';
    }
    if (mode === 'all') return 'full';
    const activeLv = this.getActiveLevel();
    if (!activeLv || lv.id === activeLv.id) return 'full';
    const activeElev = Number(activeLv.elevation || 0);
    const lvElev = Number(lv.elevation || 0);
    if (lvElev > activeElev + 10) return 'hidden';
    return mode === 'solo' ? 'hidden' : 'ghost';
  }

  /**
   * Chế độ hiển thị của 1 tầng: 'full' (rõ nét) | 'ghost' (X-Ray 20% khóa click xuyên sàn) | 'hidden' (ẩn hoàn toàn)
   */
  getLevelDisplayMode(levelId) {
    const lv = this.getLevelById(levelId);
    if (!lv) return 'hidden';
    if (this.floorPickerOpen || this._explodedLevels) {
      if (this.levelViewMode === 'custom') {
        if (lv.visible === false) return 'hidden';
        if (lv.ghost === true) return 'ghost';
      }
      return 'full';
    }
    return this.getUnexplodedLevelDisplayMode(levelId);
  }

  /**
   * Chụp trạng thái hiển thị hiệu lực hiện tại của tất cả các tầng sang cờ riêng (visible / ghost)
   * để bật/tắt hiển thị hoặc chạm làm mờ từng tầng độc lập mà không làm nhảy trạng thái các tầng còn lại.
   */
  _materializeCustomLevelFlags() {
    for (const l of this.factory.levels || []) {
      if (!l) continue;
      const cur = this.getUnexplodedLevelDisplayMode(l.id);
      l.visible = cur !== 'hidden';
      l.ghost = cur === 'ghost';
    }
    this.levelViewMode = 'custom';
  }

  /**
   * Bật / Tắt hiển thị độc lập cho một tầng bất kỳ (chọn hiện tầng tùy ý: T1, T2, T3...)
   */
  toggleLevelVisible(levelId) {
    const lv = this.getLevelById(levelId);
    if (!lv) return 'hidden';
    const cur = this.getUnexplodedLevelDisplayMode(lv.id);
    this._materializeCustomLevelFlags();
    if (cur === 'hidden') {
      lv.visible = true;
      lv.ghost = false;
      lv._userHidden = false;
      lv._userGhost = false;
    } else {
      lv.visible = false;
      lv.ghost = false;
      lv._userHidden = true;
      lv._userGhost = false;
    }
    this.emit('visibility');
    return this.getUnexplodedLevelDisplayMode(lv.id);
  }

  /**
   * Chạm chuyển làm mờ / bỏ mờ X-Ray 20% cho một tầng bất kỳ (kể cả tầng đang chọn để nhìn & thao tác xuyên sàn)
   */
  toggleLevelGhost(levelId) {
    const lv = this.getLevelById(levelId);
    if (!lv) return 'hidden';
    const cur = this.getUnexplodedLevelDisplayMode(lv.id);
    this._materializeCustomLevelFlags();
    if (cur === 'ghost') {
      lv.visible = true;
      lv.ghost = false;
      lv._userHidden = false;
      lv._userGhost = false;
    } else {
      lv.visible = true;
      lv.ghost = true;
      lv._userHidden = false;
      lv._userGhost = true;
    }
    this.emit('visibility');
    return this.getUnexplodedLevelDisplayMode(lv.id);
  }

  /**
   * Áp dụng nhanh chế độ xem tầng: 'all' | 'blur_active' | 'cutaway' | 'solo'
   */
  applyLevelViewPreset(preset) {
    const levels = this.factory.levels || [];
    const activeLv = this.getActiveLevel();
    if (preset === 'blur_active' && activeLv) {
      const wasGhost = this.getLevelDisplayMode(activeLv.id) === 'ghost';
      this._materializeCustomLevelFlags();
      if (wasGhost) {
        activeLv.visible = true;
        activeLv.ghost = false;
        activeLv._userHidden = false;
        activeLv._userGhost = false;
      } else {
        activeLv.visible = true;
        activeLv.ghost = true;
        activeLv._userHidden = false;
        activeLv._userGhost = true;
        const hasOtherClear = levels.some(l => l.id !== activeLv.id && l.visible !== false && !l.ghost);
        if (!hasOtherClear) {
          const lower = this.getLowerSupportingLevel(activeLv.id) || levels.find(l => l.id !== activeLv.id);
          if (lower) {
            lower.visible = true;
            lower.ghost = false;
            lower._userHidden = false;
            lower._userGhost = false;
          }
        }
      }
      this.emit('visibility');
      return;
    }
    for (const l of levels) {
      if (!l) continue;
      l.visible = true;
      l.ghost = false;
      l._userHidden = false;
      l._userGhost = false;
    }
    this.levelViewMode = (preset === 'all' || preset === 'solo' || preset === 'cutaway') ? preset : 'cutaway';
    this.emit('visibility');
  }

  isLevelShown(levelId) {
    const lvId = levelId || 'lv-1';
    if (this.spatialScopeMode === 'workshop') {
      const wsOnLv = this.getWorkshops(lvId);
      if (wsOnLv.length > 0) {
        return wsOnLv.some(ws => this.getWorkshopDisplayMode(ws.id) !== 'hidden');
      }
      return lvId === (this.activeLevelId || 'lv-1') || this.floorPickerOpen;
    }
    return this.getLevelDisplayMode(lvId) !== 'hidden';
  }

  /**
   * Kiểm tra đối tượng trên tầng có cho phép click chọn / thao tác chuột hay không
   * (Khóa click hoàn toàn mọi tầng đang ở trạng thái Làm mờ X-Ray để thao tác xuyên sàn chính xác!)
   */
  isLevelInteractive(levelId) {
    if (this.floorPickerOpen) return false;
    const lvId = levelId || 'lv-1';
    const mode = this.getLevelDisplayMode(lvId);
    if (mode !== 'full') return false;
    const viewMode = this.levelViewMode || 'cutaway';
    if (viewMode !== 'all' && viewMode !== 'custom' && !this._explodedLevels) {
      return lvId === (this.activeLevelId || 'lv-1');
    }
    return true;
  }

  addLevel(name, heightFromPrevMm = 4500) {
    this.snapshot();
    const sorted = [...this.factory.levels].sort((a, b) => a.elevation - b.elevation);
    const top = sorted[sorted.length - 1];
    const stepH = Math.max(2400, Math.round(Number(heightFromPrevMm) || 4500));
    const nextElev = (top ? top.elevation : 0) + stepH;
    const lv = {
      id: uid('lv'),
      name: name || `Tầng ${this.factory.levels.length + 1}`,
      elevation: nextElev,
      height: stepH,
      visible: true
    };
    this.factory.levels.push(lv);
    this.factory.levels.sort((a, b) => a.elevation - b.elevation);
    this.activeLevelId = lv.id;
    this.emit('geometry');
    return lv;
  }

  /**
   * Tính chiều cao đỉnh tường thực tế của 1 tầng (mm) để mặt sàn tầng mới đặt đè khít trực tiếp lên đỉnh tường tầng dưới
   */
  computeLevelWallTopStepMm(levelId) {
    const lv = this.getLevelById(levelId);
    const lvId = lv?.id || levelId || 'lv-1';
    const wallsOnLv = (this.factory.paths || []).filter(p => p && p.kind === 'wall' && (p.levelId || 'lv-1') === lvId);
    if (wallsOnLv.length > 0) {
      const maxWallH = Math.max(...wallsOnLv.map(w => Number(w.height || 3600)));
      return Math.max(2400, Math.round(maxWallH));
    }
    const anyWalls = (this.factory.paths || []).filter(p => p && p.kind === 'wall');
    if (anyWalls.length > 0) {
      const maxAnyH = Math.max(...anyWalls.map(w => Number(w.height || 3600)));
      return Math.max(2400, Math.round(maxAnyH));
    }
    return Math.max(2400, Math.round(Number(lv?.height || 3600)));
  }

  /**
   * Tính chiều cao đỉnh tường thực tế của riêng 1 xưởng (mm):
   * - Ưu tiên tường thuộc duy nhất xưởng đó (không bị tường chung cao hơn của xưởng kề bên kéo lệch lên, cũng không bị vách thấp bên trong kéo sập).
   * - Nếu xưởng chỉ tiếp giáp toàn tường chung, lấy chiều cao nhỏ nhất của các tường biên chung đó.
   * - Nếu xưởng chưa vẽ tường, fallback về chiều cao mặc định của tầng chứa xưởng.
   */
  computeWorkshopWallTopStepMm(workshopId, fallbackLevelId = null) {
    const ws = this.getWorkshopById(workshopId);
    if (!ws) return this.computeLevelWallTopStepMm(fallbackLevelId || this.activeLevelId || 'lv-1');
    const lvId = ws.levelId || 'lv-1';
    const lv = this.getLevelById(lvId);
    const wallsOnLv = (this.factory.paths || []).filter(p => p && p.kind === 'wall' && (p.levelId || 'lv-1') === lvId);
    if (!wallsOnLv.length) {
      return Math.max(2400, Math.round(Number(lv?.height || 3600)));
    }
    const wsOnLv = this.getWorkshops(lvId);
    if (wsOnLv.length <= 1) {
      const maxWallH = Math.max(...wallsOnLv.map(w => Number(w.height || 3600)));
      return Math.max(2400, Math.round(maxWallH));
    }

    const exclusiveHeights = [];
    const sharedHeights = [];
    for (const w of wallsOnLv) {
      const owners = this.resolveWorkshopIdsForPath(w);
      if (!owners.includes(ws.id)) continue;
      const wh = Math.max(500, Math.round(Number(w.height || 3600)));
      if (owners.length === 1) exclusiveHeights.push(wh);
      else sharedHeights.push(wh);
    }

    if (exclusiveHeights.length > 0) {
      return Math.max(2400, Math.round(Math.max(...exclusiveHeights)));
    }
    if (sharedHeights.length > 0) {
      return Math.max(2400, Math.round(Math.min(...sharedHeights)));
    }
    return Math.max(2400, Math.round(Number(lv?.height || 3600)));
  }

  _getDirectChildLevels(parentLevelId) {
    const levels = this.factory.levels || [];
    const sorted = [...levels].sort((a, b) => (a.elevation || 0) - (b.elevation || 0));
    const pIdx = sorted.findIndex(l => l && l.id === parentLevelId);
    const parentLv = pIdx >= 0 ? sorted[pIdx] : null;
    const explicit = levels.filter(l => l && l.id !== parentLevelId && l.parentLevelId === parentLevelId);
    // Chỉ kế thừa tầng cũ chưa có parentLevelId khi chính parentLv cũng là tầng truyền thống và tầng kế tiếp đúng bậc storyIndex + 1
    if (parentLv && !parentLv.parentLevelId && !parentLv.parentWorkshopId) {
      const parentStoryIdx = this.getLevelStoryIndex(parentLv.id);
      const legacyNext = sorted.slice(pIdx + 1).find(
        l => l && !l.parentLevelId && !l.parentWorkshopId && this.getLevelStoryIndex(l.id) === parentStoryIdx + 1
      );
      if (legacyNext && !explicit.some(x => x.id === legacyNext.id)) {
        explicit.push(legacyNext);
      }
    }
    return explicit;
  }

  _cascadeSplitLevelElevation(parentLevelId, deltaMm, _visited = null) {
    if (!deltaMm) return;
    const seen = _visited || new Set([parentLevelId]);
    const children = this._getDirectChildLevels(parentLevelId);
    for (const child of children) {
      if (!child || seen.has(child.id)) continue;
      seen.add(child.id);
      child.elevation = Math.max(0, Math.round((Number(child.elevation) || 0) + deltaMm));
      this._cascadeSplitLevelElevation(child.id, deltaMm, seen);
    }
  }

  _levelHasFootprintOverlapWithWorkshop(levelId, ws, tolMm = 200) {
    if (!ws || !ws.slabs?.length) return false;
    const groundSlabs = (this.factory.slabs || []).filter(
      s => s && (s.levelId || 'lv-1') === levelId && (Number(s.z) || 0) <= 350
    );
    if (!groundSlabs.length) return false;
    for (const s of groundSlabs) {
      for (const wsSlab of ws.slabs) {
        if (!wsSlab) continue;
        const ox = Math.min(s.x + s.w, wsSlab.x + wsSlab.w) - Math.max(s.x, wsSlab.x);
        const oy = Math.min(s.y + s.d, wsSlab.y + wsSlab.d) - Math.max(s.y, wsSlab.y);
        if (ox <= tolMm || oy <= tolMm) continue;
        // Kiểm tra đa giác chính xác nếu một trong hai tấm sàn có hình chữ L / U / khoét lỗ (tránh dương tính giả trên vùng khuyết)
        if ((Array.isArray(s.polys) && s.polys.length > 0) || (Array.isArray(wsSlab.polys) && wsSlab.polys.length > 0)) {
          if (slabPolysOverlapOrTouch(s, wsSlab, -Math.max(10, tolMm * 0.5))) return true;
        } else {
          return true;
        }
      }
    }
    return false;
  }

  /**
   * Kiểm tra xưởng đã có tấm sàn tầng trên đè kín ngay phía trên đỉnh tường hay chưa
   */
  hasWorkshopUpperCoverage(workshopId) {
    const ws = this.getWorkshopById(workshopId);
    if (!ws) return false;
    const lvElev = this.getLevelRealElevationMm(ws.levelId);
    const wallTop = this.computeWorkshopWallTopStepMm(ws.id);
    const expectedElev = lvElev + wallTop;
    for (const upperLv of this.factory.levels || []) {
      if (!upperLv || upperLv.id === ws.levelId) continue;
      const uElev = Number(upperLv.elevation || 0);
      if (uElev <= lvElev + 300) continue;
      if (Math.abs(uElev - expectedElev) <= 650 && this._levelHasFootprintOverlapWithWorkshop(upperLv.id, ws, 200)) {
        return true;
      }
    }
    return false;
  }

  /**
   * Đồng bộ cao độ các tầng phía trên khi chiều cao tường chịu lực của tầng dưới thay đổi.
   * Hỗ trợ cả nhà máy 1 cột tầng truyền thống lẫn nhà máy có nhiều xưởng lệch cốt.
   */
  syncUpperLevelsToWallHeight(levelId, editedWallPath = null) {
    const lv = this.getLevelById(levelId);
    if (!lv) return;
    const levels = this.factory.levels || [];
    const wsOnLv = this.getWorkshops(lv.id);
    const storyCounts = new Map();
    let hasSharedStorySplit = false;
    for (const l of levels) {
      if (!l) continue;
      const si = this.getLevelStoryIndex(l.id);
      const nextC = (storyCounts.get(si) || 0) + 1;
      storyCounts.set(si, nextC);
      if (nextC > 1) hasSharedStorySplit = true;
    }
    const isMultiWsSplit = (editedWallPath && wsOnLv.length > 1) || levels.some(l => l && l.parentWorkshopId) || hasSharedStorySplit;

    if (isMultiWsSplit) {
      let targetWsIds = [];
      if (editedWallPath) {
        const owners = this.resolveWorkshopIdsForPath(editedWallPath);
        targetWsIds = owners.length ? owners : wsOnLv.map(w => w.id);
      } else {
        targetWsIds = wsOnLv.map(w => w.id);
      }

      const directChildren = this._getDirectChildLevels(lv.id);
      const updatedLvIds = new Set();
      for (const wsId of targetWsIds) {
        const ws = this.getWorkshopById(wsId);
        if (!ws) continue;
        const wsWallH = this.computeWorkshopWallTopStepMm(ws.id);
        const targetElev = Math.round(Number(lv.elevation || 0) + wsWallH);
        for (const cand of levels) {
          if (!cand || cand.id === lv.id || updatedLvIds.has(cand.id)) continue;
          const isDirectChild = cand.parentWorkshopId === ws.id || (
            directChildren.some(dc => dc.id === cand.id) && this._levelHasFootprintOverlapWithWorkshop(cand.id, ws, 200)
          );
          if (!isDirectChild) continue;
          // Nếu tầng trên phủ nhiều xưởng bên dưới -> lấy chiều cao lớn nhất của các xưởng nó trực tiếp đè lên
          const coveringLowerWs = wsOnLv.filter(lw => this._levelHasFootprintOverlapWithWorkshop(cand.id, lw, 200));
          let effTargetElev = targetElev;
          if (coveringLowerWs.length > 1) {
            const maxSharedH = Math.max(...coveringLowerWs.map(lw => this.computeWorkshopWallTopStepMm(lw.id)));
            effTargetElev = Math.round(Number(lv.elevation || 0) + maxSharedH);
          }
          const delta = effTargetElev - Math.round(Number(cand.elevation || 0));
          if (delta !== 0) {
            cand.elevation = effTargetElev;
            this._cascadeSplitLevelElevation(cand.id, delta);
          }
          updatedLvIds.add(cand.id);
        }
      }

      if (wsOnLv.length <= 1) {
        const stepH = this.computeLevelWallTopStepMm(lv.id);
        const oldH = Math.max(2400, Number(lv.height || 3600));
        lv.height = stepH;
        const delta = stepH - oldH;
        if (delta !== 0) {
          for (const cand of directChildren) {
            if (!cand || cand.id === lv.id || updatedLvIds.has(cand.id)) continue;
            cand.elevation = Math.max(0, Math.round((Number(cand.elevation) || 0) + delta));
            this._cascadeSplitLevelElevation(cand.id, delta);
            updatedLvIds.add(cand.id);
          }
        }
      }
      this.factory.levels.sort((a, b) => (a.elevation || 0) - (b.elevation || 0));
      return;
    }

    const stepH = this.computeLevelWallTopStepMm(lv.id);
    lv.height = stepH;
    const sorted = [...levels].sort((a, b) => (a.elevation || 0) - (b.elevation || 0));
    for (let i = 1; i < sorted.length; i++) {
      const prev = sorted[i - 1];
      sorted[i].elevation = Number(prev.elevation || 0) + Math.max(2400, Number(prev.height || 3600));
    }
    this.factory.levels.sort((a, b) => (a.elevation || 0) - (b.elevation || 0));
  }

  /**
   * Lấy tầng ngay bên dưới tầng chỉ định (ưu tiên parentLevelId nếu là tầng lệch cốt)
   */
  getLowerSupportingLevel(levelId) {
    const lv = this.getLevelById(levelId || this.activeLevelId || 'lv-1');
    if (lv?.parentLevelId) {
      const parentLv = (this.factory.levels || []).find(l => l && l.id === lv.parentLevelId);
      if (parentLv) return parentLv;
    }
    const sorted = [...(this.factory.levels || [])].sort((a, b) => (a.elevation || 0) - (b.elevation || 0));
    const idx = sorted.findIndex(l => l.id === (levelId || this.activeLevelId || 'lv-1'));
    return idx > 0 ? sorted[idx - 1] : null;
  }

  /**
   * Thu thập toàn bộ điểm neo kiến trúc (góc tường, cạnh tường, góc sàn, tim cột) từ tầng hiện tại & đỉnh tường tầng dưới
   */
  getStructuralAnchorsForLevel(levelId) {
    const lvId = levelId || this.activeLevelId || 'lv-1';
    const lowerLv = this.getLowerSupportingLevel(lvId);
    const points = [];
    const segments = [];
    const rects = [];
    const seenPt = new Set();

    const pushPt = (x, y, source, fromLower = false) => {
      const rx = Math.round(x);
      const ry = Math.round(y);
      const k = `${rx},${ry}`;
      if (seenPt.has(k)) {
        if (fromLower) {
          const existing = points.find(p => p.x === rx && p.y === ry);
          if (existing) existing.hasLowerAnchor = true;
        }
        return;
      }
      seenPt.add(k);
      points.push({ x: rx, y: ry, source, fromLower, hasLowerAnchor: Boolean(fromLower) });
    };

    const collectFromLevel = (targetLvId, fromLower) => {
      for (const path of this.factory.paths || []) {
        if (!path || path.kind !== 'wall' || (path.levelId || 'lv-1') !== targetLvId) continue;
        const pts = path.points || [];
        for (let i = 0; i < pts.length; i++) {
          pushPt(pts[i].x, pts[i].y, 'wall_corner', fromLower);
          if (i < pts.length - 1) {
            segments.push({
              ax: Math.round(pts[i].x),
              ay: Math.round(pts[i].y),
              bx: Math.round(pts[i + 1].x),
              by: Math.round(pts[i + 1].y),
              width: Number(path.width || 200),
              fromLower
            });
          }
        }
      }
      for (const s of this.factory.slabs || []) {
        if (!s || (s.levelId || 'lv-1') !== targetLvId) continue;
        const x0 = Math.round(s.x), y0 = Math.round(s.y);
        const x1 = Math.round(s.x + s.w), y1 = Math.round(s.y + s.d);
        rects.push({ x: x0, y: y0, w: Math.round(s.w), d: Math.round(s.d), fromLower, id: s.id });
        pushPt(x0, y0, 'slab_corner', fromLower);
        pushPt(x1, y0, 'slab_corner', fromLower);
        pushPt(x1, y1, 'slab_corner', fromLower);
        pushPt(x0, y1, 'slab_corner', fromLower);
      }
      for (const p of this.factory.parts || []) {
        if (!p || (p.levelId || 'lv-1') !== targetLvId) continue;
        if (p.lineId === 'line-struct' || p.shape === 'column') {
          pushPt(p.x, p.y, 'column', fromLower);
        }
      }
    };

    collectFromLevel(lvId, false);
    if (lowerLv) {
      collectFromLevel(lowerLv.id, true);
    }
    return { levelId: lvId, lowerLevelId: lowerLv?.id || null, points, segments, rects };
  }

  /**
   * Bắt từ tính tọa độ chuột vào điểm neo góc tường / góc sàn / cạnh tường của tầng hiện tại & đỉnh tường tầng dưới
   */
  snapPointToStructuralAnchors(pt, levelId = null, tolMm = 340, gridStepMm = 500) {
    const anchors = this.getStructuralAnchorsForLevel(levelId || this.activeLevelId || 'lv-1');
    let bestCorner = null;
    let bestCornerD = Infinity;
    for (const ap of anchors.points) {
      const d = Math.hypot(ap.x - pt.x, ap.y - pt.y);
      if (d <= tolMm && d < bestCornerD) {
        bestCornerD = d;
        bestCorner = ap;
      }
    }
    if (bestCorner) {
      return {
        x: bestCorner.x,
        y: bestCorner.y,
        snapped: true,
        anchorKind: bestCorner.source,
        fromLower: Boolean(bestCorner.fromLower || bestCorner.hasLowerAnchor),
        anchorPt: { x: bestCorner.x, y: bestCorner.y },
        guides: []
      };
    }

    let snapX = gridStepMm > 0 ? Math.round(pt.x / gridStepMm) * gridStepMm : Math.round(pt.x);
    let snapY = gridStepMm > 0 ? Math.round(pt.y / gridStepMm) * gridStepMm : Math.round(pt.y);
    let bestDx = tolMm + 1;
    let bestDy = tolMm + 1;
    let hitX = null;
    let hitY = null;

    for (const seg of anchors.segments) {
      if (Math.abs(seg.ax - seg.bx) <= 20) {
        const minY = Math.min(seg.ay, seg.by) - tolMm;
        const maxY = Math.max(seg.ay, seg.by) + tolMm;
        const dx = Math.abs(pt.x - seg.ax);
        if (pt.y >= minY && pt.y <= maxY && dx < bestDx) {
          bestDx = dx;
          snapX = seg.ax;
          hitX = { x: seg.ax, y1: Math.min(seg.ay, seg.by), y2: Math.max(seg.ay, seg.by), fromLower: seg.fromLower };
        }
      }
      if (Math.abs(seg.ay - seg.by) <= 20) {
        const minX = Math.min(seg.ax, seg.bx) - tolMm;
        const maxX = Math.max(seg.ax, seg.bx) + tolMm;
        const dy = Math.abs(pt.y - seg.ay);
        if (pt.x >= minX && pt.x <= maxX && dy < bestDy) {
          bestDy = dy;
          snapY = seg.ay;
          hitY = { y: seg.ay, x1: Math.min(seg.ax, seg.bx), x2: Math.max(seg.ax, seg.bx), fromLower: seg.fromLower };
        }
      }
    }
    for (const r of anchors.rects) {
      for (const rx of [r.x, r.x + r.w]) {
        const dx = Math.abs(pt.x - rx);
        if (pt.y >= r.y - tolMm && pt.y <= r.y + r.d + tolMm && dx < bestDx) {
          bestDx = dx;
          snapX = rx;
          hitX = { x: rx, y1: r.y, y2: r.y + r.d, fromLower: r.fromLower };
        }
      }
      for (const ry of [r.y, r.y + r.d]) {
        const dy = Math.abs(pt.y - ry);
        if (pt.x >= r.x - tolMm && pt.x <= r.x + r.w + tolMm && dy < bestDy) {
          bestDy = dy;
          snapY = ry;
          hitY = { y: ry, x1: r.x, x2: r.x + r.w, fromLower: r.fromLower };
        }
      }
    }

    const guides = [];
    if (hitX) guides.push({ kind: 'align', x1: hitX.x, y1: hitX.y1, x2: hitX.x, y2: hitX.y2 });
    if (hitY) guides.push({ kind: 'align', x1: hitY.x1, y1: hitY.y, x2: hitY.x2, y2: hitY.y });
    return {
      x: snapX,
      y: snapY,
      snapped: Boolean(hitX || hitY),
      anchorKind: (hitX || hitY) ? 'wall_edge' : null,
      fromLower: Boolean(hitX?.fromLower || hitY?.fromLower),
      anchorPt: (hitX || hitY) ? { x: snapX, y: snapY } : null,
      guides
    };
  }

  /**
   * Tạo tầng mới đồng trục 1 chạm:
   * - Nếu tầng dưới có các xưởng cùng chiều cao tường -> tạo 1 tầng đồng trục như chuẩn truyền thống.
   * - Nếu tầng dưới có từ 2 xưởng trở lên với chiều cao tường khác nhau -> tự động tách tầng lệch cốt khít đỉnh tường từng xưởng để không làm sàn xưởng thấp lơ lửng trên không.
   */
  addCoaxialLevel(opts = {}) {
    this.snapshot();
    const sorted = [...(this.factory.levels || [])].sort((a, b) => a.elevation - b.elevation);
    const top = (opts.sourceLevelId ? sorted.find(l => l.id === opts.sourceLevelId) : null)
      || sorted[sorted.length - 1]
      || { id: 'lv-1', elevation: 0, height: 3600 };

    const cloneSlabToLevel = (s, targetLv, nextWsId) => {
      const clonedSlab = {
        ...s,
        id: uid('slab'),
        levelId: targetLv.id,
        name: `${targetLv.name} · ${s.name || 'Sàn'}`,
        ...(Array.isArray(s.polys) && s.polys.length > 0
          ? {
              polys: s.polys.map(pl => ({
                outer: (pl.outer || []).map(pt => [pt[0], pt[1]]),
                holes: (pl.holes || []).map(hr => hr.map(pt => [pt[0], pt[1]]))
              }))
            }
          : {})
      };
      delete clonedSlab.z;
      delete clonedSlab.roofEnabled;
      delete clonedSlab.roofStyle;
      delete clonedSlab.roofColor;
      if (nextWsId) clonedSlab.workshopId = nextWsId;
      else delete clonedSlab.workshopId;
      return clonedSlab;
    };

    // Kiểm tra xem tầng dưới có nhiều xưởng có chiều cao đỉnh tường khác nhau không (khi không ép heightFromPrevMm)
    const wsOnTop = !opts.heightFromPrevMm ? this.getWorkshops(top.id) : [];
    if (wsOnTop.length > 1) {
      const buckets = [];
      for (const ws of wsOnTop) {
        const wH = this.computeWorkshopWallTopStepMm(ws.id, top.id);
        let b = buckets.find(bk => Math.abs(bk.stepH - wH) <= 150);
        if (!b) {
          b = { stepH: wH, workshops: [] };
          buckets.push(b);
        } else {
          b.stepH = Math.max(b.stepH, wH);
        }
        b.workshops.push(ws);
      }

      if (buckets.length > 1) {
        buckets.sort((a, b) => a.stepH - b.stepH);
        const nextStoryIdx = this.getLevelStoryIndex(top.id) + 1;
        const createdLevels = [];
        const wsToNewLv = new Map();
        const actWsId = this.activeWorkshopId;
        let preferredLv = null;

        for (const bk of buckets) {
          const nextElev = Math.round(Number(top.elevation || 0) + bk.stepH);
          let targetLv = (this.factory.levels || []).find(
            l => l && l.id !== top.id &&
              Math.abs(Number(l.elevation || 0) - nextElev) <= 150 &&
              this.getLevelStoryIndex(l.id) === nextStoryIdx &&
              (!l.parentLevelId || l.parentLevelId === top.id)
          );
          if (!targetLv) {
            const firstWsName = bk.workshops.length === 1
              ? (bk.workshops[0].customName || `X${bk.workshops[0].indexOnLevel}`)
              : '';
            const lvName = opts.name
              ? String(opts.name).trim()
              : (firstWsName ? `Tầng ${nextStoryIdx} · ${firstWsName}` : `Tầng ${nextStoryIdx}`);
            targetLv = {
              id: uid('lv'),
              name: lvName,
              elevation: nextElev,
              height: bk.stepH,
              storyIndex: nextStoryIdx,
              parentLevelId: top.id,
              ...(bk.workshops.length === 1 ? { parentWorkshopId: bk.workshops[0].id } : {}),
              visible: true
            };
            this.factory.levels.push(targetLv);
          } else {
            targetLv.visible = true;
          }
          createdLevels.push(targetLv);

          for (const ws of bk.workshops) {
            wsToNewLv.set(ws.id, { lv: targetLv, stepH: bk.stepH });
            if (ws.id === actWsId) preferredLv = targetLv;
            const sharedUpperWsId = ws.slabs.length > 1 ? uid('ws') : null;
            for (const s of ws.slabs) {
              if (s.roofEnabled) delete s.roofEnabled;
              this.factory.slabs.push(cloneSlabToLevel(s, targetLv, sharedUpperWsId));
            }
          }
        }

        this.factory.levels.sort((a, b) => a.elevation - b.elevation);

        if (opts.inheritColumns !== false) {
          const srcCols = (this.factory.parts || []).filter(p =>
            (p.levelId || 'lv-1') === top.id && (p.lineId === 'line-struct' || p.shape === 'column')
          );
          for (const col of srcCols) {
            const colWsId = this.resolveWorkshopIdForPoint(top.id, col.x, col.y);
            const dest = wsToNewLv.get(colWsId) || { lv: createdLevels[0], stepH: createdLevels[0].height };
            this.factory.parts.push({
              ...col,
              id: uid('part'),
              levelId: dest.lv.id,
              h: Math.min(dest.stepH, Number(col.h || 3800))
            });
          }
        }

        let linkedElev = false;
        for (const p of (this.factory.parts || [])) {
          if (!isElevatorPart(p)) continue;
          const pLv = p.levelId || 'lv-1';
          const hasValidTarget = p.targetLevelId && p.targetLevelId !== pLv && (this.factory.levels || []).some(l => l.id === p.targetLevelId);
          if (!hasValidTarget && pLv === top.id) {
            const pWsId = this.resolveWorkshopIdForPoint(top.id, p.x, p.y);
            const dest = wsToNewLv.get(pWsId) || { lv: createdLevels[0] };
            p.targetLevelId = dest.lv.id;
            p.cutsUpperSlab = true;
            linkedElev = true;
          }
        }
        if (linkedElev) this.syncVehicleRoutingFromScene(false);

        const primaryLv = preferredLv || createdLevels[createdLevels.length - 1];
        if (opts.activateNow !== false && !this.floorPickerOpen && primaryLv) {
          this.activeLevelId = primaryLv.id;
        }
        this._wsCacheSig = '';
        this.emit('geometry');
        return primaryLv;
      }
    }

    const autoWallStepMm = this.computeLevelWallTopStepMm(top.id);
    const stepH = Math.max(2400, Math.round(Number(opts.heightFromPrevMm || autoWallStepMm)));
    if (!opts.heightFromPrevMm && top && this.factory.levels?.includes(top)) {
      top.height = stepH;
    }
    const nextStoryIdx = this.getLevelStoryIndex(top.id) + 1;
    const nextElev = Number(top.elevation || 0) + stepH;
    const lv = {
      id: uid('lv'),
      name: opts.name ? String(opts.name).trim() : `Tầng ${nextStoryIdx}`,
      elevation: nextElev,
      height: stepH,
      storyIndex: nextStoryIdx,
      parentLevelId: top.id,
      visible: true
    };
    this.factory.levels.push(lv);
    this.factory.levels.sort((a, b) => a.elevation - b.elevation);

    // Sao chép nguyên tấm sàn mặt bằng chính từ tầng ngay dưới (không nhân bản hành lang lửng z > 350mm; deep-clone s.polys)
    let srcSlabsRaw = (this.factory.slabs || []).filter(s => (s.levelId || 'lv-1') === top.id);
    if (!srcSlabsRaw.length) {
      srcSlabsRaw = (this.factory.slabs || []).filter(s => (s.levelId || 'lv-1') === (sorted[0]?.id || 'lv-1'));
    }
    const hasSrcGround = srcSlabsRaw.some(s => (Number(s?.z) || 0) <= 350);
    const srcSlabs = hasSrcGround
      ? srcSlabsRaw.filter(s => (Number(s?.z) || 0) <= 350)
      : srcSlabsRaw;
    if (srcSlabs.length) {
      const wsRemap = new Map();
      for (const s of srcSlabs) {
        if (s.roofEnabled) delete s.roofEnabled;
        let nextWsId = undefined;
        if (s.workshopId) {
          if (!wsRemap.has(s.workshopId)) wsRemap.set(s.workshopId, uid('ws'));
          nextWsId = wsRemap.get(s.workshopId);
        }
        this.factory.slabs.push(cloneSlabToLevel(s, lv, nextWsId));
      }
    } else {
      const lowerWalls = (this.factory.paths || []).filter(p => p && p.kind === 'wall' && (p.levelId || 'lv-1') === top.id);
      let minWX = Infinity, minWY = Infinity, maxWX = -Infinity, maxWY = -Infinity;
      for (const w of lowerWalls) {
        for (const pt of w.points || []) {
          minWX = Math.min(minWX, pt.x);
          minWY = Math.min(minWY, pt.y);
          maxWX = Math.max(maxWX, pt.x);
          maxWY = Math.max(maxWY, pt.y);
        }
      }
      const hasWallBounds = Number.isFinite(minWX) && (maxWX - minWX) >= 500 && (maxWY - minWY) >= 500;
      const sx = hasWallBounds ? Math.round(minWX) : 0;
      const sy = hasWallBounds ? Math.round(minWY) : 0;
      const defW = hasWallBounds ? Math.round(maxWX - minWX) : Math.max(12000, Math.round(Number(this.factory.meta?.width || 24000)));
      const defD = hasWallBounds ? Math.round(maxWY - minWY) : Math.max(10000, Math.round(Number(this.factory.meta?.depth || 16000)));
      this.factory.slabs.push({
        id: uid('slab'),
        levelId: lv.id,
        name: `Sàn ${lv.name}`,
        x: sx,
        y: sy,
        w: defW,
        d: defD,
        surface: 'epoxy_esd',
        tileW: 600,
        tileL: 600,
        color: '#cbd5e1',
        thickness: 160
      });
    }

    // Kế thừa hệ cột kết cấu đồng trục (nếu có) để lưới cột xuyên tầng chuẩn kiến trúc nhà xưởng
    if (opts.inheritColumns !== false) {
      const srcCols = (this.factory.parts || []).filter(p =>
        (p.levelId || 'lv-1') === top.id && (p.lineId === 'line-struct' || p.shape === 'column')
      );
      for (const col of srcCols) {
        this.factory.parts.push({
          ...col,
          id: uid('part'),
          levelId: lv.id,
          h: Math.min(stepH, Number(col.h || 3800))
        });
      }
    }

    if (opts.activateNow !== false && !this.floorPickerOpen) {
      this.activeLevelId = lv.id;
    }
    // Tự động nối các thang máy đặt tại tầng dưới chưa có tầng đích lên tầng mới vừa tạo
    let linkedElev = false;
    for (const p of (this.factory.parts || [])) {
      if (!isElevatorPart(p)) continue;
      const pLv = p.levelId || 'lv-1';
      const hasValidTarget = p.targetLevelId && p.targetLevelId !== pLv && (this.factory.levels || []).some(l => l.id === p.targetLevelId);
      if (!hasValidTarget && pLv === top.id) {
        p.targetLevelId = lv.id;
        p.cutsUpperSlab = true;
        linkedElev = true;
      }
    }
    if (linkedElev) this.syncVehicleRoutingFromScene(false);
    this._wsCacheSig = '';
    this.emit('geometry');
    return lv;
  }

  resolveElevatorLevels(elevPart) {
    if (!elevPart) return null;
    const sorted = [...(this.factory.levels || [])].sort((a, b) => (a.elevation || 0) - (b.elevation || 0));
    if (!sorted.length) return null;
    const ex = Number(elevPart.x) || 0;
    const ey = Number(elevPart.y) || 0;
    const levelCoversElev = (lvId) => {
      const groundSlabs = (this.factory.slabs || []).filter(
        s => s && (s.levelId || 'lv-1') === lvId && (Number(s.z) || 0) <= 350
      );
      if (!groundSlabs.length) return true; // Tầng trống chưa vẽ sàn vẫn cho phép dừng
      return groundSlabs.some(s =>
        pointInSlab2D(ex, ey, s) ||
        (ex >= s.x - 600 && ex <= s.x + s.w + 600 && ey >= s.y - 600 && ey <= s.y + s.d + 600)
      );
    };

    const fromLvId = elevPart.levelId || sorted[0].id || 'lv-1';
    const fromIdx = Math.max(0, sorted.findIndex(l => l.id === fromLvId));
    const fromLevel = sorted[fromIdx] || sorted[0];
    let toLevel = elevPart.targetLevelId
      ? sorted.find(l => l.id === elevPart.targetLevelId && l.id !== fromLevel.id) || null
      : null;
    if (!toLevel && sorted.length > 1) {
      // Ưu tiên tầng gần nhất phía trên có mặt sàn bao phủ tọa độ thang máy (hoặc tầng trống chưa có sàn); tuyệt đối không nối sang tầng lệch cốt của xưởng khác!
      const higherCovering = sorted.slice(fromIdx + 1).find(l => levelCoversElev(l.id));
      const lowerCovering = [...sorted.slice(0, fromIdx)].reverse().find(l => levelCoversElev(l.id));
      toLevel = higherCovering || lowerCovering || null;
    }
    const toIdx = toLevel ? sorted.findIndex(l => l.id === toLevel.id) : -1;
    const lowerLevel = (!toLevel || (fromLevel.elevation || 0) <= (toLevel.elevation || 0)) ? fromLevel : toLevel;
    const upperLevel = (!toLevel || (fromLevel.elevation || 0) <= (toLevel.elevation || 0)) ? toLevel : fromLevel;
    const lowIdx = toIdx >= 0 ? Math.min(fromIdx, toIdx) : fromIdx;
    const highIdx = toIdx >= 0 ? Math.max(fromIdx, toIdx) : fromIdx;
    const servedLevels = (toIdx >= 0 && toIdx !== fromIdx)
      ? sorted.slice(lowIdx, highIdx + 1).filter((lv, k, arr) => k === 0 || k === arr.length - 1 || levelCoversElev(lv.id))
      : [fromLevel];
    const portalLevels = servedLevels.filter(l => l.id !== fromLevel.id);
    return {
      fromLevel,
      toLevel,
      lowerLevel,
      upperLevel,
      servedLevels,
      portalLevels,
      fromIndex: this.getLevelStoryIndex(fromLevel.id),
      toIndex: toLevel ? this.getLevelStoryIndex(toLevel.id) : null,
      lowerIndex: this.getLevelStoryIndex(lowerLevel.id),
      upperIndex: upperLevel ? this.getLevelStoryIndex(upperLevel.id) : this.getLevelStoryIndex(lowerLevel.id)
    };
  }

  updateLevel(levelId, patch = {}) {
    const lv = this.factory.levels.find(l => l.id === levelId);
    if (!lv) return null;
    this.snapshot();
    const oldHeight = Math.max(2400, Number(lv.height || 4500));
    if (patch.name !== undefined) {
      const clean = String(patch.name).trim();
      if (clean) lv.name = clean;
    }
    if (patch.height !== undefined && Number.isFinite(Number(patch.height))) {
      const newH = Math.max(2400, Math.min(18000, Math.round(Number(patch.height))));
      lv.height = newH;
    }
    if (patch.elevation !== undefined && Number.isFinite(Number(patch.elevation))) {
      lv.elevation = Math.max(0, Math.round(Number(patch.elevation)));
    } else if (patch.storyStepChanged) {
      const delta = Math.max(2400, Number(lv.height || 4500)) - oldHeight;
      if (delta !== 0) {
        this._cascadeSplitLevelElevation(lv.id, delta);
      }
    }
    this.factory.levels.sort((a, b) => a.elevation - b.elevation);
    this._wsCacheSig = '';
    this.emit('geometry');
    return lv;
  }

  removeLevel(levelId) {
    if ((this.factory.levels?.length || 0) <= 1) return false;
    const idx = this.factory.levels.findIndex(l => l.id === levelId);
    if (idx < 0) return false;
    this.snapshot();
    this.factory.levels.splice(idx, 1);
    this.factory.slabs = (this.factory.slabs || []).filter(s => (s.levelId || 'lv-1') !== levelId);
    this.factory.floorMarkings = (this.factory.floorMarkings || []).filter(m => (m.levelId || 'lv-1') !== levelId);
    this.factory.paths = (this.factory.paths || []).filter(p => (p.levelId || 'lv-1') !== levelId);
    this.factory.parts = (this.factory.parts || []).filter(p => (p.levelId || 'lv-1') !== levelId);
    this.selectedIds.clear();
    this.selectedSlabId = null;
    this.selectedMarkingId = null;
    this.selectedPathId = null;
    if (this.activeLevelId === levelId) {
      const fallback = this.factory.levels[Math.max(0, idx - 1)] || this.factory.levels[0];
      this.activeLevelId = fallback?.id || 'lv-1';
    }
    this.syncRoutingFromOperators(false);
    this.syncVehicleRoutingFromScene(false);
    this.syncCrowdRoutingFromScene(false);
    this.emit('geometry');
    return true;
  }

  addSlab(spec) {
    this.snapshot();
    const zMm = Math.max(0, Math.round(Number(spec.z) || 0));
    const hasPolys = Array.isArray(spec.polys) && spec.polys.length > 0;
    const slab = {
      id: uid('slab'),
      levelId: spec.levelId || this.activeLevelId,
      name: spec.name || 'Sàn mới',
      x: Math.round(spec.x),
      y: Math.round(spec.y),
      w: Math.max(500, Math.round(spec.w)),
      d: Math.max(500, Math.round(spec.d)),
      ...(zMm > 0 ? { z: zMm } : {}),
      ...(hasPolys ? { polys: spec.polys } : {}),
      surface: spec.surface || 'tile',
      tileW: Math.max(100, Math.round(spec.tileW || 600)),
      tileL: Math.max(100, Math.round(spec.tileL || 600)),
      color: spec.color || '#cbd5e1',
      thickness: spec.thickness || 160,
      ...(spec.workshopId ? { workshopId: String(spec.workshopId) } : {}),
      ...(spec.workshopName ? { workshopName: String(spec.workshopName).trim() } : {}),
      ...(spec.wsVisible !== undefined ? { wsVisible: Boolean(spec.wsVisible) } : {}),
      ...(spec.wsGhost !== undefined ? { wsGhost: Boolean(spec.wsGhost) } : {}),
      ...(spec.floorLabel ? { floorLabel: String(spec.floorLabel).trim() } : {}),
      ...(spec.floorLabelRot !== undefined ? { floorLabelRot: Number(spec.floorLabelRot) || 0 } : {})
    };
    if (this.spatialScopeMode === 'workshop') {
      slab.wsVisible = true;
      slab.wsGhost = false;
      this.activeWorkshopId = slab.workshopId || slab.id;
    }
    this.factory.slabs.push(slab);
    // Mở rộng khung dự án nếu vẽ sàn vượt ra ngoài biên hiện tại
    this.factory.meta.width = Math.max(this.factory.meta.width, slab.x + slab.w + 4000);
    this.factory.meta.depth = Math.max(this.factory.meta.depth, slab.y + slab.d + 4000);
    this.selectedSlabId = slab.id;
    this.selectedIds.clear();
    this.emit('geometry');
    return slab;
  }

  updateSlab(slabId, patch, recordHistory = true) {
    const s = this.factory.slabs.find(x => x.id === slabId);
    if (!s) return;
    if (recordHistory) this.snapshot();
    const oldBox = { x: s.x, y: s.y, w: s.w, d: s.d };
    const sizeChanged = Boolean(
      patch && (('x' in patch) || ('y' in patch) || ('w' in patch) || ('d' in patch)) && !('polys' in patch)
    );
    Object.assign(s, patch);
    if ('z' in (patch || {})) {
      const zMm = Math.round(Number(s.z) || 0);
      if (zMm > 0) s.z = zMm;
      else delete s.z;
    }
    if (sizeChanged && Array.isArray(s.polys) && s.polys.length > 0) {
      s.polys = transformSlabPolys(s.polys, oldBox, { x: s.x, y: s.y, w: s.w, d: s.d });
    }
    this.emit('geometry');
  }

  deleteSlab(slabId) {
    const idx = this.factory.slabs.findIndex(x => x.id === slabId);
    if (idx < 0) return false;
    this.snapshot();
    this.factory.slabs.splice(idx, 1);
    if (this.selectedSlabId === slabId) this.selectedSlabId = null;
    this.emit('geometry');
    return true;
  }

  addFloorMarking(spec) {
    this.snapshot();
    if (!Array.isArray(this.factory.floorMarkings)) this.factory.floorMarkings = [];
    const fm = {
      id: uid('fm'),
      levelId: spec.levelId || this.activeLevelId,
      markingType: spec.markingType || 'yellow_zone',
      label: String(spec.label || '').trim(),
      targetUph: Math.max(0, Math.round(Number(spec.targetUph) || 0)),
      name: spec.name || 'Ô Vạch Sàn 5S',
      x: Math.round(spec.x),
      y: Math.round(spec.y),
      w: Math.max(250, Math.round(spec.w)),
      d: Math.max(250, Math.round(spec.d)),
      ...(spec.floorLabel ? { floorLabel: String(spec.floorLabel).trim() } : {}),
      ...(spec.floorLabelRot !== undefined ? { floorLabelRot: Number(spec.floorLabelRot) || 0 } : {})
    };
    this.factory.floorMarkings.push(fm);
    if (fm.targetUph > 0) {
      const idx = buildLineZonesIndex(this.factory.floorMarkings, this.factory.parts || []);
      const info = idx.resolvePointLine(fm.x + fm.w * 0.5, fm.y + fm.d * 0.5, fm.levelId, 0);
      if (info?.lineKey) {
        applyLineTargetUphToParts(this.factory.parts || [], this.factory.floorMarkings, info.lineKey, fm.targetUph, false);
      }
    }
    this.selectedMarkingId = fm.id;
    this.selectedSlabId = null;
    this.selectedPathId = null;
    this.selectedIds.clear();
    this.syncRoutingFromOperators(false);
    this.syncVehicleRoutingFromScene(false);
    this.emit('geometry');
    return fm;
  }

  updateFloorMarking(fmId, patch, recordHistory = true) {
    const fm = (this.factory.floorMarkings || []).find(x => x.id === fmId);
    if (!fm) return;
    if (recordHistory) this.snapshot();
    if ('targetUph' in patch) {
      patch = { ...patch, targetUph: Math.max(0, Math.round(Number(patch.targetUph) || 0)) };
    }
    const linesObj = (this.factory.lineRoutings?.lines && typeof this.factory.lineRoutings.lines === 'object')
      ? this.factory.lineRoutings.lines
      : (this.factory.lineRoutings && typeof this.factory.lineRoutings === 'object' ? this.factory.lineRoutings : null);
    let oldLineKey = '';
    if ('label' in patch && linesObj) {
      const preIdx = buildLineZonesIndex(this.factory.floorMarkings, this.factory.parts || []);
      oldLineKey = preIdx.resolvePointLine(fm.x + fm.w * 0.5, fm.y + fm.d * 0.5, fm.levelId || 'lv-1', 0)?.lineKey || '';
    }
    Object.assign(fm, patch);
    if (oldLineKey && 'label' in patch && linesObj) {
      const postIdx = buildLineZonesIndex(this.factory.floorMarkings, this.factory.parts || []);
      const newLineKey = postIdx.resolvePointLine(fm.x + fm.w * 0.5, fm.y + fm.d * 0.5, fm.levelId || 'lv-1', 0)?.lineKey || '';
      if (newLineKey && newLineKey !== oldLineKey && !postIdx.linesByKey.has(oldLineKey)) {
        for (const k of Object.keys(linesObj)) {
          if (k === oldLineKey || k.startsWith(`${oldLineKey}::`)) {
            const mappedKey = k === oldLineKey ? newLineKey : `${newLineKey}${k.slice(oldLineKey.length)}`;
            const gr = linesObj[k];
            if (gr && typeof gr === 'object') {
              gr.lineKey = mappedKey;
              gr.baseLineKey = newLineKey;
              if (Array.isArray(gr.nodes)) {
                for (const nd of gr.nodes) {
                  if (!nd || !nd.lineKey) continue;
                  if (nd.lineKey === k) nd.lineKey = mappedKey;
                  else if (nd.lineKey === oldLineKey) nd.lineKey = newLineKey;
                }
              }
            }
            if (!linesObj[mappedKey]) linesObj[mappedKey] = gr;
            delete linesObj[k];
          }
        }
      }
    }
    if ('targetUph' in patch) {
      const idx = buildLineZonesIndex(this.factory.floorMarkings, this.factory.parts || []);
      const info = idx.resolvePointLine(fm.x + fm.w * 0.5, fm.y + fm.d * 0.5, fm.levelId || 'lv-1', 0);
      if (info?.lineKey) {
        for (const other of this.factory.floorMarkings || []) {
          const oInfo = idx.resolvePointLine(other.x + other.w * 0.5, other.y + other.d * 0.5, other.levelId || 'lv-1', 0);
          if (oInfo?.lineKey === info.lineKey) other.targetUph = fm.targetUph;
        }
        if (fm.targetUph > 0) {
          applyLineTargetUphToParts(this.factory.parts || [], this.factory.floorMarkings, info.lineKey, fm.targetUph, false);
        }
      }
    }
    this.syncRoutingFromOperators(false);
    this.syncVehicleRoutingFromScene(false);
    this.emit('geometry');
  }

  setLineTargetUph(lineKey, targetUph, recordHistory = true, forceAll = false) {
    const normKey = normalizeLabelKey(lineKey);
    const uph = Math.max(0, Math.round(Number(targetUph) || 0));
    if (!normKey) return 0;
    if (recordHistory) this.snapshot();
    const idx = buildLineZonesIndex(this.factory.floorMarkings || [], this.factory.parts || []);
    const entry = idx.linesByKey.get(normKey);
    const idSet = new Set(entry?.markingIds || []);
    for (const fm of this.factory.floorMarkings || []) {
      if (idSet.has(fm.id)) fm.targetUph = uph;
    }
    const updated = uph > 0
      ? applyLineTargetUphToParts(this.factory.parts || [], this.factory.floorMarkings || [], normKey, uph, forceAll)
      : 0;
    this.emit('geometry');
    return updated;
  }

  deleteFloorMarking(fmId) {
    const list = this.factory.floorMarkings || [];
    const idx = list.findIndex(x => x.id === fmId);
    if (idx < 0) return false;
    this.snapshot();
    list.splice(idx, 1);
    if (this.selectedMarkingId === fmId) this.selectedMarkingId = null;
    this.syncRoutingFromOperators(false);
    this.syncVehicleRoutingFromScene(false);
    this.emit('geometry');
    return true;
  }

  deletePathById(pathId) {
    const list = this.factory.paths || [];
    const idx = list.findIndex(x => x.id === pathId);
    if (idx < 0) return false;
    this.snapshot();
    list.splice(idx, 1);
    if (this.selectedPathId === pathId) this.selectedPathId = null;
    this.emit('geometry');
    return true;
  }

  // ==================== HÍT MÉP & GỘP (MERGE) SÀN, VẠCH 5S, TƯỜNG, LỐI ĐI ====================
  snapRectToNeighbors(rect, kind = 'slab', excludeId = null, snapTolMm = 240) {
    const lvId = rect.levelId || this.activeLevelId || 'lv-1';
    const list = kind === 'marking'
      ? (this.factory.floorMarkings || [])
      : (this.factory.slabs || []);

    const siblings = list.filter(item => {
      if (!item || item.id === excludeId) return false;
      if ((item.levelId || 'lv-1') !== lvId) return false;
      if (kind === 'marking') return !rect.markingType || item.markingType === rect.markingType;
      return true;
    });

    // Trên các tầng trên (T2, T3...): bổ sung biên dạng sàn & khung tường chịu lực của tầng ngay dưới làm điểm neo từ tính (không gộp xuyên tầng)
    const lowerAnchors = [];
    const lowerLv = this.getLowerSupportingLevel(lvId);
    if (lowerLv && kind === 'slab') {
      for (const ls of this.factory.slabs || []) {
        if (ls && (ls.levelId || 'lv-1') === lowerLv.id) {
          lowerAnchors.push({ x: ls.x, y: ls.y, w: ls.w, d: ls.d, isLowerAnchor: true });
        }
      }
      const lWalls = (this.factory.paths || []).filter(p => p && p.kind === 'wall' && (p.levelId || 'lv-1') === lowerLv.id);
      if (lWalls.length) {
        let wx0 = Infinity, wy0 = Infinity, wx1 = -Infinity, wy1 = -Infinity;
        for (const w of lWalls) {
          for (const pt of w.points || []) {
            wx0 = Math.min(wx0, pt.x); wy0 = Math.min(wy0, pt.y);
            wx1 = Math.max(wx1, pt.x); wy1 = Math.max(wy1, pt.y);
          }
        }
        if (Number.isFinite(wx0) && (wx1 - wx0) >= 400 && (wy1 - wy0) >= 400) {
          lowerAnchors.push({ x: Math.round(wx0), y: Math.round(wy0), w: Math.round(wx1 - wx0), d: Math.round(wy1 - wy0), isLowerAnchor: true });
        }
      }
    }

    const snapTargets = [...siblings, ...lowerAnchors];

    let nx = Math.round(rect.x);
    let ny = Math.round(rect.y);
    const nw = Math.round(rect.w);
    const nd = Math.round(rect.d);
    let bestDx = Infinity;
    let bestDy = Infinity;
    let guideX = null;
    let guideY = null;

    for (const s of snapTargets) {
      const sx0 = s.x, sx1 = s.x + s.w;
      const sy0 = s.y, sy1 = s.y + s.d;
      const yNear = Math.max(ny, sy0) <= Math.min(ny + nd, sy1) + snapTolMm * 2;
      const xNear = Math.max(nx, sx0) <= Math.min(nx + nw, sx1) + snapTolMm * 2;
      const lowerBias = s.isLowerAnchor ? 12 : 0;

      if (yNear) {
        const xCands = [
          { targetX: sx1, edgeX: sx1, flush: !s.isLowerAnchor },
          { targetX: sx0 - nw, edgeX: sx0, flush: !s.isLowerAnchor },
          { targetX: sx0, edgeX: sx0, flush: Boolean(s.isLowerAnchor) },
          { targetX: sx1 - nw, edgeX: sx1, flush: Boolean(s.isLowerAnchor) }
        ];
        for (const c of xCands) {
          const diff = Math.abs(c.targetX - nx);
          const score = diff + (c.flush ? 0 : 25) + lowerBias;
          if (diff <= snapTolMm && score < bestDx) {
            bestDx = score;
            nx = c.targetX;
            guideX = { x: c.edgeX, y1: Math.min(ny, sy0) - 300, y2: Math.max(ny + nd, sy1) + 300 };
          }
        }
      }

      if (xNear) {
        const yCands = [
          { targetY: sy1, edgeY: sy1, flush: !s.isLowerAnchor },
          { targetY: sy0 - nd, edgeY: sy0, flush: !s.isLowerAnchor },
          { targetY: sy0, edgeY: sy0, flush: Boolean(s.isLowerAnchor) },
          { targetY: sy1 - nd, edgeY: sy1, flush: Boolean(s.isLowerAnchor) }
        ];
        for (const c of yCands) {
          const diff = Math.abs(c.targetY - ny);
          const score = diff + (c.flush ? 0 : 25) + lowerBias;
          if (diff <= snapTolMm && score < bestDy) {
            bestDy = score;
            ny = c.targetY;
            guideY = { y: c.edgeY, x1: Math.min(nx, sx0) - 300, x2: Math.max(nx + nw, sx1) + 300 };
          }
        }
      }
    }

    const guides = [];
    if (guideX) guides.push({ kind: 'align', x1: guideX.x, y1: guideX.y1, x2: guideX.x, y2: guideX.y2 });
    if (guideY) guides.push({ kind: 'align', x1: guideY.x1, y1: guideY.y, x2: guideY.x2, y2: guideY.y });

    // Đặt cạnh hút vào nhau và gộp vào nhau là 2 cơ chế hoàn toàn độc lập: tấm sàn (slab) chỉ hút sát mép, KHÔNG tự động gộp!
    const willMerge = kind === 'slab'
      ? false
      : siblings.some(s => this._canRectsMerge({ ...rect, x: nx, y: ny, w: nw, d: nd }, s, 120, false));
    return { x: nx, y: ny, w: nw, d: nd, snapped: guides.length > 0, willMerge, guides };
  }

  _canRectsMerge(a, b, tolMm = 120, allowBoundingUnion = false) {
    const ax0 = a.x, ax1 = a.x + a.w, ay0 = a.y, ay1 = a.y + a.d;
    const bx0 = b.x, bx1 = b.x + b.w, by0 = b.y, by1 = b.y + b.d;
    const xTouch = Math.max(ax0, bx0) <= Math.min(ax1, bx1) + tolMm;
    const yTouch = Math.max(ay0, by0) <= Math.min(ay1, by1) + tolMm;
    if (!xTouch || !yTouch) return false;
    // 1. Nằm gọn bên trong nhau
    if (
      (ax0 >= bx0 - tolMm && ax1 <= bx1 + tolMm && ay0 >= by0 - tolMm && ay1 <= by1 + tolMm) ||
      (bx0 >= ax0 - tolMm && bx1 <= ax1 + tolMm && by0 >= ay0 - tolMm && by1 <= ay1 + tolMm)
    ) {
      return true;
    }
    // 2. Nối tiếp ngang (cùng chiều cao Y & D)
    if (Math.abs(ay0 - by0) <= tolMm && Math.abs(ay1 - by1) <= tolMm) return true;
    // 3. Nối tiếp dọc (cùng bề rộng X & W)
    if (Math.abs(ax0 - bx0) <= tolMm && Math.abs(ax1 - bx1) <= tolMm) return true;
    // 4. Người dùng bấm nút Gộp chủ động trên 2 vùng chạm / đè nhau
    return Boolean(allowBoundingUnion);
  }

  _tryUnionSlabPolys(target, other, pA, pB, rel, tolMm = 260) {
    let comps = booleanOpSlabPolys(pA, pB, 'union');
    if (comps.length >= pA.length + pB.length && !rel.overlaps && tolMm > 0) {
      // Thử kéo khít khe hở song song nhỏ (<= tolMm) trước khi cộng khối; tuyệt đối không gộp tấm chỉ chạm góc 0D!
      const ax0 = target.x, ax1 = target.x + target.w, ay0 = target.y, ay1 = target.y + target.d;
      const bx0 = other.x, bx1 = other.x + other.w, by0 = other.y, by1 = other.y + other.d;
      const xGap = Math.max(ax0 - bx1, bx0 - ax1);
      const yGap = Math.max(ay0 - by1, by0 - ay1);
      let dx = 0;
      let dy = 0;
      if (xGap > 0 && xGap <= tolMm && yGap < -50) {
        dx = ax1 <= bx0 ? -xGap : xGap;
      } else if (yGap > 0 && yGap <= tolMm && xGap < -50) {
        dy = ay1 <= by0 ? -yGap : yGap;
      }
      if (dx !== 0 || dy !== 0) {
        const pBSnap = pB.map(pl => ({
          outer: pl.outer.map(pt => [pt[0] + dx, pt[1] + dy]),
          holes: (pl.holes || []).map(hr => hr.map(pt => [pt[0] + dx, pt[1] + dy]))
        }));
        comps = booleanOpSlabPolys(pA, pBSnap, 'union');
      }
    }
    if (!comps.length || comps.length >= pA.length + pB.length) return null;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const c of comps) {
      if (c.bbox.x < minX) minX = c.bbox.x;
      if (c.bbox.y < minY) minY = c.bbox.y;
      if (c.bbox.x + c.bbox.w > maxX) maxX = c.bbox.x + c.bbox.w;
      if (c.bbox.y + c.bbox.d > maxY) maxY = c.bbox.y + c.bbox.d;
    }
    return {
      comps,
      bbox: {
        x: Math.round(minX),
        y: Math.round(minY),
        w: Math.round(maxX - minX),
        d: Math.round(maxY - minY)
      }
    };
  }

  _applyUnionResultToSlab(target, other, result) {
    target.x = result.bbox.x;
    target.y = result.bbox.y;
    target.w = result.bbox.w;
    target.d = result.bbox.d;
    if (result.comps.length === 1 && result.comps[0].isRect) {
      delete target.polys;
    } else {
      target.polys = result.comps.map(c => ({ outer: c.outer, holes: c.holes }));
    }
    if (other.workshopId && !target.workshopId) target.workshopId = other.workshopId;
    if (other.workshopName && !target.workshopName) target.workshopName = other.workshopName;
    target.name = `Sàn gộp ${(target.w / 1000).toFixed(1).replace(/\.0$/, '')}×${(target.d / 1000).toFixed(1).replace(/\.0$/, '')}m`;
  }

  mergeSlabWithNeighbors(slabId, explicit = false, recordHistory = false, tolMm = 130) {
    // Tấm sàn KHÔNG BAO GIỜ tự động gộp khi chỉ đặt sát cạnh hút vào nhau; chỉ gộp khi kích hoạt chủ động (explicit = true)!
    if (!explicit) return 0;
    const list = this.factory.slabs || [];
    const target = list.find(s => s.id === slabId);
    if (!target) return 0;
    let mergedCount = 0;
    let snapTaken = false;
    let changed = true;

    const targetZ = Number(target.z) || 0;
    const sameElev = (a, b) => Math.abs((Number(a.z) || 0) - (Number(b.z) || 0)) <= 50;

    // Pha 1: Gộp cộng khối (Boolean Union) chính xác cho các tấm sàn cùng tầng, cùng cao độ z, cùng chất liệu khi cạnh thẳng hàng khít nhau hoặc nằm đè chồng diện tích (GIỮ NGUYÊN BIÊN DẠNG, không phình thành khung bao)
    while (changed) {
      changed = false;
      for (let i = list.length - 1; i >= 0; i--) {
        const other = list[i];
        if (!other || other.id === target.id) continue;
        if ((other.levelId || 'lv-1') !== (target.levelId || 'lv-1')) continue;
        if (!sameElev(target, other)) continue;
        if ((other.surface || 'tile') !== (target.surface || 'tile')) continue;
        const pA = getSlabPolys(target);
        const pB = getSlabPolys(other);
        const rel = slabPolysOverlapOrTouch(pA, pB, tolMm);
        const collinearRect = !target.polys && !other.polys && this._canRectsMerge(target, other, tolMm, false);
        if (!rel.overlaps && !collinearRect) continue;

        const unionRes = this._tryUnionSlabPolys(target, other, pA, pB, rel, tolMm);
        if (!unionRes) continue;

        if (recordHistory && !snapTaken) {
          this.snapshot();
          snapTaken = true;
        }
        this._applyUnionResultToSlab(target, other, unionRes);
        list.splice(i, 1);
        mergedCount += 1;
        changed = true;
        break;
      }
    }

    // Dọn workshopId cũ nếu sau Pha 1 không còn tấm sàn nào khác chia sẻ cùng workshopId
    if (target.workshopId && !list.some(s => s && s.id !== target.id && s.workshopId === target.workshopId)) {
      delete target.workshopId;
    }

    // Pha 2: Với các tấm sàn chữ L / chữ T chạm cạnh hoặc khác chất liệu (cùng cao độ z) -> liên kết chung workshopId thành 1 Xưởng gộp mà vẫn giữ nguyên biên dạng chữ L!
    for (const other of list) {
      if (!other || other.id === target.id) continue;
      if ((other.levelId || 'lv-1') !== (target.levelId || 'lv-1')) continue;
      if (Math.abs((Number(other.z) || 0) - targetZ) > 50) continue;
      if (target.workshopId && other.workshopId === target.workshopId) continue;
      if (!this._canRectsMerge(target, other, tolMm, true)) continue;
      if (recordHistory && !snapTaken) {
        this.snapshot();
        snapTaken = true;
      }
      const wsId = target.workshopId || other.workshopId || uid('ws');
      target.workshopId = wsId;
      other.workshopId = wsId;
      mergedCount += 1;
    }

    if (mergedCount > 0) {
      this.selectedSlabId = target.id;
      this.activeWorkshopId = target.workshopId || target.id;
      this.emit('geometry');
    }
    return mergedCount;
  }

  /**
   * Cộng khối Boolean Union chính xác cho mọi tấm sàn chạm cạnh hoặc đè nhau cùng tầng / cao độ / chất liệu.
   * Giữ nguyên biên dạng chữ L / T / U / giật cấp / có lỗ; không bao giờ phình thành hình chữ nhật bao ngoài.
   */
  booleanUnionSlabWithNeighbors(slabId, recordHistory = true, tolMm = 260) {
    const list = this.factory.slabs || [];
    const target = list.find(s => s.id === slabId);
    if (!target) return { fusedCount: 0, linkedCount: 0 };
    let fusedCount = 0;
    let linkedCount = 0;
    let snapTaken = false;
    let changed = true;

    const sameElev = (a, b) => Math.abs((Number(a.z) || 0) - (Number(b.z) || 0)) <= 50;

    while (changed) {
      changed = false;
      for (let i = list.length - 1; i >= 0; i--) {
        const other = list[i];
        if (!other || other.id === target.id) continue;
        if ((other.levelId || 'lv-1') !== (target.levelId || 'lv-1')) continue;
        if (!sameElev(target, other)) continue;
        if ((other.surface || 'tile') !== (target.surface || 'tile')) continue;
        const pA = getSlabPolys(target);
        const pB = getSlabPolys(other);
        const rel = slabPolysOverlapOrTouch(pA, pB, tolMm);
        if (!rel.overlaps && !rel.touches) continue;

        const unionRes = this._tryUnionSlabPolys(target, other, pA, pB, rel, tolMm);
        if (!unionRes) continue;

        if (recordHistory && !snapTaken) {
          this.snapshot();
          snapTaken = true;
        }
        this._applyUnionResultToSlab(target, other, unionRes);
        list.splice(i, 1);
        fusedCount += 1;
        changed = true;
        break;
      }
    }

    if (target.workshopId && !list.some(s => s && s.id !== target.id && s.workshopId === target.workshopId)) {
      delete target.workshopId;
    }

    // Fallback liên kết xưởng cho các tấm chạm cạnh khác chất liệu (cùng tầng & cùng cao độ)
    if (fusedCount === 0) {
      for (const other of list) {
        if (!other || other.id === target.id) continue;
        if ((other.levelId || 'lv-1') !== (target.levelId || 'lv-1')) continue;
        if (!sameElev(target, other)) continue;
        if (target.workshopId && other.workshopId === target.workshopId) continue;
        const rel = slabPolysOverlapOrTouch(getSlabPolys(target), getSlabPolys(other), tolMm);
        if (!rel.overlaps && !rel.touches) continue;
        if (recordHistory && !snapTaken) {
          this.snapshot();
          snapTaken = true;
        }
        const wsId = target.workshopId || other.workshopId || uid('ws');
        target.workshopId = wsId;
        other.workshopId = wsId;
        linkedCount += 1;
      }
    }

    if (fusedCount > 0 || linkedCount > 0) {
      this.selectedSlabId = target.id;
      this.activeWorkshopId = target.workshopId || target.id;
      this.emit('geometry');
    }
    return { fusedCount, linkedCount };
  }

  /**
   * Trừ khối Boolean Subtract: lấy tấm sàn đang chọn làm dao cắt trừ khỏi mọi tấm sàn khác chồng lấn cùng tầng và cùng cao độ z, sau đó xóa dao cắt.
   */
  booleanSubtractSlabFromNeighbors(slabId, recordHistory = true) {
    const list = this.factory.slabs || [];
    const cutterIdx = list.findIndex(s => s.id === slabId);
    if (cutterIdx < 0) return { affectedCount: 0, createdPieces: 0 };
    const cutter = list[cutterIdx];
    const cutterPolys = getSlabPolys(cutter);
    const sameElev = (a, b) => Math.abs((Number(a.z) || 0) - (Number(b.z) || 0)) <= 50;

    const hitTargets = [];
    for (let i = 0; i < list.length; i++) {
      const other = list[i];
      if (!other || other.id === cutter.id) continue;
      if ((other.levelId || 'lv-1') !== (cutter.levelId || 'lv-1')) continue;
      if (!sameElev(cutter, other)) continue;
      const rel = slabPolysOverlapOrTouch(getSlabPolys(other), cutterPolys, 0);
      if (rel.overlaps) hitTargets.push(other);
    }
    if (!hitTargets.length) return { affectedCount: 0, createdPieces: 0 };

    if (recordHistory) this.snapshot();
    let affectedCount = 0;
    let createdPieces = 0;
    let firstSurvivingId = null;

    for (const target of hitTargets) {
      const comps = booleanOpSlabPolys(getSlabPolys(target), cutterPolys, 'subtract');
      affectedCount += 1;
      if (comps.length === 0) {
        const rmIdx = list.findIndex(s => s.id === target.id);
        if (rmIdx >= 0) list.splice(rmIdx, 1);
        continue;
      }
      const c0 = comps[0];
      target.x = Math.round(c0.bbox.x);
      target.y = Math.round(c0.bbox.y);
      target.w = Math.round(c0.bbox.w);
      target.d = Math.round(c0.bbox.d);
      if (c0.isRect) delete target.polys;
      else target.polys = [{ outer: c0.outer, holes: c0.holes }];
      if (!firstSurvivingId) firstSurvivingId = target.id;

      for (let pi = 1; pi < comps.length; pi++) {
        const cp = comps[pi];
        const piece = {
          ...target,
          id: uid('slab'),
          name: `${target.name || 'Sàn'} (${pi + 1})`,
          x: Math.round(cp.bbox.x),
          y: Math.round(cp.bbox.y),
          w: Math.round(cp.bbox.w),
          d: Math.round(cp.bbox.d)
        };
        if (cp.isRect) delete piece.polys;
        else piece.polys = [{ outer: cp.outer, holes: cp.holes }];
        list.push(piece);
        createdPieces += 1;
      }
    }

    const cutNowIdx = list.findIndex(s => s.id === cutter.id);
    if (cutNowIdx >= 0) list.splice(cutNowIdx, 1);
    this.selectedSlabId = firstSurvivingId;
    this.emit('geometry');
    return { affectedCount, createdPieces };
  }

  unmergeSlabWorkshop(slabId, recordHistory = true) {
    const list = this.factory.slabs || [];
    const target = list.find(s => s.id === slabId);
    if (!target || !target.workshopId) return false;
    const oldWsId = target.workshopId;
    if (recordHistory) this.snapshot();
    delete target.workshopId;
    const peers = list.filter(s => s && s.workshopId === oldWsId);
    if (peers.length === 1) {
      delete peers[0].workshopId;
    }
    this.activeWorkshopId = target.id;
    this.emit('geometry');
    return true;
  }

  mergeFloorMarkingWithNeighbors(fmId, explicit = false, recordHistory = false, tolMm = 130) {
    const list = this.factory.floorMarkings || [];
    const target = list.find(m => m.id === fmId);
    if (!target) return 0;
    let mergedCount = 0;
    let snapTaken = false;
    let changed = true;

    while (changed) {
      changed = false;
      for (let i = list.length - 1; i >= 0; i--) {
        const other = list[i];
        if (!other || other.id === target.id) continue;
        if ((other.levelId || 'lv-1') !== (target.levelId || 'lv-1')) continue;
        if (other.markingType !== target.markingType) continue;
        const lblA = String(target.label || '').trim();
        const lblB = String(other.label || '').trim();
        if (lblA && lblB && lblA.toUpperCase() !== lblB.toUpperCase() && !explicit) continue;
        if (!this._canRectsMerge(target, other, tolMm, explicit)) continue;

        if (recordHistory && !snapTaken) {
          this.snapshot();
          snapTaken = true;
        }
        const minX = Math.min(target.x, other.x);
        const minY = Math.min(target.y, other.y);
        const maxX = Math.max(target.x + target.w, other.x + other.w);
        const maxY = Math.max(target.y + target.d, other.y + other.d);
        target.x = Math.round(minX);
        target.y = Math.round(minY);
        target.w = Math.round(maxX - minX);
        target.d = Math.round(maxY - minY);
        if (!lblA && lblB) target.label = lblB;
        const baseName = String(target.name || 'Ô Vạch 5S').replace(/\s*\[[^\]]*\]$/, '');
        target.name = `${baseName}${target.label ? ` [${target.label}]` : ''}`;
        list.splice(i, 1);
        mergedCount += 1;
        changed = true;
        break;
      }
    }

    if (mergedCount > 0) {
      this.selectedMarkingId = target.id;
      this.syncVehicleRoutingFromScene(false);
      this.emit('geometry');
    }
    return mergedCount;
  }

  _simplifyCollinearPoints(pts) {
    if (!Array.isArray(pts) || pts.length <= 2) return pts ? [...pts] : [];
    const dedup = [pts[0]];
    for (let i = 1; i < pts.length; i++) {
      const prev = dedup[dedup.length - 1];
      if (Math.hypot(pts[i].x - prev.x, pts[i].y - prev.y) > 5) {
        dedup.push({ x: Math.round(pts[i].x), y: Math.round(pts[i].y) });
      }
    }
    if (dedup.length <= 2) return dedup;
    const out = [dedup[0]];
    for (let i = 1; i < dedup.length - 1; i++) {
      const a = out[out.length - 1];
      const b = dedup[i];
      const c = dedup[i + 1];
      const v1x = b.x - a.x, v1y = b.y - a.y;
      const v2x = c.x - b.x, v2y = c.y - b.y;
      const l1 = Math.hypot(v1x, v1y) || 1;
      const l2 = Math.hypot(v2x, v2y) || 1;
      const cross = Math.abs(v1x * v2y - v1y * v2x) / (l1 * l2);
      const dot = (v1x * v2x + v1y * v2y) / (l1 * l2);
      // Nếu 3 điểm thẳng hàng cùng chiều -> gộp thành 1 đoạn thẳng liên tục
      if (cross < 0.025 && dot > 0.95) continue;
      out.push(b);
    }
    out.push(dedup[dedup.length - 1]);
    return out;
  }

  mergePathWithNeighbors(pathId, tolMm = 250, recordHistory = false) {
    const list = this.factory.paths || [];
    const target = list.find(p => p.id === pathId);
    if (!target || !Array.isArray(target.points) || target.points.length < 2) return 0;

    target.points = this._simplifyCollinearPoints(target.points);
    let mergedCount = 0;
    let snapTaken = false;
    let changed = true;

    while (changed) {
      changed = false;
      for (let i = list.length - 1; i >= 0; i--) {
        const other = list[i];
        if (!other || other.id === target.id || !Array.isArray(other.points) || other.points.length < 2) continue;
        if ((other.levelId || 'lv-1') !== (target.levelId || 'lv-1')) continue;
        if (other.kind !== target.kind) continue;
        if (target.kind === 'aisle_5s' && (other.flowDir || 'bi') !== (target.flowDir || 'bi') && (target.flowDir === 'forward' || other.flowDir === 'forward')) {
          continue;
        }

        const tp = target.points;
        const op = this._simplifyCollinearPoints(other.points);
        const tStart = tp[0], tEnd = tp[tp.length - 1];
        const oStart = op[0], oEnd = op[op.length - 1];

        let joined = null;
        if (Math.hypot(tEnd.x - oStart.x, tEnd.y - oStart.y) <= tolMm) {
          joined = [...tp, ...op.slice(1)];
        } else if (Math.hypot(oEnd.x - tStart.x, oEnd.y - tStart.y) <= tolMm) {
          joined = [...op, ...tp.slice(1)];
        } else if (target.kind !== 'aisle_5s' || (target.flowDir || 'bi') === 'bi') {
          if (Math.hypot(tEnd.x - oEnd.x, tEnd.y - oEnd.y) <= tolMm) {
            joined = [...tp, ...[...op].reverse().slice(1)];
          } else if (Math.hypot(tStart.x - oStart.x, tStart.y - oStart.y) <= tolMm) {
            joined = [...[...op].reverse(), ...tp.slice(1)];
          }
        }

        // Trường hợp 2 đoạn tường / lối đi thẳng hàng đè / gối lên nhau
        if (!joined && tp.length === 2 && op.length === 2) {
          const ux = tp[1].x - tp[0].x, uy = tp[1].y - tp[0].y;
          const uLen = Math.hypot(ux, uy) || 1;
          const nx = ux / uLen, ny = uy / uLen;
          const vx = op[1].x - op[0].x, vy = op[1].y - op[0].y;
          const vLen = Math.hypot(vx, vy) || 1;
          const parallel = Math.abs(nx * (vx / vLen) + ny * (vy / vLen));
          if (parallel > 0.996) {
            const perp0 = Math.abs((op[0].x - tp[0].x) * ny - (op[0].y - tp[0].y) * nx);
            const perp1 = Math.abs((op[1].x - tp[0].x) * ny - (op[1].y - tp[0].y) * nx);
            if (perp0 <= tolMm && perp1 <= tolMm) {
              const pA0 = 0, pA1 = uLen;
              const pB0 = (op[0].x - tp[0].x) * nx + (op[0].y - tp[0].y) * ny;
              const pB1 = (op[1].x - tp[0].x) * nx + (op[1].y - tp[0].y) * ny;
              const minB = Math.min(pB0, pB1), maxB = Math.max(pB0, pB1);
              if (Math.max(pA0, minB) <= Math.min(pA1, maxB) + tolMm) {
                const minP = Math.min(pA0, minB);
                const maxP = Math.max(pA1, maxB);
                joined = [
                  { x: Math.round(tp[0].x + nx * minP), y: Math.round(tp[0].y + ny * minP) },
                  { x: Math.round(tp[0].x + nx * maxP), y: Math.round(tp[0].y + ny * maxP) }
                ];
              }
            }
          }
        }

        if (joined) {
          if (recordHistory && !snapTaken) {
            this.snapshot();
            snapTaken = true;
          }
          target.points = this._simplifyCollinearPoints(joined);
          list.splice(i, 1);
          mergedCount += 1;
          changed = true;
          break;
        }
      }
    }

    if (mergedCount > 0) {
      this.selectedPathId = target.id;
      this.emit('geometry');
    }
    return mergedCount;
  }

  // ==================== QUẢN LÝ XƯỞNG ĐỘC LẬP TRONG TẦNG (WORKSHOPS = MẶT BẰNG CHƯA GỘP) ====================
  _computeWorkshopsCacheSig() {
    let sig = '';
    const lvs = this.factory?.levels || [];
    for (let i = 0; i < lvs.length; i++) {
      const l = lvs[i];
      if (l) sig += `${l.id}:${l.elevation || 0}:${l.storyIndex || ''}:${l.parentLevelId || ''};`;
    }
    sig += '|';
    const sls = this.factory?.slabs || [];
    for (let i = 0; i < sls.length; i++) {
      const s = sls[i];
      if (s) {
        sig += `${s.id}:${s.levelId || 'lv-1'}:${s.workshopId || ''}:${s.workshopName || ''}:${s.floorLabel || ''}:${s.x}:${s.y}:${s.w}:${s.d}:${s.z || 0}:${s.polys?.length || 0}:${s.wsVisible !== false ? 1 : 0}:${s.wsGhost === true ? 1 : 0}:${s.roofEnabled === true ? 1 : 0}:${s.roofStyle || ''}:${s.roofColor || ''};`;
      }
    }
    return sig;
  }

  _ensureWorkshopsCache() {
    const sig = this._computeWorkshopsCacheSig();
    if (this._wsCacheSig === sig && this._wsCacheAll && this._wsCacheByLv && this._wsCacheById) {
      return;
    }
    const levelsAsc = [...(this.factory?.levels || [])].sort((a, b) => (a.elevation || 0) - (b.elevation || 0));
    const slabsByLv = new Map();
    const allSlabs = this.factory?.slabs || [];
    for (let i = 0; i < allSlabs.length; i++) {
      const s = allSlabs[i];
      if (!s) continue;
      const lid = s.levelId || 'lv-1';
      let bucket = slabsByLv.get(lid);
      if (!bucket) {
        bucket = [];
        slabsByLv.set(lid, bucket);
      }
      bucket.push(s);
    }

    const allWorkshops = [];
    const byLv = new Map();
    const byId = new Map();

    for (let li = 0; li < levelsAsc.length; li++) {
      const lv = levelsAsc[li];
      const storyIdx = this.getLevelStoryIndex(lv.id);
      const slabsOnLvRaw = slabsByLv.get(lv.id) || [];
      const hasGroundSlab = slabsOnLvRaw.some(s => (Number(s?.z) || 0) <= 350);
      const slabsOnLv = hasGroundSlab
        ? slabsOnLvRaw.filter(s => (Number(s?.z) || 0) <= 350)
        : slabsOnLvRaw;
      const byWs = new Map();
      for (let si = 0; si < slabsOnLv.length; si++) {
        const s = slabsOnLv[si];
        const wsKey = s.workshopId || s.id;
        let grp = byWs.get(wsKey);
        if (!grp) {
          grp = [];
          byWs.set(wsKey, grp);
        }
        grp.push(s);
      }
      const lvWorkshops = [];
      let k = 0;
      for (const [wsId, groupSlabs] of byWs.entries()) {
        k += 1;
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        for (let gi = 0; gi < groupSlabs.length; gi++) {
          const gs = groupSlabs[gi];
          if (gs.x < minX) minX = gs.x;
          if (gs.y < minY) minY = gs.y;
          if (gs.x + gs.w > maxX) maxX = gs.x + gs.w;
          if (gs.y + gs.d > maxY) maxY = gs.y + gs.d;
        }
        const primary = groupSlabs[0];
        const customName = String(
          groupSlabs.find(gs => gs.workshopName)?.workshopName ||
          groupSlabs.find(gs => gs.floorLabel)?.floorLabel ||
          ''
        ).trim();
        const roofEnabled = groupSlabs.some(gs => gs.roofEnabled === true);
        const roofStyle = groupSlabs.find(gs => gs.roofStyle === 'metal' || gs.roofStyle === 'flat')?.roofStyle || 'flat';
        const roofColor = String(groupSlabs.find(gs => gs.roofColor)?.roofColor || '').trim();
        const wsObj = {
          id: wsId,
          levelId: lv.id,
          levelIndex: storyIdx,
          storyIndex: storyIdx,
          levelElevMm: Number(lv.elevation || 0),
          indexOnLevel: k,
          globalIndex: allWorkshops.length + 1,
          customName,
          primarySlabId: primary.id,
          slabs: groupSlabs,
          rects: groupSlabs.map(gs => ({ id: gs.id, x: gs.x, y: gs.y, w: gs.w, d: gs.d })),
          minX: Math.round(minX),
          minY: Math.round(minY),
          maxX: Math.round(maxX),
          maxY: Math.round(maxY),
          w: Math.max(500, Math.round(maxX - minX)),
          d: Math.max(500, Math.round(maxY - minY)),
          cx: Math.round((minX + maxX) * 0.5),
          cy: Math.round((minY + maxY) * 0.5),
          visible: groupSlabs.some(gs => gs.wsVisible !== false),
          ghost: groupSlabs.every(gs => gs.wsGhost === true),
          roofEnabled,
          roofStyle,
          roofColor
        };
        allWorkshops.push(wsObj);
        lvWorkshops.push(wsObj);
        byId.set(wsId, wsObj);
      }
      byLv.set(lv.id, lvWorkshops);
    }

    this._wsCacheSig = sig;
    this._wsCacheAll = allWorkshops;
    this._wsCacheByLv = byLv;
    this._wsCacheById = byId;
  }

  getWorkshops(levelId = null) {
    this._ensureWorkshopsCache();
    if (levelId) {
      const lvList = this._wsCacheByLv.get(levelId);
      return lvList ? lvList.slice() : [];
    }
    return this._wsCacheAll.slice();
  }

  getWorkshopById(workshopId) {
    if (!workshopId) return null;
    this._ensureWorkshopsCache();
    return this._wsCacheById.get(workshopId) || null;
  }

  /**
   * Tạo tầng trống mới phía trên đỉnh tầng cao nhất (0 tấm sàn sao chép sẵn) để vẽ xưởng lẻ độc lập ở tầng cao
   */
  addEmptyUpperLevel(opts = {}) {
    this.snapshot();
    const sorted = [...(this.factory.levels || [])].sort((a, b) => (a.elevation || 0) - (b.elevation || 0));
    const top = sorted[sorted.length - 1] || { id: 'lv-1', elevation: 0, height: 3600 };
    const autoWallStepMm = this.computeLevelWallTopStepMm(top.id);
    const stepH = Math.max(2400, Math.round(Number(opts.heightFromPrevMm || autoWallStepMm)));
    if (!opts.heightFromPrevMm && top && this.factory.levels?.includes(top)) {
      top.height = stepH;
    }
    const nextNum = sorted.length + 1;
    const nextElev = Number(top.elevation || 0) + stepH;
    const lv = {
      id: uid('lv'),
      name: opts.name ? String(opts.name).trim() : `Tầng ${nextNum}`,
      elevation: nextElev,
      height: stepH,
      visible: true
    };
    this.factory.levels.push(lv);
    this.factory.levels.sort((a, b) => (a.elevation || 0) - (b.elevation || 0));
    this.activeLevelId = lv.id;
    this.emit('geometry');
    this.emit('visibility');
    return lv;
  }

  /**
   * Nhân bản riêng mặt bằng của 1 xưởng lẻ lên tầng kế trên:
   * - Lấy đúng chiều cao đỉnh tường thuộc xưởng đó (không bị kéo theo xưởng cao nhất cạnh bên).
   * - Nếu đã có tầng cùng cao độ (±150mm) -> tái sử dụng; nếu khác cao độ -> tự tạo tầng lệch cốt (split-level) gắn parentLevelId & storyIndex.
   * - Hỗ trợ xây nhiều tầng liên tiếp thấp hơn tòa chính (VD: khu phụ 0m -> +3.5m -> +7.0m nằm cạnh xưởng chính cao 9m).
   */
  addUpperWorkshopFromWorkshop(workshopId) {
    const ws = this.getWorkshopById(workshopId);
    if (!ws || !ws.slabs?.length) return null;

    this.snapshot();
    const sorted = [...(this.factory.levels || [])].sort((a, b) => (a.elevation || 0) - (b.elevation || 0));
    const curLv = sorted.find(l => l.id === ws.levelId) || sorted[0] || { id: 'lv-1', elevation: 0, height: 3600 };
    const wsOnCurLv = this.getWorkshops(curLv.id);
    const stepH = this.computeWorkshopWallTopStepMm(ws.id, curLv.id);
    const targetElev = Math.round(Number(curLv.elevation || 0) + stepH);
    const nextStoryIdx = this.getLevelStoryIndex(curLv.id) + 1;

    // Chỉ tái sử dụng tầng sẵn có khi khớp CẢ cao độ (±150mm), bậc tầng (storyIndex) và tầng đỡ (parentLevelId) — tránh ghép nhầm T2 nhà chính 7m vào T3 khu phụ 7m!
    let upperLv = sorted.find(l =>
      l &&
      l.id !== curLv.id &&
      Math.abs(Number(l.elevation || 0) - targetElev) <= 150 &&
      this.getLevelStoryIndex(l.id) === nextStoryIdx &&
      (!l.parentLevelId || l.parentLevelId === curLv.id)
    ) || null;
    if (!upperLv) {
      if (wsOnCurLv.length <= 1 && this.factory.levels?.includes(curLv)) {
        curLv.height = stepH;
      }
      const wsTagName = ws.customName ? `Tầng ${nextStoryIdx} · ${ws.customName}` : `Tầng ${nextStoryIdx}`;
      upperLv = {
        id: uid('lv'),
        name: wsOnCurLv.length > 1 ? wsTagName : `Tầng ${nextStoryIdx}`,
        elevation: targetElev,
        height: stepH,
        storyIndex: nextStoryIdx,
        parentLevelId: curLv.id,
        parentWorkshopId: ws.id,
        visible: true
      };
      this.factory.levels.push(upperLv);
      this.factory.levels.sort((a, b) => (a.elevation || 0) - (b.elevation || 0));
    } else {
      upperLv.visible = true;
      if (upperLv.parentWorkshopId && upperLv.parentWorkshopId !== ws.id) {
        delete upperLv.parentWorkshopId;
      }
    }

    // Nếu vùng tọa độ trên tầng kế trên đã có xưởng trùng khít tâm -> chọn luôn xưởng đó thay vì đè trùng 2 tấm sàn
    const existingUpperWs = this.getWorkshops(upperLv.id).find(
      u => Math.abs(u.cx - ws.cx) < 250 && Math.abs(u.cy - ws.cy) < 250 && Math.abs(u.w - ws.w) < 400 && Math.abs(u.d - ws.d) < 400
    );
    if (existingUpperWs) {
      this.activeLevelId = upperLv.id;
      this.activeWorkshopId = existingUpperWs.id;
      if (this.workshopCustomFlags) {
        for (const gs of existingUpperWs.slabs) {
          gs.wsVisible = true;
          gs.wsGhost = false;
        }
      }
      this.emit('geometry');
      this.emit('visibility');
      return { level: upperLv, workshopId: existingUpperWs.id, created: false, elevationMm: upperLv.elevation };
    }

    const sharedUpperWsId = ws.slabs.length > 1 ? uid('ws') : null;
    let firstSlabId = null;
    for (const s of ws.slabs) {
      // Tắt mái đóng nhanh trên tầng dưới vì mặt sàn tầng mới đã thay thế nắp mái khít đỉnh tường (tránh chồng mặt Z-fighting)
      if (s.roofEnabled) delete s.roofEnabled;
      const newSlabId = uid('slab');
      if (!firstSlabId) firstSlabId = newSlabId;
      const cloned = {
        ...s,
        id: newSlabId,
        levelId: upperLv.id,
        wsVisible: true,
        wsGhost: false,
        name: `${upperLv.name} · ${ws.customName || s.name || 'Xưởng'}`,
        ...(Array.isArray(s.polys) && s.polys.length > 0
          ? {
              polys: s.polys.map(pl => ({
                outer: (pl.outer || []).map(pt => [pt[0], pt[1]]),
                holes: (pl.holes || []).map(hr => hr.map(pt => [pt[0], pt[1]]))
              }))
            }
          : {})
      };
      delete cloned.z;
      delete cloned.roofEnabled;
      delete cloned.roofStyle;
      delete cloned.roofColor;
      if (sharedUpperWsId) cloned.workshopId = sharedUpperWsId;
      else delete cloned.workshopId;
      if (ws.customName) cloned.workshopName = ws.customName;
      else delete cloned.workshopName;
      this.factory.slabs.push(cloned);
    }

    // Tự động nối thang máy nằm trong phạm vi xưởng này (nếu chưa có tầng đích) lên tầng vừa tạo
    let linkedElev = false;
    for (const p of (this.factory.parts || [])) {
      if (!isElevatorPart(p) || (p.levelId || 'lv-1') !== curLv.id) continue;
      const hasValidTarget = p.targetLevelId && p.targetLevelId !== curLv.id && (this.factory.levels || []).some(l => l.id === p.targetLevelId);
      if (hasValidTarget) continue;
      const inWs = ws.rects.some(r => p.x >= r.x - 400 && p.x <= r.x + r.w + 400 && p.y >= r.y - 400 && p.y <= r.y + r.d + 400);
      if (inWs) {
        p.targetLevelId = upperLv.id;
        p.cutsUpperSlab = true;
        linkedElev = true;
      }
    }
    if (linkedElev) this.syncVehicleRoutingFromScene(false);

    const newWsId = sharedUpperWsId || firstSlabId;
    this.activeLevelId = upperLv.id;
    this.activeWorkshopId = newWsId;
    this.selectedSlabId = firstSlabId;
    this._wsCacheSig = '';
    this.emit('geometry');
    this.emit('visibility');
    return { level: upperLv, workshopId: newWsId, created: true, elevationMm: upperLv.elevation };
  }

  /**
   * Đóng / Mở mái nhanh cho 1 xưởng tại đúng cao độ đỉnh tường của xưởng đó (không sinh thêm tầng mới trong danh sách tầng)
   */
  toggleWorkshopRoof(workshopId, forceState = null) {
    const ws = this.getWorkshopById(workshopId);
    if (!ws || !ws.slabs?.length) return null;
    const nextEnabled = forceState !== null ? Boolean(forceState) : !ws.roofEnabled;
    if (nextEnabled && this.hasWorkshopUpperCoverage(ws.id)) {
      return {
        workshopId: ws.id,
        roofEnabled: false,
        roofStyle: ws.roofStyle || 'flat',
        roofTopMm: this.getLevelRealElevationMm(ws.levelId) + this.computeWorkshopWallTopStepMm(ws.id, ws.levelId),
        blockedByUpperFloor: true
      };
    }
    this.snapshot();
    for (const s of ws.slabs) {
      if (nextEnabled) {
        s.roofEnabled = true;
        if (s.roofStyle !== 'metal' && s.roofStyle !== 'flat') s.roofStyle = 'flat';
      } else {
        delete s.roofEnabled;
      }
    }
    this._wsCacheSig = '';
    this.emit('geometry');
    const wallTopMm = this.computeWorkshopWallTopStepMm(ws.id, ws.levelId);
    return {
      workshopId: ws.id,
      roofEnabled: nextEnabled,
      roofStyle: ws.roofStyle || 'flat',
      roofTopMm: this.getLevelRealElevationMm(ws.levelId) + wallTopMm
    };
  }

  /**
   * Đổi kiểu mái xưởng ('flat' | 'metal') và màu mái tùy chọn
   */
  setWorkshopRoofStyle(workshopId, style = 'flat', color = null) {
    const ws = this.getWorkshopById(workshopId);
    if (!ws || !ws.slabs?.length) return null;
    if (this.hasWorkshopUpperCoverage(ws.id)) {
      return { workshopId: ws.id, roofEnabled: false, roofStyle: ws.roofStyle || 'flat', blockedByUpperFloor: true };
    }
    const cleanStyle = style === 'metal' ? 'metal' : 'flat';
    this.snapshot();
    for (const s of ws.slabs) {
      s.roofEnabled = true;
      s.roofStyle = cleanStyle;
      if (typeof color === 'string') {
        const trimmed = color.trim();
        if (trimmed) s.roofColor = trimmed;
        else delete s.roofColor;
      }
    }
    this._wsCacheSig = '';
    this.emit('geometry');
    return { workshopId: ws.id, roofEnabled: true, roofStyle: cleanStyle };
  }

  getActiveWorkshop() {
    const all = this.getWorkshops();
    if (!all.length) return null;
    if (this.activeWorkshopId) {
      const hit = all.find(ws => ws.id === this.activeWorkshopId);
      if (hit) return hit;
    }
    const onActiveLv = all.find(ws => ws.levelId === (this.activeLevelId || 'lv-1'));
    const fallback = onActiveLv || all[0];
    this.activeWorkshopId = fallback?.id || null;
    return fallback;
  }

  setSpatialScopeMode(mode) {
    const next = mode === 'workshop' ? 'workshop' : 'level';
    if (this.spatialScopeMode === next) return;
    this.spatialScopeMode = next;
    if (next === 'workshop') {
      const ws = this.getActiveWorkshop();
      if (ws) {
        this.activeWorkshopId = ws.id;
        this.activeLevelId = ws.levelId;
      }
    }
    this.emit('visibility');
  }

  resolveWorkshopIdForSlab(slab) {
    if (!slab) return null;
    const directId = slab.workshopId || slab.id;
    if (this.getWorkshopById(directId)) return directId;
    return this.resolveWorkshopIdForPoint(
      slab.levelId || 'lv-1',
      (Number(slab.x) || 0) + (Number(slab.w) || 0) * 0.5,
      (Number(slab.y) || 0) + (Number(slab.d) || 0) * 0.5
    ) || directId;
  }

  resolveWorkshopIdForPart(part) {
    if (!part) return null;
    return this.resolveWorkshopIdForPoint(part.levelId || 'lv-1', part.x, part.y);
  }

  resolveWorkshopIdForPoint(levelId, xMm, yMm) {
    const lvId = levelId || 'lv-1';
    const wsList = this.getWorkshops(lvId);
    if (!wsList.length) return null;
    if (wsList.length === 1) return wsList[0].id;

    let bestInteriorId = null;
    let bestInteriorCenterDist = Infinity;
    let bestOutsideId = wsList[0].id;
    let bestOutsideDist = Infinity;
    let bestOutsideCenterDist = Infinity;

    for (const ws of wsList) {
      for (const r of ws.rects) {
        const rx1 = r.x + r.w;
        const ry1 = r.y + r.d;
        const rcx = r.x + r.w * 0.5;
        const rcy = r.y + r.d * 0.5;
        const cDist = Math.hypot(xMm - rcx, yMm - rcy);
        if (xMm > r.x && xMm < rx1 && yMm > r.y && yMm < ry1) {
          if (cDist < bestInteriorCenterDist) {
            bestInteriorCenterDist = cDist;
            bestInteriorId = ws.id;
          }
        } else {
          const dx = Math.max(r.x - xMm, 0, xMm - rx1);
          const dy = Math.max(r.y - yMm, 0, yMm - ry1);
          const dOut = Math.hypot(dx, dy);
          if (dOut < bestOutsideDist - 1 || (Math.abs(dOut - bestOutsideDist) <= 1 && cDist < bestOutsideCenterDist)) {
            bestOutsideDist = dOut;
            bestOutsideCenterDist = cDist;
            bestOutsideId = ws.id;
          }
        }
      }
    }
    return bestInteriorId || bestOutsideId;
  }

  resolveWorkshopIdsForPath(path) {
    if (!path) return [];
    const lvId = path.levelId || 'lv-1';
    const wsList = this.getWorkshops(lvId);
    if (!wsList.length) return [];
    if (wsList.length === 1) return [wsList[0].id];

    const pts = path.points || [];
    if (!pts.length) return [wsList[0].id];

    // Kiểm tra xem toàn bộ đỉnh tường/lối đi có nằm gọn trong biên (±180mm) của một hoặc hai xưởng giáp ranh hay không
    const tol = 180;
    const containingIds = [];
    for (const ws of wsList) {
      const allInsideWs = pts.every(pt =>
        ws.rects.some(r =>
          pt.x >= r.x - tol && pt.x <= r.x + r.w + tol &&
          pt.y >= r.y - tol && pt.y <= r.y + r.d + tol
        )
      );
      if (allInsideWs) containingIds.push(ws.id);
    }
    if (containingIds.length) return containingIds;

    let sumX = 0, sumY = 0;
    for (const pt of pts) { sumX += pt.x; sumY += pt.y; }
    const hit = this.resolveWorkshopIdForPoint(lvId, sumX / pts.length, sumY / pts.length);
    return hit ? [hit] : [wsList[0].id];
  }

  getUnexplodedWorkshopDisplayMode(workshopId) {
    const ws = this.getWorkshopById(workshopId);
    if (!ws) return 'full';
    const lv = this.getLevelById(ws.levelId);
    if (lv && lv.visible === false && this.levelViewMode === 'custom') return 'hidden';
    if (this.workshopCustomFlags) {
      if (!ws.visible) return 'hidden';
      if (ws.ghost) return 'ghost';
      return 'full';
    }
    const actWs = this.getActiveWorkshop();
    if (!actWs) return 'full';
    return ws.id === actWs.id ? 'full' : 'hidden';
  }

  getWorkshopDisplayMode(workshopId) {
    const ws = this.getWorkshopById(workshopId);
    if (!ws) return 'full';
    if (this.floorPickerOpen || this._explodedLevels) {
      if (this.workshopCustomFlags) {
        if (!ws.visible) return 'hidden';
        if (ws.ghost) return 'ghost';
      }
      return 'full';
    }
    return this.getUnexplodedWorkshopDisplayMode(workshopId);
  }

  _materializeCustomWorkshopFlags() {
    const all = this.getWorkshops();
    const allShownInPicker = Boolean(this.floorPickerOpen && !this.workshopCustomFlags);
    for (const ws of all) {
      const cur = allShownInPicker ? 'full' : this.getUnexplodedWorkshopDisplayMode(ws.id);
      for (const s of ws.slabs) {
        s.wsVisible = cur !== 'hidden';
        s.wsGhost = cur === 'ghost';
      }
    }
    this.workshopCustomFlags = true;
  }

  toggleWorkshopVisible(workshopId) {
    const ws = this.getWorkshopById(workshopId);
    if (!ws) return 'hidden';
    const cur = this.getUnexplodedWorkshopDisplayMode(ws.id);
    this._materializeCustomWorkshopFlags();
    const nextVis = cur === 'hidden';
    for (const s of ws.slabs) {
      s.wsVisible = nextVis;
      s.wsGhost = false;
    }
    this.emit('visibility');
    return this.getUnexplodedWorkshopDisplayMode(ws.id);
  }

  toggleWorkshopGhost(workshopId) {
    const ws = this.getWorkshopById(workshopId);
    if (!ws) return 'hidden';
    const cur = this.getUnexplodedWorkshopDisplayMode(ws.id);
    this._materializeCustomWorkshopFlags();
    const nextGhost = cur !== 'ghost';
    for (const s of ws.slabs) {
      s.wsVisible = true;
      s.wsGhost = nextGhost;
    }
    this.emit('visibility');
    return this.getUnexplodedWorkshopDisplayMode(ws.id);
  }

  renameWorkshop(workshopId, newName) {
    const ws = this.getWorkshopById(workshopId);
    if (!ws) return false;
    this.snapshot();
    const clean = String(newName || '').trim();
    for (const s of ws.slabs) {
      if (clean) s.workshopName = clean;
      else delete s.workshopName;
    }
    this.emit('geometry');
    return true;
  }

  /**
   * Khoảng bù tách ngang 3D của từng Xưởng trên mặt phẳng (mm), nội suy mượt theo explodeProgress (0..1)
   */
  getWorkshopExplodeOffsetMm(workshopId) {
    if (this.spatialScopeMode !== 'workshop' || !workshopId) return { dx: 0, dy: 0 };
    const prog = Math.max(0, Math.min(1, Number(this.explodeProgress || 0)));
    if (prog <= 1e-4) return { dx: 0, dy: 0 };
    const ws = this.getWorkshopById(workshopId);
    if (!ws) return { dx: 0, dy: 0 };
    const siblings = this.getWorkshops(ws.levelId);
    if (siblings.length <= 1) return { dx: 0, dy: 0 };

    let sumX = 0, sumY = 0;
    for (const sb of siblings) { sumX += sb.cx; sumY += sb.cy; }
    const fcx = sumX / siblings.length;
    const fcy = sumY / siblings.length;
    let vx = ws.cx - fcx;
    let vy = ws.cy - fcy;
    const vLen = Math.hypot(vx, vy);
    let ux = 0, uy = 0;
    if (vLen < 120) {
      const idx = Math.max(0, siblings.findIndex(x => x.id === ws.id));
      const ang = (idx / siblings.length) * Math.PI * 2;
      ux = Math.cos(ang);
      uy = Math.sin(ang);
    } else {
      ux = vx / vLen;
      uy = vy / vLen;
    }
    const sepMm = 3800 * prog;
    return {
      dx: Math.round(ux * sepMm),
      dy: Math.round(uy * sepMm)
    };
  }

  getSpatialPointDisplayMode(levelId, xMm, yMm) {
    const lvId = levelId || 'lv-1';
    if (this.spatialScopeMode === 'workshop') {
      const wsId = this.resolveWorkshopIdForPoint(lvId, xMm, yMm);
      if (wsId) return this.getWorkshopDisplayMode(wsId);
    }
    return this.getLevelDisplayMode(lvId);
  }

  getSpatialPointExplodeOffsetMm(levelId, xMm, yMm) {
    const lvId = levelId || 'lv-1';
    const dy = this.getLevelExplodeOffsetMm(lvId);
    if (this.spatialScopeMode === 'workshop') {
      const wsId = this.resolveWorkshopIdForPoint(lvId, xMm, yMm);
      if (wsId) {
        const wOff = this.getWorkshopExplodeOffsetMm(wsId);
        return { dx: wOff.dx, dy, dz: wOff.dy, workshopId: wsId };
      }
    }
    return { dx: 0, dy, dz: 0, workshopId: null };
  }

  // ==================== KIỂM TRA TRẠNG THÁI SHOW / ISOLATE / LAYER ====================
  isLayerVisible(layerId) {
    const l = this.layers.find(x => x.id === layerId);
    return l ? l.visible : true;
  }

  getSlabDisplayState(slab) {
    if (!slab) return 'hidden';
    const lvId = slab.levelId || 'lv-1';
    if (this.spatialScopeMode === 'workshop') {
      return this.getWorkshopDisplayMode(this.resolveWorkshopIdForSlab(slab));
    }
    return this.getLevelDisplayMode(lvId);
  }

  isSlabInteractive(slab) {
    if (!slab || this.floorPickerOpen) return false;
    if (this.spatialScopeMode === 'workshop') {
      return this.getSlabDisplayState(slab) === 'full';
    }
    return this.isLevelInteractive(slab.levelId || 'lv-1');
  }

  getFloorMarkingDisplayState(fm) {
    if (!fm || !this.isLayerVisible('2_WALKWAY')) return 'hidden';
    const lvId = fm.levelId || 'lv-1';
    if (this.spatialScopeMode === 'workshop') {
      const wsId = this.resolveWorkshopIdForPoint(lvId, fm.x + (fm.w || 1500) * 0.5, fm.y + (fm.d || 1500) * 0.5);
      if (wsId) return this.getWorkshopDisplayMode(wsId);
    }
    return this.getLevelDisplayMode(lvId);
  }

  isMarkingInteractive(fm) {
    if (!fm || this.floorPickerOpen) return false;
    if (this.spatialScopeMode === 'workshop') {
      return this.getFloorMarkingDisplayState(fm) === 'full';
    }
    return this.isLevelInteractive(fm.levelId || 'lv-1');
  }

  getPartDisplayState(part) {
    if (!this.isLayerVisible(part.layer)) return 'hidden';
    const pLvId = part.levelId || 'lv-1';
    let spatialMode = 'full';
    if (this.spatialScopeMode === 'workshop' && part.id !== '__ghost__') {
      const wsId = this.resolveWorkshopIdForPoint(pLvId, part.x, part.y);
      spatialMode = wsId ? this.getWorkshopDisplayMode(wsId) : this.getLevelDisplayMode(pLvId);
    } else {
      spatialMode = this.getLevelDisplayMode(pLvId);
    }
    if (spatialMode === 'hidden') return 'hidden';

    const zone = this.factory.zones.find(z => z.id === part.zoneId);
    if (zone && zone.visible === false) return 'hidden';

    const line = this.factory.lines.find(l => l.id === part.lineId);
    if (line && line.visible === false) return 'hidden';

    if (spatialMode === 'ghost') return 'ghost';

    if (!this.isolateTarget) {
      return 'full';
    }

    const t = this.isolateTarget;
    let match = false;
    if (t.kind === 'zone') match = part.zoneId === t.id;
    else if (t.kind === 'line') match = part.lineId === t.id;
    else if (t.kind === 'level') match = pLvId === t.id;
    else if (t.kind === 'workshop') match = this.resolveWorkshopIdForPart(part) === t.id;
    else if (t.kind === 'part') match = part.id === t.id || this.selectedIds.has(part.id);

    if (match) return 'full';
    return this.xrayMode ? 'ghost' : 'hidden';
  }

  isPartInteractive(part) {
    if (!part || this.floorPickerOpen) return false;
    if (this.spatialScopeMode === 'workshop') {
      return this.getPartDisplayState(part) === 'full';
    }
    return this.isLevelInteractive(part.levelId || 'lv-1');
  }

  getPathDisplayState(path) {
    if (!this.isLayerVisible(path.layer)) return 'hidden';
    const pathLvId = path.levelId || 'lv-1';
    let spatialMode = 'full';
    if (this.spatialScopeMode === 'workshop') {
      const wsIds = this.resolveWorkshopIdsForPath(path);
      if (wsIds.length) {
        const modes = wsIds.map(id => this.getWorkshopDisplayMode(id));
        if (modes.includes('full')) spatialMode = 'full';
        else if (modes.includes('ghost')) spatialMode = 'ghost';
        else spatialMode = 'hidden';
      } else {
        spatialMode = this.getLevelDisplayMode(pathLvId);
      }
    } else {
      spatialMode = this.getLevelDisplayMode(pathLvId);
    }
    if (spatialMode === 'hidden') return 'hidden';
    if (spatialMode === 'ghost') return 'ghost';
    if (!this.isolateTarget) return 'full';
    if (this.isolateTarget.kind === 'zone' && path.zoneId === this.isolateTarget.id) return 'full';
    if (this.isolateTarget.kind === 'level' && pathLvId === this.isolateTarget.id) return 'full';
    if (this.isolateTarget.kind === 'workshop' && this.resolveWorkshopIdsForPath(path).includes(this.isolateTarget.id)) return 'full';
    return this.xrayMode ? 'ghost' : 'hidden';
  }

  isPathInteractive(path) {
    if (!path || this.floorPickerOpen) return false;
    if (this.spatialScopeMode === 'workshop') {
      return this.getPathDisplayState(path) === 'full';
    }
    return this.isLevelInteractive(path.levelId || 'lv-1');
  }

  setIsolate(target) {
    if (
      target &&
      this.isolateTarget &&
      this.isolateTarget.kind === target.kind &&
      this.isolateTarget.id === target.id
    ) {
      this.isolateTarget = null;
    } else {
      this.isolateTarget = target;
    }
    this.emit('visibility');
  }

  // ==================== THAO TÁC THÊM / SỬA / XÓA / NHÂN BẢN / XẾP CHỒNG PART ====================
  syncRoutingFromOperators(force = false, targetLineKey = null) {
    const forceKey = force ? (targetLineKey || 'ALL') : null;
    this.factory.lineRoutings = buildLineRoutingsFromOperators(
      this.factory.parts || [],
      this.factory.lineRoutings || null,
      this.factory.floorMarkings || [],
      this.factory.routing || null,
      forceKey
    );
    if (!force && this.factory.routing?.autoSync === false) return true;
    const hasOps = (this.factory.parts || []).some(isOpPart);
    if (!hasOps && !force) return true;
    this.factory.routing = buildRoutingFromOperators(
      this.factory.parts || [],
      this.factory.routing,
      this.factory.floorMarkings || []
    );
    return true;
  }

  nextSequentialFlowLabel(prefix = 'V') {
    const upper = String(prefix || 'V').toUpperCase();
    const used = new Set();
    for (const p of (this.factory.parts || [])) {
      const lbl = String(p.flowLabel || p.crowdCode || p.pinCode || '').trim().toUpperCase();
      if (lbl) used.add(lbl);
    }
    let n = 1;
    while (used.has(`${upper}${n}`)) n += 1;
    return `${upper}${n}`;
  }

  syncCrowdRoutingFromScene(force = false) {
    const prevCr = this.factory.crowdRouting ? ensureCrowdRoutingGraph(this.factory.crowdRouting) : null;
    this.factory.crowdRouting = buildCrowdRoutingFromScene(this.factory, prevCr, force);
    return true;
  }

  syncVehicleRoutingFromScene(force = false) {
    const prevVr = ensureVehicleRoutingGraph(this.factory.vehicleRouting);
    if (!force && prevVr.autoSync === false) {
      this.factory.vehicleRouting = prevVr;
      return false;
    }
    this.factory.vehicleRouting = buildVehicleRoutingFromScene(this.factory, prevVr, force);
    return true;
  }

  getPart(id) {
    if (!id) return null;
    const parts = this.factory?.parts;
    if (!Array.isArray(parts) || parts.length === 0) return null;
    const curEpoch = this._partsEpoch || 0;
    if (
      this._partIdxRef === parts &&
      this._partIdxLen === parts.length &&
      this._partIdxEpoch === curEpoch &&
      this._partIdxMap
    ) {
      const idx = this._partIdxMap.get(id);
      if (idx === undefined) return null;
      if (parts[idx]?.id === id) return parts[idx];
    }
    const map = new Map();
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i];
      if (p?.id) map.set(p.id, i);
    }
    this._partIdxRef = parts;
    this._partIdxLen = parts.length;
    this._partIdxEpoch = curEpoch;
    this._partIdxMap = map;
    const hitIdx = map.get(id);
    return hitIdx !== undefined ? (parts[hitIdx] || null) : null;
  }

  addPart(tpl, overrides = {}) {
    this.snapshot();
    this.factory._partSeq = Math.max(Number(this.factory._partSeq || 0), (this.factory.parts || []).length) + 1;
    const part = createPartFromTemplate(tpl, {
      zoneId: this.activeZoneId,
      lineId: this.activeLineId,
      levelId: this.activeLevelId,
      createdOrder: this.factory._partSeq,
      ...overrides
    });
    if (isElevatorPart(part)) {
      if (!String(part.flowLabel || '').trim()) {
        part.flowLabel = this.nextSequentialFlowLabel('E');
      }
      part.cutsUpperSlab = true;
      const evInfo = this.resolveElevatorLevels(part);
      if (!part.targetLevelId && evInfo?.toLevel) {
        part.targetLevelId = evInfo.toLevel.id;
      }
      if (!(Number(part.elevSpeedM_s) > 0)) {
        part.elevSpeedM_s = Number(part.traits?.elevator?.speed_m_s || 0.9);
      }
      if (!(Number(part.elevDoorSec) > 0)) {
        part.elevDoorSec = Number(part.traits?.elevator?.door_time_s || 1.0);
      }
    } else if (isTrashChutePart(part)) {
      if (!part.targetLevelId && (this.factory.levels?.length || 1) > 1) {
        const sortedLvs = [...(this.factory.levels || [])].sort((a, b) => (a.elevation || 0) - (b.elevation || 0));
        const baseLv = sortedLvs.find(l => l.id === (part.levelId || sortedLvs[0]?.id)) || sortedLvs[0];
        const baseElev = (Number(baseLv?.elevation) || 0) + (Number(part.z) || 0);
        const nextUpper = sortedLvs.find(l => (Number(l.elevation) || 0) > baseElev + 400);
        if (nextUpper) {
          part.targetLevelId = nextUpper.id;
        }
      }
    } else if (isVehicleCapablePart(part) && !String(part.flowLabel || '').trim()) {
      part.flowLabel = this.nextSequentialFlowLabel('V');
    } else if (isPalletLikePart(part) && !String(part.flowLabel || '').trim()) {
      part.flowLabel = this.nextSequentialFlowLabel('P');
    } else if (isCrowdGroupPart(part)) {
      if (!String(part.crowdCode || '').trim()) {
        part.crowdCode = String(part.flowLabel || '').trim() || this.nextSequentialFlowLabel('G');
      }
      part.flowLabel = part.crowdCode;
      if (!(Number(part.crowdCount) > 0)) part.crowdCount = 8;
      if (!(Number(part.crowdSpeedM_s) > 0)) part.crowdSpeedM_s = 1.15;
      if (!(Number(part.crowdGapSec) > 0)) part.crowdGapSec = 0.85;
      part.crowdLoop = Boolean(part.crowdLoop);
    } else if (isWaypointPinPart(part)) {
      if (!String(part.pinCode || '').trim()) {
        part.pinCode = String(part.flowLabel || '').trim() || this.nextSequentialFlowLabel('M');
      }
      part.flowLabel = part.pinCode;
      if (!(Number(part.pinRadiusM) > 0)) part.pinRadiusM = 1.5;
      if (!(Number(part.pinDwellSec) > 0)) part.pinDwellSec = 2.5;
    }
    if (
      isCycleTimeControllablePart(part) &&
      overrides.manualCycleTime !== true &&
      overrides.cycleTimeSec === undefined &&
      overrides.testTimeSec === undefined
    ) {
      const lineUphInfo = getLineTargetUphAtPoint(
        this.factory.floorMarkings || [],
        part.x,
        part.y,
        part.levelId || this.activeLevelId,
        this.factory.parts || []
      );
      if (lineUphInfo.taktSec) {
        part.cycleTimeSec = lineUphInfo.taktSec;
        if (isTestLikeMachinePart(part)) {
          const hSec = Number(part.handlingTimeSec ?? 1.0);
          part.testTimeSec = Math.max(0.4, Math.round(Math.max(0.4, lineUphInfo.taktSec - Math.min(hSec, lineUphInfo.taktSec * 0.35)) * 10) / 10);
        }
        part.manualCycleTime = false;
      }
    }
    this.factory.parts.push(part);
    this.selectedIds = new Set([part.id]);
    this.selectedSlabId = null;
    if (isOpPart(part)) this.syncRoutingFromOperators(false);
    if (isVehicleCapablePart(part) || isPalletLikePart(part) || isElevatorPart(part)) {
      this.syncVehicleRoutingFromScene(false);
    }
    if (isCrowdGroupPart(part) || isWaypointPinPart(part)) {
      this.syncCrowdRoutingFromScene(false);
    }
    this.emit('geometry');
    return part;
  }

  /**
   * Thêm hàng loạt nhiều đối tượng cùng 1 lần Snapshot (VD: rải Nhiều OP dọc băng tải — 1 lần Undo là hoàn tác cả cụm!).
   */
  addPartsBatch(tpl, overridesList = []) {
    if (!tpl || !Array.isArray(overridesList) || !overridesList.length) return [];
    this.snapshot();
    const created = [];
    const batchLineIdx = buildLineZonesIndex(this.factory.floorMarkings || [], this.factory.parts || []);
    for (const overrides of overridesList) {
      this.factory._partSeq = Math.max(Number(this.factory._partSeq || 0), (this.factory.parts || []).length) + 1;
      const part = createPartFromTemplate(tpl, {
        zoneId: this.activeZoneId,
        lineId: this.activeLineId,
        levelId: this.activeLevelId,
        createdOrder: this.factory._partSeq,
        ...overrides
      });
      if (
        isCycleTimeControllablePart(part) &&
        overrides.manualCycleTime !== true &&
        overrides.cycleTimeSec === undefined &&
        overrides.testTimeSec === undefined
      ) {
        const lineHit = batchLineIdx.resolvePointLine(
          part.x,
          part.y,
          part.levelId || this.activeLevelId,
          100
        );
        if (lineHit?.taktSec) {
          part.cycleTimeSec = lineHit.taktSec;
          part.manualCycleTime = false;
        }
      }
      this.factory.parts.push(part);
      created.push(part);
    }
    this._partsEpoch = (this._partsEpoch || 0) + 1;
    this.selectedIds = new Set(created.map(p => p.id));
    this.selectedSlabId = null;
    if (created.some(isOpPart)) this.syncRoutingFromOperators(false);
    if (created.some(p => isVehicleCapablePart(p) || isPalletLikePart(p))) {
      this.syncVehicleRoutingFromScene(false);
    }
    this.emit('geometry');
    return created;
  }

  /**
   * Tìm toàn bộ các vật thể đang nằm đè lên trên basePart (Mặt bàn, Thái bản, Rãnh nhỏ, Pallet, Kệ, cọc nhiều tầng)
   * để khi kéo Pallet / Bàn / Băng tải bên dưới đi thì toàn bộ khay, thùng liệu phía trên đi theo!
   */
  getStackedDescendants(basePart) {
    const result = [];
    const visited = new Set([basePart.id]);
    const queue = [basePart];

    while (queue.length) {
      const curr = queue.shift();
      const surfaces = getPartSupportSurfaces(curr);

      for (const other of this.factory.parts) {
        if (visited.has(other.id)) continue;
        if ((other.levelId || 'lv-1') !== (basePart.levelId || 'lv-1')) continue;

        let onCurr = (other.supportPartId === curr.id && (other.z || 0) > (curr.z || 0) + 20) ||
          (other.seatPartId === curr.id);
        if (!onCurr && surfaces.length) {
          const { lx, lz } = worldToPartLocal2D(curr, other.x, other.y);
          for (const sf of surfaces) {
            if (sf.kind === 'seat') continue;
            if (Math.abs((other.z || 0) - sf.topZ) <= 45) {
              if (lx >= sf.lxMin - 30 && lx <= sf.lxMax + 30 && lz >= sf.lzMin - 30 && lz <= sf.lzMax + 30) {
                onCurr = true;
                break;
              }
            }
          }
        }
        if (onCurr) {
          visited.add(other.id);
          result.push(other);
          queue.push(other);
        }
      }
    }
    return result;
  }

  /**
   * Chồng thêm 1 bản sao lên thẳng đỉnh cọc đang chứa vật được chọn (1-click Stack +1).
   * Nếu vật đang nằm trong khoang tầng dưới/giữa của Xe đẩy / Kệ nhiều tầng:
   * - Còn khoảng hở chiều cao trong khoang -> chồng tiếp trong khoang đó.
   * - Hết khoảng hở khoang -> tự nhảy sang tầng kế tiếp còn trống trên cùng Xe đẩy / Kệ!
   */
  stackOneOnSelected() {
    const sel = this.getSelectedParts();
    if (sel.length !== 1) return null;
    const base = sel[0];

    const baseCode = String(base.code || 'P');
    const dedupStackFlowLabel = (rawLbl) => {
      const lbl = String(rawLbl || '').trim();
      if (!lbl) return rawLbl;
      const used = new Set(this.factory.parts.map(p => String(p?.flowLabel || '').trim().toUpperCase()).filter(Boolean));
      if (!used.has(lbl.toUpperCase())) return lbl;
      const stem = lbl.replace(/-\d+$/, '');
      for (let k = 2; k <= 99; k++) {
        const cand = `${stem}-${k}`;
        if (!used.has(cand.toUpperCase())) return cand;
      }
      return `${stem}-${Date.now().toString(36).slice(-3)}`;
    };

    if (isTrashChutePart(base)) {
      const sortedLvs = [...(this.factory.levels || [])].sort((a, b) => (a.elevation || 0) - (b.elevation || 0));
      const curLvIdx = sortedLvs.findIndex(l => l.id === (base.levelId || 'lv-1'));
      const nextLv = curLvIdx >= 0 ? sortedLvs[curLvIdx + 1] : null;
      const baseH = Math.max(1200, Number(base.h) || 3600);
      this.snapshot();
      const copy = {
        ...base,
        id: uid('part'),
        code: `${baseCode.replace(/-F\d+$/, '')}-F${Math.max(2, curLvIdx + 2)}`,
        levelId: nextLv ? nextLv.id : (base.levelId || 'lv-1'),
        z: nextLv ? 0 : Math.round((Number(base.z) || 0) + baseH),
        targetLevelId: null,
        hasCatchBin: false,
        supportPartId: base.id
      };
      this.factory.parts.push(copy);
      this.selectedIds = new Set([copy.id]);
      this.emit('geometry');
      return copy;
    }

    if (isStairPart(base)) {
      const baseH = Math.max(600, Number(base.h) || 1800);
      const nextZ = Math.round((Number(base.z) || 0) + baseH);
      const lvH = Math.max(1200, Number(this.getActiveLevel()?.height) || 3600);
      const remH = lvH - nextZ;
      const nextH = (remH >= 600 && remH <= 2600) ? Math.round(remH) : Math.round(baseH);
      const nextRot = (((Number(base.rotDeg) || 0) + 90) % 360 + 360) % 360;
      const mBase = getStairGeometryMetrics(base);
      const landW = partLocalToWorld2D(base, mBase.landingCenterLocal.lx, mBase.landingCenterLocal.lz);
      const nextSpec = { ...base, h: nextH, rotDeg: nextRot };
      const mNext = getStairGeometryMetrics(nextSpec);
      const landSpan = Math.min(
        mBase.landingRect.lxMax - mBase.landingRect.lxMin,
        mBase.landingRect.lzMax - mBase.landingRect.lzMin
      );
      const edgeOff = Math.max(180, landSpan * 0.35);
      const rad = (nextRot * Math.PI) / 180;
      const c = Math.cos(rad);
      const s = Math.sin(rad);
      const entryOffX = mNext.entryLocal.lx * c - mNext.entryLocal.lz * s;
      const entryOffY = mNext.entryLocal.lx * s + mNext.entryLocal.lz * c;
      const nextX = Math.round(landW.x + c * edgeOff - entryOffX);
      const nextY = Math.round(landW.y + s * edgeOff - entryOffY);

      this.snapshot();
      const copy = {
        ...base,
        id: uid('part'),
        code: `${baseCode.replace(/-F\d+$/, '')}-F${Math.max(2, Math.round(nextZ / Math.max(600, baseH)) + 1)}`,
        x: nextX,
        y: nextY,
        z: nextZ,
        h: nextH,
        rotDeg: nextRot,
        supportPartId: base.id,
        cutsUpperSlab: true
      };
      this.factory.parts.push(copy);
      this.selectedIds = new Set([copy.id]);
      this.emit('geometry');
      return copy;
    }

    const parentSup = base.supportPartId
      ? this.factory.parts.find(p => p.id === base.supportPartId)
      : null;
    // Tìm tổ tiên là Xe đẩy / Kệ nhiều tầng (nếu base đặt trực tiếp trên tầng hoặc chồng trên khay khác trong tầng)
    let rackHost = null;
    let curSup = parentSup;
    let guard = 0;
    while (curSup && guard < 8) {
      const sfs = getPartSupportSurfaces(curSup);
      if (sfs.filter(s => s.kind === 'rack_tier').length >= 2) {
        rackHost = curSup;
        break;
      }
      curSup = curSup.supportPartId ? this.factory.parts.find(p => p.id === curSup.supportPartId) : null;
      guard += 1;
    }

    if (rackHost) {
      const tiers = getPartSupportSurfaces(rackHost)
        .filter(s => s.kind === 'rack_tier')
        .sort((a, b) => a.topZ - b.topZ);
      // Xác định khoang tầng hiện tại chứa base
      let bayIdx = 0;
      for (let i = 0; i < tiers.length; i++) {
        if ((base.z || 0) >= tiers[i].topZ - 35) bayIdx = i;
      }
      const bay = tiers[bayIdx];
      const bayCeil = bay.topZ + (bay.maxItemH || 950);

      let highestInBay = base;
      for (const p of this.factory.parts) {
        if (p.id === rackHost.id) continue;
        if ((p.levelId || 'lv-1') !== (base.levelId || 'lv-1')) continue;
        if ((p.z || 0) < bay.topZ - 25 || (p.z || 0) >= bayCeil) continue;
        if (Math.hypot(p.x - base.x, p.y - base.y) <= Math.min(base.l, base.w) * 0.38) {
          if ((p.z || 0) + p.h > (highestInBay.z || 0) + highestInBay.h) {
            highestInBay = p;
          }
        }
      }

      const nextStackZ = (highestInBay.z || 0) + highestInBay.h;
      if (nextStackZ + base.h <= bayCeil) {
        this.snapshot();
        const copy = {
          ...base,
          id: uid('part'),
          code: `${baseCode.replace(/-S\d+$/, '')}-S${Math.round(nextStackZ / Math.max(1, base.h)) + 1}`,
          ...(base.flowLabel ? { flowLabel: dedupStackFlowLabel(base.flowLabel) } : {}),
          z: nextStackZ,
          supportPartId: highestInBay.id
        };
        this.factory.parts.push(copy);
        this.selectedIds = new Set([copy.id]);
        this.emit('geometry');
        return copy;
      }

      // Khoang hiện tại đã kịch trần tầng trên -> tự tìm tầng kế tiếp còn trống tại cùng vị trí (x, y)
      for (let step = 1; step < tiers.length; step++) {
        const candTier = tiers[(bayIdx + step) % tiers.length];
        if (base.h > (candTier.maxItemH || 950)) continue;
        const tierCeil = candTier.topZ + (candTier.maxItemH || 950);
        const occupied = this.factory.parts.some(p =>
          p.id !== rackHost.id &&
          (p.levelId || 'lv-1') === (base.levelId || 'lv-1') &&
          (p.z || 0) >= candTier.topZ - 25 &&
          (p.z || 0) < tierCeil &&
          Math.hypot(p.x - base.x, p.y - base.y) <= Math.min(base.l, base.w) * 0.65
        );
        if (!occupied) {
          this.snapshot();
          const copy = {
            ...base,
            id: uid('part'),
            code: `${baseCode.replace(/-T\d+$/, '')}-T${candTier.tierIndex + 1}`,
            ...(base.flowLabel ? { flowLabel: dedupStackFlowLabel(base.flowLabel) } : {}),
            z: candTier.topZ,
            supportPartId: rackHost.id
          };
          this.factory.parts.push(copy);
          this.selectedIds = new Set([copy.id]);
          this.emit('geometry');
          return copy;
        }
      }
      return null;
    }

    // Mặc định (ngoài kệ nhiều tầng): tìm vật cao nhất cùng trục tâm (x, y), bỏ qua bàn/kệ đỡ bên dưới
    let highest = base;
    for (const p of this.factory.parts) {
      if (p.id === base.supportPartId) continue;
      if ((p.levelId || 'lv-1') !== (base.levelId || 'lv-1')) continue;
      if (Math.hypot(p.x - base.x, p.y - base.y) <= Math.min(base.l, base.w) * 0.35) {
        if ((p.z || 0) + p.h > (highest.z || 0) + highest.h) {
          highest = p;
        }
      }
    }
    this.snapshot();
    const copy = {
      ...base,
      id: uid('part'),
      code: `${baseCode.replace(/-S\d+$/, '')}-S${Math.round(((highest.z || 0) + highest.h) / Math.max(1, base.h)) + 1}`,
      ...(base.flowLabel ? { flowLabel: dedupStackFlowLabel(base.flowLabel) } : {}),
      z: (highest.z || 0) + highest.h,
      supportPartId: highest.id
    };
    this.factory.parts.push(copy);
    this.selectedIds = new Set([copy.id]);
    this.emit('geometry');
    return copy;
  }

  updatePart(partId, patch, recordHistory = false) {
    const p = this.factory.parts.find(x => x.id === partId);
    if (!p) return;
    if (recordHistory) this.snapshot();
    const oldStationCode = isOpPart(p) ? String(p.stationCode || '').trim() : '';
    const effectivePatch = { ...patch };
    if (
      ('cycleTimeSec' in effectivePatch || 'testTimeSec' in effectivePatch) &&
      !('manualCycleTime' in effectivePatch) &&
      isCycleTimeControllablePart(p)
    ) {
      effectivePatch.manualCycleTime = true;
    }
    Object.assign(p, effectivePatch);
    if (isOpPart(p) && 'stationCode' in patch) {
      const newStationCode = String(p.stationCode || '').trim();
      const oldNorm = normalizeLabelKey(oldStationCode);
      const newNorm = normalizeLabelKey(newStationCode);
      if (oldNorm && newNorm && oldNorm !== newNorm) {
        const lineIdx = buildLineZonesIndex(this.factory.floorMarkings || [], this.factory.parts || []);
        const opLk = lineIdx.resolvePartLine(p)?.lineKey || '';
        const siblingStillUsesOld = (this.factory.parts || []).some(other =>
          other.id !== p.id &&
          isOpPart(other) &&
          normalizeLabelKey(other.stationCode) === oldNorm &&
          (lineIdx.resolvePartLine(other)?.lineKey || '') === opLk &&
          (other.levelId || 'lv-1') === (p.levelId || 'lv-1')
        );
        if (!siblingStillUsesOld) {
          const rewriteManualGraph = (rt) => {
            if (!rt || rt.autoSync !== false || !Array.isArray(rt.nodes)) return;
            for (const nd of rt.nodes) {
              if (!nd?.opLabels) continue;
              const toks = splitLabelList(nd.opLabels);
              if (toks.some(tk => normalizeLabelKey(tk) === oldNorm)) {
                nd.opLabels = toks.map(tk => normalizeLabelKey(tk) === oldNorm ? newStationCode : tk).join(', ');
              }
            }
          };
          rewriteManualGraph(this.factory.routing);
          const linesObj = (this.factory.lineRoutings?.lines && typeof this.factory.lineRoutings.lines === 'object')
            ? this.factory.lineRoutings.lines
            : (this.factory.lineRoutings && typeof this.factory.lineRoutings === 'object' ? this.factory.lineRoutings : null);
          if (linesObj) {
            for (const [k, gr] of Object.entries(linesObj)) {
              if (!opLk || k === opLk || k.startsWith(`${opLk}::`)) {
                rewriteManualGraph(gr);
              }
            }
          }
        }
      }
    }
    if (
      'flowStream' in patch ||
      'testCode' in patch ||
      (isOpPart(p) && ('opRole' in patch || 'stationCode' in patch || 'x' in patch || 'y' in patch))
    ) {
      this.syncRoutingFromOperators(false);
    }
    if (
      isVehicleCapablePart(p) ||
      isPalletLikePart(p) ||
      isElevatorPart(p) ||
      'flowLabel' in patch ||
      'targetLevelId' in patch ||
      'elevSpeedM_s' in patch ||
      'elevDoorSec' in patch ||
      'containerRole' in patch ||
      'code' in patch ||
      'name' in patch
    ) {
      this.syncVehicleRoutingFromScene(false);
    }
    if (
      isCrowdGroupPart(p) ||
      isWaypointPinPart(p) ||
      'crowdCode' in patch ||
      'pinCode' in patch ||
      'crowdCount' in patch ||
      'pinRadiusM' in patch ||
      'pinDwellSec' in patch
    ) {
      this.syncCrowdRoutingFromScene(false);
    }
    this.emit('geometry');
  }

  deleteSelected() {
    if (!this.selectedIds.size) return 0;
    this.snapshot();
    const removedIds = new Set(this.selectedIds);
    const count = removedIds.size;
    const deletedOp = this.factory.parts.some(p => removedIds.has(p.id) && isOpPart(p));
    const deletedVehicleFlow = this.factory.parts.some(
      p => removedIds.has(p.id) && (isVehicleCapablePart(p) || isPalletLikePart(p) || isElevatorPart(p) || Boolean(p.flowLabel))
    );
    const deletedCrowdFlow = this.factory.parts.some(
      p => removedIds.has(p.id) && (isCrowdGroupPart(p) || isWaypointPinPart(p))
    );
    this.factory.parts = this.factory.parts.filter(p => !removedIds.has(p.id));
    for (const p of this.factory.parts) {
      if (p.linkedOpId && removedIds.has(p.linkedOpId)) delete p.linkedOpId;
      if (p.supportPartId && removedIds.has(p.supportPartId)) delete p.supportPartId;
      if (p.seatPartId && removedIds.has(p.seatPartId)) delete p.seatPartId;
    }
    this.factory.paths = this.factory.paths.filter(pt => !removedIds.has(pt.id));
    this.selectedIds.clear();
    if (deletedOp) this.syncRoutingFromOperators(false);
    if (deletedVehicleFlow) this.syncVehicleRoutingFromScene(false);
    if (deletedCrowdFlow) this.syncCrowdRoutingFromScene(false);
    this.emit('geometry');
    return count;
  }

  duplicateSelected(offsetX = 1500, offsetY = 1500) {
    const sel = this.getSelectedParts();
    if (!sel.length) return [];
    this.snapshot();
    const newIds = [];
    const idRemap = new Map();
    const copies = [];
    let copiedOp = false;
    let copiedVehicleFlow = false;
    let copiedCrowdFlow = false;
    for (const p of sel) {
      this.factory._partSeq = Math.max(Number(this.factory._partSeq || 0), (this.factory.parts || []).length) + 1;
      const newId = uid('part');
      idRemap.set(p.id, newId);
      const copy = {
        ...p,
        accessories: p.accessories ? JSON.parse(JSON.stringify(p.accessories)) : undefined,
        id: newId,
        code: `${p.code}-C`,
        createdOrder: this.factory._partSeq,
        x: p.x + offsetX,
        y: p.y + offsetY
      };
      if (isOpPart(copy)) copiedOp = true;
      if (isVehicleCapablePart(copy) || isPalletLikePart(copy) || isElevatorPart(copy)) copiedVehicleFlow = true;
      if (isCrowdGroupPart(copy) || isWaypointPinPart(copy)) copiedCrowdFlow = true;
      copies.push(copy);
      newIds.push(copy.id);
    }
    for (const copy of copies) {
      if (copy.linkedOpId) {
        // Nếu nhân bản cả cụm (OP + thùng) thì thùng mới link theo OP mới; nếu chỉ nhân bản lẻ thùng thì gỡ link cũ để không tranh thùng!
        copy.linkedOpId = idRemap.get(copy.linkedOpId) || null;
      }
      if (copy.supportPartId) {
        copy.supportPartId = idRemap.get(copy.supportPartId) || null;
      }
      if (copy.seatPartId) {
        copy.seatPartId = idRemap.get(copy.seatPartId) || null;
      }
      if (isElevatorPart(copy)) {
        copy.flowLabel = this.nextSequentialFlowLabel('E');
        copy.cutsUpperSlab = true;
      } else if (isVehicleCapablePart(copy)) {
        copy.flowLabel = this.nextSequentialFlowLabel('V');
      } else if (isPalletLikePart(copy)) {
        copy.flowLabel = this.nextSequentialFlowLabel('P');
      } else if (isCrowdGroupPart(copy)) {
        copy.crowdCode = this.nextSequentialFlowLabel('G');
        copy.flowLabel = copy.crowdCode;
      } else if (isWaypointPinPart(copy)) {
        copy.pinCode = this.nextSequentialFlowLabel('M');
        copy.flowLabel = copy.pinCode;
      }
      this.factory.parts.push(copy);
    }
    this.selectedIds = new Set(newIds);
    if (copiedOp) this.syncRoutingFromOperators(false);
    if (copiedVehicleFlow) this.syncVehicleRoutingFromScene(false);
    if (copiedCrowdFlow) this.syncCrowdRoutingFromScene(false);
    this.emit('geometry');
    return newIds;
  }

  copySelectionToClipboard() {
    const sel = this.getSelectedParts();
    if (!sel.length) return 0;
    this._partClipboard = sel.map(p => JSON.parse(JSON.stringify(p)));
    return this._partClipboard.length;
  }

  pasteClipboardToActiveLevel(offsetMm = { x: 800, y: 800 }) {
    if (!Array.isArray(this._partClipboard) || !this._partClipboard.length) return [];
    const offX = typeof offsetMm === 'number' ? offsetMm : Number(offsetMm?.x ?? 800);
    const offY = typeof offsetMm === 'number' ? offsetMm : Number(offsetMm?.y ?? 800);
    const targetLevelId = this.activeLevelId || this.factory.levels?.[0]?.id || 'lv-1';

    this.snapshot();
    const newIds = [];
    const idRemap = new Map();
    const copies = [];
    let copiedOp = false;
    let copiedVehicleFlow = false;
    let copiedCrowdFlow = false;

    for (const src of this._partClipboard) {
      this.factory._partSeq = Math.max(Number(this.factory._partSeq || 0), (this.factory.parts || []).length) + 1;
      const newId = uid('part');
      idRemap.set(src.id, newId);
      const copy = {
        ...JSON.parse(JSON.stringify(src)),
        id: newId,
        levelId: targetLevelId,
        code: `${src.code}-P`,
        createdOrder: this.factory._partSeq,
        x: (Number(src.x) || 0) + offX,
        y: (Number(src.y) || 0) + offY
      };
      if (isOpPart(copy)) copiedOp = true;
      if (isVehicleCapablePart(copy) || isPalletLikePart(copy) || isElevatorPart(copy)) copiedVehicleFlow = true;
      if (isCrowdGroupPart(copy) || isWaypointPinPart(copy)) copiedCrowdFlow = true;
      copies.push(copy);
      newIds.push(newId);
    }

    for (const copy of copies) {
      if (copy.linkedOpId) copy.linkedOpId = idRemap.get(copy.linkedOpId) || null;
      if (copy.supportPartId) copy.supportPartId = idRemap.get(copy.supportPartId) || null;
      if (copy.seatPartId) copy.seatPartId = idRemap.get(copy.seatPartId) || null;
      if (isElevatorPart(copy)) {
        copy.flowLabel = this.nextSequentialFlowLabel('E');
        copy.cutsUpperSlab = true;
      } else if (isVehicleCapablePart(copy)) {
        copy.flowLabel = this.nextSequentialFlowLabel('V');
      } else if (isPalletLikePart(copy)) {
        copy.flowLabel = this.nextSequentialFlowLabel('P');
      } else if (isCrowdGroupPart(copy)) {
        copy.crowdCode = this.nextSequentialFlowLabel('G');
        copy.flowLabel = copy.crowdCode;
      } else if (isWaypointPinPart(copy)) {
        copy.pinCode = this.nextSequentialFlowLabel('M');
        copy.flowLabel = copy.pinCode;
      }
      this.factory.parts.push(copy);
    }

    this.selectedIds = new Set(newIds);
    this.selectedSlabId = null;
    if (copiedOp) this.syncRoutingFromOperators(false);
    if (copiedVehicleFlow) this.syncVehicleRoutingFromScene(false);
    if (copiedCrowdFlow) this.syncCrowdRoutingFromScene(false);
    this.emit('geometry');
    return newIds;
  }

  linearArraySelected(count, dir, stepMm) {
    const sel = this.getSelectedParts();
    if (!sel.length || count < 1) return 0;
    this.snapshot();
    const vx = dir === 'x+' ? 1 : dir === 'x-' ? -1 : 0;
    const vy = dir === 'y+' ? 1 : dir === 'y-' ? -1 : 0;
    const createdIds = [];
    let arrayedOp = false;
    let arrayedVehicleFlow = false;
    let arrayedCrowdFlow = false;

    for (let i = 1; i <= count; i++) {
      const stepRemap = new Map();
      const stepClones = [];
      for (const p of sel) {
        this.factory._partSeq = Math.max(Number(this.factory._partSeq || 0), (this.factory.parts || []).length) + 1;
        const newId = uid('part');
        stepRemap.set(p.id, newId);
        const clone = {
          ...p,
          accessories: p.accessories ? JSON.parse(JSON.stringify(p.accessories)) : undefined,
          id: newId,
          createdOrder: this.factory._partSeq,
          code: `${String(p.code || 'P').replace(/-\d+$/, '')}-${i + 1}`,
          x: p.x + vx * stepMm * i,
          y: p.y + vy * stepMm * i
        };
        if (isOpPart(clone)) arrayedOp = true;
        if (isVehicleCapablePart(clone) || isPalletLikePart(clone) || isElevatorPart(clone)) arrayedVehicleFlow = true;
        if (isCrowdGroupPart(clone) || isWaypointPinPart(clone)) arrayedCrowdFlow = true;
        stepClones.push(clone);
      }
      for (const clone of stepClones) {
        if (clone.linkedOpId) clone.linkedOpId = stepRemap.get(clone.linkedOpId) || null;
        if (clone.supportPartId) clone.supportPartId = stepRemap.get(clone.supportPartId) || null;
        if (clone.seatPartId) {
          clone.seatPartId = stepRemap.get(clone.seatPartId) || null;
          if (!clone.seatPartId) clone.seated = clone.assetId === 'OPR_OPERATOR_SEATED_01';
        }
        if (isElevatorPart(clone)) {
          clone.flowLabel = this.nextSequentialFlowLabel('E');
          clone.cutsUpperSlab = true;
        } else if (isVehicleCapablePart(clone)) {
          clone.flowLabel = this.nextSequentialFlowLabel('V');
        } else if (isPalletLikePart(clone)) {
          clone.flowLabel = this.nextSequentialFlowLabel('P');
        } else if (isCrowdGroupPart(clone)) {
          clone.crowdCode = this.nextSequentialFlowLabel('G');
          clone.flowLabel = clone.crowdCode;
        } else if (isWaypointPinPart(clone)) {
          clone.pinCode = this.nextSequentialFlowLabel('M');
          clone.flowLabel = clone.pinCode;
        }
        this.factory.parts.push(clone);
        createdIds.push(clone.id);
      }
    }
    this.selectedIds = new Set([...this.selectedIds, ...createdIds]);
    if (arrayedOp) this.syncRoutingFromOperators(false);
    if (arrayedVehicleFlow) this.syncVehicleRoutingFromScene(false);
    if (arrayedCrowdFlow) this.syncCrowdRoutingFromScene(false);
    this.emit('geometry');
    return createdIds.length;
  }

  saveSelectionAsAssembly(name) {
    const sel = this.getSelectedParts();
    if (!sel.length) return null;
    const cx = sel.reduce((s, p) => s + p.x, 0) / sel.length;
    const cy = sel.reduce((s, p) => s + p.y, 0) / sel.length;
    const asm = {
      id: uid('asm'),
      name,
      items: sel.map(p => ({
        ...p,
        dx: Math.round(p.x - cx),
        dy: Math.round(p.y - cy)
      }))
    };
    this.factory.assemblies = this.factory.assemblies || [];
    this.factory.assemblies.push(asm);
    this.emit('change');
    return asm;
  }

  placeAssembly(asm, worldX, worldY) {
    this.snapshot();
    const ids = [];
    const targetLevelId = this.activeLevelId || this.factory.levels?.[0]?.id || 'lv-1';
    const idRemap = new Map();
    const placed = [];
    let hasOp = false;
    let hasVeh = false;
    let hasCrowd = false;

    for (const item of asm.items || []) {
      this.factory._partSeq = Math.max(Number(this.factory._partSeq || 0), (this.factory.parts || []).length) + 1;
      const newId = uid('part');
      if (item.id) idRemap.set(item.id, newId);
      const p = {
        ...JSON.parse(JSON.stringify(item)),
        id: newId,
        levelId: targetLevelId,
        zoneId: this.activeZoneId,
        lineId: this.activeLineId,
        createdOrder: this.factory._partSeq,
        x: Math.round(worldX + (item.dx || 0)),
        y: Math.round(worldY + (item.dy || 0))
      };
      delete p.dx;
      delete p.dy;
      if (isOpPart(p)) hasOp = true;
      if (isVehicleCapablePart(p) || isPalletLikePart(p) || isElevatorPart(p)) hasVeh = true;
      if (isCrowdGroupPart(p) || isWaypointPinPart(p)) hasCrowd = true;
      placed.push(p);
      ids.push(p.id);
    }

    for (const p of placed) {
      if (p.linkedOpId) p.linkedOpId = idRemap.get(p.linkedOpId) || null;
      if (p.supportPartId) p.supportPartId = idRemap.get(p.supportPartId) || null;
      if (p.seatPartId) {
        p.seatPartId = idRemap.get(p.seatPartId) || null;
        if (!p.seatPartId) p.seated = p.assetId === 'OPR_OPERATOR_SEATED_01';
      }
      if (isElevatorPart(p)) {
        p.flowLabel = this.nextSequentialFlowLabel('E');
        p.cutsUpperSlab = true;
      } else if (isVehicleCapablePart(p)) {
        p.flowLabel = this.nextSequentialFlowLabel('V');
      } else if (isPalletLikePart(p)) {
        p.flowLabel = this.nextSequentialFlowLabel('P');
      } else if (isCrowdGroupPart(p)) {
        p.crowdCode = this.nextSequentialFlowLabel('G');
        p.flowLabel = p.crowdCode;
      } else if (isWaypointPinPart(p)) {
        p.pinCode = this.nextSequentialFlowLabel('M');
        p.flowLabel = p.pinCode;
      }
      this.factory.parts.push(p);
    }

    this.selectedIds = new Set(ids);
    if (hasOp) this.syncRoutingFromOperators(false);
    if (hasVeh) this.syncVehicleRoutingFromScene(false);
    if (hasCrowd) this.syncCrowdRoutingFromScene(false);
    this.emit('geometry');
    return ids;
  }

  selectOnly(id) {
    this.selectedIds = id ? new Set([id]) : new Set();
    this.selectedSlabId = null;
    this.emit('selection');
  }

  getSelectedParts() {
    return this.factory.parts.filter(p => this.selectedIds.has(p.id));
  }
}
